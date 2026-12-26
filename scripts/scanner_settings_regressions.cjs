/* Real UI/solver regressions with deterministic scanner results, not OCR tests. */
const assert = require("node:assert/strict");
const { serve, engines, main } = require("./harness.cjs");

async function setup(page, base) {
  await page.goto(base);
  await page.waitForSelector('body[data-ready="true"]');
  return page.evaluate(async () => {
    window.settingsApp = await import("./app.js");
    window.settingsModel = await import("./model.js");
    const { Scanner } = await import("./scanner.js");
    window.settingsMode = { rows: 6, cols: 6, boxes: [3, 2], type: "sudoku" };
    Scanner.prototype.detect = async () => ({
      rows: settingsMode.rows, cols: settingsMode.cols, confidence: 0.99,
      corners: [{ x: 0, y: 0 }, { x: 599, y: 0 }, { x: 599, y: 599 }, { x: 0, y: 599 }],
    });
    Scanner.prototype.read = async (_photo, _corners, _type, rows, cols) => {
      let puzzle, needsReview = false;
      if (settingsMode.type === "auto-black") {
        const { puzzleFromReadings } = await import("./scanner.js");
        puzzle = puzzleFromReadings({
          entries: [{ kind: "value", cell: 0, text: "1", confidence: 99 }],
          black: [false, false, false, false, true, false, false, false, false],
          meta: { boxes: false, rows: 3, cols: 3 },
          mask: new Uint8Array(900), width: 30, height: 30,
        }, "auto", 3, 3).puzzle;
        needsReview = true;
      } else {
        puzzle = settingsModel.makePuzzle("sudoku", rows, cols);
        const [br, bc] = settingsMode.boxes;
        puzzle.cells = Array.from({ length: 36 }, (_, i) =>
          (Math.floor(i / 6) % br * bc + Math.floor(Math.floor(i / 6) / br) + i % 6) % 6 + 1,
        );
      }
      const rectified = document.createElement("canvas");
      rectified.width = rectified.height = 600;
      return { puzzle, uncertain: [], cageUncertain: [], needsReview, notes: [], rectified };
    };
    settingsApp.loadPuzzle({ ...settingsModel.makePuzzle("sudoku", 6), boxRows: 3, boxCols: 2 });
    document.getElementById("auto-solve").checked = true;
    const photo = document.createElement("canvas");
    photo.width = photo.height = 600;
    const context = photo.getContext("2d");
    context.fillStyle = "white";
    context.fillRect(0, 0, 600, 600);
    return photo.toDataURL("image/png").split(",")[1];
  });
}
async function found(page) {
  await page.waitForFunction(() => document.getElementById("status-text").textContent === "Grid found.");
}
async function photograph(page, image, name) {
  await page.setInputFiles("#photo-file", {
    name: `${name}.png`, mimeType: "image/png", buffer: Buffer.from(image, "base64"),
  });
  await found(page);
}
async function solved(page) {
  await page.waitForFunction(() => settingsApp.getState().result !== null, null, { timeout: 120000 });
  const state = await page.evaluate(() => settingsApp.getState());
  assert.equal(state.result.status, "unique", JSON.stringify(state.result));
  return state;
}
async function exercise(page, base) {
  const image = await setup(page, base);
  await page.selectOption("#puzzle-type", "sudoku");
  await photograph(page, image, "chosen-boxes");
  assert.equal(await page.inputValue("#box-rows"), "3");
  assert.equal(await page.inputValue("#box-cols"), "2");
  await page.click("#detect-photo");
  await found(page);
  assert.equal(await page.inputValue("#box-rows"), "3");
  await page.click("#read-photo");
  const first = await solved(page);
  assert.deepEqual([first.puzzle.boxRows, first.puzzle.boxCols], [3, 2]);

  // While Editing is set to Play a clear reading is not solved for the user,
  // which would show the solution and end Play: the board waits, Play stays
  // on, in the saved preference too, and the status names Reveal solution.
  await page.selectOption("#edit-tool", "play");
  await photograph(page, image, "read-in-play");
  await page.click("#read-photo");
  await page.waitForFunction(() => !settingsApp.getState().busy &&
    /^(Puzzle read\.|Solved|More than one|No solution)/.test(document.getElementById("status-text").textContent));
  const played = await page.evaluate(() => ({ ...settingsApp.getState(),
    text: document.getElementById("status-text").textContent, detail: document.getElementById("status-detail").textContent,
    editing: document.getElementById("edit-tool").value, label: document.getElementById("solve-label").textContent,
    saved: JSON.parse(localStorage.getItem("gridpuzzle-settings-v2")).editing }));
  assert.equal(played.text, "Puzzle read.");
  assert.equal(played.detail, "Sudoku. Not solved automatically while Editing is set to Play: enter your answers, or tap Reveal solution.");
  assert.equal(played.result, null);
  assert.equal(played.needsReview, false);
  assert.deepEqual([played.editing, played.saved, played.label], ["play", "play", "Reveal solution"]);
  // Reveal solution is then the one tap that shows it: the solve runs as for
  // any other board, and ends Play.
  await page.click("#solve");
  await solved(page);
  assert.equal(await page.inputValue("#edit-tool"), "value");

  // Rotate turns the photograph, not the printed puzzle: the box controls keep
  // its 3 × 2 boxes, and the reading, upright, is solved with them again.
  await page.click("#show-crop");
  await page.click("#rotate-photo");
  await found(page);
  assert.equal(await page.inputValue("#box-rows"), "3");
  assert.equal(await page.inputValue("#box-cols"), "2");
  await page.click("#read-photo");
  const rotated = await solved(page);
  assert.deepEqual([rotated.puzzle.boxRows, rotated.puzzle.boxCols], [3, 2]);

  await page.evaluate(() => { settingsMode.boxes = [2, 3]; settingsApp.loadPuzzle(settingsModel.makePuzzle()); });
  await photograph(page, image, "proposed-boxes");
  await page.click("#read-photo");
  await page.waitForFunction(() => document.getElementById("status-text").textContent === "Puzzle read.");
  const proposal = await page.evaluate(() => settingsApp.getState());
  assert.equal(proposal.needsReview, true);
  assert.equal(proposal.result, null);
  assert.equal(proposal.busy, false);
  await page.click("#solve");
  assert.equal(await page.locator("#confirm-dialog").isVisible(), true);
  assert.match(await page.textContent("#confirm-text"), /Boxes: 2 rows × 3 columns/);
  await page.click("#confirm-solve");
  await solved(page);

  await page.evaluate(() => {
    settingsApp.loadPuzzle(settingsModel.makePuzzle("hidato", 3));
    settingsMode = { rows: 3, cols: 3, type: "auto-black" };
  });
  await page.selectOption("#puzzle-type", "auto");
  await photograph(page, image, "misclassified-str8ts");
  await page.click("#read-photo");
  await page.waitForFunction(() => document.getElementById("status-text").textContent === "Puzzle read.");
  const before = await page.evaluate(() => settingsApp.getState().puzzle);
  assert.equal(before.type, "hidato");
  assert.deepEqual(before.black, []);
  await page.selectOption("#puzzle-type", "str8ts");
  await page.click("#use-type");
  const corrected = await page.evaluate(() => settingsApp.getState().puzzle);
  assert.equal(corrected.type, "str8ts");
  assert.deepEqual(corrected.black, [4]);
  assert.deepEqual(corrected.cells, before.cells);
  assert.match(await page.locator('[data-cell="4"]').getAttribute("class"), /blocked/);
  await page.click("#undo");
  assert.deepEqual(await page.evaluate(() => settingsApp.getState().puzzle), before);

  await page.evaluate(() => settingsApp.loadPuzzle(settingsModel.demo("kenken")));
  const cageBoard = await page.evaluate(() => settingsApp.getState().puzzle);
  await page.selectOption("#puzzle-type", "sudoku");
  await page.click("#use-type");
  assert.deepEqual(await page.evaluate(() => settingsApp.getState().puzzle), cageBoard);
  assert.match(await page.textContent("#status-text"), /structural clues/);

  // Invalid Sudoku inputs become hidden when the family is changed. Read
  // must ignore them for non-boxed families, while still rejecting them for
  // Sudoku and Killer Sudoku. OCR completions remain controlled in this gate.
  await page.evaluate(async () => {
    settingsApp.loadPuzzle(settingsModel.makePuzzle("sudoku", 6));
    settingsMode = { rows: 6, cols: 6, type: "sudoku" };
    document.getElementById("auto-solve").checked = false;
    window.settingsReads = 0;
    const { Scanner } = await import("./scanner.js");
    Scanner.prototype.read = async (_photo, _corners, type, rows, cols) => {
      settingsReads++;
      const rectified = document.createElement("canvas"); rectified.width = rectified.height = 600;
      const puzzle = settingsModel.makePuzzle(type, rows, cols); puzzle.cells[0] = 1; // An empty board is not called read.
      return { puzzle, uncertain: [], cageUncertain: [], needsReview: true, notes: [], rectified };
    };
  });
  await page.locator("#layout-settings").evaluate(el => { el.open = true; });
  for (const type of ["latinsquare", "futoshiki", "numbrix", "hidato", "kenken", "kakuro", "slitherlink", "str8ts"]) {
    await page.selectOption("#puzzle-type", "sudoku");
    await photograph(page, image, `hidden-boxes-${type}`);
    await page.fill("#box-rows", ""); await page.fill("#box-cols", "");
    await page.selectOption("#puzzle-type", type);
    assert.equal(await page.locator("#box-fields").isHidden(), true);
    await page.click("#read-photo");
    await page.waitForFunction(() => document.getElementById("status-text").textContent === "Puzzle read.");
    assert.equal(await page.evaluate(() => settingsApp.getState().puzzle.type), type);
  }
  assert.equal(await page.evaluate(() => settingsReads), 8);
  for (const type of ["sudoku", "killersudoku"]) {
    await page.selectOption("#puzzle-type", type);
    await photograph(page, image, `invalid-boxes-${type}`);
    await page.fill("#box-rows", ""); await page.fill("#box-cols", "");
    await page.click("#read-photo");
    await page.waitForFunction(() => /Board dimensions/.test(document.getElementById("status-text").textContent));
  }
  assert.equal(await page.evaluate(() => settingsReads), 8, "boxed-family preflight must still reject invalid settings");
  await wrongType(page, image);
  return image;
}
// Yesterday's Killer Sudoku is still in the list, and a plain Sudoku is
// photographed. What the reading says of the type is the production code's.
async function wrongType(page, image) {
  await page.evaluate(async () => {
    settingsMode = { rows: 4, cols: 4 };
    document.getElementById("auto-solve").checked = true;
    window.settingsTypes = [];
    const { Scanner, puzzleFromReadings } = await import("./scanner.js");
    const clues = [1, null, 3, 4, 3, 4, null, 2, 2, 1, 4, null, null, 3, 2, 1];
    Scanner.prototype.read = async (_photo, _corners, type, rows, cols) => {
      settingsTypes.push(type);
      const rectified = document.createElement("canvas"); rectified.width = rectified.height = 600;
      return { ...puzzleFromReadings({
        entries: clues.flatMap((n, cell) => (n ? [{ kind: "value", cell, text: String(n), confidence: 99, x: 0, y: 0, w: 20, h: 40 }] : [])),
        black: Array(16).fill(false), meta: { rows: 4, cols: 4, boxes: true }, mask: new Uint8Array(1600), width: 40, height: 40,
      }, type, rows, cols), rectified };
    };
  });
  const line = () => page.textContent("#status-text"), list = () => page.inputValue("#puzzle-type"), button = page.locator("#use-type"), again = page.locator("#read-automatic"),
    board = () => page.evaluate(() => settingsApp.getState().puzzle), read = (n) => page.waitForFunction((n) => settingsTypes.length === n && !settingsApp.getState().busy, n);
  await page.selectOption("#puzzle-type", "killersudoku");
  await photograph(page, image, "wrong-type");
  assert.equal(await button.isVisible(), false, "the list speaks of the photograph that Read puzzle reads");
  await page.click("#read-photo"); await read(1);
  assert.equal(await line(), "This does not look like a Killer Sudoku, the puzzle type that is set.");
  assert.equal(await again.isVisible(), true);
  assert.equal(await page.evaluate(() => settingsApp.getState().result), null, "and nothing is solved");
  // One tap: the list goes back to Automatic detection, for the next visit too, and the photograph is read again.
  await again.click(); await read(2);
  assert.equal(await line(), "Puzzle read."); assert.equal(await again.isVisible(), false);
  assert.deepEqual([await list(), await page.evaluate(() => JSON.parse(localStorage.getItem("gridpuzzle-settings-v2")).type)], ["auto", "auto"]);
  assert.equal((await board()).type, "sudoku");
  // Another type means another reading of the photograph; a Latin square prints the same marks, so that one is a rename.
  await page.selectOption("#puzzle-type", "kenken");
  assert.equal(await button.textContent(), "Read the photo again as KenKen");
  await button.click(); await read(3);
  assert.equal((await board()).type, "kenken"); assert.equal(await again.isVisible(), true);
  await page.click("#undo");
  assert.equal((await board()).type, "sudoku"); assert.equal(await again.isVisible(), false);
  await page.selectOption("#puzzle-type", "latinsquare");
  assert.equal(await button.textContent(), "Use Latin square for the current board");
  await button.click();
  assert.deepEqual([(await board()).type, await line()], ["latinsquare", "Using Latin square."]);
  assert.deepEqual(await page.evaluate(() => settingsTypes), ["killersudoku", "auto", "kenken"]);
}
async function run() {
  const server = await serve({ pages: true });
  try {
    await engines("scanner-settings.json", async (page, report, name) => {
      const image = await exercise(page, server.base);
      report.detection = await require("./detect_benchmark_regressions.cjs")(name, image);
      report.hiddenBoxes = "passed";
      console.log(`${name}: scanner settings, correction, undo and solver regressions passed`);
    });
  } finally {
    server.close();
  }
}
module.exports = { run };
main(module, run);
