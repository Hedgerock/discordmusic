import { createHash } from "node:crypto";

import { describe, expect, it } from "vitest";

import { WebSessions } from "@discordmusic/adapters/auth/web-sessions.js";

const identity = (expiresAt: number) => ({
    user: { id: "456789012345678901", displayName: "Listener" },
    accessToken: "private-access-token",
    expiresAt,
});

describe("bounded OAuth attempts and web sessions", () => {
    it("should_bind_pkce_to_browser_when_login_begins", () => {
        //given
        const store = new WebSessions();
        //when
        const login = store.begin();

        //then
        expect(login.challenge).toBe(
            createHash("sha256")
                .update(login.attempt.verifier)
                .digest("base64url"),
        );
        expect(login.attempt.state).not.toBe(login.browser);
        expect(() =>
            store.claim(login.attempt.state, "foreign-browser"),
        ).toThrow("INVALID_LOGIN");
        expect(store.claim(login.attempt.state, login.browser)).toBe(
            login.attempt,
        );
        expect(() => store.claim(login.attempt.state, login.browser)).toThrow(
            "INVALID_LOGIN",
        );
    });
    it("should_expire_at_exact_boundary_when_attempt_is_five_minutes_old", () => {
        //given
        let now = 0;
        const store = new WebSessions({ now: () => now });
        const login = store.begin();

        //when
        now = 300_000;
        //then
        expect(() => store.claim(login.attempt.state, login.browser)).toThrow(
            "INVALID_LOGIN",
        );
        expect(login.attempt.controller.signal.aborted).toBe(true);
        expect(store.sizes.attempts).toBe(0);
    });
    it("should_abort_earlier_attempt_when_same_browser_starts_again", () => {
        //given
        const store = new WebSessions();
        const first = store.begin();

        store.claim(first.attempt.state, first.browser);
        //when
        const second = store.begin(first.browser);

        //then
        expect(first.attempt.controller.signal.aborted).toBe(true);
        expect(() =>
            store.finish(first.attempt, identity(Date.now() + 1000)),
        ).toThrow("INVALID_LOGIN");
        expect(store.claim(second.attempt.state, second.browser)).toBe(
            second.attempt,
        );
    });
    it.each([60_000, 86_400_000])(
        "should_cap_session_lifetime_when_token_lives_%s_ms",
        (lifetime) => {
            //given
            let now = 0;
            const store = new WebSessions({ now: () => now });
            const login = store.begin();

            store.claim(login.attempt.state, login.browser);
            //when
            const created = store.finish(login.attempt, identity(lifetime));

            now = Math.min(lifetime, 28_800_000);
            //then
            expect(created.maxAgeSeconds).toBe(now / 1000);
            expect(store.get(created.token)).toBeUndefined();
        },
    );
    it("should_rotate_session_and_csrf_when_existing_browser_signs_in_again", () => {
        //given
        const store = new WebSessions();
        const first = store.begin();

        store.claim(first.attempt.state, first.browser);
        const old = store.finish(first.attempt, identity(Date.now() + 60_000));

        store.end(first.attempt);
        const second = store.begin(undefined, old.token);

        store.claim(second.attempt.state, second.browser);
        //when
        const fresh = store.finish(
            second.attempt,
            identity(Date.now() + 60_000),
            old.token,
        );

        //then
        expect(fresh.token).not.toBe(old.token);
        expect(fresh.session.csrfToken).not.toBe(old.session.csrfToken);
        expect(store.get(old.token)).toBeUndefined();
        expect(store.get(fresh.token)).toBe(fresh.session);
        expect(store.sizes.sessions).toBe(1);
    });
    it("should_reject_capacity_and_prune_expired_attempts_when_store_is_full", () => {
        //given
        let now = 0;
        const store = new WebSessions({ now: () => now, maxAttempts: 1 });

        store.begin();
        //when & then
        expect(() => store.begin()).toThrow("AUTH_CAPACITY");
        now = 300_000;
        expect(() => store.begin()).not.toThrow();
        expect(store.sizes.attempts).toBe(1);
    });
    it("should_allow_own_rotation_but_reject_extra_session_when_session_store_is_full", () => {
        //given
        const store = new WebSessions({ maxSessions: 1 });
        const first = store.begin();

        store.claim(first.attempt.state, first.browser);
        const current = store.finish(
            first.attempt,
            identity(Date.now() + 60_000),
        );

        store.end(first.attempt);
        const next = store.begin();

        store.claim(next.attempt.state, next.browser);
        //when & then
        expect(() =>
            store.finish(next.attempt, identity(Date.now() + 60_000)),
        ).toThrow("AUTH_CAPACITY");
        expect(() =>
            store.finish(
                next.attempt,
                identity(Date.now() + 60_000),
                current.token,
            ),
        ).not.toThrow();
    });
    it("should_prevent_late_callback_from_restoring_login_when_user_logs_out", () => {
        //given
        const store = new WebSessions();
        const first = store.begin();

        store.claim(first.attempt.state, first.browser);
        const current = store.finish(
            first.attempt,
            identity(Date.now() + 60_000),
        );

        store.end(first.attempt);
        const next = store.begin(undefined, current.token);

        store.claim(next.attempt.state, next.browser);
        //when
        store.logout(current.session);
        //then
        expect(store.valid(current.session)).toBe(false);
        expect(next.attempt.controller.signal.aborted).toBe(true);
        expect(() =>
            store.finish(next.attempt, identity(Date.now() + 60_000)),
        ).toThrow("INVALID_LOGIN");
    });
    it("should_drop_all_secrets_and_cancel_attempts_when_runtime_closes", () => {
        //given
        const store = new WebSessions();
        const login = store.begin();

        store.claim(login.attempt.state, login.browser);
        const current = store.finish(
            login.attempt,
            identity(Date.now() + 60_000),
        );

        //when
        store.close();
        //then
        expect(store.get(current.token)).toBeUndefined();
        expect(store.sizes).toEqual({ sessions: 0, attempts: 0 });
        expect(login.attempt.controller.signal.aborted).toBe(true);
        expect(() => store.begin()).toThrow("AUTH_UNAVAILABLE");
    });
});
