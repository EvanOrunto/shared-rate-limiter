import { Injectable, Logger, OnApplicationShutdown } from '@nestjs/common';
import { Decision } from '../domain/policy';

const REPORT_EVERY_MS = 10_000;

interface Tally {
  within: number;
  over: number;
}

/**
 * Adds up decisions and logs a summary. A line per request would cost more than the check itself.
 * For a policy in observe mode, `over` is what it would have refused. Read it before enforcing.
 */
@Injectable()
export class DecisionCounter implements OnApplicationShutdown {
  private readonly logger = new Logger(DecisionCounter.name);
  private readonly tallies = new Map<string, Tally>();
  private readonly timer = setInterval(() => { this.report(); }, REPORT_EVERY_MS).unref();

  count({ results }: Decision): void {
    for (const { policy, withinLimit } of results) {
      const tally = this.tallies.get(policy) ?? { within: 0, over: 0 };
      tally[withinLimit ? 'within' : 'over'] += 1;
      this.tallies.set(policy, tally);
    }
  }

  onApplicationShutdown(): void {
    clearInterval(this.timer);
    this.report();
  }

  private report(): void {
    if (this.tallies.size === 0) return;
    this.logger.log({ limits: Object.fromEntries(this.tallies) });
    this.tallies.clear();
  }
}
