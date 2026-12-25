import { gcra, GcraResult, rateOf } from '../domain/gcra';
import { Ask } from '../domain/policy';

const MAX_SUBJECTS = 100_000;
const MICROSECONDS_PER_MS = 1_000;

/**
 * Stands in for Redis, in this process only. Each server enforces its own share,
 * so together they still come close to the real limit.
 *
 * Nothing is wiped when Redis returns. If it did, a connection that comes and goes
 * would hand out a fresh burst each time.
 */
export class LocalLimiter {
  /** A Map remembers the order of insertion, so the first key is always the oldest. */
  private readonly nextFreeAt = new Map<string, number>();

  constructor(
    private readonly servers: number,
    private readonly nowMs: () => number = Date.now,
  ) {}

  peek(clientId: string, { policy, subject, cost }: Ask): GcraResult {
    return gcra(this.nextFreeAt.get(keyOf(clientId, policy.name, subject)), rateOf(policy, this.servers), cost, this.now());
  }

  commit(clientId: string, { policy, subject }: Ask, { nextFreeAt }: GcraResult): void {
    const key = keyOf(clientId, policy.name, subject);
    this.nextFreeAt.delete(key);
    this.nextFreeAt.set(key, nextFreeAt);
    // A flood of made-up subjects must not use up the memory.
    if (this.nextFreeAt.size > MAX_SUBJECTS) {
      const [oldest] = this.nextFreeAt.keys();
      if (oldest !== undefined) this.nextFreeAt.delete(oldest);
    }
  }

  private now(): number {
    return this.nowMs() * MICROSECONDS_PER_MS;
  }
}

function keyOf(clientId: string, policy: string, subject: string): string {
  return JSON.stringify([clientId, policy, subject]);
}
