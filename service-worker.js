// IconsHub Service Worker
// 缓存图标与静态资源。所有路径都相对站点根目录（SW 所在位置）解析，兼容 user.github.io/IconsHub/ 子路径部署。

const CACHE_VERSION = 'v2';
const STATIC_CACHE = `iconshub-static-${CACHE_VERSION}`;
const ICON_CACHE = `iconshub-icons-${CACHE_VERSION}`;
const DATA_CACHE = `iconshub-data-${CACHE_VERSION}`;
const IMAGE_PATTERN = /\.(png|jpe?g|gif|svg|webp|ico)$/i;
const FALLBACK_SVG = '<svg width="64" height="64" xmlns="http://www.w3.org/2000/svg"><rect width="64" height="64" fill="#f4f4f5"/><text x="50%" y="50%" text-anchor="middle" dy=".3em" fill="#a1a1aa" font-size="10">加载失败</text></svg>';

// 预缓存入口。相对路径基于 Service Worker 自身位置解析。
const STATIC_ASSETS = ['./', './favicon.ico'];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(STATIC_CACHE).then((cache) => cache.addAll(STATIC_ASSETS)).then(() => self.skipWaiting())
  );
});

// 激活时清理旧版本缓存（iconshub-v1 等）
self.addEventListener('activate', (event) => {
  const keep = new Set([STATIC_CACHE, ICON_CACHE, DATA_CACHE]);
  event.waitUntil(
    caches.keys()
      .then((names) => Promise.all(names.filter((name) => !keep.has(name)).map((name) => caches.delete(name))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);

  // 只处理同源请求（CDN、字体等跨域资源交给浏览器 / CDN 自己缓存）
  if (url.origin !== self.location.origin) return;

  // 图片资源：缓存优先，后台顺带更新，离线时回退占位图
  if (request.destination === 'image' || IMAGE_PATTERN.test(url.pathname)) {
    event.respondWith(
      caches.open(ICON_CACHE).then(async (cache) => {
        const cached = await cache.match(request);
        const network = fetch(request).then((response) => {
          if (response && response.status === 200) cache.put(request, response.clone());
          return response;
        }).catch(() => null);
        if (cached) return cached; // 同时后台更新缓存（network 已处理失败）
        const response = await network;
        if (response) return response;
        return new Response(FALLBACK_SVG, { headers: { 'Content-Type': 'image/svg+xml; charset=utf-8' } });
      })
    );
    return;
  }

  // JSON 数据（db.json）：网络优先，离线时回退缓存
  if (/\.json$/i.test(url.pathname)) {
    event.respondWith(
      caches.open(DATA_CACHE).then(async (cache) => {
        try {
          const response = await fetch(request);
          if (response && response.status === 200) cache.put(request, response.clone());
          return response;
        } catch (error) {
          const cached = await cache.match(request);
          if (cached) return cached;
          throw error;
        }
      })
    );
    return;
  }

  // 页面导航与 HTML / JS / CSS：网络优先，离线回退缓存
  if (request.mode === 'navigate' || /\.(html|css|js)$/i.test(url.pathname)) {
    event.respondWith(
      caches.open(STATIC_CACHE).then(async (cache) => {
        try {
          const response = await fetch(request);
          if (response && response.status === 200) cache.put(request, response.clone());
          return response;
        } catch (error) {
          const cached = await cache.match(request);
          if (cached) return cached;
          throw error;
        }
      })
    );
  }
});

// 消息事件：手动清理缓存 / 立即启用新版本
self.addEventListener('message', (event) => {
  if (!event.data) return;
  if (event.data.type === 'CLEAR_CACHE') {
    event.waitUntil(caches.keys().then((names) => Promise.all(names.map((name) => caches.delete(name)))));
  }
  if (event.data.type === 'SKIP_WAITING') self.skipWaiting();
});
