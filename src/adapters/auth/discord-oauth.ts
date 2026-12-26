import { setTimeout as wait } from "node:timers/promises";

import { PermissionFlagsBits } from "discord.js";

import type { WebAuthConfig } from "@discordmusic/app/web-auth-config.js";
import { isDiscordId } from "@discordmusic/adapters/discord/discord-id.js";
import {
    AuthFailure,
    checkAbort,
} from "@discordmusic/adapters/auth/auth-types.js";
import type {
    OAuthGuild,
    OAuthIdentity,
    OAuthProvider,
} from "@discordmusic/adapters/auth/auth-types.js";

const object = (value: unknown): value is Record<string, unknown> =>
    value !== null && typeof value === "object" && !Array.isArray(value);

function canInvite(guild: Record<string, unknown>) {
    if (guild.owner === true) {
        return true;
    }

    const permissions = guild.permissions;
    const manage =
        PermissionFlagsBits.ManageGuild | PermissionFlagsBits.Administrator;

    return (
        typeof permissions === "string" &&
        /^\d{1,20}$/.test(permissions) &&
        (BigInt(permissions) & manage) !== 0n
    );
}

export class DiscordOAuth implements OAuthProvider {
    constructor(
        private readonly config: WebAuthConfig,
        private readonly request: typeof fetch = fetch,
        private readonly now: () => number = Date.now,
    ) {}
    authorizationUrl(state: string, challenge: string): string {
        const url = new URL("https://discord.com/oauth2/authorize");

        url.search = new URLSearchParams({
            client_id: this.config.clientId,
            response_type: "code",
            redirect_uri: `${this.config.publicOrigin}/auth/discord/callback`,
            scope: "identify guilds",
            state,
            code_challenge: challenge,
            code_challenge_method: "S256",
        }).toString();

        return url.href;
    }
    private async json(
        url: string,
        init: RequestInit,
        parent: AbortSignal,
        guildRead = false,
    ): Promise<unknown> {
        const controller = new AbortController();
        const signal = AbortSignal.any([controller.signal, parent]);
        const timer = setTimeout(() => controller.abort(), 10_000);
        let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
        const aborted = () => {
            void reader?.cancel().catch(() => {});
        };

        signal.addEventListener("abort", aborted, { once: true });

        try {
            checkAbort(signal);
            const send = () =>
                this.request(url, {
                    ...init,
                    signal,
                    redirect: "error",
                    cache: "no-store",
                });
            let response = await send();

            // Only the read of /users/@me/guilds can wait once. The original
            // deadline and cancellation signal cover the wait and both attempts.
            if (guildRead && !signal.aborted && response.status === 429) {
                const header = response.headers.get("Retry-After") ?? "";
                const seconds = /^\d+(?:\.\d+)?$/.test(header)
                    ? Number(header)
                    : 0;

                if (seconds > 0 && seconds <= 5) {
                    void response.body?.cancel().catch(() => {});
                    await wait(Math.ceil(seconds * 1_000), undefined, {
                        signal,
                    });
                    checkAbort(signal);
                    response = await send();
                }
            }

            if (signal.aborted || !response.ok) {
                void response.body?.cancel().catch(() => {});

                if (!signal.aborted && guildRead && response.status === 401) {
                    throw new AuthFailure("AUTH_REQUIRED", 401);
                }

                throw new AuthFailure("AUTH_UNAVAILABLE", 503);
            }

            if (!response.body) {
                throw new AuthFailure("AUTH_UNAVAILABLE", 503);
            }

            reader = response.body.getReader();
            const parts: Buffer[] = [];
            let size = 0;

            while (true) {
                checkAbort(signal);
                const chunk = await reader.read();

                if (chunk.done) {
                    break;
                }

                size += chunk.value.byteLength;

                if (size > 262_144) {
                    throw new AuthFailure("AUTH_UNAVAILABLE", 503);
                }

                parts.push(Buffer.from(chunk.value));
            }

            checkAbort(signal);

            return JSON.parse(Buffer.concat(parts).toString("utf8")) as unknown;
        } catch (cause: unknown) {
            if (cause instanceof AuthFailure) {
                throw cause;
            }

            throw new AuthFailure("AUTH_UNAVAILABLE", 503, { cause });
        } finally {
            clearTimeout(timer);
            signal.removeEventListener("abort", aborted);
            void reader?.cancel().catch(() => {});
        }
    }
    async exchange(
        code: string,
        verifier: string,
        signal: AbortSignal,
    ): Promise<OAuthIdentity> {
        const token = await this.json(
            "https://discord.com/api/oauth2/token",
            {
                method: "POST",
                headers: {
                    "Content-Type": "application/x-www-form-urlencoded",
                    Accept: "application/json",
                },
                body: new URLSearchParams({
                    client_id: this.config.clientId,
                    client_secret: this.config.clientSecret,
                    grant_type: "authorization_code",
                    code,
                    code_verifier: verifier,
                    redirect_uri: `${this.config.publicOrigin}/auth/discord/callback`,
                }).toString(),
            },
            signal,
        );

        if (
            !object(token) ||
            typeof token.access_token !== "string" ||
            !/^[\x21-\x7e]{1,4096}$/.test(token.access_token) ||
            typeof token.token_type !== "string" ||
            token.token_type.toLowerCase() !== "bearer" ||
            !Number.isSafeInteger(token.expires_in) ||
            (token.expires_in as number) <= 0 ||
            (token.expires_in as number) > 31_536_000 ||
            typeof token.scope !== "string" ||
            !["identify", "guilds"].every((scope) =>
                (token.scope as string).split(" ").includes(scope),
            )
        ) {
            throw new AuthFailure("AUTH_UNAVAILABLE", 503);
        }

        const expiresAt = this.now() + (token.expires_in as number) * 1_000;
        const user = await this.json(
            "https://discord.com/api/v10/users/@me",
            {
                headers: {
                    Authorization: `Bearer ${token.access_token}`,
                    Accept: "application/json",
                },
            },
            signal,
        );

        if (
            !object(user) ||
            typeof user.id !== "string" ||
            !isDiscordId(user.id)
        ) {
            throw new AuthFailure("AUTH_UNAVAILABLE", 503);
        }

        const displayName =
            typeof user.global_name === "string" && user.global_name.length
                ? user.global_name
                : user.username;

        if (
            typeof displayName !== "string" ||
            displayName.length === 0 ||
            displayName.length > 100 ||
            Array.from(displayName).some(
                (character) =>
                    character.charCodeAt(0) < 32 ||
                    character.charCodeAt(0) === 127,
            )
        ) {
            throw new AuthFailure("AUTH_UNAVAILABLE", 503);
        }

        checkAbort(signal);

        return {
            user: {
                id: user.id,
                displayName,
                ...(typeof user.avatar === "string" &&
                /^(?:a_)?[a-f0-9]{32}$/.test(user.avatar)
                    ? {
                          avatarUrl: `https://cdn.discordapp.com/avatars/${user.id}/${user.avatar}.png?size=64`,
                      }
                    : {}),
            },
            accessToken: token.access_token,
            expiresAt,
        };
    }
    async guildIds(
        accessToken: string,
        configured: readonly string[],
        signal: AbortSignal,
    ): Promise<readonly string[]> {
        if (configured.length === 0) {
            return [];
        }

        const memberships = await this.memberships(accessToken, signal);

        return memberships
            .map(({ id }) => id)
            .filter((id) => configured.includes(id));
    }
    async memberships(
        accessToken: string,
        signal: AbortSignal,
    ): Promise<readonly OAuthGuild[]> {
        const result = await this.json(
            "https://discord.com/api/v10/users/@me/guilds?limit=200",
            {
                headers: {
                    Authorization: `Bearer ${accessToken}`,
                    Accept: "application/json",
                },
            },
            signal,
            true,
        );

        if (!Array.isArray(result) || result.length > 200) {
            throw new AuthFailure("AUTH_UNAVAILABLE", 503);
        }

        const found = new Map<string, OAuthGuild>();

        for (const guild of result as unknown[]) {
            if (
                !object(guild) ||
                typeof guild.id !== "string" ||
                !isDiscordId(guild.id)
            ) {
                throw new AuthFailure("AUTH_UNAVAILABLE", 503);
            }

            if (!found.has(guild.id)) {
                const name = guild.name;

                found.set(guild.id, {
                    id: guild.id,
                    ...(typeof name === "string" &&
                    name.trim() &&
                    Array.from(name).length <= 100 &&
                    canInvite(guild)
                        ? { invitationName: name }
                        : {}),
                });
            }
        }

        return [...found.values()];
    }
}
