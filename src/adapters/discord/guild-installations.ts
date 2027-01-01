import { Events, GatewayDispatchEvents } from "discord.js";
import type { Client, GatewayDispatchPayload } from "discord.js";

// A fresh READY replaces the shard's membership, even if the SDK still
// has a cached guild that disappeared while the gateway was disconnected.
export function watchGuildInstallations(
    client: Client,
    removed: (guildId: string) => void,
) {
    const shards = new Map<number, Set<string>>();
    const receive = (event: GatewayDispatchPayload, shardId: number) => {
        switch (event.t) {
            case GatewayDispatchEvents.Ready: {
                const previous = shards.get(shardId);
                const current = new Set(event.d.guilds.map(({ id }) => id));

                shards.set(shardId, current);

                // Only reconcile memberships observed on this shard during this run.
                for (const id of previous ?? []) {
                    if (!current.has(id)) {
                        removed(id);
                    }
                }

                break;
            }
            case GatewayDispatchEvents.GuildCreate: {
                shards.get(shardId)?.add(event.d.id);
                break;
            }
            case GatewayDispatchEvents.GuildDelete: {
                if (
                    !event.d.unavailable &&
                    shards.get(shardId)?.delete(event.d.id)
                ) {
                    removed(event.d.id);
                }

                break;
            }
        }
    };

    client.on(Events.Raw, receive);

    return {
        has: (id: string) => {
            for (const guilds of shards.values()) {
                if (guilds.has(id)) {
                    return true;
                }
            }

            return false;
        },
        close() {
            client.off(Events.Raw, receive);
            shards.clear();
        },
    };
}
