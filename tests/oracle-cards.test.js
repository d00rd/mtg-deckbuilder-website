import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { gzipSync } from 'node:zlib';
import { createOracleCards, downloadOracleCards } from '../backend/oracle-cards.js';

test('downloads and decompresses a snapshot usable by the local index', async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'oracle-download-'));
  const file = path.join(directory, 'cards.jsonl');
  const card = { id: '1', name: 'Sol Ring', games: ['paper'] };
  const calls = [];
  try {
    await downloadOracleCards(file, {
      request: async (url) => {
        calls.push(url);
        return calls.length === 1
          ? Response.json({ jsonl_download_uri: 'https://data.scryfall.io/cards.jsonl.gz' })
          : new Response(gzipSync(`${JSON.stringify(card)}\n`));
      }
    });
    assert.equal(calls[0], 'https://api.scryfall.com/bulk-data/oracle-cards');
    assert.equal(calls[1], 'https://data.scryfall.io/cards.jsonl.gz');
    assert.deepEqual(await createOracleCards(file).named('Sol Ring'), card);
    assert.deepEqual(await fs.readdir(directory), ['cards.jsonl']);
  } finally {
    await fs.rm(directory, { recursive: true, force: true });
  }
});

test('leaves no snapshot or temporary file when a download is corrupt', async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'oracle-download-'));
  const file = path.join(directory, 'cards.jsonl');
  try {
    await assert.rejects(downloadOracleCards(file, {
      request: async (url) => url.includes('bulk-data')
        ? Response.json({ jsonl_download_uri: 'https://data.scryfall.io/cards.jsonl.gz' })
        : new Response('not gzip')
    }));
    assert.deepEqual(await fs.readdir(directory), []);
  } finally {
    await fs.rm(directory, { recursive: true, force: true });
  }
});

test('does not replace a snapshot created by another process during download', async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'oracle-download-'));
  const file = path.join(directory, 'cards.jsonl');
  try {
    await fs.writeFile(file, 'existing');
    await downloadOracleCards(file, {
      request: async (url) => url.includes('bulk-data')
        ? Response.json({ jsonl_download_uri: 'https://data.scryfall.io/cards.jsonl.gz' })
        : new Response(gzipSync('new snapshot'))
    });
    assert.equal(await fs.readFile(file, 'utf8'), 'existing');
    assert.deepEqual(await fs.readdir(directory), ['cards.jsonl']);
  } finally {
    await fs.rm(directory, { recursive: true, force: true });
  }
});

test('looks up names and faces and searches the snapshot with app filters', async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'oracle-cards-'));
  const file = path.join(directory, 'cards.jsonl');
  const cards = [
    { id: '1', name: 'Jace // Vryn', card_faces: [{ name: 'Jace' }, { name: 'Vryn' }], games: ['paper'], type_line: 'Creature', color_identity: ['U'], edhrec_rank: 10, legalities: { commander: 'legal' }, prices: { usd: '2.50', eur: '5.00' } },
    { id: '2', name: 'Élite Dragon', games: ['paper'], type_line: 'Creature — Dragon', color_identity: ['U', 'R'], edhrec_rank: 1, prices: { usd: '5.00', eur: null } },
    { id: '3', name: 'Digital Dragon', games: ['arena'], type_line: 'Creature — Dragon', color_identity: ['U', 'R'] },
    { id: '4', name: 'Jace', games: ['paper'], type_line: 'Planeswalker', color_identity: ['U', 'R'] },
    { id: '5', name: 'Sear', games: ['paper'], color_identity: ['R'], edhrec_rank: 1000 },
    { id: '6', name: 'Searing Spear', games: ['paper'], color_identity: ['R'], edhrec_rank: 1 }
  ];
  try {
    await fs.writeFile(file, cards.map((card) => JSON.stringify(card)).join('\r\n'), 'utf8');
    const oracle = createOracleCards(file);
    assert.equal((await oracle.named('  JACE  ')).id, '4');
    assert.equal((await oracle.named('Vryn')).id, '1');
    assert.equal((await oracle.named('élite dragon')).id, '2');
    assert.equal(await oracle.named('Unknown'), null);
    const result = await oracle.search('game:paper dragon t:creature id>=U');
    assert.equal(result.total, 1);
    assert.equal(result.cards[0].name, 'Élite Dragon');
    assert.deepEqual((await oracle.search('game:paper id<=U')).cards.map((card) => card.id), ['1']);
    assert.deepEqual((await oracle.search('f:commander')).cards.map((card) => card.id), ['1']);
    assert.deepEqual((await oracle.search('game:paper usd>=2.50 usd<=5.00')).cards.map((card) => card.id), ['2', '1']);
    assert.deepEqual((await oracle.search('game:paper eur<=5.00')).cards.map((card) => card.id), ['1']);
    assert.deepEqual((await oracle.search('game:paper usd<=2.49')).cards, []);
    assert.equal((await oracle.search('game:paper name:Sear')).cards[0].name, 'Sear');
    await assert.rejects(oracle.search('game:paper o:flying'), { status: 429 });
  } finally {
    await fs.rm(directory, { recursive: true, force: true });
  }
});
