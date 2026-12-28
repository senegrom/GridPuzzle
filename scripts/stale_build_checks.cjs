/* A page left on the previous build after a deploy, with the real service
   worker, OCR and update banner. GitHub Pages replaces the whole site, so
   build X's versioned URLs (vendor/X/, solver.X.wasm, solver-worker.X.js)
   return 404 after the next deploy, while worker X keeps serving page X until
   the user chooses "Update app & reload" (web/README.md, "Offline
   behaviour"). The server here serves the built site as X, then as a later
   build: X's files under that build's names, restamped as build_web.cjs
   stamps them, and that build's own asset list. The tab stays open across
   both deploys, neither navigated nor asking the browser to look for an
   update, so the banner comes from worker X's own check when it meets the
   deploy (or from the browser's, which a page starting a worker can make).
   Part of photo_read_regressions.cjs. */
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");
const { PHONE, sleep } = require("./harness.cjs");
const { unread } = require("./phone_screen_regressions.cjs");
const { CLOSE_LIMIT, cleanUp } = require("./watch.cjs");

const SITE = path.resolve("_site");
const PHOTO = path.resolve("Examples/BrowserScanner/Newspaper/2026-09-07-sudoku.webp");
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".mjs": "text/javascript",
  ".json": "application/json", ".wasm": "application/wasm", ".css": "text/css", ".svg": "image/svg+xml",
  ".png": "image/png", ".webmanifest": "application/manifest+json",
  ".gz": "application/gzip", ".txt": "text/plain; charset=utf-8" };
// What build_web.cjs stamps with the build: text outside vendor/.
const STAMPED = new Set([".html", ".js", ".css", ".svg", ".webmanifest", ".json", ".txt"]);
const ADVICE = "An updated version of the app is ready. Use “Update app & reload”, then";

function origin() {
  const X = JSON.parse(fs.readFileSync(path.join(SITE, "build-info.json"), "utf8")).build;
  let deployed = { build: X, changed: new Set() }, manifest = null, checks = 0, held = null;
  const file = (rel) => {
    const full = path.resolve(SITE, rel);
    return full.startsWith(SITE + path.sep) && fs.existsSync(full) && fs.statSync(full).isFile() ? fs.readFileSync(full) : null;
  };
  // What the deployed build serves at `rel`.
  function bytes(rel) {
    const { build, changed } = deployed;
    if (build === X) return file(rel);
    if (rel === "assets.json") return manifest;
    if (rel.startsWith(`vendor/${X}/`) || rel === `solver.${X}.wasm` || rel === `solver-worker.${X}.js`) return null;
    const source = rel.startsWith(`vendor/${build}/`) ? `vendor/${X}/${rel.slice(`vendor/${build}/`.length)}`
      : rel === `solver.${build}.wasm` ? `solver.${X}.wasm` : rel === `solver-worker.${build}.js` ? `solver-worker.${X}.js` : rel;
    let data = file(source);
    if (!data) return null;
    if (!source.startsWith("vendor/") && STAMPED.has(path.extname(rel))) data = Buffer.from(data.toString("utf8").split(X).join(build));
    // A vendored file of another version: the same file with other bytes.
    return changed.has(rel) ? Buffer.concat([data, Buffer.from(`\n/* as shipped by ${build} */\n`)]) : data;
  }
  const server = http.createServer(async (request, response) => {
    const { pathname } = new URL(request.url, "http://localhost");
    const rel = pathname.startsWith("/GridPuzzle/") ? decodeURIComponent(pathname.slice("/GridPuzzle/".length)) || "index.html" : null;
    if (rel === "sw.js") checks++;
    if (held?.file.test(rel)) await held.until;
    const body = rel === null ? null : bytes(rel);
    if (!body) { response.writeHead(404, { "content-type": "text/plain" }); response.end("Not found"); return; }
    // GitHub Pages lets browsers keep every file for ten minutes.
    response.writeHead(200, { "content-type": TYPES[path.extname(rel)] ?? "application/octet-stream", "cache-control": "max-age=600" });
    response.end(body);
  });
  return {
    X, server,
    // How often the browser has fetched sw.js: its update checks.
    get checks() { return checks; },
    // Files whose path fits `file` do not come until the function this returns is called.
    hold(file) {
      let release;
      held = { file, until: new Promise((resolve) => { release = resolve; }) };
      return () => { held = null; release(); };
    },
    // From now on the origin serves only `build`, whose files are X's but
    // for those in `changed` (paths under `build`).
    deploy(build, changed = []) {
      deployed = { build, changed: new Set(changed) };
      const assets = JSON.parse(file("assets.json")).assets.map(({ path: from }) => {
        const to = from.split(X).join(build), data = bytes(to);
        return { path: to, bytes: data.length, sha256: crypto.createHash("sha256").update(data).digest("hex") };
      });
      manifest = Buffer.from(JSON.stringify({ build, assets }) + "\n");
    },
  };
}

