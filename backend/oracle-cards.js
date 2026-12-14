import { createReadStream, createWriteStream } from 'node:fs';
import { link, open, stat, unlink } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { createGunzip } from 'node:zlib';

export async function downloadOracleCards(filePath, { request = fetch } = {}) {
  const headers = { 'User-Agent': 'ArcaneForge-SchoolProject/1.0', Accept: 'application/json' };
  const metadataResponse = await request('https://api.scryfall.com/bulk-data/oracle-cards', { headers });
  if (!metadataResponse.ok) throw new Error(`Scryfall bulk metadata request failed (${metadataResponse.status})`);
  const metadata = await metadataResponse.json();
  if (typeof metadata.jsonl_download_uri !== 'string' || !metadata.jsonl_download_uri.startsWith('https://')) {
    throw new Error('Scryfall bulk metadata has no valid JSONL download URL');
  }
  const response = await request(metadata.jsonl_download_uri, { headers });
  if (!response.ok || !response.body) throw new Error(`Scryfall bulk download failed (${response.status})`);

  const temporary = `${filePath}.${randomUUID()}.tmp`;
  try {
    await pipeline(Readable.fromWeb(response.body), createGunzip(), createWriteStream(temporary, { flags: 'wx' }));
    if (!(await stat(temporary)).size) throw new Error('Downloaded Oracle card snapshot is empty');
    try {
      await link(temporary, filePath);
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
    }
  } finally {
    await unlink(temporary).catch((error) => {
      if (error.code !== 'ENOENT') throw error;
    });
  }
}

const normalize = (value) => value.trim().toLowerCase();

export function createOracleCards(filePath) {
  let indexPromise;

  async function loadIndex() {
    const cards = [];
    const names = new Map();
    const faces = new Map();
    let remaining = Buffer.alloc(0);
    let offset = 0;

    function addLine(line, length) {
      if (!line.length || !line.toString('utf8').trim()) return;
      const card = JSON.parse(line.toString('utf8'));
      if (typeof card.name !== 'string' || !card.id) {
        throw new Error(`Invalid Oracle card at byte ${offset}`);
      }
      const entry = {
        offset, length, name: normalize(card.name),
        type: normalize(card.type_line || ''),
        colors: card.color_identity || [],
        games: card.games || [],
        prices: card.prices || {},
        commanderLegal: card.legalities?.commander === 'legal',
        rank: card.edhrec_rank ?? Infinity
      };
      cards.push(entry);
      const name = normalize(card.name);
      names.set(name, names.has(name) ? null : entry);
      for (const face of new Set((card.card_faces || []).map((item) => item.name).filter(Boolean).map(normalize))) {
        faces.set(face, faces.has(face) ? null : entry);
      }
    }

    for await (const chunk of createReadStream(filePath)) {
      const buffer = remaining.length ? Buffer.concat([remaining, chunk]) : chunk;
      let start = 0;
      let newline;
      while ((newline = buffer.indexOf(10, start)) !== -1) {
        const line = buffer.subarray(start, newline);
        addLine(line, line.length);
        offset += line.length + 1;
        start = newline + 1;
      }
      remaining = buffer.subarray(start);
    }
    if (remaining.length) addLine(remaining, remaining.length);
    if (!cards.length) throw new Error('Oracle card snapshot is empty');
    return { cards, names, faces };
  }

  function index() {
    if (!indexPromise) {
      indexPromise = loadIndex().catch((error) => {
        indexPromise = null;
        throw error;
      });
    }
    return indexPromise;
  }

  async function readCards(entries) {
    const file = await open(filePath, 'r');
    try {
      const cards = [];
      for (const entry of entries) {
        const buffer = Buffer.alloc(entry.length);
        let bytesRead = 0;
        while (bytesRead < entry.length) {
          const result = await file.read(buffer, bytesRead, entry.length - bytesRead, entry.offset + bytesRead);
          if (!result.bytesRead) throw new Error('Oracle card snapshot changed while reading; restart the server');
          bytesRead += result.bytesRead;
        }
        cards.push(JSON.parse(buffer.toString('utf8')));
      }
      return cards;
    } finally {
      await file.close();
    }
  }

  async function named(name) {
    const { names, faces } = await index();
    const key = normalize(name);
    const entry = names.has(key) ? names.get(key) : faces.get(key);
    if (!entry) return null;
    return (await readCards([entry]))[0];
  }

  async function search(query) {
    const terms = [];
    const predicates = [];
    let nameSearch = false;
    for (const token of query.trim().split(/\s+/)) {
      let match;
      if (!token) continue;
      if (/^game:paper$/i.test(token)) predicates.push((card) => card.games.includes('paper'));
      else if (/^f:commander$/i.test(token)) predicates.push((card) => card.commanderLegal);
      else if ((match = token.match(/^name:([\p{L}\p{N}',./-]+)$/iu))) {
        nameSearch = true;
        terms.push(normalize(match[1]));
      }
      else if ((match = token.match(/^t:([a-z]+)$/i))) {
        const type = normalize(match[1]);
        predicates.push((card) => card.type.includes(type));
      } else if ((match = token.match(/^id(>=|<=)([wubrg]+)$/i))) {
        const colors = match[2].toUpperCase().split('');
        predicates.push(match[1] === '>='
          ? (card) => colors.every((color) => card.colors.includes(color))
          : (card) => card.colors.every((color) => colors.includes(color)));
      } else if (/^id:c$/i.test(token)) predicates.push((card) => card.colors.length === 0);
      else if ((match = token.match(/^(usd|eur)(>=|<=)(\d+(?:\.\d+)?)$/i))) {
        const currency = match[1].toLowerCase();
        const limit = Number(match[3]);
        predicates.push((card) => {
          const value = card.prices[currency];
          if (value == null || value === '' || !Number.isFinite(Number(value))) return false;
          return match[2] === '>=' ? Number(value) >= limit : Number(value) <= limit;
        });
      }
      else if (/^[\p{L}\p{N}',./-]+$/u.test(token) && !/^or$/i.test(token)) terms.push(normalize(token));
      else {
        const error = new Error('Scryfall is rate-limited; local search supports only card names and the app’s color, type and price filters.');
        error.status = 429;
        throw error;
      }
    }
    const matches = (await index()).cards
      .filter((card) => terms.every((term) => card.name.includes(term)) && predicates.every((predicate) => predicate(card)))
      .sort((a, b) => {
        if (nameSearch) {
          const exactName = terms.join(' ');
          const exactMatch = Number(a.name !== exactName) - Number(b.name !== exactName);
          if (exactMatch) return exactMatch;
        }
        return a.rank - b.rank || a.name.localeCompare(b.name);
      });
    return { cards: await readCards(matches.slice(0, 40)), total: matches.length };
  }

  return { named, search };
}
