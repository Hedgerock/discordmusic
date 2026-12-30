import { randomUUID } from "node:crypto";

import { AuthFailure } from "@discordmusic/adapters/auth/auth-types.js";
import type { WebSession } from "@discordmusic/adapters/auth/web-sessions.js";
import type { VoiceRoom } from "@discordmusic/core/model/user-directory.js";

interface RoomWatch {
    readonly actorId: string;
    revision: string;
    room?: VoiceRoom & { revision: string };
    readonly waiting: Set<() => void>;
}

// Keep the latest revision across requests, including the gap between
// reading the directory and starting the next wait in each tab.
export class VoiceRoomChanges {
    private readonly watches = new Map<string, RoomWatch>();
    private pending = 0;

    revision(session: WebSession) {
        let watch = this.watches.get(session.key);

        if (!watch) {
            watch = {
                actorId: session.user.id,
                revision: randomUUID(),
                waiting: new Set(),
            };
            this.watches.set(session.key, watch);
        }

        return watch.revision;
    }

    changed(actorId?: string) {
        for (const watch of this.watches.values()) {
            if (actorId === undefined || watch.actorId === actorId) {
                watch.revision = randomUUID();
                delete watch.room;

                for (const finish of watch.waiting) {
                    finish();
                }
            }
        }
    }

    room(session: WebSession) {
        return this.watches.get(session.key)?.room;
    }

    // A tab can only watch a room confirmed by the directory, never a client ID.
    observe(session: WebSession, room: VoiceRoom | undefined) {
        this.revision(session);
        const watch = this.watches.get(session.key)!;

        if (watch.room?.channelId === room?.channelId) {
            return;
        }

        if (room) {
            watch.room = { ...room, revision: randomUUID() };
        } else {
            delete watch.room;
        }

        for (const finish of watch.waiting) {
            finish();
        }
    }

    peersChanged(channelId: string) {
        for (const watch of this.watches.values()) {
            if (watch.room?.channelId === channelId) {
                watch.room.revision = randomUUID();

                for (const finish of watch.waiting) {
                    finish();
                }
            }
        }
    }

    revoke(key: string) {
        const watch = this.watches.get(key);

        this.watches.delete(key);

        for (const finish of watch?.waiting ?? []) {
            finish();
        }
    }

    async wait(
        session: WebSession,
        revision: string | undefined,
        signal: AbortSignal,
        peersRevision?: string,
    ) {
        const current = this.revision(session);

        if (
            revision !== current ||
            signal.aborted ||
            (peersRevision !== undefined &&
                peersRevision !== (this.room(session)?.revision ?? "-"))
        ) {
            return current;
        }

        const watch = this.watches.get(session.key)!;

        if (watch.waiting.size >= 4 || this.pending >= 128) {
            throw new AuthFailure("AUTH_CAPACITY", 503);
        }

        await new Promise<void>((resolve) => {
            const finish = () => {
                clearTimeout(timer);
                signal.removeEventListener("abort", finish);
                watch.waiting.delete(finish);
                this.pending--;
                resolve();
            };
            const timer = setTimeout(
                finish,
                Math.min(15_000, Math.max(0, session.expiresAt - Date.now())),
            );

            this.pending++;
            watch.waiting.add(finish);
            signal.addEventListener("abort", finish, { once: true });
        });

        return watch.revision;
    }
}
