import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { versionMatchesDeck } from '../src/versionUtils.js';

test('supports deck clone, budgets, versions, comparison, recommendations and exports', async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'arcaneforge-features-'));
  process.env.DECK_DATA_DIR = directory;
  process.env.DATABASE_URL = '';
  process.env.VERCEL = '1';

  const originalFetch = globalThis.fetch;
  let server;
  try {
    const { default: app } = await import('../backend/server.js');
    server = await new Promise((resolve) => {
      const listener = app.listen(0, '127.0.0.1', () => resolve(listener));
    });
    const base = `http://127.0.0.1:${server.address().port}`;
    const request = (url, method = 'GET', body) => originalFetch(`${base}${url}`, {
      method,
      ...(body === undefined ? {} : {
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body)
      })
    });

    const deckA = await (await request('/api/decks')).json();
    const source = deckA[0];
    assert.ok(source.id);

    const cloneResponse = await request(`/api/decks/${source.id}/clone`, 'POST');
    assert.equal(cloneResponse.status, 201);
    const clone = await cloneResponse.json();
    assert.equal(clone.name, `${source.name} (Copy)`);

    const budgetResponse = await request(`/api/decks/${clone.id}`, 'PATCH', {
      action: 'set-budget',
      budget: { limit: 250, currency: 'USD' }
    });
    assert.equal(budgetResponse.status, 200);
    assert.equal((await budgetResponse.json()).deck.budget.limit, 250);

    const snapshotResponse = await request(`/api/decks/${clone.id}`, 'PATCH', {
      action: 'snapshot',
      name: 'Before changes'
    });
    assert.equal(snapshotResponse.status, 200);
    const snapshot = await snapshotResponse.json();
    assert.equal(snapshot.deck.versions.length, 1);
    const firstVersion = snapshot.deck.versions[0];
    assert.equal(snapshot.deck.appliedVersionId, firstVersion.id);
    assert.equal(firstVersion.parentVersionId, null);
    assert.equal((await (await request(`/api/decks/${clone.id}`)).json()).appliedVersionId, firstVersion.id);
    const unchanged = await request(`/api/decks/${clone.id}`, 'PATCH', { action: 'snapshot', name: 'Duplicate' });
    assert.equal(unchanged.status, 409);
    assert.match((await unchanged.json()).error, /no card or format changes/i);
    await request(`/api/decks/${clone.id}`, 'PATCH', { action: 'set-name', name: 'Renamed copy' });
    const renamedOnly = await request(`/api/decks/${clone.id}`, 'PATCH', { action: 'snapshot' });
    assert.equal(renamedOnly.status, 409);

    const compareResponse = await request('/api/decks/compare', 'POST', {
      ids: [source.id, clone.id]
    });
    assert.equal(compareResponse.status, 200);
    const comparison = await compareResponse.json();
    assert.equal(comparison.overlap.sharedCount, new Set(
      source.entries.filter((entry) => entry.zone !== 'sideboard').map((entry) => entry.card.name)
    ).size);

    const shared = source.entries.find((entry) => entry.zone !== 'sideboard');
    const communityCard = { id: 'community-only', name: 'Community Only', type_line: 'Creature', cmc: 2 };
    const now = new Date().toISOString();
    await fs.writeFile(path.join(directory, 'community.json'), JSON.stringify({
      profiles: [{ id: 'author', displayName: 'Community Author' }], sessions: [],
      decks: [{
        id: 'public-deck', authorId: 'author', title: 'Published deck', description: '',
        format: source.format, tags: [], createdAt: now, updatedAt: now,
        entries: [shared, { card: communityCard, quantity: 1, zone: 'mainboard' }]
      }], ratings: [], comments: []
    }));
    const publicCompare = await request('/api/decks/compare', 'POST', {
      ids: [source.id], communityDeckId: 'public-deck'
    });
    assert.equal(publicCompare.status, 200);
    const publicComparison = await publicCompare.json();
    assert.equal(publicComparison.decks[1].deck.name, 'Published deck');
    assert.deepEqual(publicComparison.overlap.shared, [shared.card.name]);
    assert.deepEqual(publicComparison.overlap.uniqueToB, ['Community Only']);
    const missingPublic = await request('/api/decks/compare', 'POST', {
      ids: [source.id], communityDeckId: 'missing'
    });
    assert.equal(missingPublic.status, 404);
    const missingPrivate = await request('/api/decks/compare', 'POST', {
      ids: ['missing'], communityDeckId: 'public-deck'
    });
    assert.equal(missingPrivate.status, 404);

    const recommendationsResponse = await request(`/api/decks/${source.id}/recommendations`, 'POST');
    assert.equal(recommendationsResponse.status, 200);
    assert.ok(Array.isArray((await recommendationsResponse.json()).recommendations));

    for (const format of ['arena', 'csv', 'mtgo']) {
      const response = await request(`/api/decks/${source.id}/export?format=${format}`);
      assert.equal(response.status, 200);
      assert.ok((await response.text()).length > 0);
    }

    const edited = await (await request(`/api/decks/${clone.id}`, 'PATCH', {
      action: 'add-card', card: communityCard, zone: 'sideboard'
    })).json();
    assert.equal(edited.deck.appliedVersionId, firstVersion.id);
    assert.equal(versionMatchesDeck(firstVersion, edited.deck), false);
    const second = await (await request(`/api/decks/${clone.id}`, 'PATCH', {
      action: 'snapshot', name: 'After changes'
    })).json();
    const secondVersion = second.deck.versions[0];
    assert.equal(second.deck.appliedVersionId, secondVersion.id);
    assert.equal(secondVersion.parentVersionId, firstVersion.id);
    const restored = await (await request(`/api/decks/${clone.id}`, 'PATCH', {
      action: 'restore-version', versionId: firstVersion.id
    })).json();
    assert.equal(restored.deck.appliedVersionId, firstVersion.id);
    assert.equal(versionMatchesDeck(firstVersion, restored.deck), true);
    assert.equal((await (await request(`/api/decks/${clone.id}`)).json()).appliedVersionId, firstVersion.id);
    await request(`/api/decks/${clone.id}`, 'PATCH', {
      action: 'add-card', card: { id: 'branch-card', name: 'Branch Card' }, zone: 'mainboard'
    });
    const branch = await (await request(`/api/decks/${clone.id}`, 'PATCH', {
      action: 'snapshot', name: 'Branch'
    })).json();
    assert.equal(branch.deck.versions[0].parentVersionId, firstVersion.id);
    assert.equal(branch.deck.versions[1].id, secondVersion.id);
    assert.equal((await (await request(`/api/decks/${clone.id}`)).json()).versions[0].parentVersionId, firstVersion.id);
    const branchId = branch.deck.versions[0].id;
    const staleUndo = await request(`/api/decks/${clone.id}`, 'PATCH', {
      action: 'undo-version', versionId: secondVersion.id, parentVersionId: firstVersion.id
    });
    assert.equal(staleUndo.status, 409);
    const wrongParent = await request(`/api/decks/${clone.id}`, 'PATCH', {
      action: 'undo-version', versionId: branchId, parentVersionId: secondVersion.id
    });
    assert.equal(wrongParent.status, 409);
    await request(`/api/decks/${clone.id}`, 'PATCH', {
      action: 'add-card', card: { id: 'unsaved-card', name: 'Unsaved Card' }, zone: 'mainboard'
    });
    const undoResponse = await request(`/api/decks/${clone.id}`, 'PATCH', {
      action: 'undo-version', versionId: branchId, parentVersionId: firstVersion.id
    });
    assert.equal(undoResponse.status, 200);
    const undone = await undoResponse.json();
    assert.equal(undone.deck.appliedVersionId, firstVersion.id);
    assert.equal(versionMatchesDeck(firstVersion, undone.deck), true);
    assert.deepEqual(undone.deck.versions.map((version) => version.id), [branchId, secondVersion.id, firstVersion.id]);
    assert.equal((await (await request(`/api/decks/${clone.id}`)).json()).appliedVersionId, firstVersion.id);
    const undoRoot = await request(`/api/decks/${clone.id}`, 'PATCH', {
      action: 'undo-version', versionId: firstVersion.id, parentVersionId: secondVersion.id
    });
    assert.equal(undoRoot.status, 409);

    const legacy = { ...source, id: 'legacy-versions', versions: [secondVersion, firstVersion] };
    delete legacy.appliedVersionId;
    await request('/api/decks/legacy-versions', 'PUT', legacy);
    assert.equal((await request('/api/decks/legacy-versions', 'PATCH', { action: 'snapshot' })).status, 409);
    await request('/api/decks/legacy-versions', 'PATCH', {
      action: 'add-card', card: { id: 'legacy-card', name: 'Legacy Card' }, zone: 'mainboard'
    });
    const legacySnapshot = await (await request('/api/decks/legacy-versions', 'PATCH', { action: 'snapshot' })).json();
    assert.equal(legacySnapshot.deck.versions[0].parentVersionId, secondVersion.id);
    assert.equal(legacySnapshot.deck.versions[0].parentInferred, true);

    const legacyVersions = [secondVersion, firstVersion].map(({ parentVersionId: _parentVersionId, ...version }) => version);
    await request('/api/decks/legacy-undo', 'PUT', {
      ...source, id: 'legacy-undo', entries: secondVersion.entries,
      versions: legacyVersions, appliedVersionId: secondVersion.id
    });
    const undoLegacy = await request('/api/decks/legacy-undo', 'PATCH', {
      action: 'undo-version', versionId: secondVersion.id, parentVersionId: firstVersion.id
    });
    assert.equal(undoLegacy.status, 200);
    assert.equal((await undoLegacy.json()).deck.appliedVersionId, firstVersion.id);

    await request('/api/decks/orphan-undo', 'PUT', {
      ...source, id: 'orphan-undo',
      versions: [{ ...secondVersion, parentVersionId: 'pruned' }], appliedVersionId: secondVersion.id
    });
    const undoOrphan = await request('/api/decks/orphan-undo', 'PATCH', {
      action: 'undo-version', versionId: secondVersion.id, parentVersionId: 'pruned'
    });
    assert.equal(undoOrphan.status, 409);

    const copied = await (await request(`/api/decks/${clone.id}/clone`, 'POST')).json();
    assert.equal(copied.appliedVersionId, null);
    assert.deepEqual(copied.versions, []);
  } finally {
    if (server) await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
    globalThis.fetch = originalFetch;
    await fs.rm(directory, { recursive: true, force: true });
  }
});
