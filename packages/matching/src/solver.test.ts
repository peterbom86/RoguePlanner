import { describe, expect, it } from 'vitest';
import { createRng } from './rng.js';
import { solveExact, solveHeuristic } from './solver.js';

function randomMatrix(n: number, rng: () => number): Float64Array {
  const matrix = new Float64Array(n * n);
  for (let i = 0; i < n; i += 1) {
    for (let j = i + 1; j < n; j += 1) {
      const value = rng() * 100;
      matrix[i * n + j] = value;
      matrix[j * n + i] = value;
    }
  }
  return matrix;
}

/**
 * Independent reference implementation: exhaustively enumerates every perfect
 * matching. Exponential and only usable for tiny n, which is exactly what makes
 * it a trustworthy oracle for the DP.
 */
function bruteForceMinimum(matrix: Float64Array, n: number): number {
  const used = new Array<boolean>(n).fill(false);

  function recurse(matched: number): number {
    if (matched === n) return 0;
    const i = used.indexOf(false);
    used[i] = true;
    let best = Infinity;
    for (let j = i + 1; j < n; j += 1) {
      if (used[j]) continue;
      used[j] = true;
      const cost = (matrix[i * n + j] ?? 0) + recurse(matched + 2);
      if (cost < best) best = cost;
      used[j] = false;
    }
    used[i] = false;
    return best;
  }

  return recurse(0);
}

function expectValidPerfectMatching(partner: Int32Array, n: number): void {
  expect(partner.length).toBe(n);
  for (let i = 0; i < n; i += 1) {
    const j = partner[i] as number;
    expect(j).toBeGreaterThanOrEqual(0);
    expect(j).toBeLessThan(n);
    expect(j).not.toBe(i);
    // Matching must be symmetric — an involution with no fixed points.
    expect(partner[j]).toBe(i);
  }
}

function costOfMatching(matrix: Float64Array, n: number, partner: Int32Array): number {
  let sum = 0;
  for (let i = 0; i < n; i += 1) {
    const j = partner[i] as number;
    if (j > i) sum += matrix[i * n + j] ?? 0;
  }
  return sum;
}

describe('solveExact', () => {
  it('handles the empty graph', () => {
    const result = solveExact(new Float64Array(0), 0);
    expect(result.cost).toBe(0);
    expect(result.partner.length).toBe(0);
  });

  it('pairs the only two nodes', () => {
    const matrix = new Float64Array([0, 7, 7, 0]);
    const result = solveExact(matrix, 2);
    expect(result.cost).toBeCloseTo(7);
    expect(Array.from(result.partner)).toEqual([1, 0]);
  });

  it('rejects an odd node count', () => {
    expect(() => solveExact(new Float64Array(9), 3)).toThrow(/even node count/);
  });

  it('finds the true optimum for every small random instance', () => {
    const rng = createRng(20260811);
    for (const n of [2, 4, 6, 8]) {
      for (let trial = 0; trial < 30; trial += 1) {
        const matrix = randomMatrix(n, rng);
        const result = solveExact(matrix, n);
        expectValidPerfectMatching(result.partner, n);
        // The reported cost must match the matching that was actually returned.
        expect(costOfMatching(matrix, n, result.partner)).toBeCloseTo(result.cost, 9);
        // ...and that matching must be optimal.
        expect(result.cost).toBeCloseTo(bruteForceMinimum(matrix, n), 9);
      }
    }
  });

  it('is not fooled by a greedy trap', () => {
    // The globally cheapest single edge (0-1 at cost 1) forces the remaining
    // two nodes into a very expensive pair. A greedy algorithm takes the bait;
    // the optimum avoids it.
    const n = 4;
    const matrix = new Float64Array(n * n);
    const set = (i: number, j: number, value: number) => {
      matrix[i * n + j] = value;
      matrix[j * n + i] = value;
    };
    set(0, 1, 1);
    set(2, 3, 100);
    set(0, 2, 5);
    set(1, 3, 5);
    set(0, 3, 5);
    set(1, 2, 5);

    const result = solveExact(matrix, n);
    expect(result.cost).toBeCloseTo(10);
    expect(result.partner[0]).not.toBe(1);
  });

  // The timeout is the assertion: 20 nodes is the configured exact-solver limit
  // and must stay comfortably fast, since it runs inside the Tuesday job.
  it('scales to a full-size group within the exact limit', { timeout: 15000 }, () => {
    const rng = createRng(7);
    const n = 20;
    const matrix = randomMatrix(n, rng);
    const result = solveExact(matrix, n);

    expectValidPerfectMatching(result.partner, n);
    expect(costOfMatching(matrix, n, result.partner)).toBeCloseTo(result.cost, 9);
  });
});

describe('solveHeuristic', () => {
  it('always returns a valid perfect matching', () => {
    const rng = createRng(99);
    for (const n of [2, 4, 10, 22, 30]) {
      const matrix = randomMatrix(n, rng);
      const result = solveHeuristic(matrix, n, { heuristicRestarts: 20, seed: 5 });
      expectValidPerfectMatching(result.partner, n);
      expect(costOfMatching(matrix, n, result.partner)).toBeCloseTo(result.cost, 9);
    }
  });

  it('is deterministic for a given seed', () => {
    const matrix = randomMatrix(18, createRng(3));
    const first = solveHeuristic(matrix, 18, { heuristicRestarts: 15, seed: 42 });
    const second = solveHeuristic(matrix, 18, { heuristicRestarts: 15, seed: 42 });
    expect(Array.from(first.partner)).toEqual(Array.from(second.partner));
  });

  it('stays close to the exact optimum on realistic group sizes', () => {
    const rng = createRng(1234);
    const n = 14;
    let optimalHits = 0;
    const trials = 15;

    for (let trial = 0; trial < trials; trial += 1) {
      const matrix = randomMatrix(n, rng);
      const exact = solveExact(matrix, n);
      const heuristic = solveHeuristic(matrix, n, {
        heuristicRestarts: 40,
        seed: 1000 + trial,
      });

      // Never better than optimal, and never meaningfully worse.
      expect(heuristic.cost).toBeGreaterThanOrEqual(exact.cost - 1e-9);
      expect(heuristic.cost).toBeLessThanOrEqual(exact.cost * 1.005 + 1e-9);
      if (Math.abs(heuristic.cost - exact.cost) < 1e-9) optimalHits += 1;
    }

    // Uniformly random weights are the hardest case for this local search — the
    // real cost structure is far more clustered by arrival time. Measured over
    // 100 random instances at n = 12..20 it hits the optimum every time, so
    // allowing a single miss here is already generous.
    expect(optimalHits).toBeGreaterThanOrEqual(trials - 1);
  });
});
