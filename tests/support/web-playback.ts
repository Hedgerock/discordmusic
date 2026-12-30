import { vi } from "vitest";

import { QueueSessions } from "@discordmusic/adapters/session/queue-sessions.js";
import { queueRuntimeFromRunner } from "./queue-runtime.js";
import { StartPlaylistPlayback } from "@discordmusic/core/use-case/start-playlist-playback.js";
import type { PlaylistStartPort } from "@discordmusic/core/port/playlist-start-port.js";
import { ChangeQueue } from "@discordmusic/core/use-case/change-queue.js";
import type { QueueCommandsPort } from "@discordmusic/core/port/queue-commands-port.js";
import {
    ReadPlayback,
    SetPlaybackPaused,
    StartPlayback,
    StopPlayback,
} from "@discordmusic/core/use-case/control-playback.js";
import type { PlaybackAccessPort } from "@discordmusic/core/port/playback-access-port.js";
import type { PlaybackSessionsPort } from "@discordmusic/core/port/playback-sessions-port.js";
import type { WebPlaybackOptions } from "@discordmusic/adapters/http/web-playback-handler.js";
import {
    controlledRunner,
    sessionRequest,
    sessionTrack,
} from "./session-fixture.js";
import type { FeatureReading } from "@discordmusic/adapters/audio/audio-features.js";

export function createWebPlayback(
    track = sessionTrack,
    settings: {
        guildIds?: readonly string[];
        commandCapacity?: number;
        now?: () => number;
        visualization?: (
            itemId: string,
            positionMs: number,
        ) => FeatureReading | undefined;
    } = {},
) {
    const runner = controlledRunner();
    const controls = {
        read: true,
        control: true,
        ready: true,
        autoPlaying: false,
        sourceFailure: false,
        cleanupComplete: true,
        cleanupConfirmation: undefined as Promise<boolean> | undefined,
        positionMs: 0,
        pauses: 0,
        resumes: 0,
        starts: 0,
        stops: 0,
    };
    const sessions = new QueueSessions({
        ...settings,
        guildIds: settings.guildIds ?? [sessionRequest.guildId],
        tracks: [track],
        isReady: () => controls.ready,
        createRuntime: (queue, parent, changed, waitForUpcoming) => {
            const runtime = queueRuntimeFromRunner(
                queue,
                parent,
                changed,
                (request, signal, state, attach) => {
                    attach?.({
                        pause: () => {
                            controls.pauses++;

                            return true;
                        },
                        resume: () => {
                            controls.resumes++;

                            return true;
                        },
                        positionMs: () => controls.positionMs,
                    });
                    controls.starts++;
                    const promise = runner.run(request, signal, state, attach);
                    const current = runner.runs.at(-1)!;
                    const stop = () => {
                        controls.stops++;
                        current.result.resolve({
                            outcome: "stopped",
                            cleanupComplete: controls.cleanupComplete,
                        });
                    };

                    signal.addEventListener("abort", stop, { once: true });

                    if (signal.aborted) {
                        stop();
                    }

                    if (controls.autoPlaying) {
                        state("playing");
                    }

                    if (controls.sourceFailure) {
                        current.result.resolve({
                            outcome: "failed",
                            cleanupComplete: true,
                            error: {
                                code: "SOURCE_UNAVAILABLE",
                                message: "Source unavailable.",
                            },
                        });
                    }

                    return promise.finally(() =>
                        signal.removeEventListener("abort", stop),
                    );
                },
                () => {
                    controls.positionMs = 0;
                },
                waitForUpcoming,
            );

            return {
                ...runtime,
                cleanupConfirmation: controls.cleanupConfirmation,
                ...(settings.visualization
                    ? { visualization: settings.visualization }
                    : {}),
            };
        },
    });
    const check = vi
        .fn<PlaybackAccessPort["check"]>()
        .mockImplementation(async (_guild, _actor, channel, action) => {
            if (!controls.read) {
                return { status: "rejected", code: "FORBIDDEN" };
            }

            return {
                status: "available",
                actorVoiceChannelId: controls.control ? channel : null,
                canView: true,
                canConnect: action === "read" || controls.control,
                botCanPlay: true,
            };
        });
    const options: WebPlaybackOptions = {
        retainQueue: (guildId, sessionId) =>
            sessions.retainQueue(guildId, sessionId),
        track,
        position: (guildId) => sessions.position(guildId),
        ...(settings.visualization
            ? {
                  visualization: (guildId: string) =>
                      sessions.visualization(guildId),
              }
            : {}),
        subscribe: (guildId, changed) => sessions.subscribe(guildId, changed),
        commands: (signal, assertCurrent) => {
            const guard = () => {
                assertCurrent();
                signal.throwIfAborted();
            };
            const port: PlaybackSessionsPort &
                QueueCommandsPort &
                PlaylistStartPort = {
                startPlaylist: (request) => {
                    guard();

                    return sessions.startPlaylist(request);
                },
                mutateQueue: (request) => {
                    guard();

                    return sessions.mutateQueue(request);
                },
                read: (guildId) => sessions.read(guildId),
                start: (input) => {
                    guard();

                    return sessions.start(input);
                },
                setPaused: (request) => {
                    guard();

                    return sessions.setPaused(request);
                },
                stop: (guildId, sessionId) => {
                    guard();

                    return sessions.stop(guildId, sessionId);
                },
            };

            return {
                startPlaylist: new StartPlaylistPlayback({ check }, port),
                queue: new ChangeQueue({ check }, port),
                start: new StartPlayback({ check }, port),
                stop: new StopPlayback({ check }, port),
                read: new ReadPlayback({ check }, port),
                pause: new SetPlaybackPaused({ check }, port),
            };
        },
    };

    return { options, controls, sessions, check, runs: runner.runs };
}
