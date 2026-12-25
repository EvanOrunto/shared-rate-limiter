import { createHash } from 'node:crypto';
import { Injectable, OnApplicationShutdown } from '@nestjs/common';
import { Redis } from 'ioredis';
import { SharedLimiter } from '../application/ports';
import { rateOf } from '../domain/gcra';
import { Ask, LimitResult } from '../domain/policy';
import { CHECK_LUA } from './check.lua';

// A rate limiter must never be the slow part. Past this, the fallback answers.
const REPLY_TIMEOUT_MS = 100;
// After a failure, Redis is left alone for a moment, so an outage does not add 100 ms to every request.
const REST_MS = 1_000;
const MICROSECONDS_PER_MS = 1_000;
const VALUES_PER_LIMIT = 3;

type CheckReply = readonly (number | string)[];
interface RedisWithCheck extends Redis {
  checkLimits(keyCount: number, ...keysAndArguments: (string | number)[]): Promise<CheckReply>;
}

@Injectable()
export class RedisLimiter extends SharedLimiter implements OnApplicationShutdown {
  private readonly redis: RedisWithCheck;
  private restingUntil = 0;

  constructor(url: string) {
    super();
    this.redis = new Redis(url, {
      connectTimeout: 1_000,
      // Fail at once instead of holding requests until Redis is back.
      enableOfflineQueue: false,
      maxRetriesPerRequest: 0,
      retryStrategy: (attempt) => Math.min(attempt * 100, 1_000),
      // Sends the script once and then only its hash.
      scripts: { checkLimits: { lua: CHECK_LUA } },
    }) as RedisWithCheck;
    // Every failed command is already handled below. Without a listener, ioredis prints each reconnect.
    this.redis.on('error', () => undefined);
  }

  async check(clientId: string, asks: readonly Ask[]): Promise<readonly LimitResult[] | null> {
    if (Date.now() < this.restingUntil) return null;
    try {
      const keys = asks.map((ask) => keyOf(clientId, ask));
      const reply = await inTime(this.redis.checkLimits(keys.length, ...keys, ...asks.flatMap(argumentsOf)));
      return asks.map(({ policy }, i) => {
        const [within, remaining, wait] = reply.slice(i * VALUES_PER_LIMIT, (i + 1) * VALUES_PER_LIMIT);
        return {
          policy: policy.name,
          withinLimit: within === 1,
          remaining: Number(remaining),
          retryAfterMs: Math.ceil(Number(wait) / MICROSECONDS_PER_MS),
          observeOnly: policy.mode === 'observe',
        };
      });
    } catch {
      this.restingUntil = Date.now() + REST_MS;
      return null;
    }
  }

  onApplicationShutdown(): void {
    this.redis.disconnect();
  }
}

/**
 * Tells a slow Redis from a busy process. In a spike this process can fall behind by more than the timeout
 * while the reply is already here, waiting to be read. So when time is up, waiting input is read once more
 * before giving up. Without this, a spike looks like an outage and every server starts counting alone.
 */
function inTime<T>(reply: Promise<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      setImmediate(() => { reject(new Error('Redis did not answer in time')); });
    }, REPLY_TIMEOUT_MS);
    reply.then(resolve, reject).finally(() => { clearTimeout(timer); });
  });
}

/**
 * The part in braces decides the slot in Redis Cluster. Limits checked together must share one.
 * The subject is hashed: it is often a phone number or an address, and Redis has no need to know it.
 */
function keyOf(clientId: string, { policy, subject }: Ask): string {
  const hashed = createHash('sha256').update(subject).digest('base64url');
  return `limit:{${clientId}}:${policy.name}:${hashed}`;
}

function argumentsOf({ policy, cost }: Ask): (string | number)[] {
  const { interval, tolerance } = rateOf(policy);
  return [interval, tolerance, cost, policy.mode === 'enforce' ? '1' : '0'];
}
