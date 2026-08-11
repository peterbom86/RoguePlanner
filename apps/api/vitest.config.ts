import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // These are integration tests against a real Postgres. They share one
    // database and truncate between cases, so they must not run concurrently.
    fileParallelism: false,
    sequence: { concurrent: false },
    testTimeout: 30_000,
    hookTimeout: 30_000,
    env: {
      NODE_ENV: 'test',
      // The jobs log a line per run; useful in production, noise here.
      LOG_LEVEL: 'silent',
    },
  },
});
