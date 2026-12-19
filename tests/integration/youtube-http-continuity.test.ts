import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve, sep } from "node:path";
import type { Readable } from "node:stream";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";

import { beforeAll, describe, expect, it, onTestFinished, vi } from "vitest";

import { playbackFailureCode } from "@discordmusic/adapters/diagnostics/diagnostic-log.js";

import { YoutubeMusicSource } from "@discordmusic/adapters/youtube/music-source.js";
import {
    youtubeProbeArguments,
    youtubeProbeVersion,
} from "@discordmusic/adapters/youtube/probe-input.js";
import { captureYoutubeProbe } from "@discordmusic/adapters/youtube/probe-process.js";
import {
    YoutubeExtractor,
    youtubeTrack,
} from "@discordmusic/adapters/youtube/source-metadata.js";

const executable = fileURLToPath(
    new URL("../../tools/yt-dlp/yt-dlp.exe", import.meta.url),
);
const payload = Buffer.alloc(1536 * 1024);

for (let index = 0; index < payload.length; index++) {
    payload[index] = (index * 17 + (index >>> 8)) % 256;
}

const digest = (bytes: Buffer) =>
    createHash("sha256").update(bytes).digest("hex");
const card = youtubeTrack({
    videoId: "abcdefghijk",
    title: "Own signal",
    artist: "Test",
    durationSeconds: 2,
});

beforeAll(async () => {
    expect(digest(await readFile(executable))).toBe(
        "ac8abef21e2c2a6a341cff7969b05497aad40390b22beb5ab1bd1cdcf8792df5",
    );

    // Start the pinned binary once before timing any local HTTP transfer.
    const version = await captureYoutubeProbe(
        { executable },
        [...youtubeProbeArguments(process.execPath), "--version"],
        new AbortController().signal,
        { bytes: 256, timeoutMs: 45_000 },
    );

    expect(version.toString("utf8").trim()).toBe(youtubeProbeVersion);
}, 60_000);

