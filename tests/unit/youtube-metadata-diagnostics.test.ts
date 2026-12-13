import { describe, expect, it, onTestFinished, vi } from "vitest";

import { YoutubeMusicSource } from "@discordmusic/adapters/youtube/music-source.js";
import {
    YoutubeExtractor,
    youtubeTrack,
} from "@discordmusic/adapters/youtube/source-metadata.js";
import { YoutubeProbeFailure } from "@discordmusic/adapters/youtube/probe-input.js";
import {
    DiagnosticLog,
    playbackFailureCode,
} from "@discordmusic/adapters/diagnostics/diagnostic-log.js";
import type { DiagnosticFields } from "@discordmusic/adapters/diagnostics/diagnostic-log.js";
import { publicFailure } from "@discordmusic/adapters/discord/session-runner.js";
import {
    parsePlayback,
    playbackError,
} from "@discordmusic/web/lib/playback.js";
import { publicSnapshot } from "@discordmusic/adapters/http/playback-streams.js";
import { createWebPlayback } from "../support/web-playback.js";
import { deferred, sessionRequest } from "../support/session-fixture.js";

const videoId = "WcGJmev2718";
const card = youtubeTrack({ videoId, title: "Fixture", durationSeconds: 148 });
const raw = {
    id: videoId,
    duration: 148,
    availability: "public",
    is_live: false,
    url: "https://private.example/media?token=fixture-secret",
};

function fixture(value: unknown = raw) {
    const records: Record<string, unknown>[] = [];
    const extractor = new YoutubeExtractor({ executable: "never-spawned.exe" });
    const read = vi.spyOn(extractor, "metadata").mockResolvedValue(value);
    const source = new YoutubeMusicSource(
        extractor,
        card,
        new DiagnosticLog((line) => records.push(JSON.parse(line))).scope(),
    );

    onTestFinished(() => source.close());

    return { source, records, read };
}

describe("bounded YouTube metadata evidence", () => {
    it("should_expose_auth_requirement_without_media_details_when_extractor_returns_needs_auth_successfully", async () => {
        //given
        const app = fixture({ ...raw, availability: "needs_auth" });
        //when
        const error = await app.source
            .resolve(videoId, new AbortController().signal)
            .catch((cause: unknown) => cause);

        //then
        expect(playbackFailureCode(error)).toBe("YOUTUBE_AUTH_REQUIRED");
        expect(publicFailure(error).code).toBe("SOURCE_AUTH_REQUIRED");
        expect(app.records).toMatchObject([
            {
                event: "source.metadata",
                videoId,
                metadataAvailability: "needs_auth",
                metadataReason: "AUTH_REQUIRED",
                outcome: "failed",
                expectedDurationMs: 148000,
                actualDurationMs: 148000,
                metadataIdMatches: true,
            },
        ]);
        expect(JSON.stringify(app.records)).not.toContain("private");
        expect(JSON.stringify(app.records)).not.toContain("fixture-secret");
    });
    it.each([150, 151])(
        "should_preserve_duration_boundary_when_observed_seconds_are_%s",
        async (duration) => {
            //given
            const app = fixture({ ...raw, duration });
            //when
            const result = await app.source
                .resolve(videoId, new AbortController().signal)
                .then(
                    () => "accepted",
                    () => "rejected",
                );

            //then
            expect(result).toBe(duration === 150 ? "accepted" : "rejected");
            expect(app.records).toMatchObject([
                {
                    videoId,
                    actualDurationMs: duration * 1000,
                    expectedDurationMs: 148000,
                    metadataReason:
                        duration === 150 ? "VERIFIED" : "DURATION_MISMATCH",
                },
            ]);
        },
    );
    it("should_keep_identity_mismatch_separate_when_unrelated_metadata_reports_needs_auth", async () => {
        //given
        const app = fixture({
            ...raw,
            id: "lmnopqrstuv",
            availability: "needs_auth",
        });
        //when
        const error = await app.source
            .resolve(videoId, new AbortController().signal)
            .catch((cause: unknown) => cause);

        //then
        expect(playbackFailureCode(error)).toBe("YOUTUBE_METADATA_FAILURE");
        expect(app.records).toMatchObject([
            {
                videoId,
                metadataReason: "IDENTITY_MISMATCH",
                metadataIdMatches: false,
            },
        ]);
    });
    it("should_record_extractor_category_and_preserve_primary_abort_when_metadata_is_interrupted", async () => {
        //given
        const app = fixture();
        const gate = deferred<unknown>();

        app.read.mockReturnValue(gate.promise);
        const parent = new AbortController();
        const cancellation = new Error("private-abort-reason");
        //when
        const result = app.source.resolve(videoId, parent.signal);

        parent.abort(cancellation);
        gate.reject(new YoutubeProbeFailure("SOURCE_PROCESS_FAILED"));
        //then
        await expect(result).rejects.toBe(cancellation);
        expect(app.records).toMatchObject([
            {
                metadataReason: "EXTRACTOR_FAILURE",
                errorCode: "SOURCE_PROCESS_FAILED",
                outcome: "aborted",
                videoId,
            },
        ]);
        expect(JSON.stringify(app.records)).not.toContain(
            "private-abort-reason",
        );
    });
    it("should_drop_unrecognized_metadata_fields_when_untrusted_details_are_logged", () => {
        //given
        const records: Record<string, unknown>[] = [];
        const trace = new DiagnosticLog((line) =>
            records.push(JSON.parse(line)),
        ).scope();

        //when
        trace.emit("source.metadata", {
            videoId: "https://private.example",
            metadataAvailability: "private-secret",
            metadataReason: "private-secret",
            actualDurationMs: -1,
            expectedDurationMs: NaN,
            metadataIdMatches: false,
        } as unknown as DiagnosticFields);
        //then
        expect(records).toMatchObject([
            { event: "source.metadata", metadataIdMatches: false },
        ]);
        expect(records[0]).not.toHaveProperty("videoId");
        expect(records[0]).not.toHaveProperty("metadataReason");
        expect(records[0]).not.toHaveProperty("actualDurationMs");
        expect(JSON.stringify(records)).not.toContain("private");
    });
    it("should_keep_metadata_success_when_diagnostic_writer_throws", async () => {
        //given
        const extractor = new YoutubeExtractor({
            executable: "never-spawned.exe",
        });

        vi.spyOn(extractor, "metadata").mockResolvedValue(raw);
        const source = new YoutubeMusicSource(
            extractor,
            card,
            new DiagnosticLog(() => {
                throw new Error("observer failed");
            }).scope(),
        );

        onTestFinished(() => source.close());
        //when / then
        await expect(
            source.resolve(videoId, new AbortController().signal),
        ).resolves.toMatchObject({ id: videoId, duration: 148 });
    });
    it("should_accept_explicit_auth_error_and_show_actionable_text_when_public_snapshot_arrives", async () => {
        //given
        const app = createWebPlayback();

        try {
            app.sessions.start(sessionRequest);
            const snapshot = publicSnapshot(
                app.sessions.read(sessionRequest.guildId)!,
            );
            //when
            const parsed = parsePlayback({
                ...snapshot,
                state: "failed",
                cleanupComplete: true,
                error: {
                    code: "SOURCE_AUTH_REQUIRED",
                    message: "Source requires authentication.",
                },
            });

            //then
            expect(parsed.error?.code).toBe("SOURCE_AUTH_REQUIRED");
            expect(playbackError(parsed.error!.code)).toContain(
                "авторизации в YouTube",
            );
        } finally {
            await app.sessions.close();
        }
    });
});
