import { EventEmitter } from "node:events";
import type { IncomingMessage, ServerResponse } from "node:http";

import { afterEach, describe, expect, it, vi } from "vitest";

import { DiagnosticLog } from "@discordmusic/adapters/diagnostics/diagnostic-log.js";
import {
    playbackSnapshotLimitBytes,
    PlaybackStreams,
} from "@discordmusic/adapters/http/playback-streams.js";
import { WebSessions } from "@discordmusic/adapters/auth/web-sessions.js";
import { createWebPlayback } from "../support/web-playback.js";
import { deferred, sessionRequest } from "../support/session-fixture.js";

function signedIn() {
    const store = new WebSessions();
    const pending = store.begin();

    store.claim(pending.attempt.state, pending.browser);
    const created = store.finish(pending.attempt, {
        user: { id: sessionRequest.actorId, displayName: "Listener" },
        accessToken: "private",
        expiresAt: Date.now() + 60_000,
    });

    return { store, created };
}
describe("bounded playback observers", () => {
    afterEach(() => vi.useRealTimers());
    it.each([
        "response_closed",
        "request_aborted",
        "context_aborted",
        "session_revoked",
        "server_shutdown",
        "backpressure_timeout",
        "read_failed",
    ] as const)(
        "should_report_close_once_and_release_resources_when_reason_is_%s",
        async (reason) => {
            //given
            vi.useFakeTimers();
            const { store, created } = signedIn();
            const playback = createWebPlayback();
            const snapshot = playback.sessions.read(sessionRequest.guildId)!;
            const records: Record<string, unknown>[] = [];
            const unsubscribe = vi.fn();
            const streams = new PlaybackStreams({
                subscribe: () => unsubscribe,
                checkIntervalMs: 100000,
                heartbeatMs: 100000,
                ...(reason === "read_failed"
                    ? {
                          position: () => {
                              throw new Error("private-position");
                          },
                      }
                    : {}),
            });
            const request = new EventEmitter();
            const response = Object.assign(new EventEmitter(), {
                destroyed: false,
                writeHead: vi.fn(),
                flushHeaders: vi.fn(),
                write: vi.fn(() => reason !== "backpressure_timeout"),
                end: vi.fn(),
                destroy: vi.fn(),
            });
            const abort = new AbortController();

            //when
            await streams.open(
                request as IncomingMessage,
                response as unknown as ServerResponse,
                sessionRequest.guildId,
                {
                    session: created.session,
                    signal: abort.signal,
                    assertCurrent: () => {},
                    read: async () => snapshot,
                    trace: new DiagnosticLog((line) =>
                        records.push(JSON.parse(line)),
                    ).scope({
                        requestId: "abc",
                    }),
                },
            );

            if (reason === "response_closed") {
                response.emit("close");
            } else if (reason === "request_aborted") {
                request.emit("aborted");
            } else if (reason === "context_aborted") {
                abort.abort();
            } else if (reason === "session_revoked") {
                streams.revoke(created.session.key);
            } else if (reason === "server_shutdown") {
                streams.close();
            } else {
                await vi.advanceTimersByTimeAsync(5000);
            }

            streams.close();
            //then
            expect(
                records.filter((record) => record.event === "sse.close"),
            ).toMatchObject([{ reason, opened: true, requestId: "abc" }]);
            expect(unsubscribe).toHaveBeenCalledOnce();
            expect(
                response.listenerCount("drain") +
                    response.listenerCount("close") +
                    request.listenerCount("aborted"),
            ).toBe(0);

            if (reason === "backpressure_timeout") {
                expect(response.destroy).toHaveBeenCalledOnce();
            }

            store.close();
            expect(vi.getTimerCount()).toBe(0);
        },
    );
    it("should_reject_oversized_initial_snapshot_before_headers_and_release_subscription", async () => {
        //given
        const { store, created } = signedIn();
        const playback = createWebPlayback();

        playback.sessions.start(sessionRequest);
        const snapshot = playback.sessions.read(sessionRequest.guildId)!;
        const unsubscribe = vi.fn();
        const streams = new PlaybackStreams({
            subscribe: () => unsubscribe,
            maxStreams: 1,
        });
        const response = Object.assign(new EventEmitter(), {
            destroyed: false,
            writeHead: vi.fn(),
            flushHeaders: vi.fn(),
            write: vi.fn(),
            end: vi.fn(),
        });

        //when & then
        await expect(
            streams.open(
                new EventEmitter() as IncomingMessage,
                response as unknown as ServerResponse,
                sessionRequest.guildId,
                {
                    session: created.session,
                    signal: new AbortController().signal,
                    assertCurrent: () => {},
                    read: async () => ({
                        ...snapshot,
                        track: {
                            ...snapshot.track!,
                            attribution: "x".repeat(playbackSnapshotLimitBytes),
                        },
                    }),
                },
            ),
        ).rejects.toMatchObject({ code: "SNAPSHOT_TOO_LARGE", status: 503 });
        expect(response.writeHead).not.toHaveBeenCalled();
        expect(response.write).not.toHaveBeenCalled();
        expect(unsubscribe).toHaveBeenCalledOnce();
        expect(streams.hasCapacity(created.session.key)).toBe(true);
        expect(playback.sessions.read(sessionRequest.guildId)!.state).toBe(
            "starting",
        );
        streams.close();
        store.close();
        await playback.sessions.close();
    });
    it("should_notify_rotation_and_logout_when_another_observer_throws", () => {
        //given
        const { store, created } = signedIn();
        const observed = vi.fn();

        store.onInvalidated(() => {
            throw new Error("observer failure");
        });
        const unsubscribe = store.onInvalidated(observed);
        const pending = store.begin(undefined, created.token);

        store.claim(pending.attempt.state, pending.browser);
        //when
        const next = store.finish(
            pending.attempt,
            {
                user: created.session.user,
                accessToken: "new",
                expiresAt: Date.now() + 60_000,
            },
            created.token,
        );

        store.logout(next.session);
        unsubscribe();
        store.close();
        //then
        expect(observed.mock.calls).toEqual([
            [created.session.key],
            [next.session.key],
        ]);
    });
    it("should_notify_on_expiry_when_store_prunes_session", () => {
        //given
        vi.useFakeTimers();
        const { store, created } = signedIn();
        const observed = vi.fn();

        store.onInvalidated(observed);
        //when
        vi.advanceTimersByTime(60_000);
        expect(store.get(created.token)).toBeUndefined();
        //then
        expect(observed).toHaveBeenCalledWith(created.session.key);
        store.close();
    });
    it("should_isolate_observers_and_release_subscription_when_listener_is_removed", async () => {
        //given
        const playback = createWebPlayback();
        const observed = vi.fn();

        playback.sessions.subscribe(sessionRequest.guildId, () => {
            throw new Error("observer failed");
        });
        const unsubscribe = playback.sessions.subscribe(
            sessionRequest.guildId,
            observed,
        );

        //when
        playback.sessions.start(sessionRequest);
        await vi.waitFor(() => expect(playback.runs).toHaveLength(1));
        playback.runs[0]!.state("playing");
        unsubscribe();
        await playback.sessions.close();
        //then
        expect(observed).toHaveBeenCalledTimes(2);
        expect(playback.sessions.read(sessionRequest.guildId)?.state).toBe(
            "stopped",
        );
    });
    it("should_drop_slow_stream_and_release_slot_when_socket_buffer_is_full", async () => {
        //given
        vi.useFakeTimers();
        const { store, created } = signedIn();
        const playback = createWebPlayback();
        const unsubscribe = vi.fn();
        const subscriptions = new PlaybackStreams({
            subscribe: () => unsubscribe,
            maxStreams: 1,
        });
        const request = new EventEmitter() as IncomingMessage;
        const response = Object.assign(new EventEmitter(), {
            destroyed: false,
            writeHead: vi.fn(),
            flushHeaders: vi.fn(),
            write: vi.fn().mockReturnValue(false),
            end: vi.fn(),
            destroy: vi.fn(),
        });

        //when
        await subscriptions.open(
            request,
            response as unknown as ServerResponse,
            sessionRequest.guildId,
            {
                session: created.session,
                signal: new AbortController().signal,
                assertCurrent: () => {},
                read: async () =>
                    playback.sessions.read(sessionRequest.guildId)!,
            },
        );
        //then
        expect(response.destroy).not.toHaveBeenCalled();
        await vi.advanceTimersByTimeAsync(5_000);
        expect(response.destroy).toHaveBeenCalledOnce();
        expect(unsubscribe).toHaveBeenCalledOnce();
        expect(subscriptions.hasCapacity(created.session.key)).toBe(true);
        subscriptions.close();
        store.close();
        await playback.sessions.close();
    });

    it("should_reauthorize_latest_snapshot_after_drain_without_buffering_intermediate_frames", async () => {
        //given
        vi.useFakeTimers();
        const { store, created } = signedIn();
        const playback = createWebPlayback();

        playback.controls.autoPlaying = true;
        const read = vi.fn(async () =>
            playback.sessions.read(sessionRequest.guildId)!,
        );
        const streams = new PlaybackStreams({
            subscribe: playback.options.subscribe,
        });
        const response = Object.assign(new EventEmitter(), {
            destroyed: false,
            writeHead: vi.fn(),
            flushHeaders: vi.fn(),
            write: vi.fn().mockReturnValue(false),
            end: vi.fn(),
            destroy: vi.fn(),
        });

        await streams.open(
            new EventEmitter() as IncomingMessage,
            response as unknown as ServerResponse,
            sessionRequest.guildId,
            {
                session: created.session,
                signal: new AbortController().signal,
                assertCurrent: () => {},
                read,
            },
        );
        //when
        playback.sessions.start(sessionRequest);
        await vi.advanceTimersByTimeAsync(0);
        expect(read).toHaveBeenCalledOnce();
        expect(response.write).toHaveBeenCalledOnce();
        response.write.mockReturnValue(true);
        response.emit("drain");
        await vi.advanceTimersByTimeAsync(0);
        //then
        expect(read).toHaveBeenCalledTimes(2);
        expect(response.write).toHaveBeenCalledTimes(2);
        expect(response.write.mock.calls[1]![0]).toContain('"state":"playing"');
        streams.close();
        store.close();
        await playback.sessions.close();
        expect(response.listenerCount("drain")).toBe(0);
        expect(vi.getTimerCount()).toBe(0);
    });
    it("should_destroy_buffered_stream_immediately_when_session_is_revoked", async () => {
        //given
        vi.useFakeTimers();
        const { store, created } = signedIn();
        const playback = createWebPlayback();
        const streams = new PlaybackStreams({
            subscribe: playback.options.subscribe,
        });

        store.onInvalidated((key) => streams.revoke(key));
        const response = Object.assign(new EventEmitter(), {
            destroyed: false,
            writeHead: vi.fn(),
            flushHeaders: vi.fn(),
            write: vi.fn().mockReturnValue(false),
            end: vi.fn(),
            destroy: vi.fn(),
        });

        await streams.open(
            new EventEmitter() as IncomingMessage,
            response as unknown as ServerResponse,
            sessionRequest.guildId,
            {
                session: created.session,
                signal: new AbortController().signal,
                assertCurrent: () => {},
                read: async () =>
                    playback.sessions.read(sessionRequest.guildId)!,
            },
        );
        //when
        store.logout(created.session);
        response.emit("drain");
        await vi.advanceTimersByTimeAsync(5_000);
        //then
        expect(response.destroy).toHaveBeenCalledOnce();
        expect(response.end).not.toHaveBeenCalled();
        expect(response.write).toHaveBeenCalledOnce();
        expect(response.listenerCount("drain")).toBe(0);
        streams.close();
        store.close();
        await playback.sessions.close();
        expect(vi.getTimerCount()).toBe(0);
    });
    it("should_check_intervening_revision_when_state_changes_during_initial_authorization", async () => {
        //given
        const { store, created } = signedIn();
        const playback = createWebPlayback();
        const initial = playback.sessions.read(sessionRequest.guildId)!;
        const access = deferred<typeof initial>();
        const read = vi
            .fn()
            .mockReturnValueOnce(access.promise)
            .mockImplementation(async () =>
                playback.sessions.read(sessionRequest.guildId)!,
            );
        const subscriptions = new PlaybackStreams({
            subscribe: playback.options.subscribe,
        });
        const response = Object.assign(new EventEmitter(), {
            destroyed: false,
            writeHead: vi.fn(),
            flushHeaders: vi.fn(),
            write: vi.fn().mockReturnValue(true),
            end: vi.fn(),
        });
        const opening = subscriptions.open(
            new EventEmitter() as IncomingMessage,
            response as unknown as ServerResponse,
            sessionRequest.guildId,
            {
                session: created.session,
                signal: new AbortController().signal,
                assertCurrent: () => {},
                read,
            },
        );

        //when
        playback.sessions.start(sessionRequest);
        access.resolve(initial);
        await opening;
        //then
        expect(response.write).toHaveBeenCalledTimes(2);
        expect(response.write.mock.calls[1]![0]).toContain(
            '"state":"starting"',
        );
        subscriptions.close();
        store.close();
        await playback.sessions.close();
    });
});
