// Start the service first, then: npm run demo
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import grpc from '@grpc/grpc-js';
import { loadSync } from '@grpc/proto-loader';

const proto = fileURLToPath(new URL('../proto/ratelimit/v1/ratelimit.proto', import.meta.url));
const { ratelimit } = grpc.loadPackageDefinition(loadSync(proto, { longs: Number, defaults: true }));
const client = new ratelimit.v1.RateLimitService(process.env.DEMO_URL ?? 'localhost:50054', grpc.credentials.createInsecure());
const metadata = new grpc.Metadata();
metadata.set('authorization', 'Bearer local-demo-key');
const check = (limits) =>
  new Promise((resolve, reject) => {
    client.check({ limits }, metadata, (error, reply) => (error ? reject(error) : resolve(reply)));
  });

const [ip, phone, user] = [randomUUID(), randomUUID(), randomUUID()];

console.log('1. Seven logins from one address. The policy allows 5 at once');
for (let i = 1; i <= 7; i += 1) {
  const { allowed, retryAfterMs } = await check([{ policy: 'login_by_ip', subject: ip }]);
  console.log(`   ${i}: ${allowed ? 'allowed' : `refused, try again in ${(retryAfterMs / 1000).toFixed(1)} s`}`);
}

console.log('2. A one-time code has to pass two limits: 3 per phone, and the address above, which is used up');
const { results } = await check([{ policy: 'otp_by_phone', subject: phone }, { policy: 'login_by_ip', subject: ip }]);
console.log(`   ${results.map((r) => `${r.policy} ${r.withinLimit ? 'ok' : 'over'}`).join(', ')} => refused`);
const after = await check([{ policy: 'otp_by_phone', subject: phone }]);
console.log(`   the phone lost nothing: ${after.results[0].remaining + 1} of 3 were still there`);

console.log('3. Twelve searches under a policy that is only being observed (10 at once)');
let over = 0;
for (let i = 0; i < 12; i += 1) {
  const reply = await check([{ policy: 'search_by_user', subject: user }]);
  if (!reply.results[0].withinLimit) over += 1;
}
console.log(`   all allowed, and ${over} would have been refused`);
client.close();
