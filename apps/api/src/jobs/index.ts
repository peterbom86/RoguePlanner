import { PgBoss } from 'pg-boss';
import { env } from '../env.ts';
import { logger } from '../lib/logger.ts';
import { runAnswerReminder } from './answerReminder.ts';
import { runLockAndMatch } from './lockAndMatch.ts';
import { runWeeklyInvite } from './weeklyInvite.ts';

export const queues = {
  weeklyInvite: 'weekly-invite',
  answerReminder: 'answer-reminder',
  lockAndMatch: 'lock-and-match',
} as const;

/**
 * The weekly rhythm, in the club's local time.
 *
 * pg-boss evaluates these against the `tz` given below rather than UTC, so
 * "Monday 08:00" stays 08:00 through both daylight-saving changes instead of
 * drifting an hour twice a year.
 */
function schedules(): Array<{ queue: string; cron: string; key: string }> {
  return [
    { queue: queues.weeklyInvite, cron: '0 8 * * 1', key: 'monday-morning' },
    { queue: queues.answerReminder, cron: '0 18 * * 1', key: 'monday-evening' },
    { queue: queues.answerReminder, cron: '0 12 * * 2', key: 'tuesday-midday' },
    {
      queue: queues.lockAndMatch,
      cron: `0 ${env.RESPOND_DEADLINE_HOUR} * * 2`,
      key: 'tuesday-deadline',
    },
  ];
}

/**
 * Starts the scheduler and registers the workers.
 *
 * pg-boss stores its state in Postgres, so schedules survive restarts and
 * exactly one instance picks up each job even when several API replicas are
 * running.
 */
export async function startScheduler(): Promise<PgBoss> {
  // pg-boss keeps completed jobs for seven days by default, which is enough
  // history to answer "did last Monday's invitation actually run?". The
  // notification_log table is the durable record either way.
  const boss = new PgBoss({ connectionString: env.DATABASE_URL });

  boss.on('error', (error: unknown) => {
    logger.error({ err: error }, 'pg-boss error');
  });

  await boss.start();

  for (const queue of Object.values(queues)) {
    await boss.createQueue(queue);
  }

  await boss.work(queues.weeklyInvite, async () => {
    await runWeeklyInvite();
  });

  await boss.work(queues.answerReminder, async () => {
    await runAnswerReminder();
  });

  await boss.work(queues.lockAndMatch, async () => {
    await runLockAndMatch();
  });

  for (const { queue, cron, key } of schedules()) {
    await boss.schedule(queue, cron, null, { tz: env.CLUB_TIMEZONE, key });
  }

  logger.info(
    { timezone: env.CLUB_TIMEZONE, schedules: schedules().map((s) => `${s.key}: ${s.cron}`) },
    'scheduler started',
  );

  return boss;
}
