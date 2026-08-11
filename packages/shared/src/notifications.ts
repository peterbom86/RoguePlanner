export const notificationTypes = [
  /** Monday: "are you in on Wednesday, and when do you arrive?" */
  'weekly-invite',
  /** Follow-up to those who have not answered yet. */
  'answer-reminder',
  /** Tuesday evening: who you are playing against. */
  'match-announcement',
] as const;

export type NotificationType = (typeof notificationTypes)[number];

/**
 * The contract between the push sender and the service worker. Kept in shared
 * so a change to the payload cannot drift out of sync between the two halves.
 */
export interface PushPayload {
  type: NotificationType;
  title: string;
  body: string;
  /** In-app path to open when the notification is tapped. */
  url: string;
  gameDayId: string;
  /**
   * Quick-reply buttons. Only some platforms render these — notably iOS Safari
   * does not — so a payload must always be usable without them.
   */
  actions?: Array<{ action: string; title: string }>;
  /**
   * Collapse key. Re-sending with the same tag replaces the earlier
   * notification instead of stacking a second one in the tray.
   */
  tag?: string;
}

/** Action ids understood by the service worker. */
export const notificationActions = {
  attend: 'attend',
  decline: 'decline',
} as const;
