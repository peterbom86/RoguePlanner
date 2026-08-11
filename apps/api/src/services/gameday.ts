import { buildSlots, type GameDayDto, type SignupInput } from '@rogueplanner/shared';
import {
  Weekday,
  addDays,
  upcomingGameDate,
  wallTimeToInstant,
  type LocalDate,
} from '@rogueplanner/shared/time';
import { prisma } from '../db.ts';
import { env, slotConfig } from '../env.ts';
import { fromLocalDate, toLocalDate } from '../lib/dates.ts';
import { GameDayStatus } from '../generated/prisma/enums.ts';

/** The Tuesday-evening cut-off for a given Wednesday. */
export function respondDeadlineFor(playDate: LocalDate): Date {
  const tuesday = addDays(playDate, -1);
  return wallTimeToInstant(tuesday, env.RESPOND_DEADLINE_HOUR * 60, env.CLUB_TIMEZONE);
}

/** The Wednesday a run at `now` is about. */
export function gameDateFor(now: Date): LocalDate {
  return upcomingGameDate(now, env.CLUB_TIMEZONE, Weekday.Wednesday);
}

/**
 * Finds or creates the game day for a date. Concurrency-safe by way of the
 * unique constraint on `playDate`: if two workers race, one wins the insert and
 * the other falls back to reading the winner's row. This is what makes the
 * Monday job safe to re-run after a crash or a redeploy.
 */
export async function ensureGameDay(playDate: LocalDate): Promise<{
  id: string;
  playDate: Date;
  status: GameDayStatus;
  respondDeadline: Date;
  created: boolean;
}> {
  const existing = await prisma.gameDay.findUnique({ where: { playDate: fromLocalDate(playDate) } });
  if (existing) {
    return { ...existing, created: false };
  }

  try {
    const created = await prisma.gameDay.create({
      data: {
        playDate: fromLocalDate(playDate),
        respondDeadline: respondDeadlineFor(playDate),
      },
    });
    return { ...created, created: true };
  } catch (error) {
    // Lost the race — the other worker's row is the canonical one.
    const raced = await prisma.gameDay.findUnique({
      where: { playDate: fromLocalDate(playDate) },
    });
    if (raced) return { ...raced, created: false };
    throw error;
  }
}

/**
 * The game day the app should currently show: the next one not yet played.
 * Returns null before the first Monday job has ever run.
 */
export async function currentGameDayId(now: Date): Promise<string | null> {
  const today = fromLocalDate(gameDateFor(now));
  const upcoming = await prisma.gameDay.findFirst({
    where: { playDate: { gte: today }, status: { not: GameDayStatus.cancelled } },
    orderBy: { playDate: 'asc' },
    select: { id: true },
  });
  if (upcoming) return upcoming.id;

  // Nothing upcoming: fall back to the most recent one so the app can still
  // show the last result rather than an empty screen.
  const previous = await prisma.gameDay.findFirst({
    where: { status: { not: GameDayStatus.cancelled } },
    orderBy: { playDate: 'desc' },
    select: { id: true },
  });
  return previous?.id ?? null;
}

export class SignupClosedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SignupClosedError';
  }
}

export class InvalidSlotError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InvalidSlotError';
  }
}

/**
 * Records or updates a player's answer.
 *
 * Upsert on the (gameDayId, userId) unique constraint, so answering twice — or
 * a retried request from a flaky mobile connection — updates rather than
 * duplicates.
 */
export async function saveSignup(
  gameDayId: string,
  userId: string,
  input: SignupInput,
  source: 'app' | 'notification',
  now: Date = new Date(),
): Promise<void> {
  const gameDay = await prisma.gameDay.findUnique({ where: { id: gameDayId } });
  if (!gameDay) {
    throw new SignupClosedError('unknown game day');
  }
  if (gameDay.status !== GameDayStatus.open) {
    throw new SignupClosedError('this game day is no longer accepting answers');
  }
  if (now > gameDay.respondDeadline) {
    throw new SignupClosedError('the deadline for answering has passed');
  }

  const arrivalSlot = input.attending ? input.arrivalSlot : null;
  if (input.attending) {
    const validSlots = buildSlots(slotConfig);
    if (arrivalSlot === null || !validSlots.includes(arrivalSlot)) {
      throw new InvalidSlotError('arrivalSlot must be one of the offered slots');
    }
  }

  await prisma.signup.upsert({
    where: { gameDayId_userId: { gameDayId, userId } },
    create: { gameDayId, userId, attending: input.attending, arrivalSlot, source },
    update: { attending: input.attending, arrivalSlot, source, respondedAt: now },
  });
}

/** Everything the app needs to render the current week for one player. */
export async function buildGameDayDto(
  gameDayId: string,
  userId: string,
): Promise<GameDayDto | null> {
  const gameDay = await prisma.gameDay.findUnique({
    where: { id: gameDayId },
    include: {
      signups: { where: { userId } },
      byes: { where: { userId } },
      matches: {
        where: { OR: [{ playerAId: userId }, { playerBId: userId }] },
        include: {
          playerA: { select: { id: true, name: true, image: true } },
          playerB: { select: { id: true, name: true, image: true } },
        },
      },
    },
  });
  if (!gameDay) return null;

  const [attendingCount, respondedCount] = await Promise.all([
    prisma.signup.count({ where: { gameDayId, attending: true } }),
    prisma.signup.count({ where: { gameDayId } }),
  ]);

  const ownSignup = gameDay.signups[0];
  const ownMatch = gameDay.matches[0];
  const opponent =
    ownMatch === undefined
      ? null
      : ownMatch.playerAId === userId
        ? ownMatch.playerB
        : ownMatch.playerA;

  return {
    id: gameDay.id,
    playDate: toLocalDate(gameDay.playDate),
    status: gameDay.status,
    respondDeadline: gameDay.respondDeadline.toISOString(),
    slots: buildSlots(slotConfig),
    ownSignup: ownSignup
      ? {
          attending: ownSignup.attending,
          arrivalSlot: ownSignup.arrivalSlot,
          respondedAt: ownSignup.respondedAt.toISOString(),
        }
      : null,
    attendingCount,
    respondedCount,
    ownMatch:
      ownMatch && opponent
        ? {
            id: ownMatch.id,
            opponent,
            scheduledSlot: ownMatch.scheduledSlot,
            previousMeetings: ownMatch.previousMeetings,
          }
        : null,
    ownBye: gameDay.byes.length > 0,
  };
}
