// Keeps the page itself on the phone, so it opens with no connection (the backup is kept in IndexedDB).
// Raise VERSION whenever a file below changes, so phones fetch the new page.
const VERSION = "hearthsong-phone-10";
const FILES = ["./", "index.html", "style.css", "app.js", "unzip.js", "edits.js", "manifest.webmanifest",
               "icons/icon-180.png", "icons/icon-192.png", "icons/icon-512.png",
               "art/paper.jpg",
               "fonts/CormorantGaramond.woff2", "fonts/Cinzel.woff2", "fonts/CinzelDecorative-Bold.woff2", "fonts/AlegreyaSC-Regular.woff2", "fonts/AlegreyaSC-Bold.woff2", "fonts/Alegreya.woff2", "fonts/EBGaramond.woff2", "fonts/Metamorphous.woff2", "fonts/GrenzeGotisch.woff2", "fonts/CrimsonPro.woff2"];

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(VERSION).then(cache => cache.addAll(FILES)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (event) => {
  event.waitUntil(caches.keys()
    .then(keys => Promise.all(keys.filter(k => k !== VERSION).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});

// The network first (so an update shows when online), the kept copy when offline.
self.addEventListener("fetch", (event) => {
  if (event.request.method !== "GET" || new URL(event.request.url).origin !== location.origin) return;
  event.respondWith(fetch(event.request)
    .then(response => {
      if (response.ok) {
        const copy = response.clone();
        caches.open(VERSION).then(cache => cache.put(event.request, copy));
      }
      return response;
    })
    .catch(() => caches.match(event.request, { ignoreSearch: true })));
});
