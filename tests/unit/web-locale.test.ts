import { describe, expect, it } from "vitest";

import { playlistMessages } from "@discordmusic/web/i18n/playlist-messages.js";
import { queueMessages } from "@discordmusic/web/i18n/queue-messages.js";
import { importMessages } from "@discordmusic/web/i18n/import-messages.js";
import {
    importExclusionReason,
    isUnavailableCode,
    playlistImportError,
    playlistPreviewError,
} from "@discordmusic/web/i18n/playlist-errors.js";
import { roomError } from "@discordmusic/web/i18n/room-messages.js";
import {
    playbackError,
    upcomingQueueLimit,
} from "@discordmusic/web/api/playback.js";
import { resolveLocale } from "@discordmusic/web/i18n/locale.js";

describe("browser locale", () => {
    it.each([
        ["ru", ["en-GB"], "ru"],
        ["en", ["ru-RU"], "en"],
        [null, ["uk-UA", "EN-us", "ru"], "en"],
        ["invalid", ["ru-KZ", "en-GB"], "ru"],
        ["en-US", ["ru"], "ru"],
        [null, ["en_invalid", "fr"], "ru"],
        [null, [], "ru"],
    ] as const)(
        "should_resolve_locale_with_preference_%s_and_languages_%j",
        (preference, languages, expected) => {
            //when
            const result = resolveLocale(preference, languages);

            //then
            expect(result).toBe(expected);
        },
    );
});

describe("localized room and playback feedback", () => {
    it.each([
        "PLAYLIST_LIMIT_REACHED",
        "PLAYLIST_RATE_LIMITED",
        "PLAYLIST_ACCESS_DENIED",
        "PLAYLIST_CONNECTION_FAILED",
    ])("should_show_consistent_public_feedback_for_%s", (code) => {
        //when
        const ru = playlistPreviewError(code, "ru");
        const en = playlistPreviewError(code, "en");

        //then
        expect(ru).not.toBe(en);
        expect(playlistImportError(code, "ru")).toBe(ru);
        expect(playlistImportError(code, "en")).toBe(en);
        expect(playbackError(code, "ru")).toBe(ru);
        expect(playbackError(code, "en")).toBe(en);
        expect(ru + en).not.toMatch(/\d|%|квот|quota|google cloud/i);
    });
    it.each(["PRIVATE_UNKNOWN", "constructor", "__proto__"])(
        "should_fall_back_to_safe_text_for_unknown_error_%s",
        (code) => {
            for (const locale of ["ru", "en"] as const) {
                expect(roomError(code, locale, true)).toBe(
                    roomError("REQUEST_FAILED", locale),
                );
                expect(playbackError(code, locale)).toBe(
                    playbackError("REQUEST_FAILED", locale),
                );
            }
        },
    );
    it("should_use_the_same_queue_limit_and_translate_errors_in_both_languages", () => {
        expect(playbackError("QUEUE_FULL", "ru")).toContain(
            String(upcomingQueueLimit),
        );
        expect(playbackError("QUEUE_FULL", "en")).toContain(
            String(upcomingQueueLimit),
        );
        expect(playbackError("SOURCE_UNAVAILABLE", "en")).toBe(
            "The track source is temporarily unavailable.",
        );
        expect(playbackError("SOURCE_UNAVAILABLE", "ru")).toBe(
            "Источник трека временно недоступен.",
        );
    });
});

describe("localized queue and import feedback", () => {
    it.each([
        [0, "Выбрано 0 треков", "0 tracks selected"],
        [1, "Выбран 1 трек", "1 track selected"],
        [2, "Выбрано 2 трека", "2 tracks selected"],
        [5, "Выбрано 5 треков", "5 tracks selected"],
        [11, "Выбрано 11 треков", "11 tracks selected"],
        [21, "Выбран 21 трек", "21 tracks selected"],
        [112, "Выбрано 112 треков", "112 tracks selected"],
    ] as const)(
        "should_format_the_selected_track_count_%i",
        (count, ru, en) => {
            //when & then
            expect(playlistMessages.ru.selected(count, 0)).toBe(
                `${ru}. Свободных мест: 0.`,
            );
            expect(playlistMessages.en.selected(count, 1)).toBe(
                `${en}. 1 slot left.`,
            );
        },
    );

    it.each(["UNKNOWN", "constructor", "__proto__", "toString"])(
        "should_hide_unrecognized_playlist_codes_%s",
        (code) => {
            //when & then
            expect(isUnavailableCode(code)).toBe(false);

            for (const locale of ["ru", "en"] as const) {
                for (const message of [
                    playlistImportError,
                    playlistPreviewError,
                    importExclusionReason,
                ]) {
                    expect(message(code, locale)).toBe(
                        message("FALLBACK", locale),
                    );
                    expect(message(code, locale)).not.toContain(code);
                    expect(message(code, "ru")).not.toBe(message(code, "en"));
                }
            }
        },
    );

    it("should_localize_queue_actions_and_preserve_track_titles", () => {
        //given
        const title = "Вечер / Evening";

        //when & then
        expect(queueMessages.en.move(3, title)).toBe(
            "Move track 3: Вечер / Evening",
        );
        expect(queueMessages.ru.replay(title)).toBe(
            "Сыграть снова: Вечер / Evening",
        );
        expect(queueMessages.en.position(1, 2)).toContain("1 of 2");
        expect(importMessages.ru.complete(0, 1)).toBe(
            "Добавлено: 0. Не добавлено: 1.",
        );
        expect(importMessages.en.progress(3, 10, 2)).toBe(
            "Checked: 3/10. Added: 2.",
        );
        expect(importExclusionReason("QUEUE_FULL", "en")).toContain(
            "queue is full",
        );
        expect(importExclusionReason("YOUTUBE_AUTH_REQUIRED", "ru")).toContain(
            "авторизации",
        );
        expect(playlistPreviewError("INVALID_RADIO_QUEUE", "en")).toContain(
            "YouTube Mix",
        );
        expect(playlistImportError("IMPORT_CANCELLED", "en")).toContain(
            "Import stopped",
        );
    });
});
