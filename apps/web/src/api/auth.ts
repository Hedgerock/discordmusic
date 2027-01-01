export interface BrowserSession {
    readonly user: {
        readonly id: string;
        readonly displayName: string;
        readonly avatarUrl?: string;
    };
    readonly csrfToken: string;
    readonly expiresAt: number;
    readonly voiceRevision?: string;
    readonly canViewYoutubeQuota?: true;
    readonly youtubeAccess?: "public" | "preview" | "disabled";
}
export interface BrowserGuild {
    readonly id: string;
    readonly name: string;
    readonly iconUrl?: string;
    readonly hasCurrentVoice?: boolean;
    readonly setupRequired?: true;
    readonly canSetTextChannel?: true;
    readonly textChannelIssue?: "missing" | "permissions";
    readonly inviteClientId?: string;
    readonly voice?:
        | { readonly channels: readonly BrowserChannel[] }
        | { readonly error: string };
}
export interface BrowserChannel extends Pick<BrowserGuild, "id" | "name"> {
    readonly isCurrent: boolean;
}
export interface BrowserVoicePeers {
    readonly channelId: string;
    readonly total: number;
    readonly preview: readonly Pick<
        BrowserSession["user"],
        "displayName" | "avatarUrl"
    >[];
}
export class ApiFailure extends Error {
    constructor(
        readonly status: number,
        readonly code: string = "REQUEST_FAILED",
    ) {
        super("The request could not be completed.");
    }
}
const object = (value: unknown): value is Record<string, unknown> =>
    value !== null && typeof value === "object" && !Array.isArray(value);
const id = (value: unknown): value is string =>
    typeof value === "string" &&
    /^[1-9][0-9]{0,19}$/.test(value) &&
    BigInt(value) <= 2n ** 64n - 1n;

export const named = (value: unknown): value is BrowserGuild =>
    object(value) &&
    id(value.id) &&
    typeof value.name === "string" &&
    value.name.length > 0 &&
    Array.from(value.name).length <= 100;

export function playableGuild(guild: BrowserGuild) {
    return !guild.setupRequired && !guild.inviteClientId;
}

function validGuild(value: unknown) {
    if (!named(value)) {
        return false;
    }

    if (value.inviteClientId !== undefined && !id(value.inviteClientId)) {
        return false;
    }

    if (
        (value.canSetTextChannel !== undefined &&
            value.canSetTextChannel !== true) ||
        (value.textChannelIssue !== undefined &&
            value.textChannelIssue !== "missing" &&
            value.textChannelIssue !== "permissions") ||
        (value.inviteClientId &&
            (value.canSetTextChannel || value.textChannelIssue))
    ) {
        return false;
    }

    if (value.setupRequired !== undefined && value.setupRequired !== true) {
        return false;
    }

    return (
        playableGuild(value) ||
        (!(value.setupRequired && value.inviteClientId) &&
            value.hasCurrentVoice === undefined &&
            value.voice === undefined)
    );
}

// Backend reads have a 20-second operation budget; allow transport and JSON consumption.
export const authReadTimeoutMs = 25_000;
export async function json(
    path: string,
    parent: AbortSignal,
    headers?: Record<string, string>,
    body?: string,
): Promise<unknown> {
    const timeout = new AbortController();
    const signal = AbortSignal.any([parent, timeout.signal]);
    const deadline = setTimeout(
        () => timeout.abort(new ApiFailure(504, "REQUEST_TIMEOUT")),
        authReadTimeoutMs,
    );

    try {
        signal.throwIfAborted();
        const response = await fetch(path, {
            signal,
            ...(headers ? { headers } : {}),
            ...(body !== undefined ? { method: "POST", body } : {}),
            cache: "no-store",
            credentials: "same-origin",
            redirect: "error",
        });

        if (!response.ok) {
            let code = "REQUEST_FAILED";

            try {
                const body: unknown = await response.json();

                if (
                    object(body) &&
                    object(body.error) &&
                    typeof body.error.code === "string" &&
                    /^[A-Z_]{1,64}$/.test(body.error.code)
                ) {
                    code = body.error.code;
                }
            } catch {
                signal.throwIfAborted();
            }

            signal.throwIfAborted();

            throw new ApiFailure(response.status, code);
        }

        let value: unknown;

        try {
            value = await response.json();
        } catch {
            signal.throwIfAborted();

            throw new ApiFailure(503, "INVALID_RESPONSE");
        }

        signal.throwIfAborted();

        return value;
    } finally {
        clearTimeout(deadline);
    }
}
export function accessErrorCode(cause: unknown): string {
    return cause instanceof ApiFailure ? cause.code : "REQUEST_FAILED";
}

