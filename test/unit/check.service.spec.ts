import { CheckService } from '../../src/limits/application/check.service';
import { DecisionCounter } from '../../src/limits/application/decision-counter';
import { LocalLimiter } from '../../src/limits/application/local-limiter';
import { SharedLimiter } from '../../src/limits/application/ports';
import { Fallback, LimitResult, Mode, Policy } from '../../src/limits/domain/policy';

const policy = (name: string, whenRedisIsDown: Fallback, mode: Mode = 'enforce', burst = 2): Policy => ({ name, limit: 60, perSeconds: 60, burst, mode, whenRedisIsDown });
const POLICIES = [policy('open', 'allow'), policy('closed', 'deny'), policy('own', 'local'), policy('tight', 'local', 'enforce', 1), policy('watched', 'local', 'observe', 1)];

function setup(reply: readonly LimitResult[] | null) {
  const counter = new DecisionCounter();
  counter.onApplicationShutdown();
  const shared: SharedLimiter = { check: () => Promise.resolve(reply) };
  const service = new CheckService(new Map(POLICIES.map((each) => [each.name, each])), shared, new LocalLimiter(1, () => 0), counter);
  return (...names: string[]) => service.check('gateway', names.map((name) => ({ policy: name, subject: 'ada', cost: 1 })));
}

describe('CheckService while Redis is down', () => {
  it('does what each policy says', async () => {
    const check = setup(null);
    await expect(check('open')).resolves.toMatchObject({ allowed: true, degraded: true });
    await expect(check('closed')).resolves.toMatchObject({ allowed: false, degraded: true, retryAfterMs: 1_000 });
    expect([await check('own'), await check('own'), await check('own')].map(({ allowed }) => allowed)).toEqual([true, true, false]);
  });

  it('uses up no limit when another refuses', async () => {
    const check = setup(null);
    expect((await check('tight')).allowed).toBe(true);
    for (let i = 0; i < 5; i += 1) expect((await check('own', 'tight')).allowed).toBe(false);
    expect((await check('own')).results[0]?.remaining).toBe(1);
  });

  it('gives no fresh burst when Redis comes and goes', async () => {
    const counter = new DecisionCounter();
    counter.onApplicationShutdown();
    let isUp = false;
    const refused: LimitResult = { policy: 'own', withinLimit: false, remaining: 0, retryAfterMs: 1, observeOnly: false };
    const shared: SharedLimiter = { check: () => Promise.resolve(isUp ? [refused] : null) };
    const service = new CheckService(new Map([['own', policy('own', 'local')]]), shared, new LocalLimiter(1, () => 0), counter);

    let allowed = 0;
    for (let i = 0; i < 20; i += 1) {
      isUp = i % 2 === 1;
      if ((await service.check('gateway', [{ policy: 'own', subject: 'ada', cost: 1 }])).allowed) allowed += 1;
    }
    expect(allowed).toBe(2);
  });

  it('reports an observed policy but never refuses because of it', async () => {
    const check = setup(null);
    await check('watched');
    await expect(check('watched')).resolves.toMatchObject({ allowed: true, results: [{ withinLimit: false, observeOnly: true }] });
  });
});

describe('CheckService', () => {
  it('refuses an unknown policy, and a cost that could never fit', async () => {
    const check = setup([]);
    await expect(check('missing')).rejects.toMatchObject({ code: 'POLICY_NOT_FOUND' });
    const counter = new DecisionCounter();
    counter.onApplicationShutdown();
    const service = new CheckService(new Map([['own', policy('own', 'local')]]), { check: () => Promise.resolve([]) }, new LocalLimiter(1), counter);
    await expect(service.check('gateway', [{ policy: 'own', subject: 'ada', cost: 3 }])).rejects.toMatchObject({ code: 'INVALID_REQUEST' });
  });

  it('waits for the slowest of several refusals', async () => {
    const result = (name: string, retryAfterMs: number): LimitResult => ({ policy: name, withinLimit: false, remaining: 0, retryAfterMs, observeOnly: false });
    await expect(setup([result('own', 300), result('tight', 900)])('own', 'tight')).resolves.toMatchObject({ allowed: false, retryAfterMs: 900 });
  });
});
