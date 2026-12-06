import { afterEach, describe, expect, it, vi } from "vitest";

import { readHealth } from "@discordmusic/web/lib/health.js";

describe("web health response boundary", () => {
    afterEach(() => vi.unstubAllGlobals());

    it.each([
        [200, "ready"],
        [503, "unavailable"],
    ] as const)(
        "should_accept_%s_when_body_reports_%s",
        async (status, value) => {
            //given
            const request = vi
                .fn()
                .mockResolvedValue(
                    new Response(JSON.stringify({ status: value }), { status }),
                );

            vi.stubGlobal("fetch", request);
            const controller = new AbortController();
            //when
            const result = await readHealth(controller.signal);

            //then
            expect(result).toBe(value);
            expect(request).toHaveBeenCalledExactlyOnceWith("/api/health", {
                signal: controller.signal,
                cache: "no-store",
            });
        },
    );

    it.each([
        [200, "unavailable"],
        [503, "ready"],
        [401, "ready"],
        [200, "unknown"],
        [200, null],
    ])(
        "should_reject_when_http_%s_and_payload_%s_do_not_confirm_readiness",
        async (status, value) => {
            //given
            vi.stubGlobal(
                "fetch",
                vi.fn().mockResolvedValue(
                    new Response(JSON.stringify({ status: value }), {
                        status,
                    }),
                ),
            );
            //when & then
            await expect(
                readHealth(new AbortController().signal),
            ).rejects.toThrow("could not be confirmed");
        },
    );

    it("should_fail_when_response_is_not_json", async () => {
        //given
        vi.stubGlobal(
            "fetch",
            vi.fn().mockResolvedValue(new Response("<html>proxy error</html>")),
        );
        //when & then
        await expect(
            readHealth(new AbortController().signal),
        ).rejects.toThrow();
    });

    it("should_preserve_cancellation_when_request_is_aborted", async () => {
        //given
        const cause = new Error("request aborted");

        vi.stubGlobal("fetch", vi.fn().mockRejectedValue(cause));
        const controller = new AbortController();

        controller.abort(cause);
        //when & then
        await expect(readHealth(controller.signal)).rejects.toBe(cause);
    });
});
