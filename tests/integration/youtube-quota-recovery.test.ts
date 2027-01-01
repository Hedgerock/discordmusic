import { randomUUID } from "node:crypto";

import { expect, it, onTestFinished, vi } from "vitest";

import { YoutubeDataUsage } from "@discordmusic/adapters/diagnostics/youtube-data-usage.js";
import { PlaylistImports } from "@discordmusic/adapters/session/playlist-imports.js";
import { YoutubeLibrary } from "@discordmusic/adapters/youtube/preview-library.js";
import { YoutubeExtractor } from "@discordmusic/adapters/youtube/source-metadata.js";
import { sessionRequest } from "../support/session-fixture.js";
import { createWebPlayback } from "../support/web-playback.js";

function provider() {
    let reject = false;
    const fetcher = vi.fn<typeof fetch>(async (url) => {
        const id = "abcdefghijk";

        if (new URL(String(url)).pathname.endsWith("/playlistItems")) {
            return Response.json({
                items: [
                    {
                        snippet: { position: 0, title: "Requested" },
                        contentDetails: { videoId: id },
                    },
                ],
            });
        }

        if (reject) {
            return Response.json(
                {
                    error: {
                        message: "private-provider-message",
                        errors: [{ reason: "quotaExceeded" }],
                    },
                },
                { status: 403 },
            );
        }

        return Response.json({
            items: [
                {
                    id,
                    snippet: { title: "Requested", channelTitle: "Sample" },
                    status: {
                        privacyStatus: "public",
                        uploadStatus: "processed",
                    },
                    contentDetails: { duration: "PT3M10S" },
                },
            ],
        });
    });

    vi.stubGlobal("fetch", fetcher);
    onTestFinished(() => {
        vi.unstubAllGlobals();
    });

    return {
        fetcher,
        deny(value: boolean) {
            reject = value;
        },
    };
}

function importFixture(usage: YoutubeDataUsage) {
    const app = createWebPlayback();
    const extractor = new YoutubeExtractor({ executable: "unused" });
    const library = new YoutubeLibrary((url, mode, signal, limit) =>
        extractor.preview(url, mode, signal, limit, "private-key", usage),
    );
    const jobs = new PlaylistImports({
        youtube: library,
        commands: app.options.commands,
        retainQueue: app.options.retainQueue!,
    });
    const sessionKey = "sample";
    const { actorId, guildId, voiceChannelId } = sessionRequest;
    const read = () => app.sessions.read(guildId)!;

    onTestFinished(async () => {
        await jobs.close();
        library.close();
        await app.sessions.close();
    });

    app.controls.autoPlaying = true;
    app.sessions.start(sessionRequest);

    return {
        read,
        controls: app.controls,
        report: () => jobs.read(sessionKey, guildId)!,
        prepareImport() {
            const origin = read();
            const input = {
                requestId: randomUUID(),
                sessionKey,
                actorId,
                guildId,
                voiceChannelId,
                mode: "playlist" as const,
                limit: 50,
                url: "https://www.youtube.com/playlist?list=PL1234567890",
                origin,
                expectedRuntimeId: origin.runtimeId,
                expectedSessionId: origin.sessionId,
                expectedRevision: origin.revision,
            };

            return () => jobs.start(input, () => {});
        },
    };
}

it("should_keep_playing_and_only_append_an_explicit_new_import_after_quota_reset", async () => {
    //given
    let now = Date.parse("2026-11-02T07:59:55Z");
    const usage = new YoutubeDataUsage(4, () => now);
    const source = provider();
    const test = importFixture(usage);

    await vi.waitFor(() => expect(test.read().state).toBe("playing"));
    const first = test.prepareImport();

    first();
    await vi.waitFor(() => expect(test.report().state).toBe("completed"));
    const before = test.read();

    expect(before.upcoming).toHaveLength(1);
    const retry = test.prepareImport();

    //when
    source.deny(true);
    retry();
    await vi.waitFor(() => expect(test.report().state).toBe("failed"));

    //then
    expect(test.report().errorCode).toBe("PLAYLIST_LIMIT_REACHED");
    expect(JSON.stringify(test.report())).not.toMatch(
        /private-|quotaExceeded|estimatedUnits|dailyLimit/i,
    );
    expect(test.read()).toBe(before);
    expect(usage.snapshot()).toMatchObject({
        estimatedUnits: 4,
        outcomes: { quotaExceeded: 1 },
    });

    //when
    now = Date.parse("2026-11-02T08:00:00Z");
    source.deny(false);

    //then
    expect(retry().state).toBe("failed");
    expect(usage.snapshot().estimatedUnits).toBe(0);
    expect(source.fetcher).toHaveBeenCalledTimes(4);

    //when
    const next = test.prepareImport();

    next();
    await vi.waitFor(() => expect(test.report().state).toBe("completed"));

    //then
    const after = test.read();

    expect(after.sessionId).toBe(before.sessionId);
    expect(after.state).toBe("playing");
    expect(after.track).toEqual(before.track);
    expect(after.upcoming).toHaveLength(2);
    expect(after.upcoming[0]).toEqual(before.upcoming[0]);
    expect(test.controls).toMatchObject({ starts: 1, stops: 0, pauses: 0 });
    expect(usage.snapshot()).toMatchObject({
        estimatedUnits: 2,
        outcomes: { quotaExceeded: 0 },
    });
});
