import type { LocalDate } from '@rogueplanner/shared/time';
import { prisma } from '../db.ts';
import { fromLocalDate } from '../lib/dates.ts';
import { respondDeadlineFor } from '../services/gameday.ts';

/**
 * Wipes every domain table. Called between test cases — these are integration
 * tests against a real database, so isolation has to be explicit.
 *
 * CASCADE plus the FK graph means order does not matter, but listing the tables
 * explicitly keeps the intent obvious.
 */
export async function resetDatabase(): Promise<void> {
  await prisma.$executeRawUnsafe(`
    TRUNCATE TABLE
      "match", "bye", "signup", "pair_stat", "matching_run",
      "notification_log", "push_subscription", "game_day",
      "session", "account", "verification", "user"
    RESTART IDENTITY CASCADE
  `);
}

let userCounter = 0;

export async function createUser(name: string, active = true): Promise<string> {
  userCounter += 1;
  const user = await prisma.user.create({
    data: {
      name,
      email: `${name.toLowerCase().replace(/[^a-z0-9]/g, '')}.${userCounter}@example.test`,
      active,
    },
    select: { id: true },
  });
  return user.id;
}

/** Creates several players at once, returning ids in the given order. */
export async function createUsers(names: string[]): Promise<string[]> {
  const ids: string[] = [];
  for (const name of names) {
    ids.push(await createUser(name));
  }
  return ids;
}

export async function createGameDay(playDate: LocalDate): Promise<string> {
  const gameDay = await prisma.gameDay.create({
    data: {
      playDate: fromLocalDate(playDate),
      respondDeadline: respondDeadlineFor(playDate),
    },
    select: { id: true },
  });
  return gameDay.id;
}

export async function addSignup(
  gameDayId: string,
  userId: string,
  arrivalSlot: number | null,
  attending = true,
): Promise<void> {
  await prisma.signup.create({
    data: { gameDayId, userId, attending, arrivalSlot },
  });
}

/**
 * Records a completed game day with a fixed set of pairings, for seeding the
 * history the matching engine reads.
 */
export async function seedPlayedWeek(
  playDate: LocalDate,
  pairs: Array<[string, string]>,
  bye?: string,
): Promise<string> {
  const gameDayId = await createGameDay(playDate);

  for (const [playerAId, playerBId] of pairs) {
    await prisma.match.create({
      data: { gameDayId, playerAId, playerBId, scheduledSlot: 1020 },
    });
  }
  if (bye) {
    await prisma.bye.create({ data: { gameDayId, userId: bye } });
  }

  await prisma.gameDay.update({
    where: { id: gameDayId },
    data: { status: 'matched', matchedAt: new Date() },
  });

  return gameDayId;
}

/** The opponent a player was given on a game day, or null. */
export async function opponentFor(
  gameDayId: string,
  userId: string,
): Promise<string | null> {
  const match = await prisma.match.findFirst({
    where: { gameDayId, OR: [{ playerAId: userId }, { playerBId: userId }] },
  });
  if (!match) return null;
  return match.playerAId === userId ? match.playerBId : match.playerAId;
}
