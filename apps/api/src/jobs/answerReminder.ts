import { currentLocalDate } from '@rogueplanner/shared/time';
import { prisma } from '../db.ts';
import { env } from '../env.ts';
import { fromLocalDate } from '../lib/dates.ts';
import { logger } from '../lib/logger.ts';
import { gameDateFor } from '../services/gameday.ts';
import { answerReminderPayload } from '../services/notifications.ts';
import { sendToUsers, type FanOutReport } from '../services/push.ts';
import { GameDayStatus } from '../generated/prisma/enums.ts';

/**
 * Nudges only the people who have not answered yet.
 *
 * Without answers there is nothing to match, so this protects the core
 * mechanism rather than being a nice-to-have. Anyone who has already replied —
 * yes or no — is left alone.
 */
export async function runAnswerReminder(now: Date = new Date()): Promise<FanOutReport | null> {
  const playDate = gameDateFor(now);
  const gameDay = await prisma.gameDay.findUnique({
    where: { playDate: fromLocalDate(playDate) },
  });

  if (!gameDay) {
    logger.warn({ playDate }, 'answer reminder skipped — no game day exists yet');
    return null;
  }
  if (gameDay.status !== GameDayStatus.open) {
    logger.info({ gameDayId: gameDay.id }, 'answer reminder skipped — game day is closed');
    return null;
  }
  if (now > gameDay.respondDeadline) {
    logger.info({ gameDayId: gameDay.id }, 'answer reminder skipped — deadline has passed');
    return null;
  }

  const pending = await prisma.user.findMany({
    where: {
      active: true,
      signups: { none: { gameDayId: gameDay.id } },
    },
    select: { id: true },
  });

  if (pending.length === 0) {
    logger.info({ gameDayId: gameDay.id }, 'answer reminder skipped — everyone has answered');
    return { recipients: 0, delivered: 0, failed: 0, skipped: 0 };
  }

  // The dedupe key includes today's date, so the Monday and Tuesday rounds are
  // distinct sends while a retry of either is not.
  const round = currentLocalDate(now, env.CLUB_TIMEZONE);

  const report = await sendToUsers(
    pending.map((user) => user.id),
    (userId) => ({
      payload: answerReminderPayload(gameDay.id, gameDay.respondDeadline),
      dedupeKey: `answer-reminder:${gameDay.id}:${userId}:${round}`,
      gameDayId: gameDay.id,
    }),
  );

  logger.info(
    { gameDayId: gameDay.id, playDate, round, pending: pending.length, ...report },
    'answer reminder processed',
  );

  return report;
}
