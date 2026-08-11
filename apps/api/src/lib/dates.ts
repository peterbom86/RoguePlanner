import { assertLocalDate, type LocalDate } from '@rogueplanner/shared/time';

/**
 * Bridges Prisma's `@db.Date` columns and the "YYYY-MM-DD" strings used
 * everywhere else.
 *
 * A Postgres `date` comes back as a Date pinned to UTC midnight. Reading it
 * with any local-time getter would shift the day backwards for anyone west of
 * UTC, so both directions here go strictly through UTC.
 */
export function toLocalDate(value: Date): LocalDate {
  return value.toISOString().slice(0, 10);
}

export function fromLocalDate(value: LocalDate): Date {
  assertLocalDate(value);
  return new Date(`${value}T00:00:00.000Z`);
}
