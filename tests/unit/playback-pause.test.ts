import { describe, expect, it, vi } from "vitest";

import { createWebPlayback } from "../support/web-playback.js";
import {
    deferred,
    sessionRequest as request,
} from "../support/session-fixture.js";
import { SetPlaybackPaused } from "@discordmusic/core/use-case/control-playback.js";
import type { PlaybackAccess } from "@discordmusic/core/model/playback-session.js";

async function setup() {
    const app = createWebPlayback();

    app.controls.autoPlaying = true;
    const started = app.sessions.start(request);

    if (started.status !== "accepted") {
        throw new Error("Fixture admission failed.");
    }

    await Promise.resolve();
    const input = {
        ...request,
        sessionId: started.sessionId,
        paused: true,
        expectedControlVersion: 0,
    };

    return { ...app, input };
}
describe("versioned pause and the consumed audio clock", () => {
    it("should_freeze_position_without_reconnecting_when_pause_and_resume_are_applied", async () => {
        //given
        const app = await setup();

        app.controls.positionMs = 12_500;
        const previous = app.sessions.read(request.guildId)!;

        //when
        expect(app.sessions.setPaused(app.input).status).toBe("applied");
        app.controls.positionMs = 30_000;
        const paused = app.sessions.read(request.guildId)!;
        const repeated = app.sessions.setPaused(app.input);
        const resumed = app.sessions.setPaused({
            ...app.input,
            paused: false,
            expectedControlVersion: 1,
        });

        //then
        expect(paused).toMatchObject({
            state: "paused",
            positionMs: 12_500,
            controlVersion: 1,
            sessionId: previous.sessionId,
            revision: previous.revision + 1,
        });
        expect(repeated.status).toBe("unchanged");
        expect(resumed).toMatchObject({
            status: "applied",
            snapshot: { state: "playing", controlVersion: 2 },
        });
        expect(app.controls).toMatchObject({
            starts: 1,
            stops: 0,
            pauses: 1,
            resumes: 1,
        });
        expect(previous.state).toBe("playing");
        expect(Object.isFrozen(paused)).toBe(true);
    });
    it("should_reject_an_old_pause_when_another_tab_already_resumed", async () => {
        //given
        const app = await setup();

        app.sessions.setPaused(app.input);
        app.sessions.setPaused({
            ...app.input,
            paused: false,
            expectedControlVersion: 1,
        });
        //when
        const result = app.sessions.setPaused(app.input);

        //then
        expect(result).toEqual({ status: "rejected", code: "STALE_CONTROL" });
        expect(app.controls.pauses).toBe(1);
        expect(app.sessions.read(request.guildId)?.state).toBe("playing");
    });
    it("should_keep_revision_and_bound_clock_when_samples_change_or_are_invalid", async () => {
        //given
        const app = await setup();
        const revision = app.sessions.read(request.guildId)!.revision;

        //when & then
        for (const [sample, expected] of [
            [4_000, 4_000],
            [2_000, 4_000],
            [NaN, 4_000],
            [Infinity, 4_000],
            [-1, 4_000],
            [1e9, 190_000],
        ]) {
            app.controls.positionMs = sample!;
            expect(app.sessions.read(request.guildId)).toMatchObject({
                revision,
                positionMs: expected,
            });
        }

        expect(app.sessions.position(request.guildId)).toEqual({
            runtimeId: app.sessions.read(request.guildId)!.runtimeId,
            guildId: request.guildId,
            sessionId: app.input.sessionId,
            currentItemId: app.sessions.read(request.guildId)!.currentItemId,
            revision,
            positionMs: 190_000,
        });
    });
    it("should_stop_and_clean_up_when_stop_is_requested_during_pause", async () => {
        //given
        const app = await setup();

        app.sessions.setPaused(app.input);
        //when
        app.sessions.stop(request.guildId, app.input.sessionId);
        await vi.waitFor(() =>
            expect(app.sessions.read(request.guildId)?.state).toBe("stopped"),
        );
        //then
        expect(app.controls.stops).toBe(1);
        expect(app.sessions.read(request.guildId)?.cleanupComplete).toBe(true);
        expect(
            app.sessions.setPaused({
                ...app.input,
                paused: false,
                expectedControlVersion: 1,
            }),
        ).toEqual({ status: "rejected", code: "PLAYBACK_NOT_READY" });
    });
    it("should_recheck_version_after_authorization_when_a_slow_tab_loses_a_race", async () => {
        //given
        const app = await setup();
        const access = deferred<PlaybackAccess>();
        const command = new SetPlaybackPaused(
            { check: () => access.promise },
            app.sessions,
        );
        //when
        const result = command.execute(app.input);

        app.sessions.setPaused(app.input);
        app.sessions.setPaused({
            ...app.input,
            paused: false,
            expectedControlVersion: 1,
        });
        access.resolve({
            status: "available",
            canView: true,
            canConnect: true,
            botCanPlay: true,
            actorVoiceChannelId: request.voiceChannelId,
        });
        //then
        expect(await result).toEqual({
            status: "rejected",
            code: "STALE_CONTROL",
        });
        expect(app.controls.pauses).toBe(1);
    });
    it.each([
        { status: "rejected", code: "FORBIDDEN" },
        {
            status: "available",
            canView: true,
            canConnect: true,
            botCanPlay: true,
            actorVoiceChannelId: null,
        },
    ] as const)(
        "should_deny_control_when_fresh_access_is_unavailable_%s",
        async (access) => {
            //given
            const app = await setup();
            const command = new SetPlaybackPaused(
                { check: async () => access },
                app.sessions,
            );
            //when
            const result = await command.execute(app.input);

            //then
            expect(result.status).toBe("rejected");
            expect(app.controls.pauses).toBe(0);
        },
    );
    it.each([-1, 0.5, NaN, Number.MAX_SAFE_INTEGER + 1])(
        "should_reject_invalid_version_when_value_is_%s",
        async (expectedControlVersion) => {
            //given
            const app = await setup();
            const check = vi.fn();
            //when
            const result = await new SetPlaybackPaused(
                { check },
                app.sessions,
            ).execute({
                ...app.input,
                expectedControlVersion,
            });

            //then
            expect(result).toEqual({
                status: "rejected",
                code: "INVALID_REQUEST",
            });
            expect(check).not.toHaveBeenCalled();
        },
    );
    it("should_preserve_cancellation_when_player_callback_stops_the_session", async () => {
        //given
        const app = await setup();

        app.runs[0]!.attach?.({
            pause: () => {
                app.sessions.stop(request.guildId, app.input.sessionId);

                return true;
            },
            resume: () => true,
            positionMs: () => 0,
        });
        //when
        const result = app.sessions.setPaused(app.input);

        //then
        expect(result).toEqual({
            status: "rejected",
            code: "PLAYBACK_NOT_READY",
        });
        expect(app.sessions.read(request.guildId)?.state).toBe("stopping");
    });
});
