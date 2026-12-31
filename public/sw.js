const STATIC_CACHE_NAME = "hours-static-v44";
const STATIC_ASSETS = [
  "/manifest.json",
  "/style.css",
  "/liquid-luxury.css",
  "/mobile-simple.css",
  "/theme.js",
  "/daily-tools.js",
  "/account-backup.js",
  "/login-appearance.js",
  "/auth-ui.css",
  "/auth-ui.js",
  "/auth-recovery-code.js",
  "/premium-subscription-ui.js",
  "/toast-center.js",
  "/entry-draft-store.js",
  "/day-types.js",
  "/work-goals.js",
  "/half-day-fields.js",
  "/work-timer.js",
  "/notification-center.js",
  "/settings-store.js",
  "/onboarding.js",
  "/workspace-tabs.js",
  "/vendor/emoji-picker-element/index.js",
  "/icon.svg",
  "/ApH192x192.png",
  "/ApH512x512.png",
  "/ApH180x180.png",
  "/ApH32x32.png",
  "/ApHfavicon.png",
  "/hours.png",
];

const STATIC_ASSET_PATHS = new Set(STATIC_ASSETS);
const CACHEABLE_DESTINATIONS = new Set(["style", "script", "image", "manifest"]);

function normalizeUrl(inputUrl, baseUrl = "https://app.local") {
  return new URL(inputUrl, baseUrl);
}

function isCacheableStaticAssetRequest(requestUrl, options = {}) {
  const requestMethod = options.method || "GET";
  const requestDestination = options.destination || "";
  const origin = options.origin || "https://app.local";
  const normalizedUrl = normalizeUrl(requestUrl, origin);

  if (requestMethod !== "GET") {
    return false;
  }
  if (normalizedUrl.origin !== origin) {
    return false;
  }
  if (!CACHEABLE_DESTINATIONS.has(requestDestination)) {
    return false;
  }
  return STATIC_ASSET_PATHS.has(normalizedUrl.pathname);
}

function getObsoleteCacheKeys(cacheKeys, activeCacheName = STATIC_CACHE_NAME) {
  return cacheKeys.filter((cacheKey) => cacheKey !== activeCacheName);
}

async function serveStaticAsset(request) {
  const cache = await caches.open(STATIC_CACHE_NAME);
  const cachedResponse = await cache.match(request);
  const isLocalDevelopment = ["localhost", "127.0.0.1", "::1"].includes(self.location.hostname);

  if (isLocalDevelopment) {
    try {
      const response = await fetch(request);
      if (response && response.status === 200 && response.type === "basic") {
        await cache.put(request, response.clone());
      }
      return response;
    } catch (error) {
      if (cachedResponse) {
        return cachedResponse;
      }
      throw error;
    }
  }

  if (cachedResponse) {
    return cachedResponse;
  }

  const response = await fetch(request);
  if (response && response.status === 200 && response.type === "basic") {
    await cache.put(request, response.clone());
  }
  return response;
}

if (typeof self !== "undefined" && typeof self.addEventListener === "function") {
  self.addEventListener("install", (event) => {
    event.waitUntil(
      caches.open(STATIC_CACHE_NAME).then((cache) => cache.addAll(STATIC_ASSETS))
    );
    event.waitUntil(self.skipWaiting());
  });

  self.addEventListener("activate", (event) => {
    event.waitUntil(
      caches.keys().then((keys) =>
        Promise.all(getObsoleteCacheKeys(keys).map((key) => caches.delete(key)))
      )
    );
    event.waitUntil(self.clients.claim());
  });

  self.addEventListener("fetch", (event) => {
    if (
      !isCacheableStaticAssetRequest(event.request.url, {
        method: event.request.method,
        destination: event.request.destination,
        origin: self.location.origin,
      })
    ) {
      return;
    }

    event.respondWith(serveStaticAsset(event.request));
  });

  self.addEventListener("message", (event) => {
    if (event.data && event.data.type === "SKIP_WAITING") {
      self.skipWaiting();
    }
  });
}

if (typeof module !== "undefined" && module.exports) {
  module.exports = {
    STATIC_CACHE_NAME,
    STATIC_ASSETS,
    isCacheableStaticAssetRequest,
    getObsoleteCacheKeys,
  };
}
