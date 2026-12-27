/* The window for one cell in the real page, with a controlled reader: what of
   it a phone shows, also above the keyboard, and what its buttons do. */
const assert = require("node:assert/strict");
const { serve, engines, main, sleep } = require("./harness.cjs");

// What Safari leaves of a phone's screen, and the lowest and highest that the
// keyboard then leaves of that. "icon": the app on the Home Screen.
const PHONES = {
  "iPhone SE": { size: [375, 547], keyboard: [240, 337] },
  "iPhone 15": { size: [393, 659], keyboard: [340, 435] },
  "iPhone 15 icon": { size: [393, 759], keyboard: [458, 517] },
  "iPhone SE on its side": { size: [667, 331], keyboard: [110, 150] },
  "iPhone 15 on its side": { size: [852, 343], keyboard: [110, 150] },
  "iPhone 15 icon on its side": { size: [852, 393], keyboard: [110, 150] },
  "320 px wide": { size: [320, 480], keyboard: null },
};
// The part of the window that is in sight above a keyboard that leaves
// `height`: on an iPhone Safari puts the field's middle into the middle of what
// is left, wherever it stood (WebKit's _zoomToFocusRect; only an iPad leaves a
// field alone that is in sight).
function aboveKeyboard(window, field, height) {
  const top = (field.top + field.bottom - height) / 2;
  return { top: Math.max(top, window.top), bottom: Math.min(top + height, window.bottom) };
}
const inSight = (part, view) => Math.max(0, Math.min(part.bottom, view.bottom) - Math.max(part.top, view.top)) / (part.bottom - part.top);

async function setup(page, base) {
  await page.goto(base);
  await page.waitForSelector('body[data-ready="true"]');
  return page.evaluate(async () => {
    window.cellApp = await import("./app.js");
    window.cellModel = await import("./model.js");
    const { Scanner } = await import("./scanner.js"), canvas = () => {
      const c = document.createElement("canvas"), context = c.getContext("2d");
      c.width = c.height = 400; context.fillStyle = "white"; context.fillRect(0, 0, 400, 400);
      return c;
    };
    // The reading of the next photograph: { puzzle, doubts }.
    window.cellReading = null;
    Scanner.prototype.detect = async () => ({ rows: cellReading.puzzle.rows, cols: cellReading.puzzle.cols, confidence: 0.99,
      corners: [{ x: 0, y: 0 }, { x: 399, y: 0 }, { x: 399, y: 399 }, { x: 0, y: 399 }] });
    Scanner.prototype.read = async () => ({ puzzle: structuredClone(cellReading.puzzle), cellUncertain: cellReading.doubts,
      uncertain: cellReading.doubts, cageUncertain: [], needsReview: true, notes: [], rectified: canvas() });
    document.getElementById("auto-solve").checked = false;
    return canvas().toDataURL("image/png").split(",")[1];
  });
}
// Puts a reading on the board through the photo flow, so that each cell has
// its piece of the photograph.
async function photograph(page, image, type, change = "") {
  await page.evaluate(({ type, change }) => {
    const puzzle = cellModel.demo(type), doubts = puzzle.cells.flatMap((value, i) => value === null ? [] : [i]);
    if (change === "two sums") puzzle.clues.push({ cell: 0, across: 16, down: 17 });
    window.cellReading = { puzzle, doubts };
  }, { type, change });
  await page.selectOption("#puzzle-type", type);
  await page.setInputFiles("#photo-file", { name: `${type}.png`, mimeType: "image/png", buffer: Buffer.from(image, "base64") });
  await page.waitForFunction(() => document.getElementById("status-text").textContent === "Grid found.");
  await page.click("#read-photo");
  await page.waitForFunction(() => document.getElementById("status-text").textContent === "Puzzle read.");
}
const tap = (page, cell) => page.evaluate((cell) => document.querySelector(`#board [data-cell="${cell}"]`)
  .dispatchEvent(new MouseEvent("click", { bubbles: true })), cell);
