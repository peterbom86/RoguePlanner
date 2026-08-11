import { CostModel } from './cost.js';
import { solveMinimumWeightPerfectMatching } from './solver.js';
import {
  defaultMatchingConfig,
  type Attendee,
  type MatchedPair,
  type MatchingConfig,
  type MatchingResult,
  type PastBye,
  type PastMeeting,
} from './types.js';

export interface MatchingInput {
  /** Everyone who said yes for this game day. */
  attendees: Attendee[];
  /** Meeting history, ideally limited to the last year or so. */
  pastMeetings?: PastMeeting[];
  /** Bye history, used to spread the sitting-out burden fairly. */
  pastByes?: PastBye[];
  config?: Partial<MatchingConfig>;
}

function validate(attendees: Attendee[]): void {
  const seen = new Set<string>();
  for (const attendee of attendees) {
    if (!attendee.id) {
      throw new Error('attendee is missing an id');
    }
    if (seen.has(attendee.id)) {
      throw new Error(`duplicate attendee id: ${attendee.id}`);
    }
    seen.add(attendee.id);
    if (!Number.isFinite(attendee.arrivalSlot)) {
      throw new Error(`attendee ${attendee.id} has a non-finite arrivalSlot`);
    }
  }
}

/**
 * Pairs everyone up for a game day.
 *
 * Two goals are traded off against each other: players should meet someone
 * arriving at roughly the same time, and preferably someone they have not
 * played against recently. Both are expressed as costs and a single
 * minimum-weight perfect matching is solved over the whole group — so the
 * result is the best *overall* set of pairs, not the result of pairing people
 * off one at a time and leaving the last two with whatever is left.
 *
 * With an odd number of attendees a virtual node joins the graph; whoever it
 * gets matched with sits the round out. Because that choice is part of the same
 * optimisation, the person benched is the one where it costs the group least —
 * biased towards players who have not recently had a bye.
 */
export function computeMatching(input: MatchingInput): MatchingResult {
  const config: MatchingConfig = { ...defaultMatchingConfig, ...input.config };
  const attendees = input.attendees;
  validate(attendees);

  const model = new CostModel(
    attendees,
    input.pastMeetings ?? [],
    input.pastByes ?? [],
    config,
  );

  const nodeCount = model.nodeCount;
  if (nodeCount === 0) {
    return {
      pairs: [],
      bye: null,
      totalCost: 0,
      pairsExceedingTimeLimit: 0,
      solver: 'exact',
      nodeCount: 0,
    };
  }

  const matrix = model.buildMatrix();
  const solution = solveMinimumWeightPerfectMatching(matrix, nodeCount, {
    exactSolverLimit: config.exactSolverLimit,
    heuristicRestarts: config.heuristicRestarts,
    seed: config.seed,
  });

  const pairs: MatchedPair[] = [];
  let bye: string | null = null;
  let totalCost = 0;
  let pairsExceedingTimeLimit = 0;

  for (let i = 0; i < nodeCount; i += 1) {
    const j = solution.partner[i] ?? -1;
    if (j <= i) continue;

    const meta = model.describePair(i, j);
    totalCost += meta.softCost;

    if (model.isByeNode(i) || model.isByeNode(j)) {
      const realIndex = model.isByeNode(i) ? j : i;
      bye = attendees[realIndex]?.id ?? null;
      continue;
    }

    const a = attendees[i];
    const b = attendees[j];
    if (!a || !b) continue;

    if (meta.exceedsTimeLimit) pairsExceedingTimeLimit += 1;

    // Present the earlier arriver first, purely for readable output.
    const [first, second] =
      a.arrivalSlot <= b.arrivalSlot ? ([a, b] as const) : ([b, a] as const);

    pairs.push({
      playerA: first.id,
      playerB: second.id,
      scheduledSlot: Math.max(a.arrivalSlot, b.arrivalSlot),
      arrivalSlotA: first.arrivalSlot,
      arrivalSlotB: second.arrivalSlot,
      timeDiffMinutes: meta.timeDiffMinutes,
      previousMeetings: meta.previousMeetings,
      cost: meta.softCost,
      exceedsTimeLimit: meta.exceedsTimeLimit,
    });
  }

  pairs.sort(
    (left, right) =>
      left.scheduledSlot - right.scheduledSlot || left.playerA.localeCompare(right.playerA),
  );

  return {
    pairs,
    bye,
    totalCost,
    pairsExceedingTimeLimit,
    solver: solution.solver,
    nodeCount,
  };
}
