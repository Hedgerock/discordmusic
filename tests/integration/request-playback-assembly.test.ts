import { describe, expect, it, vi } from "vitest";

import { createRequestPlayback } from "@discordmusic/app/create-request-playback.js";
import type { PlaybackRequest } from "@discordmusic/core/model/playback-request.js";
import type { PlaybackPort } from "@discordmusic/core/port/playback-port.js";

describe("request playback assembly", () => {
    it("should_accept_request_when_playback_port_accepts_it", async () => {
        //given
        const request: PlaybackRequest = Object.freeze({
            guildId: "guild-a",
            voiceChannelId: "voice-a",
            trackReference: "example:track-a",
        });
        const requestPlayback = vi
            .fn<PlaybackPort["requestPlayback"]>()
            .mockResolvedValue(undefined);
        const application = createRequestPlayback({ requestPlayback });

        //when
        const result = await application.execute(request);

        //then
        expect(result).toEqual({ status: "accepted" });
        expect(requestPlayback).toHaveBeenCalledTimes(1);
        expect(requestPlayback).toHaveBeenCalledWith(request);
    });

    it("should_preserve_failure_when_playback_port_rejects_request", async () => {
        //given
        const request: PlaybackRequest = {
            guildId: "guild-b",
            voiceChannelId: "voice-b",
            trackReference: "example:track-b",
        };
        const cause = new Error("Playback service is unavailable");
        const requestPlayback = vi
            .fn<PlaybackPort["requestPlayback"]>()
            .mockRejectedValue(cause);
        const application = createRequestPlayback({ requestPlayback });

        //when
        const result = await application.execute(request);

        //then
        expect(result.status).toBe("failed");

        if (result.status !== "failed") {
            throw new Error("Expected a failed playback request");
        }

        expect(result.cause).toBe(cause);
        expect(requestPlayback).toHaveBeenCalledTimes(1);
        expect(requestPlayback).toHaveBeenCalledWith(request);
    });
});
