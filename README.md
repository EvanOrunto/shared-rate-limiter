# shared-rate-limiter

One rate limit that every server agrees on, checked in a single step inside Redis.

A limit kept in each server's memory is only a suggestion to the others. Here is a limit of 100, with 6,000 requests for one user hitting three servers at once:

| How the limit is kept | Requests allowed |
| --- | --- |
| **Shared through Redis** | **100** |
| Each server counting alone | 300 |
| Redis down, limit split between the three servers | 99 |

Speed on a small machine: 2 CPU cores shared by three servers, Redis and the load generator, with 64 callers for 10 seconds.

| Each check covers | Checks a second | Median | p95 | p99 |
| --- | --- | --- | --- | --- |
| 1 limit | about 6,900 | 8.4 ms | 14.5 ms | 23.7 ms |
| 3 limits | about 5,900 | 10.2 ms | 15.9 ms | 23.0 ms |

The machine was at full load, so the times include waiting for the processor. Run `npm run bench` to measure your own.

Built with NestJS, TypeScript, gRPC and Redis.

## Run it

You need Node.js 22.9 or later and Docker.

```sh
npm install
docker compose up -d --wait
cp .env.example .env      # on Windows: copy .env.example .env
npm run build
npm start
```

Then, in a second terminal:

```sh
npm run demo
```

## Writing a policy

Policies live in [`policies.json`](policies.json):

```json
{ "name": "login_by_ip", "limit": 10, "perSeconds": 60, "burst": 5, "mode": "enforce", "whenRedisIsDown": "local" }
```

- **`limit` and `perSeconds`**: the steady rate. **`burst`**: how many may arrive together.
- **`mode`**: start with `observe`. It reports what it would have refused, and refuses nothing. Read the numbers, then change it to `enforce`.
- **`whenRedisIsDown`**: `allow`, `deny`, or `local`, where each server enforces its own share. There is no default, because somebody should decide it.

The service will not start if a policy is wrong.

## Where things are

```
proto/ratelimit/v1/        the contract other services build against
src/limits/domain/         the algorithm (gcra.ts) and what counts as a refusal
src/limits/application/    the check, and what happens while Redis is down
src/limits/infrastructure/ the Redis script and its client
bench/                     the load test behind the tables above
```

If you have five minutes, read [`gcra.ts`](src/limits/domain/gcra.ts), then [`check.lua.ts`](src/limits/infrastructure/check.lua.ts), then [`redis.spec.ts`](test/integration/redis.spec.ts).

## Commands

| Command | What it does |
| --- | --- |
| `npm test` | Unit tests |
| `npm run test:integration` | Tests against Redis, including cutting and freezing the connection |
| `npm run bench` | The load test. Uses `REDIS_URL`, or a local Redis |
| `npm run lint`, `npm run typecheck` | Static checks |

[docs/DESIGN.md](docs/DESIGN.md) explains the decisions, including two bugs that only the load test found.
