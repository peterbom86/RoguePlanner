import {
  computeMatching,
  defaultMatchingConfig,
  hashString,
  type Attendee,
  type MatchingConfig,
  type MatchingResult,
  type PastBye,
  type PastMeeting,
} from '@rogueplanner/matching';
import { addDays, weeksBetween, type LocalDate } from '@rogueplanner/shared/time';
import { prisma } from '../db.ts';
import { env } from '../env.ts';
import { fromLocalDate, toLocalDate } from '../lib/dates.ts';
import { GameDayStatus } from '../generated/prisma/enums.ts';

/**
 * Bumped whenever a change to the engine or its configuration could produce a
 * different pairing for the same input. Stored on every run so an old result
 * stays explainable.
 */
export const ALGO_VERSION = '1.0.0';

export class GameDayNotFoundError extends Error {
  constructor(gameDayId: string) {
    super(`no such game day: ${gameDayId}`);
    this.name = 'GameDayNotFoundError';
  }
}

export class AlreadyMatchedError extends Error {
  constructor() {
    super('this game day has already been matched');
    this.name = 'AlreadyMatchedError';
  }
}

function engineConfig(playDate: LocalDate): MatchingConfig {
  return {
    ...defaultMatchingConfig,
    timeWeight: env.MATCHING_TIME_WEIGHT,
    historyWeight: env.MATCHING_HISTORY_WEIGHT,
    byeWeight: env.MATCHING_BYE_WEIGHT,
    hardMaxTimeDiffMinutes: env.MATCHING_HARD_MAX_TIME_DIFF,
    historyHalfLifeWeeks: env.MATCHING_HISTORY_HALF_LIFE_WEEKS,
    // Seeding from the date makes each week's tie-breaking different but that
    // week's outcome perfectly reproducible — a re-run after a crash produces
    // the same pairs that were already announced.
    seed: hashString(playDate),
  };
}

/** Normalised key so a pair has one identity regardless of side. */
function pairKey(a: string, b: string): [string, string] {
  return a < b ? [a, b] : [b, a];
}

interface MatchingOutcome {
  result: MatchingResult;
  runId: string;
  alreadyMatched: boolean;
}

/**
 * Locks a game day, runs the engine and persists the result.
 *
 * Idempotent by design: called twice it returns the first run's pairs rather
 * than reshuffling people who have already been told who they are playing.
 * `force` is the deliberate escape hatch for an admin re-run.
 */
export async function runMatchingForGameDay(
  gameDayId: string,
  options: { force?: boolean; now?: Date } = {},
): Promise<MatchingOutcome> {
  const force = options.force ?? false;
  const now = options.now ?? new Date();

  const gameDay = await prisma.gameDay.findUnique({ where: { id: gameDayId } });
  if (!gameDay) throw new GameDayNotFoundError(gameDayId);

  if (gameDay.status === GameDayStatus.matched && !force) {
    const previousRun = await prisma.matchingRun.findFirst({
      where: { gameDayId },
      orderBy: { createdAt: 'desc' },
    });
    return {
      result: await reconstructResult(gameDayId),
      runId: previousRun?.id ?? '',
      alreadyMatched: true,
    };
  }
  if (gameDay.status === GameDayStatus.cancelled) {
    throw new AlreadyMatchedError();
  }

  const playDate = toLocalDate(gameDay.playDate);

  const signups = await prisma.signup.findMany({
    where: { gameDayId, attending: true, arrivalSlot: { not: null }, user: { active: true } },
    select: { userId: true, arrivalSlot: true },
    orderBy: { userId: 'asc' },
  });

  const attendees: Attendee[] = signups.flatMap((signup) =>
    signup.arrivalSlot === null ? [] : [{ id: signup.userId, arrivalSlot: signup.arrivalSlot }],
  );

  const [pastMeetings, pastByes] = await Promise.all([
    loadPastMeetings(playDate),
    loadPastByes(playDate),
  ]);

  const config = engineConfig(playDate);
  const result = computeMatching({ attendees, pastMeetings, pastByes, config });

  const runId = await persistResult(gameDayId, playDate, result, config, attendees.length, now);

  return { result, runId, alreadyMatched: false };
}

/**
 * Match history within the configured lookback window, expressed as ages
 * relative to the game day being matched.
 */
async function loadPastMeetings(playDate: LocalDate): Promise<PastMeeting[]> {
  const earliest = addDays(playDate, -Math.ceil(env.MATCHING_HISTORY_LOOKBACK_WEEKS * 7));

  const matches = await prisma.match.findMany({
    where: {
      gameDay: {
        playDate: { gte: fromLocalDate(earliest), lt: fromLocalDate(playDate) },
      },
    },
    select: {
      playerAId: true,
      playerBId: true,
      gameDay: { select: { playDate: true } },
    },
  });

  return matches.map((match) => ({
    playerA: match.playerAId,
    playerB: match.playerBId,
    weeksAgo: weeksBetween(toLocalDate(match.gameDay.playDate), playDate),
  }));
}

async function loadPastByes(playDate: LocalDate): Promise<PastBye[]> {
  const earliest = addDays(playDate, -Math.ceil(env.MATCHING_HISTORY_LOOKBACK_WEEKS * 7));

  const byes = await prisma.bye.findMany({
    where: {
      gameDay: {
        playDate: { gte: fromLocalDate(earliest), lt: fromLocalDate(playDate) },
      },
    },
    select: { userId: true, gameDay: { select: { playDate: true } } },
  });

  return byes.map((bye) => ({
    playerId: bye.userId,
    weeksAgo: weeksBetween(toLocalDate(bye.gameDay.playDate), playDate),
  }));
}

