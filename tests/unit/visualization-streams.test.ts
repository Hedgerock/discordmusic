import { EventEmitter } from "node:events";
import type { IncomingMessage, ServerResponse } from "node:http";

import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest";

import { PlaybackStreams } from "@discordmusic/adapters/http/playback-streams.js";
import { visualizationEvent } from "@discordmusic/adapters/audio/visualization-event.js";
import { WebSessions } from "@discordmusic/adapters/auth/web-sessions.js";
import type { PlaybackSession } from "@discordmusic/core/model/playback-session.js";
import { createWebPlayback } from "../support/web-playback.js";
import { deferred, sessionRequest } from "../support/session-fixture.js";

async function setup(blockFirstVisual = false) {
    vi.useFakeTimers({
        toFake: [
            "Date",
            "setTimeout",
            "clearTimeout",
            "setInterval",
            "clearInterval",
            "performance",
        ],
    });
    const app = createWebPlayback();

    app.controls.autoPlaying = true;
    app.sessions.start(sessionRequest);
    await Promise.resolve();
    let snapshot: PlaybackSession = {
        ...app.sessions.read(sessionRequest.guildId)!,
        state: "playing",
        positionMs: 1000,
    };
    const store = new WebSessions();
    const pending = store.begin();

    store.claim(pending.attempt.state, pending.browser);
    const created = store.finish(pending.attempt, {
        user: { id: sessionRequest.actorId, displayName: "Listener" },
        accessToken: "private-token",
        expiresAt: Date.now() + 60000,
    });
    let changed = () => {};
    const read = vi.fn(async () => snapshot);
    const getter = vi.fn(() =>
        visualizationEvent(snapshot, {
            itemId: snapshot.currentItemId,
            status: "ready",
            reason: null,
            frame: {
                sequence: Math.floor(snapshot.positionMs / 100),
                positionMs: Math.floor(snapshot.positionMs / 100) * 100,
                playbackPositionMs: snapshot.positionMs,
                rms: 20,
                peak: 50,
                bands: Array<number>(16).fill(30),
            },
        }),
    );
    const writes: { at: number; data: string }[] = [];
    let blocked = blockFirstVisual;
    const response = Object.assign(new EventEmitter(), {
        destroyed: false,
        writeHead: vi.fn(),
        flushHeaders: vi.fn(),
        end: vi.fn(),
        destroy: vi.fn(),
        write: vi.fn((data: string) => {
            writes.push({ at: performance.now(), data });

            if (data.startsWith("event: visualization") && blocked) {
                blocked = false;

                return false;
            }

            return true;
        }),
    });
    const streams = new PlaybackStreams({
        subscribe: (_guild, listener) => {
            changed = listener;

            return () => {};
        },
        visualization: getter,
        maxStreams: 1,
        position: () => ({
            runtimeId: snapshot.runtimeId,
            guildId: snapshot.guildId,
            sessionId: snapshot.sessionId,
            currentItemId: snapshot.currentItemId,
            revision: snapshot.revision,
            positionMs: snapshot.positionMs,
        }),
    });
    const unsubscribe = store.onInvalidated((key) => streams.revoke(key));

    onTestFinished(async () => {
        streams.close();
        unsubscribe();
        store.close();
        await app.sessions.close();
    });
    const open = () =>
        streams.open(
            new EventEmitter() as IncomingMessage,
            response as unknown as ServerResponse,
            sessionRequest.guildId,
            {
                session: created.session,
                signal: new AbortController().signal,
                assertCurrent: () => {
                    if (!store.get(created.token)) {
                        throw new Error("session ended");
                    }
                },
                read,
            },
        );
    const frames = () =>
        writes
            .filter((item) => item.data.startsWith("event: visualization"))
            .map((item) => ({
                at: item.at,
                value: JSON.parse(
                    item.data.split("data: ")[1]!.trim(),
                ) as Record<string, unknown>,
            }));

    return {
        app,
        store,
        created,
        response,
        streams,
        read,
        getter,
        writes,
        open,
        frames,
        change: () => changed(),
        get: () => snapshot,
        set: (value: PlaybackSession) => {
            snapshot = value;
        },
    };
}
afterEach(() => vi.useRealTimers());

