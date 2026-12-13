/** Only complete, bounded terminal errors for the requested video allow skipping. */
export function youtubeMetadataUnavailable(
    stderr: string,
    videoId: string,
): boolean {
    if (!/^[\w-]{11}$/.test(videoId)) {
        return false;
    }

    const errors = stderr
        .split(/\r?\n/)
        .filter((line) => line.startsWith("ERROR:"));
    const prefix = `ERROR: [youtube] ${videoId}: `;

    return (
        errors.length > 0 &&
        errors.every((line) => {
            if (!line.startsWith(prefix)) {
                return false;
            }

            return /^(?:Video unavailable(?:\. This video is not available)?|This video is unavailable|This video is private|This video has been removed(?: by the uploader)?)\.?$/.test(
                line.slice(prefix.length).trim(),
            );
        })
    );
}
