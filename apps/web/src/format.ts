/** Danish-language formatting helpers for the UI. */

/**
 * Formats a "YYYY-MM-DD" game date, e.g. "onsdag den 12. august".
 *
 * Parsed and formatted in UTC deliberately: the value is a calendar date, and
 * interpreting it in the viewer's timezone would shift it a day for anyone west
 * of Greenwich.
 */
export function formatPlayDate(playDate: string): string {
  const date = new Date(`${playDate}T00:00:00Z`);
  return new Intl.DateTimeFormat('da-DK', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    timeZone: 'UTC',
  }).format(date);
}

/** Short form, e.g. "12. aug". */
export function formatShortDate(playDate: string): string {
  const date = new Date(`${playDate}T00:00:00Z`);
  return new Intl.DateTimeFormat('da-DK', {
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
  }).format(date);
}

/**
 * A deadline as "tirsdag 20.00".
 *
 * Rendered in the club's timezone rather than the viewer's: the whole group
 * talks about "tirsdag kl. 20", and someone answering from a holiday abroad
 * should see the same deadline as everyone else, not a shifted one.
 */
export function formatDeadline(isoInstant: string, timeZone: string): string {
  const date = new Date(isoInstant);
  return new Intl.DateTimeFormat('da-DK', {
    weekday: 'long',
    hour: '2-digit',
    minute: '2-digit',
    timeZone,
  }).format(date);
}

/** How many previous meetings, in words. */
export function describeMeetings(count: number): string {
  if (count === 0) return 'I har ikke mødt hinanden før';
  if (count === 1) return 'I har mødt hinanden én gang før';
  return `I har mødt hinanden ${count} gange før`;
}