const measure = (page) => page.evaluate(() => {
  const box = (e) => { const { left, right, top, bottom } = e.getBoundingClientRect(); return { left, right, top, bottom }; };
  const dialog = document.getElementById("cell-dialog"), ink = getComputedStyle(document.body).color;
  return { window: box(dialog), scrolls: dialog.scrollHeight > dialog.clientHeight, focus: document.activeElement.id,
    parts: Object.fromEntries([...document.querySelectorAll("#cell-form canvas, #cell-form input, #cell-form button")]
      .filter((e) => e.getClientRects().length).map((e) => [e.id, { ...box(e), cut: e.scrollWidth > e.clientWidth,
        dark: getComputedStyle(e).backgroundColor === ink, font: parseFloat(getComputedStyle(e).fontSize) }])) };
});
// One layout for every kind of cell and every screen: the piece of the
// photograph left, what is typed and "Save & next" right of it.
async function layout(page, report, image) {
  const cells = {
    "a doubtful clue": { type: "sudoku", cell: 0, field: "cell-value", piece: true },
    "a black Kakuro cell": { type: "kakuro", change: "two sums", cell: 0, field: "across-value", also: ["down-value"], piece: true },
    "a white Kakuro cell": { type: "kakuro", cell: 4, field: "cell-value", piece: true },
    "a black Str8ts cell": { type: "str8ts", cell: 4, field: "cell-value", piece: true },
    "a clue in a Killer cage": { type: "killersudoku", cell: 1, field: "cell-value", piece: true },
    "a clue without a photograph": { typed: "hidato", cell: 0, field: "cell-value" },
    "a black Hidato cell without a photograph": { typed: "hidato", black: true, cell: 1 },
    "an answer in Play": { typed: "sudoku", play: true, cell: 2, field: "cell-value" },
  };
  report.inSight = {};
  for (const [what, { type, change, typed, black, play, cell, field, also = [], piece }] of Object.entries(cells)) {
    if (type) await photograph(page, image, type, change);
    else await page.evaluate(({ typed, black }) => {
      const puzzle = cellModel.demo(typed);
      if (black) { puzzle.cells = puzzle.cells.map((value) => value === 9 ? null : value); puzzle.cells[1] = "#"; }
      cellApp.loadPuzzle(puzzle);
    }, { typed, black });
    await page.selectOption("#edit-tool", play ? "play" : "value");
    for (const [phone, { size: [width, height], keyboard }] of Object.entries(PHONES)) {
      const where = `${what}, ${phone}`;
      await page.setViewportSize({ width, height });
      await page.mouse.move(0, 0); // A button under the pointer has another colour.
      await tap(page, cell);
      const { window, scrolls, focus, parts } = await measure(page), main = piece ? "save-next" : "save-cell";
      // The keyboard comes up with the focus, so only where a value is typed.
      assert.equal(focus, field === "cell-value" ? "cell-value" : "close-cell", `${where}: focus`);
      const controls = Object.entries(parts);
      for (const [id, part] of controls) {
        assert.ok(part.left >= window.left && part.right <= window.right && !part.cut, `${where}: ${id} fits into the window`);
        for (const [other, { left, right, top, bottom }] of controls)
          assert.ok(other === id || part.right <= left || part.left >= right || part.bottom <= top || part.top >= bottom, `${where}: ${id} lies over ${other}`);
        if (/value$/.test(id)) assert.ok(part.font >= 16, `${where}: Safari zooms in on ${id}, ${part.font} px`);
      }
      assert.equal(scrolls, false, `${where}: all of the window is in sight without the keyboard`);
      assert.deepEqual(controls.filter(([, part]) => part.dark).map(([id]) => id), [main], `${where}: one dark button`);
      assert.equal("clue-crop" in parts, Boolean(piece), `${where}: the piece of the photograph`);
      if (piece) assert.ok(parts["clue-crop"].right < parts[main].left, `${where}: the piece stands left`);
      if (field && keyboard) for (let free = keyboard[0]; free <= keyboard[1]; free++) {
        const view = aboveKeyboard(window, parts[field], free), seen = (id) => inSight(parts[id], view);
        if (piece) assert.ok(seen("clue-crop") >= 0.75, `${where}: ${Math.round(100 * seen("clue-crop"))} % of the piece above a keyboard that leaves ${free} px`);
        for (const id of [field, ...also, main])
          assert.ok(seen(id) > 0.99, `${where}: ${Math.round(100 * seen(id))} % of ${id} above a keyboard that leaves ${free} px`);
        if (free === keyboard[0]) report.inSight[where] = Object.fromEntries(controls.map(([id]) => [id, Math.round(100 * seen(id))]));
      }
      await page.click("#close-cell");
    }
  }
  report.checks.push("piece, field and the dark button in sight on every phone, upright and on its side, with and without the keyboard");
}
// The round through the doubtful clues with real taps. A double tap is two
// taps in one go here, since a slow machine could spread two over more than
// the 350 ms for which the round's buttons wait after it has opened a cell.
async function round(page, report, image) {
  await page.setViewportSize({ width: 393, height: 659 });
  await photograph(page, image, "sudoku");
  await page.selectOption("#edit-tool", "value");
  const twice = async (id) => {
    const kept = await page.evaluate((id) => {
      const button = document.getElementById(id), press = new MouseEvent("mousedown", { bubbles: true, cancelable: true });
      button.click(); button.dispatchEvent(press); button.click();
      return press.defaultPrevented;
    }, id);
    assert.equal(kept, true, `the second tap on ${id} takes no focus from the field`);
  };
  const seen = () => page.evaluate(() => {
    const { cellUncertain, puzzle } = cellApp.getState();
    return { at: document.getElementById("cell-dialog").open ? document.getElementById("cell-title").textContent : null,
      focus: document.activeElement.id, left: cellUncertain.length, clues: puzzle.cells.filter(Number.isInteger).length };
  });
  await page.click("#review-clues");
  await sleep(400);
  await twice("save-next");
  assert.deepEqual(await seen(), { at: "Row 1 · Column 2", focus: "cell-value", left: 29, clues: 30 }, "a double tap on Save & next confirms one clue");
  await sleep(400);
  await twice("clear-cell");
  assert.deepEqual(await seen(), { at: "Row 1 · Column 5", focus: "cell-value", left: 28, clues: 29 }, "Clear goes on, and a double tap clears one clue");
  await page.click("#close-cell");
  await tap(page, 4);
  await page.click("#clear-cell");
  assert.deepEqual(await seen(), { at: null, focus: "", left: 27, clues: 28 }, "Clear on a cell opened from the board closes the window at once");
  report.checks.push("the round goes on after Save & next and Clear, one clue for a double tap");
}
// What is typed into the window. The browser's own check of the form would
// refuse what is left in a field that is not shown, and say nothing.
async function typing(page, report) {
  await page.evaluate(() => cellApp.loadPuzzle(cellModel.demo("kakuro")));
  const closed = () => page.waitForFunction(() => !document.getElementById("cell-dialog").open);
  await tap(page, 4);
  for (const id of ["cell-value", "across-value", "down-value"])
    assert.deepEqual(await page.evaluate((id) => { const { inputMode, pattern } = document.getElementById(id); return [inputMode, pattern]; }, id),
      ["numeric", "[0-9]*"], `${id} opens an iPhone's digit pad`);
  await page.check("#blocked-cell");
  await page.fill("#across-value", "1,");
  await page.uncheck("#blocked-cell");
  await page.fill("#cell-value", "16");
  await page.click("#save-cell");
  assert.equal(await page.textContent("#cell-error"), "Row 2, column 2: 16 is outside the allowed range, 1 to 9. For a sum tick Blocked and use Across or Down.");
  await page.check("#blocked-cell");
  assert.equal(await page.textContent("#cell-error"), "", "the refusal goes with the field it speaks of");
  await page.uncheck("#blocked-cell");
  await page.fill("#cell-value", "3");
  await page.click("#save-cell");
  await closed();
  await page.selectOption("#edit-tool", "play");
  await tap(page, 5);
  await page.fill("#cell-value", "2");
  await page.click("#save-cell");
  await closed();
  const { puzzle, play } = await page.evaluate(() => cellApp.getState());
  assert.deepEqual([puzzle.cells[4], play[5]], [3, 2], "what is left in a hidden field stops neither a clue nor an answer");
  await page.selectOption("#edit-tool", "value");
  report.checks.push("the app answers for what is typed, not the browser, also with something left in a hidden field");
}
// A clue that is saved as it is leaves the solution on the board.
async function unchanged(page, report) {
  await page.evaluate(() => cellApp.loadPuzzle(cellModel.demo("sudoku")));
  await page.click("#solve");
  await page.waitForFunction(() => cellApp.getState().result?.status === "unique", null, { timeout: 120000 });
  const seen = () => page.evaluate(() => [document.getElementById("status-text").textContent, document.getElementById("status-detail").textContent, document.querySelectorAll("#board .answer").length]);
  const solved = await seen();
  assert.equal(solved[2], 51);
  await tap(page, 0);
  await page.click("#save-cell");
  assert.deepEqual(await seen(), solved, "a clue saved as it is");
  await tap(page, 0);
  await page.fill("#cell-value", "9");
  await page.click("#save-cell");
  assert.deepEqual(await seen(), ["Clue saved.", "The previous solution has been cleared.", 0]);
  await page.click("#undo");
  assert.equal(await page.evaluate(() => cellApp.getState().puzzle.cells[0]), 5, "one step back is the change");
  report.checks.push("a clue saved as it is leaves the solution and Undo alone");
}
async function run() {
  const server = await serve();
  try {
    await engines("cell-editor.json", async (page, report) => {
      report.checks = [];
      const image = await setup(page, server.base);
      await layout(page, report, image);
      await round(page, report, image);
      await typing(page, report);
      await unchanged(page, report);
    });
  } finally {
    await server.close();
  }
}
module.exports = { run };
main(module, run);
