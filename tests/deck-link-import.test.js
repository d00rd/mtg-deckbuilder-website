import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getLinkImportProvider, importDecklistFromUrl } from '../backend/deck-import.js';

test('builds safe provider API URLs for public deck links', () => {
  assert.equal(
    getLinkImportProvider('https://www.moxfield.com/decks/example-id').apiUrl,
    'https://api2.moxfield.com/v3/decks/all/example-id'
  );
  assert.equal(
    getLinkImportProvider('https://archidekt.com/decks/12345/').apiUrl,
    'https://archidekt.com/api/decks/12345/'
  );
  assert.throws(() => getLinkImportProvider('https://example.com/decks/123'), /Only Moxfield and Archidekt/);
});

test('converts Moxfield and Archidekt API responses to decklist text', async () => {
  const moxfield = await importDecklistFromUrl(
    'https://moxfield.com/decks/mox-id',
    async (url) => {
      assert.equal(url, 'https://api2.moxfield.com/v3/decks/all/mox-id');
      return Response.json({
        boards: {
          commanders: { cards: [{ quantity: 1, card: { name: 'Atraxa, Praetors Voice' } }] },
          mainboard: { cards: [{ quantity: 2, card: { name: 'Sol Ring' } }] }
        }
      });
    }
  );
  assert.equal(moxfield.provider, 'moxfield');
  assert.match(moxfield.text, /Commander\n1 Atraxa, Praetors Voice/);
  assert.match(moxfield.text, /Deck\n2 Sol Ring/);

  const archidekt = await importDecklistFromUrl(
    'https://archidekt.com/decks/77',
    async (url) => {
      assert.equal(url, 'https://archidekt.com/api/decks/77/');
      return Response.json({
        cards: [
          { quantity: 1, card: { oracleCard: { name: 'Command Tower' } }, categories: ['Lands'] },
          { quantity: 1, card: { oracleCard: { name: 'Sol Ring' } }, categories: ['Commander'] }
        ]
      });
    }
  );
  assert.match(archidekt.text, /Commander\n1 Sol Ring/);
  assert.match(archidekt.text, /Deck\n1 Command Tower/);
});
