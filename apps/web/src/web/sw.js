/*
 * Terno's service worker (web build only; the build injects the build id and
 * the file list). Same-origin files only:
 * - the page (navigations) is network-first, so a deploy shows up on reload, with the cached shell as the offline fallback;
 * - hashed assets, the backend worker and sqlite3.wasm are cache-first from this build's cache.
 * - dictation's engine and voice detector (plan 587) are kept once a language pack is got, so it works offline too.
 * A new build installs alongside and waits; the page offers "Recargar" and
 * activates it (skip-waiting), so the page, the worker and the WASM of one
 * tab always come from the same build. Mail never goes through here.
 */
const BUILD = __TERNO_BUILD__;
const PRECACHE = __TERNO_PRECACHE__;
const CACHE = `terno-${BUILD}`;

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(PRECACHE)));
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      // older builds' caches, including those from when the app was called Única ("unica-<build>")
      for (const key of await caches.keys()) if ((key.startsWith("terno-") || key.startsWith("unica-")) && key !== CACHE) await caches.delete(key);
      await self.clients.claim();
    })(),
  );
});

self.addEventListener("message", (event) => {
  if (event.data === "skip-waiting") self.skipWaiting();
  if (event.data === "build") event.source?.postMessage({ type: "build", build: BUILD });
});

const ENGINE = /\/(tinyasr|silero-vad)-[^/]+$/;
// (the page puts them there itself with a pack: speech/host.ts)
const ENGINE_CACHE = "speech-engine";

/** Kept outside the build's cache: a new build seldom changes them. The one of its kind before it goes. */
async function engine(request, kind) {
  const cache = await caches.open(ENGINE_CACHE);
  const kept = await cache.match(request, { ignoreSearch: true, ignoreVary: true });
  if (kept) return kept;
  const response = await fetch(request);
  if (response.ok) {
    for (const old of await cache.keys()) if (ENGINE.exec(new URL(old.url).pathname)?.[1] === kind) await cache.delete(old);
    await cache.put(request, response.clone());
  }
  return response;
}

self.addEventListener("fetch", (event) => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== "GET" || url.origin !== self.location.origin) return;
  if (request.mode === "navigate") {
    event.respondWith(
      (async () => {
        try {
          return await fetch(request);
        } catch {
          const cache = await caches.open(CACHE);
          return (await cache.match("./", { ignoreVary: true })) ?? Response.error();
        }
      })(),
    );
    return;
  }
  const kind = ENGINE.exec(url.pathname)?.[1];
  if (kind) return event.respondWith(engine(request, kind));
  event.respondWith(
    (async () => {
      const cache = await caches.open(CACHE);
      // ignoreVary: hosts often answer "Vary: Origin", and module scripts send an Origin the precache request didn't
      return (await cache.match(request, { ignoreSearch: true, ignoreVary: true })) ?? fetch(request);
    })(),
  );
});
