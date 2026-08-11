import type { MatchingResult } from '@rogueplanner/matching';
import type { LocalDate } from '@rogueplanner/shared/time';
import { prisma } from '../db.ts';
import { fromLocalDate, toLocalDate } from '../lib/dates.ts';
import { logger } from '../lib/logger.ts';
import { gameDateFor } from '../services/gameday.ts';
import { lockGameDay, runMatchingForGameDay } from '../services/matching.ts';
import { byeAnnouncementPayload, matchAnnouncementPayload } from '../services/notifications.ts';
import { sendToUser } from '../services/push.ts';
import { GameDayStatus } from '../generated/prisma/enums.ts';

/**
 * Tuesday evening: close sign-up, pair everyone up, tell them who they are
 * playing.
 *
 * The three steps are separately idempotent, which matters because this is the
 * job whose output people act on. Re-running it does not reshuffle existing
 * pairs, and it will not send a second "you're playing X" notification — but it
 * *will* deliver notifications that failed the first time.
 */
export async function runLockAndMatch(now: Date = new Date()): Promise<{
  gameDayId: string;
  pairs: number;
  bye: string | null;
  notified: number;
} | null> {
  const playDate = gameDateFor(now);
  const gameDay = await prisma.gameDay.findUnique({
    where: { playDate: fromLocalDate(playDate) },
  });

  if (!gameDay) {
    logger.warn({ playDate }, 'lock-and-match skipped — no game day exists');
    return null;
  }
  if (gameDay.status === GameDayStatus.cancelled) {
    logger.info({ gameDayId: gameDay.id }, 'lock-and-match skipped — game day is cancelled');
    return null;
  }

  await lockGameDay(gameDay.id);

  const { result, alreadyMatched } = await runMatchingForGameDay(gameDay.id, { now });

  const notified = await announce(gameDay.id, playDate, result);

  logger.info(
    {
      gameDayId: gameDay.id,
      playDate,
      alreadyMatched,
      pairs: result.pairs.length,
      bye: result.bye,
      solver: result.solver,
      totalCost: result.totalCost,
      pairsExceedingTimeLimit: result.pairsExceedingTimeLimit,
      notified,
    },
    'lock-and-match processed',
  );

  return {
    gameDayId: gameDay.id,
    pairs: result.pairs.length,
    bye: result.bye,
    notified,
  };
}

/**
 * Tells each player who they are up against. One notification per person,
 * deduped on the game day, so this can safely be re-driven.
 */
export async function announce(
  gameDayId: string,
  playDate: LocalDate,
  result: MatchingResult,
): Promise<number> {
  const involved = new Set<string>();
  for (const pair of result.pairs) {
    involved.add(pair.playerA);
    involved.add(pair.playerB);
  }
  if (result.bye) involved.add(result.bye);

  if (involved.size === 0) return 0;

  const users = await prisma.user.findMany({
    where: { id: { in: [...involved] } },
    select: { id: true, name: true },
  });
  const nameById = new Map(users.map((user) => [user.id, user.name]));

  let notified = 0;

  for (const pair of result.pairs) {
    const sides: Array<[string, string]> = [
      [pair.playerA, pair.playerB],
      [pair.playerB, pair.playerA],
    ];

    for (const [recipient, opponent] of sides) {
      const opponentName = nameById.get(opponent) ?? 'din modstander';
      const report = await sendToUser(
        recipient,
        matchAnnouncementPayload(
          gameDayId,
          opponentName,
          pair.scheduledSlot,
          pair.previousMeetings,
        ),
        `match-announcement:${gameDayId}:${recipient}`,
        gameDayId,
      );
      if (!report.skipped) notified += 1;
    }
  }

  if (result.bye) {
    const report = await sendToUser(
      result.bye,
      byeAnnouncementPayload(gameDayId, playDate),
      `match-announcement:${gameDayId}:${result.bye}`,
      gameDayId,
    );
    if (!report.skipped) notified += 1;
  }

  return notified;
}

/** Admin path: match a specific game day now, whatever the calendar says. */
export async function matchGameDayNow(
  gameDayId: string,
  force: boolean,
  now: Date = new Date(),
): Promise<{ pairs: number; bye: string | null; notified: number }> {
  const gameDay = await prisma.gameDay.findUnique({ where: { id: gameDayId } });
  if (!gameDay) throw new Error(`no such game day: ${gameDayId}`);

  await lockGameDay(gameDayId);
  const { result } = await runMatchingForGameDay(gameDayId, { force, now });
  const notified = await announce(gameDayId, toLocalDate(gameDay.playDate), result);

  return { pairs: result.pairs.length, bye: result.bye, notified };
}
