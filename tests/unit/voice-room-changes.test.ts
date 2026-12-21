import { afterEach, describe, expect, it, vi } from "vitest";

import { VoiceRoomChanges } from "@discordmusic/adapters/http/voice-room-changes.js";
import type { WebSession } from "@discordmusic/adapters/auth/web-sessions.js";

const session = (key: string): WebSession => ({
    key,
    user: { id: "123456789012345678", displayName: "Test listener" },
    accessToken: "test-access",
    csrfToken: "test-csrf",
    expiresAt: Date.now() + 60_000,
});

describe("voice room changes", () => {
    afterEach(() => {
        vi.useRealTimers();
    });

    it("should_wake_all_tabs_and_sessions_of_the_same_account_and_retain_the_latest_change", async () => {
        //given
        vi.useFakeTimers();
        const changes = new VoiceRoomChanges();
        const first = session("first");
        const second = session("second");
        const { signal } = new AbortController();
        const before = changes.revision(first);
        const other = changes.revision(second);
        const tabs = [
            changes.wait(first, before, signal),
            changes.wait(first, before, signal),
            changes.wait(second, other, signal),
        ];

        //when
        changes.changed(first.user.id);

        //then
        const current = changes.revision(first);

        expect(current).not.toBe(before);
        expect(changes.revision(second)).not.toBe(other);
        expect(await Promise.all(tabs)).toEqual([
            current,
            current,
            changes.revision(second),
        ]);
        changes.changed(first.user.id);
        changes.changed(first.user.id);
        expect(await changes.wait(first, current, signal)).toBe(
            changes.revision(first),
        );
        expect(vi.getTimerCount()).toBe(0);
    });

    it("should_bound_waiters_and_release_aborted_and_idle_requests", async () => {
        //given
        vi.useFakeTimers();
        const changes = new VoiceRoomChanges();
        const actor = session("session");
        const abort = new AbortController();
        const revision = changes.revision(actor);
        const wait = () => changes.wait(actor, revision, abort.signal);
        const pending = [wait(), wait(), wait(), wait()];

        //when
        await expect(wait()).rejects.toMatchObject({ code: "AUTH_CAPACITY" });
        abort.abort();
        await Promise.all(pending);

        //then
        expect(vi.getTimerCount()).toBe(0);
        const next = changes.wait(
            actor,
            revision,
            new AbortController().signal,
        );

        await vi.advanceTimersByTimeAsync(15_000);
        expect(await next).toBe(revision);
        expect(vi.getTimerCount()).toBe(0);
    });
});
