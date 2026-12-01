const CACHE_NAME = "quranic-125-v1.0.5";

const CORE_ASSETS = [
  "./",
  "./index.html",
  "./styles.css",
  "./words_data.js",
  "./app.js",
  "./manifest.json",
  "./icons/logo.svg",
  "./icons/favicon-32.png",
  "./icons/apple-touch-icon.png",
  "./icons/icon-192.png",
  "./icons/icon-512.png",
  "./fonts/Amiri-Regular.woff2",
  "./fonts/ScheherazadeNew-Regular.woff2",
  "./fonts/NotoNaskhArabic-Regular.woff2",
  "./fonts/Lateef-Regular.woff2",
  "./audio/taawudh.mp3",
  "./audio/dua.mp3"
];

for (let i = 1; i <= 125; i++) {
  const pad = String(i).padStart(3, "0");
  CORE_ASSETS.push(`./audio/w_${pad}.mp3`);
  CORE_ASSETS.push(`./audio/a_${pad}.mp3`);
}

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(CORE_ASSETS)).then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    ).then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  if (url.pathname.endsWith(".mp3") || url.pathname.endsWith(".woff2")) {
    event.respondWith(
      caches.match(event.request).then((cached) => {
        if (cached) return cached;
        return fetch(event.request).then((res) => {
          const copy = res.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(event.request, copy));
          return res;
        });
      })
    );
    return;
  }
  event.respondWith(
    fetch(event.request)
      .then((res) => {
        const copy = res.clone();
        caches.open(CACHE_NAME).then((cache) => cache.put(event.request, copy));
        return res;
      })
      .catch(() => caches.match(event.request))
  );
});
