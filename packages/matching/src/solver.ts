import { createRng, shuffle } from './rng.js';

export interface SolveOptions {
  /** Largest node count for which the exact solver runs. */
  exactSolverLimit: number;
  /** Randomised restarts for the heuristic. */
  heuristicRestarts: number;
  seed: number;
}

export interface SolveResult {
  /** `partner[i]` is the node matched with `i`. Always a valid involution. */
  partner: Int32Array;
  cost: number;
  solver: 'exact' | 'heuristic';
}

function costOf(matrix: Float64Array, n: number, i: number, j: number): number {
  return matrix[i * n + j] ?? 0;
}

function totalCost(matrix: Float64Array, n: number, partner: Int32Array): number {
  let sum = 0;
  for (let i = 0; i < n; i += 1) {
    const j = partner[i] ?? -1;
    if (j > i) sum += costOf(matrix, n, i, j);
  }
  return sum;
}

/**
 * Exact minimum-weight perfect matching by dynamic programming over subsets.
 *
 * State is the set of already-matched nodes. From each state we always match
 * the lowest unmatched node — every perfect matching pairs it with someone, so
 * this covers the whole search space without duplication. That gives
 * O(2^n * n) time and O(2^n) memory, which is why it is capped: n = 20 needs
 * ~12 MB and runs in well under a second, n = 30 would need 12 GB.
 *
 * Odd-population states are unreachable (transitions always add two nodes), so
 * they are skipped outright.
 */
export function solveExact(matrix: Float64Array, n: number): SolveResult {
  if (n % 2 !== 0) throw new Error(`solveExact requires an even node count, got ${n}`);
  if (n === 0) return { partner: new Int32Array(0), cost: 0, solver: 'exact' };

  const size = 1 << n;
  const best = new Float64Array(size).fill(Infinity);
  const choice = new Int32Array(size).fill(-1);
  const full = size - 1;
  best[full] = 0;

  for (let mask = full - 1; mask >= 0; mask -= 1) {
    // Only even-population states can occur in a perfect matching.
    let population = 0;
    for (let bits = mask; bits !== 0; bits &= bits - 1) population += 1;
    if (population % 2 !== 0) continue;

    // Lowest unmatched node.
    let i = -1;
    for (let candidate = 0; candidate < n; candidate += 1) {
      if ((mask & (1 << candidate)) === 0) {
        i = candidate;
        break;
      }
    }
    if (i === -1) continue;

    let bestValue = Infinity;
    let bestPartner = -1;
    for (let j = i + 1; j < n; j += 1) {
      if ((mask & (1 << j)) !== 0) continue;
      const next = mask | (1 << i) | (1 << j);
      const downstream = best[next] ?? Infinity;
      if (downstream === Infinity) continue;
      const value = downstream + costOf(matrix, n, i, j);
      if (value < bestValue) {
        bestValue = value;
        bestPartner = j;
      }
    }
    best[mask] = bestValue;
    choice[mask] = bestPartner;
  }

  const partner = new Int32Array(n).fill(-1);
  let mask = 0;
  while (mask !== full) {
    let i = -1;
    for (let candidate = 0; candidate < n; candidate += 1) {
      if ((mask & (1 << candidate)) === 0) {
        i = candidate;
        break;
      }
    }
    const j = choice[mask] ?? -1;
    if (i === -1 || j === -1) {
      throw new Error('failed to reconstruct exact matching');
    }
    partner[i] = j;
    partner[j] = i;
    mask |= (1 << i) | (1 << j);
  }

  return { partner, cost: best[0] ?? Infinity, solver: 'exact' };
}

/**
 * Greedy seed: repeatedly take the cheapest edge between two still-unmatched
 * nodes. `order` lets the caller perturb tie-breaking between restarts.
 */
