const systemNames = new Set(["systemroot", "windir"]);
const extractorNames = new Set([...systemNames, "temp", "tmp", "path", "os"]);

export function mediaProcessEnvironment(
    tool: "ffmpeg" | "yt-dlp" | "taskkill",
    source: NodeJS.ProcessEnv = process.env,
): NodeJS.ProcessEnv {
    const allowed = tool === "yt-dlp" ? extractorNames : systemNames;
    const environment: NodeJS.ProcessEnv = {};

    // Windows preserves the original spelling of case-insensitive names.
    for (const name of Object.keys(source)) {
        if (allowed.has(name.toLowerCase()) && source[name] !== undefined) {
            environment[name] = source[name];
        }
    }

    return environment;
}
