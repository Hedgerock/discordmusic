import { describe, expect, it, vi } from "vitest";

import { RequestQueuePlayback } from "@discordmusic/core/use-case/request-queue-playback.js";
import type { QueuePlaybackPort } from "@discordmusic/core/port/queue-playback-port.js";
import type { PlaybackAccessPort } from "@discordmusic/core/port/playback-access-port.js";
import { deferred, sessionRequest } from "../support/session-fixture.js";

const request = {
    guildId: sessionRequest.guildId,
    actorId: sessionRequest.actorId,
    voiceChannelId: sessionRequest.voiceChannelId,
    trackReferences: ["audius:B0aN9", "audius:B0aN9"],
};

describe("queue architecture boundary", () => {
    it("should_admit_151_total_entries_when_current_and_future_capacity_are_used", async () => {
        //given
        const access: PlaybackAccessPort = {
            check: vi.fn(async () => ({
                status: "available" as const,
                canView: true,
                canConnect: true,
                actorVoiceChannelId: request.voiceChannelId,
                botCanPlay: true,
            })),
        };
        const port = {
            requestQueue: vi
                .fn<QueuePlaybackPort["requestQueue"]>()
                .mockRejectedValue(new Error("cancelled diagnostic")),
        };

        //when
        await new RequestQueuePlayback(access, port).execute({
            ...request,
            trackReferences: Array(151).fill(request.trackReferences[0]),
        });

        //then
        expect(access.check).toHaveBeenCalledOnce();
        expect(port.requestQueue).toHaveBeenCalledOnce();
        expect(
            port.requestQueue.mock.calls[0]![0].trackReferences,
        ).toHaveLength(151);
    });
    it("should_preserve_immutable_request_and_wait_for_port_when_access_is_granted", async () => {
        //given
        const pending = deferred<never>();
        const port = {
            requestQueue: vi.fn<QueuePlaybackPort["requestQueue"]>(
                () => pending.promise,
            ),
        };
        const access: PlaybackAccessPort = {
            check: async () => ({
                status: "available",
                canView: true,
                canConnect: true,
                actorVoiceChannelId: request.voiceChannelId,
                botCanPlay: true,
            }),
        };
        const input = {
            ...request,
            trackReferences: [...request.trackReferences],
        };
        const useCase = new RequestQueuePlayback(access, port);
        //when
        const result = useCase.execute(input);

        input.trackReferences.length = 0;
        await Promise.resolve();
        pending.reject(new Error("source failure"));
        //then
        expect(port.requestQueue.mock.calls[0]?.[0]).toMatchObject({
            trackReferences: request.trackReferences,
        });
        expect(Object.isFrozen(port.requestQueue.mock.calls[0]?.[0])).toBe(
            true,
        );
        expect(await result).toMatchObject({
            status: "failed",
            cause: { message: "source failure" },
        });
    });
    it.each(["forbidden", "channel", "bot", "unavailable"])(
        "should_avoid_audio_when_access_is_%s",
        async (condition) => {
            //given
            const port = { requestQueue: vi.fn() };
            const access: PlaybackAccessPort = {
                check: async () => {
                    if (condition === "unavailable") {
                        throw new Error("private SDK error");
                    }

                    return {
                        status: "available",
                        canView: condition !== "forbidden",
                        canConnect: true,
                        actorVoiceChannelId:
                            condition === "channel"
                                ? null
                                : request.voiceChannelId,
                        botCanPlay: condition !== "bot",
                    };
                },
            };
            //when
            const result = await new RequestQueuePlayback(access, port).execute(
                request,
            );

            //then
            expect(result.status).toBe("rejected");
            expect(port.requestQueue).not.toHaveBeenCalled();
            expect(JSON.stringify(result)).not.toContain("private");
        },
    );
    it.each([0, 152])(
        "should_validate_size_before_access_when_item_count_is_%s",
        async (count) => {
            //given
            const access = { check: vi.fn() };
            const port = { requestQueue: vi.fn() };
            //when
            const result = await new RequestQueuePlayback(access, port).execute(
                {
                    ...request,
                    trackReferences: Array.from(
                        { length: count },
                        () => request.trackReferences[0]!,
                    ),
                },
            );

            //then
            expect(result).toMatchObject({ code: "INVALID_REQUEST" });
            expect(access.check).not.toHaveBeenCalled();
            expect(port.requestQueue).not.toHaveBeenCalled();
        },
    );
});
