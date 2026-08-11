import { describe, expect, it } from 'vitest';
import {
  CLUB_TIMEZONE,
  Weekday,
  addDays,
  currentLocalDate,
  daysBetween,
  formatInClubZone,
  nextWeekdayOnOrAfter,
  upcomingGameDate,
  wallTimeToInstant,
  weekdayOf,
  weeksBetween,
} from './time.js';

describe('local date arithmetic', () => {
  it('adds days across a month boundary', () => {
    expect(addDays('2026-01-30', 3)).toBe('2026-02-02');
  });

  it('adds days across a year boundary', () => {
    expect(addDays('2026-12-30', 5)).toBe('2027-01-04');
  });

  it('handles leap years', () => {
    expect(addDays('2028-02-28', 1)).toBe('2028-02-29');
    expect(addDays('2026-02-28', 1)).toBe('2026-03-01');
  });

  it('subtracts days', () => {
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28');
  });

  it('is unaffected by the spring daylight-saving change', () => {
    // Denmark springs forward on 2026-03-29. Naive local-time arithmetic would
    // land back on the 29th here because that day is only 23 hours long.
    expect(addDays('2026-03-29', 1)).toBe('2026-03-30');
    expect(daysBetween('2026-03-28', '2026-03-30')).toBe(2);
  });

  it('is unaffected by the autumn daylight-saving change', () => {
    // 2026-10-25 is 25 hours long in Denmark.
    expect(addDays('2026-10-25', 1)).toBe('2026-10-26');
    expect(daysBetween('2026-10-24', '2026-10-26')).toBe(2);
  });

  it('measures fractional weeks for recency decay', () => {
    expect(weeksBetween('2026-08-05', '2026-08-12')).toBe(1);
    expect(weeksBetween('2026-08-05', '2026-08-19')).toBe(2);
    expect(weeksBetween('2026-08-12', '2026-08-05')).toBe(-1);
  });

  it('rejects malformed dates', () => {
    expect(() => addDays('12-08-2026', 1)).toThrow(/invalid local date/);
    expect(() => weekdayOf('2026-8-1')).toThrow(/invalid local date/);
  });
});

describe('weekday resolution', () => {
  it('identifies weekdays correctly', () => {
    // 2026-08-12 is a Wednesday.
    expect(weekdayOf('2026-08-12')).toBe(Weekday.Wednesday);
    expect(weekdayOf('2026-08-10')).toBe(Weekday.Monday);
    expect(weekdayOf('2026-08-16')).toBe(Weekday.Sunday);
  });

  it('finds the coming Wednesday from a Monday', () => {
    expect(nextWeekdayOnOrAfter('2026-08-10', Weekday.Wednesday)).toBe('2026-08-12');
  });

  it('treats the day itself as the next occurrence', () => {
    expect(nextWeekdayOnOrAfter('2026-08-12', Weekday.Wednesday)).toBe('2026-08-12');
  });

  it('rolls forward a full week when the day has passed', () => {
    // Thursday the 13th -> the following Wednesday, not the day before.
    expect(nextWeekdayOnOrAfter('2026-08-13', Weekday.Wednesday)).toBe('2026-08-19');
  });
});

describe('upcomingGameDate', () => {
  it('resolves the coming Wednesday from a Monday morning invitation', () => {
    // Monday 2026-08-10, 08:00 in Copenhagen = 06:00 UTC (summer time).
    const monday = new Date('2026-08-10T06:00:00Z');
    expect(upcomingGameDate(monday)).toBe('2026-08-12');
  });

  it('uses the club timezone, not UTC, to decide what day it is', () => {
    // 22:30 UTC on Tuesday is already Wednesday 00:30 in Copenhagen, so the
    // upcoming game day is that same Wednesday.
    const lateTuesday = new Date('2026-08-11T22:30:00Z');
    expect(currentLocalDate(lateTuesday)).toBe('2026-08-12');
    expect(upcomingGameDate(lateTuesday)).toBe('2026-08-12');
  });
});

describe('wallTimeToInstant', () => {
  it('converts summer-time wall clock to UTC', () => {
    // Copenhagen is UTC+2 in August.
    const instant = wallTimeToInstant('2026-08-10', 8 * 60);
    expect(instant.toISOString()).toBe('2026-08-10T06:00:00.000Z');
  });

  it('converts winter-time wall clock to UTC', () => {
    // Copenhagen is UTC+1 in January.
    const instant = wallTimeToInstant('2026-01-12', 8 * 60);
    expect(instant.toISOString()).toBe('2026-01-12T07:00:00.000Z');
  });

  it('keeps the Tuesday deadline at 20:00 local on both sides of a DST change', () => {
    const summer = wallTimeToInstant('2026-08-11', 20 * 60);
    const winter = wallTimeToInstant('2026-11-10', 20 * 60);

    expect(formatInClubZone(summer, 'HH:mm')).toBe('20:00');
    expect(formatInClubZone(winter, 'HH:mm')).toBe('20:00');
    // Same wall-clock time, different UTC offsets — this is the whole point.
    expect(summer.toISOString()).toBe('2026-08-11T18:00:00.000Z');
    expect(winter.toISOString()).toBe('2026-11-10T19:00:00.000Z');
  });

  it('handles the day the clocks go forward', () => {
    // 2026-03-29: 02:00 local jumps to 03:00. A 20:00 deadline is unaffected
    // but the offset for the day has changed to +2.
    const instant = wallTimeToInstant('2026-03-29', 20 * 60);
    expect(formatInClubZone(instant, 'HH:mm')).toBe('20:00');
    expect(instant.toISOString()).toBe('2026-03-29T18:00:00.000Z');
  });

  it('rolls over into the following day when given more than 24 hours', () => {
    const instant = wallTimeToInstant('2026-08-10', 25 * 60);
    expect(formatInClubZone(instant, 'yyyy-MM-dd HH:mm')).toBe('2026-08-11 01:00');
  });

  it('uses the club timezone by default', () => {
    const instant = wallTimeToInstant('2026-08-10', 12 * 60, CLUB_TIMEZONE);
    expect(instant.toISOString()).toBe('2026-08-10T10:00:00.000Z');
  });
});
