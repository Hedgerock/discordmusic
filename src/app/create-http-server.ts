import { createServer } from "node:http";
import type { IncomingMessage, Server, ServerResponse } from "node:http";

import { observeHttp } from "@discordmusic/adapters/diagnostics/http-diagnostics.js";
import type { DiagnosticLog } from "@discordmusic/adapters/diagnostics/diagnostic-log.js";
import { createHealthHandler } from "@discordmusic/adapters/http/health-handler.js";
import type { ReadinessProbe } from "@discordmusic/adapters/http/health-handler.js";

export interface HttpRoutes {
    handle(request: IncomingMessage, response: ServerResponse): boolean;
}
export function createHttpServer(
    probe: ReadinessProbe,
    routes?: HttpRoutes,
    diagnostics?: DiagnosticLog,
): Server {
    const health = createHealthHandler(probe);

    return createServer(
        {
            headersTimeout: 5_000,
            requestTimeout: 10_000,
            keepAliveTimeout: 1_000,
        },
        (request, response) => {
            try {
                if (diagnostics) {
                    observeHttp(request, response, diagnostics);
                }
            } catch {
                /* Observers cannot reject HTTP requests. */
            }

            if (!routes?.handle(request, response)) {
                health(request, response);
            }
        },
    );
}
