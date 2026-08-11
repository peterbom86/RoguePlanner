export { computeMatching, type MatchingInput } from './match.js';
export { CostModel, decay, saturate, type PairMeta } from './cost.js';
export {
  solveExact,
  solveHeuristic,
  solveMinimumWeightPerfectMatching,
  type SolveOptions,
  type SolveResult,
} from './solver.js';
export { createRng, hashString, shuffle } from './rng.js';
export {
  defaultMatchingConfig,
  type Attendee,
  type MatchedPair,
  type MatchingConfig,
  type MatchingResult,
  type PastBye,
  type PastMeeting,
} from './types.js';
