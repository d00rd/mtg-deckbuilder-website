const CACHE_NAME = 'scryfall-card-images-v1'
const MAX_CACHED_IMAGES = 120
const SCRYFALL_IMAGE_HOST = 'cards.scryfall.io'

self.addEventListener('install', (event) => {
  event.waitUntil(self.skipWaiting())
})

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim())
})

self.addEventListener('fetch', (event) => {
  const request = event.request
  const url = new URL(request.url)

  if (
    request.method !== 'GET' ||
    url.protocol !== 'https:' ||
    url.hostname !== SCRYFALL_IMAGE_HOST
  ) {
    return
  }

  event.respondWith(getCachedImage(request))
})

async function getCachedImage(request) {
  let cache
  let cachedResponse

  try {
    cache = await caches.open(CACHE_NAME)
    cachedResponse = await cache.match(request)
  } catch (error) {
    console.warn('Could not read the card image cache:', error)
    return fetch(request)
  }

  if (cachedResponse) {
    try {
      // Reinsert hits so cache.keys() can evict the least recently used images first.
      await cache.delete(request)
      await cache.put(request, cachedResponse.clone())
    } catch (error) {
      console.warn('Could not update card image cache order:', error)
    }
    return cachedResponse
  }

  const response = await fetch(request)
  if (response.ok || response.type === 'opaque') {
    try {
      await cache.put(request, response.clone())
      await trimCache(cache)
    } catch (error) {
      console.warn('Could not save a card image to cache:', error)
    }
  }

  return response
}

async function trimCache(cache) {
  const requests = await cache.keys()
  const excessCount = requests.length - MAX_CACHED_IMAGES

  if (excessCount > 0) {
    await Promise.all(requests.slice(0, excessCount).map((request) => cache.delete(request)))
  }
}
