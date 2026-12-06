import {
    ChannelType,
    Client,
    Events,
    GatewayIntentBits,
    PermissionFlagsBits,
} from "discord.js";

import { VoiceSmokePlayback } from "@discordmusic/adapters/discord/voice-smoke-playback.js";
import {
    VoiceSmokeFailure,
    withDeadline,
} from "@discordmusic/adapters/discord/voice-smoke-failure.js";
import { createRequestPlayback } from "@discordmusic/app/create-request-playback.js";
import { readVoiceSmokeConfig } from "@discordmusic/app/voice-smoke-config.js";

export const voiceSmokeClientTimeouts = Object.freeze({
    prepare: 20_000,
    cleanup: 5_000,
});

export function createVoiceSmokeClient(): Client {
    return new Client({
        intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildVoiceStates],
        rest: { timeout: 15_000, retries: 0 },
    });
}

export async function runVoiceSmoke(
    environment: NodeJS.ProcessEnv,
    createClient: () => Client = createVoiceSmokeClient,
): Promise<void> {
    const config = readVoiceSmokeConfig(environment);
    const client = createClient();
    let active = true;
    let phase = "Discord preparation";
    let failure: { cause: unknown } | undefined;
    const lifecycle = new AbortController();
    let rejectClientFailure: (cause: unknown) => void = () => {};
    const clientFailed = new Promise<never>((_, reject) => {
        rejectClientFailure = reject;
    });

    void clientFailed.catch(() => {});
    const onError = (cause: unknown) => {
        if (active) {
            rejectClientFailure(cause);
            lifecycle.abort(cause);
        }
    };
    const onInvalidated = () =>
        onError(new VoiceSmokeFailure("Discord session invalidated"));

    client.on(Events.Error, onError);
    client.on(Events.ShardError, onError);
    client.on(Events.Invalidated, onInvalidated);
    let markReady: () => void = () => {};
    const ready = new Promise<void>((resolve) => {
        markReady = resolve;
    });

    client.once(Events.ClientReady, markReady);

    try {
        const preparation = (async () => {
            await Promise.all([client.login(config.token), ready]);

            if (!active) {
                throw new VoiceSmokeFailure("Discord preparation cancelled");
            }

            const channel = await client.channels.fetch(config.voiceChannelId);

            if (
                !channel ||
                channel.type !== ChannelType.GuildVoice ||
                channel.guild.id !== config.guildId
            ) {
                throw new VoiceSmokeFailure(
                    "channel validation: expected a voice channel in the configured guild",
                );
            }

            if (!active) {
                throw new VoiceSmokeFailure("Discord preparation cancelled");
            }

            const member = await channel.guild.members.fetchMe();
            const permissions = channel.permissionsFor(member);

            if (
                !permissions?.has([
                    PermissionFlagsBits.ViewChannel,
                    PermissionFlagsBits.Connect,
                    PermissionFlagsBits.Speak,
                ])
            ) {
                throw new VoiceSmokeFailure(
                    "channel permissions: ViewChannel, Connect and Speak are required",
                );
            }

            return channel;
        })();
        const channel = await withDeadline(
            Promise.race([preparation, clientFailed]),
            voiceSmokeClientTimeouts.prepare,
            phase,
        );

        phase = "playback";
        const trackReference = "fixture:voice-smoke";
        const adapter = new VoiceSmokePlayback({
            guildId: config.guildId,
            voiceChannelId: config.voiceChannelId,
            adapterCreator: channel.guild.voiceAdapterCreator,
            trackReference,
            sourcePath: new URL(
                "../../fixtures/audio/voice-smoke.ogg",
                import.meta.url,
            ),
            signal: lifecycle.signal,
        });
        // The adapter owns the bounded voice cycle and closes it even when the client fails.
        // Gateway errors cancel the same cycle; the application still awaits its cleanup.
        const playback = createRequestPlayback(adapter).execute({
            guildId: config.guildId,
            voiceChannelId: config.voiceChannelId,
            trackReference,
        });
        const result = await playback;

        if (result.status === "failed") {
            throw result.cause;
        }
    } catch (cause: unknown) {
        failure = {
            cause:
                cause instanceof VoiceSmokeFailure
                    ? cause
                    : new VoiceSmokeFailure(phase, { cause }),
        };
    } finally {
        active = false;
        client.off(Events.ClientReady, markReady);

        try {
            await withDeadline(
                client.destroy(),
                voiceSmokeClientTimeouts.cleanup,
                "Discord cleanup",
            );
        } catch (cause: unknown) {
            failure ??= {
                cause:
                    cause instanceof VoiceSmokeFailure
                        ? cause
                        : new VoiceSmokeFailure("Discord cleanup", { cause }),
            };
        }
    }

    if (failure) {
        throw failure.cause;
    }
}