describe("authorized visualization SSE", () => {
    it("should_limit_frames_to_ten_hertz_without_reauthorizing_each_audio_sample", async () => {
        //given
        const app = await setup();

        await app.open();

        //when
        for (let i = 0; i < 10; i++) {
            app.set({ ...app.get(), positionMs: app.get().positionMs + 100 });
            await vi.advanceTimersByTimeAsync(100);
        }

        //then
        const frames = app.frames();

        expect(frames).toHaveLength(11);
        expect(
            frames
                .slice(1)
                .every((item, index) => item.at - frames[index]!.at >= 100),
        ).toBe(true);
        expect(app.read).toHaveBeenCalledOnce();
        expect(
            app.writes.some((item) => item.data.startsWith("event: position")),
        ).toBe(true);
        expect(
            frames.every(
                (item) =>
                    Buffer.byteLength(JSON.stringify(item.value), "utf8") <=
                    1024,
            ),
        ).toBe(true);
    });

    it("should_suspend_features_until_new_revision_is_authorized", async () => {
        //given
        const app = await setup();

        await app.open();
        const gate = deferred<PlaybackSession>();

        app.set({
            ...app.get(),
            revision: app.get().revision + 1,
            positionMs: 1100,
        });
        app.read.mockReturnValueOnce(gate.promise);
        //when
        app.change();
        await vi.advanceTimersByTimeAsync(200);
        expect(app.frames()).toHaveLength(1);
        gate.resolve(app.get());
        await vi.advanceTimersByTimeAsync(0);
        //then
        expect(app.frames()).toHaveLength(2);
        expect(app.frames()[1]!.value.revision).toBe(app.get().revision);
        const newestSnapshot = app.writes.findLastIndex((item) =>
            item.data.includes("event: playback"),
        );
        const newestFeature = app.writes.findLastIndex((item) =>
            item.data.startsWith("event: visualization"),
        );

        expect(newestSnapshot).toBeLessThan(newestFeature);
    });

    it("should_drain_only_latest_features_after_fresh_access_when_buffer_is_full", async () => {
        //given
        const app = await setup(true);

        await app.open();
        //when
        app.set({
            ...app.get(),
            revision: app.get().revision + 1,
            positionMs: 1800,
        });
        app.change();
        await vi.advanceTimersByTimeAsync(1000);
        expect(app.writes).toHaveLength(2);
        expect(app.getter).toHaveBeenCalledOnce();
        app.response.emit("drain");
        await vi.advanceTimersByTimeAsync(0);
        //then
        expect(app.read).toHaveBeenCalledTimes(2);
        expect(app.frames()).toHaveLength(2);
        expect(app.frames()[1]!.value.frame).toMatchObject({
            sequence: 18,
            positionMs: 1800,
        });
    });

    it("should_destroy_buffered_socket_and_cancel_timers_when_logout_revokes_session", async () => {
        //given
        const app = await setup(true);

        await app.open();
        //when
        app.store.logout(app.created.session);
        const calls = app.getter.mock.calls.length;

        await vi.advanceTimersByTimeAsync(2000);
        //then
        expect(app.response.destroy).toHaveBeenCalledOnce();
        expect(app.streams.hasCapacity(app.created.session.key)).toBe(true);
        expect(app.getter).toHaveBeenCalledTimes(calls);
        expect(app.app.sessions.read(sessionRequest.guildId)!.state).toBe(
            "playing",
        );
    });

    it("should_keep_music_stream_open_when_optional_visualization_getter_throws", async () => {
        //given
        const app = await setup();

        app.getter.mockImplementationOnce(() => {
            throw new Error("private analyzer error");
        });
        //when
        await app.open();
        app.set({ ...app.get(), positionMs: 1100 });
        await vi.advanceTimersByTimeAsync(1000);
        //then
        expect(app.response.end).not.toHaveBeenCalled();
        expect(app.frames()).toHaveLength(1);
        expect(
            app.writes.some((item) => item.data.startsWith("event: position")),
        ).toBe(true);
        expect(app.writes.every((item) => !item.data.includes("private"))).toBe(
            true,
        );
    });

    it("should_not_repeat_a_ready_sequence_when_only_pause_revision_changes", async () => {
        //given
        const app = await setup();

        await app.open();
        //when
        app.set({
            ...app.get(),
            revision: app.get().revision + 1,
            state: "paused",
            pauseRequested: true,
        });
        app.change();
        await vi.advanceTimersByTimeAsync(500);
        //then
        expect(app.frames()).toHaveLength(1);
        expect(app.read).toHaveBeenCalledTimes(2);
        expect(
            app.writes.filter((item) => item.data.includes("event: playback")),
        ).toHaveLength(2);
    });

    it("should_not_install_timers_after_logout_during_initial_feature_read", async () => {
        //given
        const app = await setup();
        const playbackTimers = vi.getTimerCount();

        app.getter.mockImplementationOnce(() => {
            app.store.logout(app.created.session);

            return undefined;
        });
        //when
        await app.open();
        app.store.close();
        //then
        expect(app.response.end).toHaveBeenCalledOnce();
        expect(app.frames()).toHaveLength(0);
        expect(vi.getTimerCount()).toBe(playbackTimers);
        await app.app.sessions.close();
        expect(vi.getTimerCount()).toBe(0);
    });
});
