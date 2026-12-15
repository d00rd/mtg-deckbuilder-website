import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createScryfallClient } from '../backend/scryfall.js';
import { createCardCache } from '../backend/card-cache.js';

test('deduplicates named lookups and spaces requests to Scryfall', async () => {
  const starts = [];
  const client = createScryfallClient({
    intervalMs: 40,
    request: async (url) => {
      starts.push(Date.now());
      await new Promise((resolve) => setTimeout(resolve, 10));
      return Response.json({ name: new URL(url).searchParams.get('fuzzy') });
    }
  });
  const [first, duplicate] = await Promise.all([client.named('Guttersnipe'), client.named('guttersnipe')]);
  assert.equal(first.name, 'Guttersnipe');
  assert.deepEqual(duplicate, first);
  assert.equal((await client.named('Guttersnipe')).card_data_source, 'scryfall-cache');
  await client.named('Sol Ring');
  assert.equal(starts.length, 2);
  assert.ok(starts[1] - starts[0] >= 35);
});

test('uses the snapshot on a rate limit and resumes live requests after retry-after', async () => {
  let calls = 0;
  const client = createScryfallClient({
    intervalMs: 0,
    oracle: { named: async (name) => name === 'Sol Ring' ? { name } : null },
    request: async () => {
      calls += 1;
      return calls === 1
        ? new Response(null, { status: 429, headers: { 'Retry-After': '0' } })
        : Response.json({ name: 'Sol Ring' });
    }
  });
  assert.equal((await client.named('Sol Ring')).card_data_source, 'oracle-file');
  assert.equal((await client.named('Sol Ring')).card_data_source, 'scryfall-live');
  assert.equal((await client.named('Sol Ring')).card_data_source, 'scryfall-cache');
  assert.equal(calls, 2);
});

test('does not guess missing snapshot cards and avoids repeated requests during cooldown', async () => {
  let calls = 0;
  const client = createScryfallClient({
    intervalMs: 0,
    oracle: { named: async () => null },
    request: async () => {
      calls += 1;
      return new Response(null, { status: 429, headers: { 'Retry-After': '60' } });
    }
  });
  await assert.rejects(client.named('Unknown'), { status: 429, message: /not found exactly/ });
  await assert.rejects(client.named('Another'), { status: 429 });
  assert.equal(calls, 1);
});

test('distinguishes not-found cards from upstream rate limits', async () => {
  let status = 429;
  const client = createScryfallClient({
    intervalMs: 0,
    request: async () => new Response(null, { status })
  });
  await assert.rejects(client.named('Card'), { status: 429 });
  status = 404;
  assert.equal(await client.named('Card'), null);
});

test('enables snapshot lookups after a background download completes', async () => {
  const client = createScryfallClient({
    intervalMs: 0,
    request: async () => new Response(null, { status: 429 })
  });
  await assert.rejects(client.named('Sol Ring'), { status: 429 });
  client.setOracle({ named: async (name) => ({ name }) });
  assert.equal((await client.named('Sol Ring')).card_data_source, 'oracle-file');
});

test('shares cached searches between clients, including empty results', async () => {
  const cache = createCardCache();
  const urls = [];
  const first = createScryfallClient({
    intervalMs: 0,
    cache,
    request: async (url) => {
      urls.push(url);
      return url.includes('q=nothing')
        ? new Response(null, { status: 404 })
        : Response.json({ total_cards: 120, data: Array.from({ length: 60 }, (_, index) => ({ id: String(index), name: `Card ${index}` })) });
    }
  });
  const live = await first.search('Name:Bolt  game:paper');
  assert.equal(live.source, 'scryfall-live');
  assert.equal(live.cards.length, 40);
  assert.equal(live.total, 120);
  assert.match(urls[0], /order=name/);
  assert.equal((await first.search('nothing')).source, 'scryfall-live');

  const second = createScryfallClient({ intervalMs: 0, cache, request: async () => assert.fail('should be served from the cache') });
  const cached = await second.search('name:bolt game:paper');
  assert.deepEqual({ ...cached, cards: cached.cards.length }, { cards: 40, total: 120, source: 'scryfall-cache' });
  assert.deepEqual(await second.search('nothing'), { cards: [], total: 0, source: 'scryfall-cache' });
});

test('answers a rate limit from the stale cache before the snapshot and never caches snapshot data', async () => {
  let clock = 0;
  let limited = false;
  const cache = createCardCache({ ttlSeconds: 60, now: () => clock });
  const client = createScryfallClient({
    intervalMs: 0,
    cache,
    oracle: {
      named: async (name) => ({ name, id: 'snapshot' }),
      search: async () => ({ cards: [{ name: 'Snapshot Card' }], total: 1 })
    },
    request: async (url) => limited
      ? new Response(null, { status: 429, headers: { 'Retry-After': '0' } })
      : url.includes('/cards/named?')
        ? Response.json({ name: 'Sol Ring', id: 'live' })
        : Response.json({ data: [{ name: 'Sol Ring' }] })
  });
  await client.named('Sol Ring');
  await client.search('sol');
  clock = 61_000;
  limited = true;

  const staleSearch = await client.search('sol');
  assert.deepEqual({ source: staleSearch.source, stale: staleSearch.stale, name: staleSearch.cards[0].name }, { source: 'scryfall-cache', stale: true, name: 'Sol Ring' });
  assert.equal((await client.named('Sol Ring')).id, 'live');

  assert.equal((await client.search('other')).source, 'oracle-file');
  limited = false;
  assert.equal((await client.search('other')).source, 'scryfall-live');
});
