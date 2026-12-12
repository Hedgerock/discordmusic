const phases = [
    [
        "track YouTube HTTP forbidden",
        /HTTP\s+(?:Error\s*:?\s*|status(?:\s+code)?\s*:?\s*)403\b/i,
    ],
    [
        "track YouTube HTTP rate limited",
        /HTTP\s+(?:Error\s*:?\s*|status(?:\s+code)?\s*:?\s*)429\b/i,
    ],
    [
        "track YouTube HTTP server failure",
        /HTTP\s+(?:Error\s*:?\s*|status(?:\s+code)?\s*:?\s*)5\d{2}\b/i,
    ],
    [
        "track YouTube HTTP rejected",
        /HTTP\s+(?:Error\s*:?\s*|status(?:\s+code)?\s*:?\s*)[45]\d{2}\b/i,
    ],
    ["track YouTube network timeout", /timed?\s*out|timeout(?:error)?/i],
    [
        "track YouTube connection closed",
        /connection (?:reset|aborted)|remote (?:end|host).*closed|incompleteread|connectionreseterror/i,
    ],
    [
        "track YouTube download incomplete",
        /content too short|bytes read.*(?:expected|more expected)|downloaded.*bytes.*expected/i,
    ],
    ["track YouTube output closed", /broken pipe|epipe|errno 32/i],
    [
        "track YouTube access confirmation",
        /sign.?in|confirm.*bot|bot.*confirm|authentication required|login required/i,
    ],
    [
        "track YouTube format unavailable",
        /requested format.*not available|no video formats/i,
    ],
] as const;

export type YoutubeDownloadFailurePhase = (typeof phases)[number][0];

/** Only a static category survives inspection of an already bounded stderr line. */
export function youtubeDownloadFailurePhase(
    line: string,
    previous?: YoutubeDownloadFailurePhase,
): YoutubeDownloadFailurePhase | undefined {
    const previousIndex = phases.findIndex(([phase]) => phase === previous);
    const nextIndex = phases.findIndex(([, pattern]) => pattern.test(line));

    if (nextIndex < 0 || (previousIndex >= 0 && previousIndex <= nextIndex)) {
        return previous;
    }

    return phases[nextIndex]![0];
}
