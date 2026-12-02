const ASSET_CACHE_NAME = "glimmer-immutable-assets-v1";
const ASSET_CACHE_PREFIX = "glimmer-immutable-assets-";
const MAX_CACHED_ASSETS = 260;
const PRUNE_EVERY_N_WRITES = 10;
const IMMUTABLE_ASSET_PATH_RE =
  /^\/assets\/.+-[\w-]{8,16}\.(?:js|css|woff2|woff|ttf|bcmap|svg|png|webp|wasm)$/;

let cachedAssetWritesSincePrune = 0;
let activePrunePromise = null;

function isImmutableHashedAsset(url) {
  return url.origin === self.location.origin && IMMUTABLE_ASSET_PATH_RE.test(url.pathname);
}

async function runPruneAssetCache(cache) {
  try {
    const keys = await cache.keys();
    if (keys.length <= MAX_CACHED_ASSETS) return;
    const excess = keys.length - MAX_CACHED_ASSETS;
    await Promise.all(keys.slice(0, excess).map((key) => cache.delete(key)));
  } catch {
    // Best-effort cache housekeeping.
  }
}

function pruneAssetCache(cache) {
  if (activePrunePromise) {
    return activePrunePromise;
  }
  const promise = runPruneAssetCache(cache).finally(() => {
    if (activePrunePromise === promise) {
      activePrunePromise = null;
    }
  });
  activePrunePromise = promise;
  return promise;
}

function maybePruneAssetCache(cache) {
  cachedAssetWritesSincePrune += 1;
  if (cachedAssetWritesSincePrune < PRUNE_EVERY_N_WRITES) {
    return Promise.resolve();
  }
  cachedAssetWritesSincePrune = 0;
  return pruneAssetCache(cache);
}

self.addEventListener("install", (event) => {
  event.waitUntil(self.skipWaiting());
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      try {
        const names = await caches.keys();
        await Promise.all(
          names
            .filter((name) => name.startsWith(ASSET_CACHE_PREFIX) && name !== ASSET_CACHE_NAME)
            .map((name) => caches.delete(name)),
        );
      } catch {
        // Ignore Cache Storage errors in restricted contexts.
      }
      await self.clients.claim();
    })(),
  );
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;
  let url;
  try {
    url = new URL(request.url);
  } catch {
    return;
  }
  if (!isImmutableHashedAsset(url)) return;

  let settleCacheWork;
  const cacheWorkPromise = new Promise((resolve) => {
    settleCacheWork = resolve;
  });
  if (typeof event.waitUntil === "function") {
    event.waitUntil(cacheWorkPromise);
  }

  event.respondWith(
    (async () => {
      try {
        const cache = await caches.open(ASSET_CACHE_NAME);
        const cached = await cache.match(request);
        if (cached) {
          settleCacheWork();
          return cached;
        }
        const response = await fetch(request);
        if (response && response.ok && response.type === "basic") {
          const cloned = response.clone();
          void cache
            .put(request, cloned)
            .then(() => maybePruneAssetCache(cache))
            .catch(() => undefined)
            .finally(settleCacheWork);
        } else {
          settleCacheWork();
        }
        return response;
      } catch {
        settleCacheWork();
        return fetch(request);
      }
    })(),
  );
});

function sanitizeNotificationUrl(rawUrl) {
  if (typeof rawUrl !== "string") {
    return "/";
  }
  const trimmed = rawUrl.trim();
  if (!trimmed.startsWith("/") || trimmed.startsWith("//")) {
    return "/";
  }
  return trimmed;
}

self.addEventListener("push", (event) => {
  let payload = {};
  if (event.data) {
    try {
      const parsed = event.data.json();
      if (parsed && typeof parsed === "object") {
        payload = parsed;
      }
    } catch {
      try {
        payload = { body: event.data.text() };
      } catch {
        payload = {};
      }
    }
  }

  const isChineseNavigator =
    typeof self.navigator?.language === "string" &&
    self.navigator.language.toLowerCase().startsWith("zh");
  const title =
    typeof payload.title === "string" && payload.title.trim().length > 0
      ? payload.title.trim()
      : isChineseNavigator
        ? "微光"
        : "Glimmer";
  const body = typeof payload.body === "string" ? payload.body : "";
  const url = sanitizeNotificationUrl(payload.url);
  const tag =
    typeof payload.tag === "string" && payload.tag.trim().length > 0
      ? payload.tag.trim()
      : undefined;

  const options = {
    body,
    icon: "/icon-192x192.png",
    badge: "/icon-192x192.png",
    renotify: true,
    data: { url },
  };
  if (tag !== undefined) {
    options.tag = tag;
  }

  event.waitUntil(self.registration.showNotification(title, options));
});

function notifyClientToNavigate(client, url) {
  return new Promise((resolve) => {
    try {
      const channel = new MessageChannel();
      let settled = false;
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        resolve(false);
      }, 350);
      channel.port1.onmessage = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(true);
      };
      client.postMessage({ type: "stardust:navigate", url }, [channel.port2]);
    } catch {
      try {
        client.postMessage({ type: "stardust:navigate", url }, []);
      } catch {
        // Ignore postMessage failure and let caller fall back to client.navigate.
      }
      resolve(false);
    }
  });
}

self.addEventListener("notificationclick", (event) => {
  event.notification.close();

  const targetPath = sanitizeNotificationUrl(event.notification?.data?.url);
  const targetHref = new URL(targetPath, self.location.origin).href;

  event.waitUntil(
    (async () => {
      const clientList = await self.clients.matchAll({
        type: "window",
        includeUncontrolled: true,
      });

      const sameOriginClients = clientList.filter((client) => {
        try {
          return new URL(client.url).origin === self.location.origin;
        } catch {
          return false;
        }
      });

      const preferredClient =
        sameOriginClients.find((client) => client.focused) ??
        sameOriginClients.find((client) => client.visibilityState === "visible") ??
        sameOriginClients[0];

      if (preferredClient) {
        if (typeof preferredClient.focus === "function") {
          await preferredClient.focus().catch(() => undefined);
        }
        const currentUrl = new URL(preferredClient.url);
        const currentPath = `${currentUrl.pathname}${currentUrl.search}${currentUrl.hash}`;
        if (currentPath !== targetPath) {
          const handledByApp = await notifyClientToNavigate(preferredClient, targetPath);
          if (!handledByApp && typeof preferredClient.navigate === "function") {
            await preferredClient.navigate(targetHref).catch(() => undefined);
          }
        }
        return;
      }

      if (typeof self.clients.openWindow === "function") {
        await self.clients.openWindow(targetHref).catch(() => undefined);
      }
    })(),
  );
});
