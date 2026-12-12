import { MessageFlags, Routes } from "discord.js";
import type { Client } from "discord.js";

import { approvedTrack } from "@discordmusic/adapters/audius/approved-track.js";
import { MusicPilotFailure } from "@discordmusic/adapters/music/pilot-control.js";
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
            release ??= client.rest
                .delete(Routes.channelMessage(channelId, id), {
                    signal: AbortSignal.timeout(10_000),
                })
                .then(() => {})
                .catch((cause: unknown) => {
                    if (
                        cause &&
                        typeof cause === "object" &&
                        "code" in cause &&
                        cause.code === 10008
                    ) {
                        return;
                    }

                    throw cause;
                });

            return release;
        },
    };
}
