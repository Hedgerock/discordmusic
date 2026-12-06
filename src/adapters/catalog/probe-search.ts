import {
    assessRecording,
    normalizeRecordingText,
    recordingTitle,
} from "@discordmusic/core/model/recording-comparison.js";
import type {
    RecordingAssessment,
    RecordingMetadata,
} from "@discordmusic/core/model/recording-comparison.js";
import type { AudiusCandidate } from "@discordmusic/adapters/catalog/audius-candidates.js";

export interface AssessedAudiusCandidate extends AudiusCandidate {
    readonly assessment: RecordingAssessment;
}

export function probeSearchPlan(title: string, channel: string | null) {
    const topic = channel?.match(/^(.+?)\s+-\s+Topic\s*$/iu);
    const artistHint = topic?.[1]?.trim() || null;
    const cleanedTitle = recordingTitle(title, artistHint);
    const variants = artistHint
        ? [`${artistHint} ${cleanedTitle}`, cleanedTitle]
        : [cleanedTitle, title];
    const seen = new Set<string>();
    const queries: string[] = [];

    for (const variant of variants) {
        const query = variant.replace(/\s+/gu, " ").trim();
        const key = normalizeRecordingText(query) || query;

        if (key && !seen.has(key)) {
            seen.add(key);
            queries.push(query);
        }
    }

    return { artistHint, queries: queries.slice(0, 2) };
}

export function assessAndRankCandidates(
    expected: RecordingMetadata,
    candidates: readonly AudiusCandidate[],
): readonly AssessedAudiusCandidate[] {
    const statuses = {
        metadata_aligned: 0,
        needs_review: 1,
        metadata_mismatch: 2,
    };

    return candidates
        .map((candidate, index) => ({
            candidate: {
                ...candidate,
                assessment: assessRecording(expected, candidate),
            },
            index,
        }))
        .sort((left, right) => {
            const a = left.candidate.assessment;
            const b = right.candidate.assessment;

            return (
                statuses[a.status] - statuses[b.status] ||
                Number(right.candidate.apiStreamable) -
                    Number(left.candidate.apiStreamable) ||
                Number(b.titleMatches) - Number(a.titleMatches) ||
                Number(b.artistMatches === true) -
                    Number(a.artistMatches === true) ||
                (a.durationDifferenceSeconds ?? Infinity) -
                    (b.durationDifferenceSeconds ?? Infinity) ||
                left.index - right.index
            );
        })
        .map(({ candidate }) => candidate);
}
