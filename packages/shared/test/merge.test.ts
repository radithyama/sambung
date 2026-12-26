import { describe, expect, it } from 'vitest';
import {
  createRegisters,
  editRegisters,
  HLC_PATTERN,
  HybridClock,
  mergeRegisters,
  type TaskRegisters,
} from '../src/index.js';

const NODE_A = '00000000-0000-4000-8000-00000000000a';
const NODE_B = '00000000-0000-4000-8000-00000000000b';
const base = {
  title: 'Send report',
  assigneeId: null,
  dueDate: null,
  status: 'open' as const,
  deleted: false,
};

/** Small seeded generator, so a failing case can be replayed. */
function random(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state * 1_664_525 + 1_013_904_223) % 4_294_967_296;
    return state / 4_294_967_296;
  };
}

describe('HybridClock', () => {
  it('always moves forward, even when the system clock goes back', () => {
    const times = [1000, 900, 900, 2000];
    const clock = new HybridClock(NODE_A, () => times.shift()!);
    const issued = [clock.tick(), clock.tick(), clock.tick(), clock.tick()];
    expect([...issued].sort()).toEqual(issued);
    expect(new Set(issued).size).toBe(4);
    issued.forEach((timestamp) => expect(timestamp).toMatch(HLC_PATTERN));
  });

  it('issues later timestamps than any it has observed', () => {
    const ahead = new HybridClock(NODE_B, () => 5000).tick();
    const clock = new HybridClock(NODE_A, () => 1000);
    clock.observe(ahead);
    expect(clock.tick() > ahead).toBe(true);
  });
});

describe('task merging', () => {
  it('keeps both edits when two people change different fields', () => {
    const start = createRegisters(base, new HybridClock(NODE_A, () => 1).tick());
    const a = editRegisters(
      start,
      { title: 'Send Q1 report' },
      new HybridClock(NODE_A, () => 10).tick(),
    );
    const b = editRegisters(
      start,
      { dueDate: '2027-01-08' },
      new HybridClock(NODE_B, () => 10).tick(),
    );
    const merged = mergeRegisters(a, b);
    expect(merged.title.value).toBe('Send Q1 report');
    expect(merged.dueDate.value).toBe('2027-01-08');
  });

  it('does not stamp fields that were left unchanged', () => {
    const start = createRegisters(base, new HybridClock(NODE_A, () => 1).tick());
    const edited = editRegisters(
      start,
      { ...base, status: 'done' },
      new HybridClock(NODE_A, () => 9).tick(),
    );
    expect(edited.title).toBe(start.title);
    expect(edited.status.at).not.toBe(start.status.at);
  });

  it('converges whatever order edits arrive in, including repeats', () => {
    for (let seed = 1; seed <= 200; seed += 1) {
      const next = random(seed);
      const pick = <T>(items: readonly T[]) => items[Math.floor(next() * items.length)]!;
      const clocks = [NODE_A, NODE_B].map(
        (node) => new HybridClock(node, () => Math.floor(next() * 5)),
      );
      const start = createRegisters(base, clocks[0]!.tick());
      const versions: TaskRegisters[] = [start];
      for (let i = 0; i < 8; i += 1) {
        const patch = pick([
          { title: `Title ${i}` },
          { dueDate: `2027-01-0${i + 1}` },
          { status: pick(['open', 'done'] as const) },
          { deleted: next() > 0.5 },
        ]);
        versions.push(editRegisters(pick(versions), patch, pick(clocks).tick()));
      }
      const shuffled = [...versions, ...versions]
        .map((version) => ({ version, order: next() }))
        .sort((x, y) => x.order - y.order)
        .map(({ version }) => version);
      expect(shuffled.reduce(mergeRegisters), `seed ${seed}`).toEqual(
        versions.reduce(mergeRegisters),
      );
    }
  });
});
