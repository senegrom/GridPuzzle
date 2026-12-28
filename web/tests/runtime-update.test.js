import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { activateWorker, memoryCaches, scope } from "./service-worker-fixture.js";

const prefix = `gridpuzzle:${scope}:`;
const first = "111111111111", second = "222222222222", third = "333333333333", fourth = "444444444444";
const hash = (body) => createHash("sha256").update(body).digest("hex");
function runtimeUpdates({ changed = true, more = () => ({}) } = {}) {
  const { caches, stores } = memoryCaches(), requests = [], held = new Map();
  let build, clients = [], offline = false;
  const engine = (version) => `solver.${version}.wasm`;
  const python = new Set();
  const files = (version) => python.has(version) ? {
    // How builds with the Python solver were laid out.
    "index.html": `page ${version}`,
    [`solver-worker.${version}.js`]: `worker ${version}`,
    [`solver.${version}.zip`]: `modules ${version}`,
    [`vendor/${version}/pyodide/pyodide.asm.wasm`]: `Python ${version}`,
  } : ({
    "index.html": `page ${version}`,
    "geometry-worker.js": `pictures ${version}`,
    "solution-check.js": `check ${version}`,
    [`solver-worker.${version}.js`]: `worker ${version}`,
    [engine(version)]: changed ? `WASM ${version}` : "same WASM",
    ...more(version),
  });
  const assets = (version) => Object.entries(files(version)).map(([path, data]) => ({ path, sha256: hash(data) }));
  return {
    files, engine, python, requests, stores,
    clients(ids) { clients = ids.map((id) => ({ id, type: "window", url: scope })); },
    offline(value) { offline = value; },
    // The server answers for `path` only once the function this returns is called.
    hold(path) { let answer; held.set(path, new Promise((resolve) => { answer = resolve; })); return answer; },
    async cached(version, file) {
      return Boolean(await (await caches.open(prefix + "content-v1")).match(scope + ".gridpuzzle-cache/" + hash(files(version)[file])));
    },
    // The clients of older builds that this build keeps files for, by those builds' solvers.
    async kept(version) {
      const list = await stores.get(prefix + `meta:${version}`).match(scope + ".retained-solvers.json");
      return Object.fromEntries((await list.json()).map(({ path, clients: ids }) => [path, ids.toSorted()]));
    },
    activate(version, beforeActivation, registration) {
      build = version;
      return activateWorker({
        build, caches, clients: () => clients, beforeActivation, registration,
        fetch: async (request) => {
          const path = request.url.slice(scope.length); requests.push(path);
          await held.get(path);
          if (offline) throw TypeError("Network offline");
          if (path === "assets.json") return new Response(JSON.stringify({ build, assets: assets(build) }));
          const body = files(build)[path];
          return new Response(body ?? "Not found", { status: body === undefined ? 404 : 200 });
        },
      });
    },
  };
}

for (const changed of [true, false])
  test(`versioned runtime survives updates (${changed ? "changed" : "reused"} bytes) online and offline`, async () => {
    const h = runtimeUpdates({ changed }), oldRead = await h.activate(first);
    const oldPaths = Object.keys(h.files(first));
    for (const path of oldPaths) assert.equal(await (await oldRead(path)).text(), h.files(first)[path]);
    h.clients(["old-tab"]);
    const newRead = await h.activate(second);
    for (const path of oldPaths) assert.equal(await h.cached(first, path), true, path);
    h.offline(true);
    const before = h.requests.length;
    for (const path of oldPaths) {
      assert.equal(await (await oldRead(path, "old-tab")).text(), h.files(first)[path]);
      assert.equal(await (await newRead(path, "old-tab")).text(), h.files(first)[path]);
    }
    for (const path of Object.keys(h.files(second)))
      assert.equal(await (await newRead(path, "new-tab")).text(), h.files(second)[path]);
    assert.equal(h.requests.length, before, "every dependency is available without network fallback");
  });

test("a new solver is complete at installation, before any solver starts", async () => {
  const h = runtimeUpdates(); await h.activate(first);
  for (const path of Object.keys(h.files(first))) assert.equal(await h.cached(first, path), true, path);
});

test("immutable old dependencies resolve before activation has created its retention index", async () => {
  const h = runtimeUpdates(), oldRead = await h.activate(first);
  for (const path of Object.keys(h.files(first))) await oldRead(path);
  h.clients(["old-tab"]);
  await h.activate(second, async (newRead) => {
    h.offline(true);
    for (const id of ["old-tab", "unlisted-worker", ""])
      assert.equal(await (await newRead(h.engine(first), id)).text(), h.files(first)[h.engine(first)]);
    h.offline(false);
  });
});

