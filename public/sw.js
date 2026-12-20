self.addEventListener('install', (event) => {
  event.waitUntil(self.skipWaiting());
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys
        .filter((key) => key === 'bananza-assets-v1' || key === 'bananza-assets-v2')
        .map((key) => caches.delete(key))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('push', (event) => {
  event.waitUntil(handlePush(event));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const data = event.notification.data || {};
  event.waitUntil(openNotificationTarget(data));
});

async function handlePush(event) {
  const payload = readPushPayload(event);
  if (payload.chatId && payload.notification_type && (!payload.forceShow || payload.type === 'call_invite')) {
    try {
      const query = new URLSearchParams({ chatId: payload.chatId, type: payload.notification_type, sentAt: payload.sent_at || '', actorId: payload.actorId || 0, messageId: payload.messageId || 0, callId: payload.callId || 0, gameId: payload.gameId || '', event: payload.event || '' });
      const response = await fetch(`/api/push/delivery-policy?${query}`, { credentials: 'same-origin', cache: 'no-store' });
      if (!response.ok) return;
      const policy = await response.json();
      if (!policy.allowed) return;
      payload.silent = Boolean(payload.silent || policy.silent);
    } catch { return; }
  }
  const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
  windows.forEach(client => client.postMessage({ type: 'push_received', payload }));

  const hasFocusedClient = windows.some(client => client.focused);
  if (hasFocusedClient && !payload.forceShow) return;

  const title = payload.title || 'BananZa';
  const options = {
    body: payload.body || '',
    tag: payload.tag || `bananza:${Date.now()}`,
    silent: !!payload.silent,
    data: {
      url: payload.url || (payload.chatId ? `/?chatId=${payload.chatId}` : '/'),
      chatId: payload.chatId || null,
      messageId: payload.messageId || null,
      type: payload.type || 'notification',
    },
  };
  await self.registration.showNotification(title, options);
}

function readPushPayload(event) {
  if (!event.data) return {};
  try {
    return event.data.json() || {};
  } catch {
    return { title: 'BananZa', body: event.data.text() };
  }
}

async function openNotificationTarget(data) {
  const targetUrl = new URL(data.url || '/', self.location.origin);
  const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
  for (const client of windows) {
    const clientUrl = new URL(client.url);
    if (clientUrl.origin === targetUrl.origin) {
      await client.focus();
      client.postMessage({ type: 'open_chat', chatId: data.chatId || targetUrl.searchParams.get('chatId') });
      return;
    }
  }
  await self.clients.openWindow(targetUrl.href);
}

const ASSET_CACHE = 'bananza-assets-v3';
const loading = new Map();

// Never serve session-bound uploads from an origin-wide cache.
function publicImage(request) {
  if (request.method !== 'GET' || request.headers.has('range')) return false;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return false;
  const path = url.pathname;
  return path.startsWith('/uploads/avatars/')
    || (/^\/(assets|icons|vendor)\//.test(path) && /\.(png|jpe?g|webp|gif|avif|svg)$/i.test(path));
}

async function loadImage(request) {
  let cache;
  try {
    cache = await caches.open(ASSET_CACHE);
    const cached = await cache.match(request);
    if (cached) return cached;
  } catch {}
  const response = await fetch(request);
  if (cache && response.ok && response.headers.get('content-type')?.startsWith('image/')
      && !/private|no-store/i.test(response.headers.get('cache-control') || '')) {
    try { await cache.put(request, response.clone()); } catch {}
  }
  return response;
}

self.addEventListener('fetch', event => {
  const request = event.request;
  if (!publicImage(request)) return;
  if (!loading.has(request.url)) {
    loading.set(request.url, loadImage(request).finally(() => loading.delete(request.url)));
  }
  event.respondWith(loading.get(request.url).then(response => response.clone()));
});
