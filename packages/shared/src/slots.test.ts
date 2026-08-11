import { describe, expect, it } from 'vitest';
import {
  buildSlots,
  defaultSlotConfig,
  formatSlot,
  isValidSlot,
  parseSlot,
} from './slots.js';

describe('buildSlots', () => {
  it('produces the default 16:00-20:00 half-hour grid', () => {
    const slots = buildSlots();
    expect(slots.map(formatSlot)).toEqual([
      '16:00',
      '16:30',
      '17:00',
      '17:30',
      '18:00',
      '18:30',
      '19:00',
      '19:30',
      '20:00',
    ]);
  });

  it('includes the end slot', () => {
    const slots = buildSlots({ startMinutes: 600, endMinutes: 660, stepMinutes: 30 });
    expect(slots).toEqual([600, 630, 660]);
  });

  it('handles a single-slot range', () => {
    expect(buildSlots({ startMinutes: 600, endMinutes: 600, stepMinutes: 30 })).toEqual([600]);
  });

  it('rejects a non-positive step', () => {
    expect(() => buildSlots({ startMinutes: 600, endMinutes: 660, stepMinutes: 0 })).toThrow(
      /stepMinutes/,
    );
  });

  it('rejects an inverted range', () => {
    expect(() => buildSlots({ startMinutes: 660, endMinutes: 600, stepMinutes: 30 })).toThrow(
      /endMinutes/,
    );
  });
});

describe('formatSlot', () => {
  it('pads to a 24-hour clock', () => {
    expect(formatSlot(0)).toBe('00:00');
    expect(formatSlot(540)).toBe('09:00');
    expect(formatSlot(1050)).toBe('17:30');
    expect(formatSlot(1439)).toBe('23:59');
  });

  it('wraps past midnight', () => {
    expect(formatSlot(1500)).toBe('01:00');
  });

  it('rejects nonsense', () => {
    expect(() => formatSlot(Number.NaN)).toThrow(/non-finite/);
  });
});

describe('parseSlot', () => {
  it('round-trips with formatSlot', () => {
    for (const minutes of buildSlots()) {
      expect(parseSlot(formatSlot(minutes))).toBe(minutes);
    }
  });

  it('accepts a single-digit hour', () => {
    expect(parseSlot('9:05')).toBe(545);
  });

  it('tolerates surrounding whitespace', () => {
    expect(parseSlot('  17:30 ')).toBe(1050);
  });

  it('rejects malformed input', () => {
    expect(() => parseSlot('1730')).toThrow(/invalid slot format/);
    expect(() => parseSlot('17:5')).toThrow(/invalid slot format/);
    expect(() => parseSlot('25:00')).toThrow(/out of range/);
    expect(() => parseSlot('17:60')).toThrow(/out of range/);
  });
});

describe('isValidSlot', () => {
  it('accepts every generated slot', () => {
    for (const minutes of buildSlots()) {
      expect(isValidSlot(minutes)).toBe(true);
    }
  });

  it('rejects times outside the window', () => {
    expect(isValidSlot(defaultSlotConfig.startMinutes - 30)).toBe(false);
    expect(isValidSlot(defaultSlotConfig.endMinutes + 30)).toBe(false);
  });

  it('rejects times off the grid', () => {
    expect(isValidSlot(1035)).toBe(false); // 17:15
  });

  it('rejects non-integers', () => {
    expect(isValidSlot(1020.5)).toBe(false);
  });
});
