import type { Client } from "discord.js";

import type {
    SessionError,
    SessionTrack,
} from "@discordmusic/core/model/playback-session.js";
import { AudiusSource } from "@discordmusic/adapters/audius/audius-source.js";
import { approvedTrack } from "@discordmusic/adapters/audius/approved-track.js";
import { verifyFfmpeg } from "@discordmusic/adapters/audio/ffmpeg-opus.js";
import {
    bounded,
    combineAbort,
    MusicPilotFailure,
} from "@discordmusic/adapters/music/pilot-control.js";
import {
    SessionStop,
    SessionUnavailable,
} from "@discordmusic/adapters/session/playback-sessions.js";
import type { SessionRunner } from "@discordmusic/adapters/session/playback-sessions.js";
import { MusicPlayback } from "@discordmusic/adapters/discord/music-playback.js";
import {
    attributionContent,
    publishAttribution,
} from "@discordmusic/adapters/discord/music-attribution.js";
import { watchMusicVoiceAccess } from "@discordmusic/adapters/discord/music-voice-access.js";
import { prepareSessionChannels } from "@discordmusic/adapters/discord/session-channels.js";
import type { GuildPlaybackConfig } from "@discordmusic/adapters/discord/session-channels.js";

export const sessionTrack: SessionTrack = Object.freeze({
    trackReference: `audius:${approvedTrack.id}`,
    title: approvedTrack.title,
    artist: approvedTrack.artist,
    durationSeconds: approvedTrack.duration,
    attribution: attributionContent(),
});
export function publicFailure(cause: unknown): SessionError {
    if (cause instanceof SessionUnavailable) {
        return {
            code: "DISCORD_UNAVAILABLE",
            message: "Discord runtime is unavailable.",
        };
    }

    if (cause instanceof MusicPilotFailure) {
        if (cause.phase === "queue no playable tracks") {
            return {
                code: "NO_PLAYABLE_TRACKS",
                message: "No playable tracks remain in the queue.",
            };
        }

        if (cause.phase === "pause (timeout)") {
            return {
                code: "PAUSE_EXPIRED",
                message: "Maximum continuous pause exceeded.",
            };
        }

        if (cause.phase === "voice playback muted") {
            return {
                code: "SERVER_MUTED",
                message: "The bot was muted by the server.",
            };
        }

        if (cause.phase.startsWith("voice channel permissions")) {
            return {
                code: "VOICE_ACCESS_REVOKED",
                message: "The bot lost access to voice playback.",
            };
        }

        if (cause.phase === "track YouTube authentication required") {
            return {
                code: "SOURCE_AUTH_REQUIRED",
                message: "The source requires YouTube authentication.",
            };
        }

        if (/track|audio open|metadata/.test(cause.phase)) {
            return {
                code: "SOURCE_UNAVAILABLE",
                message: "The approved source is unavailable.",
            };
        }
    }

    return { code: "PLAYBACK_FAILED", message: "Playback failed." };
}
export function createDiscordSessionRunner(
    client: Client,
    options: {
        readonly guilds: readonly GuildPlaybackConfig[];
        readonly ffmpegPath: string;
        readonly apiKey?: string;
        readonly verify?: typeof verifyFfmpeg;
    },
): SessionRunner {
    return async (request, parent, onState, attach) => {
        const { controller, unlink } = combineAbort(parent);
        let player: MusicPlayback | undefined;
        let unwatch = () => {};

        try {
            controller.signal.throwIfAborted();
            await bounded(
                (options.verify ?? verifyFfmpeg)(options.ffmpegPath),
                20_000,
                "FFmpeg verification",
                controller.signal,
            );
            const guild = options.guilds.find(
                (entry) => entry.guildId === request.guildId,
            );

            if (
                !guild ||
                request.trackReference !== sessionTrack.trackReference
            ) {
                throw new MusicPilotFailure("playback request");
            }

            const channels = await bounded(
                prepareSessionChannels(
                    client,
                    guild,
                    request.voiceChannelId,
                    controller.signal,
                ),
                20_000,
                "session preparation",
                controller.signal,
            );

            unwatch = watchMusicVoiceAccess(
                client,
                channels.voice,
                channels.member,
                (cause) => controller.abort(cause),
            );
            player = new MusicPlayback({
                guildId: request.guildId,
                voiceChannelId: request.voiceChannelId,
                trackId: approvedTrack.id,
                ffmpegPath: options.ffmpegPath,
                adapterCreator: channels.voice.guild.voiceAdapterCreator,
                source: new AudiusSource(options.apiKey),
                signal: controller.signal,
                onState,
                announce: (signal) =>
                    publishAttribution(client, guild.textChannelId, signal),
            });
            attach?.({
                pause: () => player!.pause(),
                resume: () => player!.resume(),
                positionMs: () => player!.positionMs(),
            });
            await player.requestPlayback(request);
            controller.signal.throwIfAborted();

            return { outcome: "completed", cleanupComplete: true };
        } catch (cause: unknown) {
            const cleanupComplete = !player?.cleanupIncomplete;

            if (cause instanceof SessionStop && cleanupComplete) {
                return { outcome: "stopped", cleanupComplete: true };
            }

            const onlyCleanup =
                !cleanupComplete &&
                (cause instanceof SessionStop ||
                    player?.failureBeforeCleanup === false);

            return {
                outcome: "failed",
                cleanupComplete,
                cause,
                error: onlyCleanup
                    ? {
                          code: "CLEANUP_INCOMPLETE",
                          message: "Session cleanup could not be confirmed.",
                      }
                    : publicFailure(cause),
            };
        } finally {
            unwatch();
            unlink();
            onState("stopping");
        }
    };
}
