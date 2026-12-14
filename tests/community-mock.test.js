import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import { registerCommunityRoutes } from '../backend/community.js';

test('mock community posts coexist with real posts without changing stored data', async () => {
  const previous = process.env.MOCK;
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'arcaneforge-mock-test-'));
  const token = 'a'.repeat(64);
  const data = {
    profiles: [{ id: 'real-user', provider: 'google', displayName: 'Real player' }],
    sessions: [{
      userId: 'real-user',
      tokenHash: createHash('sha256').update(token).digest('hex'),
      expiresAt: new Date(Date.now() + 60_000).toISOString()
    }],
    decks: [{
      id: 'real-deck', authorId: 'real-user', title: 'Real deck', description: '',
      format: 'modern', tags: [],
      entries: [{ card: { id: 'exact-card', name: 'Exact Card' }, quantity: 1, zone: 'sideboard' }],
      createdAt: '2020-01-01T00:00:00.000Z',
      updatedAt: '2020-01-01T00:00:00.000Z'
    }],
    ratings: [], comments: []
  };
  for (let index = 0; index < 12; index += 1) {
    data.decks.push({
      ...data.decks[0], id: `real-deck-${index}`, title: `Real deck ${index}`,
      createdAt: '2100-01-01T00:00:00.000Z', updatedAt: '2100-01-01T00:00:00.000Z'
    });
  }
  const file = path.join(directory, 'community.json');
  await fs.writeFile(file, JSON.stringify(data));
  const ctx = {
    dataDir: directory, getPool: () => null, isDbReady: () => false,
    loadSourceDeck: async () => ({
      id: 'source', format: 'modern',
      entries: [{ card: { id: 'card', name: 'Card' }, quantity: 1, zone: 'mainboard' }]
    }),
    buildValidation: () => ({}), buildAnalytics: () => ({}), buildArenaExport: () => ''
  };
  const servers = [];
  async function start(mock) {
    if (mock === undefined) delete process.env.MOCK;
    else process.env.MOCK = mock;
    const app = express();
    app.use(express.json());
    registerCommunityRoutes(app, ctx);
    const server = await new Promise((resolve) => {
      const listener = app.listen(0, '127.0.0.1', () => resolve(listener));
    });
    servers.push(server);
    return `http://127.0.0.1:${server.address().port}/api/community`;
  }
  try {
    const base = await start('1');
    const list = await (await fetch(`${base}/decks`)).json();
    assert.equal(list.total, 16);
    assert.equal(list.decks.length, 12);
    const secondPage = await (await fetch(`${base}/decks?page=2`)).json();
    assert.equal(secondPage.decks.length, 4);
    assert.ok(secondPage.decks.some((deck) => deck.id === 'real-deck'));
    const demo = secondPage.decks.find((deck) => deck.title === 'Izzet Spellslinger (demo)');
    assert.equal(demo.commentCount, 2);
    const discussed = await (await fetch(`${base}/decks?sort=discussed`)).json();
    assert.equal(discussed.decks[0].id, demo.id);
    assert.equal((await (await fetch(`${base}/decks/${demo.id}`)).json()).deck.entries.length, 2);
    const comments = await (await fetch(`${base}/decks/${demo.id}/comments`)).json();
    assert.equal(comments.total, 2);
    assert.ok(comments.comments.every((comment) => comment.author.displayName.endsWith('(demo)')));
    const filtered = await (await fetch(`${base}/decks?q=lightning%20bolt&format=modern`)).json();
    assert.equal(filtered.total, 1);
    assert.equal(filtered.decks[0].title, 'Modern Burn (demo)');
    const cardMatches = await (await fetch(`${base}/decks?card=lightning%20bolt`)).json();
    assert.ok(cardMatches.decks.some((deck) => deck.title === 'Modern Burn (demo)'));
    const partialCard = await (await fetch(`${base}/decks?card=lightning`)).json();
    assert.equal(partialCard.total, 0);
    const firstCardPage = await (await fetch(`${base}/decks?card=exact%20card`)).json();
    const secondCardPage = await (await fetch(`${base}/decks?card=exact%20card&page=2`)).json();
    assert.equal(firstCardPage.total, 13);
    assert.equal(firstCardPage.decks.length, 12);
    assert.equal(secondCardPage.decks.length, 1);
    const mine = await (await fetch(`${base}/decks?mine=1`, { headers: { Cookie: `arcane_session=${token}` } })).json();
    assert.equal(mine.total, 13);
    assert.ok(mine.decks.every((deck) => deck.id.startsWith('real-deck')));
    const headers = { 'Content-Type': 'application/json', Cookie: `arcane_session=${token}` };
    const rated = await fetch(`${base}/decks/${demo.id}/rating`, {
      method: 'PUT', headers, body: JSON.stringify({ stars: 5 })
    });
    assert.equal(rated.status, 200);
    assert.equal((await rated.json()).rating.average, 5);
    const posted = await fetch(`${base}/decks/${demo.id}/comments`, {
      method: 'POST', headers, body: JSON.stringify({ body: 'Nice demo!' })
    });
    assert.equal(posted.status, 201);
    const comment = (await posted.json()).comment;
    const updated = await (await fetch(`${base}/decks/${demo.id}/comments`)).json();
    assert.equal(updated.total, 3);
    assert.equal(updated.comments.find((item) => item.id === comment.id).author.displayName, 'Real player');
    assert.equal((await fetch(`${base}/decks/${demo.id}/comments/${comment.id}`, { method: 'DELETE', headers })).status, 204);
    assert.deepEqual(JSON.parse(await fs.readFile(file, 'utf8')), data);
    const published = await fetch(`${base}/decks`, {
      method: 'POST', headers, body: JSON.stringify({ sourceDeckId: 'source', title: 'New real post' })
    });
    assert.equal(published.status, 201);
    const publishedId = (await published.json()).id;
    assert.equal((await (await fetch(`${base}/decks?q=New%20real%20post`)).json()).decks[0].id, publishedId);

    for (const setting of [undefined, 'false', '0']) {
      const disabled = await start(setting);
      const result = await (await fetch(`${disabled}/decks`)).json();
      assert.equal(result.total, 14);
      assert.ok(result.decks.every((deck) => deck.id.startsWith('real-deck') || deck.id === publishedId));
      assert.equal((await fetch(`${disabled}/decks/${demo.id}`)).status, 404);
    }
    const restarted = await start('true');
    const restartedList = await (await fetch(`${restarted}/decks?page=2`)).json();
    const restartedDemo = restartedList.decks.find((deck) => deck.title === demo.title);
    assert.equal(restartedDemo.commentCount, 2);
    assert.equal(restartedDemo.rating.count, 0);
  } finally {
    await Promise.all(servers.map((server) => new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()))));
    await fs.rm(directory, { recursive: true });
    if (previous === undefined) delete process.env.MOCK;
    else process.env.MOCK = previous;
  }
});

