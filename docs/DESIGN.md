# Design

## 1. The problem

Several servers must agree on how often one user, address or phone number may do something. The check runs on every request, so it has to be exact, quick, and harmless when its own storage fails.

### Assumptions

- Callers are gateways and backend services. They ask before doing the work.
- A slightly wrong answer for a short time is acceptable while Redis is down. A slow answer is not.
- Policies change with a deployment, not from a dashboard.

There is no SQL database here. The only state is a few numbers that expire by themselves.

## 2. The shape

The algorithm is a pure function, `gcra.ts`. The same sum runs in Redis as a Lua script. `CheckService` asks Redis, and if there is no answer, applies each policy's fallback.

## 3. Decisions

### GCRA instead of counting in windows

- **Turned down:** a counter per minute. A user can send a full limit at 11:59:59 and another at 12:00:00.
- **Turned down:** a list of timestamps. It is exact, but memory grows with the limit.
- **Chosen:** the generic cell rate algorithm. It stores **one number** per subject, has no window edge, allows a controlled burst, and knows exactly how long to wait.
- **Cost:** it is harder to explain than a counter. That is why `gcra.ts` is short, commented and tested by itself.

Refused requests use nothing up, so a client that keeps hammering is not locked out for longer.

### A Lua script instead of several commands

With GET and then SET, two servers can both read "one left" and both allow a request. A script runs alone inside Redis, so nothing can happen between the read and the write.

It also uses **Redis's clock**. Servers whose clocks differ by a second would otherwise disagree about everything.

### All limits or none

A one-time code may have to pass a limit per phone and a limit per address. If the address is refused, the phone must not lose one of its three tries. The script checks everything first, and writes only if every enforced limit passes.

- **Cost:** in Redis Cluster, keys checked together must live in one slot. The client id decides the slot, so one very busy client cannot be spread out. If that became a problem, I would give up all-or-none for that client before giving up exactness.

### Two versions of one sum

The algorithm exists in TypeScript, for the fallback, and in Lua. Two copies can drift apart, so a test sends 3,000 random requests through both and compares every number.

### When Redis is down, the policy decides

One rule for everything would be wrong. Search should stay open. One-time codes cost money and invite abuse, so they should close. Logins should be limited by each server's own share. The policy file has to say which.

- A reply is given 100 ms. After a failure Redis is left alone for a second, so an outage does not add 100 ms to every request.
- `degraded: true` in the reply tells the caller that a fallback was used.

### Observe before enforcing

A new limit is a guess. In `observe` mode it is counted and reported and refuses nobody, so the first people to meet a bad guess are engineers reading a log, not customers.

## 4. Two bugs that only the load test found

All the tests passed. Then 6,000 requests at once allowed **600** instead of 100. There were two causes, and each made the other worse.

1. **A busy process looked like a broken Redis.** In the spike a server fell more than 100 ms behind. The timer fired while the reply was already waiting to be read, so the server decided Redis was down. Now, when time is up, waiting input is read once more before giving up.
2. **Coming back handed out a fresh burst.** The local counts were wiped each time Redis returned, so a connection that came and went refilled them every time. Now nothing is wiped, and old entries expire by themselves.

Each has a test that fails without the fix, and the load test now allows exactly 100.

## 5. Security

- Subjects are often phone numbers or addresses. Only a hash is stored, and never logged.
- Hashing hides them from a casual look, but phone numbers can be guessed and compared. Redis should still be private.
- Each client has its own space, so one cannot use up another's limits.
- API keys are stored as hashes and have scopes.
- The fallback's memory is capped at 100,000 subjects, so made-up ones cannot fill it. The cost is that a flood that large can push out real entries.

## 6. Performance and scale

One check is one round trip, however many limits it covers. The script is sent once, and after that only its hash.

Servers keep nothing that matters, so they can be added freely. Redis is the ceiling: it runs scripts one at a time. Past one Redis, use Cluster, where clients spread across slots.

## 7. Tests

| Risk | Test |
| --- | --- |
| Allowing too many | 3,000 requests across three servers must allow exactly 100 |
| Edges between windows | Steady pressure for five minutes, then every 60 seconds is measured |
| The two sums drifting apart | 3,000 random requests through both |
| Redis stops, freezes or returns | A proxy that can cut or freeze the line |
| A spike mistaken for an outage | The process is kept busy for twice the timeout |

I also removed the safeguards one at a time to make sure a test fails for each.

## 8. SOLID, where it earned its place

- **Single responsibility:** `gcra.ts` calculates, `decide` judges, Redis stores.
- **Dependency inversion:** `CheckService` knows a `SharedLimiter`, so every outage can be tested without one.

## 9. What I would add next

1. **A NestJS guard** in a small package, so a route needs one decorator.
2. **Metrics** for each policy, instead of a summary in the log.
3. **Loading policies again** without a restart.
4. **Different limits per customer plan.**
