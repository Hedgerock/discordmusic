import { createHash, randomBytes, timingSafeEqual } from "node:crypto";

import type { OAuthIdentity } from "@discordmusic/adapters/auth/auth-types.js";
import { AuthFailure } from "@discordmusic/adapters/auth/auth-types.js";

const nonce = () => randomBytes(32).toString("base64url");
const digest = (value: string) =>
    createHash("sha256").update(value).digest("base64url");

export const isNonce = (value: string | undefined): value is string =>
    typeof value === "string" && /^[A-Za-z0-9_-]{43}$/.test(value);
export function sameNonce(left: string, right: string): boolean {
    return (
        isNonce(left) &&
        isNonce(right) &&
        timingSafeEqual(Buffer.from(left), Buffer.from(right))
    );
}
export interface LoginAttempt {
    readonly state: string;
    readonly browserHash: string;
    readonly verifier: string;
    readonly expiresAt: number;
    readonly previousSessionKey: string | undefined;
    readonly controller: AbortController;
    claimed: boolean;
}
export interface WebSession extends OAuthIdentity {
    readonly key: string;
    readonly csrfToken: string;
}
export class WebSessions {
    private readonly attempts = new Map<string, LoginAttempt>();
    private readonly sessions = new Map<string, WebSession>();
    private closed = false;
    private readonly invalidations = new Set<(sessionKey: string) => void>();
    onInvalidated(listener: (sessionKey: string) => void): () => void {
        this.invalidations.add(listener);

        return () => {
            this.invalidations.delete(listener);
        };
    }
    private deleteSession(key: string): void {
        if (!this.sessions.delete(key)) {
            return;
        }

        for (const listener of this.invalidations) {
            try {
                listener(key);
            } catch {
                /* Observers cannot prevent revocation. */
            }
        }
    }
    constructor(
        private readonly options: {
            readonly now?: () => number;
            readonly maxAttempts?: number;
            readonly maxSessions?: number;
        } = {},
    ) {}
    private now() {
        return (this.options.now ?? Date.now)();
    }
    private prune() {
        const now = this.now();

        for (const [key, attempt] of this.attempts) {
            if (attempt.expiresAt <= now) {
                attempt.controller.abort();
                this.attempts.delete(key);
            }
        }

        for (const [key, session] of this.sessions) {
            if (session.expiresAt <= now) {
                this.deleteSession(key);
            }
        }
    }
    begin(previousBrowser?: string, previousSession?: string) {
        this.prune();

        if (this.closed) {
            throw new AuthFailure("AUTH_UNAVAILABLE", 503);
        }

        this.cancelBrowser(previousBrowser);

        if (this.attempts.size >= (this.options.maxAttempts ?? 1000)) {
            throw new AuthFailure("AUTH_CAPACITY", 503);
        }

        const browser = nonce();
        const attempt: LoginAttempt = {
            state: nonce(),
            browserHash: digest(browser),
            verifier: nonce(),
            expiresAt: this.now() + 300_000,
            previousSessionKey: this.get(previousSession)?.key,
            controller: new AbortController(),
            claimed: false,
        };

        this.attempts.set(attempt.state, attempt);

        return { attempt, browser, challenge: digest(attempt.verifier) };
    }
    claim(
        state: string | undefined,
        browser: string | undefined,
    ): LoginAttempt {
        this.prune();
        const attempt =
            state && isNonce(state) ? this.attempts.get(state) : undefined;

        if (
            this.closed ||
            !attempt ||
            attempt.claimed ||
            !isNonce(browser) ||
            !sameNonce(attempt.browserHash, digest(browser))
        ) {
            throw new AuthFailure("INVALID_LOGIN", 400);
        }

        attempt.claimed = true;

        return attempt;
    }
    finish(
        attempt: LoginAttempt,
        identity: OAuthIdentity,
        previousSession?: string,
    ) {
        this.prune();

        if (
            this.closed ||
            this.attempts.get(attempt.state) !== attempt ||
            attempt.controller.signal.aborted ||
            !attempt.claimed ||
            identity.expiresAt <= this.now()
        ) {
            throw new AuthFailure("INVALID_LOGIN", 400);
        }

        const previous = this.get(previousSession);

        if (
            !previous &&
            this.sessions.size >= (this.options.maxSessions ?? 1000)
        ) {
            throw new AuthFailure("AUTH_CAPACITY", 503);
        }

        const token = nonce();
        const session: WebSession = Object.freeze({
            user: Object.freeze({ ...identity.user }),
            accessToken: identity.accessToken,
            expiresAt: Math.min(identity.expiresAt, this.now() + 28_800_000),
            key: digest(token),
            csrfToken: nonce(),
        });

        if (previous) {
            this.deleteSession(previous.key);
        }

        this.sessions.set(session.key, session);
        this.attempts.delete(attempt.state);
        attempt.controller.abort();

        return {
            token,
            session,
            maxAgeSeconds: Math.floor((session.expiresAt - this.now()) / 1000),
        };
    }
    end(attempt: LoginAttempt) {
        if (this.attempts.get(attempt.state) === attempt) {
            this.attempts.delete(attempt.state);
        }

        attempt.controller.abort();
    }
    get(token: string | undefined): WebSession | undefined {
        this.prune();

        return !this.closed && isNonce(token)
            ? this.sessions.get(digest(token))
            : undefined;
    }
    valid(session: WebSession): boolean {
        this.prune();

        return !this.closed && this.sessions.get(session.key) === session;
    }
    logout(session: WebSession, browser?: string) {
        this.deleteSession(session.key);
        this.cancelBrowser(browser);

        for (const attempt of this.attempts.values()) {
            if (attempt.previousSessionKey === session.key) {
                this.end(attempt);
            }
        }
    }
    cancelBrowser(browser: string | undefined) {
        if (!isNonce(browser)) {
            return;
        }

        const hash = digest(browser);

        for (const attempt of this.attempts.values()) {
            if (sameNonce(attempt.browserHash, hash)) {
                this.end(attempt);
            }
        }
    }
    close() {
        this.closed = true;

        for (const attempt of this.attempts.values()) {
            this.end(attempt);
        }

        for (const key of this.sessions.keys()) {
            this.deleteSession(key);
        }
    }
    get sizes() {
        this.prune();

        return { attempts: this.attempts.size, sessions: this.sessions.size };
    }
}
