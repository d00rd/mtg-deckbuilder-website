const HEADERS = { 'User-Agent': 'ArcaneForge-SchoolProject/1.0', Accept: 'application/json' };

export function createScryfallClient({ request = fetch, intervalMs = 120, cacheMs = 30 * 60_000 } = {}) {
  let queue = Promise.resolve();
  let nextRequestAt = 0;
  const namedCards = new Map();
  const pendingCards = new Map();

  function get(url) {
    const result = queue.then(async () => {
      const delay = Math.max(0, nextRequestAt - Date.now());
      if (delay) await new Promise((resolve) => setTimeout(resolve, delay));
      nextRequestAt = Date.now() + intervalMs;
      return request(url, { headers: HEADERS });
    });
    queue = result.then(() => undefined, () => undefined);
    return result;
  }

  async function named(name) {
    const key = name.trim().toLowerCase();
    const cached = namedCards.get(key);
    if (cached && Date.now() - cached.timestamp < cacheMs) return cached.card;
    if (pendingCards.has(key)) return pendingCards.get(key);

    const lookup = (async () => {
      const response = await get(`https://api.scryfall.com/cards/named?fuzzy=${encodeURIComponent(name)}`);
      if (response.status === 404) return null;
      if (!response.ok) {
        const error = new Error(`Scryfall card lookup failed (${response.status})`);
        error.status = response.status;
        throw error;
      }
      const card = await response.json();
      namedCards.set(key, { card, timestamp: Date.now() });
      return card;
    })();
    pendingCards.set(key, lookup);
    try {
      return await lookup;
    } finally {
      pendingCards.delete(key);
    }
  }

  return { get, named };
}