function isVoiceRevision(value: unknown): value is string {
    return (
        typeof value === "string" &&
        /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(
            value,
        )
    );
}

function parsePeers(value: unknown): BrowserVoicePeers | undefined {
    if (
        !object(value) ||
        !id(value.channelId) ||
        typeof value.total !== "number" ||
        !Number.isSafeInteger(value.total) ||
        value.total < 0 ||
        !Array.isArray(value.preview) ||
        value.preview.length !== Math.min(value.total, 3)
    ) {
        return;
    }

    const preview = [];

    for (const person of value.preview) {
        if (
            !object(person) ||
            typeof person.displayName !== "string" ||
            !person.displayName.trim() ||
            person.displayName.length > 100
        ) {
            return;
        }

        const { displayName, avatarUrl } = person;

        preview.push({
            displayName,
            ...(typeof avatarUrl === "string" &&
            /^https:\/\/cdn\.discordapp\.com\/avatars\/[1-9][0-9]{0,19}\/(?:a_)?[a-f0-9]{32}\.png\?size=64$/.test(
                avatarUrl,
            )
                ? { avatarUrl }
                : {}),
        });
    }

    return { channelId: value.channelId, total: value.total, preview };
}

export async function waitForVoiceRoom(
    revision: string | undefined,
    signal: AbortSignal,
    peersRevision?: string,
) {
    const value = await json("/api/session/voice", signal, {
        ...(revision ? { "X-Voice-Revision": revision } : {}),
        "X-Voice-Peers": peersRevision ?? "-",
    });

    if (!object(value) || !isVoiceRevision(value.voiceRevision)) {
        throw new ApiFailure(503, "INVALID_RESPONSE");
    }

    const cursor = isVoiceRevision(value.peersRevision)
        ? value.peersRevision
        : undefined;

    return {
        voiceRevision: value.voiceRevision,
        peersRevision: cursor,
        peers: cursor ? parsePeers(value.peers) : undefined,
    };
}

