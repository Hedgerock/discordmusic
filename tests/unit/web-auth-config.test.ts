import { describe, expect, it } from "vitest";

import { readWebAuthConfig } from "@discordmusic/app/web-auth-config.js";

const environment = {
    DISCORD_CLIENT_ID: "567890123456789012",
    DISCORD_CLIENT_SECRET: "private-client-secret",
    WEB_PUBLIC_ORIGIN: "https://music.example.test",
};

describe("explicit web authentication configuration", () => {
    it("should_leave_auth_disabled_when_settings_are_absent", () => {
        //given & when & then
        expect(
            readWebAuthConfig({ WEB_ALLOW_INSECURE_HTTP: "false" }),
        ).toBeUndefined();
    });
    it("should_require_secure_host_cookies_when_public_origin_is_https", () => {
        //given & when
        const result = readWebAuthConfig(environment);

        //then
        expect(result).toMatchObject({
            publicOrigin: environment.WEB_PUBLIC_ORIGIN,
            secureCookies: true,
        });
    });
    it.each([
        "http://music.example.test",
        "https://user:pass@music.example.test",
        "https://music.example.test/path",
        "https://music.example.test/?query=private",
        "https://music.example.test/#private",
        "not-a-url",
    ])("should_reject_unsafe_origin_when_value_is_%s", (WEB_PUBLIC_ORIGIN) => {
        //given & when & then
        expect(() =>
            readWebAuthConfig({
                ...environment,
                WEB_PUBLIC_ORIGIN,
                WEB_ALLOW_INSECURE_HTTP: "true",
            }),
        ).toThrow("WEB_PUBLIC_ORIGIN");
    });
    it("should_allow_loopback_http_only_when_it_is_explicit", () => {
        //given
        const local = {
            ...environment,
            WEB_PUBLIC_ORIGIN: "http://127.0.0.1:3000",
        };

        //when & then
        expect(() => readWebAuthConfig(local)).toThrow("WEB_PUBLIC_ORIGIN");
        expect(
            readWebAuthConfig({ ...local, WEB_ALLOW_INSECURE_HTTP: "true" }),
        ).toMatchObject({
            secureCookies: false,
        });
    });
    it.each(["DISCORD_CLIENT_ID", "DISCORD_CLIENT_SECRET"] as const)(
        "should_fail_before_startup_when_%s_is_missing",
        (key) => {
            //given & when & then
            expect(() =>
                readWebAuthConfig({ ...environment, [key]: "" }),
            ).toThrow(key);
        },
    );
});
