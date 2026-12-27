import { describe, expect, it } from "vitest";

import {
    musicLinkCaption,
    readMusicLink,
} from "@discordmusic/web/features/playlist/music-link.js";
import type { BrowserPlaylistPreview } from "@discordmusic/web/api/playlist-preview.js";

const video = "lrSV2JAAOG8";
const watch = `https://www.youtube.com/watch?v=${video}`;
const shared = `https://youtube.com/playlist?list=RD${video}&playnext=1&si=share`;

describe("compact music links", () => {
    it.each([
        [watch, "track", "Трек"],
        [`https://youtu.be/${video}?si=share`, "track", "Трек"],
        [watch + "&list=PL1234567890", "track", "Трек"],
        [watch + "&list=PL1234567890", "playlist", "Плейлист"],
        [
            "https://m.youtube.com/playlist?list=PL1234567890",
            "playlist",
            "Плейлист",
        ],
        [watch + "&list=RDabcdefghijk&index=7", "track", "Трек"],
        [watch + "&list=RDabcdefghijk&index=7", "radio", "Радио"],
        [shared, "playlist", "Радио"],
        [shared, "radio", "Радио"],
    ] as const)(
        "should_describe_%s_in_%s_mode_without_a_request",
        (url, mode, expected) => {
            expect(musicLinkCaption(readMusicLink(url, mode), null)).toBe(
                `YouTube · ${expected}`,
            );
        },
    );

    it.each([
        "",
        "invalid",
        shared,
        "https://youtu.be/short",
        watch + "&v=abcdefghijk",
        watch + "#hash",
        watch.replace("https:", "http:"),
        watch.replace("youtube.com", "youtube.com.example"),
        watch.replace("www.", "user@www."),
        watch.replace(".com/", ".com:9000/"),
        (watch + "&si=").padEnd(2049, "x"),
    ])("should_leave_invalid_or_ambiguous_track_address_visible_%#", (url) => {
        expect(musicLinkCaption(readMusicLink(url, "track"), null)).toBeNull();
    });

    it("should_keep_the_radio_seed_separate_from_the_selected_video", () => {
        //given
        const address = watch + "&list=RDabcdefghijk&index=7";

        //when
        const radio = readMusicLink(address, "playlist");
        const track = readMusicLink(address, "track");

        //then
        expect(radio).toEqual({ mode: "radio", id: "RDabcdefghijk" });
        expect(track).toEqual({ mode: "track", id: video });
        expect(readMusicLink(watch, "playlist").id).toBeNull();
        expect(readMusicLink(watch, "radio").id).toBeNull();
        expect(
            readMusicLink(shared + "&list=RDabcdefghijk", "playlist").id,
        ).toBeNull();
        expect(
            readMusicLink(
                "https://youtube.com/playlist?list=RDinvalid",
                "radio",
            ).id,
        ).toBeNull();
    });

    it("should_use_only_an_admitted_title_for_the_matching_track", () => {
        //given
        const link = readMusicLink(watch, "track");
        const item = {
            position: 0,
            videoId: video,
            title: "Forest",
            status: "admitted",
            trackReference: "youtube:track",
        } as const;
        const preview: BrowserPlaylistPreview = {
            schema: 2,
            provider: "youtube",
            kind: "track",
            playlistId: video,
            limit: 1,
            hasMore: false,
            items: [item],
        };

        //when
        const caption = musicLinkCaption(link, preview);

        //then
        expect(caption).toBe("YouTube · Трек · Forest");
        expect(
            musicLinkCaption(link, {
                ...preview,
                items: [{ ...item, status: "pending" }],
            }),
        ).toBe("YouTube · Трек");
        expect(
            musicLinkCaption(link, {
                ...preview,
                items: [{ ...item, videoId: "abcdefghijk" }],
            }),
        ).toBe("YouTube · Трек");
        expect(musicLinkCaption(readMusicLink(shared, "radio"), preview)).toBe(
            "YouTube · Радио",
        );
    });
});
