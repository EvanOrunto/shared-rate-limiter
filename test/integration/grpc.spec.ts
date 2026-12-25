import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { status } from '@grpc/grpc-js';
import { INestMicroservice } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { HealthImplementation } from 'grpc-health-check';
import { AppModule } from '../../src/app.module';
import { grpcOptions } from '../../src/grpc.options';
import { CLIENT_KEY } from '../support/environment';
import { limitClient } from '../support/grpc-client';

const URL = '127.0.0.1:50954';

describe('RateLimitService over gRPC', () => {
  let app: INestMicroservice;
  let client: ReturnType<typeof limitClient>;

  beforeAll(async () => {
    const module = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = module.createNestMicroservice({ ...grpcOptions(URL, new HealthImplementation({ '': 'SERVING' })), logger: false });
    await app.listen();
    client = limitClient(URL);
    await sleep(200);
  });
  afterAll(async () => { client.close(); await app.close(); });

  const check = (limits: object[], key: string | undefined = CLIENT_KEY) => client.call('check', { limits }, key);

  it('refuses the sixth login from one address and says when to come back', async () => {
    const limits = [{ policy: 'login_by_ip', subject: randomUUID() }];
    for (let left = 4; left >= 0; left -= 1) {
      await expect(check(limits)).resolves.toMatchObject({ allowed: true, degraded: false, results: [{ policy: 'login_by_ip', withinLimit: true, remaining: left }] });
    }
    const refused = await check(limits);
    expect(refused).toMatchObject({ allowed: false, results: [{ withinLimit: false, remaining: 0 }] });
    expect(Number(refused['retryAfterMs'])).toBeGreaterThan(5_000);
  });

  it.each([
    ['no limits', [], status.INVALID_ARGUMENT],
    ['one limit twice', [{ policy: 'login_by_ip', subject: 'a' }, { policy: 'login_by_ip', subject: 'a' }], status.INVALID_ARGUMENT],
    ['a negative cost', [{ policy: 'login_by_ip', subject: 'a', cost: -1 }], status.INVALID_ARGUMENT],
    ['a cost that can never fit', [{ policy: 'login_by_ip', subject: 'a', cost: 6 }], status.INVALID_ARGUMENT],
    ['an unknown policy', [{ policy: 'missing', subject: 'a' }], status.NOT_FOUND],
  ])('refuses %s', async (_, limits, code) => {
    await expect(check(limits)).rejects.toMatchObject({ code });
  });

  it('wants a valid key', async () => {
    await expect(check([{ policy: 'login_by_ip', subject: 'a' }], 'guess')).rejects.toMatchObject({ code: status.UNAUTHENTICATED });
  });
});
