/* A first visit on which one of the app's files does not come, one file after
   the other: the page says so in a line of its own that is true, ends with what
   to do, and can be read on a small phone's screen. With the real workers and
   the real reader, and without a service worker, which is not in control yet
   while such a visit lasts. Part of photo_read_regressions.cjs. */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");
const { PHONE } = require("./harness.cjs");
const { unread } = require("./phone_screen_regressions.cjs");
const { choosePhoto, TYPES } = require("./stale_build_checks.cjs");
const { CLOSE_LIMIT, cleanUp } = require("./watch.cjs");

const SITE = path.resolve("_site");
const SOLVER = ["The solver could not be loaded. Check the connection and reload the app."],
  PICTURES = ["Image processing could not be loaded. Go online and try again, or reload the app."],
  READER = ["Recognition could not load. Go online and try again.", "It needs one download of about 5 MB."];

const solve = async (page) => { await page.tap("#example"); await page.tap("#solve"); };
// A picture whose grid cannot be looked for is refused at once.
const choose = (page) => choosePhoto(page).catch(() => {});
const read = async (page) => { await choosePhoto(page); await page.tap("#read-photo"); };
// What does not come, by its name, what the user does, and what the page says then.
const LOST = [
  ["the solver's worker", /^solver-worker\./, solve, SOLVER],
  ["the solver", /^solver\..*\.wasm$/, solve, SOLVER],
  ["the picture worker", /^geometry-worker\.js$/, choose, PICTURES],
  ["the reader's worker", /^ocr-host-worker\.js$/, read, READER],
  ["the reader", /tesseract\.min\.js$/, read, READER],
  ["the reader's own worker", /worker\.min\.js$/, read, READER],
  ["the reader's core", /tesseract-core/, read, READER],
  ["the language data", /traineddata/, read, READER],
];

// The built site, but for the files whose name fits `lost`: their connection breaks off.
async function origin() {
  const site = { lost: null };
  site.server = http.createServer((request, response) => {
    const rel = decodeURIComponent(new URL(request.url, "http://localhost").pathname).slice("/GridPuzzle/".length) || "index.html";
    if (site.lost?.test(rel)) { request.socket.destroy(); return; }
    fs.readFile(path.join(SITE, rel), (error, body) => {
      response.writeHead(error ? 404 : 200, { "content-type": TYPES[path.extname(rel)] ?? "application/octet-stream", "cache-control": "no-store" });
      response.end(error ? "Not found" : body);
    });
  });
  await new Promise((resolve) => site.server.listen(0, "127.0.0.1", resolve));
  site.base = `http://127.0.0.1:${site.server.address().port}/GridPuzzle/`;
  return site;
}

async function lostFiles(browser, report) {
  const site = await origin(), says = report.lostFiles = {}, open = [];
  let passed = false;
  try {
    const visit = async (name, lost, check) => {
      site.lost = lost;
      const context = await browser.newContext({ ...PHONE, viewport: { width: 375, height: 547 }, reducedMotion: "reduce" });
      try {
        const page = await context.newPage();
        page.setDefaultTimeout(30000);
        await page.goto(site.base);
        await check(page);
      } catch (error) {
        error.message = `Without ${name}: ${error.message}`;
        throw error;
      } finally {
        const unclosed = await cleanUp("context", () => context.close(), CLOSE_LIMIT);
        if (unclosed) { open.push(unclosed); report.cleanupErrors.push(unclosed); console.error(`${report.browser}: ${unclosed}`); }
      }
    };
    // Nothing of the app runs then, however finished the page looks.
    await visit("a module of the page", /^turn-cues\.js$/, async (page) => {
      await page.waitForSelector("#starting", { state: "visible" });
      assert.deepEqual(await unread(page, "starting"), []);
      assert.equal(await page.textContent("#status-text"), "Starting…");
      assert.equal(await page.locator("[data-cell]").count(), 0);
      // With the connection back, the line's own link is enough.
      site.lost = null;
      await page.tap("#starting a");
      await page.waitForSelector('body[data-ready="true"]');
    });
    for (const [name, lost, act, [line, second = ""]] of LOST)
      await visit(name, lost, async (page) => {
        await page.waitForSelector('body[data-ready="true"]');
        assert.equal(await page.isVisible("#starting"), false);
        assert.equal(await page.textContent("#status-text"), "Ready when you are.");
        await act(page);
        await page.waitForSelector("#status.error");
        const said = await page.textContent("#status-text"), detail = await page.textContent("#status-detail");
        says[name] = `${said} / ${detail}`;
        assert.equal(said, line);
        assert.ok(detail.startsWith(second) && !/:\/\//.test(detail), detail);
        assert.deepEqual(await unread(page, "status-text", "status-detail"), []);
        // It keeps its word: with the connection back, the same tap is enough.
        if (name !== "the language data") return;
        site.lost = null;
        await page.evaluate(() => { document.getElementById("auto-solve").checked = false; });
        await page.tap("#read-photo");
        await page.waitForFunction(() => document.getElementById("status-text").textContent === "Puzzle read.", null, { timeout: 120000 });
      });
    passed = true;
  } finally {
    site.server.closeAllConnections?.();
    await new Promise((resolve) => site.server.close(resolve));
    if (passed && open.length) throw new Error(open[0]);
  }
}
module.exports = { lostFiles };
