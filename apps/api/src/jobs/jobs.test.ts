import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { prisma } from '../db.ts';
import {
  addSignup,
  createGameDay,
  createUser,
  createUsers,
  resetDatabase,
} from '../test/helpers.ts';
import { runAnswerReminder } from './answerReminder.ts';
import { runLockAndMatch } from './lockAndMatch.ts';
import { runWeeklyInvite } from './weeklyInvite.ts';

/**
 * These exercise the weekly rhythm against a real database. No push service is
 * involved: with no registered subscriptions, delivery is a no-op but the
 * notification log — which is what carries the idempotency guarantee — is
 * written exactly as in production.
 */

const MONDAY = new Date('2026-08-10T06:00:00Z'); // Monday 08:00 Copenhagen
const MONDAY_EVENING = new Date('2026-08-10T16:00:00Z');
const TUESDAY_MIDDAY = new Date('2026-08-11T10:00:00Z');
const TUESDAY_DEADLINE = new Date('2026-08-11T18:00:00Z');
const WEDNESDAY = '2026-08-12';

beforeEach(async () => {
  await resetDatabase();
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe('runWeeklyInvite', () => {
  it('opens the coming Wednesday and invites every active player', async () => {
    await createUsers(['Anders', 'Bo', 'Camilla']);

    const report = await runWeeklyInvite(MONDAY);

    const gameDay = await prisma.gameDay.findFirstOrThrow();
    expect(gameDay.playDate.toISOString().slice(0, 10)).toBe(WEDNESDAY);
    expect(gameDay.status).toBe('open');

    expect(report.recipients).toBe(3);
    const logs = await prisma.notificationLog.findMany({ where: { type: 'weekly-invite' } });
    expect(logs).toHaveLength(3);
  });

  it('leaves deactivated players out', async () => {
    await createUser('Active');
    await createUser('Departed', false);

    const report = await runWeeklyInvite(MONDAY);

    expect(report.recipients).toBe(1);
    expect(await prisma.notificationLog.count()).toBe(1);
  });

  it('does not invite anyone twice when re-run', async () => {
    await createUsers(['Anders', 'Bo']);

    await runWeeklyInvite(MONDAY);
    const second = await runWeeklyInvite(MONDAY);

    // Both recipients were recognised as already notified.
    expect(second.skipped).toBe(2);
    expect(await prisma.notificationLog.count()).toBe(2);
    expect(await prisma.gameDay.count()).toBe(1);
  });

  it('invites a player who joined after the first run', async () => {
    await createUser('Anders');
    await runWeeklyInvite(MONDAY);

    await createUser('Latecomer');
    const second = await runWeeklyInvite(MONDAY);

    expect(second.skipped).toBe(1);
    expect(await prisma.notificationLog.count()).toBe(2);
  });
});

describe('runAnswerReminder', () => {
  it('nudges only the players who have not answered', async () => {
    const [anders, bo, camilla] = await createUsers(['Anders', 'Bo', 'Camilla']);
    const gameDayId = await createGameDay(WEDNESDAY);

    await addSignup(gameDayId, anders!, 1020);
    await addSignup(gameDayId, bo!, null, false); // declined — still an answer

    const report = await runAnswerReminder(MONDAY_EVENING);

    expect(report?.recipients).toBe(1);
    const logs = await prisma.notificationLog.findMany({ where: { type: 'answer-reminder' } });
    expect(logs).toHaveLength(1);
    expect(logs[0]?.userId).toBe(camilla);
  });

  it('treats the Monday and Tuesday rounds as separate sends', async () => {
    await createUser('Anders');
    await createGameDay(WEDNESDAY);

    await runAnswerReminder(MONDAY_EVENING);
    const tuesday = await runAnswerReminder(TUESDAY_MIDDAY);

    expect(tuesday?.skipped).toBe(0);
    expect(await prisma.notificationLog.count()).toBe(2);
  });

  it('does not repeat a round that already ran', async () => {
    await createUser('Anders');
    await createGameDay(WEDNESDAY);

    await runAnswerReminder(MONDAY_EVENING);
    const again = await runAnswerReminder(new Date('2026-08-10T17:00:00Z'));

    expect(again?.skipped).toBe(1);
    expect(await prisma.notificationLog.count()).toBe(1);
  });

  it('stays quiet when there is no game day yet', async () => {
    await createUser('Anders');
    expect(await runAnswerReminder(MONDAY_EVENING)).toBeNull();
  });

  it('stays quiet once everyone has answered', async () => {
    const anders = await createUser('Anders');
    const gameDayId = await createGameDay(WEDNESDAY);
    await addSignup(gameDayId, anders, 1020);

    const report = await runAnswerReminder(MONDAY_EVENING);
    expect(report?.recipients).toBe(0);
    expect(await prisma.notificationLog.count()).toBe(0);
  });

  it('stays quiet after the deadline has passed', async () => {
    await createUser('Anders');
    await createGameDay(WEDNESDAY);

    expect(await runAnswerReminder(new Date('2026-08-11T18:00:01Z'))).toBeNull();
  });
});

describe('runLockAndMatch', () => {
  it('locks, matches and announces in one pass', async () => {
    const users = await createUsers(['Anders', 'Bo', 'Camilla', 'Dorte']);
    const gameDayId = await createGameDay(WEDNESDAY);
    for (const userId of users) {
      await addSignup(gameDayId, userId, 1020);
    }

    const result = await runLockAndMatch(TUESDAY_DEADLINE);

    expect(result?.gameDayId).toBe(gameDayId);
    expect(result?.pairs).toBe(2);
    expect(result?.bye).toBeNull();
    expect(result?.notified).toBe(4);

    const gameDay = await prisma.gameDay.findUniqueOrThrow({ where: { id: gameDayId } });
    expect(gameDay.status).toBe('matched');

    const announcements = await prisma.notificationLog.findMany({
      where: { type: 'match-announcement' },
    });
    expect(announcements).toHaveLength(4);
  });

  it('tells the benched player too', async () => {
    const users = await createUsers(['A', 'B', 'C']);
    const gameDayId = await createGameDay(WEDNESDAY);
    for (const userId of users) {
      await addSignup(gameDayId, userId, 1020);
    }

    const result = await runLockAndMatch(TUESDAY_DEADLINE);

    expect(result?.pairs).toBe(1);
    expect(result?.bye).not.toBeNull();
    // Two paired players plus the one sitting out.
    expect(result?.notified).toBe(3);
    expect(await prisma.notificationLog.count()).toBe(3);
  });

  it('does not announce twice when re-run', async () => {
    const users = await createUsers(['A', 'B', 'C', 'D']);
    const gameDayId = await createGameDay(WEDNESDAY);
    for (const userId of users) {
      await addSignup(gameDayId, userId, 1020);
    }

    await runLockAndMatch(TUESDAY_DEADLINE);
    const second = await runLockAndMatch(TUESDAY_DEADLINE);

    expect(second?.notified).toBe(0);
    expect(await prisma.notificationLog.count()).toBe(4);
    expect(await prisma.match.count()).toBe(2);
  });

  it('closes the day so late answers are refused', async () => {
    const users = await createUsers(['A', 'B']);
    const gameDayId = await createGameDay(WEDNESDAY);
    for (const userId of users) {
      await addSignup(gameDayId, userId, 1020);
    }

    await runLockAndMatch(TUESDAY_DEADLINE);

    const gameDay = await prisma.gameDay.findUniqueOrThrow({ where: { id: gameDayId } });
    expect(gameDay.status).not.toBe('open');
  });

  it('does nothing when no game day exists', async () => {
    expect(await runLockAndMatch(TUESDAY_DEADLINE)).toBeNull();
  });

  it('skips a cancelled game day', async () => {
    const gameDayId = await createGameDay(WEDNESDAY);
    await prisma.gameDay.update({ where: { id: gameDayId }, data: { status: 'cancelled' } });

    expect(await runLockAndMatch(TUESDAY_DEADLINE)).toBeNull();
  });

  it('handles a week nobody signed up for', async () => {
    await createUser('Anders');
    await createGameDay(WEDNESDAY);

    const result = await runLockAndMatch(TUESDAY_DEADLINE);

    expect(result?.pairs).toBe(0);
    expect(result?.notified).toBe(0);
  });
});

describe('the full weekly cycle', () => {
  it('runs from Monday invitation to Tuesday announcement', async () => {
    const users = await createUsers(['Anders', 'Bo', 'Camilla', 'Dorte', 'Erik']);

    // Monday: everyone is invited.
    await runWeeklyInvite(MONDAY);
    const gameDay = await prisma.gameDay.findFirstOrThrow();
    expect(await prisma.notificationLog.count({ where: { type: 'weekly-invite' } })).toBe(5);

    // Four answer, spread over two arrival times; one stays silent.
    await addSignup(gameDay.id, users[0]!, 1020);
    await addSignup(gameDay.id, users[1]!, 1020);
    await addSignup(gameDay.id, users[2]!, 1200);
    await addSignup(gameDay.id, users[3]!, 1200);

    // Monday evening: only the silent one is nudged.
    const nudge = await runAnswerReminder(MONDAY_EVENING);
    expect(nudge?.recipients).toBe(1);

    // Tuesday: pairs are formed by arrival time and everyone is told.
    const outcome = await runLockAndMatch(TUESDAY_DEADLINE);
    expect(outcome?.pairs).toBe(2);
    expect(outcome?.bye).toBeNull();
    expect(outcome?.notified).toBe(4);

    const matches = await prisma.match.findMany({ where: { gameDayId: gameDay.id } });
    expect(matches).toHaveLength(2);
    for (const match of matches) {
      // Nobody was paired across the two-hour gap.
      expect(match.scheduledSlot === 1020 || match.scheduledSlot === 1200).toBe(true);
    }

    // The silent player was never matched.
    const erikMatch = await prisma.match.findFirst({
      where: { OR: [{ playerAId: users[4]! }, { playerBId: users[4]! }] },
    });
    expect(erikMatch).toBeNull();
  });
});