async function ready(page) {
  await page.waitForSelector('body[data-ready="true"]', { timeout: 120000 });
  await page.evaluate(async () => { window.__staleState = (await import("./app.js")).getState; });
}
const pageBuild = (page) => page.evaluate(() => document.getElementById("build-label").textContent.split(" · ").at(-1));
// `build` installed and waiting, and the banner offering it. Nothing here
// asks the browser to look for it: worker X does, when a file it misses
// leads it to the origin's list of another build (sw.js, requestUpdate()).
async function updateFound(page, build) {
  const end = Date.now() + 90000;
  for (;;) {
    const state = await page.evaluate(async (build) => {
      const registration = await navigator.serviceWorker.getRegistration();
      return { waiting: Boolean(registration.waiting), installing: Boolean(registration.installing),
        stored: (await caches.keys()).some((name) => name.endsWith(`:meta:${build}`)),
        banner: !document.getElementById("update-banner").hidden };
    }, build);
    if (state.waiting && !state.installing && state.stored && state.banner) return;
    if (Date.now() > end) throw Error(`build ${build} was not found waiting: ${JSON.stringify(state)}`);
    await sleep(250);
  }
}
/* The photo goes to the page as its bytes, an in-memory File, as every other
   suite hands over its pictures. Given a path, Playwright lets WebKit open the
   file itself, and WebKit on Windows refuses, now and then, to read a file
   last modified on a whole second, which is what `git archive | tar -x`
   leaves every file ("The object can not be found here."; web/TESTING.md,
   "Running the suites from an export"). Every status the app shows is a new
   text node, so a status written before the photo was chosen (an earlier
   error, say) cannot end the wait. Of those the app shows for this photo, a
   found grid or the corners request ends it, and so does an error, at once,
   as a refusal with what the app said; its progress ("Finding the grid…")
   and other notices do not. */
async function choosePhoto(page) {
  await page.evaluate(() => {
    document.getElementById("auto-solve").checked = false;
    window.__staleChosen = document.getElementById("status-text").firstChild;
  });
  await page.setInputFiles("#photo-file", { name: path.basename(PHOTO), mimeType: "image/webp", buffer: fs.readFileSync(PHOTO) });
  const shown = await (await page.waitForFunction(() => {
    const node = document.getElementById("status-text"), text = node.textContent;
    if (node.firstChild === window.__staleChosen) return false;
    if (/grid found|may be the grid/i.test(text)) return { text };
    return document.getElementById("status").classList.contains("error") && { text, refused: true };
  }, null, { timeout: 120000 })).jsonValue();
  assert.ok(!shown.refused, `the app refused the photo: ${shown.text}`);
}
async function read(page) {
  await page.evaluate(() => {
    const node = document.getElementById("status-text");
    window.__staleLog = [];
    window.__staleObserver?.disconnect();
    window.__staleObserver = new MutationObserver(() => window.__staleLog.push(node.textContent));
    window.__staleObserver.observe(node, { childList: true, characterData: true, subtree: true });
  });
  await page.click("#read-photo");
  await page.waitForFunction(() => window.__staleLog.length > 0 && !window.__staleState().busy, null, { timeout: 180000 });
  return page.evaluate(() => ({
    status: document.getElementById("status").className,
    text: document.getElementById("status-text").textContent,
    clues: window.__staleState().puzzle.cells.filter(Number.isInteger).length,
  }));
}
async function prepareOffline(page) {
  await page.locator("#prepare-offline").evaluate((button) => { button.closest("details").open = true; });
  await page.click("#prepare-offline");
  await page.waitForFunction(() => {
    const text = document.getElementById("offline-state").textContent;
    return !document.getElementById("prepare-offline").disabled && !/^Downloading/.test(text);
  }, null, { timeout: 180000 });
  return page.textContent("#offline-state");
}

