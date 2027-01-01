import type { StartPlaylistResult } from "@discordmusic/core/model/playlist-start.js";
import type { QueueCommandResult } from "@discordmusic/core/port/queue-commands-port.js";

type Command = {
    readonly guildId: string;
    readonly actorId: string;
    readonly requestId: string;
};
type Receipt = StartPlaylistResult | QueueCommandResult;
type Cached = {
    guildId: string;
    fingerprint: string;
    result: Receipt;
    expires: number;
    timer: NodeJS.Timeout;
};
const lifetimeMs = 10 * 60_000;
const keyOf = (input: Command) =>
    JSON.stringify([input.guildId, input.actorId, input.requestId]);

export class QueueCommandCache {
    private readonly records = new Map<string, Cached>();
    constructor(
        private readonly now = Date.now,
        private readonly capacity = 1000,
    ) {}

    get full() {
        return this.records.size >= this.capacity;
    }

    read(input: Command) {
        const now = this.now();

        for (const [key, record] of this.records) {
            if (record.expires <= now) {
                clearTimeout(record.timer);
                this.records.delete(key);
            }
        }

        return this.records.get(keyOf(input));
    }

    record(input: Command, fingerprint: string, result: Receipt) {
        const key = keyOf(input);
        const timer = setTimeout(
            () => this.records.delete(key),
            lifetimeMs,
        ).unref();

        this.records.set(key, {
            guildId: input.guildId,
            fingerprint,
            expires: this.now() + lifetimeMs,
            result,
            timer,
        });
    }

    clear(guildId?: string) {
        for (const [key, record] of this.records) {
            if (guildId === undefined || record.guildId === guildId) {
                clearTimeout(record.timer);
                this.records.delete(key);
            }
        }
    }
}
