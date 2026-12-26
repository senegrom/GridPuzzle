/* Real DOM, session and solver regressions. Scanner outputs are deterministic. */
const assert = require("node:assert/strict");
const { serve, engines, main } = require("./harness.cjs");
const { READ_LIMIT, readWithin } = require("./watch.cjs");
async function ready(page) {
  await page.waitForSelector('body[data-ready="true"]');
  await page.evaluate(async () => { window.repairApp = await import("./app.js"); });
}
// Runs `step`, then `putBack`, the page call that puts the page back for the
// steps after it, as the step's finally did, with the step's own failure
// first, as live_camera_regressions.cjs does for its own steps. The call has
// READ_LIMIT (watch.cjs), since Playwright gives page.evaluate() no timeout:
// a page that will not answer, as in the WebKit hang or with its main thread
// kept busy (web/TESTING.md), cannot hold the run there. A call still waiting
// at the limit is named in the engine's report's `readsCutShort`, as
// `<name>: no answer within 19.9 s`, and one that fails in its
// `stepCleanupErrors`, as `<name>: <its error>`; each list is made when it
// first gets one. After a step that failed, its own failure is what is
// thrown, whatever the call did. After a step that passed, a call cut short
// fails it, with that line as its failure, since the page was not put back
// for the steps after it, and a call that fails fails it with its own error,
// as it always did.
async function stepThenPutBack(report, name, step, putBack) {
  let failed = false, failure;
  try { await step(); } catch (error) { failed = true; failure = error; }
  const { values: { [name]: rejected }, cutShort } = await readWithin({
    [name]: [async () => { try { await putBack(); } catch (error) { return { error }; } }, undefined],
  }, READ_LIMIT);
  if (cutShort.length) report.readsCutShort = [...(report.readsCutShort ?? []), ...cutShort];
  if (rejected) report.stepCleanupErrors = [...(report.stepCleanupErrors ?? []),
    `${name}: ${rejected.error?.message || String(rejected.error)}`];
  if (failed) throw failure;
  if (cutShort.length) throw new Error(cutShort[0]);
  if (rejected) throw rejected.error;
}
async function importRegressions(page, report) {
  const before = await page.evaluate(() => repairApp.getState().puzzle);
  const latin = { type: "latinsquare", rows: 2, cols: 2, cells: [null, null, null, null] };
  await page.evaluate(() => {
    window.originalImportText = File.prototype.text;
    File.prototype.text = function () {
      if (this.name === "held-puzzle.json")
        return new Promise((resolve, reject) => { window.heldImport = { resolve, reject }; });
      return originalImportText.call(this);
    };
  });
  // The page's own file reading goes back after the step (stepThenPutBack()).
  await stepThenPutBack(report, "file reading after held imports", async () => {
    for (const late of ["success", "error"]) {
      for (const newer of ["oversized file", "oversized draft", "invalid JSON draft", "invalid puzzle draft"]) {
        await page.evaluate(() => { window.heldImport = null; });
        await page.setInputFiles("#json-file", {
          name: "held-puzzle.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(latin)),
        });
        await page.waitForFunction(() => window.heldImport !== null);
        if (newer === "oversized file")
          await page.setInputFiles("#json-file", {
            name: "oversized.json", mimeType: "application/json", buffer: Buffer.alloc(200001, 32),
          });
        else {
          await page.fill("#json-data", newer === "oversized draft" ? "x".repeat(200001)
            : newer === "invalid JSON draft" ? "{" : '{"type":"auto"}');
          await page.click("#apply-json");
        }
        const message = await page.textContent("#status-text");
        assert.ok(message.length > 0);
        await page.evaluate(async ({ late, payload }) => {
          if (late === "success") heldImport.resolve(JSON.stringify(payload));
          else heldImport.reject(Error("Obsolete file failed"));
          // Let the real asynchronous onchange continuation finish.
          await new Promise((resolve) => setTimeout(resolve, 0));
        }, { late, payload: latin });
        assert.deepEqual(await page.evaluate(() => repairApp.getState().puzzle), before, `${newer}: stale board`);
        assert.equal(await page.textContent("#status-text"), message, `${newer}: stale status`);
      }
    }
  }, () => page.evaluate(() => { File.prototype.text = originalImportText; }));
  for (const black of [null, false, 0, ""]) {
    await page.fill("#json-data", JSON.stringify({ ...latin, black }));
    await page.click("#apply-json");
    assert.match(await page.textContent("#status-text"), /black-cell metadata/);
    assert.deepEqual(await page.evaluate(() => repairApp.getState().puzzle), before);
  }
  await page.fill("#json-data", JSON.stringify({ type: "str8ts", rows: 1, cols: 1, cells: [null] }));
  await page.click("#apply-json");
  assert.match(await page.textContent("#status-text"), /2 × 2/);
  assert.deepEqual(await page.evaluate(() => repairApp.getState().puzzle), before);
  for (const type of ["str8ts", "hidato"]) {
    await page.fill("#json-data", JSON.stringify({ ...latin, type, cells: ["#", "#", "#", "#"],
      ...(type === "str8ts" ? { black: [0, 1, 2, 3] } : {}) }));
    await page.click("#apply-json");
    assert.equal(await page.textContent("#status-text"), "Backup or puzzle imported.");
    assert.equal(await page.evaluate(() => repairApp.getState().needsReview), true,
      "a legacy definition import must not silently confirm its clues");
    await page.click("#solve");
    assert.match(await page.textContent("#status-text"), /at least one/);
    assert.equal(await page.evaluate(() => repairApp.getState().busy), false);
    assert.equal(await page.evaluate(() => repairApp.getState().result), null);
  }
  for (const type of ["hidato", "numbrix"]) {
    await page.fill("#json-data", JSON.stringify({ ...latin, type, cells: [1, 1, null, null] }));
    await page.click("#apply-json");
    assert.equal(await page.textContent("#status-text"), "Backup or puzzle imported.");
    assert.equal(await page.evaluate(() => repairApp.getState().needsReview), true,
      "a legacy definition import must not silently confirm its clues");
    await page.click("#solve");
    assert.match(await page.textContent("#status-text"), /must not repeat/);
    assert.equal(await page.evaluate(() => repairApp.getState().busy), false);
    assert.equal(await page.evaluate(() => repairApp.getState().result), null);
  }
}
async function scan(page) {
  const image = await page.evaluate(async () => {
    const { Scanner, puzzleFromReadings } = await import("./scanner.js");
    Scanner.prototype.detect = async () => ({ rows: 3, cols: 3, confidence: 0.99,
      corners: [{ x: 0, y: 0 }, { x: 599, y: 0 }, { x: 599, y: 599 }, { x: 0, y: 599 }] });
    Scanner.prototype.read = async () => ({ ...puzzleFromReadings({
      entries: [{ kind: "value", cell: 0, text: "1", confidence: 99 },
        { kind: "blackvalue", cell: 4, text: "3", confidence: 99 }],
      black: [false, false, false, false, true, false, false, false, false],
      meta: { rows: 3, cols: 3, boxes: false }, mask: new Uint8Array(900), width: 30, height: 30,
    }, "auto", 3, 3), rectified: canvas });
    const canvas = document.createElement("canvas"); canvas.width = canvas.height = 600;
    canvas.getContext("2d").fillRect(0, 0, 600, 600);
    document.getElementById("auto-solve").checked = false;
    return canvas.toDataURL("image/png").split(",")[1];
  });
  await page.selectOption("#puzzle-type", "auto");
  await page.setInputFiles("#photo-file", { name: "reading.png", mimeType: "image/png", buffer: Buffer.from(image, "base64") });
  await page.waitForFunction(() => document.getElementById("status-text").textContent === "Grid found.");
  await page.click("#read-photo");
  await page.waitForFunction(() => document.getElementById("status-text").textContent === "Puzzle read.");
}
async function cell(page, index, value) {
  await page.click(`[data-cell="${index}"]`);
  await page.fill("#cell-value", String(value));
  await page.click("#save-cell");
  await page.waitForFunction(() => !document.getElementById("cell-dialog").open);
}
// A real 6000x6000 lossless WebP with resized decoding unavailable must not
// fall back to full decoding. Then the page's createImageBitmap and
// Image.prototype.decode go back (stepThenPutBack()).
async function oversizedWebp(page, report) {
  await page.evaluate(() => {
    window.repairBitmap = window.createImageBitmap;
    window.repairDecode = Image.prototype.decode;
    window.repairFullDecodes = 0;
    window.createImageBitmap = async () => { throw Error("Resized decoder unavailable"); };
    Image.prototype.decode = function () { window.repairFullDecodes++; return repairDecode.call(this); };
  });
  await stepThenPutBack(report, "image decoding after an oversized WebP", async () => {
    await page.setInputFiles("#photo-file", { name: "oversized.webp", mimeType: "image/webp", buffer: Buffer.from("524946461e000000574542505650384c110000002f6fd7db0507d0fffef7bfff8188e87f0000", "hex") });
    await page.waitForFunction(() => document.getElementById("status-text").textContent.includes("cannot downscale"));
    assert.equal(await page.evaluate(() => repairFullDecodes), 0);
  }, () => page.evaluate(() => { window.createImageBitmap = repairBitmap; Image.prototype.decode = repairDecode; }));
}
async function exercise(page, base, report) {
  await page.goto(base); await ready(page); await scan(page);
  const pending = await page.evaluate(() => repairApp.getState());
  assert.deepEqual(pending.blackReadings, [{ cell: 4, value: 3 }]);
  assert.ok(pending.cellUncertain.includes(4));
  await page.reload(); await ready(page);
  assert.deepEqual(await page.evaluate(() => repairApp.getState().blackReadings), pending.blackReadings);
  await page.selectOption("#puzzle-type", "str8ts"); await page.click("#use-type");
  const corrected = await page.evaluate(() => repairApp.getState());
  assert.equal(corrected.puzzle.cells[4], 3); assert.ok(corrected.cellUncertain.includes(4));
  assert.ok(corrected.needsReview);
  await page.click("#solve");
  assert.equal(await page.locator("#confirm-dialog").isVisible(), true);
  await page.click("#confirm-solve");
  await page.waitForFunction(() => repairApp.getState().result !== null, null, { timeout: 120000 });
  assert.equal(await page.evaluate(() => repairApp.getState().result.status), "unique");
  await page.click("#undo");
  assert.equal(await page.evaluate(() => repairApp.getState().puzzle.type), "hidato");
  assert.deepEqual(await page.evaluate(() => repairApp.getState().blackReadings), pending.blackReadings);
  await scan(page);
  // A manually confirmed blank must not resurrect a stale OCR digit later.
  await page.click('[data-cell="4"]'); await page.click("#save-cell");
  assert.deepEqual(await page.evaluate(() => repairApp.getState().blackReadings), []);
  await page.selectOption("#puzzle-type", "str8ts"); await page.click("#use-type");
  assert.equal(await page.evaluate(() => repairApp.getState().puzzle.cells[4]), "#");
  await page.click("#undo"); await page.click("#undo");
  assert.deepEqual(await page.evaluate(() => repairApp.getState().blackReadings), pending.blackReadings);
  await cell(page, 0, 2); await cell(page, 0, 3);
  await page.click("#show-crop");
  await page.evaluate(async () => { (await import("./scanner.js")).Scanner.prototype.detect = async () => { throw Error("Detector unavailable"); }; });
  await page.click("#detect-photo");
  await page.waitForFunction(() => document.getElementById("status-text").textContent === "Detector unavailable");
  assert.equal(await page.locator("#undo").isEnabled(), true);
  await page.click("#undo");
  assert.equal(await page.evaluate(() => repairApp.getState().puzzle.cells[0]), 2);
  await oversizedWebp(page, report);
  const before = await page.evaluate(() => repairApp.getState().puzzle);
  await page.evaluate(() => document.getElementById("data-editor").open = true);
  await page.fill("#json-data", JSON.stringify({ type: "kenken", rows: 2, cols: 2, cells: [1, 2, 2, 1],
    cages: [1, 2, 2, 1].map((target, i) => ({ cells: [i], target, op: null })) }));
  await page.click("#apply-json");
  assert.match(await page.textContent("#status-text"), /operator/);
  assert.deepEqual(await page.evaluate(() => repairApp.getState().puzzle), before);
}
async function playPhotoRegressions(page) {
  // Re-scan without reloading: the photo mapping must still be present.
  await scan(page);
  await page.selectOption("#puzzle-type", "str8ts"); await page.click("#use-type");
  await page.click("#solve"); await page.click("#confirm-solve");
  await page.waitForFunction(() => repairApp.getState().result !== null, null, { timeout: 120000 });
  assert.equal(await page.evaluate(() => repairApp.getState().result.status), "unique");
  await page.click("#photo-view");
  assert.equal(await page.locator("#solution-photo").isVisible(), true);
  const solved = await page.evaluate(() => repairApp.getState());
  await page.selectOption("#edit-tool", "play");
  assert.equal(await page.locator("#solution-photo").isVisible(), false);
  assert.equal(await page.locator("#board-scroll").isVisible(), true);
  assert.equal(await page.locator("#photo-view").isDisabled(), true);
  assert.equal(await page.locator("#save-photo").isVisible(), false);
  assert.equal(await page.locator("#next-solution").isVisible(), false);
  assert.deepEqual(await page.evaluate(() => repairApp.getState().play), solved.play);
  await page.selectOption("#edit-tool", "value"); await page.click("#photo-view");
  assert.equal(await page.locator("#solution-photo").isVisible(), true);
  assert.deepEqual(await page.evaluate(() => repairApp.getState().result), solved.result);
}
// The largest target a cage can have, of 13 digits, goes through the page's
// own number field: Save and Undo leave the rest of the board as it was.
async function largestCage(page) {
  const maximum = await page.evaluate(async () => {
    const { makePuzzle } = await import("./model.js"), p = makePuzzle("kenken", 25);
    p.cells = Array.from({ length: 625 }, (_, i) => (16 * (i % 25 - Math.floor(i / 25)) + 2509) % 25 + 1);
    const cells = [];
    for (let r = 0; r < 12; r++) { cells.push(r * 25 + r); if (r < 11) cells.push(r * 25 + r + 1); }
    p.cages = [{ cells, target: 1e12, op: "*" }, ...p.cells.flatMap((target, cell) =>
      cells.includes(cell) ? [] : [{ cells: [cell], target, op: "=" }])];
    return p;
  });
  await page.setInputFiles("#json-file", { name: "maximum-kenken.json", mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(maximum)) });
  await page.waitForFunction(() => repairApp.getState().puzzle.rows === 25);
  await page.selectOption("#edit-tool", "cage");
  // Cage selection is multi-cell; DOM clicks avoid scrolling a 25-row board
  // obscuring the target control, while exercising the actual board handler.
  await page.evaluate((cells) => cells.forEach((cell) => document.querySelector(`#board [data-cell="${cell}"]`)
    .dispatchEvent(new MouseEvent("click", { bubbles: true }))), maximum.cages[0].cells);
  await page.fill("#cage-target", "1000000000000"); await page.selectOption("#cage-op", "*");
  await page.click("#save-cage");
  const saved = await page.evaluate(() => repairApp.getState().puzzle);
  assert.deepEqual(saved.cells, maximum.cells);
  assert.deepEqual(saved.cages.find((c) => c.target === 1e12), maximum.cages[0]);
  assert.match(await page.textContent("#status-text"), /Cage saved/);
  await page.click("#undo");
  assert.deepEqual(await page.evaluate(() => repairApp.getState().puzzle.cages), maximum.cages);
}
async function run() {
  const server = await serve({ pages: true });
  try {
    await engines("scanner-repairs.json", async (page, report) => {
      await exercise(page, server.base, report); await playPhotoRegressions(page); await importRegressions(page, report); await largestCage(page);
    });
  } finally {
    server.close();
  }
}
module.exports = { run, stepThenPutBack, importRegressions, oversizedWebp };
main(module, run);
