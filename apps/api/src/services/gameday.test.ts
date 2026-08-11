import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { prisma } from '../db.ts';
import { addSignup, createGameDay, createUser, resetDatabase } from '../test/helpers.ts';
import {
  buildGameDayDto,
  currentGameDayId,
  ensureGameDay,
  gameDateFor,
  InvalidSlotError,
  respondDeadlineFor,
  saveSignup,
  SignupClosedError,
} from './gameday.ts';
import { runMatchingForGameDay } from './matching.ts';

const WEDNESDAY = '2026-08-12';

beforeEach(async () => {
  await resetDatabase();
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe('respondDeadlineFor', () => {
  it('falls on the Tuesday evening before the game day', () => {
    const deadline = respondDeadlineFor(WEDNESDAY);
    // Tuesday 2026-08-11 at 20:00 Copenhagen = 18:00 UTC in summer.
    expect(deadline.toISOString()).toBe('2026-08-11T18:00:00.000Z');
  });
});

describe('gameDateFor', () => {
  it('resolves the coming Wednesday', () => {
    expect(gameDateFor(new Date('2026-08-10T06:00:00Z'))).toBe('2026-08-12');
    expect(gameDateFor(new Date('2026-08-11T18:00:00Z'))).toBe('2026-08-12');
  });
});

describe('ensureGameDay', () => {
  it('creates a game day with the right deadline', async () => {
    const created = await ensureGameDay(WEDNESDAY);
    expect(created.created).toBe(true);
    expect(created.status).toBe('open');
    expect(created.respondDeadline.toISOString()).toBe('2026-08-11T18:00:00.000Z');
  });

  it('is idempotent, so the Monday job can safely re-run', async () => {
    const first = await ensureGameDay(WEDNESDAY);
    const second = await ensureGameDay(WEDNESDAY);

    expect(second.created).toBe(false);
    expect(second.id).toBe(first.id);
    expect(await prisma.gameDay.count()).toBe(1);
  });

  it('survives two workers racing for the same date', async () => {
    // Both calls run before either has committed — the unique constraint on
    // playDate decides, and the loser reads the winner's row.
    const [first, second] = await Promise.all([
      ensureGameDay(WEDNESDAY),
      ensureGameDay(WEDNESDAY),
    ]);

    expect(first.id).toBe(second.id);
    expect(await prisma.gameDay.count()).toBe(1);
  });
});

describe('saveSignup', () => {
  const beforeDeadline = new Date('2026-08-10T10:00:00Z');

  it('stores an attending answer with its slot', async () => {
    const userId = await createUser('Anders');
    const gameDayId = await createGameDay(WEDNESDAY);

    await saveSignup(gameDayId, userId, { attending: true, arrivalSlot: 1020 }, 'app', beforeDeadline);

    const signup = await prisma.signup.findFirstOrThrow({ where: { gameDayId, userId } });
    expect(signup.attending).toBe(true);
    expect(signup.arrivalSlot).toBe(1020);
    expect(signup.source).toBe('app');
  });

  it('clears the slot when someone declines', async () => {
    const userId = await createUser('Anders');
    const gameDayId = await createGameDay(WEDNESDAY);

    await saveSignup(gameDayId, userId, { attending: true, arrivalSlot: 1020 }, 'app', beforeDeadline);
    await saveSignup(
      gameDayId,
      userId,
      { attending: false, arrivalSlot: null },
      'notification',
      beforeDeadline,
    );

    const signup = await prisma.signup.findFirstOrThrow({ where: { gameDayId, userId } });
    expect(signup.attending).toBe(false);
    expect(signup.arrivalSlot).toBeNull();
    expect(signup.source).toBe('notification');
  });

  it('updates rather than duplicates when answering twice', async () => {
    const userId = await createUser('Anders');
    const gameDayId = await createGameDay(WEDNESDAY);

    await saveSignup(gameDayId, userId, { attending: true, arrivalSlot: 1020 }, 'app', beforeDeadline);
    await saveSignup(gameDayId, userId, { attending: true, arrivalSlot: 1140 }, 'app', beforeDeadline);

    const signups = await prisma.signup.findMany({ where: { gameDayId, userId } });
    expect(signups).toHaveLength(1);
    expect(signups[0]?.arrivalSlot).toBe(1140);
  });

  it('rejects a slot that is not on the offered grid', async () => {
    const userId = await createUser('Anders');
    const gameDayId = await createGameDay(WEDNESDAY);

    await expect(
      saveSignup(gameDayId, userId, { attending: true, arrivalSlot: 1035 }, 'app', beforeDeadline),
    ).rejects.toThrow(InvalidSlotError);
  });

  it('rejects attending without a time', async () => {
    const userId = await createUser('Anders');
    const gameDayId = await createGameDay(WEDNESDAY);

    await expect(
      saveSignup(gameDayId, userId, { attending: true, arrivalSlot: null }, 'app', beforeDeadline),
    ).rejects.toThrow(InvalidSlotError);
  });

  it('refuses answers after the deadline', async () => {
    const userId = await createUser('Anders');
    const gameDayId = await createGameDay(WEDNESDAY);
    const afterDeadline = new Date('2026-08-11T18:00:01Z');

    await expect(
      saveSignup(gameDayId, userId, { attending: true, arrivalSlot: 1020 }, 'app', afterDeadline),
    ).rejects.toThrow(SignupClosedError);
  });

  it('refuses answers once the game day is locked', async () => {
    const userId = await createUser('Anders');
    const gameDayId = await createGameDay(WEDNESDAY);
    await prisma.gameDay.update({ where: { id: gameDayId }, data: { status: 'locked' } });

    await expect(
      saveSignup(gameDayId, userId, { attending: true, arrivalSlot: 1020 }, 'app', beforeDeadline),
    ).rejects.toThrow(SignupClosedError);
  });

  it('refuses an unknown game day', async () => {
    const userId = await createUser('Anders');
    await expect(
      saveSignup('does-not-exist', userId, { attending: true, arrivalSlot: 1020 }, 'app'),
    ).rejects.toThrow(SignupClosedError);
  });
});

describe('currentGameDayId', () => {
  it('returns null before any game day exists', async () => {
    expect(await currentGameDayId(new Date('2026-08-10T06:00:00Z'))).toBeNull();
  });

  it('prefers the upcoming game day', async () => {
    const past = await createGameDay('2026-08-05');
    const upcoming = await createGameDay(WEDNESDAY);

    const current = await currentGameDayId(new Date('2026-08-10T06:00:00Z'));
    expect(current).toBe(upcoming);
    expect(current).not.toBe(past);
  });

  it('falls back to the most recent one when nothing is upcoming', async () => {
    await createGameDay('2026-07-29');
    const latest = await createGameDay('2026-08-05');

    // Two weeks later, with no new game day created yet.
    const current = await currentGameDayId(new Date('2026-08-20T06:00:00Z'));
    expect(current).toBe(latest);
  });
});

describe('buildGameDayDto', () => {
  it('reflects the player’s own answer and the group totals', async () => {
    const [anders, bo, camilla] = [
      await createUser('Anders'),
      await createUser('Bo'),
      await createUser('Camilla'),
    ];
    const gameDayId = await createGameDay(WEDNESDAY);

    await addSignup(gameDayId, anders, 1020);
    await addSignup(gameDayId, bo, 1020);
    await addSignup(gameDayId, camilla, null, false);

    const dto = await buildGameDayDto(gameDayId, anders);

    expect(dto?.playDate).toBe(WEDNESDAY);
    expect(dto?.status).toBe('open');
    expect(dto?.ownSignup?.attending).toBe(true);
    expect(dto?.ownSignup?.arrivalSlot).toBe(1020);
    expect(dto?.attendingCount).toBe(2);
    expect(dto?.respondedCount).toBe(3);
    expect(dto?.ownMatch).toBeNull();
    expect(dto?.ownBye).toBe(false);
    expect(dto?.slots).toContain(1020);
  });

  it('shows no answer for someone who has not replied', async () => {
    const userId = await createUser('Anders');
    const gameDayId = await createGameDay(WEDNESDAY);

    const dto = await buildGameDayDto(gameDayId, userId);
    expect(dto?.ownSignup).toBeNull();
    expect(dto?.respondedCount).toBe(0);
  });

  it('exposes the opponent once the day is matched', async () => {
    const anders = await createUser('Anders');
    const bo = await createUser('Bo');
    const gameDayId = await createGameDay(WEDNESDAY);

    await addSignup(gameDayId, anders, 1020);
    await addSignup(gameDayId, bo, 1050);
    await runMatchingForGameDay(gameDayId);

    const dto = await buildGameDayDto(gameDayId, anders);

    expect(dto?.status).toBe('matched');
    expect(dto?.ownMatch?.opponent.name).toBe('Bo');
    expect(dto?.ownMatch?.scheduledSlot).toBe(1050);
    expect(dto?.ownMatch?.previousMeetings).toBe(0);
    expect(dto?.ownBye).toBe(false);
  });

  it('tells the benched player they are sitting out', async () => {
    const solo = await createUser('Solo');
    const gameDayId = await createGameDay(WEDNESDAY);
    await addSignup(gameDayId, solo, 1020);

    await runMatchingForGameDay(gameDayId);
    const dto = await buildGameDayDto(gameDayId, solo);

    expect(dto?.ownBye).toBe(true);
    expect(dto?.ownMatch).toBeNull();
  });

  it('returns null for an unknown game day', async () => {
    const userId = await createUser('Anders');
    expect(await buildGameDayDto('nope', userId)).toBeNull();
  });
});