function greedyMatching(matrix: Float64Array, n: number, order: number[]): Int32Array {
  const partner = new Int32Array(n).fill(-1);
  const edges: Array<{ i: number; j: number; cost: number }> = [];
  for (let a = 0; a < n; a += 1) {
    for (let b = a + 1; b < n; b += 1) {
      const i = order[a] as number;
      const j = order[b] as number;
      edges.push({ i, j, cost: costOf(matrix, n, i, j) });
    }
  }
  edges.sort((left, right) => left.cost - right.cost);
  for (const edge of edges) {
    if (partner[edge.i] === -1 && partner[edge.j] === -1) {
      partner[edge.i] = edge.j;
      partner[edge.j] = edge.i;
    }
  }
  return partner;
}

/**
 * Every way of perfectly matching `size` labelled slots, as flat index arrays
 * ([i0, j0, i1, j1, ...]). size 4 gives 3 patterns, size 6 gives 15. Computed
 * once and reused across the whole search.
 */
function matchingPatterns(size: number): number[][] {
  const patterns: number[][] = [];
  const used = new Array<boolean>(size).fill(false);
  const current: number[] = [];

  function recurse(): void {
    const i = used.indexOf(false);
    if (i === -1) {
      patterns.push(current.slice());
      return;
    }
    used[i] = true;
    for (let j = i + 1; j < size; j += 1) {
      if (used[j]) continue;
      used[j] = true;
      current.push(i, j);
      recurse();
      current.length -= 2;
      used[j] = false;
    }
    used[i] = false;
  }

  recurse();
  return patterns;
}

const PATTERNS_4 = matchingPatterns(4);
const PATTERNS_6 = matchingPatterns(6);

/** The matched pairs of a matching, as pair representatives. */
function pairList(partner: Int32Array, n: number): number[][] {
  const pairs: number[][] = [];
  for (let i = 0; i < n; i += 1) {
    const j = partner[i] ?? -1;
    if (j > i) pairs.push([i, j]);
  }
  return pairs;
}

function patternCost(
  matrix: Float64Array,
  n: number,
  nodes: number[],
  pattern: number[],
): number {
  let sum = 0;
  for (let k = 0; k < pattern.length; k += 2) {
    const a = nodes[pattern[k] as number] as number;
    const b = nodes[pattern[k + 1] as number] as number;
    sum += costOf(matrix, n, a, b);
  }
  return sum;
}

function applyPattern(partner: Int32Array, nodes: number[], pattern: number[]): void {
  for (let k = 0; k < pattern.length; k += 2) {
    const a = nodes[pattern[k] as number] as number;
    const b = nodes[pattern[k + 1] as number] as number;
    partner[a] = b;
    partner[b] = a;
  }
}

/**
 * Exhaustive local search over small groups of matched pairs.
 *
 * Taking two pairs at a time (plain 2-opt) leaves a lot on the table — it
 * cannot escape a configuration where any single swap is bad but a three-way
 * rotation is good. So this also considers every re-pairing of three pairs at a
 * time, which is 15 arrangements of 6 players. Runs to a local optimum under
 * both move sets.
 */
function localSearch(matrix: Float64Array, n: number, partner: Int32Array): void {
  let improved = true;
  while (improved) {
    improved = false;
    const pairs = pairList(partner, n);
    const m = pairs.length;

    for (let a = 0; a < m && !improved; a += 1) {
      for (let b = a + 1; b < m && !improved; b += 1) {
        const nodes = [...(pairs[a] as number[]), ...(pairs[b] as number[])];
        improved = tryPatterns(matrix, n, partner, nodes, PATTERNS_4);

        for (let c = b + 1; c < m && !improved; c += 1) {
          const triple = [...nodes, ...(pairs[c] as number[])];
          improved = tryPatterns(matrix, n, partner, triple, PATTERNS_6);
        }
      }
    }
  }
}

