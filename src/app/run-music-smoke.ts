import { ChannelType, Events, PermissionFlagsBits } from "discord.js";
import type { Client } from "discord.js";

import { AudiusSource } from "@discordmusic/adapters/audius/audius-source.js";
import { verifyFfmpeg } from "@discordmusic/adapters/audio/ffmpeg-opus.js";
import { publishAttribution } from "@discordmusic/adapters/discord/music-attribution.js";
import { MusicSmokePlayback } from "@discordmusic/adapters/discord/music-smoke-playback.js";
import { watchMusicVoiceAccess } from "@discordmusic/adapters/discord/music-voice-access.js";
import {
    bounded,
    musicLimits,
    MusicPilotFailure,
} from "@discordmusic/adapters/music/pilot-control.js";
import { createRequestPlayback } from "@discordmusic/app/create-request-playback.js";
import { readMusicSmokeConfig } from "@discordmusic/app/music-smoke-config.js";
import { createVoiceSmokeClient } from "@discordmusic/app/run-voice-smoke.js";

export async function runMusicSmoke(
    environment: NodeJS.ProcessEnv,
    createClient: () => Client = createVoiceSmokeClient,
): Promise<void> {
    const config = readMusicSmokeConfig(environment);

    await bounded(
        verifyFfmpeg(config.ffmpegPath),
        20_000,
        "FFmpeg verification",
    );
    const client = createClient();
    const lifecycle = new AbortController();
    let active = true;
    let stopWatchingVoice = () => {};
    let failure: { cause: unknown } | undefined;
    let phase = "Discord preparation";
    const onError = (cause: unknown) => {
        if (active) {
            lifecycle.abort(cause);
        }
    };
    const onInvalidated = () =>
        onError(new MusicPilotFailure("Discord session invalidated"));

    client.on(Events.Error, onError);
    client.on(Events.ShardError, onError);
    client.on(Events.Invalidated, onInvalidated);
    let markReady = () => {};
    const ready = new Promise<void>((resolve) => {
        markReady = resolve;
    });

    client.once(Events.ClientReady, markReady);

    try {
        const prepare = (async () => {
            await Promise.all([client.login(config.token), ready]);
            lifecycle.signal.throwIfAborted();
            const voice = await client.channels.fetch(config.voiceChannelId);

            if (
                !voice ||
                voice.type !== ChannelType.GuildVoice ||
                voice.guild.id !== config.guildId
            ) {
                throw new MusicPilotFailure("voice channel validation");
            }

            lifecycle.signal.throwIfAborted();
            const text = await client.channels.fetch(config.textChannelId);

            if (
                !text ||
                text.type !== ChannelType.GuildText ||
                text.guild.id !== config.guildId
            ) {
                throw new MusicPilotFailure("text channel validation");
            }

            lifecycle.signal.throwIfAborted();
            const member = await voice.guild.members.fetchMe();

            if (
                !voice
                    .permissionsFor(member)
                    ?.has([
                        PermissionFlagsBits.ViewChannel,
                        PermissionFlagsBits.Connect,
                        PermissionFlagsBits.Speak,
                    ])
            ) {
                throw new MusicPilotFailure("voice channel permissions");
            }

            if (
                !text
                    .permissionsFor(member)
                    ?.has([
                        PermissionFlagsBits.ViewChannel,
                        PermissionFlagsBits.SendMessages,
                    ])
            ) {
                throw new MusicPilotFailure("text channel permissions");
            }

            return { voice, member };
        })();
        const { voice, member } = await bounded(
            prepare,
            musicLimits.client,
            phase,
            lifecycle.signal,
        );

        stopWatchingVoice = watchMusicVoiceAccess(
            client,
            voice,
            member,
            onError,
        );
        phase = "music playback";
        const adapter = new MusicSmokePlayback({
            guildId: config.guildId,
            voiceChannelId: config.voiceChannelId,
            trackId: config.trackId,
            ffmpegPath: config.ffmpegPath,
            adapterCreator: voice.guild.voiceAdapterCreator,
            source: new AudiusSource(config.apiKey),
            signal: lifecycle.signal,
            announce: (signal) =>
                publishAttribution(client, config.textChannelId, signal),
        });
        const result = await createRequestPlayback(adapter).execute({
            guildId: config.guildId,
            voiceChannelId: config.voiceChannelId,
            trackReference: `audius:${config.trackId}`,
        });

        if (result.status === "failed") {
            if (adapter.cleanupIncomplete) {
                throw new MusicPilotFailure(
                    "music playback; cleanup incomplete",
                    { cause: result.cause },
                );
            }

            throw result.cause;
        }
    } catch (cause: unknown) {
        failure = {
            cause:
                cause instanceof MusicPilotFailure
                    ? cause
                    : new MusicPilotFailure(phase, { cause }),
        };
    } finally {
        active = false;
        stopWatchingVoice();
        lifecycle.abort();
        client.off(Events.ClientReady, markReady);

        try {
            await bounded(client.destroy(), 5_000, "Discord cleanup");
        } catch (cause: unknown) {
            failure ??= {
                cause: new MusicPilotFailure("Discord cleanup", { cause }),
            };
        }
    }

    if (failure) {
        throw failure.cause;
    }
}
