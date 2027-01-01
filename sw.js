/* 小圈子 PWA Service Worker：
 * - 页面导航、RSC 数据：网络优先（避免旧页面/旧界面）
 * - /_next/static/ 带哈希资源、图标、视频：缓存优先
 * - 其余：网络优先，失败回退缓存
 * 注意：Next 客户端导航会请求 index.txt / __next.*.txt / ?_rsc=，
 * 这些数据文件不能走缓存优先，否则会点了没反应、界面还是旧的。
 */
const CACHE_VERSION = "xlq-v4";
const CORE = ["/", "/manifest.webmanifest", "/icons/icon-192.png", "/icons/icon-512.png"];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE_VERSION)
      .then((cache) => cache.addAll(CORE))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((k) => k !== CACHE_VERSION).map((k) => caches.delete(k))),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  // 只处理同源 GET；Supabase API / 签名图片不缓存
  if (url.origin !== self.location.origin) return;

  // 页面导航：网络优先，失败才回退缓存（保证新版本一上线就能看到）
  if (request.mode === "navigate") {
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response.ok) {
            const clone = response.clone();
            caches.open(CACHE_VERSION).then((cache) => cache.put(request, clone));
          }
          return response;
        })
        .catch(() => caches.match(request).then((cached) => cached || caches.match("/"))),
    );
    return;
  }

  // Next.js RSC 数据：永远走网络（缓存旧的会导致切换页面没反应/显示旧界面）
  const isRsc =
    url.searchParams.has("_rsc") ||
    url.pathname.endsWith(".txt") ||
    request.headers?.get?.("RSC") === "1";
  if (isRsc) {
    event.respondWith(fetch(request).catch(() => new Response("", { status: 504 })));
    return;
  }

  // 带哈希的静态资源 + 图标/视频：缓存优先
  const isHashed = url.pathname.startsWith("/_next/static/");
  const isAsset =
    url.pathname.startsWith("/icons/") ||
    url.pathname.startsWith("/ocean-") ||
    url.pathname === "/manifest.webmanifest";
  if (isHashed || isAsset) {
    event.respondWith(
      caches.match(request).then((cached) => {
        if (cached) return cached;
        return fetch(request)
          .then((response) => {
            if (response.ok) {
              const clone = response.clone();
              caches.open(CACHE_VERSION).then((cache) => cache.put(request, clone));
            }
            return response;
          })
          .catch(() => caches.match("/"));
      }),
    );
    return;
  }

  // 其余：网络优先，失败回退缓存
  event.respondWith(
    fetch(request)
      .then((response) => {
        if (response.ok) {
          const clone = response.clone();
          caches.open(CACHE_VERSION).then((cache) => cache.put(request, clone));
        }
        return response;
      })
      .catch(() => caches.match(request).then((cached) => cached || caches.match("/"))),
  );
});

// 系统通知点击：优先聚焦已打开的同源窗口并跳到目标路径，没有就新开一个
self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const data = event.notification.data || {};
  const target = typeof data.url === "string" ? data.url : "/";
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((list) => {
      for (const client of list) {
        if (client.url && new URL(client.url).origin === self.location.origin) {
          if (typeof client.navigate === "function") {
            return client.navigate(target).then(() => client.focus());
          }
          return client.focus();
        }
      }
      return self.clients.openWindow(target);
    }),
  );
});