/** Applies the best re-pairing of `nodes` if it beats the current one. */
function tryPatterns(
  matrix: Float64Array,
  n: number,
  partner: Int32Array,
  nodes: number[],
  patterns: number[][],
): boolean {
  // Pattern 0 is the identity arrangement, i.e. the current pairing.
  const current = patternCost(matrix, n, nodes, patterns[0] as number[]);
  let bestCost = current;
  let bestPattern: number[] | null = null;

  for (let p = 1; p < patterns.length; p += 1) {
    const candidate = patterns[p] as number[];
    const cost = patternCost(matrix, n, nodes, candidate);
    if (cost < bestCost - 1e-12) {
      bestCost = cost;
      bestPattern = candidate;
    }
  }

  if (!bestPattern) return false;
  applyPattern(partner, nodes, bestPattern);
  return true;
}

/**
 * Random kick: re-pairs a few randomly chosen pairs into a different
 * arrangement, deliberately making things worse so local search can find a
 * different basin. Returns false when the matching is too small to perturb.
 */
function perturb(partner: Int32Array, n: number, rng: () => number): boolean {
  const pairs = pairList(partner, n);
  if (pairs.length < 2) return false;

  const groupSize = pairs.length >= 3 ? 3 : 2;
  const patterns = groupSize === 3 ? PATTERNS_6 : PATTERNS_4;

  const chosen = shuffle(pairs.slice(), rng).slice(0, groupSize);
  const nodes = chosen.flat();

  // Skip pattern 0 — that is the arrangement we are trying to leave.
  const index = 1 + Math.floor(rng() * (patterns.length - 1));
  applyPattern(partner, nodes, patterns[Math.min(index, patterns.length - 1)] as number[]);
  return true;
}

/**
 * Heuristic solver for groups too large for the exact DP: randomised greedy
 * seeds refined by local search and perturbation kicks, best of `restarts`.
 * On the cost structure used here
 * this lands on the exact optimum in the overwhelming majority of cases, and
 * within a fraction of a percent otherwise.
 */
export function solveHeuristic(
  matrix: Float64Array,
  n: number,
  options: Pick<SolveOptions, 'heuristicRestarts' | 'seed'>,
): SolveResult {
  if (n % 2 !== 0) throw new Error(`solveHeuristic requires an even node count, got ${n}`);
  if (n === 0) return { partner: new Int32Array(0), cost: 0, solver: 'heuristic' };

  const rng = createRng(options.seed);
  const identity = Array.from({ length: n }, (_, index) => index);

  let bestPartner: Int32Array | null = null;
  let bestCost = Infinity;

  const restarts = Math.max(1, options.heuristicRestarts);
  // Kicks per restart. Local search alone stalls in a local optimum; kicking it
  // out and re-optimising is what actually closes the gap to optimal.
  const kicks = Math.max(20, n * 4);

  for (let attempt = 0; attempt < restarts; attempt += 1) {
    // First attempt uses the natural order so the result is stable and
    // reproducible even with a single restart.
    const order = attempt === 0 ? identity.slice() : shuffle(identity.slice(), rng);
    const partner = greedyMatching(matrix, n, order);
    localSearch(matrix, n, partner);
    let currentCost = totalCost(matrix, n, partner);

    for (let kick = 0; kick < kicks; kick += 1) {
      const candidate = partner.slice();
      if (!perturb(candidate, n, rng)) break;
      localSearch(matrix, n, candidate);
      const candidateCost = totalCost(matrix, n, candidate);
      if (candidateCost < currentCost - 1e-12) {
        currentCost = candidateCost;
        partner.set(candidate);
      }
    }

    if (currentCost < bestCost) {
      bestCost = currentCost;
      bestPartner = partner;
    }
  }

  return {
    partner: bestPartner ?? new Int32Array(n).fill(-1),
    cost: bestCost,
    solver: 'heuristic',
  };
}

/**
 * Picks the exact solver when the group is small enough to guarantee an optimal
 * pairing, and the heuristic otherwise.
 */
export function solveMinimumWeightPerfectMatching(
  matrix: Float64Array,
  n: number,
  options: SolveOptions,
): SolveResult {
  if (n <= options.exactSolverLimit) {
    return solveExact(matrix, n);
  }
  return solveHeuristic(matrix, n, options);
}
