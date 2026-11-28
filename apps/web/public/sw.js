self.addEventListener("install", (event) => {
  event.waitUntil(self.skipWaiting());
});

self.addEventListener("activate", (event) => {
  event.waitUntil(self.clients.claim());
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

  const title =
    typeof payload.title === "string" && payload.title.trim().length > 0
      ? payload.title.trim()
      : "微光";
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
