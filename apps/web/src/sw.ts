/// <reference lib="webworker" />
import { notificationActions, type PushPayload } from '@rogueplanner/shared';
import { cleanupOutdatedCaches, precacheAndRoute } from 'workbox-precaching';

declare const self: ServiceWorkerGlobalScope;

/**
 * TypeScript's bundled lib omits `actions` from NotificationOptions — it lives
 * in a spec extension that only applies to service-worker notifications, which
 * is exactly what this file creates. Declared here rather than cast away at the
 * call site so the shape stays checked.
 */
declare global {
  interface NotificationOptions {
    actions?: ReadonlyArray<{ action: string; title: string; icon?: string }>;
  }
}

// Injected at build time by vite-plugin-pwa.
cleanupOutdatedCaches();
precacheAndRoute(self.__WB_MANIFEST);

interface NotificationData {
  url: string;
  gameDayId: string;
  type: PushPayload['type'];
}

self.addEventListener('push', (event: PushEvent) => {
  if (!event.data) return;

  let payload: PushPayload;
  try {
    payload = event.data.json() as PushPayload;
  } catch {
    // Not our payload shape — better to show nothing than a broken notification.
    return;
  }

  const data: NotificationData = {
    url: payload.url,
    gameDayId: payload.gameDayId,
    type: payload.type,
  };

  event.waitUntil(
    self.registration.showNotification(payload.title, {
      body: payload.body,
      tag: payload.tag,
      data,
      icon: '/icon-192.png',
      badge: '/icon-192.png',
      // Quick replies where the platform supports them. iOS Safari renders
      // none, which is why every payload also works as a plain tap-to-open.
      actions: payload.actions ?? [],
    }),
  );
});

self.addEventListener('notificationclick', (event: NotificationEvent) => {
  event.notification.close();
  const data = (event.notification.data ?? {}) as Partial<NotificationData>;

  // "Nej" is answerable without opening the app — one tap and you are done.
  if (event.action === notificationActions.decline && data.gameDayId) {
    event.waitUntil(declineFromNotification(data.gameDayId));
    return;
  }

  // "Ja" cannot be completed here: the arrival time still has to be chosen, so
  // this opens the app on the answer screen.
  event.waitUntil(openApp(data.url ?? '/'));
});

async function declineFromNotification(gameDayId: string): Promise<void> {
  try {
    const response = await fetch(`/api/game-day/${gameDayId}/signup`, {
      method: 'POST',
      // Same-origin cookie, so the session comes along automatically.
      credentials: 'include',
      headers: {
        'content-type': 'application/json',
        'x-rogueplanner-source': 'notification',
      },
      body: JSON.stringify({ attending: false, arrivalSlot: null }),
    });

    if (!response.ok) {
      await openApp('/');
      return;
    }

    await self.registration.showNotification('Vi har noteret et nej', {
      body: 'Du er ikke med onsdag. Åbn appen hvis du skifter mening.',
      tag: `declined-${gameDayId}`,
      icon: '/icon-192.png',
      badge: '/icon-192.png',
      data: { url: '/', gameDayId, type: 'weekly-invite' } satisfies NotificationData,
    });
  } catch {
    // Offline or the session expired — fall back to the app, which can retry
    // and can also explain what went wrong.
    await openApp('/');
  }
}

/** Focuses an existing window if there is one, otherwise opens a new one. */
async function openApp(url: string): Promise<void> {
  const clients = await self.clients.matchAll({
    type: 'window',
    includeUncontrolled: true,
  });

  for (const client of clients) {
    if ('focus' in client) {
      await client.focus();
      if ('navigate' in client && new URL(client.url).pathname !== url) {
        await client.navigate(url);
      }
      return;
    }
  }

  await self.clients.openWindow(url);
}

// Let the page trigger an immediate activation after an update.
self.addEventListener('message', (event: ExtendableMessageEvent) => {
  if ((event.data as { type?: string } | undefined)?.type === 'SKIP_WAITING') {
    void self.skipWaiting();
  }
});
