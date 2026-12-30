import { afterEach, describe, expect, it, vi } from "vitest";

import {
    accessErrorCode,
    authReadTimeoutMs,
    logoutSession,
    readChannels,
    readGuilds,
    readSession,
} from "@discordmusic/web/api/auth.js";

import { roomError } from "@discordmusic/web/i18n/room-messages.js";

const id = "456789012345678901";
const csrf = "x".repeat(43);
const response = (value: unknown, status = 200) =>
    new Response(JSON.stringify(value), { status });

describe("browser authentication response boundary", () => {
    afterEach(() => {
        vi.unstubAllGlobals();
        vi.useRealTimers();
    });
    it.each(["AUTH_UNAVAILABLE", "DISCORD_UNAVAILABLE", "AUTH_CAPACITY"])(
        "should_preserve_safe_code_without_private_message_when_server_returns_%s",
        async (code) => {
            //given
            vi.stubGlobal(
                "fetch",
                vi.fn().mockResolvedValue(
                    response(
                        {
                            error: {
                                code,
                                message: "private-provider-detail",
                            },
                        },
                        503,
                    ),
                ),
            );
            //when
            const result = await readChannels(
                id,
                new AbortController().signal,
            ).catch((cause: unknown) => cause);

            //then
            expect(result).toMatchObject({ status: 503, code });
            expect((result as Error).message).not.toContain(
                "private-provider-detail",
            );
            expect(accessErrorCode(result)).toBe(code);

            for (const locale of ["ru", "en"] as const) {
                expect(
                    roomError(accessErrorCode(result), locale),
                ).not.toContain("private-provider-detail");
            }
        },
    );
    it.each([
        null,
        { error: { code: "private-secret" } },
        { error: { code: "X".repeat(65) } },
        { error: { code: 123 } },
    ])(
        "should_use_generic_failure_when_error_code_is_not_safe",
        async (body) => {
            //given
            vi.stubGlobal(
                "fetch",
                vi.fn().mockResolvedValue(response(body, 503)),
            );
            //when & then
            await expect(
                readGuilds(new AbortController().signal),
            ).rejects.toMatchObject({
                status: 503,
                code: "REQUEST_FAILED",
            });
        },
    );
    it("should_abort_only_timed_out_read_and_release_timer_when_deadline_expires", async () => {
        //given
        vi.useFakeTimers();
        let used: AbortSignal | undefined;
        const fetcher = vi.fn(
            (_path, options: RequestInit) =>
                new Promise<Response>((_resolve, reject) => {
                    used = options.signal!;
                    used.addEventListener("abort", () => reject(used!.reason), {
                        once: true,
                    });
                }),
        );

        vi.stubGlobal("fetch", fetcher);
        const parent = new AbortController();
        const result = expect(readGuilds(parent.signal)).rejects.toMatchObject({
            status: 504,
            code: "REQUEST_TIMEOUT",
        });

        //when
        await vi.advanceTimersByTimeAsync(authReadTimeoutMs);
        //then
        await result;
        expect(used!.aborted).toBe(true);
        expect(parent.signal.aborted).toBe(false);
        expect(fetcher).toHaveBeenCalledOnce();
        expect(vi.getTimerCount()).toBe(0);
    });
    it("should_preserve_parent_cancellation_and_release_deadline_when_refresh_is_replaced", async () => {
        //given
        vi.useFakeTimers();
        const parent = new AbortController();
        const cancelled = new Error("replaced");

        vi.stubGlobal(
            "fetch",
            vi.fn(
                (_path, options: RequestInit) =>
                    new Promise<Response>((_resolve, reject) => {
                        options.signal!.addEventListener(
                            "abort",
                            () => reject(options.signal!.reason),
                            {
                                once: true,
                            },
                        );
                    }),
            ),
        );
        const result = expect(readChannels(id, parent.signal)).rejects.toBe(
            cancelled,
        );

        //when
        parent.abort(cancelled);
        //then
        await result;
        expect(vi.getTimerCount()).toBe(0);
    });
    it("should_report_invalid_response_when_success_body_is_not_json", async () => {
        //given
        vi.stubGlobal(
            "fetch",
            vi
                .fn()
                .mockResolvedValue(new Response("not JSON", { status: 200 })),
        );
        //when & then
        await expect(
            readGuilds(new AbortController().signal),
        ).rejects.toMatchObject({
            status: 503,
            code: "INVALID_RESPONSE",
        });
    });
    it("should_preserve_avatar_when_session_uses_fixed_discord_cdn_path", async () => {
        //given
        const avatarUrl = `https://cdn.discordapp.com/avatars/${id}/${"a".repeat(32)}.png?size=64`;

        vi.stubGlobal(
            "fetch",
            vi.fn().mockResolvedValue(
                response({
                    user: { id, displayName: "Listener", avatarUrl },
                    csrfToken: csrf,
                    expiresAt: 3600000,
                }),
            ),
        );

        //when
        const session = await readSession(new AbortController().signal);

        //then
        expect(session?.user.avatarUrl).toBe(avatarUrl);
    });

    it.each([
        "https://evil.test/avatar.png",
        `http://cdn.discordapp.com/avatars/${id}/${"a".repeat(32)}.png?size=64`,
        `https://cdn.discordapp.com/avatars/123456789012345678/${"a".repeat(32)}.png?size=64`,
        `https://cdn.discordapp.com/avatars/${id}/${"a".repeat(32)}.png?size=64&token=private`,
        "https://user:secret@cdn.discordapp.com/avatar.png",
        "javascript:alert(1)",
        `https://cdn.discordapp.com/avatars/${id}/${"a".repeat(32)}.svg?size=64`,
    ])(
        "should_ignore_optional_avatar_when_url_is_not_a_public_profile_image: %s",
        async (avatarUrl) => {
            //given
            vi.stubGlobal(
                "fetch",
                vi.fn().mockResolvedValue(
                    response({
                        user: { id, displayName: "Listener", avatarUrl },
                        csrfToken: csrf,
                        expiresAt: 3600000,
                    }),
                ),
            );

            //when
            const session = await readSession(new AbortController().signal);

            //then
            expect(session?.user).toEqual({ id, displayName: "Listener" });
        },
    );

    it.each(["public", "preview", "disabled", "connected", null, true])(
        "should_only_expose_known_youtube_source_modes_when_access_is_%s",
        async (access) => {
            //given
            vi.stubGlobal(
                "fetch",
                vi.fn().mockResolvedValue(
                    response({
                        user: { id, displayName: "Listener" },
                        csrfToken: csrf,
                        expiresAt: 3600000,
                        youtubeAccess: access,
                    }),
                ),
            );

            //when
            const session = await readSession(new AbortController().signal);

            //then
            expect(session?.user.id).toBe(id);
            expect(session?.youtubeAccess).toBe(
                access === "public" ||
                    access === "preview" ||
                    access === "disabled"
                    ? access
                    : undefined,
            );
        },
    );
    it("should_select_public_fields_when_session_response_contains_additional_data", async () => {
        //given
        const request = vi.fn<typeof fetch>().mockResolvedValue(
            response({
                user: { id, displayName: "Listener", email: "private" },
                csrfToken: csrf,
                expiresAt: 3600000,
                accessToken: "private",
            }),
        );

        vi.stubGlobal("fetch", request);
        //when
        const session = await readSession(new AbortController().signal);

        //then
        expect(session).toEqual({
            user: { id, displayName: "Listener" },
            csrfToken: csrf,
            expiresAt: 3600000,
        });
        expect(request.mock.calls[0]?.[1]).toMatchObject({
            cache: "no-store",
            credentials: "same-origin",
            redirect: "error",
        });
    });
    it("should_return_anonymous_when_session_has_expired", async () => {
        //given
        vi.stubGlobal(
            "fetch",
            vi.fn().mockResolvedValue(response({ error: "private" }, 401)),
        );
        //when
        const result = await readSession(new AbortController().signal);

        //then
        expect(result).toBeNull();
    });
    it.each([
        {
            user: { id: "invalid", displayName: "Listener" },
            csrfToken: csrf,
            expiresAt: 1,
        },
        {
            user: { id, displayName: "Listener" },
            csrfToken: "bad",
            expiresAt: 1,
        },
        {
            user: { id, displayName: "Listener" },
            csrfToken: csrf,
            expiresAt: -1,
        },
    ])(
        "should_reject_when_session_shape_does_not_match_contract",
        async (value) => {
            //given
            vi.stubGlobal("fetch", vi.fn().mockResolvedValue(response(value)));
            //when & then
            await expect(
                readSession(new AbortController().signal),
            ).rejects.toMatchObject({ status: 503 });
        },
    );
    it("should_reject_substituted_channel_id_before_fetch", async () => {
        //given
        const request = vi.fn();

        vi.stubGlobal("fetch", request);
        //when & then
        await expect(
            readChannels("../../private", new AbortController().signal),
        ).rejects.toMatchObject({ status: 400 });
        expect(request).not.toHaveBeenCalled();
    });
    it("should_drop_extra_fields_when_guilds_are_decoded", async () => {
        //given
        vi.stubGlobal(
            "fetch",
            vi.fn().mockResolvedValue(
                response({
                    guilds: [
                        {
                            id,
                            name: "Guild",
                            private: "data",
                            hasCurrentVoice: "true",
                        },
                    ],
                }),
            ),
        );
        //when
        const result = await readGuilds(new AbortController().signal);

        //then
        expect(result).toEqual([{ id, name: "Guild" }]);
    });
    it.each(["a".repeat(32), `a_${"b".repeat(32)}`])(
        "should_preserve_guild_icon_when_url_matches_returned_guild: %s",
        async (hash) => {
            //given
            const iconUrl = `https://cdn.discordapp.com/icons/${id}/${hash}.png?size=64`;

            vi.stubGlobal(
                "fetch",
                vi.fn().mockResolvedValue(
                    response({
                        guilds: [
                            {
                                id,
                                name: "Guild",
                                iconUrl,
                                private: "secret",
                            },
                        ],
                    }),
                ),
            );
            //when
            const result = await readGuilds(new AbortController().signal);

            //then
            expect(result).toEqual([{ id, name: "Guild", iconUrl }]);
        },
    );
    it.each([
        "https://other.test/icon.png",
        `http://cdn.discordapp.com/icons/${id}/${"a".repeat(32)}.png?size=64`,
        `https://cdn.discordapp.com/icons/123456789012345678/${"a".repeat(32)}.png?size=64`,
        `https://cdn.discordapp.com/icons/${id}/${"a".repeat(32)}.png?size=64&token=secret`,
        `https://cdn.discordapp.com/icons/${id}/${"a".repeat(32)}.svg?size=64`,
        "https://user:secret@cdn.discordapp.com/icon.png",
        null,
        42,
    ])(
        "should_keep_guild_without_image_when_optional_icon_url_is_invalid: %s",
        async (iconUrl) => {
            //given
            vi.stubGlobal(
                "fetch",
                vi
                    .fn()
                    .mockResolvedValue(
                        response({ guilds: [{ id, name: "Guild", iconUrl }] }),
                    ),
            );
            //when
            const result = await readGuilds(new AbortController().signal);

            //then
            expect(result).toEqual([{ id, name: "Guild" }]);
        },
    );
    it("should_accept_unicode_guild_name_when_it_has_one_hundred_characters", async () => {
        //given
        const name = "🎵".repeat(100);

        vi.stubGlobal(
            "fetch",
            vi.fn().mockResolvedValue(response({ guilds: [{ id, name }] })),
        );
        //when
        const result = await readGuilds(new AbortController().signal);

        //then
        expect(result).toEqual([{ id, name }]);
    });
    it.each([
        { channels: [{ id, name: "Voice", isCurrent: "true" }] },
        { error: "arbitrary-private-message" },
        { error: "FORBIDDEN", channels: [] },
        { channels: Array(1001).fill({ id, name: "Voice", isCurrent: true }) },
    ])(
        "should_validate_inline_voice_data_before_automatic_selection",
        async (voice) => {
            //given
            vi.stubGlobal(
                "fetch",
                vi.fn().mockResolvedValue(
                    response({
                        guilds: [
                            { id, name: "Guild", hasCurrentVoice: true, voice },
                        ],
                    }),
                ),
            );

            //when & then
            await expect(
                readGuilds(new AbortController().signal),
            ).rejects.toMatchObject({
                code: "INVALID_RESPONSE",
            });
        },
    );
    it("should_require_boolean_voice_presence_when_channels_are_decoded", async () => {
        //given
        vi.stubGlobal(
            "fetch",
            vi.fn().mockResolvedValue(
                response({
                    channels: [{ id, name: "Voice", isCurrent: "yes" }],
                }),
            ),
        );
        //when & then
        await expect(
            readChannels(id, new AbortController().signal),
        ).rejects.toMatchObject({
            status: 503,
        });
    });
    it.each([204, 401])(
        "should_send_csrf_and_accept_idempotent_logout_when_status_is_%s",
        async (status) => {
            //given
            const request = vi
                .fn<typeof fetch>()
                .mockResolvedValue(new Response(null, { status }));

            vi.stubGlobal("fetch", request);
            //when
            await logoutSession(csrf, new AbortController().signal);
            //then
            expect(request.mock.calls[0]?.[0]).toBe("/auth/logout");
            expect(request.mock.calls[0]?.[1]).toMatchObject({
                method: "POST",
                credentials: "same-origin",
                headers: { "X-CSRF-Token": csrf },
            });
        },
    );
});
