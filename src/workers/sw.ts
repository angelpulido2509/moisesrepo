/// <reference lib="webworker" />

import { BackgroundSyncPlugin } from 'workbox-background-sync';
import { clientsClaim } from 'workbox-core';
import {
  cleanupOutdatedCaches,
  createHandlerBoundToURL,
  precacheAndRoute,
} from 'workbox-precaching';
import { NavigationRoute, registerRoute } from 'workbox-routing';
import {
  NetworkFirst,
  NetworkOnly,
  StaleWhileRevalidate,
} from 'workbox-strategies';

declare const self: ServiceWorkerGlobalScope & {
  __WB_MANIFEST: Array<{ url: string; revision: string | null }>;
};

// Activación inmediata y control de pestañas abiertas
self.skipWaiting();
clientsClaim();

// Precaché de shell y assets compilados por Vite/Workbox
cleanupOutdatedCaches();
precacheAndRoute(self.__WB_MANIFEST);

// Fallback SPA para navegación offline en escritorio y PWA móvil
const navigationHandler = createHandlerBoundToURL('/index.html');
registerRoute(
  new NavigationRoute(navigationHandler, {
    denylist: [/^\/api\//, /^\/rest\//],
  })
);

// Estrategia Stale-While-Revalidate para activos estáticos (JS, CSS, fuentes, imágenes)
registerRoute(
  ({ request }) =>
    request.destination === 'script' ||
    request.destination === 'style' ||
    request.destination === 'image' ||
    request.destination === 'font',
  new StaleWhileRevalidate({
    cacheName: 'pos-static-assets-v1',
  })
);

// Estrategia NetworkFirst para lecturas REST de Supabase (catálogo y tasa de cambio)
registerRoute(
  ({ url, request }) =>
    request.method === 'GET' && url.pathname.startsWith('/rest/v1/'),
  new NetworkFirst({
    cacheName: 'pos-supabase-read-v1',
    networkTimeoutSeconds: 4,
  })
);

// Cola Background Sync de Workbox para mutaciones HTTP a Supabase que fallen sin red
const supabaseBgSyncPlugin = new BackgroundSyncPlugin('pos-supabase-mutations', {
  maxRetentionTime: 24 * 60, // Retener hasta 24 horas en minutos
  onSync: async ({ queue }) => {
    await queue.replayRequests();
    const clients = await self.clients.matchAll({ type: 'window' });
    for (const client of clients) {
      client.postMessage({ type: 'WORKBOX_BG_SYNC_COMPLETED' });
    }
  },
});

registerRoute(
  ({ url, request }) =>
    request.method === 'POST' &&
    (url.pathname.includes('/rest/v1/rpc/') || url.pathname.includes('/rest/v1/ventas')),
  new NetworkOnly({
    plugins: [supabaseBgSyncPlugin],
  }),
  'POST'
);

// Escucha del evento nativo SyncManager para coordinar con Dexie.js cuando la pestaña esté activa
self.addEventListener('sync', (event) => {
  if (event.tag === 'pos-ventas-sync') {
    event.waitUntil(
      (async () => {
        const clients = await self.clients.matchAll({ type: 'window' });
        for (const client of clients) {
          client.postMessage({ type: 'WORKBOX_BG_SYNC_TRIGGER' });
        }
      })()
    );
  }
});

self.addEventListener('message', (event) => {
  if (event.data?.type === 'SKIP_WAITING') {
    void self.skipWaiting();
  }
});
