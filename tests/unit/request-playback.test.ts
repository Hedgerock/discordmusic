import { describe, expect, it } from "vitest";

import type { PlaybackRequest } from "@discordmusic/core/model/playback-request.js";
import type { PlaybackPort } from "@discordmusic/core/port/playback-port.js";
import { RequestPlayback } from "@discordmusic/core/use-case/request-playback.js";

const request: PlaybackRequest = {
    guildId: "guild-a",
    voiceChannelId: "voice-a",
    trackReference: "example:track-a",
};

describe("request playback", () => {
    it("should_wait_for_port_completion_before_accepting_request", async () => {
        //given
        let completePort!: () => void;
        const portCompletion = new Promise<void>((resolve) => {
            completePort = resolve;
        });
        const port: PlaybackPort = { requestPlayback: () => portCompletion };
        const scenario = new RequestPlayback(port);

        //when
        let completed = false;
        const resultPromise = scenario.execute(request).then((result) => {
            completed = true;

            return result;
        });

        await Promise.resolve();

        //then
        expect(completed).toBe(false);
        completePort();
        await expect(resultPromise).resolves.toEqual({ status: "accepted" });
    });

    it("should_preserve_failure_when_port_throws_synchronously", async () => {
        //given
        const cause = new Error("Synchronous port failure");
        const port: PlaybackPort = {
            requestPlayback: () => {
                throw cause;
            },
        };
        const scenario = new RequestPlayback(port);

        //when
        const result = await scenario.execute(request);

        //then
        expect(result.status).toBe("failed");

        if (result.status !== "failed") {
            throw new Error("Expected a failed playback request");
        }

        expect(result.cause).toBe(cause);
    });

    it.each([
        { label: "undefined", cause: undefined },
        { label: "null", cause: null },
        { label: "string", cause: "Playback service is unavailable" },
        { label: "object", cause: { reason: "unavailable" } },
    ])(
        "should_preserve_failure_when_port_rejects_with_$label",
        async ({ cause }) => {
            //given
            const port: PlaybackPort = {
                requestPlayback: () => Promise.reject(cause),
            };
            const scenario = new RequestPlayback(port);

            //when
            const result = await scenario.execute(request);

            //then
            expect(result.status).toBe("failed");

            if (result.status !== "failed") {
                throw new Error("Expected a failed playback request");
            }

            expect(result.cause).toBe(cause);
        },
    );
});
