import { MessageFlags, Routes } from "discord.js";
import type { Client } from "discord.js";

import { approvedTrack } from "@discordmusic/adapters/audius/approved-track.js";
import {
    musicLimits,
    MusicPilotFailure,
} from "@discordmusic/adapters/music/pilot-control.js";
import type { SessionAttribution } from "@discordmusic/adapters/discord/music-smoke-playback.js";

export function attributionContent(): string {
    return [
        `Music by ${approvedTrack.artist} — ${approvedTrack.title}`,
        approvedTrack.page,
        `(c) ${approvedTrack.artist}. CC BY 4.0: ${approvedTrack.license}`,
        `Artist's license grant: ${approvedTrack.rights}`,
        "Format converted for playback; no artistic edits.",
        "Audius Open Music License: https://openaudiofoundation.org/open-music-license.pdf",
        "Audius API Terms: https://audius.co/documents/ApiTerms.pdf",
        "Audius Privacy Policy: https://audius.co/legal/privacy-policy",
    ].join("\n");
}

function transientDeleteFailure(cause: unknown): boolean {
    if (!cause || typeof cause !== "object") {
        return false;
    }

    if ("status" in cause) {
        // The Discord SDK manages HTTP retries and rate limits.
        return false;
    }

    const code = "code" in cause ? cause.code : undefined;

    return (
        typeof code === "string" &&
        [
            "ECONNRESET",
            "ETIMEDOUT",
            "EPIPE",
            "UND_ERR_SOCKET",
            "UND_ERR_CONNECT_TIMEOUT",
            "UND_ERR_HEADERS_TIMEOUT",
        ].includes(code)
    );
}

async function removeAttribution(
    client: Client,
    channelId: string,
    id: string,
) {
    const route = Routes.channelMessage(channelId, id);
    // The player stops waiting at 10 s. Let the second DELETE confirm a late
    // response within its own budget without issuing another request.
    const deadline = AbortSignal.timeout(musicLimits.cleanup * 1.5);
    const first = AbortSignal.any([
        deadline,
        AbortSignal.timeout(musicLimits.cleanup / 2),
    ]);

    for (const signal of [first, deadline]) {
        try {
            await client.rest.delete(route, { signal });

            return;
        } catch (cause: unknown) {
            if (
                cause &&
                typeof cause === "object" &&
                "code" in cause &&
                cause.code === 10008
            ) {
                return;
            }

            const timedOut =
                first.aborted &&
                cause instanceof Error &&
                (cause.name === "AbortError" || cause.name === "TimeoutError");

            if (
                signal === deadline ||
                deadline.aborted ||
                (!timedOut && !transientDeleteFailure(cause))
            ) {
                throw cause;
            }
        }
    }
}

export async function publishAttribution(
    client: Client,
    channelId: string,
    signal: AbortSignal,
    content: string = attributionContent(),
): Promise<SessionAttribution> {
    signal.throwIfAborted();
    const result: unknown = await client.rest.post(
        Routes.channelMessages(channelId),
        {
            body: {
                content,
                allowed_mentions: { parse: [] },
                flags: MessageFlags.SuppressEmbeds,
            },
            signal,
        },
    );

    if (
        !result ||
        typeof result !== "object" ||
        !("id" in result) ||
        typeof result.id !== "string" ||
        !/^[1-9][0-9]{0,19}$/.test(result.id)
    ) {
        throw new MusicPilotFailure("attribution response");
    }

    const id = result.id;
    let release: Promise<void> | undefined;

    return {
        close() {
            release ??= removeAttribution(client, channelId, id);

            return release;
        },
    };
}
