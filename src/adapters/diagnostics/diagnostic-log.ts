import { randomUUID } from "node:crypto";

import { MusicPilotFailure } from "@discordmusic/adapters/music/pilot-control.js";

export type DiagnosticPhase =
    | "access"
    | "ffmpeg_verify"
    | "channel_access"
    | "metadata"
    | "attribution"
    | "voice_ready"
    | "source_open"
    | "source_first_byte"
    | "opus_first_packet"
    | "audio_start"
    | "startup"
    | "cleanup"
    | "ffmpeg_spawn"
    | "resource_create"
    | "play_gate";
export type DiagnosticOutcome = "ok" | "failed" | "aborted" | "timeout";
export type CloseReason =
    | "finish"
    | "request_aborted"
    | "response_closed"
    | "request_error"
    | "response_error"
    | "backpressure_timeout"
    | "write_failed"
    | "authorization_failed"
    | "read_failed"
    | "initial_read_failed"
    | "context_aborted"
    | "session_revoked"
    | "server_shutdown"
    | "socket_closed";
export interface DiagnosticFields {
    readonly videoId?: string | undefined;
    readonly metadataAvailability?:
        | "public"
        | "unlisted"
        | "needs_auth"
        | "private"
        | "premium_only"
        | "subscriber_only"
        | "unknown"
        | undefined;
    readonly metadataReason?:
        | "VERIFIED"
        | "AUTH_REQUIRED"
        | "UNAVAILABLE"
        | "DURATION_MISMATCH"
        | "IDENTITY_MISMATCH"
        | "INVALID_METADATA"
        | "EXTRACTOR_FAILURE"
        | undefined;
    readonly expectedDurationMs?: number | undefined;
    readonly actualDurationMs?: number | undefined;
    readonly metadataIdMatches?: boolean | undefined;
    readonly gatewayEvent?:
        | "client_ready"
        | "client_error"
        | "shard_ready"
        | "shard_resume"
        | "shard_error"
        | "shard_disconnect"
        | "shard_reconnecting"
        | "invalidated"
        | undefined;
    readonly ready?: boolean | undefined;
    readonly sdkReady?: boolean | undefined;
    readonly gatewayReady?: boolean | undefined;
    readonly closing?: boolean | undefined;
    readonly invalidated?: boolean | undefined;
    readonly lifecycleAborted?: boolean | undefined;
    readonly pendingShardCount?: number | undefined;
    readonly shardId?: number | undefined;
    readonly closeCode?: number | undefined;
    readonly errorCode?: string | undefined;
    readonly requestId?: string | undefined;
    readonly runtimeId?: string | undefined;
    readonly sessionId?: string | undefined;
    readonly guildId?: string | undefined;
    readonly itemId?: string | undefined;
    readonly phase?: DiagnosticPhase | undefined;
    readonly outcome?: DiagnosticOutcome | undefined;
    readonly reason?: CloseReason | undefined;
    readonly durationMs?: number | undefined;
    readonly positionMs?: number | undefined;
    readonly status?: number | undefined;
    readonly revision?: number | undefined;
    readonly opened?: boolean | undefined;
    readonly graceful?: boolean | undefined;
    readonly route?:
        | "health"
        | "session"
        | "guilds"
        | "channels"
        | "snapshot"
        | "events"
        | "command"
        | "other"
        | undefined;
    readonly method?: "GET" | "POST" | "DELETE" | "OTHER" | undefined;
}
type DiagnosticEvent =
    | "source.metadata"
    | "queue.unavailable"
    | "playback.failure"
    | "phase.start"
    | "phase.end"
    | "http.start"
    | "http.end"
    | "sse.open"
    | "sse.close"
    | "operation.timeout"
    | "session.accepted"
    | "backend.ready"
    | "backend.stopping"
    | "backend.readiness"
    | "gateway.state";
export type FinishDiagnostic = (outcome: DiagnosticOutcome) => void;
const phases = new Set(
    "access ffmpeg_verify channel_access metadata attribution voice_ready source_open source_first_byte opus_first_packet audio_start startup cleanup ffmpeg_spawn resource_create play_gate".split(
        " ",
    ),
);
const outcomes = new Set(["ok", "failed", "aborted", "timeout"]);
const reasons = new Set(
    "finish request_aborted response_closed request_error response_error backpressure_timeout write_failed authorization_failed read_failed initial_read_failed context_aborted session_revoked server_shutdown socket_closed".split(
        " ",
    ),
);
const routes = new Set(
    "health session guilds channels snapshot events command other".split(" "),
);

