import { describe, expect, it } from "vitest";

import {
    publicVisualization,
    visualizationEvent,
} from "@discordmusic/adapters/audio/visualization-event.js";
import { createWebPlayback } from "../support/web-playback.js";
import { sessionRequest } from "../support/session-fixture.js";

function context() {
    const app = createWebPlayback();

    app.sessions.start(sessionRequest);
    const snapshot = app.sessions.read(sessionRequest.guildId)!;
    const reading = {
        itemId: snapshot.currentItemId!,
        status: "ready",
        reason: null,
        frame: {
            sequence: 10,
            positionMs: 1000,
            playbackPositionMs: 1080,
            rms: 20,
            peak: 50,
            bands: Array<number>(16).fill(30),
        },
    };

    return { app, snapshot, reading };
}

describe("public visualization event boundary", () => {
    it("should_bind_current_snapshot_and_strip_private_data_when_features_are_valid", async () => {
        //given
        const { app, snapshot, reading } = context();
        //when
        const event = visualizationEvent(snapshot, {
            ...reading,
            token: "private",
            frame: { ...reading.frame, url: "private-url" },
        });

        //then
        expect(event).toEqual({
            runtimeId: snapshot.runtimeId,
            guildId: snapshot.guildId,
            sessionId: snapshot.sessionId,
            currentItemId: snapshot.currentItemId,
            revision: snapshot.revision,
            status: "ready",
            reason: null,
            frame: reading.frame,
        });
        expect(
            Buffer.byteLength(JSON.stringify(event), "utf8"),
        ).toBeLessThanOrEqual(1024);
        expect(JSON.stringify(event)).not.toContain("private");
        await app.sessions.close();
    });

    it("should_preserve_warming_without_rebinding_old_resource_features", async () => {
        //given
        const { app, snapshot, reading } = context();
        //when
        const event = visualizationEvent(snapshot, {
            ...reading,
            itemId: "old-resource",
        });

        //then
        expect(event).toMatchObject({
            currentItemId: snapshot.currentItemId,
            status: "warming",
            reason: null,
            frame: null,
        });
        await app.sessions.close();
    });

    it.each([
        { sequence: 0 },
        { positionMs: 1100 },
        { playbackPositionMs: 999 },
        { playbackPositionMs: 1251 },
        { bands: Array<number>(16) },
        { peak: NaN },
    ])(
        "should_fail_only_visualization_when_frame_contract_is_invalid_%j",
        async (change) => {
            //given
            const { app, snapshot, reading } = context();
            //when
            const event = visualizationEvent(snapshot, {
                ...reading,
                frame: { ...reading.frame, ...change },
            });

            //then
            expect(event).toMatchObject({
                status: "unavailable",
                reason: "ANALYSIS_FAILED",
                frame: null,
            });
            expect(app.sessions.read(sessionRequest.guildId)!.state).toBe(
                "starting",
            );
            await app.sessions.close();
        },
    );

    it("should_drop_stale_binding_before_serializing_a_frame", async () => {
        //given
        const { app, snapshot, reading } = context();
        const event = visualizationEvent(snapshot, reading)!;

        //when & then
        expect(
            publicVisualization(
                { ...event, revision: event.revision - 1 },
                snapshot,
            ),
        ).toBeUndefined();
        expect(
            publicVisualization({ ...event, sessionId: "another" }, snapshot),
        ).toBeUndefined();
        expect(
            publicVisualization(
                { ...event, currentItemId: "another" },
                snapshot,
            ),
        ).toBeUndefined();
        await app.sessions.close();
    });

    it("should_accept_newer_audio_position_without_changing_snapshot_revision", async () => {
        //given
        const { app, snapshot, reading } = context();
        const event = visualizationEvent(snapshot, reading)!;
        //when
        const result = publicVisualization(event, {
            ...snapshot,
            positionMs: 0,
        });

        //then
        expect(result?.frame?.playbackPositionMs).toBe(1080);
        expect(result?.revision).toBe(snapshot.revision);
        await app.sessions.close();
    });

    it("should_omit_frames_for_terminal_sessions", async () => {
        //given
        const { app, snapshot, reading } = context();

        //when & then
        expect(
            visualizationEvent({ ...snapshot, state: "stopping" }, reading),
        ).toBeUndefined();
        expect(
            visualizationEvent(
                { ...snapshot, state: "completed", cleanupComplete: true },
                reading,
            ),
        ).toBeUndefined();
        await app.sessions.close();
    });
});
