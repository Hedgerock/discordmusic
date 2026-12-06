import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";

export interface ProcessSample {
    kind: "sample";
    ended: boolean;
    cpuMs: number;
    workingSetBytes: number | null;
    privateBytes: number | null;
}

export function processSample(value: unknown): ProcessSample {
    if (!value || typeof value !== "object") {
        throw new Error("Invalid process sample.");
    }

    const sample = value as Record<string, unknown>;
    const bytes = (value: unknown) =>
        value === null ||
        (typeof value === "number" &&
            Number.isSafeInteger(value) &&
            value >= 0);

    if (
        sample.kind !== "sample" ||
        typeof sample.ended !== "boolean" ||
        typeof sample.cpuMs !== "number" ||
        !Number.isFinite(sample.cpuMs) ||
        sample.cpuMs < 0 ||
        !bytes(sample.workingSetBytes) ||
        !bytes(sample.privateBytes)
    ) {
        throw new Error("Invalid process sample.");
    }

    return {
        kind: "sample",
        ended: sample.ended,
        cpuMs: sample.cpuMs,
        workingSetBytes: sample.workingSetBytes as number | null,
        privateBytes: sample.privateBytes as number | null,
    };
}

/** Observe only the explicit child PID; no command lines or other processes are enumerated. */
export function sampleProcess(pid: number) {
    if (
        process.platform !== "win32" ||
        !Number.isSafeInteger(pid) ||
        pid <= 0
    ) {
        throw new Error(
            "Audio profiling requires Windows and a live child PID.",
        );
    }

    const child = spawn(
        "powershell.exe",
        [
            "-NoProfile",
            "-NonInteractive",
            "-ExecutionPolicy",
            "Bypass",
            "-File",
            fileURLToPath(new URL("./process-sampler.ps1", import.meta.url)),
            "-TargetProcessId",
            String(pid),
        ],
        { windowsHide: true, shell: false, stdio: ["ignore", "pipe", "pipe"] },
    );

    child.stderr.resume();
    const lines = createInterface({ input: child.stdout });
    const samples: ProcessSample[] = [];
    let announce!: () => void;
    let rejectReady!: (error: Error) => void;
    let failure: Error | undefined;
    const ready = new Promise<void>((resolve, reject) => {
        announce = resolve;
        rejectReady = reject;
    });

    void ready.catch(() => {});
    const fail = () => {
        failure ??= new Error("Process profiling unavailable.");
        rejectReady(failure);
        child.kill();
    };

    lines.on("line", (line) => {
        try {
            if (line.length > 1024 || samples.length >= 2000) {
                throw new Error();
            }

            const value: unknown = JSON.parse(line);

            if ((value as { kind?: unknown })?.kind === "ready") {
                announce();
            } else {
                samples.push(processSample(value));
            }
        } catch {
            fail();
        }
    });
    child.on("error", fail);
    const completed = new Promise<void>((resolve, reject) => {
        child.once("close", (code) => {
            lines.close();

            if (code !== 0 || failure || !samples.at(-1)?.ended) {
                failure ??= new Error(
                    "Process profiling did not capture final CPU counters.",
                );
                rejectReady(failure);
                reject(failure);
            } else {
                resolve();
            }
        });
    });

    void completed.catch(() => {});

    return {
        ready,
        completed,
        samples,
        async close() {
            if (child.exitCode === null && child.signalCode === null) {
                child.kill();
            }

            await completed.catch(() => {});
        },
    };
}
