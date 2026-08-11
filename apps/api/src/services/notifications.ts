import { formatSlot, notificationActions, type PushPayload } from '@rogueplanner/shared';
import { formatInClubZone, type LocalDate } from '@rogueplanner/shared/time';
import { env } from '../env.ts';
import { fromLocalDate } from '../lib/dates.ts';

/**
 * Notification copy. Danish, because the players are.
 *
 * Every payload has to make sense without its action buttons: iOS Safari
 * renders none, so "tap to answer" must always be a valid instruction.
 */

function danishDate(playDate: LocalDate): string {
  // e.g. "onsdag den 12. august"
  return formatInClubZone(fromLocalDate(playDate), "EEEE 'den' d. MMMM", env.CLUB_TIMEZONE);
}

export function weeklyInvitePayload(gameDayId: string, playDate: LocalDate): PushPayload {
  return {
    type: 'weekly-invite',
    title: 'Spiller du onsdag?',
    body: `Sig til om du er med ${danishDate(playDate)} — og hvornår du møder op.`,
    url: '/',
    gameDayId,
    actions: [
      { action: notificationActions.attend, title: 'Ja' },
      { action: notificationActions.decline, title: 'Nej' },
    ],
    // One invitation per game day in the tray, never a stack of them.
    tag: `invite-${gameDayId}`,
  };
}

export function answerReminderPayload(gameDayId: string, deadline: Date): PushPayload {
  const time = formatInClubZone(deadline, 'HH:mm', env.CLUB_TIMEZONE);
  return {
    type: 'answer-reminder',
    title: 'Du mangler at svare',
    body: `Svar inden i morgen kl. ${time}, så er du med i lodtrækningen.`,
    url: '/',
    gameDayId,
    actions: [
      { action: notificationActions.attend, title: 'Ja' },
      { action: notificationActions.decline, title: 'Nej' },
    ],
    tag: `reminder-${gameDayId}`,
  };
}

export function matchAnnouncementPayload(
  gameDayId: string,
  opponentName: string,
  scheduledSlot: number,
  previousMeetings: number,
): PushPayload {
  const time = formatSlot(scheduledSlot);
  const history =
    previousMeetings === 0
      ? 'I har ikke mødt hinanden før.'
      : previousMeetings === 1
        ? 'I har mødt hinanden én gang før.'
        : `I har mødt hinanden ${previousMeetings} gange før.`;

  return {
    type: 'match-announcement',
    title: `Du møder ${opponentName} kl. ${time}`,
    body: history,
    url: '/',
    gameDayId,
    tag: `match-${gameDayId}`,
  };
}

export function byeAnnouncementPayload(gameDayId: string, playDate: LocalDate): PushPayload {
  return {
    type: 'match-announcement',
    title: 'Du sidder over onsdag',
    body: `Der var et ulige antal tilmeldte ${danishDate(playDate)}. Du er først i køen næste gang.`,
    url: '/',
    gameDayId,
    tag: `match-${gameDayId}`,
  };
}

