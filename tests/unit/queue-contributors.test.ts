import { describe, expect, it } from "vitest";

import { PlaybackQueue } from "@discordmusic/core/model/playback-queue.js";
import { queueContributor } from "@discordmusic/core/model/queue-contributor.js";
import { StartPlayback } from "@discordmusic/core/use-case/control-playback.js";
import { ChangeQueue } from "@discordmusic/core/use-case/change-queue.js";
import { publicSnapshot } from "@discordmusic/adapters/http/playback-streams.js";
import { parsePlayback } from "@discordmusic/web/lib/playback.js";
import { createWebPlayback } from "../support/web-playback.js";
import {
    sessionRequest as request,
    sessionTrack,
} from "../support/session-fixture.js";

const first = { userId: request.actorId, displayName: "First listener" };
const second = { userId: "456789012345678902", displayName: "Second listener" };
const transition = (queue: PlaybackQueue) => ({
    currentItemId: queue.snapshot().currentItemId,
    expectedQueueVersion: queue.snapshot().queueVersion,
    expectedControlVersion: queue.snapshot().controlVersion,
});

describe("queue contributor identity", () => {
    it("should_keep_original_contributor_through_next_previous_and_history_when_same_recording_is_added_twice", () => {
        //given
        const queue = new PlaybackQueue({
            runtimeId: "runtime",
            guildId: "guild",
            sessionId: "session",
            voiceChannelId: "voice",
            first: {
                itemId: "one",
                trackReference: sessionTrack.trackReference,
                addedBy: first,
            },
            tracks: [sessionTrack],
        });

        queue.add(
            sessionTrack.trackReference,
            "two",
            queue.snapshot().queueVersion,
            second,
        );
        queue.playing("one");
        //when
        queue.next(transition(queue));
        //then
        expect(queue.snapshot().currentAddedBy).toEqual(second);
        expect(queue.snapshot().history[0]!.addedBy).toEqual(first);
        //when
        queue.playing("two");
        queue.previous(transition(queue), "returned-first", "returned-second");
        //then
        expect(queue.snapshot().currentAddedBy).toEqual(first);
        expect(queue.snapshot().upcoming[0]!.addedBy).toEqual(second);
        expect(Object.isFrozen(queue.snapshot().upcoming[0]!.addedBy)).toBe(
            true,
        );
    });
    it("should_use_fresh_discord_identity_and_ignore_supplied_contributor_when_start_and_add_are_authorized", async () => {
        //given
        const app = createWebPlayback();
        const avatarUrl = `https://cdn.discordapp.com/avatars/${request.actorId}/${"a".repeat(32)}.png?size=64`;
        const access = {
            check: async () => ({
                status: "available" as const,
                actorVoiceChannelId: request.voiceChannelId,
                canView: true,
                canConnect: true,
                botCanPlay: true,
                actorDisplayName: "Verified nickname",
                actorAvatarUrl: avatarUrl,
            }),
        };

        try {
            //when
            await new StartPlayback(access, app.sessions).execute({
                ...request,
                addedBy: second,
            });
            const current = app.sessions.read(request.guildId)!;

            await new ChangeQueue(access, app.sessions).execute({
                ...request,
                sessionId: current.sessionId!,
                action: "add",
                expectedQueueVersion: current.queueVersion,
                requestId: "add",
                addedBy: second,
            });
            //then
            const snapshot = parsePlayback(
                publicSnapshot(app.sessions.read(request.guildId)!),
            );

            expect(snapshot.currentAddedBy).toEqual({
                userId: request.actorId,
                displayName: "Verified nickname",
                avatarUrl,
            });
            expect(snapshot.upcoming[0]!.addedBy).toEqual(
                snapshot.currentAddedBy,
            );
        } finally {
            await app.sessions.close();
        }
    });
    it("should_copy_name_at_addition_and_keep_first_receipt_when_request_is_replayed_after_rename", async () => {
        //given
        const app = createWebPlayback();

        try {
            app.sessions.start(request);
            const current = app.sessions.read(request.guildId)!;
            const input = {
                ...request,
                actorId: second.userId,
                addedBy: second,
                sessionId: current.sessionId!,
                action: "add" as const,
                expectedQueueVersion: current.queueVersion,
                requestId: "second-add",
            };
            //when
            const receipt = app.sessions.mutateQueue(input);
            const repeated = app.sessions.mutateQueue({
                ...input,
                addedBy: { ...second, displayName: "New nickname" },
            });

            //then
            expect(repeated).toBe(receipt);
            expect(
                app.sessions.read(request.guildId)!.upcoming[0]!.addedBy,
            ).toEqual(second);
        } finally {
            await app.sessions.close();
        }
    });
    it("should_bound_display_name_and_reject_invalid_public_identity_when_metadata_is_malformed", async () => {
        //given
        const app = createWebPlayback();

        try {
            app.sessions.start(request);
            const snapshot = publicSnapshot(
                app.sessions.read(request.guildId)!,
            );

            //when / then
            expect(
                queueContributor(first.userId, " x\n" + "a".repeat(300))
                    .displayName,
            ).toHaveLength(128);
            expect(() =>
                parsePlayback({
                    ...snapshot,
                    currentAddedBy: { userId: "invalid", displayName: "Name" },
                }),
            ).toThrow();
            expect(() =>
                parsePlayback({
                    ...snapshot,
                    currentAddedBy: { userId: first.userId, displayName: " " },
                }),
            ).toThrow();
        } finally {
            await app.sessions.close();
        }
    });
});

describe("bounded contributor avatar", () => {
    it("should_accept_only_the_same_account_public_discord_avatar_and_keep_it_in_queue_copies", () => {
        //given
        const avatarUrl = `https://cdn.discordapp.com/avatars/${request.actorId}/${"a".repeat(32)}.png?size=64`;
        const contributor = queueContributor(
            request.actorId,
            "Listener",
            avatarUrl,
        );
        const queue = new PlaybackQueue({
            runtimeId: "runtime",
            sessionId: "session",
            guildId: "guild",
            voiceChannelId: "voice",
            first: {
                itemId: "one",
                trackReference: sessionTrack.trackReference,
                addedBy: contributor,
            },
            tracks: [sessionTrack],
        });

        //when
        const copied = queue.snapshot().currentAddedBy;

        //then
        expect(copied?.avatarUrl).toBe(avatarUrl);
        expect(
            queueContributor(
                request.actorId,
                "Listener",
                "https://attacker.invalid/avatar.png",
            ).avatarUrl,
        ).toBeUndefined();
        expect(
            queueContributor(second.userId, "Listener", avatarUrl).avatarUrl,
        ).toBeUndefined();
    });
});
