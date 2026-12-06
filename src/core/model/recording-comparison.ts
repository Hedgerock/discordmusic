export interface RecordingMetadata {
    readonly title: string;
    readonly artist: string | null;
    readonly durationSeconds: number | null;
}

export interface RecordingAssessment {
    readonly status: "metadata_aligned" | "needs_review" | "metadata_mismatch";
    readonly titleMatches: boolean;
    readonly artistMatches: boolean | null;
    readonly durationDifferenceSeconds: number | null;
    readonly reasons: readonly string[];
}

export const recordingDurationToleranceSeconds = 3;

export function normalizeRecordingText(value: string): string {
    return value
        .normalize("NFKC")
        .toLowerCase()
        .replace(/[^\p{L}\p{N}]+/gu, " ")
        .trim();
}

export function recordingTitle(value: string, artist: string | null): string {
    const presentation =
        "(?:official\\s+(?:music\\s+video|video|audio|lyric\\s+video)|music\\s+video|lyric\\s+video|lyrics?|audio|visuali[sz]er|hd|4k)";
    const brackets = new RegExp(
        `\\s*(?:\\(\\s*${presentation}\\s*\\)|\\[\\s*${presentation}\\s*\\])`,
        "giu",
    );
    const suffix = new RegExp(`\\s+[-–—]\\s+${presentation}\\s*$`, "iu");
    let title = value
        .replace(brackets, " ")
        .replace(suffix, "")
        .replace(/\s+/gu, " ")
        .trim();
    const parts = title.split(/\s+[-–—]\s+/u);

    if (
        artist &&
        parts.length > 1 &&
        normalizeRecordingText(parts[0]!) === normalizeRecordingText(artist)
    ) {
        title = parts.slice(1).join(" - ");
    }

    return title || value.trim();
}

export function assessRecording(
    expected: RecordingMetadata,
    candidate: RecordingMetadata,
): RecordingAssessment {
    const title = normalizeRecordingText(
        recordingTitle(expected.title, expected.artist),
    );
    const candidateTitle = normalizeRecordingText(
        recordingTitle(candidate.title, candidate.artist),
    );
    const titleMatches = Boolean(title) && title === candidateTitle;
    const expectedArtist = expected.artist
        ? normalizeRecordingText(expected.artist)
        : "";
    const candidateArtist = candidate.artist
        ? normalizeRecordingText(candidate.artist)
        : "";
    const artistMatches =
        expectedArtist && candidateArtist
            ? expectedArtist === candidateArtist
            : null;
    const validDuration = (duration: number | null): duration is number =>
        duration !== null && Number.isFinite(duration) && duration > 0;
    const difference =
        validDuration(expected.durationSeconds) &&
        validDuration(candidate.durationSeconds)
            ? Math.abs(expected.durationSeconds - candidate.durationSeconds)
            : null;
    const reasons: string[] = [];

    if (!titleMatches) {
        reasons.push("title_differs");
    }

    if (artistMatches === false) {
        reasons.push("artist_differs");
    } else if (artistMatches === null) {
        reasons.push("artist_unknown");
    }

    if (difference === null) {
        reasons.push("duration_unknown");
    } else if (difference > recordingDurationToleranceSeconds) {
        reasons.push("duration_differs");
    }

    const mismatch =
        !titleMatches ||
        artistMatches === false ||
        (difference !== null && difference > recordingDurationToleranceSeconds);

    return {
        status: mismatch
            ? "metadata_mismatch"
            : reasons.length
              ? "needs_review"
              : "metadata_aligned",
        titleMatches,
        artistMatches,
        durationDifferenceSeconds: difference,
        reasons,
    };
}
