/* Real service-worker clients and cache storage across a two-tab update. */
const { chromium, webkit } = require("playwright");
const { createServer } = require("node:http");
const { createHash } = require("node:crypto");
const fs = require("node:fs");
const assert = require("node:assert/strict");
const { exitIfUnclosed, watch } = require("./harness.cjs");
const { READ_LIMIT, readWithin } = require("./watch.cjs");
const source = fs.readFileSync("web/sw.js", "utf8");
// With the modules that it imports.
const offlineSources = Object.fromEntries(["offline.js", "into-view.js", "visible-time.js"].map((name) => [name, fs.readFileSync(`web/${name}`, "utf8")]));
const first = "111111111111", second = "222222222222";
const reports = [];
// After each engine, so that a hang in the next cannot lose what this one found.
function save() {
  fs.mkdirSync("browser-artifacts", { recursive: true });
  fs.writeFileSync("browser-artifacts/solver-update-regressions.json", JSON.stringify(reports, null, 2));
}
let build = first, requests = [];
const runtimeRoot = () => `vendor/${build}/runtime/`;
function expected(version) {
  return { status: 200, body: `verified solver ${version}`, check: version, runtime: { tag: version, data: `data ${version}` } };
}
function files() {
  const worker = `let release;
    self.onmessage=async({data})=>{
      try {
        if(data==="release") { release(); return; }
        if(data==="start") await new Promise(resolve=>{
          release=resolve;
          self.postMessage({loading:true});
        });
        self.postMessage({debug:{controllerState:self.navigator.serviceWorker?.controller?.state, url:self.location.href}});
        const {check}=await import("./solution-check.js");
        const {bytes}=await import("./${runtimeRoot()}module.mjs");
        const runtime=await bytes();
        const response=await fetch("./solver.${build}.wasm");
        self.postMessage({status:response.status,body:await response.text(),check,runtime});
      } catch(error) { self.postMessage({error:error.message}); }
    };`;
  return {
    "index.html": `<!doctype html><title>Solver update ${build}</title>`,
    ...offlineSources,
    [`solver-worker.${build}.js`]: worker,
    [`solver.${build}.wasm`]: `verified solver ${build}`,
    // Its URL names no build, yet each worker must get its own build's copy.
    "solution-check.js": `export const check="${build}";`,
    // This module is byte-identical across builds. Its relative imports and
    // fetches must still resolve in the REQUESTED build's directory after
    // the digest cache reuses its Response from the previous URL.
    [runtimeRoot() + "module.mjs"]: `export async function bytes() {
      const {tag}=await import("./part.mjs");
      return {tag,data:await (await fetch(new URL("./data.bin",import.meta.url))).text()};
    }`,
    [runtimeRoot() + "part.mjs"]: `export const tag="${build}";`,
    [runtimeRoot() + "data.bin"]: `data ${build}`,
  };
}
const server = createServer((request, response) => {
  const pathname = new URL(request.url, "http://localhost").pathname;
  const path = pathname.replace(/^\/GridPuzzle\//, "") || "index.html";
  requests.push({ build, path });
  const assets = files();
  let body;
  if (path === "sw.js") body = source.replace("__BUILD_ID__", build);
  else if (path === "assets.json") body = JSON.stringify({ build, assets: Object.entries(assets).map(([path, data]) => ({
    path, bytes: Buffer.byteLength(data), sha256: createHash("sha256").update(data).digest("hex"),
  })) });
  else body = assets[path];
  if (body === undefined) { response.writeHead(404); response.end("Not found"); return; }
  response.writeHead(200, {
    "content-type": /\.(?:m?js)$/.test(path) ? "application/javascript" : path.endsWith(".html") ? "text/html" : "application/octet-stream",
    "cache-control": "no-store",
  });
  response.end(body);
});
async function stopServer() {
  if (!server.listening) return;
  await new Promise((resolve) => {
    server.close(resolve);
    server.closeAllConnections();
  });
}
(async () => {
  for (const [name, engine] of Object.entries({ chromium, webkit })) {
    build = first;
    requests = [];
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const base = `http://127.0.0.1:${server.address().port}/GridPuzzle/`;
    const browser = await engine.launch({ headless: true });
    const watched = watch(browser);
    // Both tabs' uncaught errors, the other tab's with its URL.
    const report = { browser: name, version: browser.version(), errors: watched.errors, ended: watched.ended,
      cleanupErrors: watched.cleanupErrors };
    reports.push(report);
    // Opened in the try: outside it, a context or page that will not open
    // leaves the browser up, and its pipes hold the run for ever.
    let page;
    try {
      const context = await browser.newContext();
      page = await context.newPage();
      await page.goto(base);
      await page.evaluate(async () => {
        await navigator.serviceWorker.register("./sw.js");
        await navigator.serviceWorker.ready;
      });
      await page.waitForFunction(() => Boolean(navigator.serviceWorker.controller));
      // Model an existing installed app: its document navigation, not just
      // a subsequent claim(), must already have gone through the old worker.
      await page.reload();
      await page.waitForFunction(() => navigator.serviceWorker.controller?.state === "activated");
      // Keep the real DOM, MessageChannels and service-worker lifecycle;
      // delay only the offline replies to make their ownership deterministic.
      await page.evaluate(async () => {
        window.offlineReplies = [];
        const post = ServiceWorker.prototype.postMessage;
        ServiceWorker.prototype.postMessage = function (message, ports) {
          if (["OFFLINE_STATUS", "PREPARE_OFFLINE"].includes(message.type)) {
            offlineReplies.push({ type: message.type, port: ports[0] });
            return;
          }
          return post.call(this, message, ports);
        };
        for (const id of ["prepare-offline", "offline-state", "update-app", "update-banner", "update-text", "update-banner-button"]) {
          const node = document.createElement(id === "offline-state" || id === "update-banner" ? "div" : "button");
          node.id = id; node.textContent = id; document.body.append(node);
        }
        const { setupOffline } = await import("./offline.js");
        setupOffline((id) => document.getElementById(id));
      });
      await page.waitForFunction(() => offlineReplies.length === 1);
      await page.click("#prepare-offline");
      await page.evaluate(() => offlineReplies[1].port.postMessage({ error: "Verification failed" }));
      await page.waitForFunction(() => document.getElementById("offline-state").textContent === "Verification failed");
      // Port messages are one task source and arrive in order: a sentinel on a
      // fresh channel is delivered only after the late reply has been handled.
      await page.evaluate(() => new Promise((resolve) => {
        offlineReplies[0].port.postMessage({ done: true, ready: true });
        const channel = new MessageChannel();
        channel.port1.onmessage = () => resolve();
        channel.port2.postMessage("delivered");
      }));
      assert.equal(await page.textContent("#offline-state"), "Verification failed", "late startup status cannot replace verification failure");
      await page.click("#prepare-offline");
      await page.evaluate(() => offlineReplies[2].port.postMessage({ done: true, ready: false }));
      await page.waitForFunction(() => !document.getElementById("prepare-offline").disabled);
      assert.match(await page.textContent("#offline-state"), /verification did not complete/i);
      await page.click("#prepare-offline");
      await page.evaluate(() => offlineReplies[3].port.postMessage({ progress: 1, total: 3 }));
      await page.waitForFunction(() => /1 \/ 3/.test(document.getElementById("offline-state").textContent));
      await page.evaluate((script) => {
        window.results = [];
        window.workerDebug = [];
        window.originalController = navigator.serviceWorker.controller;
        window.solver = new Worker(script, { type: "module" });
        window.solver.onmessage = ({ data }) => {
          if (data.loading) window.loading = true;
          else if (data.debug) window.workerDebug.push(data.debug);
          else window.results.push(data);
        };
        window.solver.postMessage("probe");
      }, `./solver-worker.${first}.js`);
      await page.waitForFunction(() => window.results.length === 1);
      assert.deepEqual(await page.evaluate(() => window.results[0]), expected(first));
      assert.equal(requests.filter((request) => request.path === `solver.${first}.wasm`).length, 1, "the pre-update worker uses the verified cache, not the origin");
      await page.evaluate(() => { window.results = []; window.workerDebug = []; window.solver.postMessage("start"); });
      // Pause in the worker itself: an outstanding fetch through the old
      // service worker would intentionally delay activation until it finishes.
      await page.waitForFunction(() => window.loading === true);
      const other = await context.newPage();
      await other.goto(base);
      build = second;
      await other.evaluate(async () => {
        window.outgoingController = navigator.serviceWorker.controller;
        window.updateRegistration = await navigator.serviceWorker.getRegistration();
        await window.updateRegistration.update();
      });
      await other.waitForFunction(() => {
        // Keep this predicate synchronous: a Promise is truthy to the polling
        // helper even when it later resolves to false while install is pending.
        const waiting = window.updateRegistration.waiting;
        if (waiting) { waiting.postMessage({ type: "ACTIVATE" }); return true; }
        return navigator.serviceWorker.controller !== window.outgoingController;
      });
      await page.waitForFunction(() => navigator.serviceWorker.controller && navigator.serviceWorker.controller !== window.originalController);
      // Resume as soon as control changes to cover requests racing activation.
      await page.evaluate(() => window.solver.postMessage("release"));
      await page.waitForFunction(() => window.results.length === 1);
      await page.waitForFunction(() => /App updated/.test(document.getElementById("offline-state").textContent));
      await page.evaluate(() => {
        offlineReplies[3].port.postMessage({ progress: 3, total: 3 });
        offlineReplies[3].port.postMessage({ done: true, ready: true });
      });
      await page.waitForFunction(() => /Reload the updated app/.test(document.getElementById("offline-state").textContent));
      assert.match(await page.textContent("#offline-state"), /Reload the updated app/);
      assert.equal(await page.locator("#prepare-offline").isEnabled(), true);
      await page.click("#prepare-offline");
      assert.equal(await page.evaluate(() => offlineReplies.length), 4, "old tab must not certify the replacement build");
      // controllerchange precedes the activate event's waitUntil work. Read
      // diagnostic metadata only once that migration has actually completed.
      await page.waitForFunction(() => navigator.serviceWorker.controller?.state === "activated");
      report.retained = await page.evaluate(async () => {
        const key = (await caches.keys()).find((key) => key.endsWith("meta:222222222222"));
        const cache = await caches.open(key);
        return (await cache.match(new URL(".retained-solvers.json", location.href))).json();
      });
      assert.deepEqual(await page.evaluate(() => window.results[0]), expected(first));
      // A worker that the old tab starts only now is a client the new service
      // worker has not seen, and "solution-check.js" names no build.
      await page.evaluate((script) => {
        window.late = [];
        const worker = new Worker(script, { type: "module" });
        worker.onmessage = ({ data }) => { if (!data.debug) window.late.push(data); };
        worker.postMessage("probe");
      }, `./solver-worker.${first}.js`);
      await page.waitForFunction(() => window.late.length === 1);
      assert.deepEqual(await page.evaluate(() => window.late[0]), expected(first), "a worker the old tab starts after the update");
      await other.reload();
      await other.evaluate((script) => {
        window.results=[];
        window.solver=new Worker(script,{type:"module"});
        window.solver.onmessage=({data})=>{if(!data.debug&&!data.loading)window.results.push(data);};
        window.solver.postMessage("probe");
      }, `./solver-worker.${second}.js`);
      await other.waitForFunction(() => window.results.length === 1);
      assert.deepEqual(await other.evaluate(() => window.results[0]), expected(second));
      // Prove the same old URL remains available without any network fallback.
      await stopServer();
      await assert.rejects(fetch(base, { method: "HEAD", signal: AbortSignal.timeout(2000) }), "the origin is actually unreachable");
      await page.evaluate(() => window.solver.postMessage("again"));
      await page.waitForFunction(() => window.results.length === 2);
      assert.deepEqual(await page.evaluate(() => window.results[1]), expected(first));
      await other.evaluate(() => window.solver.postMessage("again"));
      await other.waitForFunction(() => window.results.length === 2);
      assert.deepEqual(await other.evaluate(() => window.results[1]), expected(second));
      assert.deepEqual(report.errors, []);
      watched.check(name);
      report.ok = true;
      report.checks = [
        "another tab activates while an old solver initializes",
        "old and new workers keep their exact solver, check and runtime files online and offline",
        "a worker that the old tab starts after the update gets its own build's modules",
        "a reused module response resolves relative dependencies against its requested versioned URL",
        "versioned outgoing worker migration",
        "late startup replies cannot override explicit offline verification failures",
        "negative offline verification is never reported as ready",
        "controller changes cancel old offline acknowledgements without reloading the other tab",
      ];
    } catch (thrown) {
      const error = await watched.lead(thrown);
      report.ok = false;
      report.failure = error.stack;
      report.requests = [...requests];
      // What the page shows after the failure, null for a read that fails. The
      // reads start at once and share READ_LIMIT (watch.cjs), so that a page
      // that will not answer, as in the WebKit hang (web/TESTING.md), cannot
      // hold the run here: a read still waiting then keeps null too, and
      // `readsCutShort` names it.
      if (page) {
        const { values, cutShort } = await readWithin({
          results: [() => page.evaluate(() => window.results), null],
          workerDebug: [() => page.evaluate(() => window.workerDebug), null],
        }, READ_LIMIT);
        Object.assign(report, values, { readsCutShort: cutShort });
      }
      console.error(name, error);
      console.error(JSON.stringify({ retained: report.retained, workerDebug: report.workerDebug, requests }));
    } finally {
      const unclosed = await watched.close(name);
      if (unclosed && report.ok) {
        report.ok = false;
        report.failure = unclosed.stack;
      }
      save();
      await stopServer();
    }
  }
  if (reports.some((report) => !report.ok)) process.exitCode = 1;
})().catch((error) => { console.error(error); process.exitCode = 1; }).finally(() => {
  save();
  server.close();
  exitIfUnclosed(module);
});
