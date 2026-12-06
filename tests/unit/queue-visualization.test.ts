import { describe, expect, it, vi } from "vitest";

import type { FeatureReading } from "@discordmusic/adapters/audio/audio-features.js";
import { createWebPlayback } from "../support/web-playback.js";
import {
    sessionRequest as request,
    sessionTrack,
} from "../support/session-fixture.js";

const reading = (itemId: string, positionMs: number): FeatureReading => ({
    itemId,
    status: "ready",
    reason: null,
    frame: {
        sequence: Math.floor(positionMs / 100),
        positionMs: Math.floor(positionMs / 100) * 100,
        playbackPositionMs: positionMs,
        rms: 20,
        peak: 50,
        bands: Array<number>(16).fill(30),
    },
});

describe("queue-bound audio features", () => {
    it("should_sample_current_position_without_advancing_structural_versions", async () => {
        //given
        const getter = vi.fn(reading);
        const app = createWebPlayback(sessionTrack, { visualization: getter });

        app.controls.autoPlaying = true;
        app.sessions.start(request);
        await vi.waitFor(() => expect(app.runs).toHaveLength(1));
        app.controls.positionMs = 1080;
        const before = app.sessions.read(request.guildId)!;
        //when
        const event = app.sessions.visualization(request.guildId)!;
        const after = app.sessions.read(request.guildId)!;

        //then
        expect(event).toMatchObject({
            currentItemId: before.currentItemId,
            revision: before.revision,
            frame: { sequence: 10, positionMs: 1000, playbackPositionMs: 1080 },
        });
        expect([
            after.revision,
            after.queueVersion,
            after.controlVersion,
        ]).toEqual([
            before.revision,
            before.queueVersion,
            before.controlVersion,
        ]);
        expect(getter).toHaveBeenCalledWith(before.currentItemId, 1080);
        await app.sessions.close();
    });

    it("should_discard_read_result_when_queue_changes_during_sampling", async () => {
        //given
        let change = () => {};
        const app = createWebPlayback(sessionTrack, {
            visualization: (itemId, positionMs) => {
                change();

                return reading(itemId, positionMs);
            },
        });

        app.controls.autoPlaying = true;
        app.sessions.start(request);
        await vi.waitFor(() => expect(app.runs).toHaveLength(1));
        app.controls.positionMs = 1000;
        const snapshot = app.sessions.read(request.guildId)!;

        change = () => {
            app.sessions.mutateQueue({
                ...request,
                sessionId: snapshot.sessionId!,
                action: "add",
                requestId: "another-order",
                trackReference: request.trackReference,
                expectedQueueVersion: snapshot.queueVersion,
            });
        };
        //when
        const event = app.sessions.visualization(request.guildId);

        //then
        expect(event).toBeUndefined();
        expect(app.sessions.read(request.guildId)!.upcoming).toHaveLength(1);
        await app.sessions.close();
    });

    it("should_keep_pause_position_and_ignore_old_resource_identity", async () => {
        //given
        let stale = false;
        const app = createWebPlayback(sessionTrack, {
            visualization: (itemId, positionMs) =>
                reading(stale ? "old-item" : itemId, positionMs),
        });

        app.controls.autoPlaying = true;
        const started = app.sessions.start(request);

        if (started.status !== "accepted") {
            throw new Error("admission");
        }

        await vi.waitFor(() => expect(app.runs).toHaveLength(1));
        app.controls.positionMs = 1000;
        const snapshot = app.sessions.read(request.guildId)!;

        app.sessions.setPaused({
            ...request,
            sessionId: started.sessionId,
            currentItemId: snapshot.currentItemId!,
            expectedControlVersion: snapshot.controlVersion,
            paused: true,
        });
        app.controls.positionMs = 1800;
        //when
        const paused = app.sessions.visualization(request.guildId)!;

        stale = true;
        const obsolete = app.sessions.visualization(request.guildId)!;

        //then
        expect(paused.frame?.playbackPositionMs).toBe(1000);
        expect(obsolete).toMatchObject({
            currentItemId: snapshot.currentItemId,
            status: "warming",
            frame: null,
        });
        await app.sessions.close();
    });

    it("should_report_optional_failure_without_failing_or_stopping_playback", async () => {
        //given
        const app = createWebPlayback(sessionTrack, {
            visualization: () => {
                throw new Error("private failure");
            },
        });

        app.controls.autoPlaying = true;
        app.sessions.start(request);
        await vi.waitFor(() => expect(app.runs).toHaveLength(1));
        //when
        const event = app.sessions.visualization(request.guildId)!;

        //then
        expect(event).toMatchObject({
            status: "unavailable",
            reason: "ANALYSIS_FAILED",
            frame: null,
        });
        expect(JSON.stringify(event)).not.toContain("private");
        expect(app.sessions.read(request.guildId)!.state).toBe("playing");
        await app.sessions.close();
        expect(app.sessions.visualization(request.guildId)).toBeUndefined();
    });
});
