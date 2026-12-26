export type AuthErrorCode =
    | "AUTH_REQUIRED"
    | "TEXT_CHANNEL_UNAVAILABLE"
    | "TEXT_CHANNEL_FIXED"
    | "SETTINGS_CHANGED"
    | "SETTINGS_BUSY"
    | "SETTINGS_UNAVAILABLE"
    | "INVALID_LOGIN"
    | "AUTH_FORBIDDEN"
    | "AUTH_CAPACITY"
    | "AUTH_UNAVAILABLE"
    | "INVALID_REQUEST"
    | "PAYLOAD_TOO_LARGE";
export class AuthFailure extends Error {
    constructor(
        readonly code: AuthErrorCode,
        readonly status: number,
        options?: ErrorOptions,
    ) {
        super(code, options);
    }
}
export interface OAuthIdentity {
    readonly user: {
        readonly id: string;
        readonly displayName: string;
        readonly avatarUrl?: string;
    };
    readonly accessToken: string;
    readonly expiresAt: number;
}
export interface OAuthGuild {
    readonly id: string;
    readonly invitationName?: string;
}
export interface OAuthProvider {
    memberships?(
        accessToken: string,
        signal: AbortSignal,
    ): Promise<readonly OAuthGuild[]>;
    authorizationUrl(state: string, challenge: string): string;
    exchange(
        code: string,
        verifier: string,
        signal: AbortSignal,
    ): Promise<OAuthIdentity>;
    guildIds(
        accessToken: string,
        configured: readonly string[],
        signal: AbortSignal,
    ): Promise<readonly string[]>;
}
export function checkAbort(signal: AbortSignal): void {
    if (signal.aborted) {
        throw new AuthFailure("AUTH_UNAVAILABLE", 503);
    }
}
