import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { prisma } from '../db.ts';
import {
  addSignup,
  createGameDay,
  createUsers,
  opponentFor,
  resetDatabase,
  seedPlayedWeek,
} from '../test/helpers.ts';
import { ALGO_VERSION, runMatchingForGameDay } from './matching.ts';

/**
 * Integration tests against a real Postgres. They cover what the pure engine
 * tests cannot: that the right rows are written, that a re-run does not disturb
 * an announced result, and that the derived tallies stay correct.
 */

const WEDNESDAY = '2026-08-12';

beforeEach(async () => {
  await resetDatabase();
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe('runMatchingForGameDay', () => {
  it('pairs attendees and records the result', async () => {
    const [a, b, c, d] = await createUsers(['Anders', 'Bo', 'Camilla', 'Dorte']);
    const gameDayId = await createGameDay(WEDNESDAY);

    await addSignup(gameDayId, a!, 1020);
    await addSignup(gameDayId, b!, 1020);
    await addSignup(gameDayId, c!, 1200);
    await addSignup(gameDayId, d!, 1200);

    const { result, alreadyMatched } = await runMatchingForGameDay(gameDayId);

    expect(alreadyMatched).toBe(false);
    expect(result.pairs).toHaveLength(2);
    expect(result.bye).toBeNull();

    const matches = await prisma.match.findMany({ where: { gameDayId } });
    expect(matches).toHaveLength(2);

    // Arrival time drives the pairing: the 17:00 pair and the 20:00 pair.
    expect(await opponentFor(gameDayId, a!)).toBe(b);
    expect(await opponentFor(gameDayId, c!)).toBe(d);

    const gameDay = await prisma.gameDay.findUniqueOrThrow({ where: { id: gameDayId } });
    expect(gameDay.status).toBe('matched');
    expect(gameDay.matchedAt).not.toBeNull();
  });

  it('ignores players who declined or never answered', async () => {
    const [a, b, c, d] = await createUsers(['A', 'B', 'C', 'D']);
    const gameDayId = await createGameDay(WEDNESDAY);

    await addSignup(gameDayId, a!, 1020);
    await addSignup(gameDayId, b!, 1020);
    await addSignup(gameDayId, c!, null, false); // said no
    // d never answered

    const { result } = await runMatchingForGameDay(gameDayId);

    expect(result.pairs).toHaveLength(1);
    expect(result.bye).toBeNull();
    expect(await opponentFor(gameDayId, c!)).toBeNull();
    expect(await opponentFor(gameDayId, d!)).toBeNull();
  });

  it('excludes deactivated players even if they answered', async () => {
    const [a, b] = await createUsers(['A', 'B']);
    const gameDayId = await createGameDay(WEDNESDAY);

    await addSignup(gameDayId, a!, 1020);
    await addSignup(gameDayId, b!, 1020);
    await prisma.user.update({ where: { id: b! }, data: { active: false } });

    const { result } = await runMatchingForGameDay(gameDayId);

    // Only one eligible attendee left, so they sit out rather than get paired.
    expect(result.pairs).toHaveLength(0);
    expect(result.bye).toBe(a);
  });

  it('records a bye when the count is odd', async () => {
    const users = await createUsers(['A', 'B', 'C', 'D', 'E']);
    const gameDayId = await createGameDay(WEDNESDAY);
    for (const userId of users) {
      await addSignup(gameDayId, userId, 1020);
    }

    const { result } = await runMatchingForGameDay(gameDayId);

    expect(result.pairs).toHaveLength(2);
    expect(result.bye).not.toBeNull();

    const byes = await prisma.bye.findMany({ where: { gameDayId } });
    expect(byes).toHaveLength(1);
    expect(byes[0]?.userId).toBe(result.bye);
  });

  it('writes a reproducible audit record', async () => {
    const [a, b] = await createUsers(['A', 'B']);
    const gameDayId = await createGameDay(WEDNESDAY);
    await addSignup(gameDayId, a!, 1020);
    await addSignup(gameDayId, b!, 1050);

    const { runId } = await runMatchingForGameDay(gameDayId);

    const run = await prisma.matchingRun.findUniqueOrThrow({ where: { id: runId } });
    expect(run.algoVersion).toBe(ALGO_VERSION);
    expect(run.attendees).toBe(2);
    expect(run.pairs).toBe(1);
    expect(run.solver).toBe('exact');
    expect(run.pairsExceedingTimeLimit).toBe(0);
    // The seed is derived from the play date, so the run can be replayed.
    expect(run.seed).toBeTypeOf('number');
    expect(run.config).toMatchObject({ playDate: WEDNESDAY });
  });

  it('handles a week where nobody signed up', async () => {
    const gameDayId = await createGameDay(WEDNESDAY);

    const { result } = await runMatchingForGameDay(gameDayId);

    expect(result.pairs).toHaveLength(0);
    expect(result.bye).toBeNull();
    const gameDay = await prisma.gameDay.findUniqueOrThrow({ where: { id: gameDayId } });
    expect(gameDay.status).toBe('matched');
  });
});

describe('runMatchingForGameDay — idempotency', () => {
  it('does not reshuffle an already-matched game day', async () => {
    const users = await createUsers(['A', 'B', 'C', 'D', 'E', 'F']);
    const gameDayId = await createGameDay(WEDNESDAY);
    for (const userId of users) {
      await addSignup(gameDayId, userId, 1020);
    }

    const first = await runMatchingForGameDay(gameDayId);
    const firstPairs = (
      await prisma.match.findMany({ where: { gameDayId }, orderBy: { playerAId: 'asc' } })
    ).map((match) => `${match.playerAId}-${match.playerBId}`);

    const second = await runMatchingForGameDay(gameDayId);

    expect(second.alreadyMatched).toBe(true);
    expect(first.alreadyMatched).toBe(false);

    const secondPairs = (
      await prisma.match.findMany({ where: { gameDayId }, orderBy: { playerAId: 'asc' } })
    ).map((match) => `${match.playerAId}-${match.playerBId}`);

    // The pairs people were told about must survive a re-run untouched.
    expect(secondPairs).toEqual(firstPairs);
    expect(secondPairs).toHaveLength(3);
  });

  it('reports the same pairs through the reconstructed result', async () => {
    const [a, b] = await createUsers(['A', 'B']);
    const gameDayId = await createGameDay(WEDNESDAY);
    await addSignup(gameDayId, a!, 1020);
    await addSignup(gameDayId, b!, 1050);

    await runMatchingForGameDay(gameDayId);
    const { result } = await runMatchingForGameDay(gameDayId);

    expect(result.pairs).toHaveLength(1);
    expect(result.pairs[0]?.scheduledSlot).toBe(1050);
    expect(result.pairs[0]?.timeDiffMinutes).toBe(30);
    expect(result.solver).toBe('exact');
  });

  it('replaces pairs on a forced re-run without duplicating them', async () => {
    const users = await createUsers(['A', 'B', 'C', 'D']);
    const gameDayId = await createGameDay(WEDNESDAY);
    for (const userId of users) {
      await addSignup(gameDayId, userId, 1020);
    }

    await runMatchingForGameDay(gameDayId);
    await runMatchingForGameDay(gameDayId, { force: true });

    const matches = await prisma.match.findMany({ where: { gameDayId } });
    expect(matches).toHaveLength(2);

    const runs = await prisma.matchingRun.findMany({ where: { gameDayId } });
    expect(runs).toHaveLength(2);
  });
});

describe('runMatchingForGameDay — history and tallies', () => {
  it('avoids rematching players who met recently', async () => {
    const [a, b, c, d] = await createUsers(['A', 'B', 'C', 'D']);

    // A vs B and C vs D for the previous three weeks.
    await seedPlayedWeek('2026-08-05', [[a!, b!], [c!, d!]]);
    await seedPlayedWeek('2026-07-29', [[a!, b!], [c!, d!]]);
    await seedPlayedWeek('2026-07-22', [[a!, b!], [c!, d!]]);

    const gameDayId = await createGameDay(WEDNESDAY);
    for (const userId of [a!, b!, c!, d!]) {
      await addSignup(gameDayId, userId, 1020);
    }

    await runMatchingForGameDay(gameDayId);

    // Everyone arrives together, so history is the only signal — the pairs
    // must cross over.
    expect(await opponentFor(gameDayId, a!)).not.toBe(b);
    expect(await opponentFor(gameDayId, c!)).not.toBe(d);
  });

  it('spreads byes rather than benching the same player again', async () => {
    const users = await createUsers(['A', 'B', 'C', 'D', 'E']);
    const [a, b, c, d] = users;

    // Last week had the same five players, with A sitting out.
    await seedPlayedWeek('2026-08-05', [[b!, c!], [d!, users[4]!]], a!);

    const gameDayId = await createGameDay(WEDNESDAY);
    for (const userId of users) {
      await addSignup(gameDayId, userId, 1020);
    }

    const { result } = await runMatchingForGameDay(gameDayId);

    expect(result.bye).not.toBe(a);
  });

  it('keeps the head-to-head tally correct across a forced re-run', async () => {
    const [a, b] = await createUsers(['A', 'B']);
    const gameDayId = await createGameDay(WEDNESDAY);
    await addSignup(gameDayId, a!, 1020);
    await addSignup(gameDayId, b!, 1020);

    await runMatchingForGameDay(gameDayId);
    await runMatchingForGameDay(gameDayId, { force: true });
    await runMatchingForGameDay(gameDayId, { force: true });

    const stats = await prisma.pairStat.findMany();
    expect(stats).toHaveLength(1);
    // Three runs, but they have only actually played once — the tally is
    // recomputed from the match table rather than incremented.
    expect(stats[0]?.timesPlayed).toBe(1);
  });

  it('accumulates the tally across genuinely separate weeks', async () => {
    const [a, b] = await createUsers(['A', 'B']);

    for (const playDate of ['2026-07-29', '2026-08-05']) {
      const previous = await createGameDay(playDate);
      await addSignup(previous, a!, 1020);
      await addSignup(previous, b!, 1020);
      await runMatchingForGameDay(previous);
    }

    const stats = await prisma.pairStat.findMany();
    expect(stats).toHaveLength(1);
    expect(stats[0]?.timesPlayed).toBe(2);
    expect(stats[0]?.lastPlayedOn?.toISOString().slice(0, 10)).toBe('2026-08-05');
  });

  it('normalises the tally so a pair has one row regardless of side', async () => {
    const [a, b] = await createUsers(['A', 'B']);
    const gameDayId = await createGameDay(WEDNESDAY);
    // Deliberately arrive in an order that puts the higher id first.
    await addSignup(gameDayId, a!, 1050);
    await addSignup(gameDayId, b!, 1020);

    await runMatchingForGameDay(gameDayId);

    const stats = await prisma.pairStat.findMany();
    expect(stats).toHaveLength(1);
    const [smaller, larger] = a! < b! ? [a!, b!] : [b!, a!];
    expect(stats[0]?.playerAId).toBe(smaller);
    expect(stats[0]?.playerBId).toBe(larger);
  });
});
