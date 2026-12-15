import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createCardCache } from '../backend/card-cache.js';

const quietLogger = { warn() {}, info() {} };

test('keeps entries fresh for the TTL, then as stale fallback, then drops them', async () => {
  let clock = 0;
  const cache = createCardCache({ ttlSeconds: 10, now: () => clock, logger: quietLogger });
  await cache.set('k', { name: 'Sol Ring' });
  assert.deepEqual(await cache.get('k'), { value: { name: 'Sol Ring' }, stale: false });
  clock = 10_000;
  assert.deepEqual(await cache.get('k'), { value: { name: 'Sol Ring' }, stale: true });
  clock = (10 + 24 * 60 * 60) * 1000;
  assert.equal(await cache.get('k'), null);
  assert.equal(await cache.get('missing'), null);
});

test('bounds the in-process fallback by evicting the oldest entries', async () => {
  const cache = createCardCache({ logger: quietLogger });
  for (let index = 0; index <= 500; index++) await cache.set(`k${index}`, index);
  assert.equal(await cache.get('k0'), null);
  assert.equal((await cache.get('k500')).value, 500);
  assert.deepEqual(await cache.status(), { backend: 'memory', entries: 500 });
});

test('falls back to the in-process cache when REDIS_URL is malformed', async () => {
  const warnings = [];
  const cache = createCardCache({ url: 'not a url', logger: { ...quietLogger, warn: (message) => warnings.push(message) } });
  await cache.set('k', 1);
  assert.equal((await cache.get('k')).value, 1);
  assert.equal((await cache.status()).backend, 'memory');
  assert.match(warnings[0], /REDIS_URL/);
});

test('treats an unreachable Redis as an empty cache instead of failing lookups', async () => {
  const warnings = [];
  const cache = createCardCache({ url: 'redis://127.0.0.1:1', logger: { ...quietLogger, warn: (message) => warnings.push(message) } });
  try {
    await cache.set('k', 1);
    assert.equal(await cache.get('k'), null);
    assert.deepEqual(await cache.status(), { backend: 'redis', connected: false });
    assert.equal(warnings.length, 1);
  } finally {
    await cache.close();
  }
});

test('shares entries between instances through Redis', { skip: !process.env.REDIS_TEST_URL && 'Set REDIS_TEST_URL to run Redis integration tests' }, async () => {
  const first = createCardCache({ url: process.env.REDIS_TEST_URL, ttlSeconds: 30 });
  const second = createCardCache({ url: process.env.REDIS_TEST_URL, ttlSeconds: 30 });
  const key = `test:${randomUUID()}`;
  try {
    await first.set(key, { name: 'Sol Ring', prices: { usd: '1.50' } });
    assert.deepEqual(await second.get(key), { value: { name: 'Sol Ring', prices: { usd: '1.50' } }, stale: false });
    assert.deepEqual(await second.status(), { backend: 'redis', connected: true });
  } finally {
    await Promise.all([first.close(), second.close()]);
  }
});
