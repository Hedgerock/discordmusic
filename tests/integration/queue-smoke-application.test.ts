import { EventEmitter } from "node:events";

import { Events } from "discord.js";
import type { Client } from "discord.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
    readQueueSmokeConfig,
    runQueueSmoke,
} from "@discordmusic/app/run-queue-smoke.js";
import { PlaybackQueue } from "@discordmusic/core/model/playback-queue.js";
import type { QueueSnapshot } from "@discordmusic/core/model/playback-queue.js";
import { sessionTrack } from "@discordmusic/adapters/discord/session-runner.js";
import { sessionRequest as request } from "../support/session-fixture.js";

const controlled = vi.hoisted(() => ({
    check: vi.fn(),
    run: vi.fn<
        (
            signal: AbortSignal,
            observe: (value: QueueSnapshot) => void,
        ) => Promise<QueueSnapshot>
    >(),
    counts: { connections: 1, players: 1, subscriptions: 1 },
}));

vi.mock("../../src/adapters/discord/playback-access.js", () => ({
    DiscordPlaybackAccess: vi.fn(function () {
        return { check: controlled.check };
    }),
}));
vi.mock("../../src/adapters/discord/queue-playback.js", () => ({
    DiscordQueuePlayback: vi.fn(function (
        _client: Client,
        options: {
            signal: AbortSignal;
            onSnapshot: (value: QueueSnapshot) => void;
        },
    ) {
        return {
            requestQueue: () =>
                controlled.run(options.signal, options.onSnapshot),
            diagnostics: () => controlled.counts,
        };
    }),
}));
const environment = {
    DISCORD_TOKEN: "private-token",
    DISCORD_GUILD_ID: request.guildId,
    DISCORD_TEXT_CHANNEL_ID: "345678901234567890",
    DISCORD_VOICE_CHANNEL_ID: request.voiceChannelId,
    DISCORD_TEST_USER_ID: request.actorId,
};

