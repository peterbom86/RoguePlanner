import { describe, expect, it } from 'vitest';
import { computeMatching } from './match.js';
import type { Attendee, MatchingResult, PastMeeting } from './types.js';

function attendee(id: string, slot: number): Attendee {
  return { id, arrivalSlot: slot };
}

/** Every id that ended up in a pair, sorted. */
function pairedIds(result: MatchingResult): string[] {
  return result.pairs.flatMap((pair) => [pair.playerA, pair.playerB]).sort();
}

function opponentOf(result: MatchingResult, id: string): string | null {
  for (const pair of result.pairs) {
    if (pair.playerA === id) return pair.playerB;
    if (pair.playerB === id) return pair.playerA;
  }
  return null;
}

/** A canonical string for a whole matching, for comparing outcomes. */
function signature(result: MatchingResult): string {
  return result.pairs
    .map((pair) => [pair.playerA, pair.playerB].sort().join('-'))
    .sort()
    .join('|')
    .concat(`/bye:${result.bye ?? 'none'}`);
}

describe('computeMatching — structural guarantees', () => {
  it('returns nothing for an empty sign-up list', () => {
    const result = computeMatching({ attendees: [] });
    expect(result.pairs).toEqual([]);
    expect(result.bye).toBeNull();
    expect(result.nodeCount).toBe(0);
  });

  it('benches the lone attendee', () => {
    const result = computeMatching({ attendees: [attendee('solo', 1020)] });
    expect(result.pairs).toEqual([]);
    expect(result.bye).toBe('solo');
  });

  it('pairs everyone exactly once when the count is even', () => {
    const attendees = Array.from({ length: 12 }, (_, index) =>
      attendee(`p${index}`, 960 + (index % 4) * 30),
    );
    const result = computeMatching({ attendees });

    expect(result.pairs).toHaveLength(6);
    expect(result.bye).toBeNull();
    expect(pairedIds(result)).toEqual(attendees.map((a) => a.id).sort());
  });

  it('benches exactly one player when the count is odd', () => {
    const attendees = Array.from({ length: 9 }, (_, index) =>
      attendee(`p${index}`, 960 + (index % 3) * 30),
    );
    const result = computeMatching({ attendees });

    expect(result.pairs).toHaveLength(4);
    expect(result.bye).not.toBeNull();
    expect(pairedIds(result)).toHaveLength(8);
    expect(pairedIds(result)).not.toContain(result.bye);
  });

  it('never pairs a player with themselves', () => {
    const attendees = Array.from({ length: 16 }, (_, index) => attendee(`p${index}`, 1020));
    const result = computeMatching({ attendees });
    for (const pair of result.pairs) {
      expect(pair.playerA).not.toBe(pair.playerB);
    }
  });

  it('rejects duplicate attendees', () => {
    expect(() =>
      computeMatching({ attendees: [attendee('a', 1020), attendee('a', 1050)] }),
    ).toThrow(/duplicate attendee id/);
  });

  it('rejects a nonsensical arrival slot', () => {
    expect(() =>
      computeMatching({ attendees: [attendee('a', Number.NaN), attendee('b', 1020)] }),
    ).toThrow(/non-finite/);
  });

  it('schedules each pair at the later of the two arrival times', () => {
    const result = computeMatching({
      attendees: [attendee('early', 1020), attendee('late', 1050)],
    });
    const pair = result.pairs[0];
    expect(pair).toBeDefined();
    expect(pair?.scheduledSlot).toBe(1050);
    expect(pair?.timeDiffMinutes).toBe(30);
    // The earlier arriver is listed first.
    expect(pair?.playerA).toBe('early');
  });
});

describe('computeMatching — arrival time', () => {
  it('groups players by arrival time rather than mixing them', () => {
    const result = computeMatching({
      attendees: [
        attendee('early1', 960), // 16:00
        attendee('early2', 960),
        attendee('late1', 1200), // 20:00
        attendee('late2', 1200),
      ],
    });

    expect(opponentOf(result, 'early1')).toBe('early2');
    expect(opponentOf(result, 'late1')).toBe('late2');
    expect(result.pairsExceedingTimeLimit).toBe(0);
  });

  it('reports when the group leaves no choice but a wide time gap', () => {
    // Three at 16:00 and one at 20:00 — someone has to bridge the gap, or the
    // odd one out has to be benched. Either way the engine must not crash and
    // must report what it did.
    const result = computeMatching({
      attendees: [
        attendee('a', 960),
        attendee('b', 960),
        attendee('c', 960),
        attendee('d', 1200),
      ],
    });

    expect(result.pairs).toHaveLength(2);
    expect(result.pairsExceedingTimeLimit).toBe(1);
    expect(result.pairs.some((pair) => pair.exceedsTimeLimit)).toBe(true);
  });

  it('prefers benching over a wide time gap when the count is odd', () => {
    const result = computeMatching({
      attendees: [
        attendee('a', 960),
        attendee('b', 960),
        attendee('c', 960),
        attendee('d', 960),
        attendee('outlier', 1260), // 21:00, five hours from the pack
      ],
    });

    expect(result.bye).toBe('outlier');
    expect(result.pairsExceedingTimeLimit).toBe(0);
  });

  it('keeps every pair within the limit when a valid arrangement exists', () => {
    const attendees = [
      attendee('a', 960),
      attendee('b', 990),
      attendee('c', 1080),
      attendee('d', 1080),
      attendee('e', 1200),
      attendee('f', 1200),
    ];
    const result = computeMatching({ attendees });
    expect(result.pairsExceedingTimeLimit).toBe(0);
    for (const pair of result.pairs) {
      expect(pair.timeDiffMinutes).toBeLessThanOrEqual(60);
    }
  });
});

