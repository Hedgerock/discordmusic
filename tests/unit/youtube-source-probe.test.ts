import { readFile } from "node:fs/promises";

import { describe, expect, it } from "vitest";

import { mediaProcessEnvironment } from "@discordmusic/adapters/music/process-environment.js";
import {
    normalizeYoutubeProbe,
    parseYoutubeProbeLink,
    youtubeProbeArguments,
    youtubeProbeSha256,
    youtubeProbeVersion,
} from "@discordmusic/adapters/youtube/probe-input.js";
import {
    runYoutubeSourceProbe,
    verifyYoutubeProbe,
} from "@discordmusic/app/run-youtube-source-probe.js";

const id = "lrSV2JAAOG8";
const video = `https://www.youtube.com/watch?v=${id}`;
const radio = `${video}&list=RD${id}&start_radio=1`;
const metadata = { id, title: "Track", duration: 190, availability: "public" };

describe("bounded YouTube source probe contract", () => {
    it("should_use_supported_switches_when_checked_against_pinned_vendor_contract", async () => {
        //given
        const contract = JSON.parse(
            await readFile(
                new URL(
                    "../../fixtures/tools/yt-dlp-2026.12.06-options.json",
                    import.meta.url,
                ),
                "utf8",
            ),
        ) as { version: string; sha256: string; options: string[] };
        const supported = new Set(contract.options);

        //when
        const unknown = youtubeProbeArguments(process.execPath).filter(
            (argument) => argument.startsWith("--") && !supported.has(argument),
        );

        //then
        expect(contract.version).toBe(youtubeProbeVersion);
        expect(contract.sha256).toBe(youtubeProbeSha256);
        expect(unknown).toEqual([]);
    });

    it.each([
        video,
        `https://youtu.be/${id}?si=share`,
        `https://music.youtube.com/watch?v=${id}`,
        `https://m.youtube.com/watch?v=${id}`,
    ])(
        "should_canonicalize_track_when_supported_public_link_is_given: %s",
        (url) => {
            //given & when
            const link = parseYoutubeProbeLink(url);

            //then
            expect(link).toEqual({ kind: "track", videoId: id, url: video });
        },
    );

    it("should_keep_radio_queue_when_mix_link_is_given", () => {
        //given & when
        const link = parseYoutubeProbeLink(radio);

        //then
        expect(link).toEqual({
            kind: "radio",
            videoId: id,
            url: `${video}&list=RD${id}`,
        });
        expect(parseYoutubeProbeLink(radio, "track").url).toBe(video);
    });

    it("should_open_the_original_radio_seed_when_the_link_points_to_a_later_video", () => {
        //given
        const laterId = "lmnopqrstuv";
        const laterVideo = `https://www.youtube.com/watch?v=${laterId}`;
        const url = `${laterVideo}&list=RD${id}&index=4&start_radio=1`;

        //then
        expect(parseYoutubeProbeLink(url, "radio")).toEqual({
            kind: "radio",
            videoId: id,
            url: `${video}&list=RD${id}`,
        });
        expect(parseYoutubeProbeLink(url, "track")).toEqual({
            kind: "track",
            videoId: laterId,
            url: laterVideo,
        });
    });

    it("should_open_a_shared_radio_playlist_without_a_watch_video", () => {
        //given
        const shared = `https://youtube.com/playlist?list=RD${id}&playnext=1&si=share`;

        //then
        expect(parseYoutubeProbeLink(shared)).toEqual(
            parseYoutubeProbeLink(radio),
        );
        expect(parseYoutubeProbeLink(shared, "radio")).toEqual(
            parseYoutubeProbeLink(radio),
        );
        expect(() => parseYoutubeProbeLink(shared, "track")).toThrow(
            "INVALID_YOUTUBE_URL",
        );
    });

    it.each([
        "",
        "http://youtube.com/watch?v=lrSV2JAAOG8",
        `https://youtube.com.evil.test/watch?v=${id}`,
        `https://user:secret@youtube.com/watch?v=${id}`,
        `https://youtube.com:444/watch?v=${id}`,
        `https://youtube.com/watch?v=${id}#hash`,
        `https://youtube.com/watch?v=${id}&v=${id}`,
        `https://youtube.com/watch?v=${id}&list=RD${id}&list=PLabc`,
        "https://youtube.com/playlist?list=PLabc",
        `https://evil.test/playlist?list=RD${id}`,
        `https://youtube.com/playlist?list=RD${id}&list=RD${id}`,
        `https://youtube.com/playlist?list=RD${id}&v=${id}`,
        `https://youtu.be/${id}/x`,
        "https://youtube.com/watch?v=--help",
        "file:///tmp/video",
        `${video}&list=RDdifferent`,
        `${video}&list=RDMM${id}`,
    ])("should_reject_link_when_untrusted_or_unsupported: %s", (url) => {
        //given & when & then
        expect(() => parseYoutubeProbeLink(url)).toThrow();
    });

    it("should_reject_radio_request_when_link_has_no_supported_mix", () => {
        //given & when & then
        expect(() => parseYoutubeProbeLink(video, "radio")).toThrow(
            "UNSUPPORTED_RADIO_URL",
        );
    });

    it("should_preserve_radio_occurrences_and_unavailable_positions_when_metadata_is_normalized", () => {
        //given
        const link = parseYoutubeProbeLink(radio);

        //when
        const items = normalizeYoutubeProbe(
            { entries: [metadata, null, metadata] },
            link,
        );

        //then
        expect(
            items.map((entry) => [
                entry.position,
                entry.videoId,
                entry.available,
            ]),
        ).toEqual([
            [0, id, true],
            [1, null, false],
            [2, id, true],
        ]);
    });

    it.each(
        [
            [],
            Array(26).fill(metadata),
            [{ ...metadata, id: "jE0zl_cQnQY" }],
        ].map((entries) => ({ entries })),
    )(
        "should_reject_radio_queue_when_empty_oversized_or_seed_mismatched: %j",
        ({ entries }) => {
            //given & when & then
            expect(() =>
                normalizeYoutubeProbe(
                    { entries },
                    parseYoutubeProbeLink(radio),
                ),
            ).toThrow();
        },
    );

    it.each([
        { duration: Infinity },
        { duration: 0 },
        { duration: 1801 },
        { is_live: true },
        { availability: "private" },
        { id: "jE0zl_cQnQY" },
    ])(
        "should_reject_seed_when_unavailable_live_or_outside_pilot_bounds: %j",
        (change) => {
            //given & when & then
            expect(() =>
                normalizeYoutubeProbe(
                    { ...metadata, ...change },
                    parseYoutubeProbeLink(video),
                ),
            ).toThrow("UNAVAILABLE_VIDEO");
        },
    );

    it("should_emit_only_public_metadata_when_extractor_contains_private_fields", () => {
        //given & when
        const result = normalizeYoutubeProbe(
            {
                ...metadata,
                title: "Track\nname",
                url: "https://media.invalid/?signature=secret",
                http_headers: { Cookie: "secret" },
                formats: [{ url: "secret" }],
            },
            parseYoutubeProbeLink(video),
        );

        //then
        expect(result).toEqual([
            {
                position: 0,
                videoId: id,
                title: "Track name",
                durationSeconds: 190,
                available: true,
            },
        ]);
        expect(JSON.stringify(result)).not.toContain("secret");
    });

    it("should_exclude_credentials_and_runtime_injection_when_child_environment_is_built", () => {
        //given & when
        const environment = mediaProcessEnvironment("yt-dlp", {
            PATH: "tool",
            SystemRoot: "windows",
            TEMP: "tmp",
            DISCORD_TOKEN: "secret",
            YOUTUBE_API_KEY: "secret",
            NODE_OPTIONS: "--require malicious",
            PYTHONPATH: "malicious",
            HTTP_PROXY: "secret",
        });

        //then
        expect(environment).toEqual({
            PATH: "tool",
            SystemRoot: "windows",
            TEMP: "tmp",
        });
        expect(youtubeProbeArguments("C:/node.exe")).toContain(
            "node:C:/node.exe",
        );
        expect(youtubeProbeArguments("C:/node.exe")).toContain(
            "--no-remote-components",
        );
        expect(youtubeProbeArguments("C:/node.exe")).not.toContain(
            "--cookies-from-browser",
        );
    });

    it.each(
        [
            ["--unknown"],
            ["--track", "--radio"],
            ["--track", "--track"],
            [video],
        ].map((args) => ({ args })),
    )(
        "should_reject_cli_flags_when_arguments_are_invalid: %j",
        async ({ args }) => {
            //given & when & then
            await expect(
                runYoutubeSourceProbe({}, args, new AbortController().signal),
            ).rejects.toThrow("INVALID_PROBE_ARGUMENTS");
        },
    );

    it("should_fail_before_execution_when_binary_is_missing", async () => {
        //given & when & then
        await expect(
            verifyYoutubeProbe("missing-source-probe.exe"),
        ).rejects.toThrow("SOURCE_BINARY_MISSING");
    });
});
