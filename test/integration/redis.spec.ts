import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { Redis } from 'ioredis';
import { gcra, rateOf } from '../../src/limits/domain/gcra';
import { Ask, Policy } from '../../src/limits/domain/policy';
import { CHECK_LUA } from '../../src/limits/infrastructure/check.lua';
import { RedisLimiter } from '../../src/limits/infrastructure/redis.limiter';
import { BreakableProxy } from '../support/breakable-proxy';
import { TEST_REDIS_URL } from '../support/environment';

const hourly = (name: string, burst: number, mode: Policy['mode'] = 'enforce'): Policy => ({ name, limit: burst, perSeconds: 3_600, burst, mode, whenRedisIsDown: 'deny' });
const ask = (policy: Policy, subject: string, cost = 1): Ask => ({ policy, subject, cost });

describe('the limit in Redis', () => {
  let redis: Redis;
  let servers: RedisLimiter[];

  beforeAll(async () => {
    redis = new Redis(TEST_REDIS_URL);
    servers = Array.from({ length: 3 }, () => new RedisLimiter(TEST_REDIS_URL));
    await sleep(200);
  });
  afterAll(() => { servers.forEach((server) => { server.onApplicationShutdown(); }); redis.disconnect(); });

  const check = async (server: number, ...asks: Ask[]) => {
    const results = await servers[server]?.check('gateway', asks);
    if (!results) throw new Error('Redis did not answer');
    return results;
  };

  it('allows exactly 100 of 3,000 requests that hit three servers at once', async () => {
    const [policy, subject] = [hourly('login', 100), randomUUID()];
    const results = await Promise.all(Array.from({ length: 3_000 }, (_, i) => check(i % 3, ask(policy, subject))));
    expect(results.filter(([result]) => result?.withinLimit)).toHaveLength(100);
  });

  it('counts every limit or none', async () => {
    const [wide, narrow, subject] = [hourly('wide', 50), hourly('narrow', 1), randomUUID()];
    await check(0, ask(narrow, subject));
    const refused = await check(1, ask(wide, subject), ask(narrow, subject));
    expect(refused.map(({ withinLimit }) => withinLimit)).toEqual([true, false]);
    expect((await check(2, ask(wide, subject)))[0]?.remaining).toBe(49);
  });

  it('still counts the others when an observed limit is over', async () => {
    const [enforced, observed, subject] = [hourly('enforced', 50), hourly('observed', 1, 'observe'), randomUUID()];
    await check(0, ask(observed, subject));
    const results = await check(0, ask(enforced, subject), ask(observed, subject));
    expect(results.map(({ withinLimit, remaining }) => [withinLimit, remaining])).toEqual([[true, 49], [false, 0]]);
    expect((await check(0, ask(enforced, subject)))[0]?.remaining).toBe(48);
  });

  it('gives the place back after the wait it announced, and not before', async () => {
    const [policy, subject]: [Policy, string] = [{ ...hourly('fast', 1), limit: 5, perSeconds: 1 }, randomUUID()];
    await check(0, ask(policy, subject));
    const [refused] = await check(0, ask(policy, subject));
    expect(refused?.withinLimit).toBe(false);
    expect(refused?.retryAfterMs).toBeLessThanOrEqual(200);
    await sleep((refused?.retryAfterMs ?? 0) + 1);
    expect((await check(0, ask(policy, subject)))[0]?.withinLimit).toBe(true);
  });

  it('keeps clients and subjects apart, stores no subject in the clear, and cleans up after itself', async () => {
    const [policy, subject] = [hourly('private', 1), `+234${randomUUID()}`];
    await check(0, ask(policy, subject));
    expect((await servers[0]?.check('another-client', [ask(policy, subject)]))?.[0]?.withinLimit).toBe(true);
    expect((await check(0, ask(policy, `${subject}x`)))[0]?.withinLimit).toBe(true);

    const keys = await redis.keys('limit:*:private:*');
    expect(keys.filter((key) => key.includes(subject))).toEqual([]);
    const lifetimes = await Promise.all(keys.map((key) => redis.pttl(key)));
    expect(lifetimes.every((lifetime) => lifetime > 0 && lifetime <= 3_600_000)).toBe(true);
  });

  it('does not mistake its own delay for an outage', async () => {
    const reply = check(0, ask(hourly('busy', 10), randomUUID()));
    // Let the request leave, then keep this process busy for twice the timeout.
    await new Promise((resolve) => setImmediate(resolve));
    const busyUntil = performance.now() + 200;
    while (performance.now() < busyUntil);
    expect((await reply)[0]?.withinLimit).toBe(true);
  });

  it('does the same sum as gcra.ts, over 3,000 random requests', async () => {
    const withGivenClock = CHECK_LUA.replace(`redis.call('TIME')`, '{ ARGV[#ARGV - 1], ARGV[#ARGV] }');
    expect(withGivenClock).not.toBe(CHECK_LUA);
    const random = (max: number) => Math.floor(Math.random() * max);

    for (let round = 0; round < 60; round += 1) {
      const rate = rateOf({ limit: 1 + random(50), perSeconds: 3_600, burst: 1 + random(20) });
      const key = `compare:${randomUUID()}`;
      let stored: number | undefined;
      let now = 1_800_000_000_000_000 + random(1_000_000);
      for (let i = 0; i < 50; i += 1) {
        now += random(rate.interval * 2);
        const cost = 1 + random(3);
        const expected = gcra(stored, rate, cost, now);
        const reply = await redis.eval(withGivenClock, 1, key, rate.interval, rate.tolerance, cost, '1', Math.floor(now / 1_000_000), now % 1_000_000);
        expect(reply).toEqual([expected.allowed ? 1 : 0, expected.remaining, String(expected.retryAfter)]);
        stored = expected.allowed ? expected.nextFreeAt : stored;
      }
      await redis.del(key);
    }
  });
});

describe('when Redis is in trouble', () => {
  let proxy: BreakableProxy;
  let limiter: RedisLimiter;
  const once = () => limiter.check('gateway', [ask(hourly('trouble', 1_000), 'ada')]);
  const until = async (isUp: boolean) => {
    for (let i = 0; i < 100; i += 1) { if (((await once()) !== null) === isUp) return; await sleep(50); }
    throw new Error('Waited too long');
  };

  beforeEach(async () => { proxy = await BreakableProxy.start(TEST_REDIS_URL); limiter = new RedisLimiter(proxy.url); await until(true); });
  afterEach(async () => { limiter.onApplicationShutdown(); await proxy.stop(); });

  it('says so instead of throwing, and recovers by itself', async () => {
    proxy.cut();
    await until(false);
    proxy.restore();
    await until(true);
  });

  it('gives up quickly when Redis stops answering, and then stops asking for a while', async () => {
    proxy.freeze();
    const time = async () => { const startedAt = performance.now(); expect(await once()).toBeNull(); return performance.now() - startedAt; };
    expect(await time()).toBeLessThan(250);
    expect(await time()).toBeLessThan(10);
  });
});