async function staleBuild(browser, report) {
  const site = origin(), started = Date.now();
  await new Promise((resolve) => site.server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${site.server.address().port}/GridPuzzle/`;
  // Opened in the try, and the server stopped however closing the context
  // ends: the engine fails and its browser closes all the same, and a server
  // left listening then holds the run for ever. That close rejects when it is
  // the first call to meet a lost browser, and it never settles while a WebKit
  // child still holds the browser's pipes, so it is given watch.cjs's
  // CLOSE_LIMIT, as the browser's close is (web/TESTING.md). Either is a
  // clean-up failure, as the browser's is: it goes in the report's
  // cleanupErrors and on stderr, and it is the check's failure only if the
  // check has none of its own.
  let context, passed = false;
  try {
    context = await browser.newContext({ ...PHONE, serviceWorkers: "allow" });
    const page = await context.newPage();
    page.setDefaultTimeout(60000);
    const result = report.staleBuild = { build: site.X };
    // An installed app that never read a photo: its worker stores no OCR.
    await page.goto(base); await ready(page);
    await page.waitForFunction(() => Boolean(navigator.serviceWorker.controller), null, { timeout: 120000 });
    const checked = site.checks, reloaded = Date.now();
    await page.reload(); await ready(page);
    // A navigation makes the browser look for an update a moment after the
    // page has loaded (it waits while the page keeps its worker busy). The
    // deploy comes after that check, which must not be what finds it; a
    // browser that has not looked within 20 s is taken not to.
    while (site.checks === checked && Date.now() - reloaded < 20000) await sleep(100);
    result.reloadCheck = site.checks > checked;
    // From here on the tab is kept open: a navigation would end this mark.
    await page.evaluate(() => { window.__staleTab = true; });
    const kept = () => page.evaluate(() => window.__staleTab === true);
    const seconds = (since) => Math.round((Date.now() - since) / 100) / 10;
    // A deploy of another OCR runtime: nothing identical to X's remains.
    const changed = "feedbeef0001", unchanged = "feedbeef0002";
    const gone = `Some of this version’s files are no longer on the server. ${ADVICE} download for offline use again.`;
    site.deploy(changed, [`vendor/${changed}/tesseract/tesseract.min.js`]);
    assert.equal(await page.isHidden("#update-banner"), true, "nothing has found the deploy yet");
    // Downloading for offline use starts no worker, so the browser does not
    // look for the deploy, as it may when a page starts one: only worker X's
    // own check, at the first file it misses, can bring the banner. The
    // download stops at the OCR runtime, before or after that check's worker
    // is installed.
    const download = await prepareOffline(page);
    const failedAt = Date.now();
    assert.ok([`Could not download vendor/${site.X}/tesseract/tesseract.min.js. Stay online and retry.`, gone].includes(download),
      download);
    await updateFound(page, changed);
    const bannerSeconds = seconds(failedAt);
    assert.ok(await kept(), "the update is offered in the open tab");
    assert.equal(await pageBuild(page), site.X, "the page keeps its build until the user updates");
    await choosePhoto(page);
    const failed = await read(page);
    assert.equal(failed.status, "status error");
    assert.equal(failed.text, `Recognition could not load. ${ADVICE} try again.`);
    assert.equal(await prepareOffline(page), gone);
    result.runtimeChanged = { firstDownload: download, bannerSeconds, read: failed.text, offline: true };
    // A later deploy with X's OCR runtime under its own URLs: page X reads,
    // while worker X, finding that build on the origin, gets it installed
    // (the browser may look for it too when the read starts its OCR worker,
    // but need not).
    site.deploy(unchanged);
    const stale = await read(page);
    assert.equal(stale.text, "Puzzle read.", JSON.stringify(stale));
    assert.ok(stale.clues >= 20, `only ${stale.clues} clues were read`);
    const readAt = Date.now();
    await updateFound(page, unchanged);
    const updateSeconds = seconds(readAt);
    assert.ok(await kept());
    assert.equal(await pageBuild(page), site.X);
    assert.match(await prepareOffline(page), /^Offline assets are ready on this device/);
    result.runtimeUnchanged = { clues: stale.clues, updateSeconds, offline: true };
    // The offered update: the updated page reads the photo too.
    await Promise.all([page.waitForNavigation({ timeout: 120000 }), page.click("#update-banner-button")]);
    await ready(page);
    assert.equal(await pageBuild(page), unchanged);
    await choosePhoto(page);
    const updated = await read(page);
    assert.equal(updated.text, "Puzzle read.", JSON.stringify(updated));
    result.updated = { clues: updated.clues };
    // The next update, chosen while a file of the offline download does not
    // come: the running worker lets go of it, so the new one can start at once,
    // and the updated page goes on with the download, in sight.
    const next = "feedbeef0003", release = site.hold(/traineddata/);
    await page.evaluate(async () => {
      const { assets } = await (await fetch("./assets.json")).json(), { sha256 } = assets.find(({ path }) => path.endsWith("traineddata.gz"));
      const cache = await caches.open((await caches.keys()).find((name) => name.endsWith("content-v1")));
      if (!await cache.delete(new URL(`.gridpuzzle-cache/${sha256}`, location.href))) throw Error("The language data was not stored");
      document.getElementById("prepare-offline").closest("details").open = true;
    });
    await page.click("#prepare-offline");
    await page.waitForFunction(() => /^Downloading/.test(document.getElementById("offline-state").textContent));
    site.deploy(next);
    await page.evaluate(async () => { await (await navigator.serviceWorker.getRegistration()).update(); });
    await updateFound(page, next);
    const chosen = Date.now();
    await page.click("#update-banner-button");
    // Not for a navigation: what the page notes in its history entry counts as one.
    await page.waitForFunction((build) => document.body.dataset.ready && document.getElementById("build-label").textContent.endsWith(build), next, { timeout: 30000 });
    result.updateDuringDownload = { seconds: seconds(chosen) };
    release();
    await page.waitForFunction(() => /^Offline assets are ready/.test(document.getElementById("offline-state").textContent));
    assert.deepEqual(await unread(page, "offline-state"), []);
    result.seconds = Math.round((Date.now() - started) / 1000);
    passed = true;
  } finally {
    const unclosed = context && await cleanUp("context", () => context.close(), CLOSE_LIMIT);
    if (unclosed) { report.cleanupErrors.push(unclosed); console.error(`${report.browser}: ${unclosed}`); }
    site.server.closeAllConnections?.();
    await new Promise((resolve) => site.server.close(resolve));
    if (unclosed && passed) throw new Error(unclosed);
  }
}
module.exports = { staleBuild, choosePhoto, TYPES };
