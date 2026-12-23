import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Limiter, isThrottle } from '../server/dhan.js';

const throttle = () => Object.assign(new Error('Dhan /charts/intraday: Too many requests on server from single user breaching rate limits.'), { status: 429 });

test('a throttled call is retried and the gap widens, then narrows on success', async () => {
  const l = new Limiter(5, { maxGap: 50 });
  let n = 0;
  const v = await l.run(async () => { if (++n < 3) throw throttle(); return 'ok'; });
  assert.equal(v, 'ok');
  assert.equal(n, 3);
  assert.equal(l.stats.retried, 2);
  assert.ok(l.gap > 5 && l.gap <= 50);
});

test('other errors are not retried', async () => {
  const l = new Limiter(1);
  let n = 0;
  await assert.rejects(l.run(async () => { n++; throw Object.assign(new Error('bad'), { status: 400 }); }), /bad/);
  assert.equal(n, 1);
});

test('high-priority calls go ahead of queued low-priority ones', async () => {
  const l = new Limiter(2);
  const order = [];
  const jobs = [1, 2, 3].map(i => l.run(async () => order.push('low' + i), { prio: 'low' }));
  jobs.push(l.run(async () => order.push('high')));
  await Promise.all(jobs);
  assert.deepEqual(order, ['low1', 'high', 'low2', 'low3']);
});

test('isThrottle recognises Dhan rate-limit answers', () => {
  assert.ok(isThrottle(throttle()));
  assert.ok(isThrottle({ body: { errorCode: 'DH-904' } }));
  assert.ok(!isThrottle(new Error('Client ID or user generated access token is invalid or expired.')));
});
