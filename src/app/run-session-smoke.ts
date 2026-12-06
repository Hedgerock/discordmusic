import { randomUUID } from "node:crypto";
import { setTimeout as pause } from "node:timers/promises";

import { sessionTrack } from "@discordmusic/adapters/discord/session-runner.js";
import type { PlaybackSession } from "@discordmusic/core/model/playback-session.js";
import { BackendFailure } from "@discordmusic/app/backend-failure.js";
import { readBackendConfig, readId } from "@discordmusic/app/backend-config.js";
import { startMusicBackend } from "@discordmusic/app/start-music-backend.js";
import type { MusicBackend } from "@discordmusic/app/start-music-backend.js";

export async function waitForSession(
    backend: Pick<MusicBackend, "readSnapshot" | "isReady">,
    guildId: string,
    predicate: (snapshot: PlaybackSession) => boolean,
    timeoutMs: number,
    signal?: AbortSignal,
): Promise<PlaybackSession> {
    const deadline = Date.now() + timeoutMs;

    while (Date.now() < deadline) {
        signal?.throwIfAborted();

        if (!backend.isReady()) {
            throw new BackendFailure("session runtime availability");
        }

        const snapshot = backend.readSnapshot(guildId);

        if (!snapshot) {
            throw new BackendFailure("session lookup");
        }

        if (predicate(snapshot)) {
            return snapshot;
        }

        if (["completed", "stopped", "failed"].includes(snapshot.state)) {
            throw new BackendFailure("unexpected session result");
        }

        await pause(100, undefined, { signal });
    }

    throw new BackendFailure("session observation timeout");
}
export function readSessionSmokeConfig(environment: NodeJS.ProcessEnv) {
    return {
        backend: { ...readBackendConfig(environment), port: 0 },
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
export async function runSessionSmoke(
    environment: NodeJS.ProcessEnv,
    signal?: AbortSignal,
): Promise<void> {
    const config = readSessionSmokeConfig(environment);
    const backend = await startMusicBackend(
        config.backend,
        signal ? { signal } : {},
    );
    let failure: { cause: unknown } | undefined;

    try {
        const guildId = config.backend.guilds[0]!.guildId;
        const request = {
            guildId,
            actorId: config.actorId,
            voiceChannelId: config.voiceChannelId,
            trackReference: sessionTrack.trackReference,
        };
        const first = await backend.commands.start.execute({
            ...request,
            requestId: randomUUID(),
        });

        if (first.status !== "accepted") {
            throw new BackendFailure(`first session admission: ${first.code}`);
        }

        const completed = await waitForSession(
            backend,
            guildId,
            (snapshot) => snapshot.state === "completed",
            300_000,
            signal,
        );

        if (!completed.cleanupComplete) {
            throw new BackendFailure("first session cleanup");
        }

        console.info(
            "First session completed. Starting a second session with the same Discord client.",
        );
        const second = await backend.commands.start.execute({
            ...request,
            requestId: randomUUID(),
        });

        if (
            second.status !== "accepted" ||
            second.sessionId === first.sessionId
        ) {
            throw new BackendFailure("second session admission");
        }

        await waitForSession(
            backend,
            guildId,
            (snapshot) => snapshot.state === "playing",
            90_000,
            signal,
        );
        await pause(3_000, undefined, { signal });
        const stopped = await backend.commands.stop.execute({
            guildId,
            actorId: config.actorId,
            sessionId: second.sessionId,
        });

        if (stopped.status === "rejected") {
            throw new BackendFailure(`session stop: ${stopped.code}`);
        }

        const terminal = await waitForSession(
            backend,
            guildId,
            (snapshot) => snapshot.state === "stopped",
            45_000,
            signal,
        );

        if (!terminal.cleanupComplete) {
            throw new BackendFailure("second session cleanup");
        }
    } catch (cause: unknown) {
        failure = { cause };
    } finally {
        if (!(await backend.close())) {
            failure ??= {
                cause: new BackendFailure("session runtime cleanup"),
            };
        }
    }

    if (failure) {
        throw failure.cause;
    }
}