test("later clients do not extend the lifetime of old dependency graphs", async () => {
  const h = runtimeUpdates(), oldRead = await h.activate(first);
  for (const path of Object.keys(h.files(first))) await oldRead(path);
  h.clients(["old-tab"]); await h.activate(second);
  // middle-tab appears here, so it loaded build two; it never ran build three.
  h.clients(["old-tab", "middle-tab"]); await h.activate(third);
  h.clients(["middle-tab"]); const read = await h.activate(fourth);
  assert.equal(h.stores.has(prefix + `meta:${first}`), false);
  assert.equal(await h.cached(first, h.engine(first)), false);
  assert.equal((await read(h.engine(first))).status, 404);
  assert.equal(h.stores.has(prefix + `meta:${second}`), true, "the surviving tab's own build stays");
  assert.equal(h.stores.has(prefix + `meta:${third}`), false, "a build no live client ever ran is released");
  h.offline(true);
  assert.equal(await (await read(h.engine(second), "middle-tab")).text(), `WASM ${second}`);
});

// An update stores the app itself. What the reader needs stays from before, but
// a new licence text is not there, which nobody misses without a connection.
test("an update with another licence text leaves the app ready for offline use", async () => {
  const h = runtimeUpdates({ more: (version) => ({ [`vendor/${version}/model.gz`]: "model", "licenses/model.txt": `licence ${version}` }) });
  let read = await h.activate(first);
  const last = async (type) => (await read.send(type)).at(-1);
  assert.deepEqual(await last("OFFLINE_STATUS"), { done: true, ready: false }, "the model is not there yet");
  assert.equal((await last("PREPARE_OFFLINE")).ready, true);
  read = await h.activate(second);
  assert.equal(await h.cached(second, "licenses/model.txt"), false);
  assert.deepEqual(await last("OFFLINE_STATUS"), { done: true, ready: true });
  assert.equal((await last("PREPARE_OFFLINE")).ready, true);
  assert.equal(await h.cached(second, "licenses/model.txt"), true, "the download brings it all the same");
});

// Reading a picture asks for the reader's files, and for no licence beside them.
test("whoever has read a picture online is told that the app is ready for offline use", async () => {
  const reader = `vendor/${first}/tesseract/worker.min.js`;
  const h = runtimeUpdates({ more: () => ({ [reader]: "reader", [`${reader}.LICENSE.txt`]: "its licence", "licenses/model.txt": "the model's" }) });
  const read = await h.activate(first), ready = async () => (await read.send("OFFLINE_STATUS")).at(-1).ready;
  assert.equal(await ready(), false);
  assert.equal(await (await read(reader)).text(), "reader");
  assert.equal(await ready(), true);
});

// A worker that an old tab starts only after the update is a new client. Its
// script is its own build's; what that script imports names no build.
test("a worker that an old tab starts after an update gets its own build's modules", async () => {
  const h = runtimeUpdates(); await h.activate(first);
  h.clients(["old-tab"]);
  const read = await h.activate(second), text = async (...request) => (await read(...request)).text();
  // Two at the same time: neither may drop the other from the list.
  assert.deepEqual(await Promise.all([text(`solver-worker.${first}.js`, "old-tab", false, "solver"), text("geometry-worker.js", "old-tab", false, "pictures")]),
    [`worker ${first}`, `pictures ${first}`]);
  for (const worker of ["solver", "pictures"]) assert.equal(await text("solution-check.js", worker), `check ${first}`, worker);
  assert.deepEqual(await h.kept(second), { [h.engine(first)]: ["old-tab", "pictures", "solver"] }, "written down: the browser stops an idle service worker");
  assert.equal(await text(`solver-worker.${second}.js`, "new-tab", false, "new-solver"), `worker ${second}`);
  assert.equal(await text("solution-check.js", "new-solver"), `check ${second}`, "a new tab's worker belongs to the new build");
  // The next update drops the workers that have ended.
  h.clients(["old-tab", "solver", "new-tab"]);
  await h.activate(third);
  assert.deepEqual((await h.kept(third))[h.engine(first)], ["old-tab", "solver"]);
});

test("a worker of an old tab starts also where the list of such workers cannot be written", async () => {
  const h = runtimeUpdates(); await h.activate(first);
  h.clients(["old-tab"]);
  const read = await h.activate(second);
  h.stores.get(prefix + `meta:${second}`).put = async () => { throw new DOMException("Quota exceeded", "QuotaExceededError"); };
  const response = await read(`solver-worker.${first}.js`, "old-tab", false, "solver");
  assert.equal(response.status, 200);
  assert.equal(await response.text(), `worker ${first}`);
});

