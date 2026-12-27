import { describe, expect, it, vi } from "vitest";

import { VisualizationFeed } from "@discordmusic/web/features/visualization/visualization.js";
import type { BrowserPlayback } from "@discordmusic/web/api/playback.js";
import { sessionRequest, sessionTrack } from "../support/session-fixture.js";

function setup() {
    const snapshot: BrowserPlayback = {
        runtimeId: "43acdf53-47f8-43ce-978c-4f2251d5250a",
        guildId: sessionRequest.guildId,
        sessionId: "e6e562f2-98ca-4eb4-89e1-1c5cdd9502b1",
        currentItemId: "628f2f89-c9f2-4c35-874e-e6efe947f872",
        voiceChannelId: sessionRequest.voiceChannelId,
        revision: 2,
        queueVersion: 1,
        controlVersion: 0,
        state: "playing",
        positionMs: 1000,
        pauseRequested: false,
        upcoming: [],
        history: [],
        track: sessionTrack,
        tracks: [sessionTrack],
        error: null,
        cleanupComplete: null,
    };
    const feed = new VisualizationFeed();

    feed.bind(snapshot, true);
    const event = (sequence = 10, binding = snapshot) => ({
        runtimeId: binding.runtimeId,
        guildId: binding.guildId,
        sessionId: binding.sessionId,
        currentItemId: binding.currentItemId,
        revision: binding.revision,
        status: "ready",
        reason: null,
        frame: {
            sequence,
            positionMs: sequence * 100,
            playbackPositionMs: sequence * 100 + 40,
            rms: 50,
            peak: 120,
            bands: Array<number>(16).fill(80),
        },
    });

    return { feed, snapshot, event };
}

