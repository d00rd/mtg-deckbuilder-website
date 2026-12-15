import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import net from 'node:net';
import pg from 'pg';

const connectionString = process.env.PG_TEST_DATABASE_URL;

async function freePort() {
  const server = net.createServer();
  await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  return port;
}

test('migrates a legacy schema without losing decks and supports community writes', {
  skip: !connectionString && 'Set PG_TEST_DATABASE_URL to run PostgreSQL integration tests',
  timeout: 60000
}, async () => {
  const schema = `arcaneforge_test_${randomBytes(8).toString('hex')}`;
  const freshSchema = `${schema}_fresh`;
  const local = ['localhost', '127.0.0.1', '::1'].includes(new URL(connectionString).hostname);
  const client = new pg.Client({
    connectionString,
    ssl: local ? false : { rejectUnauthorized: false }
  });
  let server;
  let logs = '';
  let createdSchema = false;
  let createdFreshSchema = false;
  await client.connect();
  try {
    await client.query(`CREATE SCHEMA "${schema}"`);
    createdSchema = true;
    await client.query(`SET search_path TO "${schema}", public`);
    await client.query(`
      CREATE TABLE users (
        id UUID PRIMARY KEY, provider TEXT NOT NULL CHECK (provider IN ('github', 'google')),
        provider_id TEXT NOT NULL, email TEXT NOT NULL, display_name TEXT NOT NULL,
        avatar_url TEXT, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), UNIQUE (provider, provider_id)
      );
      CREATE TABLE cards (
        id TEXT PRIMARY KEY, name TEXT NOT NULL, data JSONB NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE TABLE decks (
        id TEXT PRIMARY KEY, name TEXT NOT NULL, format TEXT NOT NULL CHECK (format IN ('commander', 'modern', 'standard')),
        description TEXT NOT NULL DEFAULT '', created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), user_id UUID REFERENCES users(id)
      );
      CREATE TABLE deck_cards (
        deck_id TEXT NOT NULL REFERENCES decks(id) ON DELETE CASCADE,
        card_id TEXT NOT NULL REFERENCES cards(id) ON DELETE RESTRICT,
        zone TEXT NOT NULL CHECK (zone IN ('commander', 'mainboard', 'sideboard')),
        quantity INTEGER NOT NULL CHECK (quantity > 0),
        PRIMARY KEY (deck_id, card_id, zone)
      );
      INSERT INTO users (id, provider, provider_id, email, display_name)
        VALUES ('11111111-1111-4111-8111-111111111111', 'github', 'legacy-user', 'legacy@example.test', 'Legacy User');
      INSERT INTO cards (id, name, data)
        VALUES ('old-card', 'Old Card', '{"id":"old-card","name":"Old Card","type_line":"Legendary Creature","cmc":2}');
      INSERT INTO decks (id, name, format, user_id)
        VALUES ('old-deck', 'Existing deck', 'commander', '11111111-1111-4111-8111-111111111111');
      INSERT INTO deck_cards VALUES ('old-deck', 'old-card', 'commander', 1);
    `);

    const port = await freePort();
    const base = `http://127.0.0.1:${port}`;
    async function start(activeSchema = schema) {
      server = spawn(process.execPath, ['server/index.js'], {
        env: {
          ...process.env,
          DATABASE_URL: connectionString,
          REDIS_URL: '',
          PORT: String(port),
          PGOPTIONS: `-c search_path=${activeSchema},public`,
          VERCEL: ''
        },
        stdio: ['ignore', 'pipe', 'pipe']
      });
      server.stdout.on('data', (data) => { logs += data; });
      server.stderr.on('data', (data) => { logs += data; });
      for (let attempt = 0; attempt < 100; attempt++) {
        if (server.exitCode !== null) throw new Error(`Server exited: ${logs}`);
        try {
          const response = await fetch(`${base}/api/health`);
          const health = await response.json();
          if (health.dbConnected) return;
        } catch {
          // Server is still starting.
        }
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      throw new Error(`PostgreSQL did not become ready: ${logs}`);
    }
    async function stop() {
      if (server && server.exitCode === null) {
        const exited = new Promise((resolve) => server.once('exit', resolve));
        server.kill();
        await exited;
      }
      server = null;
    }
    async function request(path, options = {}) {
      const response = await fetch(`${base}${path}`, options);
      assert.ok(response.ok, `${options.method || 'GET'} ${path}: ${response.status} ${await response.clone().text()}\n${logs}`);
      return response.status === 204 ? null : response.json();
    }
    const json = (body, token) => ({
      headers: { 'Content-Type': 'application/json', ...(token ? { Cookie: `arcane_session=${token}` } : {}) },
      body: JSON.stringify(body)
    });
    async function createSession(name) {
      const id = randomUUID();
      const token = randomBytes(32).toString('hex');
      await client.query(
        `INSERT INTO users (id, provider, provider_id, email, display_name) VALUES ($1, 'google', $2, $3, $4)`,
        [id, id, `${id}@example.test`, name]
      );
      await client.query(
        `INSERT INTO community_sessions (token_hash, user_id, expires_at) VALUES ($1, $2, NOW() + INTERVAL '1 day')`,
        [createHash('sha256').update(token).digest('hex'), id]
      );
      return { token };
    }

    await start();
    assert.equal((await fetch(`${base}/api/decks/old-deck`)).status, 404);
    assert.equal((await client.query("SELECT commander_card_id FROM decks WHERE id = 'old-deck'")).rows[0].commander_card_id, 'old-card');

    await request('/api/decks/new-deck', {
      method: 'PUT',
      ...json({ name: 'New deck', format: 'modern', entries: [{ card: { id: 'new-card', name: 'New Card' }, quantity: 1, zone: 'mainboard' }] })
    });
    const sharedCard = { id: 'batch-card', name: 'Batch Card', color_identity: ['U', 'R'] };
    await request('/api/decks/batch-deck', {
      method: 'PUT',
      ...json({ name: 'Batch deck', entries: [
        { card: sharedCard, quantity: 1, zone: 'mainboard' },
        { card: sharedCard, quantity: 2, zone: 'sideboard' },
        { card: sharedCard, quantity: 3, zone: 'mainboard' }
      ] })
    });
    const batchRows = await client.query(
      "SELECT card_id, zone, quantity FROM deck_cards WHERE deck_id = 'batch-deck' ORDER BY zone"
    );
    assert.deepEqual(batchRows.rows, [
      { card_id: 'batch-card', zone: 'mainboard', quantity: 3 },
      { card_id: 'batch-card', zone: 'sideboard', quantity: 2 }
    ]);
    assert.deepEqual((await client.query("SELECT color_identity FROM cards WHERE scryfall_id = 'batch-card'")).rows[0].color_identity, ['U', 'R']);
    const invalidBatch = await fetch(`${base}/api/decks/invalid-batch`, {
      method: 'PUT',
      ...json({ name: 'Invalid batch', entries: [{ card: { id: 'rollback-card', name: 'Rollback' }, zone: 'invalid' }] })
    });
    assert.equal(invalidBatch.status, 500);
    assert.equal((await client.query("SELECT count(*)::int AS count FROM cards WHERE scryfall_id = 'rollback-card'")).rows[0].count, 0);
    const author = await createSession('Author');
    const reviewer = await createSession('Reviewer');
    assert.deepEqual(await request('/api/decks', { headers: { Cookie: `arcane_session=${author.token}` } }), []);
    await request('/api/decks/author-deck', {
      method: 'PUT',
      ...json({ name: 'Author deck', format: 'modern', entries: [{ card: { id: 'old-card', name: 'Old Card' }, quantity: 1, zone: 'mainboard' }] }, author.token)
    });
    assert.equal((await request('/api/decks', { headers: { Cookie: `arcane_session=${author.token}` } })).length, 1);
    assert.equal((await fetch(`${base}/api/decks/author-deck`, { headers: { Cookie: `arcane_session=${reviewer.token}` } })).status, 404);
    const collision = await fetch(`${base}/api/decks/author-deck`, {
      method: 'PUT', ...json({ name: 'Other deck', entries: [] }, reviewer.token)
    });
    assert.equal(collision.status, 409);
    const post = await request('/api/community/decks', {
      method: 'POST', ...json({ sourceDeckId: 'author-deck', title: 'Shared deck', description: 'Description', tags: [] }, author.token)
    });
    const cardMatches = await request('/api/community/decks?card=old%20card');
    assert.ok(cardMatches.decks.some((deck) => deck.id === post.id));
    assert.equal((await request('/api/community/decks?card=old')).total, 0);
    const compared = await request('/api/decks/compare', {
      method: 'POST', ...json({ ids: ['author-deck'], communityDeckId: post.id }, author.token)
    });
    assert.deepEqual(compared.overlap.shared, ['Old Card']);
    const deniedComparison = await fetch(`${base}/api/decks/compare`, {
      method: 'POST', ...json({ ids: ['author-deck'], communityDeckId: post.id }, reviewer.token)
    });
    assert.equal(deniedComparison.status, 404);
    const firstSnapshot = await request('/api/decks/author-deck', {
      method: 'PATCH', ...json({ action: 'snapshot', name: 'First' }, author.token)
    });
    const versionId = firstSnapshot.deck.versions[0].id;
    await request('/api/decks/author-deck', {
      method: 'PATCH', ...json({ action: 'add-card', card: { id: 'new-card', name: 'New Card' }, zone: 'sideboard' }, author.token)
    });
    await request('/api/decks/author-deck', {
      method: 'PATCH', ...json({ action: 'snapshot', name: 'Second' }, author.token)
    });
    await request('/api/decks/author-deck', {
      method: 'PATCH', ...json({ action: 'restore-version', versionId }, author.token)
    });
    await request('/api/decks/author-deck', {
      method: 'PATCH', ...json({ action: 'add-card', card: { id: 'new-card', name: 'New Card' }, zone: 'mainboard' }, author.token)
    });
    const branchSnapshot = await request('/api/decks/author-deck', {
      method: 'PATCH', ...json({ action: 'snapshot', name: 'Branch' }, author.token)
    });
    assert.equal(branchSnapshot.deck.versions[0].parentVersionId, versionId);
    const undo = await request('/api/decks/author-deck', {
      method: 'PATCH', ...json({
        action: 'undo-version', versionId: branchSnapshot.deck.versions[0].id, parentVersionId: versionId
      }, author.token)
    });
    assert.equal(undo.deck.appliedVersionId, versionId);
    await request(`/api/community/decks/${post.id}/rating`, { method: 'PUT', ...json({ stars: 4 }, reviewer.token) });
    await request(`/api/community/decks/${post.id}/comments`, { method: 'POST', ...json({ body: 'Nice deck' }, reviewer.token) });
    await stop();
    await start();
    const published = await request(`/api/community/decks/${post.id}`);
    assert.equal(published.deck.entries[0].card.id, 'old-card');
    assert.equal(published.rating.count, 1);
    assert.equal((await request(`/api/community/decks/${post.id}/comments`)).total, 1);
    assert.equal((await request('/api/decks/new-deck')).entries[0].card.id, 'new-card');
    const persistedDeck = await request('/api/decks/author-deck', { headers: { Cookie: `arcane_session=${author.token}` } });
    assert.equal(persistedDeck.appliedVersionId, versionId);
    assert.equal(persistedDeck.versions[0].parentVersionId, versionId);
    assert.equal(persistedDeck.versions.length, 3);
    await request('/api/decks/demo/reset', { method: 'POST' });
    assert.equal((await request('/api/decks/author-deck', { headers: { Cookie: `arcane_session=${author.token}` } })).name, 'Author deck');
    assert.equal((await client.query("SELECT COUNT(*)::int AS count FROM decks WHERE id = 'old-deck'")).rows[0].count, 1);
    assert.equal((await client.query("SELECT provider FROM users WHERE provider_id = 'legacy-user'")).rows[0].provider, 'github');
    await stop();

    await client.query(`CREATE SCHEMA "${freshSchema}"`);
    createdFreshSchema = true;
    await start(freshSchema);
    assert.ok((await request('/api/decks')).length > 0);
    await client.query(`SET search_path TO "${freshSchema}", public`);
    const newProfile = await createSession('New profile');
    await createSession('Another profile');
    await stop();
    await start(freshSchema);
    const profile = await request('/api/community/profile', {
      headers: { Cookie: `arcane_session=${newProfile.token}` }
    });
    assert.equal(profile.user.displayName, 'New profile');
    await stop();
  } finally {
    if (server && server.exitCode === null) {
      const exited = new Promise((resolve) => server.once('exit', resolve));
      server.kill();
      await exited;
    }
    if (createdFreshSchema) await client.query(`DROP SCHEMA "${freshSchema}" CASCADE`);
    if (createdSchema) await client.query(`DROP SCHEMA "${schema}" CASCADE`);
    await client.end();
  }
});
