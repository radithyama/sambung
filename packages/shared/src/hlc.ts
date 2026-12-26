/**
 * Hybrid logical clock.
 *
 * Timestamps are fixed-width strings, so comparing two of them with `<` gives
 * the causal order: wall time first, then a counter, then the device id.
 */
export type HlcTimestamp = string;

const WALL_DIGITS = 15;
const COUNTER_DIGITS = 4;
const MAX_COUNTER = 0xffff;

export const HLC_PATTERN = /^\d{15}-[0-9a-f]{4}-[0-9a-f-]{36}$/;

interface HlcParts {
  wall: number;
  counter: number;
}

export function formatHlc(wall: number, counter: number, nodeId: string): HlcTimestamp {
  const wallPart = String(wall).padStart(WALL_DIGITS, '0');
  const counterPart = counter.toString(16).padStart(COUNTER_DIGITS, '0');
  return `${wallPart}-${counterPart}-${nodeId}`;
}

export function parseHlc(timestamp: HlcTimestamp): HlcParts {
  return {
    wall: Number(timestamp.slice(0, WALL_DIGITS)),
    counter: Number.parseInt(
      timestamp.slice(WALL_DIGITS + 1, WALL_DIGITS + 1 + COUNTER_DIGITS),
      16,
    ),
  };
}

export class HybridClock {
  private wall = 0;
  private counter = 0;

  constructor(
    private readonly nodeId: string,
    private readonly now: () => number = Date.now,
  ) {}

  /** Returns a timestamp later than every one this clock has issued or observed. */
  tick(): HlcTimestamp {
    this.advanceTo(this.now(), -1);
    if (this.counter >= MAX_COUNTER) {
      this.wall += 1;
      this.counter = 0;
    } else {
      this.counter += 1;
    }
    return formatHlc(this.wall, this.counter, this.nodeId);
  }

  /** Records a timestamp from elsewhere, so later local edits sort after it. */
  observe(timestamp: HlcTimestamp): void {
    const { wall, counter } = parseHlc(timestamp);
    this.advanceTo(wall, counter);
  }

  private advanceTo(wall: number, counter: number): void {
    if (wall > this.wall) {
      this.wall = wall;
      this.counter = counter;
    } else if (wall === this.wall && counter > this.counter) {
      this.counter = counter;
    }
  }
}
