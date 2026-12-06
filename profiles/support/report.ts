import { createHash, randomUUID } from "node:crypto";
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { arch, availableParallelism, cpus, platform, release } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

export const root = fileURLToPath(new URL("../../", import.meta.url));
export const results = join(root, "profiles", "results");

export function setting(
    name: string,
    fallback: number,
    minimum: number,
    maximum: number,
) {
    const raw = process.env[name];
    const value =
        raw === undefined ? fallback : /^\d+$/.test(raw) ? Number(raw) : NaN;

    if (!Number.isSafeInteger(value) || value < minimum || value > maximum) {
        throw new Error(
            `${name} must be an integer in ${minimum}..${maximum}.`,
        );
    }

    return value;
}

/** Nearest-rank percentiles of raw observations; null is distinct from a zero sample. */
export function distribution(values: readonly number[]) {
    if (values.some((value) => !Number.isFinite(value) || value < 0)) {
        throw new Error("Invalid profile observation.");
    }

    const sorted = [...values].sort((a, b) => a - b);
    const rank = (fraction: number) =>
        sorted[Math.max(0, Math.ceil(sorted.length * fraction) - 1)] ?? null;

    return {
        count: sorted.length,
        minimum: sorted[0] ?? null,
        median: rank(0.5),
        p95: rank(0.95),
        maximum: sorted.at(-1) ?? null,
    };
}

export function counterDelta(before: number, after: number, elapsedMs: number) {
    if (
        ![before, after, elapsedMs].every(Number.isFinite) ||
        before < 0 ||
        after < before ||
        elapsedMs <= 0
    ) {
        throw new Error("Invalid profile counter window.");
    }

    const usedMs = after - before;

    return { usedMs, oneCorePercent: (usedMs / elapsedMs) * 100 };
}

export async function metadata() {
    const hash = createHash("sha256");
    const visit = async (relative: string): Promise<void> => {
        for (const entry of (
            await readdir(join(root, relative), { withFileTypes: true })
        ).sort((a, b) => a.name.localeCompare(b.name, "en"))) {
            if (entry.isSymbolicLink()) {
                throw new Error("Profile source must not contain symlinks.");
            }

            const next = `${relative}/${entry.name}`;

            if (next === "profiles/results") {
                continue;
            }

            if (entry.isDirectory()) {
                await visit(next);
            } else if (/\.(ts|tsx|css|ps1)$/.test(entry.name)) {
                hash.update(next).update(await readFile(join(root, next)));
            }
        }
    };

    for (const directory of ["src", "apps/web/src", "profiles"]) {
        await visit(directory);
    }

    for (const name of ["package-lock.json", "vitest.profile.config.ts"]) {
        hash.update(name).update(await readFile(join(root, name)));
    }

    return {
        capturedAt: new Date().toISOString(),
        sourceSha256: hash.digest("hex"),
        node: process.version,
        platform: platform(),
        osRelease: release(),
        arch: arch(),
        cpuModel: cpus()[0]?.model ?? "unknown",
        availableParallelism: availableParallelism(),
    };
}

export async function saveReport(kind: "audio" | "web", report: unknown) {
    await mkdir(results, { recursive: true });
    const filename = `${new Date().toISOString().replace(/[:.]/g, "-")}-${kind}-${randomUUID()}.json`;

    await writeFile(
        join(results, filename),
        `${JSON.stringify(report, null, 2)}\n`,
        { flag: "wx" },
    );
    console.log(`Profile saved: profiles/results/${filename}`);
}