test('real server renders every mock deck with analytics and comments', async () => {
  const keys = ['MOCK', 'VERCEL', 'DATABASE_URL', 'DECK_DATA_DIR'];
  const previous = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'arcaneforge-mock-server-'));
  Object.assign(process.env, { MOCK: 'true', VERCEL: '1', DATABASE_URL: '', DECK_DATA_DIR: directory });
  let server;
  try {
    const { default: app } = await import('../backend/server.js');
    server = await new Promise((resolve) => {
      const listener = app.listen(0, '127.0.0.1', () => resolve(listener));
    });
    const base = `http://127.0.0.1:${server.address().port}/api/community`;
    const list = await (await fetch(`${base}/decks`)).json();
    assert.equal(list.total, 3);
    for (const deck of list.decks) {
      const response = await fetch(`${base}/decks/${deck.id}`);
      assert.equal(response.status, 200);
      const detail = await response.json();
      assert.ok(detail.validation.checks.length);
      assert.ok(detail.analytics.curveBins.length);
      assert.match(detail.arenaExport, /Deck/);
      assert.ok((await (await fetch(`${base}/decks/${deck.id}/comments`)).json()).total > 0);
    }
  } finally {
    if (server) await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
    await fs.rm(directory, { recursive: true });
    for (const key of keys) {
      if (previous[key] === undefined) delete process.env[key];
      else process.env[key] = previous[key];
    }
  }
});