/** Only explicitly admitted fields are serialized; observer failures never own playback. */
export class DiagnosticLog {
    private readonly runId = randomUUID();
    private sequence = 0;
    private readonly started: number;
    constructor(
        private readonly write: (line: string) => void,
        private readonly now: () => number = performance.now.bind(performance),
    ) {
        this.started = this.time();
    }
    scope(fields: DiagnosticFields = {}): DiagnosticTrace {
        return new DiagnosticTrace(this, fields);
    }
    time(): number {
        try {
            const value = this.now();

            return Number.isFinite(value) ? value : 0;
        } catch {
            return 0;
        }
    }
    emit(event: DiagnosticEvent, fields: DiagnosticFields): void {
        try {
            const record: Record<string, string | number | boolean> = {
                schema: 1,
                origin: "backend",
                runId: this.runId,
                sequence: ++this.sequence,
                timestamp: new Date().toISOString(),
                elapsedMs:
                    Math.round(Math.max(0, this.time() - this.started) * 10) /
                    10,
                event,
            };

            for (const key of [
                "requestId",
                "runtimeId",
                "sessionId",
                "guildId",
                "itemId",
            ] as const) {
                const value = fields[key];

                if (
                    typeof value === "string" &&
                    /^[a-f0-9-]{1,64}$/i.test(value)
                ) {
                    record[key] = value;
                }
            }

            if (
                typeof fields.videoId === "string" &&
                /^[a-zA-Z0-9_-]{11}$/.test(fields.videoId)
            ) {
                record.videoId = fields.videoId;
            }

            for (const [key, values] of [
                [
                    "gatewayEvent",
                    new Set(
                        "client_ready client_error shard_ready shard_resume shard_error shard_disconnect shard_reconnecting invalidated".split(
                            " ",
                        ),
                    ),
                ],
                [
                    "errorCode",
                    new Set(
                        (
                            "ECONNRESET ETIMEDOUT ECONNREFUSED ENOTFOUND EAI_AGAIN EPIPE ABORT_ERR " +
                            Object.values(playbackFailureCodes).join(" ") +
                            " SOURCE_BUSY SOURCE_TIMEOUT SOURCE_PROCESS_FAILED SOURCE_ARGUMENTS_FAILED SOURCE_ABORTED SOURCE_OUTPUT_LIMIT SOURCE_CLEANUP_FAILED SOURCE_VIDEO_UNAVAILABLE INVALID_SOURCE_METADATA UNAVAILABLE_VIDEO" +
                            " YOUTUBE_AGE_RESTRICTED OTHER_PLAYBACK_FAILURE"
                        ).split(" "),
                    ),
                ],
                ["phase", phases],
                [
                    "metadataAvailability",
                    new Set(
                        "public unlisted needs_auth private premium_only subscriber_only unknown".split(
                            " ",
                        ),
                    ),
                ],
                [
                    "metadataReason",
                    new Set(
                        "VERIFIED AUTH_REQUIRED UNAVAILABLE DURATION_MISMATCH IDENTITY_MISMATCH INVALID_METADATA EXTRACTOR_FAILURE".split(
                            " ",
                        ),
                    ),
                ],
                ["outcome", outcomes],
                ["reason", reasons],
                ["route", routes],
                ["method", new Set(["GET", "POST", "DELETE", "OTHER"])],
            ] as const) {
                const value = fields[key];

                if (typeof value === "string" && values.has(value)) {
                    record[key] = value;
                }
            }

            for (const key of [
                "durationMs",
                "expectedDurationMs",
                "actualDurationMs",
                "positionMs",
                "status",
                "revision",
                "pendingShardCount",
                "shardId",
                "closeCode",
            ] as const) {
                const value = fields[key];

                if (
                    typeof value === "number" &&
                    Number.isFinite(value) &&
                    value >= 0
                ) {
                    record[key] = Math.round(value * 10) / 10;
                }
            }

            for (const key of [
                "opened",
                "metadataIdMatches",
                "graceful",
                "ready",
                "sdkReady",
                "gatewayReady",
                "closing",
                "invalidated",
                "lifecycleAborted",
            ] as const) {
                if (typeof fields[key] === "boolean") {
                    record[key] = fields[key];
                }
            }

            const line = JSON.stringify(record);

            if (Buffer.byteLength(line, "utf8") <= 2048) {
                this.write(line);
            }
        } catch {
            /* Diagnostics cannot change the observed operation. */
        }
    }
}
const playbackFailureCodes: Readonly<Record<string, string>> = Object.freeze({
    "audio open YouTube idle": "YOUTUBE_INPUT_IDLE",
    "track YouTube extraction": "YOUTUBE_EXTRACTOR_EXIT",
    "track YouTube HTTP forbidden": "YOUTUBE_HTTP_FORBIDDEN",
    "track YouTube HTTP rate limited": "YOUTUBE_HTTP_RATE_LIMITED",
    "track YouTube HTTP server failure": "YOUTUBE_HTTP_SERVER_FAILURE",
    "track YouTube HTTP rejected": "YOUTUBE_HTTP_REJECTED",
    "track YouTube network timeout": "YOUTUBE_NETWORK_TIMEOUT",
    "track YouTube connection closed": "YOUTUBE_CONNECTION_CLOSED",
    "track YouTube download incomplete": "YOUTUBE_DOWNLOAD_INCOMPLETE",
    "track YouTube output closed": "YOUTUBE_OUTPUT_CLOSED",
    "track YouTube access confirmation": "YOUTUBE_ACCESS_CONFIRMATION",
    "track YouTube format unavailable": "YOUTUBE_FORMAT_UNAVAILABLE",
    "track YouTube process interrupted": "YOUTUBE_PROCESS_INTERRUPTED",
    "track YouTube metadata": "YOUTUBE_METADATA_FAILURE",
    "track YouTube authentication required": "YOUTUBE_AUTH_REQUIRED",
    "track YouTube unavailable": "YOUTUBE_VIDEO_UNAVAILABLE",
    "queue no playable tracks": "NO_PLAYABLE_TRACKS",
    "audio open YouTube first byte (timeout)": "SOURCE_FIRST_BYTE_TIMEOUT",
    "track source byte limit": "SOURCE_BYTE_LIMIT",
    "track source deadline": "SOURCE_DEADLINE",
    "track source continuity": "SOURCE_CONTINUITY_FAILED",
    "track source progress incomplete": "SOURCE_PROGRESS_INCOMPLETE",
    "track source completion (timeout)": "SOURCE_COMPLETION_TIMEOUT",
    "full track consumption": "AUDIO_INCOMPLETE",
    "audio finish (timeout)": "AUDIO_FINISH_TIMEOUT",
    "FFmpeg exit": "FFMPEG_EXIT",
    "FFmpeg spawn": "FFMPEG_SPAWN",
});

