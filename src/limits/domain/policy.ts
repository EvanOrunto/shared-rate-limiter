export type Mode = 'enforce' | 'observe';

/** What to do while Redis cannot be reached. `local` means each server keeps its own share of the limit. */
export type Fallback = 'allow' | 'deny' | 'local';

export interface Policy {
  readonly name: string;
  /** How many requests in each period, over time. */
  readonly limit: number;
  readonly perSeconds: number;
  /** How many may arrive at the same moment. */
  readonly burst: number;
  readonly mode: Mode;
  readonly whenRedisIsDown: Fallback;
}

export interface Ask {
  readonly policy: Policy;
  readonly subject: string;
  readonly cost: number;
}

export interface LimitResult {
  readonly policy: string;
  readonly withinLimit: boolean;
  readonly remaining: number;
  readonly retryAfterMs: number;
  readonly observeOnly: boolean;
}

export interface Decision {
  readonly allowed: boolean;
  readonly retryAfterMs: number;
  readonly results: readonly LimitResult[];
}

/** One refusal from an enforced policy is enough. An observed policy is reported and never refuses. */
export function decide(results: readonly LimitResult[]): Decision {
  const refusals = results.filter(({ withinLimit, observeOnly }) => !withinLimit && !observeOnly);
  return {
    allowed: refusals.length === 0,
    retryAfterMs: Math.max(0, ...refusals.map(({ retryAfterMs }) => retryAfterMs)),
    results,
  };
}