export async function readSession(
    signal: AbortSignal,
): Promise<BrowserSession | null> {
    let value: unknown;

    try {
        value = await json("/api/session", signal);
    } catch (cause: unknown) {
        if (cause instanceof ApiFailure && cause.status === 401) {
            return null;
        }

        throw cause;
    }

    if (
        !object(value) ||
        !object(value.user) ||
        !id(value.user.id) ||
        typeof value.user.displayName !== "string" ||
        !value.user.displayName.length ||
        value.user.displayName.length > 100 ||
        typeof value.csrfToken !== "string" ||
        !/^[A-Za-z0-9_-]{43}$/.test(value.csrfToken) ||
        typeof value.expiresAt !== "number" ||
        !Number.isSafeInteger(value.expiresAt) ||
        value.expiresAt <= 0
    ) {
        throw new ApiFailure(503, "INVALID_RESPONSE");
    }

    return {
        user: {
            id: value.user.id,
            displayName: value.user.displayName,
            ...(typeof value.user.avatarUrl === "string" &&
            new RegExp(
                `^https://cdn\\.discordapp\\.com/avatars/${value.user.id}/(?:a_)?[a-f0-9]{32}\\.png\\?size=64$`,
            ).test(value.user.avatarUrl)
                ? { avatarUrl: value.user.avatarUrl }
                : {}),
        },
        csrfToken: value.csrfToken,
        expiresAt: value.expiresAt,
        ...(value.canViewYoutubeQuota === true
            ? { canViewYoutubeQuota: true }
            : {}),
        ...(value.youtubeAccess === "public" ||
        value.youtubeAccess === "preview" ||
        value.youtubeAccess === "disabled"
            ? { youtubeAccess: value.youtubeAccess }
            : {}),
        ...(isVoiceRevision(value.voiceRevision)
            ? { voiceRevision: value.voiceRevision }
            : {}),
    };
}
export async function readGuilds(
    signal: AbortSignal,
): Promise<readonly BrowserGuild[]> {
    const value = await json("/api/guilds", signal);

    if (
        !object(value) ||
        !Array.isArray(value.guilds) ||
        value.guilds.length > 1000 ||
        !value.guilds.every(validGuild)
    ) {
        throw new ApiFailure(503, "INVALID_RESPONSE");
    }

    return value.guilds.map(
        ({
            id,
            name,
            iconUrl,
            hasCurrentVoice,
            voice,
            setupRequired,
            canSetTextChannel,
            textChannelIssue,
            inviteClientId,
        }: BrowserGuild) => ({
            id,
            name,
            ...(setupRequired ? { setupRequired } : {}),
            ...(canSetTextChannel ? { canSetTextChannel } : {}),
            ...(textChannelIssue ? { textChannelIssue } : {}),
            ...(inviteClientId ? { inviteClientId } : {}),
            ...(hasCurrentVoice === true ? { hasCurrentVoice } : {}),
            ...(hasCurrentVoice === true && voice !== undefined
                ? { voice: parseVoice(voice) }
                : {}),
            ...(typeof iconUrl === "string" &&
            new RegExp(
                `^https://cdn\\.discordapp\\.com/icons/${id}/(?:a_)?[a-f0-9]{32}\\.png\\?size=64$`,
            ).test(iconUrl)
                ? { iconUrl }
                : {}),
        }),
    );
}
function parseVoice(value: unknown) {
    if (object(value) && "error" in value) {
        if (
            !("channels" in value) &&
            typeof value.error === "string" &&
            [
                "FORBIDDEN",
                "GUILD_UNAVAILABLE",
                "INVALID_REQUEST",
                "DISCORD_UNAVAILABLE",
            ].includes(value.error)
        ) {
            return { error: value.error };
        }

        throw new ApiFailure(503, "INVALID_RESPONSE");
    }

    return { channels: parseChannels(value) };
}

export async function readChannels(
    guildId: string,
    signal: AbortSignal,
): Promise<readonly BrowserChannel[]> {
    if (!id(guildId)) {
        throw new ApiFailure(400);
    }

    const value = await json(`/api/guilds/${guildId}/voice-channels`, signal);

    return parseChannels(value);
}

function parseChannels(value: unknown): readonly BrowserChannel[] {
    if (
        !object(value) ||
        !Array.isArray(value.channels) ||
        value.channels.length > 1000 ||
        !value.channels.every(
            (channel: unknown) =>
                named(channel) &&
                "isCurrent" in channel &&
                typeof channel.isCurrent === "boolean",
        )
    ) {
        throw new ApiFailure(503, "INVALID_RESPONSE");
    }

    return value.channels.map(({ id, name, isCurrent }: BrowserChannel) => ({
        id,
        name,
        isCurrent,
    }));
}
export async function logoutSession(
    csrfToken: string,
    signal: AbortSignal,
): Promise<void> {
    const response = await fetch("/auth/logout", {
        method: "POST",
        signal,
        cache: "no-store",
        credentials: "same-origin",
        redirect: "error",
        headers: { "X-CSRF-Token": csrfToken },
    });

    if (response.status !== 204 && response.status !== 401) {
        throw new ApiFailure(response.status);
    }
}
