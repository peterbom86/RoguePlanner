import type { GameDayStatus } from './schemas.js';

/** The minimum a player needs to know about another player. */
export interface PlayerSummary {
  id: string;
  name: string;
  image: string | null;
}

export interface MeDto {
  id: string;
  name: string;
  email: string;
  image: string | null;
  /** Whether at least one live push subscription is registered. */
  pushEnabled: boolean;
  createdAt: string;
}

export interface OwnSignupDto {
  attending: boolean;
  arrivalSlot: number | null;
  respondedAt: string;
}

export interface MatchDto {
  id: string;
  opponent: PlayerSummary;
  /** Minutes since midnight, club timezone. */
  scheduledSlot: number;
  /** How many times these two have met before this game day. */
  previousMeetings: number;
}

export interface GameDayDto {
  id: string;
  /** "YYYY-MM-DD" in the club's timezone. */
  playDate: string;
  status: GameDayStatus;
  /** ISO instant after which answers are no longer accepted. */
  respondDeadline: string;
  /** Selectable arrival slots, minutes since midnight. */
  slots: number[];
  ownSignup: OwnSignupDto | null;
  attendingCount: number;
  respondedCount: number;
  /** Populated once the day has been matched. */
  ownMatch: MatchDto | null;
  /** True when the player was the one sitting this round out. */
  ownBye: boolean;
}

export interface HistoryEntryDto {
  gameDayId: string;
  playDate: string;
  /** Null when the player sat out or did not attend. */
  opponent: PlayerSummary | null;
  bye: boolean;
  scheduledSlot: number | null;
}

export interface OpponentTallyDto {
  opponent: PlayerSummary;
  timesPlayed: number;
  lastPlayedOn: string | null;
}
