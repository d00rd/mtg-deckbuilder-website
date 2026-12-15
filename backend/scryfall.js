import { createCardCache } from './card-cache.js';

const HEADERS = { 'User-Agent': 'ArcaneForge-SchoolProject/1.0', Accept: 'application/json' };
const SEARCH_LIMIT = 40;

const normalize = (value) => value.trim().toLowerCase().replace(/\s+/g, ' ');
const withSource = (card, source) => ({ ...card, card_data_source: source });

function httpError(message, status) {
  const error = new Error(message);
  error.status = status;
  return error;
}

// Every lookup resolves in the same order: fresh cache, one throttled live request per key,
// then (only when Scryfall rate-limits us) the stale cache entry and the local Oracle snapshot.
export function createScryfallClient({ request = fetch, intervalMs = 120, cache = createCardCache(), oracle } = {}) {
  let queue = Promise.resolve();
  let nextRequestAt = 0;
  let rateLimitedUntil = 0;
  const inflight = new Map();

  function get(url) {
    const result = queue.then(async () => {
      if (Date.now() < rateLimitedUntil) return new Response(null, { status: 429 });
      const delay = Math.max(0, nextRequestAt - Date.now());
      if (delay) await new Promise((resolve) => setTimeout(resolve, delay));
      if (Date.now() < rateLimitedUntil) return new Response(null, { status: 429 });
      nextRequestAt = Date.now() + intervalMs;
      const response = await request(url, { headers: HEADERS });
      if (response.status === 429 && oracle) {
        const retryAfter = response.headers.get('retry-after');
        const seconds = Number(retryAfter);
        const retryDate = retryAfter && !Number.isFinite(seconds) ? Date.parse(retryAfter) : NaN;
        rateLimitedUntil = Number.isFinite(retryDate)
          ? Math.max(Date.now(), retryDate)
          : Date.now() + (retryAfter && Number.isFinite(seconds) && seconds >= 0 ? seconds * 1000 : 60_000);
      }
      return response;
    });
    queue = result.then(() => undefined, () => undefined);
    return result;
  }

  // Concurrent identical lookups share one cache read and, on a miss, one Scryfall request.
  function coalesce(key, produce) {
    if (inflight.has(key)) return inflight.get(key);
    const task = produce().finally(() => inflight.delete(key));
    inflight.set(key, task);
    return task;
  }

  function named(name) {
    const key = `named:${normalize(name)}`;
    return coalesce(key, async () => {
      const hit = await cache.get(key);
      if (hit && !hit.stale) return withSource(hit.value, 'scryfall-cache');

      const response = await get(`https://api.scryfall.com/cards/named?fuzzy=${encodeURIComponent(name)}`);
      if (response.status === 404) return null;
      if (response.ok) {
        const card = await response.json();
        await cache.set(key, card);
        return withSource(card, 'scryfall-live');
      }
      if (response.status === 429) {
        if (hit) return withSource(hit.value, 'scryfall-cache');
        const card = oracle && await oracle.named(name);
        if (card) return withSource(card, 'oracle-file');
        if (oracle) throw httpError(`Scryfall is rate-limited and "${name}" was not found exactly in the local snapshot.`, 429);
      }
      throw httpError(`Scryfall card lookup failed (${response.status})`, response.status);
    });
  }

  function search(query) {
    const key = `search:${normalize(query)}`;
    return coalesce(key, async () => {
      const hit = await cache.get(key);
      if (hit && !hit.stale) return { ...hit.value, source: 'scryfall-cache' };

      const order = /\bname:/i.test(query) ? 'name' : 'edhrec';
      const response = await get(`https://api.scryfall.com/cards/search?q=${encodeURIComponent(query)}&order=${order}`);
      // Scryfall answers 404 when nothing matches; that is a valid, cacheable empty result.
      if (response.ok || response.status === 404) {
        const payload = response.ok ? await response.json() : {};
        const cards = (payload.data || []).slice(0, SEARCH_LIMIT);
        const value = { cards, total: payload.total_cards ?? cards.length };
        await cache.set(key, value);
        return { ...value, source: 'scryfall-live' };
      }
      if (response.status === 429) {
        if (hit) return { ...hit.value, source: 'scryfall-cache', stale: true };
        if (oracle) {
          const { cards, total } = await oracle.search(query);
          return { cards, total, source: 'oracle-file' };
        }
        throw httpError('Scryfall is temporarily rate-limited. Please wait and try again.', 429);
      }
      throw httpError(`Scryfall card search failed (${response.status})`, response.status);
    });
  }

  return { named, search, setOracle: (value) => { oracle = value; } };
}