export function playbackFailureCode(cause: unknown): string {
    return cause instanceof MusicPilotFailure
        ? (playbackFailureCodes[cause.phase] ?? "OTHER_PLAYBACK_FAILURE")
        : "OTHER_PLAYBACK_FAILURE";
}
export class DiagnosticTrace {
    constructor(
        private readonly log: DiagnosticLog,
        private readonly fields: DiagnosticFields,
    ) {}
    with(fields: DiagnosticFields): DiagnosticTrace {
        return this.log.scope({ ...this.fields, ...fields });
    }
    emit(event: DiagnosticEvent, fields: DiagnosticFields = {}): void {
        this.log.emit(event, { ...this.fields, ...fields });
    }
    span(phase: DiagnosticPhase): FinishDiagnostic {
        const started = this.log.time();

        this.emit("phase.start", { phase });
        let ended = false;

        return (outcome) => {
            if (ended) {
                return;
            }

            ended = true;
            this.emit("phase.end", {
                phase,
                outcome,
                durationMs: Math.max(0, this.log.time() - started),
            });
        };
    }
    async run<T>(
        phase: DiagnosticPhase,
        job: () => Promise<T>,
        signal?: AbortSignal,
    ): Promise<T> {
        const finish = this.span(phase);

        try {
            const value = await job();

            finish("ok");

            return value;
        } catch (cause: unknown) {
            finish(diagnosticOutcome(cause, signal));

            throw cause;
        }
    }
}
export function diagnosticOutcome(
    cause: unknown,
    signal?: AbortSignal,
): DiagnosticOutcome {
    if (
        cause instanceof MusicPilotFailure &&
        cause.phase.endsWith("(timeout)")
    ) {
        return "timeout";
    }

    return signal?.aborted ? "aborted" : "failed";
}