/**
 * Writes the whole outcome in one transaction: old pairs out, new pairs in,
 * head-to-head tallies refreshed, run recorded, status flipped.
 *
 * Doing it atomically is what guarantees nobody can ever observe a half-matched
 * game day — and, combined with the unique constraints on `match`, that nobody
 * ends up with two opponents.
 */
async function persistResult(
  gameDayId: string,
  playDate: LocalDate,
  result: MatchingResult,
  config: MatchingConfig,
  attendeeCount: number,
  now: Date,
): Promise<string> {
  return prisma.$transaction(
    async (tx) => {
      const previous = await tx.match.findMany({
        where: { gameDayId },
        select: { playerAId: true, playerBId: true },
      });

      // Pairs whose tally may have changed: everything we removed plus
      // everything we are adding.
      const affected = new Map<string, [string, string]>();
      for (const match of previous) {
        const key = pairKey(match.playerAId, match.playerBId);
        affected.set(key.join('|'), key);
      }
      for (const pair of result.pairs) {
        const key = pairKey(pair.playerA, pair.playerB);
        affected.set(key.join('|'), key);
      }

      await tx.match.deleteMany({ where: { gameDayId } });
      await tx.bye.deleteMany({ where: { gameDayId } });

      if (result.pairs.length > 0) {
        await tx.match.createMany({
          data: result.pairs.map((pair) => ({
            gameDayId,
            playerAId: pair.playerA,
            playerBId: pair.playerB,
            scheduledSlot: pair.scheduledSlot,
            previousMeetings: pair.previousMeetings,
            cost: pair.cost,
          })),
        });
      }

      if (result.bye) {
        await tx.bye.create({ data: { gameDayId, userId: result.bye } });
      }

      // Recompute tallies from the match table rather than incrementing. An
      // admin re-run replaces pairs, and incrementing would double-count.
      for (const [playerA, playerB] of affected.values()) {
        const where = {
          OR: [
            { playerAId: playerA, playerBId: playerB },
            { playerAId: playerB, playerBId: playerA },
          ],
        };

        const timesPlayed = await tx.match.count({ where });
        const latest = await tx.match.findFirst({
          where,
          orderBy: { gameDay: { playDate: 'desc' } },
          select: { gameDay: { select: { playDate: true } } },
        });

        if (timesPlayed === 0) {
          await tx.pairStat.deleteMany({
            where: { playerAId: playerA, playerBId: playerB },
          });
          continue;
        }

        await tx.pairStat.upsert({
          where: { playerAId_playerBId: { playerAId: playerA, playerBId: playerB } },
          create: {
            playerAId: playerA,
            playerBId: playerB,
            timesPlayed,
            lastPlayedOn: latest?.gameDay.playDate ?? null,
          },
          update: {
            timesPlayed,
            lastPlayedOn: latest?.gameDay.playDate ?? null,
          },
        });
      }

      const run = await tx.matchingRun.create({
        data: {
          gameDayId,
          algoVersion: ALGO_VERSION,
          solver: result.solver,
          attendees: attendeeCount,
          pairs: result.pairs.length,
          totalCost: result.totalCost,
          pairsExceedingTimeLimit: result.pairsExceedingTimeLimit,
          seed: config.seed,
          config: { ...config, playDate },
        },
      });

      await tx.gameDay.update({
        where: { id: gameDayId },
        data: { status: GameDayStatus.matched, matchedAt: now },
      });

      return run.id;
    },
    { timeout: 30_000, maxWait: 10_000 },
  );
}

/**
 * Rebuilds a result view from stored rows, for the idempotent "already matched"
 * path. The engine is not re-run — these are the pairs people were told about.
 */
async function reconstructResult(gameDayId: string): Promise<MatchingResult> {
  const [matches, bye, run] = await Promise.all([
    prisma.match.findMany({
      where: { gameDayId },
      include: {
        playerA: { select: { signups: { where: { gameDayId }, select: { arrivalSlot: true } } } },
        playerB: { select: { signups: { where: { gameDayId }, select: { arrivalSlot: true } } } },
      },
    }),
    prisma.bye.findFirst({ where: { gameDayId }, select: { userId: true } }),
    prisma.matchingRun.findFirst({ where: { gameDayId }, orderBy: { createdAt: 'desc' } }),
  ]);

  return {
    pairs: matches.map((match) => {
      const slotA = match.playerA.signups[0]?.arrivalSlot ?? match.scheduledSlot;
      const slotB = match.playerB.signups[0]?.arrivalSlot ?? match.scheduledSlot;
      return {
        playerA: match.playerAId,
        playerB: match.playerBId,
        scheduledSlot: match.scheduledSlot,
        arrivalSlotA: slotA,
        arrivalSlotB: slotB,
        timeDiffMinutes: Math.abs(slotA - slotB),
        previousMeetings: match.previousMeetings,
        cost: match.cost,
        exceedsTimeLimit: Math.abs(slotA - slotB) > env.MATCHING_HARD_MAX_TIME_DIFF,
      };
    }),
    bye: bye?.userId ?? null,
    totalCost: run?.totalCost ?? 0,
    pairsExceedingTimeLimit: run?.pairsExceedingTimeLimit ?? 0,
    solver: run?.solver === 'heuristic' ? 'heuristic' : 'exact',
    nodeCount: matches.length * 2 + (bye ? 1 : 0),
  };
}

/** Flips an open game day to locked so late answers are refused. */
export async function lockGameDay(gameDayId: string): Promise<void> {
  await prisma.gameDay.updateMany({
    where: { id: gameDayId, status: GameDayStatus.open },
    data: { status: GameDayStatus.locked },
  });
}
