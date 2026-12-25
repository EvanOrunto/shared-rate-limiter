import { Policy } from './policy';

const MICROSECONDS = 1_000_000;

export interface Rate {
  /** The time one request "costs", in microseconds. */
  readonly interval: number;
  /** How far ahead of the clock the schedule may run. */
  readonly tolerance: number;
}

/** `servers` splits a limit between servers that cannot see each other. */
export function rateOf({ limit, perSeconds, burst }: Pick<Policy, 'limit' | 'perSeconds' | 'burst'>, servers = 1): Rate {
  const interval = Math.ceil((perSeconds * MICROSECONDS * servers) / limit);
  return { interval, tolerance: interval * Math.max(1, Math.floor(burst / servers)) };
}

export interface GcraResult {
  readonly allowed: boolean;
  /** When the schedule would next be empty. This one number is everything that is stored. */
  readonly nextFreeAt: number;
  readonly remaining: number;
  readonly retryAfter: number;
}

/**
 * The generic cell rate algorithm. Imagine each request booking a slot, one interval after the last.
 * A request is allowed while the bookings run no further ahead of now than the burst permits.
 *
 * `check.lua` does the same sum inside Redis. A test compares the two on thousands of random requests.
 */
export function gcra(storedNextFreeAt: number | undefined, { interval, tolerance }: Rate, cost: number, now: number): GcraResult {
  const start = Math.max(storedNextFreeAt ?? 0, now);
  const nextFreeAt = start + cost * interval;
  const wait = nextFreeAt - tolerance - now;
  const allowed = wait <= 0;
  const bookedUntil = allowed ? nextFreeAt : start;
  return {
    allowed,
    nextFreeAt: bookedUntil,
    remaining: Math.max(0, Math.floor((tolerance - (bookedUntil - now)) / interval)),
    retryAfter: Math.max(0, wait),
  };
}
