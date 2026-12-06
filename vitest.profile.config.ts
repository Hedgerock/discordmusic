import { defineConfig } from 'vitest/config';

// Explicit, serial measurements; the correctness suite keeps its existing configuration.
export default defineConfig({
  test: {
    environment: 'node',
    include: ['profiles/*.profile.ts'],
    reporters: ['default'],
    fileParallelism: false,
    testTimeout: 900_000,
    hookTimeout: 120_000,
  },
});
