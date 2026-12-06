import { EventEmitter } from "node:events";

import { Events } from "discord.js";
import type { Client } from "discord.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { PlaybackQueue } from "@discordmusic/core/model/playback-queue.js";
import type { QueueSnapshot } from "@discordmusic/core/model/playback-queue.js";
import type { QueuePlaybackRequest } from "@discordmusic/core/port/queue-playback-port.js";
import { sessionTrack } from "@discordmusic/adapters/discord/session-runner.js";
import { runPlaylistSmoke } from "@discordmusic/app/run-playlist-smoke.js";
import { sessionRequest as request } from "../support/session-fixture.js";

const controlled = vi.hoisted(() => ({
    check: vi.fn(),
    run: vi.fn<
        (
            request: QueuePlaybackRequest,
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
            requestQueue: (request: QueuePlaybackRequest) =>
                controlled.run(request, options.signal, options.onSnapshot),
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
    YOUTUBE_API_KEY: "private-youtube-key",
    PLAYLIST_PROBE_URL: "https://www.youtube.com/playlist?list=PLKoUDBO0HxQM",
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

    return { client, createClient: vi.fn(() => client as unknown as Client) };
}

function queueFor(input: QueuePlaybackRequest) {
    const queue = new PlaybackQueue({
        runtimeId: "runtime",
        guildId: input.guildId,
        sessionId: "playlist",
        voiceChannelId: input.voiceChannelId,
        first: { itemId: "item0", trackReference: input.trackReferences[0]! },
        tracks: [sessionTrack],
    });

    for (let index = 1; index < input.trackReferences.length; index++) {
        queue.add(
            input.trackReferences[index]!,
            `item${index}`,
            queue.snapshot().queueVersion,
        );
    }

    return queue;
}

function fetcherFor(
    ids: string[] = ["jE0zl_cQnQY"],
    options: { more?: boolean; title?: string; duration?: string } = {},
) {
    return vi.fn<typeof fetch>().mockImplementation(async (input) => {
        const url = new URL(String(input));

        expect(url.hostname).toBe("www.googleapis.com");

        if (url.pathname.endsWith("/playlistItems")) {
            return Response.json({
                ...(options.more ? { nextPageToken: "tail" } : {}),
                items: ids.map((videoId, position) => ({
                    snippet: { position, title: "Secret of the Forest" },
                    contentDetails: { videoId },
                })),
            });
        }

        expect(url.pathname).toBe("/youtube/v3/videos");

        return Response.json({
            items: [...new Set(ids)].map((id) => ({
                id,
                snippet: {
                    title: options.title ?? "Secret of the Forest",
                    channelTitle: "Purrple Cat - Topic",
                },
                contentDetails: { duration: options.duration ?? "PT3M11S" },
                status: { privacyStatus: "public", uploadStatus: "processed" },
            })),
        });
    });
}

describe("playlist metadata to approved Discord queue", () => {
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
        controlled.run.mockImplementation(async (input, _signal, observe) => {
            const queue = queueFor(input);

            for (let index = 0; index < input.trackReferences.length; index++) {
                observe(queue.snapshot());
                queue.playing(`item${index}`);
                observe(queue.snapshot());
                queue.complete(`item${index}`);
                observe(queue.snapshot());
            }

            queue.finish("completed", true);
            observe(queue.snapshot());

            return queue.snapshot();
        });
    });

    afterEach(() => {
        vi.restoreAllMocks();
        vi.useRealTimers();
    });

    it("should_complete_one_real_occurrence_when_control_list_contains_one_admitted_video", async () => {
        //given
        const app = setup();
        const fetcher = fetcherFor();

        //when
        await runPlaylistSmoke(
            environment,
            [],
            new AbortController().signal,
            app.createClient,
            fetcher,
        );

        //then
        expect(controlled.run.mock.calls[0]?.[0].trackReferences).toEqual([
            "audius:B0aN9",
        ]);
        expect(fetcher).toHaveBeenCalledTimes(2);
        expect(app.client.login).toHaveBeenCalledOnce();
        expect(app.client.destroy).toHaveBeenCalledOnce();
        expect(app.client.eventNames()).toEqual([]);
        expect(console.info).toHaveBeenCalledWith(
            "Playlist item 1/1: completed.",
        );
        expect(vi.mocked(console.info).mock.calls.flat().join(" ")).not.toMatch(
            /private-token|private-youtube-key/,
        );
    });

    it("should_preserve_repeated_playlist_occurrences_when_two_mapped_entries_are_returned", async () => {
        //given
        const app = setup();

        //when
        await runPlaylistSmoke(
            environment,
            [],
            new AbortController().signal,
            app.createClient,
            fetcherFor(["jE0zl_cQnQY", "jE0zl_cQnQY"]),
        );

        //then
        expect(controlled.run.mock.calls[0]?.[0].trackReferences).toEqual([
            "audius:B0aN9",
            "audius:B0aN9",
        ]);
        expect(app.client.login).toHaveBeenCalledOnce();
        expect(console.info).toHaveBeenCalledWith(
            "Playlist item 2/2: completed.",
        );
    });

    it("should_show_unmapped_item_and_play_only_admitted_occurrences_when_list_is_mixed", async () => {
        //given
        const app = setup();

        //when
        await runPlaylistSmoke(
            environment,
            [],
            new AbortController().signal,
            app.createClient,
            fetcherFor(["abcdefghijk", "jE0zl_cQnQY"]),
        );

        //then
        expect(controlled.run.mock.calls[0]?.[0].trackReferences).toHaveLength(
            1,
        );
        expect(vi.mocked(console.info).mock.calls.flat().join(" ")).toContain(
            "UNMAPPED_VIDEO",
        );
    });

    it.each([
        {
            ids: ["abcdefghijk"],
            options: {},
            code: "NO_APPROVED_PLAYLIST_ITEMS",
        },
        {
            ids: ["jE0zl_cQnQY"],
            options: { more: true },
            code: "REQUIRES_COMPLETE_LIST",
        },
        {
            ids: ["jE0zl_cQnQY", "jE0zl_cQnQY", "jE0zl_cQnQY"],
            options: {},
            code: "LIMIT_2_ADMITTED_ITEMS",
        },
        {
            ids: ["jE0zl_cQnQY"],
            options: { title: "Changed track" },
            code: "NO_APPROVED_PLAYLIST_ITEMS",
        },
        {
            ids: ["jE0zl_cQnQY"],
            options: { duration: "PT4M" },
            code: "NO_APPROVED_PLAYLIST_ITEMS",
        },
    ])(
        "should_avoid_discord_when_source_plan_is_rejected_with_$code",
        async ({ ids, options, code }) => {
            //given
            const app = setup();

            //when
            const result = runPlaylistSmoke(
                environment,
                [],
                new AbortController().signal,
                app.createClient,
                fetcherFor(ids, options),
            );

            //then
            await expect(result).rejects.toThrow(code);
            expect(app.createClient).not.toHaveBeenCalled();
            expect(controlled.run).not.toHaveBeenCalled();
        },
    );

    it("should_finish_naturally_without_second_item_timer_when_audio_remains_active_past_three_seconds", async () => {
        //given
        vi.useFakeTimers();
        const app = setup();
        let finish = () => {};
        let activeSignal: AbortSignal | undefined;

        controlled.run.mockImplementationOnce(
            async (input, signal, observe) => {
                const queue = queueFor(input);

                activeSignal = signal;
                queue.playing("item0");
                observe(queue.snapshot());
                queue.complete("item0");
                observe(queue.snapshot());
                queue.playing("item1");
                observe(queue.snapshot());
                await new Promise<void>((done) => {
                    finish = done;
                });
                queue.complete("item1");
                queue.finish("completed", true);
                observe(queue.snapshot());

                return queue.snapshot();
            },
        );
        const result = runPlaylistSmoke(
            environment,
            [],
            new AbortController().signal,
            app.createClient,
            fetcherFor(["jE0zl_cQnQY", "jE0zl_cQnQY"]),
        );

        //when
        await vi.advanceTimersByTimeAsync(3_000);

        //then
        expect(activeSignal?.aborted).toBe(false);
        finish();
        await result;
        expect(vi.getTimerCount()).toBe(0);
    });

    it("should_release_client_when_fresh_discord_access_is_denied", async () => {
        //given
        const app = setup();

        controlled.check.mockResolvedValueOnce({
            status: "rejected",
            code: "BOT_PERMISSIONS",
        });

        //when
        const result = runPlaylistSmoke(
            environment,
            [],
            new AbortController().signal,
            app.createClient,
            fetcherFor(),
        );

        //then
        await expect(result).rejects.toThrow("BOT_PERMISSIONS");
        expect(controlled.run).not.toHaveBeenCalled();
        expect(app.client.destroy).toHaveBeenCalledOnce();
        expect(app.client.eventNames()).toEqual([]);
    });

    it("should_reject_reconnection_when_queue_diagnostics_report_multiple_connections", async () => {
        //given
        const app = setup();

        controlled.counts.connections = 2;

        //when
        const result = runPlaylistSmoke(
            environment,
            [],
            new AbortController().signal,
            app.createClient,
            fetcherFor(),
        );

        //then
        await expect(result).rejects.toThrow("connection ownership");
        expect(app.client.destroy).toHaveBeenCalledOnce();
    });

    it("should_reject_incomplete_completion_when_runtime_reports_completed_without_full_position", async () => {
        //given
        const app = setup();

        controlled.run.mockImplementationOnce(
            async (input, _signal, observe) => {
                const queue = queueFor(input);

                queue.playing("item0");
                observe(queue.snapshot());
                queue.finish("completed", true);

                return queue.snapshot();
            },
        );

        //when
        const result = runPlaylistSmoke(
            environment,
            [],
            new AbortController().signal,
            app.createClient,
            fetcherFor(),
        );

        //then
        await expect(result).rejects.toThrow("full playlist result");
        expect(app.client.destroy).toHaveBeenCalledOnce();
    });

    it("should_avoid_network_and_client_when_cancelled_before_start", async () => {
        //given
        const app = setup();
        const controller = new AbortController();
        const fetcher = fetcherFor();

        controller.abort(new Error("operator stop"));

        //when
        const result = runPlaylistSmoke(
            environment,
            [],
            controller.signal,
            app.createClient,
            fetcher,
        );

        //then
        await expect(result).rejects.toThrow("operator stop");
        expect(fetcher).not.toHaveBeenCalled();
        expect(app.createClient).not.toHaveBeenCalled();
    });

    it("should_clean_up_without_success_when_cancelled_during_playback", async () => {
        //given
        const app = setup();
        const controller = new AbortController();
        let started = () => {};
        const playing = new Promise<void>((done) => {
            started = done;
        });

        controlled.run.mockImplementationOnce(
            async (input, signal, observe) => {
                const queue = queueFor(input);

                queue.playing("item0");
                observe(queue.snapshot());
                started();
                await new Promise<void>((done) =>
                    signal.addEventListener("abort", () => done(), {
                        once: true,
                    }),
                );
                queue.stopping(true);
                queue.finish("stopped", true);

                return queue.snapshot();
            },
        );
        const result = runPlaylistSmoke(
            environment,
            [],
            controller.signal,
            app.createClient,
            fetcherFor(),
        );
        const rejected = expect(result).rejects.toThrow();

        await playing;

        //when
        controller.abort();

        //then
        await rejected;
        expect(app.client.destroy).toHaveBeenCalledOnce();
        expect(app.client.eventNames()).toEqual([]);
    });
});
