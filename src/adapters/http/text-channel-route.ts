import type { IncomingMessage } from "node:http";

import {
    AuthFailure,
    checkAbort,
} from "@discordmusic/adapters/auth/auth-types.js";
import type {
    ChannelRequest,
    ChannelUpdate,
    GuildTextChannels,
} from "@discordmusic/adapters/discord/guild-text-channels.js";
import { isDiscordId } from "@discordmusic/adapters/discord/discord-id.js";
import { playbackBody } from "@discordmusic/adapters/http/playback-json.js";

interface ChannelRoute extends ChannelRequest {
    readonly service: Pick<GuildTextChannels, "execute">;
    readonly scope: () => Promise<{
        ids: readonly string[];
        visible: readonly string[];
    }>;
    readonly changed: () => void;
}

async function readUpdate(
    request: IncomingMessage,
    signal: AbortSignal,
): Promise<ChannelUpdate> {
    const body = await playbackBody(request, signal);
    const { channelId, version } = body;

    if (
        Object.keys(body).length !== 2 ||
        typeof channelId !== "string" ||
        !isDiscordId(channelId) ||
        typeof version !== "string" ||
        !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(
            version,
        )
    ) {
        throw new AuthFailure("INVALID_REQUEST", 400);
    }

    return { channelId, version };
}

export async function handleTextChannel(
    request: IncomingMessage,
    route: ChannelRoute,
) {
    const { service, signal, guildId, assertCurrent } = route;
    const save = request.method === "POST";

    assertCurrent();
    const update = save ? await readUpdate(request, signal) : undefined;
    const { ids, visible } = await route.scope();

    assertCurrent();
    checkAbort(signal);

    if (!visible.includes(guildId) || !ids.includes(guildId)) {
        throw new AuthFailure("AUTH_FORBIDDEN", 403);
    }

    const result = await service.execute(route, update);

    if (save) {
        route.changed();
    }

    return result;
}
