import { createServer } from 'node:http';
import type { IncomingMessage, Server, ServerResponse } from 'node:http';
import { createHealthHandler } from '../adapters/http/health-handler.js';
import type { ReadinessProbe } from '../adapters/http/health-handler.js';

export interface HttpRoutes {
  handle(request: IncomingMessage, response: ServerResponse): boolean;
}
export function createHttpServer(probe: ReadinessProbe, routes?: HttpRoutes): Server {
  const health = createHealthHandler(probe);
  return createServer(
    { headersTimeout: 5_000, requestTimeout: 10_000, keepAliveTimeout: 1_000 },
    (request, response) => {
      if (!routes?.handle(request, response)) health(request, response);
    },
  );
}
