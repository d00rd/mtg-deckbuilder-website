import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

test('imports and exports decklists with zones, card types and Arena notation', async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'arcaneforge-import-'));
  process.env.DECK_DATA_DIR = directory;
  process.env.DATABASE_URL = '';
  process.env.REDIS_URL = '';
  process.env.VERCEL = '1';
  process.env.ORACLE_CARDS_FILE = path.join(directory, 'oracle.jsonl');
  await fs.writeFile(process.env.ORACLE_CARDS_FILE, [
    { id: 'snapshot-sol', name: 'Sol Ring', type_line: 'Artifact', games: ['paper'], color_identity: [], prices: { usd: '1.50' } },
    { id: 'snapshot-dragon', name: 'Blue Dragon', type_line: 'Creature — Dragon', games: ['paper'], color_identity: ['U'], prices: { usd: '5.00' } }
  ].map((card) => JSON.stringify(card)).join('\n'));
  const originalFetch = globalThis.fetch;
  let rateLimited = false;
  let searchUrl;
  const cards = {
    'Niv-Mizzet, Parun': 'Legendary Creature — Dragon Wizard',
    'Teferi, Hero of Dominaria': 'Legendary Planeswalker — Teferi',
    Mountain: 'Basic Land — Mountain',
    'Lightning Bolt': 'Instant',
    'Who // What // When // Where // Why': 'Instant'
  };
  globalThis.fetch = async (url, options) => {
    if (String(url).startsWith('https://api.scryfall.com/cards/named?')) {
      const name = new URL(url).searchParams.get('fuzzy');
      if (rateLimited) return new Response(null, { status: 429, headers: { 'Retry-After': '60' } });
      return cards[name]
        ? Response.json({ id: name, name, type_line: cards[name], color_identity: [] })
        : new Response(null, { status: 404 });
    }
    if (String(url).startsWith('https://api.scryfall.com/cards/search?')) {
      searchUrl = String(url);
      return rateLimited
        ? new Response(null, { status: 429, headers: { 'Retry-After': '60' } })
        : Response.json({ data: [{ id: 'live-bolt', name: 'Lightning Bolt' }] });
    }
    return originalFetch(url, options);
  };
  let server;
  try {
    const { default: app } = await import('../backend/server.js');
    server = await new Promise((resolve) => {
      const listener = app.listen(0, '127.0.0.1', () => resolve(listener));
    });
    const base = `http://127.0.0.1:${server.address().port}`;
    const request = (url, method = 'GET', body) => originalFetch(`${base}${url}`, {
      method,
      ...(body === undefined ? {} : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
    });
    const original = await (await request('/api/decks')).json();
    const text = [
      'Commander', '1 Niv-Mizzet, Parun (GRN) 192',
      'Planeswalkers (1)', '1x Teferi, Hero of Dominaria (DOM) 207',
      'Lands', '2 Mountain (M21) 312', '1Mountain',
      'Deck', '1 Who // What // When // Where // Why',
      'Sideboard', '1 Lightning Bolt', 'SB: 2 Lightning Bolt'
    ].join('\n');
    const response = await request('/api/decks', 'POST', { name: 'Imported', format: 'commander', decklist: text });
    assert.equal(response.status, 201, await response.clone().text());
    const deck = await response.json();
    const entry = (name, zone) => deck.entries.find((item) => item.card.name === name && item.zone === zone);
    assert.equal(entry('Niv-Mizzet, Parun', 'commander').quantity, 1);
    assert.match(entry('Teferi, Hero of Dominaria', 'mainboard').card.type_line, /Planeswalker/);
    assert.match(entry('Mountain', 'mainboard').card.type_line, /Land/);
    assert.equal(entry('Mountain', 'mainboard').quantity, 3);
    assert.equal(entry('Lightning Bolt', 'sideboard').quantity, 3);
    assert.ok(entry('Who // What // When // Where // Why', 'mainboard'));
    assert.equal((await (await request(`/api/decks/${deck.id}`)).json()).entries.length, 5);
    assert.deepEqual((await (await request('/api/decks')).json()).slice(0, original.length), original);

    const view = await (await request(`/api/decks/${deck.id}/view`)).json();
    const parsed = await request('/api/decks/parse', 'POST', { text: view.arenaExport });
    assert.equal(parsed.status, 200);
    assert.deepEqual((await parsed.json()).entries, deck.entries.map(({ card, quantity, zone }) => ({ name: card.name, quantity, zone })));
    const roundTrip = await request('/api/decks', 'POST', { name: 'Round trip', decklist: view.arenaExport });
    assert.equal(roundTrip.status, 201, await roundTrip.clone().text());
    const roundTripEntries = (await roundTrip.json()).entries;
    assert.ok(roundTripEntries.every((item) => item.card.card_data_source === 'scryfall-cache'));
    assert.deepEqual(
      roundTripEntries.map(({ card, ...entry }) => ({ ...entry, card: { ...card, card_data_source: 'scryfall-live' } })),
      deck.entries
    );

    for (const [badText, message] of [
      ['Deck\nnot a card line', /line 2/i],
      ['Deck\n0 Mountain', /line 2/i],
      ['Deck\n1 Not A Real Card', /not found.*line 2/i],
      ['Commander\n', /no cards/i]
    ]) {
      const failed = await request('/api/decks', 'POST', { name: 'Bad import', decklist: badText });
      assert.equal(failed.status, 400);
      assert.match((await failed.json()).error, message);
    }
    const failedPatch = await request(`/api/decks/${deck.id}`, 'PATCH', { action: 'import-arena', text: '1 Unknown Card' });
    assert.equal(failedPatch.status, 400);
    assert.deepEqual((await (await request(`/api/decks/${deck.id}`)).json()).entries, deck.entries);
    assert.equal((await (await request('/api/decks')).json()).length, original.length + 2);

    const liveSearch = await (await request('/api/cards/search?q=bolt')).json();
    assert.equal(liveSearch.source, 'scryfall-live');
    assert.equal(liveSearch.data[0].card_data_source, 'scryfall-live');
    const cachedSearch = await (await request('/api/cards/search?q=bolt')).json();
    assert.equal(cachedSearch.source, 'scryfall-cache');
    assert.equal(cachedSearch.data[0].card_data_source, 'scryfall-cache');
    await request('/api/cards/search?q=game%3Apaper%20name%3ABolt');
    assert.equal(new URL(searchUrl).searchParams.get('order'), 'name');

    rateLimited = true;
    const fallback = await request('/api/decks', 'POST', { name: 'Fallback', decklist: '1 Mountain\n1 Sol Ring\n1 Blue Dragon' });
    assert.equal(fallback.status, 201, await fallback.clone().text());
    const fallbackDeck = await fallback.json();
    assert.deepEqual(fallbackDeck.entries.map((entry) => entry.card.card_data_source), ['scryfall-cache', 'oracle-file', 'oracle-file']);
    const savedFallback = await (await request(`/api/decks/${fallbackDeck.id}`)).json();
    assert.equal(savedFallback.entries[1].card.card_data_source, 'oracle-file');
    const search = await request('/api/cards/search?q=game%3Apaper%20dragon%20id%3E%3DU');
    assert.equal(search.status, 200);
    const searchResult = await search.json();
    assert.equal(searchResult.source, 'oracle-file');
    assert.equal(searchResult.data[0].name, 'Blue Dragon');
    assert.equal(searchResult.data[0].card_data_source, 'oracle-file');
    const priceSearch = await request('/api/cards/search?q=game%3Apaper%20usd%3E%3D1.50%20usd%3C%3D2.00');
    assert.equal(priceSearch.status, 200);
    const priced = await priceSearch.json();
    assert.equal(priced.source, 'oracle-file');
    assert.deepEqual(priced.data.map((card) => card.name), ['Sol Ring']);
    const unsupported = await request('/api/cards/search?q=game%3Apaper%20o%3Aflying');
    assert.equal(unsupported.status, 429);
    assert.match((await unsupported.json()).error, /local search supports/i);
    const missing = await request('/api/decks', 'POST', { name: 'Missing', decklist: '1 Missing Snapshot Card' });
    assert.equal(missing.status, 429);
    assert.match((await missing.json()).error, /not found exactly/i);
    assert.equal((await (await request('/api/decks')).json()).length, original.length + 3);
  } finally {
    if (server) await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
    globalThis.fetch = originalFetch;
    await fs.rm(directory, { recursive: true, force: true });
  }
});
