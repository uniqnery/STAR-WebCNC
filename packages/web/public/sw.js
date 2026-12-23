// Star-WebCNC Service Worker — Web Push 알림 수신

// 알림을 누르면 열 화면: 서버가 넣은 장비 상세보기 주소(/?machine=…)만 받는다.
const safeUrl = (url) => (typeof url === 'string' && /^\/\?machine=[^&/]+$/.test(url) ? url : '/');

self.addEventListener('push', (event) => {
  if (!event.data) return;

  let data = {};
  try {
    data = event.data.json();
  } catch {
    data = { title: 'Star-WebCNC 알람', body: event.data.text() };
  }

  const title = data.title || 'Star-WebCNC 알람';
  // 알림 버튼은 안드로이드 등에서만 보인다(아이폰은 알림 자체를 누르면 같은 화면이 열린다).
  const actions = Array.isArray(data.actions)
    ? data.actions.filter((a) => a && a.action === 'detail').map((a) => ({ action: 'detail', title: String(a.title || '상세보기') }))
    : [];
  const options = {
    body: data.body || '',
    icon: '/star.png',
    badge: '/star.png',
    tag: data.tag || `alarm-${data.machineId || 'unknown'}`,
    renotify: true,
    requireInteraction: true,
    actions,
    data: { url: safeUrl(data.url), machineId: data.machineId },
  };

  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = safeUrl(event.notification.data?.url);
  event.waitUntil(
    clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clientList) => {
      for (const client of clientList) {
        if (client.url.startsWith(self.location.origin) && 'focus' in client) {
          // 이미 열린 앱은 그 화면으로 이동시킨다(App.tsx PushNavigation).
          if (url !== '/') client.postMessage({ type: 'open-url', url });
          return client.focus();
        }
      }
      if (clients.openWindow) return clients.openWindow(url);
    })
  );
});
