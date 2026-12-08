import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

test('imports and exports decklists with zones, card types and Arena notation', async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'arcaneforge-import-'));
  process.env.DECK_DATA_DIR = directory;
  process.env.DATABASE_URL = '';
  process.env.VERCEL = '1';
  const originalFetch = globalThis.fetch;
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
      return cards[name]
        ? Response.json({ id: name, name, type_line: cards[name], color_identity: [] })
        : new Response(null, { status: 404 });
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
    assert.deepEqual((await roundTrip.json()).entries, deck.entries);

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
  } finally {
    if (server) await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
    globalThis.fetch = originalFetch;
    await fs.rm(directory, { recursive: true, force: true });
  }
});
