import { fromZonedTime, formatInTimeZone } from 'date-fns-tz';
import { formatSlot } from './slots.js';

/**
 * Everything user-facing happens on the club's wall clock. Storing instants in
 * UTC and converting at the edges keeps the weekly schedule stable across the
 * March and October daylight-saving transitions — a job scheduled for "Monday
 * 08:00" must stay at 08:00 local all year.
 */
export const CLUB_TIMEZONE = 'Europe/Copenhagen';

/** ISO weekday numbers as returned by `Date.getUTCDay()`. */
export const Weekday = {
  Sunday: 0,
  Monday: 1,
  Tuesday: 2,
  Wednesday: 3,
  Thursday: 4,
  Friday: 5,
  Saturday: 6,
} as const;

export type WeekdayNumber = (typeof Weekday)[keyof typeof Weekday];

/**
 * A calendar date with no time or zone attached, as "YYYY-MM-DD". Game days are
 * dates, not instants — "Wednesday the 12th" does not shift with timezones.
 */
export type LocalDate = string;

const LOCAL_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

export function assertLocalDate(value: string): LocalDate {
  if (!LOCAL_DATE_PATTERN.test(value)) {
    throw new Error(`invalid local date: ${value}`);
  }
  return value;
}

/**
 * Parses a local date at UTC midnight. Used purely as a stable anchor for
 * calendar arithmetic — never as a real instant, so DST cannot interfere.
 */
function parseLocalDateAsUtc(date: LocalDate): Date {
  assertLocalDate(date);
  return new Date(`${date}T00:00:00.000Z`);
}

function formatUtcAsLocalDate(instant: Date): LocalDate {
  const iso = instant.toISOString();
  return iso.slice(0, 10);
}

/** Which calendar date it currently is in a given timezone. */
export function currentLocalDate(now: Date, timeZone: string = CLUB_TIMEZONE): LocalDate {
  return formatInTimeZone(now, timeZone, 'yyyy-MM-dd');
}

/** Day of week for a local date. */
export function weekdayOf(date: LocalDate): WeekdayNumber {
  return parseLocalDateAsUtc(date).getUTCDay() as WeekdayNumber;
}

export function addDays(date: LocalDate, days: number): LocalDate {
  const anchor = parseLocalDateAsUtc(date);
  anchor.setUTCDate(anchor.getUTCDate() + days);
  return formatUtcAsLocalDate(anchor);
}

/** Whole days from `from` to `to`; negative when `to` is earlier. */
export function daysBetween(from: LocalDate, to: LocalDate): number {
  const millis = parseLocalDateAsUtc(to).getTime() - parseLocalDateAsUtc(from).getTime();
  return Math.round(millis / 86_400_000);
}

/** Fractional weeks from `from` to `to`. Feeds the matching engine's recency decay. */
export function weeksBetween(from: LocalDate, to: LocalDate): number {
  return daysBetween(from, to) / 7;
}

/**
 * The next occurrence of `weekday`, counting today as a match. So asking for
 * Wednesday on a Wednesday returns that same day.
 */
export function nextWeekdayOnOrAfter(date: LocalDate, weekday: WeekdayNumber): LocalDate {
  const current = weekdayOf(date);
  const delta = (weekday - current + 7) % 7;
  return addDays(date, delta);
}

/**
 * The game day a Monday invitation refers to: the coming Wednesday. Run on a
 * Wednesday it returns that day; run on a Thursday it rolls forward a week,
 * which is what a late catch-up run should do.
 */
export function upcomingGameDate(
  now: Date,
  timeZone: string = CLUB_TIMEZONE,
  weekday: WeekdayNumber = Weekday.Wednesday,
): LocalDate {
  return nextWeekdayOnOrAfter(currentLocalDate(now, timeZone), weekday);
}

/**
 * Converts a wall-clock time on a local date into a real instant.
 * `wallTimeToInstant('2026-03-29', 150, 'Europe/Copenhagen')` correctly accounts
 * for the clocks jumping forward that morning.
 */
export function wallTimeToInstant(
  date: LocalDate,
  minutesSinceMidnight: number,
  timeZone: string = CLUB_TIMEZONE,
): Date {
  assertLocalDate(date);
  const days = Math.floor(minutesSinceMidnight / 1440);
  const withinDay = minutesSinceMidnight - days * 1440;
  const targetDate = days === 0 ? date : addDays(date, days);
  return fromZonedTime(`${targetDate}T${formatSlot(withinDay)}:00`, timeZone);
}

/** Formats an instant on the club's clock, e.g. for notification copy. */
export function formatInClubZone(
  instant: Date,
  pattern: string,
  timeZone: string = CLUB_TIMEZONE,
): string {
  return formatInTimeZone(instant, timeZone, pattern);
}