describe("browser visualization protocol and current-frame lifecycle", () => {
    it("should_copy_only_public_features_when_current_event_is_valid", () => {
        //given
        const { feed, event } = setup();

        //when
        feed.accept(
            JSON.stringify({
                ...event(),
                private: "not retained",
                frame: { ...event().frame, private: "not retained" },
            }),
            0,
        );
        //then
        expect(feed.read(1000)).toMatchObject({
            status: "ready",
            playing: true,
            frame: { sequence: 10 },
        });
        expect(JSON.stringify(feed.read(0))).not.toContain("not retained");
    });
    it.each(["runtimeId", "guildId", "sessionId", "currentItemId", "revision"])(
        "should_ignore_foreign_binding_without_refreshing_age_when_%s_changes",
        (field) => {
            //given
            const { feed, event } = setup();

            feed.accept(JSON.stringify(event()), 0);
            //when
            feed.accept(
                JSON.stringify({
                    ...event(11),
                    [field]: field === "revision" ? 99 : "another",
                }),
                950,
            );
            //then
            expect(feed.read(1001)).toMatchObject({
                status: "stale",
                frame: { sequence: 10 },
            });
        },
    );
    it.each([
        { sequence: 0 },
        { sequence: 6001 },
        { positionMs: 1001 },
        { playbackPositionMs: 999 },
        { playbackPositionMs: 1251 },
        { playbackPositionMs: 1000.5 },
        { rms: 256 },
        { peak: -1 },
        { bands: [1, 2] },
        { bands: Array(16).fill(null) },
        { bands: Array(16) },
    ])(
        "should_disable_only_visual_data_when_frame_contract_is_invalid_%j",
        (change) => {
            //given
            const { feed, event, snapshot } = setup();

            //when
            feed.accept(
                JSON.stringify({
                    ...event(),
                    frame: { ...event().frame, ...change },
                }),
                0,
            );
            //then
            expect(feed.read(0)).toMatchObject({
                status: "invalid",
                frame: null,
            });
            expect(snapshot.state).toBe("playing");
        },
    );
    it.each([
        "broken JSON",
        "null",
        "[]",
        JSON.stringify({ padding: "я".repeat(700) }),
    ])(
        "should_bound_parsing_and_keep_subscription_usable_when_payload_is_%s",
        (payload) => {
            //given
            const { feed, event } = setup();

            //when
            expect(() => feed.accept(payload, 0)).not.toThrow();
            //then
            expect(feed.read(0).status).toBe("invalid");
            feed.accept(JSON.stringify(event()), 1);
            expect(feed.read(1).status).toBe("ready");
        },
    );
    it("should_keep_last_sequence_and_age_when_duplicate_or_older_frame_arrives", () => {
        //given
        const { feed, event } = setup();

        feed.accept(JSON.stringify(event()), 0);
        //when
        feed.accept(JSON.stringify(event()), 900);
        feed.accept(JSON.stringify(event(9)), 950);
        //then
        expect(feed.read(1001)).toMatchObject({
            status: "stale",
            frame: { sequence: 10 },
        });
    });
    it("should_hold_paused_frame_across_revision_and_wait_for_fresh_data_after_resume", () => {
        //given
        const { feed, snapshot, event } = setup();

        feed.accept(JSON.stringify(event()), 0);
        //when
        feed.bind({
            ...snapshot,
            state: "paused",
            revision: snapshot.revision + 1,
            positionMs: 1040,
        });
        //then
        expect(feed.read(20000)).toMatchObject({
            status: "ready",
            paused: true,
            frame: { sequence: 10 },
        });
        const resumed = { ...snapshot, revision: snapshot.revision + 2 };

        feed.bind(resumed);
        expect(feed.read(20001).status).toBe("stale");
        feed.accept(JSON.stringify(event(11, resumed)), 20002);
        expect(feed.read(20002)).toMatchObject({
            status: "ready",
            playing: true,
            frame: { sequence: 11 },
        });
    });
    it("should_clear_old_resource_and_allow_new_sequence_when_item_changes", () => {
        //given
        const { feed, snapshot, event } = setup();

        feed.accept(JSON.stringify(event(500)), 0);
        const next = {
            ...snapshot,
            currentItemId: "next-item",
            revision: snapshot.revision + 1,
        };

        //when
        feed.bind(next);
        feed.accept(JSON.stringify(event(501)), 100);
        //then
        expect(feed.read(100)).toMatchObject({
            status: "warming",
            frame: null,
        });
        feed.accept(JSON.stringify(event(1, next)), 200);
        expect(feed.read(200).frame?.sequence).toBe(1);
    });
    it("should_require_fresh_stream_snapshot_when_connection_reopens", () => {
        //given
        const { feed, snapshot, event } = setup();

        feed.accept(JSON.stringify(event(100)), 0);
        //when
        feed.disconnect();
        feed.bind(snapshot);
        feed.accept(JSON.stringify(event()), 20);
        //then
        expect(feed.read(20)).toMatchObject({ status: "offline", frame: null });
        feed.bind(snapshot, true);
        feed.accept(JSON.stringify(event()), 30);
        expect(feed.read(30).frame?.sequence).toBe(10);
    });
    it("should_clear_terminal_state_and_stop_notifying_when_listener_is_removed", () => {
        //given
        const { feed, snapshot, event } = setup();
        const listener = vi.fn();
        const remove = feed.subscribe(listener);

        feed.accept(JSON.stringify(event()), 0);
        //when
        remove();
        feed.bind({
            ...snapshot,
            state: "stopped",
            revision: snapshot.revision + 1,
        });
        feed.accept(JSON.stringify(event(11)), 100);
        //then
        expect(feed.read(100)).toMatchObject({
            status: "waiting",
            frame: null,
        });
        expect(listener).toHaveBeenCalledOnce();
    });
    it("should_preserve_reason_contract_when_optional_analysis_is_unavailable", () => {
        //given
        const { feed, event } = setup();

        //when
        feed.accept(
            JSON.stringify({
                ...event(),
                status: "unavailable",
                reason: "ANALYSIS_CAPACITY",
                frame: null,
            }),
            0,
        );
        //then
        expect(feed.read(0)).toMatchObject({
            status: "unavailable",
            frame: null,
        });
        feed.accept(
            JSON.stringify({
                ...event(),
                status: "unavailable",
                reason: "private failure",
                frame: null,
            }),
            1,
        );
        expect(feed.read(1).status).toBe("invalid");
    });
});
