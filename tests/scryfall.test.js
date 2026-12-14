import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createScryfallClient } from '../backend/scryfall.js';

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
