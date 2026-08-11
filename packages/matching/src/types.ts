/**
 * A player who has confirmed attendance for a given game day.
 */
export interface Attendee {
  /** Stable user id. Used as the identity in the returned pairs. */
  id: string;
  /**
   * Planned arrival time, expressed as minutes since midnight in the club's
   * local timezone (e.g. 17:30 => 1050). Slots are normally 30 minutes apart,
   * but the engine works with any integer minute value.
   */
  arrivalSlot: number;
}

/**
 * One historical meeting between two players. Order of the two ids is
 * irrelevant — the engine normalises it.
 */
export interface PastMeeting {
  playerA: string;
  playerB: string;
  /**
   * How long ago the meeting happened, in weeks. May be fractional. Recent
   * meetings are penalised more heavily than old ones, so that the pool keeps
   * mixing without permanently forbidding a rematch.
   */
  weeksAgo: number;
}

/**
 * One historical occasion where a player had to sit out because the number of
 * attendees was odd.
 */
export interface PastBye {
  playerId: string;
  weeksAgo: number;
}

export interface MatchingConfig {
  /** Multiplier on the (normalised) arrival-time difference term. */
  timeWeight: number;
  /** Multiplier on the (saturated) shared-history term. */
  historyWeight: number;
  /** Multiplier on the (saturated) previous-byes term. */
  byeWeight: number;
  /**
   * Arrival-time difference above which a pairing is considered to violate the
   * "roughly the same time" requirement. Such pairings are not forbidden — that
   * could make the problem infeasible — but they carry `hardPenalty` so the
   * solver only reaches for them when there is no alternative.
   */
  hardMaxTimeDiffMinutes: number;
  hardPenalty: number;
  /**
   * Divisor that turns a minute difference into a 0..1-ish cost. With 120, a
   * 30-minute gap costs 0.25 and a 60-minute gap costs 0.5.
   */
  softSpreadMinutes: number;
  /** Half-life for decaying the influence of a past meeting. */
  historyHalfLifeWeeks: number;
  /**
   * Number of recency-weighted meetings at which the history term reaches 0.5.
   * The term saturates towards 1 but stays strictly monotonic, so "played 8
   * times" always ranks worse than "played 6 times".
   */
  historyNormalisation: number;
  byeHalfLifeWeeks: number;
  byeNormalisation: number;
  /**
   * Largest node count (attendees, plus one virtual node when the count is odd)
   * for which the exact dynamic-programming solver is used. Above this the
   * engine falls back to a seeded heuristic.
   */
  exactSolverLimit: number;
  /** Number of randomised restarts for the heuristic solver. */
  heuristicRestarts: number;
  /**
   * Seed for deterministic tie-breaking. Pass something derived from the game
   * day (e.g. the date) so that equally good matchings vary between weeks
   * instead of always favouring the same players.
   */
  seed: number;
}

export const defaultMatchingConfig: MatchingConfig = {
  timeWeight: 1,
  historyWeight: 1,
  byeWeight: 1,
  hardMaxTimeDiffMinutes: 60,
  hardPenalty: 1000,
  softSpreadMinutes: 120,
  historyHalfLifeWeeks: 8,
  historyNormalisation: 2,
  byeHalfLifeWeeks: 8,
  byeNormalisation: 1,
  exactSolverLimit: 20,
  heuristicRestarts: 40,
  seed: 1,
};

export interface MatchedPair {
  playerA: string;
  playerB: string;
  /**
   * When the pair should actually play: the later of the two arrival slots, so
   * that both players are present.
   */
  scheduledSlot: number;
  arrivalSlotA: number;
  arrivalSlotB: number;
  timeDiffMinutes: number;
  /** Raw number of previous meetings between the two, for display purposes. */
  previousMeetings: number;
  /** The pair's contribution to the objective. */
  cost: number;
  /** True when the pair had to be joined across `hardMaxTimeDiffMinutes`. */
  exceedsTimeLimit: boolean;
}

export interface MatchingResult {
  pairs: MatchedPair[];
  /** The player sitting this round out, when the attendee count is odd. */
  bye: string | null;
  /** Objective value of the chosen matching, excluding hard penalties. */
  totalCost: number;
  /** How many pairs had to break the arrival-time limit. */
  pairsExceedingTimeLimit: number;
  solver: 'exact' | 'heuristic';
  /** Node count handed to the solver, including the virtual bye node. */
  nodeCount: number;
}
