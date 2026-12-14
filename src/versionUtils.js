function cardCounts(entries) {
  const counts = new Map();
  for (const entry of entries || []) {
    const name = entry.card.name;
    const zone = entry.zone || 'mainboard';
    const key = JSON.stringify([name, zone]);
    const previous = counts.get(key);
    counts.set(key, { name, zone, quantity: (previous?.quantity || 0) + Number(entry.quantity) });
  }
  return counts;
}

export function getVersionChanges(previous, current) {
  const before = cardCounts(previous.entries);
  const after = cardCounts(current.entries);
  const cards = [];
  for (const key of new Set([...before.keys(), ...after.keys()])) {
    const item = after.get(key) || before.get(key);
    const delta = (after.get(key)?.quantity || 0) - (before.get(key)?.quantity || 0);
    if (delta) cards.push({ name: item.name, zone: item.zone, delta });
  }
  cards.sort((a, b) => a.name.localeCompare(b.name) || a.zone.localeCompare(b.zone));
  return {
    cards,
    formatChanged: previous.format !== current.format,
    nameChanged: previous.name !== current.name
  };
}

export function versionMatchesDeck(version, deck) {
  const changes = getVersionChanges(version, deck);
  return !changes.formatChanged && changes.cards.length === 0;
}

export function getSnapshotState(deck) {
  const versions = deck.versions || [];
  const applied = versions.find((version) => version.id === deck.appliedVersionId);
  const matching = applied
    ? (versionMatchesDeck(applied, deck) ? applied : null)
    : versions.find((version) => versionMatchesDeck(version, deck));
  return {
    applied: applied || null,
    parent: applied || versions[0] || null,
    matching: matching || null,
    inferredParent: !applied && versions.length > 0
  };
}

export function getVersionGraph(versions) {
  const ids = new Set(versions.map((version) => version.id));
  const nodes = versions.map((version, index) => {
    const inferred = version.parentVersionId === undefined;
    const parentId = inferred ? versions[index + 1]?.id || null : version.parentVersionId;
    return { version, parentId, inferred, missingParent: Boolean(parentId && !ids.has(parentId)) };
  });
  const byId = new Map(nodes.map((node) => [node.version.id, node]));
  const childCounts = new Map();
  let nextColor = 1;
  for (const node of [...nodes].reverse()) {
    const parent = byId.get(node.parentId);
    if (!parent) {
      node.color = node.missingParent ? nextColor++ : 0;
      continue;
    }
    const siblings = childCounts.get(node.parentId) || 0;
    node.color = siblings === 0 ? parent.color : nextColor++;
    childCounts.set(node.parentId, siblings + 1);
  }

  let lanes = [];
  let laneCount = 1;
  for (const node of nodes) {
    node.incoming = lanes.map((line, lane) => ({ lane, color: line.color }));
    if (!lanes.some((line) => line.id === node.version.id)) {
      lanes.push({ id: node.version.id, color: node.color });
    }
    node.lane = lanes.findIndex((line) => line.id === node.version.id);
    const before = [...lanes];
    if (node.parentId && byId.has(node.parentId)) {
      if (lanes.some((line) => line.id === node.parentId)) lanes.splice(node.lane, 1);
      else lanes[node.lane] = { id: node.parentId, color: node.color };
    } else {
      lanes.splice(node.lane, 1);
    }
    node.segments = [];
    before.forEach((line, lane) => {
      const current = line.id === node.version.id;
      const target = current ? node.parentId : line.id;
      const to = lanes.findIndex((next) => next.id === target);
      if (to !== -1) node.segments.push({ from: lane, to, color: current ? node.color : line.color });
    });
    laneCount = Math.max(laneCount, before.length, lanes.length);
  }
  return { nodes, byId, laneCount };
}
