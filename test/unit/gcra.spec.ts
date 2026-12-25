import { gcra, rateOf } from '../../src/limits/domain/gcra';

const SECOND = 1_000_000;

/** Runs requests of cost 1 at the given times and returns which were allowed. */
function run(rate: ReturnType<typeof rateOf>, times: readonly number[]): boolean[] {
  let stored: number | undefined;
  return times.map((now) => {
    const result = gcra(stored, rate, 1, now);
    stored = result.nextFreeAt;
    return result.allowed;
  });
}

describe('gcra', () => {
  const rate = rateOf({ limit: 10, perSeconds: 10, burst: 3 });

  it('lets a burst through at once, then one per interval', () => {
    expect(run(rate, [0, 0, 0, 0, SECOND - 1, SECOND, SECOND])).toEqual([true, true, true, false, false, true, false]);
  });

  it('says exactly how long to wait', () => {
    const { allowed, retryAfter } = gcra(3 * SECOND, rate, 1, 0);
    expect({ allowed, retryAfter }).toEqual({ allowed: false, retryAfter: SECOND });
    expect(gcra(3 * SECOND, rate, 1, retryAfter - 1).allowed).toBe(false);
    expect(gcra(3 * SECOND, rate, 1, retryAfter).allowed).toBe(true);
  });

  it('is not used up by refusals, so hammering does not lock anyone out', () => {
    const times = [0, 0, 0, ...Array<number>(1_000).fill(1), SECOND];
    expect(run(rate, times).at(-1)).toBe(true);
  });

  it('counts down what remains, and takes a cost into account', () => {
    expect([1, 2, 3].map((cost) => gcra(undefined, rate, cost, 0).remaining)).toEqual([2, 1, 0]);
    expect(gcra(undefined, rate, 4, 0).allowed).toBe(false);
  });

  it('has no edge to exploit: no window of 60 s ever holds more than the limit and one burst', () => {
    const perMinute = rateOf({ limit: 60, perSeconds: 60, burst: 10 });
    const times = Array.from({ length: 6_000 }, (_, i) => i * 0.05 * SECOND);
    const allowed = run(perMinute, times);
    const accepted = times.filter((_, i) => allowed[i]);
    const busiest = Math.max(...accepted.map((start) => accepted.filter((time) => time >= start && time < start + 60 * SECOND).length));
    expect(busiest).toBeLessThanOrEqual(70);
    expect(busiest).toBeGreaterThanOrEqual(60);
  });

  it('splits a limit between servers that cannot see each other', () => {
    const share = rateOf({ limit: 10, perSeconds: 10, burst: 9 }, 3);
    expect(share).toEqual({ interval: 3 * SECOND, tolerance: 9 * SECOND });
    expect(rateOf({ limit: 10, perSeconds: 10, burst: 1 }, 3).tolerance).toBe(3 * SECOND);
  });
});
