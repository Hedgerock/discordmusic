import { execFile } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import type { Server } from "node:http";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";

import { afterEach, describe, expect, it, vi } from "vitest";

import { runPlaylistProbe } from "@discordmusic/app/run-playlist-probe.js";
import { probeJson } from "@discordmusic/adapters/catalog/probe-http.js";

const list = "PL0123456789abcdef";
const link = `https://www.youtube.com/playlist?list=${list}`;
const signal = () => new AbortController().signal;
const entry = (position: number, videoId: string) => ({
    snippet: { position, title: "Playlist title" },
    contentDetails: { videoId },
});
const video = (id: string, title = "A song") => ({
    id,
    snippet: { title, channelTitle: "A channel, not necessarily the artist" },
    status: { privacyStatus: "public", uploadStatus: "processed" },
});
const servers: Server[] = [];

afterEach(async () => {
    for (const server of servers.splice(0)) {
        server.closeAllConnections();
        await new Promise<void>((done) => server.close(() => done()));
    }
});

async function localFetcher(
    route: (url: URL) => unknown,
): Promise<typeof fetch> {
    const server = createServer((request, response) => {
        const url = new URL(request.url!, "http://127.0.0.1");

        response.setHeader("content-type", "application/json");
        response.end(JSON.stringify(route(url)));
    });

    servers.push(server);
    await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
    const address = server.address();

    if (!address || typeof address === "string") {
        throw new Error("Local HTTP fixture unavailable");
    }

    return (input, init) => {
        const upstream = new URL(String(input));

        expect(["www.googleapis.com", "api.audius.co"]).toContain(
            upstream.hostname,
        );

        return fetch(
            `http://127.0.0.1:${address.port}${upstream.pathname}${upstream.search}`,
            init,
        );
    };
}

