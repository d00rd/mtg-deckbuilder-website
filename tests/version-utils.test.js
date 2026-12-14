import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getSnapshotState, getVersionChanges, getVersionGraph, versionMatchesDeck } from '../src/versionUtils.js';

const entry = (name, quantity, zone = 'mainboard') => ({ card: { name }, quantity, zone });

test('compares quantities, zones, format and name against the previous snapshot', () => {
  const previous = {
    name: 'Old name', format: 'modern',
    entries: [entry('Bolt', 2), entry('Island', 1), entry('Bolt', 1, 'sideboard')]
  };
  const current = {
    name: 'New name', format: 'standard',
    entries: [entry('Bolt', 3), entry('Island', 1, 'sideboard'), entry('New card', 1)]
  };
  assert.deepEqual(getVersionChanges(previous, current), {
    nameChanged: true,
    formatChanged: true,
    cards: [
      { name: 'Bolt', zone: 'mainboard', delta: 1 },
      { name: 'Bolt', zone: 'sideboard', delta: -1 },
      { name: 'Island', zone: 'mainboard', delta: -1 },
      { name: 'Island', zone: 'sideboard', delta: 1 },
      { name: 'New card', zone: 'mainboard', delta: 1 }
    ]
  });
  assert.equal(versionMatchesDeck(previous, current), false);
});

test('applied snapshot comparison ignores ordering, card metadata, deck name and budget', () => {
  const version = { name: 'Original', format: 'modern', entries: [entry('Bolt', 2), entry('Island', 1)] };
  const deck = {
    name: 'Renamed', format: 'modern', budget: { limit: 50 },
    entries: [entry('Island', 1), { ...entry('Bolt', 2), card: { name: 'Bolt', prices: { usd: '4' } } }]
  };
  assert.equal(versionMatchesDeck(version, deck), true);
  assert.deepEqual(getVersionChanges(version, { ...version, entries: [...version.entries].reverse() }).cards, []);
});

test('snapshot eligibility uses the applied parent, or a matching legacy version', () => {
  const first = { id: 'a', name: 'A', format: 'modern', entries: [entry('Bolt', 1)] };
  const second = { id: 'b', name: 'B', format: 'modern', entries: [entry('Bolt', 2)] };
  const deck = { ...first, versions: [second, first], appliedVersionId: 'b' };
  assert.equal(getSnapshotState(deck).matching, null);
  assert.equal(getSnapshotState(deck).parent.id, 'b');
  const legacy = getSnapshotState({ ...deck, appliedVersionId: null });
  assert.equal(legacy.matching.id, 'a');
  assert.equal(legacy.inferredParent, true);
  assert.equal(getSnapshotState({ ...deck, entries: [entry('Bolt', 3)], appliedVersionId: null }).parent.id, 'b');
});

test('graph follows parent links, infers legacy ancestry and separates branches', () => {
  const versions = [
    { id: 'd', parentVersionId: 'a' },
    { id: 'c', parentVersionId: 'b' },
    { id: 'b' },
    { id: 'a' }
  ];
  const graph = getVersionGraph(versions);
  const [branch, tip, middle, root] = graph.nodes;
  assert.equal(middle.parentId, 'a');
  assert.equal(middle.inferred, true);
  assert.equal(root.parentId, null);
  assert.equal(tip.color, middle.color);
  assert.equal(middle.color, root.color);
  assert.notEqual(branch.color, root.color);
  assert.ok(graph.laneCount >= 2);
  assert.equal(tip.incoming[0].color, branch.color);
  assert.equal(middle.incoming[0].color, branch.color);
  assert.ok(middle.segments.some((segment) => segment.from !== segment.to));
  const missing = getVersionGraph([{ id: 'new', parentVersionId: 'pruned' }]).nodes[0];
  assert.equal(missing.missingParent, true);
  assert.deepEqual(missing.segments, []);
});
