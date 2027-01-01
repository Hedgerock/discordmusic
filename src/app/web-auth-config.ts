import { isDiscordId } from "@discordmusic/adapters/discord/discord-id.js";
import { BackendFailure } from "@discordmusic/app/backend-failure.js";

export interface WebAuthConfig {
    readonly publicOrigin: string;
    readonly clientId: string;
    readonly clientSecret: string;
    readonly secureCookies: boolean;
    readonly quotaAdminIds?: ReadonlySet<string>;
}

function quotaAdmins(value: string | undefined) {
    const list = value?.trim();

    if (!list) {
        return undefined;
    }

    const ids = list.split(",").map((id) => id.trim());

    if (!ids.every(isDiscordId)) {
        throw new BackendFailure("configuration: YOUTUBE_QUOTA_ADMIN_IDS");
    }

    return new Set(ids);
}

export function readWebAuthConfig(
    environment: NodeJS.ProcessEnv,
): WebAuthConfig | undefined {
    const origin = environment.WEB_PUBLIC_ORIGIN?.trim();
    const clientId = environment.DISCORD_CLIENT_ID?.trim();
    const clientSecret = environment.DISCORD_CLIENT_SECRET?.trim();

    if (!origin && !clientId && !clientSecret) {
        return undefined;
    }

    if (!clientId || !isDiscordId(clientId)) {
        throw new BackendFailure("configuration: DISCORD_CLIENT_ID");
    }

    if (
        !clientSecret ||
        clientSecret.length > 512 ||
        /[\r\n]/.test(clientSecret)
    ) {
        throw new BackendFailure("configuration: DISCORD_CLIENT_SECRET");
    }

    let url: URL;

    try {
        url = new URL(origin ?? "");
    } catch {
        throw new BackendFailure("configuration: WEB_PUBLIC_ORIGIN");
    }

    const localHttp =
        url.protocol === "http:" &&
        ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) &&
        environment.WEB_ALLOW_INSECURE_HTTP === "true";

    if (
        (!localHttp && url.protocol !== "https:") ||
        url.username ||
        url.password ||
        url.pathname !== "/" ||
        url.search ||
        url.hash
    ) {
        throw new BackendFailure(
            "configuration: WEB_PUBLIC_ORIGIN requires HTTPS or explicit loopback HTTP",
        );
    }

    const quotaAdminIds = quotaAdmins(environment.YOUTUBE_QUOTA_ADMIN_IDS);

    return {
        publicOrigin: url.origin,
        clientId,
        clientSecret,
        secureCookies: !localHttp,
        ...(quotaAdminIds ? { quotaAdminIds } : {}),
    };
}
