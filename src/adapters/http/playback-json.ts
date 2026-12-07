import type { IncomingMessage } from "node:http";

import { AuthFailure } from "@discordmusic/adapters/auth/auth-types.js";

export function playbackBody(
    request: IncomingMessage,
    signal: AbortSignal,
    allowEmpty = false,
    maximumBytes = 4096,
): Promise<Record<string, unknown>> {
    return new Promise((resolve, reject) => {
        const chunks: Buffer[] = [];
        let size = 0;
        const clean = () => {
            request.off("data", data);
            request.off("end", end);
            request.off("error", failed);
            request.off("aborted", failed);
            signal.removeEventListener("abort", aborted);
        };
        const stop = (failure: AuthFailure) => {
            clean();
            request.resume();
            reject(failure);
        };
        const failed = () => stop(new AuthFailure("INVALID_REQUEST", 400));
        const aborted = () => stop(new AuthFailure("AUTH_UNAVAILABLE", 503));
        const data = (chunk: Buffer) => {
            size += chunk.length;

            if (size > maximumBytes) {
                stop(new AuthFailure("PAYLOAD_TOO_LARGE", 413));
            } else {
                chunks.push(chunk);
            }
        };
        const end = () => {
            clean();

            if (!size && allowEmpty) {
                resolve({});

                return;
            }

            try {
                if (
                    !/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(
                        request.headers["content-type"] ?? "",
                    )
                ) {
                    throw new Error();
                }

                const value: unknown = JSON.parse(
                    Buffer.concat(chunks).toString("utf8"),
                );

                if (
                    value === null ||
                    typeof value !== "object" ||
                    Array.isArray(value)
                ) {
                    throw new Error();
                }

                resolve(value as Record<string, unknown>);
            } catch {
                reject(new AuthFailure("INVALID_REQUEST", 400));
            }
        };

        if (signal.aborted) {
            aborted();

            return;
        }

        request.on("data", data);
        request.once("end", end);
        request.once("error", failed);
        request.once("aborted", failed);
        signal.addEventListener("abort", aborted, { once: true });
    });
}
