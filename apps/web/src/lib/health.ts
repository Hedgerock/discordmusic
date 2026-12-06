export type HealthStatus = "ready" | "unavailable";

export async function readHealth(signal: AbortSignal): Promise<HealthStatus> {
    const response = await fetch("/api/health", { signal, cache: "no-store" });
    const data: unknown = await response.json();

    if (data && typeof data === "object" && "status" in data) {
        if (response.status === 200 && data.status === "ready") {
            return "ready";
        }

        if (response.status === 503 && data.status === "unavailable") {
            return "unavailable";
        }
    }

    throw new Error("Health response could not be confirmed.");
}