describe("read-only playlist source probe", () => {
    it.each([
        {
            arguments_: [],
            environment: { PLAYLIST_PROBE_URL: `${link}&index=1&si=sample` },
            code: "YOUTUBE_API_KEY_REQUIRED",
        },
        {
            arguments_: [link],
            environment: { PLAYLIST_PROBE_URL: "invalid stale value" },
            code: "YOUTUBE_API_KEY_REQUIRED",
        },
        {
            arguments_: [link, link],
            environment: { PLAYLIST_PROBE_URL: link },
            code: "ONE_YOUTUBE_PLAYLIST_URL_REQUIRED",
        },
        {
            arguments_: [],
            environment: { PLAYLIST_PROBE_URL: " " },
            code: "ONE_YOUTUBE_PLAYLIST_URL_REQUIRED",
        },
    ])(
        "should_validate_input_before_network_when_arguments_are_$arguments_",
        async ({ arguments_, environment, code }) => {
            //given
            const fetcher = vi.fn<typeof fetch>();

            //when
            const result = runPlaylistProbe(
                environment,
                arguments_,
                signal(),
                fetcher,
            );

            //then
            await expect(result).rejects.toThrow(code);
            expect(fetcher).not.toHaveBeenCalled();
        },
    );

    it("should_preserve_ampersands_when_npm_shell_receives_url_through_environment", async () => {
        //given
        const npmCli = process.env.npm_execpath;
        const url = `${link}&index=2&si=sample`;

        if (!npmCli) {
            throw new Error(
                "npm executable is required for the npm shell integration test",
            );
        }

        const temporaryRoot = resolve(tmpdir());
        const directory = await mkdtemp(
            join(temporaryRoot, "playlist npm probe "),
        );
        const target = resolve(directory);

        if (
            dirname(target) !== temporaryRoot ||
            !basename(target).startsWith("playlist npm probe ")
        ) {
            throw new Error("Unexpected temporary fixture path");
        }

        try {
            await writeFile(
                join(directory, "package.json"),
                JSON.stringify({
                    private: true,
                    scripts: { probe: "node probe-entry.mjs" },
                }),
            );
            await writeFile(
                join(directory, "probe-entry.mjs"),
                `import ${JSON.stringify(pathToFileURL(resolve("dist/playlist-probe.js")).href)};\n`,
            );

            //when
            const result = await promisify(execFile)(
                process.execPath,
                [npmCli, "run", "probe"],
                {
                    cwd: directory,
                    env: {
                        ...process.env,
                        PLAYLIST_PROBE_URL: url,
                        YOUTUBE_API_KEY: "",
                    },
                },
            ).catch((error: unknown) => error);

            //then
            expect(result).toMatchObject({
                code: 1,
                stderr: expect.stringContaining(
                    "Playlist probe failed: YOUTUBE_API_KEY_REQUIRED.",
                ),
            });
        } finally {
            await rm(target, { recursive: true, force: true });
        }
    });

    it("should_cancel_pending_body_and_close_http_request_when_probe_is_aborted", async () => {
        //given
        const controller = new AbortController();
        let notifyStarted = () => {};
        let notifyClosed = () => {};
        const started = new Promise<void>((done) => {
            notifyStarted = done;
        });
        const closed = new Promise<void>((done) => {
            notifyClosed = done;
        });
        const server = createServer((_request, response) => {
            response.setHeader("content-type", "application/json");
            response.write('{"items":[');
            response.on("close", notifyClosed);
            notifyStarted();
        });

        servers.push(server);
        await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
        const address = server.address();

        if (!address || typeof address === "string") {
            throw new Error("Local fixture unavailable");
        }

        const result = probeJson(
            new URL(`http://127.0.0.1:${address.port}`),
            "YOUTUBE",
            controller.signal,
            fetch,
        );
        const rejected = expect(result).rejects.toThrow("CANCELLED");

        await started;

        //when
        controller.abort(new Error("private reason"));

        //then
        await rejected;
        await closed;
    });

    it("should_preserve_occurrences_and_mark_missing_video_when_real_http_adapters_are_used", async () => {
        //given
        const requested: string[] = [];
        const fetcher = await localFetcher((url) => {
            requested.push(url.pathname);

            if (url.pathname.endsWith("/playlistItems")) {
                return {
                    nextPageToken: "another-page",
                    items: [
                        entry(0, "abcdefghijk"),
                        entry(1, "abcdefghijk"),
                        entry(2, "missing1234"),
                    ],
                };
            }

            if (url.pathname.endsWith("/videos")) {
                return { items: [video("abcdefghijk")] };
            }

            return { data: [] };
        });

        //when
        const result = await runPlaylistProbe(
            { YOUTUBE_API_KEY: "test-key" },
            [link],
            signal(),
            fetcher,
        );

        //then
        expect(result).toMatchObject({
            audioVerified: false,
            limit: 5,
            hasMore: true,
        });
        expect(
            result.items.map((item) => [
                item.position,
                item.videoId,
                item.status,
            ]),
        ).toEqual([
            [0, "abcdefghijk", "no_candidates"],
            [1, "abcdefghijk", "no_candidates"],
            [2, "missing1234", "unavailable_video"],
        ]);
        expect(requested).toHaveLength(4);
        expect(requested.every((path) => !path.includes("stream"))).toBe(true);
    });

    it("should_bound_concurrency_and_preserve_order_when_searches_finish_out_of_order", async () => {
        //given
        let active = 0;
        let maximum = 0;
        let releaseFirst = () => {};
        const first = new Promise<void>((done) => {
            releaseFirst = done;
        });
        const fetcher = vi
            .fn<typeof fetch>()
            .mockImplementation(async (input) => {
                const url = new URL(String(input));

                if (url.pathname.endsWith("/playlistItems")) {
                    return Response.json({
                        items: [
                            entry(0, "abcdefghijk"),
                            entry(1, "12345678901"),
                            entry(2, "12345678902"),
                        ],
                    });
                }

                if (url.pathname.endsWith("/videos")) {
                    return Response.json({
                        items: [
                            video("abcdefghijk", "first"),
                            video("12345678901", "second"),
                            video("12345678902", "third"),
                        ],
                    });
                }

                active++;
                maximum = Math.max(maximum, active);

                if (url.searchParams.get("query") === "first") {
                    await first;
                } else {
                    releaseFirst();
                }

                active--;

                return Response.json({ data: [] });
            });

        //when
        const result = await runPlaylistProbe(
            { YOUTUBE_API_KEY: "test-key" },
            [link],
            signal(),
            fetcher,
        );

        //then
        expect(maximum).toBe(2);
        expect(result.items.map((item) => item.title)).toEqual([
            "first",
            "second",
            "third",
        ]);
    });

    it("should_distinguish_provider_failure_from_no_match_when_one_search_fails", async () => {
        //given
        const fetcher = vi
            .fn<typeof fetch>()
            .mockImplementation(async (input) => {
                const url = new URL(String(input));

                if (url.pathname.endsWith("/playlistItems")) {
                    return Response.json({
                        items: [
                            entry(0, "abcdefghijk"),
                            entry(1, "12345678901"),
                        ],
                    });
                }

                if (url.pathname.endsWith("/videos")) {
                    return Response.json({
                        items: [
                            video("abcdefghijk", "first"),
                            video("12345678901", "second"),
                        ],
                    });
                }

                return url.searchParams.get("query") === "first"
                    ? new Response("private provider details", { status: 429 })
                    : Response.json({ data: [] });
            });

        //when
        const result = await runPlaylistProbe(
            { YOUTUBE_API_KEY: "secret-key" },
            [link],
            signal(),
            fetcher,
        );

        //then
        expect(result.items.map((item) => [item.status, item.reason])).toEqual([
            ["source_error", "AUDIUS_HTTP_429"],
            ["no_candidates", undefined],
        ]);
        expect(JSON.stringify(result)).not.toMatch(
            /secret-key|private provider details/,
        );
    });

    it("should_avoid_network_when_key_is_missing", async () => {
        //given
        const fetcher = vi.fn<typeof fetch>();

        //when
        const result = runPlaylistProbe({}, [link], signal(), fetcher);

        //then
        await expect(result).rejects.toThrow("YOUTUBE_API_KEY_REQUIRED");
        expect(fetcher).not.toHaveBeenCalled();
    });

    it("should_reject_unbounded_page_when_upstream_ignores_the_requested_limit", async () => {
        //given
        const fetcher = vi.fn<typeof fetch>().mockResolvedValue(
            Response.json({
                items: Array.from({ length: 6 }, (_, index) =>
                    entry(index, "abcdefghijk"),
                ),
            }),
        );

        //when
        const result = runPlaylistProbe(
            { YOUTUBE_API_KEY: "test-key" },
            [link],
            signal(),
            fetcher,
        );

        //then
        await expect(result).rejects.toThrow("INVALID_RESPONSE");
        expect(fetcher).toHaveBeenCalledOnce();
    });

    it("should_fail_without_disclosing_input_when_compiled_cli_receives_an_invalid_link", async () => {
        //given
        const execute = promisify(execFile);
        const input =
            "https://name:private-value@youtube.com/playlist?list=PL0123456789abcdef";

        //when
        const result = await execute(process.execPath, [
            resolve("dist/playlist-probe.js"),
            input,
        ]).catch((error: unknown) => error);

        //then
        expect(result).toMatchObject({
            code: 1,
            stdout: "",
            stderr: "Playlist probe failed: INVALID_PLAYLIST_URL.\n",
        });
    });
});