// Three builds: a tab of the first lets the waiting second take over while the
// browser installs the third, and the second tidies up at once.
const installing = async (h, version) => {
  const path = Object.keys(h.files(version)).at(-1), answer = h.hold(path), done = h.activate(version);
  while (!h.requests.includes(path)) await new Promise(setImmediate);
  return () => { answer(); return done; };
};
test("a build that lost files to another one while it was being installed has them all at its end", async () => {
  const h = runtimeUpdates(); await h.activate(first);
  let finish;
  await h.activate(second, async () => { finish = await installing(h, third); });
  const kept = await h.cached(third, "index.html"), read = await finish();
  assert.equal(kept, false, "the second build has deleted what it does not know");
  h.offline(true);
  for (const [path, body] of Object.entries(h.files(third))) assert.equal(await (await read(path)).text(), body, path);
});
for (const newer of ["installing", "waiting", null])
  test(`an activation ${newer ? `deletes nothing while a newer build is ${newer}` : "tidies up when no newer build is on its way"}`, async () => {
    const h = runtimeUpdates(), meta = (version) => prefix + `meta:${version}`;
    await h.activate(first);
    let finish;
    await h.activate(second, async () => {
      finish = await installing(h, third);
      // Its list is the last thing it writes, a moment before the browser calls it installed.
      h.stores.set(meta(third), h.stores.get(meta(second)));
    }, newer ? { [newer]: {} } : {});
    const kept = await Promise.all([first, third].map(async (version) => [await h.cached(version, "index.html"), h.stores.has(meta(version))]));
    h.stores.delete(meta(third));
    await finish();
    assert.deepEqual(kept, Array(2).fill(Array(2).fill(Boolean(newer))), "the files and the list of the build before and of the one after");
    assert.equal(await h.cached(first, "index.html"), false, "the next activation tidies up");
    assert.equal(h.stores.has(meta(first)), false);
  });

test("navigation loads the new app even when the old document has a retained manifest", async () => {
  const h = runtimeUpdates(); await h.activate(first);
  h.clients(["old-tab"]); const read = await h.activate(second);
  assert.equal(await (await read("?launch=1", "old-tab", true)).text(), `page ${second}`);
});


for (const failure of ["evicted manifest", "retention index write"])
  test(`a failed activation (${failure}) does not poison request routing for the worker's lifetime`, async () => {
    const h = runtimeUpdates(), meta = () => h.stores.get(prefix + `meta:${first}`);
    let read;
    try {
      read = await h.activate(first, async () => {
        if (failure === "evicted manifest") await meta().delete(scope + "assets.json");
        else {
          const put = meta().put;
          meta().put = async (request, response) => {
            if ((typeof request === "string" ? request : request.url).endsWith(".retained-solvers.json")) throw new DOMException("Quota exceeded", "QuotaExceededError");
            return put(request, response);
          };
        }
      });
    } catch (error) {
      assert.fail(`activation must complete instead of rejecting: ${error.message}`);
    }
    for (const path of ["index.html", `solver.${first}.wasm`, h.engine(first)])
      assert.equal(await (await read(path, "tab")).text(), h.files(first)[path], path);
  });

test("one long-lived tab does not become the owner of every later build", async () => {
  const h = runtimeUpdates(), one = await h.activate(first);
  for (const path of Object.keys(h.files(first))) await one(path);
  h.clients(["old-tab"]); await h.activate(second);
  h.clients(["old-tab"]); await h.activate(third);
  h.clients(["old-tab"]); await h.activate(fourth);
  assert.equal(h.stores.has(prefix + `meta:${first}`), true, "the tab's own build stays retained");
  assert.equal(h.stores.has(prefix + `meta:${second}`), false, "the tab never ran build two");
  assert.equal(h.stores.has(prefix + `meta:${third}`), false, "nor build three");
});

test("a tab that still runs the Python solver keeps it through the update to the WebAssembly one", async () => {
  const h = runtimeUpdates(); h.python.add(first);
  const oldRead = await h.activate(first), oldPaths = Object.keys(h.files(first));
  for (const path of oldPaths) await oldRead(path);
  h.clients(["old-tab"]);
  const newRead = await h.activate(second);
  h.offline(true);
  for (const path of oldPaths) assert.equal(await (await newRead(path, "old-tab")).text(), h.files(first)[path], path);
  assert.equal(await (await newRead(h.engine(second), "new-tab")).text(), h.files(second)[h.engine(second)]);
  h.offline(false); h.clients(["new-tab"]);
  await h.activate(third);
  assert.equal(h.stores.has(prefix + `meta:${first}`), false, "and lets go of it once that tab is closed");
});