function setup() {
    const client = Object.assign(new EventEmitter(), {
        login: vi.fn(async () => {
            client.emit(Events.ClientReady, client);

            return environment.DISCORD_TOKEN;
        }),
        destroy: vi.fn(async () => {}),
        isReady: () => true,
    });
    const createClient = vi.fn(() => client as unknown as Client);

    return { client, createClient };
}
describe("queue smoke application orchestration", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        vi.spyOn(console, "info").mockImplementation(() => {});
        controlled.counts = { connections: 1, players: 1, subscriptions: 1 };
        controlled.check.mockResolvedValue({
            status: "available",
            canView: true,
            canConnect: true,
            botCanPlay: true,
            actorVoiceChannelId: request.voiceChannelId,
        });
        controlled.run.mockImplementation(async (signal, observe) => {
            const queue = new PlaybackQueue({
                runtimeId: "runtime",
                guildId: request.guildId,
                sessionId: "queue",
                voiceChannelId: request.voiceChannelId,
                first: {
                    itemId: "first",
                    trackReference: sessionTrack.trackReference,
                },
                tracks: [sessionTrack],
            });

            queue.add(sessionTrack.trackReference, "second", 1);
            observe(queue.snapshot());
            queue.playing("first");
            observe(queue.snapshot());
            queue.complete("first");
            observe(queue.snapshot());
            queue.playing("second");
            observe(queue.snapshot());
            await new Promise<void>((resolve) => {
                if (signal.aborted) {
                    resolve();
                } else {
                    signal.addEventListener("abort", () => resolve(), {
                        once: true,
                    });
                }
            });
            queue.stopping(true);
            queue.finish("stopped", true);

            return queue.snapshot();
        });
    });
    afterEach(() => {
        vi.restoreAllMocks();
        vi.useRealTimers();
    });
    it("should_stop_second_item_in_same_queue_when_three_seconds_pass", async () => {
        //given
        vi.useFakeTimers();
        const app = setup();
        const result = runQueueSmoke(environment, undefined, app.createClient);

        //when
        await vi.advanceTimersByTimeAsync(3_000);
        await result;
        //then
        expect(controlled.run).toHaveBeenCalledOnce();
        expect(app.client.login).toHaveBeenCalledOnce();
        expect(app.client.destroy).toHaveBeenCalledOnce();
        expect(app.client.eventNames()).toEqual([]);
        expect(vi.getTimerCount()).toBe(0);
        expect(console.info).toHaveBeenCalledWith("Queue item 2/2: playing.");
    });
    it("should_reject_early_stop_when_second_item_did_not_reach_diagnostic_timer", async () => {
        //given
        const app = setup();

        controlled.run.mockImplementationOnce(async (_signal, observe) => {
            const queue = new PlaybackQueue({
                runtimeId: "runtime",
                guildId: request.guildId,
                sessionId: "queue",
                voiceChannelId: request.voiceChannelId,
                first: {
                    itemId: "first",
                    trackReference: sessionTrack.trackReference,
                },
                tracks: [sessionTrack],
            });

            queue.add(sessionTrack.trackReference, "second", 1);
            observe(queue.snapshot());
            queue.playing("first");
            queue.complete("first");
            observe(queue.snapshot());
            queue.stopping(true);
            queue.finish("stopped", true);

            return queue.snapshot();
        });
        //when & then
        await expect(
            runQueueSmoke(environment, undefined, app.createClient),
        ).rejects.toThrow("queue result: stopped");
        expect(app.client.destroy).toHaveBeenCalledOnce();
    });
    it("should_reject_unexpected_reconnect_when_diagnostics_report_two_connections", async () => {
        //given
        vi.useFakeTimers();
        const app = setup();

        controlled.counts.connections = 2;
        const result = runQueueSmoke(environment, undefined, app.createClient);
        const rejected = expect(result).rejects.toThrow("connection ownership");

        //when
        await vi.advanceTimersByTimeAsync(3_000);
        //then
        await rejected;
        expect(app.client.destroy).toHaveBeenCalledOnce();
        expect(vi.getTimerCount()).toBe(0);
    });
    it("should_avoid_queue_and_close_client_when_listener_access_is_denied", async () => {
        //given
        const app = setup();

        controlled.check.mockResolvedValueOnce({
            status: "rejected",
            code: "FORBIDDEN",
        });
        //when & then
        await expect(
            runQueueSmoke(environment, undefined, app.createClient),
        ).rejects.toThrow("FORBIDDEN");
        expect(controlled.run).not.toHaveBeenCalled();
        expect(app.client.destroy).toHaveBeenCalledOnce();
        expect(app.client.eventNames()).toEqual([]);
    });
    it("should_close_client_and_ready_timer_when_gateway_ready_never_arrives", async () => {
        //given
        vi.useFakeTimers();
        const app = setup();

        app.client.login.mockResolvedValueOnce(environment.DISCORD_TOKEN);
        const result = runQueueSmoke(environment, undefined, app.createClient);
        const rejected = expect(result).rejects.toThrow("timeout");

        //when
        await vi.advanceTimersByTimeAsync(20_000);
        //then
        await rejected;
        expect(app.client.destroy).toHaveBeenCalledOnce();
        expect(app.client.eventNames()).toEqual([]);
        expect(vi.getTimerCount()).toBe(0);
    });
    it("should_fail_configuration_before_creating_client_when_test_user_is_missing", async () => {
        //given
        const app = setup();
        const invalid = { ...environment, DISCORD_TEST_USER_ID: undefined };

        //when & then
        expect(() => readQueueSmokeConfig(invalid)).toThrow(
            "DISCORD_TEST_USER_ID",
        );
        await expect(
            runQueueSmoke(invalid, undefined, app.createClient),
        ).rejects.toThrow("DISCORD_TEST_USER_ID");
        expect(app.createClient).not.toHaveBeenCalled();
    });
});
