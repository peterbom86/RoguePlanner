import { pino } from 'pino';
import { env } from '../env.ts';

/**
 * Shared logger. Fastify gets its own child of this so request logs and job
 * logs land in the same stream with the same shape.
 */
export const logger = pino({
  level: env.LOG_LEVEL,
  ...(env.NODE_ENV === 'development'
    ? {
        transport: {
          target: 'pino-pretty',
          options: { colorize: true, translateTime: 'HH:MM:ss', ignore: 'pid,hostname' },
        },
      }
    : {}),
});
