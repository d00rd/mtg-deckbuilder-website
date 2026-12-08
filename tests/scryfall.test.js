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
  assert.deepEqual(await client.named('Guttersnipe'), first);
  await client.named('Sol Ring');
  assert.equal(starts.length, 2);
  assert.ok(starts[1] - starts[0] >= 35);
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
