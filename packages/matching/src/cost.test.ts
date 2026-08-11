import { describe, expect, it } from 'vitest';
import { CostModel, decay, saturate } from './cost.js';
import { defaultMatchingConfig, type MatchingConfig } from './types.js';

const config: MatchingConfig = { ...defaultMatchingConfig };

describe('saturate', () => {
  it('maps nothing to zero and stays below one', () => {
    expect(saturate(0, 2)).toBe(0);
    expect(saturate(1000, 2)).toBeLessThan(1);
    expect(saturate(1000, 2)).toBeGreaterThan(0.99);
  });

  it('reaches one half at the normalisation point', () => {
    expect(saturate(2, 2)).toBeCloseTo(0.5);
  });

  it('remains strictly monotonic so more meetings always cost more', () => {
    let previous = -1;
    for (const weight of [0, 0.5, 1, 2, 4, 8, 16, 32, 64]) {
      const value = saturate(weight, 2);
      expect(value).toBeGreaterThan(previous);
      previous = value;
    }
  });
});

describe('decay', () => {
  it('counts a meeting today in full', () => {
    expect(decay(0, 8)).toBe(1);
  });

  it('halves at the half-life', () => {
    expect(decay(8, 8)).toBeCloseTo(0.5);
    expect(decay(16, 8)).toBeCloseTo(0.25);
  });

  it('treats negative ages as today rather than amplifying them', () => {
    expect(decay(-5, 8)).toBe(1);
  });
});

describe('CostModel', () => {
  const attendees = [
    { id: 'a', arrivalSlot: 1020 }, // 17:00
    { id: 'b', arrivalSlot: 1020 },
    { id: 'c', arrivalSlot: 1050 }, // 17:30
    { id: 'd', arrivalSlot: 1200 }, // 20:00
  ];

  it('has no virtual bye node for an even group', () => {
    const model = new CostModel(attendees, [], [], config);
    expect(model.virtualByeIndex).toBeNull();
    expect(model.nodeCount).toBe(4);
  });

  it('adds a virtual bye node for an odd group', () => {
    const model = new CostModel(attendees.slice(0, 3), [], [], config);
    expect(model.virtualByeIndex).toBe(3);
    expect(model.nodeCount).toBe(4);
  });

  it('prefers players arriving at the same time', () => {
    const model = new CostModel(attendees, [], [], config);
    const sameTime = model.describePair(0, 1);
    const halfHourApart = model.describePair(0, 2);

    expect(sameTime.timeDiffMinutes).toBe(0);
    expect(halfHourApart.timeDiffMinutes).toBe(30);
    expect(sameTime.softCost).toBeLessThan(halfHourApart.softCost);
  });

  it('applies the hard penalty beyond the arrival-time limit', () => {
    const model = new CostModel(attendees, [], [], config);
    const withinLimit = model.describePair(0, 2); // 30 minutes apart
    const beyondLimit = model.describePair(0, 3); // 180 minutes apart

    expect(withinLimit.exceedsTimeLimit).toBe(false);
    expect(beyondLimit.exceedsTimeLimit).toBe(true);
    expect(beyondLimit.cost).toBeGreaterThan(config.hardPenalty);
    // The soft cost stays penalty-free so reporting can show the real figure.
    expect(beyondLimit.softCost).toBeLessThan(config.hardPenalty);
  });

  it('penalises recent opponents more than long-ago ones', () => {
    const model = new CostModel(
      attendees,
      [
        { playerA: 'a', playerB: 'b', weeksAgo: 0 },
        { playerA: 'a', playerB: 'c', weeksAgo: 40 },
      ],
      [],
      config,
    );

    // a-b and a-c differ in arrival time, so compare the history term directly.
    expect(model.weightedMeetings('a', 'b')).toBeGreaterThan(model.weightedMeetings('a', 'c'));
    expect(model.meetingCount('a', 'b')).toBe(1);
    expect(model.meetingCount('a', 'd')).toBe(0);
  });

  it('accumulates repeated meetings regardless of id order', () => {
    const model = new CostModel(
      attendees,
      [
        { playerA: 'a', playerB: 'b', weeksAgo: 0 },
        { playerA: 'b', playerB: 'a', weeksAgo: 0 },
      ],
      [],
      config,
    );
    expect(model.meetingCount('a', 'b')).toBe(2);
    expect(model.weightedMeetings('b', 'a')).toBeCloseTo(2);
  });

  it('makes a recently benched player expensive to bench again', () => {
    const model = new CostModel(
      attendees.slice(0, 3),
      [],
      [{ playerId: 'a', weeksAgo: 1 }],
      config,
    );
    expect(model.byeCost(0)).toBeGreaterThan(model.byeCost(1));
  });

  it('builds a symmetric matrix with a zero diagonal', () => {
    const model = new CostModel(attendees, [], [], config);
    const matrix = model.buildMatrix();
    const n = model.nodeCount;
    for (let i = 0; i < n; i += 1) {
      expect(matrix[i * n + i]).toBe(0);
      for (let j = 0; j < n; j += 1) {
        expect(matrix[i * n + j]).toBe(matrix[j * n + i]);
      }
    }
  });
});
