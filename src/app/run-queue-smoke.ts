import { Events } from "discord.js";
import type { Client } from "discord.js";

import type { QueueSnapshot } from "@discordmusic/core/model/playback-queue.js";
import { RequestQueuePlayback } from "@discordmusic/core/use-case/request-queue-playback.js";
import { DiscordPlaybackAccess } from "@discordmusic/adapters/discord/playback-access.js";
import { DiscordQueuePlayback } from "@discordmusic/adapters/discord/queue-playback.js";
import { SessionStop } from "@discordmusic/adapters/session/playback-sessions.js";
import { sessionTrack } from "@discordmusic/adapters/discord/session-runner.js";
import {
    bounded,
    combineAbort,
    MusicPilotFailure,
} from "@discordmusic/adapters/music/pilot-control.js";
import { BackendFailure } from "@discordmusic/app/backend-failure.js";
import { readBackendConfig, readId } from "@discordmusic/app/backend-config.js";
import { createVoiceSmokeClient } from "@discordmusic/app/run-voice-smoke.js";

export function readQueueSmokeConfig(environment: NodeJS.ProcessEnv) {
    return {
        backend: readBackendConfig(environment),
        actorId: readId(
            environment.DISCORD_TEST_USER_ID,
            "DISCORD_TEST_USER_ID",
        ),
        voiceChannelId: readId(
            environment.DISCORD_VOICE_CHANNEL_ID,
            "DISCORD_VOICE_CHANNEL_ID",
        ),
    };
}
export async function runQueueSmoke(
    environment: NodeJS.ProcessEnv,
    signal?: AbortSignal,
    createClient: () => Client = createVoiceSmokeClient,
    fullQueue?: { readonly trackReferences: readonly string[] },
): Promise<void> {
    const config = readQueueSmokeConfig(environment);
    const references = Object.freeze([
        ...(fullQueue?.trackReferences ?? [
            sessionTrack.trackReference,
            sessionTrack.trackReference,
        ]),
    ]);

    if (
        fullQueue &&
        (references.length < 1 ||
            references.length > 2 ||
            references.some(
                (reference) => reference !== sessionTrack.trackReference,
            ))
    ) {
        throw new BackendFailure("full queue diagnostic scenario");
    }

    const client = createClient();
    const { controller, unlink } = combineAbort(
        signal ?? new AbortController().signal,
    );
    let active = true;
    let stopTimer: ReturnType<typeof setTimeout> | undefined;
    let failure: { cause: unknown } | undefined;
    let firstItemId: string | undefined;
    let lastPhase = "";
    let diagnosticStop = false;
    const playedIds = new Set<string>();
    const itemNumbers = new Map<string, number>();
    const fail = (cause: unknown) => {
        if (active) {
            controller.abort(cause);
        }
    };
    const disconnected = () =>
        fail(new MusicPilotFailure("Discord connection interrupted"));
    let markReady = () => {};
    const ready = new Promise<void>((resolve) => {
        markReady = resolve;
    });

    client.once(Events.ClientReady, markReady);
    client.on(Events.Error, fail);
    client.on(Events.ShardError, fail);
    client.on(Events.Invalidated, disconnected);
    client.on(Events.ShardDisconnect, disconnected);
    client.on(Events.ShardReconnecting, disconnected);
    const snapshot = (value: QueueSnapshot) => {
        firstItemId ??= value.currentItemId;

        if (!itemNumbers.has(value.currentItemId)) {
            itemNumbers.set(value.currentItemId, itemNumbers.size + 1);
        }

        const number = itemNumbers.get(value.currentItemId)!;
        const phase = value.currentItemId + ":" + value.state;

        if (value.state === "playing") {
            playedIds.add(value.currentItemId);
        }

        if (phase !== lastPhase) {
            console.info(
                `${fullQueue ? "Playlist" : "Queue"} item ${number}/${references.length}: ${value.state}.`,
            );
            lastPhase = phase;
        }

        if (
            !fullQueue &&
            number === 2 &&
            value.state === "playing" &&
            !stopTimer
        ) {
            stopTimer = setTimeout(() => {
                diagnosticStop = true;
                controller.abort(new SessionStop());
            }, 3_000);
        }
    };

    try {
        controller.signal.throwIfAborted();
        await bounded(
            Promise.all([client.login(config.backend.token), ready]),
            20_000,
            "Discord preparation",
            controller.signal,
        );
        controller.signal.throwIfAborted();
        const adapter = new DiscordQueuePlayback(client, {
            ...config.backend,
            signal: controller.signal,
            onSnapshot: snapshot,
        });
        const useCase = new RequestQueuePlayback(
            new DiscordPlaybackAccess(
                client,
                new Map(
                    config.backend.guilds.map((guild) => [
                        guild.guildId,
                        guild,
                    ]),
                ),
                () => client.isReady(),
                controller.signal,
            ),
            adapter,
        );
        const result = await useCase.execute({
            guildId: config.backend.guilds[0]!.guildId,
            actorId: config.actorId,
            voiceChannelId: config.voiceChannelId,
            trackReferences: references,
        });

        if (result.status === "rejected") {
            throw new BackendFailure(`queue admission: ${result.code}`);
        }

        if (result.status === "failed") {
            throw new BackendFailure("queue execution", {
                cause: result.cause,
            });
        }

        if (fullQueue) {
            controller.signal.throwIfAborted();
            const final = result.snapshot;
            const completedIds = [
                ...final.history.map((item) => item.itemId),
                final.currentItemId,
            ];
            const played = [...playedIds];

            if (
                final.state !== "completed" ||
                !final.cleanupComplete ||
                final.error !== null ||
                final.upcoming.length !== 0 ||
                final.history.length !== references.length - 1 ||
                final.history.some(
                    (item, index) =>
                        item.outcome !== "completed" ||
                        item.trackReference !== references[index],
                ) ||
                final.track.trackReference !==
                    references[references.length - 1] ||
                final.positionMs !== sessionTrack.durationSeconds * 1000 ||
                new Set(completedIds).size !== references.length ||
                played.length !== completedIds.length ||
                played.some((id, index) => id !== completedIds[index])
            ) {
                throw new BackendFailure(
                    `full playlist result: ${final.error?.code ?? final.state}`,
                );
            }
        } else if (
            !diagnosticStop ||
            result.snapshot.state !== "stopped" ||
            !result.snapshot.cleanupComplete ||
            result.snapshot.currentItemId === firstItemId ||
            result.snapshot.history.length !== 1 ||
            result.snapshot.history[0]?.outcome !== "completed"
        ) {
            throw new BackendFailure(
                `queue result: ${result.snapshot.error?.code ?? result.snapshot.state}`,
            );
        }

        const counts = adapter.diagnostics();

        if (
            counts.connections !== 1 ||
            counts.players !== 1 ||
            counts.subscriptions !== 1
        ) {
            throw new BackendFailure("queue connection ownership");
        }
    } catch (cause: unknown) {
        failure = { cause };
    } finally {
        active = false;
        clearTimeout(stopTimer);
        controller.abort();
        unlink();
        client.off(Events.ClientReady, markReady);
        client.off(Events.Error, fail);
        client.off(Events.ShardError, fail);
        client.off(Events.Invalidated, disconnected);
        client.off(Events.ShardDisconnect, disconnected);
        client.off(Events.ShardReconnecting, disconnected);

        try {
            await bounded(client.destroy(), 5_000, "Discord cleanup");
        } catch (cause: unknown) {
            failure ??= { cause };
        }
    }

    if (failure) {
        throw failure.cause;
    }
}
