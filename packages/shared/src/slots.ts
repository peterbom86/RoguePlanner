/**
 * Arrival times are modelled as discrete slots rather than free-form clock
 * times. One tap to answer, and the matching engine gets a clustered
 * distribution to work with instead of everyone landing on a slightly different
 * minute.
 *
 * A slot is stored as minutes since midnight in the club's local timezone.
 */
export interface SlotConfig {
  /** First selectable slot, in minutes since midnight. */
  startMinutes: number;
  /** Last selectable slot, inclusive. */
  endMinutes: number;
  /** Spacing between slots. */
  stepMinutes: number;
}

export const defaultSlotConfig: SlotConfig = {
  startMinutes: 16 * 60, // 16:00
  endMinutes: 20 * 60, // 20:00
  stepMinutes: 30,
};

/** All selectable slots for a config, ascending. */
export function buildSlots(config: SlotConfig = defaultSlotConfig): number[] {
  if (config.stepMinutes <= 0) {
    throw new Error('stepMinutes must be positive');
  }
  if (config.endMinutes < config.startMinutes) {
    throw new Error('endMinutes must not precede startMinutes');
  }

  const slots: number[] = [];
  for (
    let minutes = config.startMinutes;
    minutes <= config.endMinutes;
    minutes += config.stepMinutes
  ) {
    slots.push(minutes);
  }
  return slots;
}

/** Renders a slot as a 24-hour clock time, e.g. 1050 => "17:30". */
export function formatSlot(minutes: number): string {
  if (!Number.isFinite(minutes)) {
    throw new Error(`cannot format non-finite slot: ${minutes}`);
  }
  const normalised = ((Math.round(minutes) % 1440) + 1440) % 1440;
  const hours = Math.floor(normalised / 60);
  const mins = normalised % 60;
  return `${String(hours).padStart(2, '0')}:${String(mins).padStart(2, '0')}`;
}

/** Parses a "HH:MM" clock time into minutes since midnight. */
export function parseSlot(value: string): number {
  const match = /^(\d{1,2}):(\d{2})$/.exec(value.trim());
  if (!match) {
    throw new Error(`invalid slot format: ${value}`);
  }
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (hours > 23 || minutes > 59) {
    throw new Error(`slot out of range: ${value}`);
  }
  return hours * 60 + minutes;
}

/** Whether a stored value is one of the currently selectable slots. */
export function isValidSlot(minutes: number, config: SlotConfig = defaultSlotConfig): boolean {
  if (!Number.isInteger(minutes)) return false;
  if (minutes < config.startMinutes || minutes > config.endMinutes) return false;
  return (minutes - config.startMinutes) % config.stepMinutes === 0;
}
