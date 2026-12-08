import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

test('guests and signed-in accounts have separate deck collections', async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'arcaneforge-decks-'));
  process.env.DECK_DATA_DIR = directory;
  process.env.DATABASE_URL = '';
  process.env.VERCEL = '1';
  const users = ['Alice', 'Bob'].map((displayName) => ({
    id: randomUUID(), displayName, provider: 'google', token: randomBytes(32).toString('hex')
  }));
  await fs.writeFile(path.join(directory, 'community.json'), JSON.stringify({
    profiles: users,
    sessions: users.map((user) => ({
      userId: user.id,
      tokenHash: createHash('sha256').update(user.token).digest('hex'),
      expiresAt: new Date(Date.now() + 60000).toISOString()
    })),
    decks: [], ratings: [], comments: []
  }));
  const { default: app } = await import('../backend/server.js');
  const server = await new Promise((resolve) => {
    const listener = app.listen(0, '127.0.0.1', () => resolve(listener));
  });
  const base = `http://127.0.0.1:${server.address().port}`;
  const request = (url, user, options = {}) => fetch(`${base}${url}`, {
    ...options,
    headers: {
      ...(user ? { Cookie: `arcane_session=${user.token}` } : {}),
      ...(options.body ? { 'Content-Type': 'application/json' } : {}),
      ...options.headers
    }
  });
  try {
    const guests = await (await request('/api/decks')).json();
    assert.ok(guests.length > 0);
    assert.equal((await request('/api/decks', null, { headers: { 'X-Deck-Authenticated': '1' } })).status, 401);
    assert.equal((await request('/api/decks', null, {
      method: 'POST',
      headers: { 'X-Deck-Authenticated': '1' },
      body: JSON.stringify({ name: 'Expired session deck' })
    })).status, 401);
    assert.equal((await request('/api/decks', { token: 'f'.repeat(64) })).status, 401);
    assert.deepEqual(await (await request('/api/decks', users[0])).json(), []);
    assert.deepEqual(await (await request('/api/decks', users[1])).json(), []);
    const created = await request('/api/decks', users[0], {
      method: 'POST',
      body: JSON.stringify({ name: 'Alice deck', entries: [{ card: { id: 'card', name: 'Card' }, quantity: 1, zone: 'mainboard' }] })
    });
    assert.equal(created.status, 201);
    const deck = await created.json();
    assert.deepEqual((await (await request('/api/decks', users[0])).json()).map((item) => item.id), [deck.id]);
    assert.deepEqual(await (await request('/api/decks', users[1])).json(), []);
    assert.deepEqual((await (await request('/api/decks')).json()).map((item) => item.id), guests.map((item) => item.id));
    for (const suffix of ['', '/view', '/playtest']) {
      const options = suffix === '/playtest' ? { method: 'POST', body: '{}' } : {};
      assert.equal((await request(`/api/decks/${deck.id}${suffix}`, users[1], options)).status, 404);
    }
    assert.equal((await request(`/api/decks/${deck.id}`, users[1], {
      method: 'PATCH', body: JSON.stringify({ action: 'set-name', name: 'Stolen' })
    })).status, 404);
    assert.equal((await request(`/api/decks/${deck.id}`, users[1], { method: 'DELETE' })).status, 404);
    assert.equal((await request('/api/community/decks', users[1], {
      method: 'POST', body: JSON.stringify({ sourceDeckId: deck.id, title: 'Stolen deck' })
    })).status, 404);
    assert.equal((await request('/api/community/decks', users[0], {
      method: 'POST', body: JSON.stringify({ sourceDeckId: deck.id, title: 'Alice deck' })
    })).status, 201);
    assert.equal((await request('/api/decks/demo/reset', users[0], { method: 'POST' })).status, 403);
    assert.equal((await request('/api/decks/demo/reset', null, { method: 'POST' })).status, 200);
    assert.equal((await (await request(`/api/decks/${deck.id}`, users[0])).json()).name, 'Alice deck');
    assert.equal((await request(`/api/decks/${deck.id}`, users[0], {
      method: 'PATCH', body: JSON.stringify({ action: 'set-name', name: 'Updated' })
    })).status, 200);
    assert.equal((await (await request(`/api/decks/${deck.id}/view`, users[0])).json()).deck.name, 'Updated');
  } finally {
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
    await fs.rm(directory, { recursive: true, force: true });
  }
});
