const HEADERS = { 'User-Agent': 'ArcaneForge-SchoolProject/1.0', Accept: 'application/json' };

export function createScryfallClient({ request = fetch, intervalMs = 120, cacheMs = 30 * 60_000, oracle } = {}) {
  let queue = Promise.resolve();
  let nextRequestAt = 0;
  let rateLimitedUntil = 0;
  const namedCards = new Map();
  const pendingCards = new Map();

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

  async function named(name) {
    const key = name.trim().toLowerCase();
    const cached = namedCards.get(key);
    if (cached && Date.now() - cached.timestamp < cacheMs) {
      return { ...cached.card, card_data_source: 'scryfall-cache' };
    }
    if (pendingCards.has(key)) return pendingCards.get(key);

    const lookup = (async () => {
      const response = await get(`https://api.scryfall.com/cards/named?fuzzy=${encodeURIComponent(name)}`);
      if (response.status === 404) return null;
      if (response.status === 429 && oracle) {
        const card = await oracle.named(name);
        if (card) return { ...card, card_data_source: 'oracle-file' };
        const error = new Error(`Scryfall is rate-limited and "${name}" was not found exactly in the local snapshot.`);
        error.status = 429;
        throw error;
      }
      if (!response.ok) {
        const error = new Error(`Scryfall card lookup failed (${response.status})`);
        error.status = response.status;
        throw error;
      }
      const card = await response.json();
      namedCards.set(key, { card, timestamp: Date.now() });
      return { ...card, card_data_source: 'scryfall-live' };
    })();
    pendingCards.set(key, lookup);
    try {
      return await lookup;
    } finally {
      pendingCards.delete(key);
    }
  }

  return { get, named, setOracle: (value) => { oracle = value; } };
}
