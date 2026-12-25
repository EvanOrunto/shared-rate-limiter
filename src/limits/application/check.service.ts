import { Injectable, Logger } from '@nestjs/common';
import { Ask, decide, Decision, LimitResult, Policy } from '../domain/policy';
import { LimitError } from '../domain/limit.errors';
import { DecisionCounter } from './decision-counter';
import { LocalLimiter } from './local-limiter';
import { SharedLimiter } from './ports';

const RETRY_WHEN_DENIED_MS = 1_000;
const MICROSECONDS_PER_MS = 1_000;

export interface CheckRequest {
  readonly policy: string;
  readonly subject: string;
  readonly cost: number;
}

export type CheckedDecision = Decision & { readonly degraded: boolean };

@Injectable()
export class CheckService {
  private readonly logger = new Logger(CheckService.name);
  private isDegraded = false;

  constructor(
    private readonly policies: ReadonlyMap<string, Policy>,
    private readonly shared: SharedLimiter,
    private readonly local: LocalLimiter,
    private readonly counter: DecisionCounter,
  ) {}

  async check(clientId: string, requests: readonly CheckRequest[]): Promise<CheckedDecision> {
    const asks = requests.map((request) => this.toAsk(request));
    const shared = await this.shared.check(clientId, asks);
    this.noticeChange(shared === null);

    const decision = decide(shared ?? this.fallBack(clientId, asks));
    this.counter.count(decision);
    return { ...decision, degraded: shared === null };
  }

  private toAsk({ policy: name, subject, cost }: CheckRequest): Ask {
    const policy = this.policies.get(name);
    if (!policy) throw new LimitError('POLICY_NOT_FOUND', `There is no policy called ${name}`);
    if (cost > policy.burst) {
      throw new LimitError('INVALID_REQUEST', `A cost of ${cost} can never fit: ${name} allows ${policy.burst} at once`);
    }
    return { policy, subject, cost };
  }

  private fallBack(clientId: string, asks: readonly Ask[]): readonly LimitResult[] {
    const checked = asks.map((ask) => ({ ask, local: this.local.peek(clientId, ask) }));
    const results = checked.map(({ ask: { policy }, local }): LimitResult => {
      const common = { policy: policy.name, observeOnly: policy.mode === 'observe' };
      switch (policy.whenRedisIsDown) {
        case 'allow':
          return { ...common, withinLimit: true, remaining: policy.burst, retryAfterMs: 0 };
        case 'deny':
          return { ...common, withinLimit: false, remaining: 0, retryAfterMs: RETRY_WHEN_DENIED_MS };
        case 'local':
          return {
            ...common,
            withinLimit: local.allowed,
            remaining: local.remaining,
            retryAfterMs: Math.ceil(local.retryAfter / MICROSECONDS_PER_MS),
          };
      }
    });
    if (decide(results).allowed) {
      checked.forEach(({ ask, local }) => { if (local.allowed) this.local.commit(clientId, ask, local); });
    }
    return results;
  }

  /** Says so once when Redis goes, and once when it returns. Not once per request. */
  private noticeChange(isDegraded: boolean): void {
    if (isDegraded === this.isDegraded) return;
    this.isDegraded = isDegraded;
    if (isDegraded) {
      this.logger.error('Redis cannot be reached. Each policy now uses its own fallback');
    } else {
      this.logger.log('Redis is back. Limits are shared again');
    }
  }
}
