import { createClient } from 'redis';

const KEY_PREFIX = 'arcaneforge:cards:v1:';
const DEFAULT_TTL_SECONDS = 6 * 60 * 60;
// Expired entries remain readable this long so a Scryfall rate limit can still be answered from the cache.
const STALE_SECONDS = 24 * 60 * 60;
const CONNECT_WAIT_MS = 1500;
const COMMAND_TIMEOUT_MS = 1000;
const MAX_MEMORY_ENTRIES = 500;

function withTimeout(promise, ms, message) {
  let timer;
  return Promise.race([
    promise,
    new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(message)), ms); })
  ]).finally(() => clearTimeout(timer));
}

// Stores only move strings. They never throw: a cache failure must not break card lookups.
function createMemoryStore({ now, maxEntries = MAX_MEMORY_ENTRIES }) {
  const entries = new Map();
  return {
    async get(key) {
      const entry = entries.get(key);
      if (!entry) return null;
      if (entry.expiresAt <= now()) {
        entries.delete(key);
        return null;
      }
      return entry.value;
    },
    async set(key, value, ttlSeconds) {
      entries.delete(key);
      entries.set(key, { value, expiresAt: now() + ttlSeconds * 1000 });
      if (entries.size > maxEntries) entries.delete(entries.keys().next().value);
    },
    status: () => ({ backend: 'memory', entries: entries.size }),
    close: async () => entries.clear()
  };
}

function createRedisStore(url, logger) {
  let healthy = true;
  const report = (error) => {
    if (healthy) logger.warn(`Card cache unavailable; continuing without it: ${error.message}`);
    healthy = false;
  };
  const recover = () => {
    if (!healthy) logger.info('Card cache reconnected.');
    healthy = true;
  };

  const client = createClient({
    url,
    RESP: 2, // GET/SET only; RESP2 works with every Redis-compatible server
    disableOfflineQueue: true,
    socket: { connectTimeout: CONNECT_WAIT_MS * 2, reconnectStrategy: (retries) => Math.min((retries + 1) * 250, 10_000) }
  });
  client.on('error', report);
  client.on('ready', recover);
  // Connect on first use so routes that never touch cards pay nothing. That first call waits briefly for the
  // connection, which lets a cold serverless instance still hit the cache.
  let warmup;
  const ready = () => (warmup ??= withTimeout(client.connect().catch(report), CONNECT_WAIT_MS, 'connection timed out').catch(report));

  async function command(run) {
    await ready();
    if (!client.isReady) return null;
    try {
      const result = await withTimeout(run(), COMMAND_TIMEOUT_MS, 'command timed out');
      recover();
      return result;
    } catch (error) {
      report(error);
      return null;
    }
  }

  return {
    get: (key) => command(() => client.get(key)),
    set: async (key, value, ttlSeconds) => {
      await command(() => client.set(key, value, { expiration: { type: 'EX', value: ttlSeconds } }));
    },
    status: async () => {
      await ready();
      return { backend: 'redis', connected: client.isReady };
    },
    close: async () => {
      if (!warmup) return;
      await warmup;
      if (client.isReady) await client.close();
      else if (client.isOpen) client.destroy();
    }
  };
}

// Shared cache for Scryfall card data. Uses Redis when `url` is set, otherwise a bounded in-process map.
export function createCardCache({ url, store, ttlSeconds, now = Date.now, logger = console } = {}) {
  const ttl = Number.isFinite(ttlSeconds) && ttlSeconds > 0 ? Math.floor(ttlSeconds) : DEFAULT_TTL_SECONDS;
  if (!store && url) {
    try {
      store = createRedisStore(url, logger);
    } catch (error) {
      logger.warn(`Invalid REDIS_URL; using the in-process card cache instead: ${error.message}`);
    }
  }
  store ??= createMemoryStore({ now });

  return {
    // Resolves to { value, stale } or null. Stale entries are past their TTL but kept as a rate-limit fallback.
    async get(key) {
      const raw = await store.get(KEY_PREFIX + key);
      if (!raw) return null;
      try {
        const { value, expiresAt } = JSON.parse(raw);
        return { value, stale: now() >= expiresAt };
      } catch {
        return null;
      }
    },
    async set(key, value) {
      await store.set(KEY_PREFIX + key, JSON.stringify({ value, expiresAt: now() + ttl * 1000 }), ttl + STALE_SECONDS);
    },
    status: () => store.status(),
    close: () => store.close()
  };
}
