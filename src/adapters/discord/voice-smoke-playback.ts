import { createReadStream } from "node:fs";
import type { ReadStream } from "node:fs";

import {
    AudioPlayerStatus,
    createAudioPlayer,
    createAudioResource,
    entersState,
    joinVoiceChannel,
    NoSubscriberBehavior,
    StreamType,
    VoiceConnectionStatus,
} from "@discordjs/voice";
import type {
    AudioPlayer,
    AudioResource,
    DiscordGatewayAdapterCreator,
    VoiceConnection,
    VoiceConnectionState,
} from "@discordjs/voice";

import type { PlaybackRequest } from "@discordmusic/core/model/playback-request.js";
import type { PlaybackPort } from "@discordmusic/core/port/playback-port.js";
import {
    VoiceSmokeFailure,
    withDeadline,
} from "@discordmusic/adapters/discord/voice-smoke-failure.js";

export const voiceSmokeTimeouts = Object.freeze({
    connection: 20_000,
    start: 10_000,
    finish: 10_000,
});

export interface VoiceSmokePlaybackOptions {
    readonly guildId: string;
    readonly voiceChannelId: string;
    readonly adapterCreator: DiscordGatewayAdapterCreator;
    readonly trackReference: string;
    readonly sourcePath: URL;
    readonly signal?: AbortSignal;
}

export class VoiceSmokePlayback implements PlaybackPort {
    private used = false;

    constructor(private readonly options: VoiceSmokePlaybackOptions) {}

    async requestPlayback(request: PlaybackRequest): Promise<void> {
        if (this.used) {
            throw new VoiceSmokeFailure(
                "playback: this adapter supports one request",
            );
        }

        this.used = true;

        if (
            request.guildId !== this.options.guildId ||
            request.voiceChannelId !== this.options.voiceChannelId ||
            request.trackReference !== this.options.trackReference
        ) {
            throw new VoiceSmokeFailure(
                "playback: request does not match the configured fixture and channel",
            );
        }

        let connection: VoiceConnection | undefined;
        let player: AudioPlayer | undefined;
        let source: ReadStream | undefined;
        let resource: AudioResource | undefined;
        let failure: { cause: unknown } | undefined;
        let finished = false;
        const abort = new AbortController();
        let rejectFailure: (cause: unknown) => void = () => {};
        const failed = new Promise<never>((_, reject) => {
            rejectFailure = reject;
        });

        // An error can arrive before the first state wait has installed its race.
        void failed.catch(() => {});
        const fail = (cause: unknown) => {
            if (!finished && !failure) {
                failure = { cause };
                rejectFailure(cause);
            }
        };
        const connectionChanged = (
            _previous: VoiceConnectionState,
            next: VoiceConnectionState,
        ) => {
            if (
                next.status === VoiceConnectionStatus.Disconnected ||
                next.status === VoiceConnectionStatus.Destroyed
            ) {
                fail(
                    new VoiceSmokeFailure(
                        "voice connection: disconnected before completion",
                    ),
                );
            }
        };
        const cancelled = () => fail(this.options.signal?.reason);

        this.options.signal?.addEventListener("abort", cancelled, {
            once: true,
        });
        const wait = <T>(
            operation: Promise<T>,
            milliseconds: number,
            phase: string,
        ) =>
            withDeadline(
                Promise.race([operation, failed]),
                milliseconds,
                phase,
            );

        try {
            if (this.options.signal?.aborted) {
                throw this.options.signal.reason;
            }

            source = createReadStream(this.options.sourcePath);
            source.on("error", fail);
            resource = createAudioResource(source, {
                inputType: StreamType.OggOpus,
                inlineVolume: false,
            });
            resource.playStream.on("error", fail);
            player = createAudioPlayer({
                behaviors: { noSubscriber: NoSubscriberBehavior.Pause },
            });
            player.on("error", fail);
            connection = joinVoiceChannel({
                guildId: request.guildId,
                channelId: request.voiceChannelId,
                adapterCreator: this.options.adapterCreator,
                selfDeaf: true,
                selfMute: false,
            });
            connection.on("error", fail);
            connection.on("stateChange", connectionChanged);
            await wait(
                entersState(
                    connection,
                    VoiceConnectionStatus.Ready,
                    abort.signal,
                ),
                voiceSmokeTimeouts.connection,
                "voice connection",
            );

            if (!connection.subscribe(player)) {
                throw new VoiceSmokeFailure("voice subscription");
            }

            player.play(resource);
            await wait(
                entersState(player, AudioPlayerStatus.Playing, abort.signal),
                voiceSmokeTimeouts.start,
                "audio start",
            );
            await wait(
                entersState(player, AudioPlayerStatus.Idle, abort.signal),
                voiceSmokeTimeouts.finish,
                "audio finish",
            );

            if (!resource.ended || resource.playbackDuration === 0) {
                throw new VoiceSmokeFailure(
                    "audio finish: resource was not consumed",
                );
            }
        } catch (cause: unknown) {
            failure ??= { cause };
        } finally {
            finished = true;
            abort.abort();
            // Every release is attempted; a secondary failure never replaces the first cause.
            const release = (operation: () => void) => {
                try {
                    operation();
                } catch (cause: unknown) {
                    failure ??= { cause };
                }
            };

            release(() => {
                player?.stop(true);
            });
            release(() => {
                resource?.playStream.destroy();
            });
            release(() => {
                source?.destroy();
            });
            release(() => {
                if (
                    connection &&
                    connection.state.status !== VoiceConnectionStatus.Destroyed
                ) {
                    connection.destroy();
                }
            });
            connection?.off("stateChange", connectionChanged);
            this.options.signal?.removeEventListener("abort", cancelled);
            // Error listeners stay inert on the released objects to absorb late stream/SDK errors.
        }

        if (failure) {
            throw failure.cause;
        }
    }
}
