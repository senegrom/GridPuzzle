// A service worker's world without a browser: CacheStorage in memory and the
// install, activate and fetch events driven by hand. The browser gate runs the
// real worker; these fixtures test its routing and retention logic.
import fs from "node:fs";
import vm from "node:vm";
import { webcrypto } from "node:crypto";

export const source = fs.readFileSync(new URL("../sw.js", import.meta.url), "utf8");
export const scope = "https://example.test/GridPuzzle/";

// One cache. A URL string and a Request for it key the same entry, and
// Cache.put consumes the supplied body; Cache.match gets fresh independent
// bytes. Keeping live Response clone/tee chains is not durable cache storage.
export function memoryCache() {
  const entries = new Map(), key = (request) => typeof request === "string" ? request : request.url;
  return {
    entries,
    async match(request) {
      const stored = entries.get(key(request));
      if (!stored) return undefined;
      return new Response(stored.bytes?.slice() ?? null, stored.init);
    },
    async put(request, response) {
      const init = { status: response.status, statusText: response.statusText, headers: [...response.headers] };
      const bytes = response.body === null ? null : new Uint8Array(await Response.prototype.arrayBuffer.call(response));
      entries.set(key(request), { bytes, init });
    },
    async delete(request) { return entries.delete(key(request)); },
    async keys() { return [...entries.keys()].map((url) => new Request(url)); },
  };
}

export function memoryCaches() {
  const stores = new Map();
  return {
    stores,
    caches: {
      async open(name) {
        if (!stores.has(name)) stores.set(name, memoryCache());
        return stores.get(name);
      },
      async keys() { return [...stores.keys()]; },
      async delete(name) { return stores.delete(name); },
    },
  };
}

/* Loads sw.js as `build` over `caches` and `fetch`, with `clients()` as the
   windows and workers it controls, runs install and activate (calling
   `beforeActivation(read)` between them) and returns read(path, clientId,
   navigation, startedId): the response the fetch event gives; `startedId` is
   the id of the worker whose script this is (resultingClientId).
   read.send(type, clientId) posts { type } with a port, as offline.js does,
   and resolves with the worker's replies once its task has settled;
   read.stop() posts STOP_DOWNLOADS, which has no answer. `update` answers the
   worker's self.registration.update(), the browser's check for a newer
   worker, and `registration` holds what else self.registration has: a newer
   build that is being installed or waits. */
export async function activateWorker({ build, caches, fetch, clients = () => [], beforeActivation, update = async () => {}, registration = {} }) {
  const listeners = {};
  vm.runInNewContext(source.replace("__BUILD_ID__", build), {
    URL, Request, Response, Uint8Array, AbortController, setTimeout, clearTimeout, crypto: webcrypto, caches, fetch,
    self: {
      registration: Object.assign(registration, { scope, update }), location: { origin: new URL(scope).origin },
      clients: { claim: async () => {}, matchAll: async () => clients() },
      skipWaiting() {}, addEventListener(type, listener) { listeners[type] = listener; },
    },
  });
  const read = async (path, clientId = "", navigation = false, resultingClientId = "") => {
    let response;
    const request = new Request(scope + path);
    if (navigation) Object.defineProperty(request, "mode", { value: "navigate" });
    listeners.fetch({ request, clientId, resultingClientId, respondWith(promise) { response = promise; } });
    return response;
  };
  read.stop = () => listeners.message({ data: { type: "STOP_DOWNLOADS" }, ports: [] });
  read.send = async (type, clientId = "tab") => {
    const replies = [];
    let done;
    listeners.message({ data: { type }, ports: [{ postMessage: (message) => replies.push(message), close() {} }],
      source: { id: clientId }, waitUntil(promise) { done = promise; } });
    await done;
    // Replies come from the worker's realm; compare them as plain data.
    return JSON.parse(JSON.stringify(replies));
  };
  for (const type of ["install", "activate"]) {
    if (type === "activate" && beforeActivation) await beforeActivation(read);
    let done;
    listeners[type]({ waitUntil(promise) { done = promise; } });
    await done;
  }
  return read;
}
