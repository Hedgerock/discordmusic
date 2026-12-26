import {
    appendFile,
    lstat,
    mkdir,
    opendir,
    rename,
    unlink,
} from "node:fs/promises";
import { join } from "node:path";

import type { LogStorage } from "@discordmusic/adapters/diagnostics/backend-log.js";

const fileLimit = 1024 * 1024;
const dayMs = 86_400_000;
const retainedDays = 7;
const dailyFile = /^(\d{4}-\d{2}-\d{2})(?:\.previous)?\.jsonl$/;

export class BackendLogFiles implements LogStorage {
    constructor(private readonly directory: string) {}

    private async prepare() {
        await mkdir(this.directory, { recursive: true, mode: 0o700 });

        if (!(await lstat(this.directory)).isDirectory()) {
            throw new Error("Expected a local log directory.");
        }
    }

    async prune(timestamp: string) {
        await this.prepare();
        const earliest = new Date(
            Date.parse(timestamp) - (retainedDays - 1) * dayMs,
        )
            .toISOString()
            .slice(0, 10);

        for await (const entry of await opendir(this.directory)) {
            const date = dailyFile.exec(entry.name)?.[1];

            if (entry.isFile() && date && date < earliest) {
                await unlink(join(this.directory, entry.name));
            }
        }
    }

    async append(timestamp: string, line: string) {
        const day = timestamp.slice(0, 10);

        await this.prepare();

        const file = join(this.directory, day + ".jsonl");
        const current = await lstat(file).catch(
            (cause: NodeJS.ErrnoException) => {
                if (cause.code === "ENOENT") {
                    return undefined;
                }

                throw cause;
            },
        );

        if (current && !current.isFile()) {
            throw new Error("Expected a local log file.");
        }

        if (current && current.size + Buffer.byteLength(line) > fileLimit) {
            await rename(file, join(this.directory, day + ".previous.jsonl"));
        }

        await appendFile(file, line, { mode: 0o600 });
    }
}
