import { createServer } from 'node:http';
import type { Server } from 'node:http';
import { createHealthHandler } from '../adapters/http/health-handler.js';
import type { ReadinessProbe } from '../adapters/http/health-handler.js';

export function createHttpServer(probe: ReadinessProbe): Server {
  return createServer(
    { headersTimeout: 5_000, requestTimeout: 10_000, keepAliveTimeout: 1_000 },
    createHealthHandler(probe),
  );
}