describe('computeMatching — mixing the pool', () => {
  it('splits up players who keep meeting each other', () => {
    // All four arrive together, so arrival time cannot break the tie. a/b and
    // c/d have played each other repeatedly and recently, so the only sensible
    // outcome is to cross the pairs over.
    const pastMeetings: PastMeeting[] = [];
    for (let week = 0; week < 6; week += 1) {
      pastMeetings.push({ playerA: 'a', playerB: 'b', weeksAgo: week });
      pastMeetings.push({ playerA: 'c', playerB: 'd', weeksAgo: week });
    }

    const result = computeMatching({
      attendees: [
        attendee('a', 1020),
        attendee('b', 1020),
        attendee('c', 1020),
        attendee('d', 1020),
      ],
      pastMeetings,
    });

    expect(opponentOf(result, 'a')).not.toBe('b');
    expect(opponentOf(result, 'c')).not.toBe('d');
  });

  it('lets a small time difference win over a stale rivalry', () => {
    // a played b a long time ago (barely counts) and c is half an hour away.
    // Pairing a with b costs almost nothing on history and nothing on time.
    const result = computeMatching({
      attendees: [
        attendee('a', 1020),
        attendee('b', 1020),
        attendee('c', 1080),
        attendee('d', 1080),
      ],
      pastMeetings: [{ playerA: 'a', playerB: 'b', weeksAgo: 52 }],
    });

    expect(opponentOf(result, 'a')).toBe('b');
    expect(opponentOf(result, 'c')).toBe('d');
  });

  it('optimises the whole group rather than pairing greedily', () => {
    // Greedy would seize the cheapest single edge (a-b, identical times, no
    // history) and strand c and d in a heavily-played rematch. The optimum
    // sacrifices a little on a-b to avoid that.
    const pastMeetings: PastMeeting[] = [];
    for (let week = 0; week < 10; week += 1) {
      pastMeetings.push({ playerA: 'c', playerB: 'd', weeksAgo: week * 0.5 });
    }

    const result = computeMatching({
      attendees: [
        attendee('a', 1020),
        attendee('b', 1020),
        attendee('c', 1020),
        attendee('d', 1020),
      ],
      pastMeetings,
    });

    expect(opponentOf(result, 'c')).not.toBe('d');
  });

  it('reports the previous meeting count on each pair', () => {
    const result = computeMatching({
      attendees: [attendee('a', 1020), attendee('b', 1020)],
      pastMeetings: [
        { playerA: 'a', playerB: 'b', weeksAgo: 2 },
        { playerA: 'a', playerB: 'b', weeksAgo: 9 },
      ],
    });
    expect(result.pairs[0]?.previousMeetings).toBe(2);
  });
});

describe('computeMatching — fair byes', () => {
  it('avoids benching someone who was benched recently', () => {
    const attendees = Array.from({ length: 5 }, (_, index) => attendee(`p${index}`, 1020));
    const result = computeMatching({
      attendees,
      pastByes: [{ playerId: 'p0', weeksAgo: 1 }],
    });
    expect(result.bye).not.toBe('p0');
  });

  it('rotates the bye towards whoever has sat out least', () => {
    const attendees = Array.from({ length: 5 }, (_, index) => attendee(`p${index}`, 1020));
    const result = computeMatching({
      attendees,
      pastByes: [
        { playerId: 'p0', weeksAgo: 1 },
        { playerId: 'p1', weeksAgo: 2 },
        { playerId: 'p2', weeksAgo: 3 },
        { playerId: 'p3', weeksAgo: 4 },
      ],
    });
    // p4 is the only one who has never been benched.
    expect(result.bye).toBe('p4');
  });
});

describe('computeMatching — reproducibility', () => {
  const attendees = Array.from({ length: 10 }, (_, index) =>
    attendee(`p${index}`, 960 + (index % 3) * 30),
  );

  it('produces identical output for identical input', () => {
    const first = computeMatching({ attendees, config: { seed: 4242 } });
    const second = computeMatching({ attendees, config: { seed: 4242 } });
    expect(signature(first)).toBe(signature(second));
    expect(first.totalCost).toBeCloseTo(second.totalCost, 12);
  });

  it('varies tied outcomes across seeds so the same people are not paired forever', () => {
    // Six identical players: arrival time and history give the solver nothing
    // to go on, so only the seeded tie-break decides. Different weeks (seeds)
    // must be able to produce different pairings.
    const identical = Array.from({ length: 6 }, (_, index) => attendee(`q${index}`, 1020));
    const outcomes = new Set<string>();
    for (let seed = 0; seed < 40; seed += 1) {
      outcomes.add(signature(computeMatching({ attendees: identical, config: { seed } })));
    }
    expect(outcomes.size).toBeGreaterThan(1);
  });

  it('uses the exact solver for normal group sizes', () => {
    const result = computeMatching({ attendees });
    expect(result.solver).toBe('exact');
    expect(result.nodeCount).toBe(10);
  });

  it('falls back to the heuristic for very large groups', () => {
    const many = Array.from({ length: 26 }, (_, index) =>
      attendee(`p${index}`, 960 + (index % 5) * 30),
    );
    const result = computeMatching({ attendees: many });
    expect(result.solver).toBe('heuristic');
    expect(result.pairs).toHaveLength(13);
    expect(pairedIds(result)).toHaveLength(26);
  });
});
