// Serves the app without a network. offline.js decides what is saved; this answers requests.
// Reference clips come from the saved copy first, as a clip never changes under its name.
// Everything else comes from the network first, so that an update shows up at once.
const FILES = "aloud-files";
const AUDIO = "aloud-audio";

addEventListener("install", () => skipWaiting());
addEventListener("activate", (e) => e.waitUntil(clients.claim()));

async function save(cache, request, response) {
  if (response.status !== 200) return;
  const copy = response.clone();
  // A full disk must not break a request that the network has answered.
  await cache.put(request, copy).catch((e) => console.warn("Not saved:", request.url, e));
}

async function respond(event, path) {
  const { request } = event;
  const isAudio = path.startsWith("audio/");
  const cache = await caches.open(isAudio ? AUDIO : FILES);
  const saved = () => cache.match(request, { ignoreSearch: request.mode === "navigate" });
  if (isAudio) {
    const hit = await saved();
    if (hit) return hit;
  }
  try {
    const response = await fetch(request);
    if (response.status >= 500) return (await saved()) || response;
    event.waitUntil(save(cache, request, response));
    return response;
  } catch (e) {
    const hit = await saved();
    if (hit) return hit;
    throw e;
  }
}

addEventListener("fetch", (event) => {
  const { request } = event;
  const scope = registration.scope;
  if (request.method !== "GET" || !request.url.startsWith(scope)) return;
  const path = request.url.slice(scope.length);
  // The scoring server must answer for itself, and the model has its own copy (scoring/worker.js).
  if (path.startsWith("api/") || path.startsWith("models/")) return;
  event.respondWith(respond(event, path));
});
