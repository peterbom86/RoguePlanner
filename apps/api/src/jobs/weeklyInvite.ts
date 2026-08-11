import { prisma } from '../db.ts';
import { logger } from '../lib/logger.ts';
import { ensureGameDay, gameDateFor } from '../services/gameday.ts';
import { weeklyInvitePayload } from '../services/notifications.ts';
import { sendToUsers, type FanOutReport } from '../services/push.ts';

/**
 * Monday morning: open the coming Wednesday for sign-up and ask everyone.
 *
 * Safe to run more than once. `ensureGameDay` is idempotent on the date, and
 * each recipient's notification carries a dedupe key, so a retry after a
 * partial failure only fills in the gaps.
 */
export async function runWeeklyInvite(now: Date = new Date()): Promise<FanOutReport> {
  const playDate = gameDateFor(now);
  const gameDay = await ensureGameDay(playDate);

  const users = await prisma.user.findMany({
    where: { active: true },
    select: { id: true },
  });

  const report = await sendToUsers(
    users.map((user) => user.id),
    (userId) => ({
      payload: weeklyInvitePayload(gameDay.id, playDate),
      dedupeKey: `weekly-invite:${gameDay.id}:${userId}`,
      gameDayId: gameDay.id,
    }),
  );

  logger.info(
    {
      gameDayId: gameDay.id,
      playDate,
      createdGameDay: gameDay.created,
      ...report,
    },
    'weekly invite processed',
  );

  return report;
}
