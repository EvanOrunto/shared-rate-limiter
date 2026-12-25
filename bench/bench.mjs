// Starts three copies of the service, then measures two things: is the limit exact, and how fast is a check.
import { spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { cpus } from 'node:os';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import grpc from '@grpc/grpc-js';
import { loadSync } from '@grpc/proto-loader';

const REDIS_URL = process.env.REDIS_URL ?? 'redis://localhost:6379';
const NO_REDIS = 'redis://localhost:1';
const PORTS = [50161, 50162, 50163];
const KEY = 'bench-key';
const SECONDS = 10;
const CALLERS = 64;

const root = fileURLToPath(new URL('..', import.meta.url));
const { ratelimit } = grpc.loadPackageDefinition(loadSync(`${root}proto/ratelimit/v1/ratelimit.proto`, { longs: Number, defaults: true }));
const metadata = new grpc.Metadata();
metadata.set('authorization', `Bearer ${KEY}`);

async function withServers(env, work) {
  const API_CLIENTS = JSON.stringify([{ id: 'bench', keySha256: createHash('sha256').update(KEY).digest('hex'), scopes: ['limit:check'] }]);
  const servers = PORTS.map((port) =>
    spawn(process.execPath, ['dist/main.js'], {
      cwd: root,
      stdio: 'ignore',
      env: { ...process.env, API_CLIENTS, POLICY_FILE: 'bench/policies.json', GRPC_URL: `127.0.0.1:${port}`, ...env },
    }),
  );
  const clients = PORTS.map((port) => new ratelimit.v1.RateLimitService(`127.0.0.1:${port}`, grpc.credentials.createInsecure()));
  try {
    await Promise.all(clients.map((client) => new Promise((resolve, reject) => client.waitForReady(Date.now() + 20_000, (error) => (error ? reject(error) : resolve())))));
    await sleep(1_000);
    return await work((server, limits) => new Promise((resolve, reject) => clients[server % clients.length].check({ limits }, metadata, (error, reply) => (error ? reject(error) : resolve(reply)))));
  } finally {
    clients.forEach((client) => client.close());
    await Promise.all(servers.map((server) => new Promise((resolve) => { server.once('exit', resolve); server.kill('SIGTERM'); })));
  }
}

async function accuracy(check) {
  const subject = randomUUID();
  const replies = await Promise.all(Array.from({ length: 6_000 }, (_, i) => check(i, [{ policy: 'accuracy', subject }])));
  return replies.filter(({ allowed }) => allowed).length;
}

async function speed(check, policies) {
  const times = [];
  const measure = async (until, keep) => {
    await Promise.all(Array.from({ length: CALLERS }, async (_, caller) => {
      for (let i = 0; performance.now() < until; i += 1) {
        const subject = `user-${Math.floor(Math.random() * 10_000)}`;
        const startedAt = performance.now();
        await check(caller + i, policies.map((policy) => ({ policy, subject })));
        if (keep) times.push(performance.now() - startedAt);
      }
    }));
  };
  await measure(performance.now() + 3_000, false);
  await measure(performance.now() + SECONDS * 1_000, true);
  times.sort((a, b) => a - b);
  const at = (share) => `${times[Math.floor(times.length * share)].toFixed(1)} ms`;
  return `${Math.round(times.length / SECONDS).toLocaleString('en')} checks a second, median ${at(0.5)}, p95 ${at(0.95)}, p99 ${at(0.99)}`;
}

console.log(`${cpus().length} CPU cores (${cpus()[0].model.trim()}), shared by 3 servers, Redis and this client\n`);
console.log('A limit of 100. 6,000 requests for one user hit 3 servers at once. Allowed:');
console.log(`  shared through Redis:              ${await withServers({ REDIS_URL, INSTANCES: '3' }, accuracy)}`);
console.log(`  each server counting alone:        ${await withServers({ REDIS_URL: NO_REDIS, INSTANCES: '1' }, accuracy)}`);
console.log(`  Redis down, limit split by three:  ${await withServers({ REDIS_URL: NO_REDIS, INSTANCES: '3' }, accuracy)}`);
console.log(`\nSpeed, with ${CALLERS} callers for ${SECONDS} seconds:`);
await withServers({ REDIS_URL }, async (check) => {
  console.log(`  1 limit:  ${await speed(check, ['load_a'])}`);
  console.log(`  3 limits: ${await speed(check, ['load_a', 'load_b', 'load_c'])}`);
});
