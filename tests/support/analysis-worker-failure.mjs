import { parentPort } from "node:worker_threads";

if (!parentPort) {
    throw new Error("Fault fixture requires a Worker.");
}

parentPort.on("message", () => {
    throw new Error("Controlled analysis Worker failure.");
});
parentPort.postMessage({ kind: "ready" });
