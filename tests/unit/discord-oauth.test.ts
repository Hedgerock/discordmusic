import { afterEach, describe, expect, it, vi } from "vitest";

import { DiscordOAuth } from "@discordmusic/adapters/auth/discord-oauth.js";

const config = {
    publicOrigin: "http://127.0.0.1:3000",
    clientId: "567890123456789012",
    clientSecret: "private-client-secret",
    secureCookies: false,
};
const token = {
    access_token: "private-access",
    token_type: "Bearer",
    scope: "identify guilds",
    expires_in: 3600,
    refresh_token: "private-unused-refresh",
};
const user = {
    id: "456789012345678901",
    username: "listener",
    global_name: "Listener",
    email: "not-requested@example.test",
};
const json = (value: unknown, status = 200) =>
    new Response(JSON.stringify(value), { status });

describe("Discord OAuth HTTP boundary", () => {
    it.each(["a".repeat(32), "a_" + "b".repeat(32)])(
        "should_derive_public_avatar_when_hash_is_valid: %s",
        async (avatar) => {
            //given
            const request = vi
                .fn<typeof fetch>()
                .mockResolvedValueOnce(json(token))
                .mockResolvedValueOnce(json({ ...user, avatar }));
            const provider = new DiscordOAuth(config, request, () => 1000);

            //when
            const result = await provider.exchange(
                "code",
                "verifier",
                new AbortController().signal,
            );

            //then
            expect(result.user).toEqual({
                id: user.id,
                displayName: "Listener",
                avatarUrl: `https://cdn.discordapp.com/avatars/${user.id}/${avatar}.png?size=64`,
            });
            expect(result.user).not.toHaveProperty("email");
        },
    );

    it.each([
        null,
        undefined,
        "",
        "https://evil.test/image",
        "../file",
        "A".repeat(32),
        "a".repeat(32) + "?token=private",
    ])(
        "should_keep_identity_without_avatar_when_optional_hash_is_absent_or_invalid: %s",
        async (avatar) => {
            //given
            const request = vi
                .fn<typeof fetch>()
                .mockResolvedValueOnce(json(token))
                .mockResolvedValueOnce(json({ ...user, avatar }));
            const provider = new DiscordOAuth(config, request, () => 1000);

            //when
            const result = await provider.exchange(
                "code",
                "verifier",
                new AbortController().signal,
            );

            //then
            expect(result.user).toEqual({
                id: user.id,
                displayName: "Listener",
            });
        },
    );

    afterEach(() => vi.useRealTimers());
    it("should_request_only_required_scopes_and_s256_when_authorization_url_is_created", () => {
        //given
        const provider = new DiscordOAuth(config);
        //when
        const url = new URL(provider.authorizationUrl("state", "challenge"));

        //then
        expect(url.origin).toBe("https://discord.com");
        expect(url.searchParams.get("scope")).toBe("identify guilds");
        expect(url.searchParams.get("code_challenge_method")).toBe("S256");
        expect(url.searchParams.get("redirect_uri")).toBe(
            `${config.publicOrigin}/auth/discord/callback`,
        );
        expect(url.href).not.toContain(config.clientSecret);
    });
    it("should_exchange_on_backend_and_drop_unneeded_fields_when_identity_is_valid", async () => {
        //given
        const request = vi
            .fn<typeof fetch>()
            .mockResolvedValueOnce(json(token))
            .mockResolvedValueOnce(json(user));
        const provider = new DiscordOAuth(config, request, () => 1000);
        //when
        const result = await provider.exchange(
            "private-code",
            "private-verifier",
            new AbortController().signal,
        );
        //then
        const body = new URLSearchParams(
            request.mock.calls[0]?.[1]?.body as string,
        );

        expect(body.get("client_secret")).toBe(config.clientSecret);
        expect(body.get("code_verifier")).toBe("private-verifier");
        expect(body.get("code")).toBe("private-code");
        expect(request.mock.calls[0]?.[1]).toMatchObject({
            redirect: "error",
            cache: "no-store",
        });
        expect(request.mock.calls[1]?.[1]?.headers).toMatchObject({
            Authorization: `Bearer ${token.access_token}`,
        });
        expect(result).toEqual({
            user: { id: user.id, displayName: "Listener" },
            accessToken: token.access_token,
            expiresAt: 3_601_000,
        });
        expect(result).not.toHaveProperty("refreshToken");
        expect(result.user).not.toHaveProperty("email");
    });
    it.each([
        { ...token, scope: "identify" },
        { ...token, expires_in: -1 },
        { ...token, expires_in: "3600" },
        { ...token, access_token: "bad\r\ntoken" },
        { ...token, token_type: "other" },
    ])(
        "should_reject_before_profile_fetch_when_token_response_is_invalid",
        async (value) => {
            //given
            const request = vi
                .fn<typeof fetch>()
                .mockResolvedValueOnce(json(value));
            const provider = new DiscordOAuth(config, request);

            //when & then
            await expect(
                provider.exchange(
                    "code",
                    "verifier",
                    new AbortController().signal,
                ),
            ).rejects.toMatchObject({ code: "AUTH_UNAVAILABLE" });
            expect(request).toHaveBeenCalledOnce();
        },
    );
    it("should_expose_invitation_names_only_when_the_actor_can_manage_the_server", async () => {
        //given
        const request = vi.fn<typeof fetch>().mockResolvedValue(
            json([
                { id: "1", name: "Hidden", permissions: "1048576" },
                {
                    id: "2",
                    name: "Managed",
                    permissions: "1152921504606847008",
                },
                { id: "3", name: "Admin", permissions: "8" },
                { id: "4", name: "Managed", owner: true },
                { id: "5", name: "Invalid", permissions: "-1" },
                { id: "6", name: "Missing" },
                { id: "7", name: "Invalid", permissions: 32 },
            ]),
        );
        const provider = new DiscordOAuth(config, request);

        //when
        const memberships = await provider.memberships(
            token.access_token,
            new AbortController().signal,
        );

        //then
        expect(memberships).toEqual([
            { id: "1" },
            { id: "2", invitationName: "Managed" },
            { id: "3", invitationName: "Admin" },
            { id: "4", invitationName: "Managed" },
            { id: "5" },
            { id: "6" },
            { id: "7" },
        ]);
        expect(request).toHaveBeenCalledTimes(1);
    });
    it("should_filter_guild_ids_without_trusting_oauth_permissions_when_memberships_are_read", async () => {
        //given
        const guildId = "123456789012345678";
        const request = vi.fn<typeof fetch>().mockResolvedValue(
            json([
                { id: guildId, permissions: "8" },
                { id: "987654321098765432", permissions: "8" },
            ]),
        );
        const provider = new DiscordOAuth(config, request);
        //when
        const result = await provider.guildIds(
            token.access_token,
            [guildId],
            new AbortController().signal,
        );

        //then
        expect(result).toEqual([guildId]);
        expect(request.mock.calls[0]?.[0]).toBe(
            "https://discord.com/api/v10/users/@me/guilds?limit=200",
        );
    });
    it.each([200, 401, 429])(
        "should_retry_guild_read_only_once_after_short_retry_after_when_next_status_is_%s",
        async (status) => {
            //given
            const id = "123456789012345678";
            const limited = () =>
                new Response(null, {
                    status: 429,
                    headers: { "Retry-After": "0.01" },
                });
            const request = vi
                .fn<typeof fetch>()
                .mockResolvedValueOnce(limited())
                .mockResolvedValueOnce(
                    status === 429 ? limited() : json([{ id }], status),
                );
            const provider = new DiscordOAuth(config, request);

            //when
            const result = provider.guildIds(
                token.access_token,
                [id],
                new AbortController().signal,
            );

            //then
            if (status === 200) {
                expect(await result).toEqual([id]);
            } else {
                await expect(result).rejects.toMatchObject({
                    code: status === 401 ? "AUTH_REQUIRED" : "AUTH_UNAVAILABLE",
                });
            }

            expect(request).toHaveBeenCalledTimes(2);
            expect(request.mock.calls[1]![1]!.signal).toBe(
                request.mock.calls[0]![1]!.signal,
            );
        },
    );
    it("should_cancel_the_scheduled_guild_read_when_the_browser_disconnects", async () => {
        //given
        const abort = new AbortController();
        const request = vi.fn<typeof fetch>().mockResolvedValue(
            new Response(null, {
                status: 429,
                headers: { "Retry-After": "5" },
            }),
        );
        const provider = new DiscordOAuth(config, request);
        const pending = provider.guildIds(
            token.access_token,
            [user.id],
            abort.signal,
        );

        //when
        await Promise.resolve();
        abort.abort();

        //then
        await expect(pending).rejects.toMatchObject({
            code: "AUTH_UNAVAILABLE",
        });
        expect(request).toHaveBeenCalledOnce();
    });
    it.each(["long", "malformed", "exchange"])(
        "should_not_repeat_the_discord_request_when_retry_after_case_is_%s",
        async (scenario) => {
            //given
            const header =
                scenario === "exchange"
                    ? "0.01"
                    : scenario === "long"
                      ? "60"
                      : "1ms";
            const request = vi.fn<typeof fetch>().mockResolvedValue(
                new Response(null, {
                    status: 429,
                    headers: { "Retry-After": header },
                }),
            );
            const signal = new AbortController().signal;
            const provider = new DiscordOAuth(config, request);

            //when
            const result =
                scenario === "exchange"
                    ? provider.exchange("code", "verifier", signal)
                    : provider.guildIds(token.access_token, [user.id], signal);

            //then
            await expect(result).rejects.toMatchObject({
                code: "AUTH_UNAVAILABLE",
            });
            expect(request).toHaveBeenCalledOnce();
        },
    );
    it.each([401, 429, 500])(
        "should_not_retry_or_leak_body_when_provider_returns_http_%s",
        async (status) => {
            //given
            const request = vi
                .fn<typeof fetch>()
                .mockResolvedValue(
                    json({ private: config.clientSecret }, status),
                );
            const provider = new DiscordOAuth(config, request);

            //when & then
            await expect(
                provider.guildIds(
                    token.access_token,
                    ["123456789012345678"],
                    new AbortController().signal,
                ),
            ).rejects.toMatchObject({
                code: status === 401 ? "AUTH_REQUIRED" : "AUTH_UNAVAILABLE",
            });
            expect(request).toHaveBeenCalledOnce();
        },
    );
    it("should_bound_provider_body_when_response_is_too_large", async () => {
        //given
        const request = vi
            .fn<typeof fetch>()
            .mockResolvedValue(new Response(" ".repeat(262145)));
        const provider = new DiscordOAuth(config, request);

        //when & then
        await expect(
            provider.exchange("code", "verifier", new AbortController().signal),
        ).rejects.toMatchObject({ code: "AUTH_UNAVAILABLE" });
    });
    it("should_cancel_fetch_when_upstream_deadline_is_reached", async () => {
        //given
        vi.useFakeTimers();
        const request = vi
            .fn<typeof fetch>()
            .mockImplementation(
                (_url, init) =>
                    new Promise((_resolve, reject) =>
                        init?.signal?.addEventListener(
                            "abort",
                            () => reject(new Error("private network error")),
                            { once: true },
                        ),
                    ),
            );
        const provider = new DiscordOAuth(config, request);
        const response = provider.exchange(
            "code",
            "verifier",
            new AbortController().signal,
        );
        const rejected = expect(response).rejects.toMatchObject({
            code: "AUTH_UNAVAILABLE",
        });

        //when
        await vi.advanceTimersByTimeAsync(10_000);
        //then
        await rejected;
        expect(request.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
        expect(vi.getTimerCount()).toBe(0);
    });
});
