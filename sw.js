// 工作台应用的 Service Worker：只管一件事——本地服务没启动时，打开窗口显示「服务未启动」说明页，
// 而不是浏览器的「无法访问此网站」。接口请求、文件、脚本一律不拦截、不缓存，数据照旧走本地服务。
const OFFLINE_CACHE = 'workbench-offline-v1';
const OFFLINE_URL = '/offline.html';
const OFFLINE_ASSETS = [OFFLINE_URL, '/icons/app-192.png'];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(OFFLINE_CACHE).then((cache) => cache.addAll(OFFLINE_ASSETS)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((key) => key !== OFFLINE_CACHE).map((key) => caches.delete(key))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.mode === 'navigate') {
    event.respondWith(fetch(request).catch(() => caches.match(OFFLINE_URL)));
    return;
  }
  // 说明页上的图标：服务停了也要能显示
  if (new URL(request.url).pathname === '/icons/app-192.png') {
    event.respondWith(fetch(request).catch(() => caches.match('/icons/app-192.png')));
  }
});
