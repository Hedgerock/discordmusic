import { describe, expect, it, vi } from "vitest";

import { PlaybackSessions } from "@discordmusic/adapters/session/playback-sessions.js";
import type { PlaybackAccess } from "@discordmusic/core/model/playback-session.js";
import {
    ReadPlayback,
    StartPlayback,
    StopPlayback,
} from "@discordmusic/core/use-case/control-playback.js";
import {
    controlledRunner,
    deferred,
    sessionRequest as request,
    sessionTrack,
} from "../support/session-fixture.js";

function setup() {
    const runner = controlledRunner();
    const sessions = new PlaybackSessions({
        guildIds: [request.guildId],
        tracks: [sessionTrack],
        run: runner.run,
        isReady: () => true,
    });
    const access = {
        check: vi.fn<() => Promise<PlaybackAccess>>().mockResolvedValue({
            status: "available",
            actorVoiceChannelId: request.voiceChannelId,
            canView: true,
            canConnect: true,
            botCanPlay: true,
        }),
    };

    return {
        ...runner,
        sessions,
        access,
        start: new StartPlayback(access, sessions),
        stop: new StopPlayback(access, sessions),
        read: new ReadPlayback(access, sessions),
    };
}
describe("playback control use cases", () => {
    it("should_register_work_without_waiting_for_music_when_access_is_granted", async () => {
        //given
        const context = setup();
        //when
        const accepted = await context.start.execute(request);

        //then
        expect(accepted.status).toBe("accepted");
        expect(context.access.check).toHaveBeenCalledWith(
            request.guildId,
            request.actorId,
            request.voiceChannelId,
            "start",
        );
        expect(context.sessions.read(request.guildId)?.state).toBe("starting");
    });
    it.each([
        [{ status: "rejected", code: "FORBIDDEN" }, "FORBIDDEN"],
        [
            {
                status: "available",
                actorVoiceChannelId: request.voiceChannelId,
                canView: false,
                canConnect: true,
                botCanPlay: true,
            },
            "FORBIDDEN",
        ],
        [
            {
                status: "available",
                actorVoiceChannelId: null,
                canView: true,
                canConnect: true,
                botCanPlay: true,
            },
            "NOT_IN_VOICE_CHANNEL",
        ],
        [
            {
                status: "available",
                actorVoiceChannelId: "other-channel",
                canView: true,
                canConnect: true,
                botCanPlay: true,
            },
            "NOT_IN_VOICE_CHANNEL",
        ],
        [
            {
                status: "available",
                actorVoiceChannelId: request.voiceChannelId,
                canView: true,
                canConnect: false,
                botCanPlay: true,
            },
            "NOT_IN_VOICE_CHANNEL",
        ],
        [
            {
                status: "available",
                actorVoiceChannelId: request.voiceChannelId,
                canView: true,
                canConnect: true,
                botCanPlay: false,
            },
            "BOT_PERMISSIONS",
        ],
    ] as const)(
        "should_deny_start_when_access_returns_%s",
        async (access, code) => {
            //given
            const context = setup();

            context.access.check.mockResolvedValue(access);
            //when
            const result = await context.start.execute(request);

            //then
            expect(result).toEqual({ status: "rejected", code });
            expect(context.run).not.toHaveBeenCalled();
            expect(context.sessions.read(request.guildId)?.state).toBe("idle");
        },
    );
    it.each(["", "a".repeat(129)])(
        "should_reject_invalid_input_before_access_when_request_id_is_invalid",
        async (requestId) => {
            //given
            const context = setup();
            //when
            const result = await context.start.execute({
                ...request,
                requestId,
            });

            //then
            expect(result).toEqual({
                status: "rejected",
                code: "INVALID_REQUEST",
            });
            expect(context.access.check).not.toHaveBeenCalled();
        },
    );
    it("should_fail_closed_without_private_details_when_access_throws", async () => {
        //given
        const context = setup();

        context.access.check.mockRejectedValue(new Error("private SDK token"));
        //when
        const result = await context.start.execute(request);

        //then
        expect(result).toEqual({
            status: "rejected",
            code: "DISCORD_UNAVAILABLE",
        });
        expect(context.run).not.toHaveBeenCalled();
    });
    it("should_allow_eligible_member_to_stop_when_bot_send_permission_is_lost", async () => {
        //given
        const context = setup();
        const current = await context.start.execute(request);

        if (current.status !== "accepted") {
            throw new Error("fixture start");
        }

        context.access.check.mockResolvedValue({
            status: "available",
            actorVoiceChannelId: request.voiceChannelId,
            canView: true,
            canConnect: true,
            botCanPlay: false,
        });
        //when
        const stopped = await context.stop.execute({
            ...request,
            sessionId: current.sessionId,
        });

        //then
        expect(stopped.status).toBe("accepted");
        expect(context.access.check).toHaveBeenLastCalledWith(
            request.guildId,
            request.actorId,
            request.voiceChannelId,
            "stop",
        );
        expect(context.runs[0]?.signal.aborted).toBe(true);
    });
    it("should_recheck_exact_session_when_access_finishes_after_replacement", async () => {
        //given
        const context = setup();
        const current = await context.start.execute(request);

        if (current.status !== "accepted") {
            throw new Error("fixture start");
        }

        const permission = deferred<PlaybackAccess>();

        context.access.check.mockReturnValue(permission.promise);
        const stop = context.stop.execute({
            ...request,
            sessionId: current.sessionId,
        });

        context.runs[0]!.result.resolve({
            outcome: "completed",
            cleanupComplete: true,
        });
        await vi.waitFor(() =>
            expect(context.sessions.read(request.guildId)?.state).toBe(
                "completed",
            ),
        );
        context.sessions.start({ ...request, requestId: "new" });
        await Promise.resolve();
        //when
        permission.resolve({
            status: "available",
            actorVoiceChannelId: request.voiceChannelId,
            canView: true,
            canConnect: true,
            botCanPlay: true,
        });
        //then
        expect(await stop).toEqual({
            status: "rejected",
            code: "STALE_SESSION",
        });
        expect(context.runs[1]?.signal.aborted).toBe(false);
    });
    it("should_return_authorized_snapshot_when_new_session_uses_another_channel_during_read", async () => {
        //given
        const context = setup();

        await context.start.execute(request);
        const authorized = context.sessions.read(request.guildId);
        const permission = deferred<PlaybackAccess>();

        context.access.check.mockReturnValue(permission.promise);
        const read = context.read.execute(request);

        context.runs[0]!.result.resolve({
            outcome: "completed",
            cleanupComplete: true,
        });
        await vi.waitFor(() =>
            expect(context.sessions.read(request.guildId)?.state).toBe(
                "completed",
            ),
        );
        context.sessions.start({
            ...request,
            voiceChannelId: "private-channel",
            requestId: "new",
        });
        //when
        permission.resolve({
            status: "available",
            actorVoiceChannelId: null,
            canView: true,
            canConnect: false,
            botCanPlay: false,
        });
        //then
        expect(await read).toEqual({
            status: "available",
            snapshot: authorized,
        });
        expect(context.sessions.read(request.guildId)?.voiceChannelId).toBe(
            "private-channel",
        );
    });
    it("should_deny_read_when_actor_cannot_view_current_channel", async () => {
        //given
        const context = setup();

        await context.start.execute(request);
        context.access.check.mockResolvedValue({
            status: "available",
            actorVoiceChannelId: null,
            canView: false,
            canConnect: false,
            botCanPlay: false,
        });
        //when
        const result = await context.read.execute(request);

        //then
        expect(result).toEqual({ status: "rejected", code: "FORBIDDEN" });
    });
});