async function fixture(
    behavior:
        | "cut_large"
        | "ignore"
        | "ignore_late"
        | "cut_small"
        | "cut_once"
        | "cut_twice"
        | "cut_paused"
        | "retry_ignore_short"
        | "retry_forbidden"
        | "forbidden"
        | "rate_limited",
) {
    const ranges: { start: number; end: number }[] = [];
    let firstRequestAt: number | undefined;
    let dropPaused: (() => void) | undefined;
    const server = createServer((request, response) => {
        firstRequestAt ??= performance.now();
        const match = /^bytes=(\d+)-(\d*)$/.exec(request.headers.range ?? "");
        const supports =
            match &&
            behavior !== "ignore" &&
            !(behavior === "ignore_late" && Number(match[1]) > 0) &&
            !(behavior === "retry_ignore_short" && ranges.length > 0);
        let start = supports ? Number(match[1]) : 0;
        const end =
            supports && match[2]
                ? Math.min(Number(match[2]), payload.length - 1)
                : payload.length - 1;

        if (match && request.method === "GET") {
            ranges.push({ start: Number(match[1]), end: Number(match[2]) });
        }

        if (
            match &&
            request.method === "GET" &&
            (behavior === "forbidden" ||
                behavior === "rate_limited" ||
                (behavior === "retry_forbidden" && ranges.length > 1))
        ) {
            response.writeHead(behavior === "rate_limited" ? 429 : 403).end();

            return;
        }

        if (start >= payload.length) {
            response
                .writeHead(416, {
                    "Content-Range": `bytes */${payload.length}`,
                })
                .end();

            return;
        }

        response.writeHead(supports ? 206 : 200, {
            "Content-Type": "audio/mpeg",
            "Content-Length": end - start + 1,
            ...(supports
                ? { "Content-Range": `bytes ${start}-${end}/${payload.length}` }
                : {}),
        });

        if (request.method === "HEAD") {
            response.end();

            return;
        }

        const transientCut =
            match &&
            request.method === "GET" &&
            (([
                "cut_once",
                "cut_paused",
                "retry_ignore_short",
                "retry_forbidden",
            ].includes(behavior) &&
                ranges.length === 1) ||
                (behavior === "cut_twice" && ranges.length <= 2));
        const cut =
            behavior === "retry_ignore_short" && transientCut
                ? start + 20 * 1024
                : behavior === "cut_small" || transientCut
                  ? start + 64 * 1024
                  : behavior === "cut_large" && end - start + 1 > 1024 * 1024
                    ? start + 1024 * 1024 - 1024
                    : Infinity;
        const write = () => {
            if (response.destroyed) {
                return;
            }

            if (start >= cut) {
                if (behavior === "cut_paused") {
                    dropPaused = () => response.destroy();

                    return;
                }

                response.destroy();

                return;
            }

            if (start > end) {
                response.end();

                return;
            }

            const next = Math.min(end + 1, start + 16 * 1024, cut);

            response.write(payload.subarray(start, next));
            start = next;
            setImmediate(write);
        };

        write();
    });

    await new Promise<void>((resolve) =>
        server.listen(0, "127.0.0.1", resolve),
    );
    onTestFinished(async () => {
        server.closeAllConnections();
        await new Promise<void>((resolve) => server.close(() => resolve()));
    });
    const directory = await mkdtemp(join(tmpdir(), "dm-youtube-http-"));

    onTestFinished(async () => {
        expect(
            resolve(directory).startsWith(
                resolve(tmpdir()) + sep + "dm-youtube-http-",
            ),
        ).toBe(true);
        await rm(directory, { recursive: true, force: true });
    });
    const script = join(directory, "bridge.mjs");
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/own.mp3`;

    await writeFile(
        script,
        `
        import {spawn} from "node:child_process";
        const args = process.argv.slice(2);
        if (args.includes("--skip-download")) {
            console.log(JSON.stringify({id:"abcdefghijk",title:"Own signal",uploader:"Test",duration:2,availability:"public"}));
        } else {
            args[args.indexOf("--format") + 1] = "bestaudio";
            args[args.length - 1] = ${JSON.stringify(url)};
            const child = spawn(${JSON.stringify(executable)}, args, {stdio:["ignore",1,2],shell:false,windowsHide:true});
            child.once("error", () => {process.exitCode = 1});
            child.once("exit", code => {process.exitCode = code ?? 1});
        }
    `,
    );
    const extractor = new YoutubeExtractor({
        executable: process.execPath,
        prefix: [script],
    });
    const source = new YoutubeMusicSource(extractor, card);

    onTestFinished(() => source.close(), 10000);
    const read = async (beforeDrain?: (stream: Readable) => Promise<void>) => {
        const startedAt = performance.now();
        const chunks: Buffer[] = [];
        let failure: unknown;

        try {
            const signal = new AbortController().signal;
            const stream = await source.open(
                await source.resolve("abcdefghijk", signal),
                signal,
            );

            await beforeDrain?.(stream);

            for await (const chunk of stream) {
                chunks.push(chunk as Buffer);
            }

            await source.finished();
        } catch (cause: unknown) {
            failure = cause;
        }

        await source.close();

        return {
            bytes: Buffer.concat(chunks),
            failure,
            firstRequestMs:
                firstRequestAt === undefined
                    ? null
                    : Math.round(firstRequestAt - startedAt),
        };
    };

    return {
        ranges,
        read,
        extractor,
        source,
        cutReady: () => dropPaused !== undefined,
        drop: () => dropPaused!(),
    };
}

async function until(check: () => boolean) {
    const deadline = performance.now() + 5000;

    while (!check()) {
        if (performance.now() > deadline) {
            throw new Error(
                "Local HTTP fixture did not reach the expected boundary.",
            );
        }

        await delay(10);
    }
}

describe("production source with pinned native HTTP downloader", () => {
    it.each(["cut_once", "cut_twice"] as const)(
        "should_resume_exact_prefix_after_transient_%s_without_restarting_source",
        async (behavior) => {
            //given
            const app = await fixture(behavior);

            //when
            const result = await app.read();

            //then
            expect(
                result.failure,
                `Local HTTP firstRequestMs=${result.firstRequestMs} rangeGETs=${app.ranges.length}`,
            ).toBeUndefined();
            expect(result.bytes.length).toBe(payload.length);
            expect(digest(result.bytes)).toBe(digest(payload));
            expect(app.ranges[1]!.start).toBe(64 * 1024);

            if (behavior === "cut_twice") {
                expect(app.ranges[2]!.start).toBe(128 * 1024);
            }
        },
        30000,
    );
    it("should_resume_full_stream_after_connection_is_closed_while_consumer_pauses_beyond_30_seconds", async () => {
        //given
        vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
        const app = await fixture("cut_paused");

        try {
            //when
            const result = await app.read(async (stream) => {
                stream.pause();
                await until(app.cutReady);
                app.drop();
                await until(() => app.ranges.length >= 2);
                await vi.advanceTimersByTimeAsync(35_001);

                //then
                expect(stream.destroyed).toBe(false);
                expect(stream.isPaused()).toBe(true);
            });

            expect(result.failure).toBeUndefined();
            expect(digest(result.bytes)).toBe(digest(payload));
            expect(app.ranges[1]!.start).toBe(64 * 1024);
        } finally {
            vi.useRealTimers();
            await app.source.close();
        }
    }, 30000);
    it("should_reject_fallback_after_short_prefix_before_replacement_audio_is_forwarded", async () => {
        //given
        const app = await fixture("retry_ignore_short");

        //when
        const result = await app.read();

        //then
        expect(result.failure).toMatchObject({
            phase: "track source continuity",
        });
        expect(app.ranges[1]!.start).toBe(16 * 1024);
        expect(result.bytes.length).toBeLessThanOrEqual(16 * 1024);
        expect(
            Buffer.compare(
                result.bytes,
                payload.subarray(0, result.bytes.length),
            ),
        ).toBe(0);
    }, 30000);
    it.each(["forbidden", "rate_limited"] as const)(
        "should_fail_without_retry_when_http_status_is_%s",
        async (behavior) => {
            //given
            const app = await fixture(behavior);

            //when
            const result = await app.read();

            //then
            expect(playbackFailureCode(result.failure)).toBe(
                behavior === "forbidden"
                    ? "YOUTUBE_HTTP_FORBIDDEN"
                    : "YOUTUBE_HTTP_RATE_LIMITED",
            );
            expect(app.ranges).toHaveLength(1);
            expect(result.bytes).toHaveLength(0);
        },
        30000,
    );
    it("should_stop_retry_when_resumed_request_is_forbidden", async () => {
        //given
        const app = await fixture("retry_forbidden");

        //when
        const result = await app.read();

        //then
        expect(playbackFailureCode(result.failure)).toBe(
            "YOUTUBE_HTTP_FORBIDDEN",
        );
        expect(app.ranges).toHaveLength(2);
        expect(app.ranges[1]!.start).toBe(64 * 1024);
        expect(
            Buffer.compare(
                result.bytes,
                payload.subarray(0, result.bytes.length),
            ),
        ).toBe(0);
    }, 30000);
    it("should_forward_all_bytes_once_when_256k_ranges_avoid_large_response_cutoff", async () => {
        //given
        const app = await fixture("cut_large");
        //when
        const result = await app.read();

        //then
        expect(result.failure).toBeUndefined();
        expect(result.bytes.length).toBe(payload.length);
        expect(digest(result.bytes)).toBe(digest(payload));
        expect(app.ranges.length).toBeGreaterThanOrEqual(6);
        app.ranges.forEach((range, index) => {
            expect(range.end - range.start + 1).toBeLessThanOrEqual(256 * 1024);
            expect(range.start).toBe(
                index ? app.ranges[index - 1]!.end + 1 : 0,
            );
        });
    }, 30000);
    it("should_forward_one_body_when_server_ignores_range_from_first_request", async () => {
        //given
        const app = await fixture("ignore");
        //when
        const result = await app.read();

        //then
        expect(result.failure).toBeUndefined();
        expect(digest(result.bytes)).toBe(digest(payload));
    }, 30000);
    it("should_reject_before_replayed_bytes_when_server_ignores_later_range", async () => {
        //given
        const app = await fixture("ignore_late");
        //when
        const result = await app.read();

        //then
        expect(result.failure).toMatchObject({
            phase: "track source continuity",
        });
        expect(result.bytes.length).toBeLessThanOrEqual(app.ranges[0]!.end + 1);
        expect(
            Buffer.compare(
                result.bytes,
                payload.subarray(0, result.bytes.length),
            ),
        ).toBe(0);
        const leases = Array.from({ length: 8 }, () => app.extractor.claim());

        expect(() => app.extractor.claim()).toThrow("SOURCE_BUSY");
        leases.forEach((release) => release());
    }, 30000);
    it("should_fail_without_replaying_prefix_when_even_small_response_is_cut", async () => {
        //given
        const app = await fixture("cut_small");
        //when
        const result = await app.read();

        //then
        expect(result.failure).toBeInstanceOf(Error);
        expect(playbackFailureCode(result.failure)).toBe(
            "YOUTUBE_DOWNLOAD_INCOMPLETE",
        );
        expect(result.bytes.length).toBeLessThan(payload.length);
        expect(app.ranges).toHaveLength(3);
        expect(
            Buffer.compare(
                result.bytes,
                payload.subarray(0, result.bytes.length),
            ),
        ).toBe(0);
    }, 30000);
});
