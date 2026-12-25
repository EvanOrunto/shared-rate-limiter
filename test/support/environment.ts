import { createHash } from 'node:crypto';
import { Logger } from '@nestjs/common';

/** Runs before any import, because ConfigModule reads the environment as soon as it is loaded. */
export const CLIENT_KEY = 'client-key';
export const TEST_REDIS_URL = process.env['TEST_REDIS_URL'] ?? 'redis://localhost:6379';

Object.assign(process.env, {
  REDIS_URL: TEST_REDIS_URL,
  POLICY_FILE: 'policies.json',
  INSTANCES: '1',
  API_CLIENTS: JSON.stringify([
    { id: 'gateway', keySha256: createHash('sha256').update(CLIENT_KEY).digest('hex'), scopes: ['limit:check'] },
  ]),
});
Logger.overrideLogger(false);
