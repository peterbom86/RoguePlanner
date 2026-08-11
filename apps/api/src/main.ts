import type { PgBoss } from 'pg-boss';
import { disconnectDb } from './db.ts';
import { env } from './env.ts';
import { startScheduler } from './jobs/index.ts';
import { logger } from './lib/logger.ts';
import { buildServer } from './server.ts';

async function main(): Promise<void> {
  const app = await buildServer();

  let boss: PgBoss | null = null;
  if (env.DISABLE_SCHEDULER) {
    logger.warn('scheduler disabled by DISABLE_SCHEDULER — no notifications will be sent');
  } else {
    boss = await startScheduler();
  }

  await app.listen({ host: env.HOST, port: env.PORT });
  logger.info({ baseUrl: env.APP_BASE_URL }, 'api listening');

  let shuttingDown = false;
  const shutdown = async (signal: string): Promise<void> => {
    if (shuttingDown) return;
    shuttingDown = true;
    logger.info({ signal }, 'shutting down');

    try {
      // Stop accepting requests first, then let in-flight jobs finish, then
      // release the pool. Killing the database connection first would fail any
      // job mid-transaction.
      await app.close();
      if (boss) await boss.stop({ graceful: true });
      await disconnectDb();
      process.exit(0);
    } catch (error) {
      logger.error({ err: error }, 'error during shutdown');
      process.exit(1);
    }
  };

  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));
}

main().catch((error) => {
  logger.error({ err: error }, 'failed to start');
  process.exit(1);
});
