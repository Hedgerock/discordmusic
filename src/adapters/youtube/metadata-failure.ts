/** Only complete, bounded terminal errors for the requested video allow skipping. */
export function youtubeMetadataFailure(
    stderr: string,
    videoId: string,
):
    | "YOUTUBE_AGE_RESTRICTED"
    | "SOURCE_VIDEO_UNAVAILABLE"
    | "SOURCE_PROCESS_FAILED" {
    if (!/^[\w-]{11}$/.test(videoId)) {
        return "SOURCE_PROCESS_FAILED";
    }

    const errors = stderr
        .split(/\r?\n/)
        .filter((line) => line.startsWith("ERROR:"));
    const prefix = `ERROR: [youtube] ${videoId}: `;

    if (!errors.length || !errors.every((line) => line.startsWith(prefix))) {
        return "SOURCE_PROCESS_FAILED";
    }

    const messages = errors.map((line) => line.slice(prefix.length).trim());

    if (
        messages.every((message) =>
            /^Sign in to confirm your age\. This video may be inappropriate for some users\.(?: Use --cookies-from-browser or --cookies for the authentication\.(?: See .+)?)?$/.test(
                message,
            ),
        )
    ) {
        return "YOUTUBE_AGE_RESTRICTED";
    }

    return messages.every((message) =>
        /^(?:Video unavailable(?:\. This video is not available)?|This video is unavailable|This video is private|This video has been removed(?: by the uploader)?)\.?$/.test(
            message,
        ),
    )
        ? "SOURCE_VIDEO_UNAVAILABLE"
        : "SOURCE_PROCESS_FAILED";
}
