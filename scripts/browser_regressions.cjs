/* Additional real-browser scanner and input-boundary regressions. */
const assert = require("node:assert/strict");
const { SMALL_PHONE, serve, engines, main, sleep, stubCamera } = require("./harness.cjs");
const { READ_LIMIT, readWithin } = require("./watch.cjs");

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

// Draw known clues without reading any production OCR output. The perspective
// fixture is a projective transform of the entire image, not just a CSS tilt.
async function fixture(options) {
  const { demo } = await import("./model.js");
  const { homography, project } = await import("./geometry.js");
  const small = options.small || options.path,
    n = small ? 4 : 9,
    boxRows = small ? 2 : 3,
    boxCols = small ? 2 : 3;
  const cells = options.path
    ? [1, null, null, 4, 8, null, 6, null, null, 10, null, 12, 16, null, null, null]
    : small
    ? [1, null, 3, 4, 3, 4, null, 2, 2, 1, 4, null, null, 3, 2, 1]
    : demo().cells;
  const c = document.createElement("canvas");
  c.width = c.height = 660;
  const ctx = c.getContext("2d"),
    cw = 576 / n;
  ctx.fillStyle = "white";
  if (!options.transparent) ctx.fillRect(0, 0, 660, 660);
  ctx.strokeStyle = "black";
  for (let i = 0; i <= n; i++) {
    ctx.lineWidth = i % boxCols === 0 ? 5 : 2;
    ctx.beginPath();
    ctx.moveTo(42 + i * cw, 42);
    ctx.lineTo(42 + i * cw, 618);
    ctx.stroke();
    ctx.lineWidth = i % boxRows === 0 ? 5 : 2;
    ctx.beginPath();
    ctx.moveTo(42, 42 + i * cw);
    ctx.lineTo(618, 42 + i * cw);
    ctx.stroke();
  }
  ctx.font = `${small ? 70 : 38}px ${options.font || "Arial"}`;
  ctx.fillStyle = "black";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  cells.forEach((v, i) => {
    if (v !== null)
      ctx.fillText(
        String(v),
        42 + ((i % n) + 0.5) * cw + (options.shiftX || 0),
        42 + (Math.floor(i / n) + 0.5) * cw + 1 + (options.shiftY || 0),
      );
  });
  let output = c;
  if (options.perspective) {
    output = document.createElement("canvas");
    output.width = output.height = 760;
    const out = output.getContext("2d"),
      image = out.createImageData(760, 760),
      source = ctx.getImageData(0, 0, 660, 660);
    const m = homography([
      { x: 52, y: 95 },
      { x: 660, y: 30 },
      { x: 724, y: 659 },
      { x: 19, y: 712 },
    ]);
    const [a, b, k, d, e, f, g, h] = m,
      I = a * e - b * d;
    const inverse = [
      e - f * h,
      k * h - b,
      b * f - k * e,
      f * g - d,
      a - k * g,
      k * d - a * f,
      d * h - e * g,
      b * g - a * h,
    ].map((x) => x / I);
    for (let y = 0; y < 760; y++)
      for (let x = 0; x < 760; x++) {
        const p = project(inverse, x, y),
          at = (y * 760 + x) * 4;
        const value =
          p.x < 0 || p.y < 0 || p.x > 1 || p.y > 1
            ? 255
            : source.data[
                (Math.round(p.y * 659) * 660 + Math.round(p.x * 659)) * 4
              ];
        const shaded = value * (0.6 + (0.4 * x) / 759);
        image.data[at] = image.data[at + 1] = image.data[at + 2] = shaded;
        image.data[at + 3] = 255;
      }
    out.putImageData(image, 0, 0);
  }
  if (options.binary) {
    // Match the production rectification size exactly so interpolation cannot
    // hide a threshold-zero regression by introducing intermediate greys.
    output = document.createElement("canvas");
    output.width = output.height = n * 100;
    const out = output.getContext("2d");
    out.fillStyle = "white";
    out.fillRect(0, 0, output.width, output.height);
    out.fillStyle = "black";
    for (let i = 0; i <= n; i++) {
      const at = Math.min(output.width - 1, i * 100);
      out.fillRect(at, 0, 2, output.height);
      out.fillRect(0, at, output.width, 2);
    }
    out.font = "52px Arial";
    out.textAlign = "center";
    out.textBaseline = "middle";
    cells.forEach((v, i) => {
      if (v !== null) out.fillText(String(v), (i % n + 0.5) * 100, (Math.floor(i / n) + 0.5) * 100);
    });
    const pixels = out.getImageData(0, 0, output.width, output.height);
    for (let i = 0; i < pixels.data.length; i += 4)
      pixels.data[i] = pixels.data[i + 1] = pixels.data[i + 2] = pixels.data[i] < 128 ? 0 : 255;
    out.putImageData(pixels, 0, 0);
  }
  return { image: output.toDataURL("image/png").split(",")[1], cells, n, type: options.path ? "numbrix" : "sudoku" };
}
async function ready(page) {
  await page.waitForSelector('body[data-ready="true"]');
  await page.evaluate(async () => {
    window.testState = (await import("./app.js")).getState;
  });
}
async function scan(page, report, name, options) {
  const f = await page.evaluate(fixture, options);
  await page.evaluate(async () => {
    const app = await import("./app.js"),
      { makePuzzle } = await import("./model.js");
    app.loadPuzzle(makePuzzle());
  });
  await page.selectOption("#puzzle-type", f.type === "sudoku" ? "auto" : f.type);
  await page.locator("#auto-solve").evaluate((el) => {
    el.checked = false;
  });
  const start = Date.now();
  // The photo's load: a fallback scan has it without createImageBitmap, which
  // goes back after the load, whatever its outcome (stepThenPutBack()).
  const load = async () => {
    await page.setInputFiles("#photo-file", {
      name: `${name}.png`,
      mimeType: "image/png",
      buffer: Buffer.from(f.image, "base64"),
    });
    await page.waitForFunction(
      () =>
        /^(Grid found\.|This may be the grid\.|No grid found\. Set the four corners\.)$/.test(
          document.querySelector("#status-text").textContent,
        ),
      null,
      { timeout: 20000 },
    );
  };
  if (options.fallback) {
    await page.evaluate(() => {
      window.testImageBitmap = window.createImageBitmap;
      window.createImageBitmap = undefined;
    });
    await stepThenPutBack(report, `createImageBitmap after ${name}`, load, () => page.evaluate(() => {
      window.createImageBitmap = window.testImageBitmap;
      delete window.testImageBitmap;
    }));
  } else await load();
  assert.equal(
    Number(await page.inputValue("#rows")),
    f.n,
    `${name}: detected rows`,
  );
  assert.equal(
    Number(await page.inputValue("#cols")),
    f.n,
    `${name}: detected columns`,
  );
  if (options.layout) {
    await page.click("#clean-view");
    await page.selectOption("#edit-tool", "value");
    assert.equal(await page.inputValue("#rows"), "4", "Board preserves detected rows");
    assert.equal(await page.inputValue("#cols"), "4", "Board preserves detected columns");
    assert.equal(await page.inputValue("#box-rows"), "2", "Board preserves detected boxes");
    if (!await page.locator("#rows").isVisible())
      await page.getByText("Grid size & settings", { exact: true }).click();
    await page.fill("#rows", "");
    await page.fill("#box-rows", "1");
    await page.fill("#box-cols", "4");
    await page.click("#clean-view");
    assert.equal(await page.inputValue("#rows"), "", "incomplete layout input remains editable");
    assert.equal(await page.inputValue("#box-rows"), "1");
    assert.equal(await page.inputValue("#box-cols"), "4");
    await page.fill("#rows", "4");
  }
  await page.click("#read-photo");
  await page.waitForFunction(() => !window.testState().busy, null, {
    timeout: 120000,
  });
  const s = await page.evaluate(() => window.testState());
  assert.equal(s.puzzle.type, f.type, `${name}: unexpected puzzle type`);
  const wrong = f.cells.flatMap((v, i) => (v !== s.puzzle.cells[i] ? [i] : []));
  const unsafe = wrong.filter((i) => !s.uncertain.includes(i));
  const given = f.cells.filter(Number.isInteger).length,
    correct = f.cells.filter(
      (v, i) => v !== null && v === s.puzzle.cells[i],
    ).length;
  const result = {
    name,
    givens: given,
    correct,
    discrepancies: wrong,
    unsafe,
    flagged: s.uncertain.length,
    elapsedMs: Date.now() - start,
  };
  console.log(JSON.stringify(result));
  assert.deepEqual(unsafe, [], `${name}: wrong/missing clue not flagged`);
  assert.ok(
    correct >= given - 2,
    `${name}: ${correct}/${given} clues read correctly`,
  );
  if (["baseline", "binary", "multi-digit", "transparent", "transparent-fallback", "layout-draft"].includes(name))
    assert.deepEqual(
      wrong,
      [],
      `${name} must read every clue, not solve a weaker transcription`,
    );
  if (options.layout) {
    assert.equal(s.puzzle.rows, 4);
    assert.equal(s.puzzle.cols, 4);
    assert.equal(s.puzzle.boxRows, 1);
    assert.equal(s.puzzle.boxCols, 4);
    await page.click("#undo");
    assert.equal((await page.evaluate(() => window.testState())).puzzle.rows, 9);
    assert.equal(await page.inputValue("#rows"), "4", "Undo preserves the pending photo layout");
    assert.equal(await page.inputValue("#box-rows"), "1");
    assert.equal(await page.inputValue("#box-cols"), "4");
  }
  return result;
}
// The Sudoku just read, with Killer Sudoku in the list: the real reader sees
// that it is none, and one tap reads it with Automatic detection.
async function wrongTypeRegressions(page, report) {
  const clues = (await page.evaluate(() => window.testState())).puzzle.cells,
    read = () => page.waitForFunction(() => !window.testState().busy, null, { timeout: 120000 });
  await page.selectOption("#puzzle-type", "killersudoku");
  assert.equal(await page.textContent("#use-type"), "Read the photo again as Killer Sudoku");
  await page.click("#use-type"); await read();
  assert.equal(await page.textContent("#status-text"), "This does not look like a Killer Sudoku, the puzzle type that is set.");
  await page.click("#read-automatic"); await read();
  const s = await page.evaluate(() => window.testState());
  assert.deepEqual([s.puzzle.type, await page.inputValue("#puzzle-type")], ["sudoku", "auto"]);
  assert.deepEqual(s.puzzle.cells, clues);
  report.checks.push("a page that does not fit the type set by hand says so and is read again in one tap");
}
async function layoutAndKeyboardRegressions(page, report) {
  await page.selectOption("#puzzle-type", "futoshiki");
  await page.click("#example");
  if (!await page.locator("#rows").isVisible())
    await page.getByText("Grid size & settings", { exact: true }).click();
  const original = await page.evaluate(() => window.testState().puzzle);
  assert.equal(await page.locator("#box-fields").isVisible(), false);
  await page.selectOption("#puzzle-type", "sudoku");
  assert.equal(await page.locator("#box-fields").isVisible(), true);
  await page.fill("#rows", "9");
  await page.fill("#cols", "9");
  await page.fill("#box-rows", "3");
  await page.fill("#box-cols", "3");
  for (const [type, visible] of [["kenken", false], ["killersudoku", true], ["auto", true], ["sudoku", true]]) {
    await page.selectOption("#puzzle-type", type);
    await page.click("#clean-view");
    assert.equal(await page.locator("#box-fields").isVisible(), visible, `${type}: next-scan box controls`);
    assert.equal(await page.inputValue("#box-rows"), "3");
    assert.equal(await page.inputValue("#box-cols"), "3");
    assert.deepEqual(await page.evaluate(() => window.testState().puzzle), original,
      "selecting the next scan type leaves the current board intact");
  }
  page.once("dialog", (dialog) => dialog.accept());
  await page.click("#apply-layout");
  const applied = await page.evaluate(() => window.testState().puzzle);
  assert.deepEqual([applied.type, applied.rows, applied.cols, applied.boxRows, applied.boxCols],
    ["sudoku", 9, 9, 3, 3]);
  await page.click("#undo");
  assert.deepEqual(await page.evaluate(() => window.testState().puzzle), original);
  assert.equal(await page.locator("#box-fields").isVisible(), true,
    "Undo refreshes controls for the selected scan type, not the restored board type");
  report.checks.push("scan-type changes expose box settings and preserve layout drafts through apply and Undo");

  const focusedCell = () => page.evaluate(() => document.activeElement?.getAttribute("data-cell"));
  const selectedCells = () => page.locator(".board-cell.selected").evaluateAll(
    (cells) => cells.map((cell) => Number(cell.dataset.cell)));
  for (const [type, tool] of [["futoshiki", "inequality"], ["kenken", "cage"]]) {
    await page.selectOption("#puzzle-type", type);
    await page.click("#example");
    await page.selectOption("#edit-tool", tool);
    await page.locator('[data-cell="4"]').focus();
    await page.keyboard.press("Enter");
    assert.equal(await focusedCell(), "4", `${tool}: Enter keeps focus on the selected cell`);
    assert.equal(await page.locator('[data-cell="4"]').getAttribute("tabindex"), "0");
    await page.keyboard.press("ArrowRight");
    assert.equal(await focusedCell(), "5");
    await page.keyboard.press("Space");
    assert.deepEqual(await selectedCells(), [4, 5]);
    assert.equal(await focusedCell(), "5", `${tool}: Space keeps focus after extending selection`);
    await page.keyboard.press("Space");
    assert.deepEqual(await selectedCells(), [4]);
    assert.equal(await focusedCell(), "5", `${tool}: deselection also keeps focus`);
    await page.keyboard.press("Enter");
    if (tool === "inequality") {
      await page.click("#save-inequality");
      const puzzle = await page.evaluate(() => window.testState().puzzle);
      assert.ok(puzzle.inequalities.some((q) => q.less === 4 && q.greater === 5));
    } else {
      await page.fill("#cage-target", "7");
      await page.selectOption("#cage-op", "+");
      await page.click("#save-cage");
      const puzzle = await page.evaluate(() => window.testState().puzzle);
      assert.deepEqual(puzzle.cages.find((cage) => cage.cells.includes(4)),
        { cells: [4, 5], target: 7, op: "+" });
    }
    assert.deepEqual(await selectedCells(), []);
  }
  report.checks.push("keyboard Enter/Space selection, arrows, deselection and saving work for cages and inequalities");

  await page.selectOption("#puzzle-type", "sudoku");
  await page.click("#example");
  await page.selectOption("#edit-tool", "value");
  await page.locator('[data-cell="10"]').focus();
  await page.keyboard.press("Enter");
  await page.fill("#cell-value", "2");
  await page.keyboard.press("Enter");
  assert.equal(await page.locator("#cell-dialog").isVisible(), false);
  assert.equal((await page.evaluate(() => window.testState().puzzle)).cells[10], 2);
  assert.equal(await focusedCell(), "10", "saving a clue restores focus to its rendered cell");
  await page.keyboard.press("ArrowRight");
  assert.equal(await focusedCell(), "11", "arrows continue navigating after saving a clue");
  await page.keyboard.press("Enter");
  await page.click("#clear-cell");
  assert.equal(await page.locator("#cell-dialog").isVisible(), false);
  assert.equal(await focusedCell(), "11", "clearing a clue restores focus to its rendered cell");
  await page.keyboard.press("ArrowDown");
  assert.equal(await focusedCell(), "20", "arrows continue navigating after clearing a clue");
  report.checks.push("saving and clearing clues return keyboard focus to the board");
}
async function importedBoardTypeRegressions(page, report) {
  for (const [size, boxes, expected] of [
    [4, null, [2, 2]],
    [6, null, [2, 3]],
    [4, [3, 3], [2, 2]], // Old autosaves supplied these defaults to every family.
    [6, [3, 2], [3, 2]],
  ]) {
    const before = await page.evaluate(async ({ size, boxes }) => {
      const { loadPuzzle } = await import("./app.js");
      const { makePuzzle } = await import("./model.js");
      const puzzle = makePuzzle("latinsquare", size);
      puzzle.cells[0] = size;
      delete puzzle.boxRows;
      delete puzzle.boxCols;
      if (boxes) [puzzle.boxRows, puzzle.boxCols] = boxes;
      loadPuzzle(puzzle);
      return window.testState().puzzle;
    }, { size, boxes });
    await page.selectOption("#puzzle-type", "sudoku");
    await page.click("#use-type");
    const after = await page.evaluate(() => window.testState().puzzle);
    assert.equal(after.type, "sudoku", `${size}x${size}: imported board changes rules`);
    assert.deepEqual([after.boxRows, after.boxCols], expected);
    assert.deepEqual(after.cells, before.cells, "changing rules keeps every printed clue");
    assert.equal(await page.inputValue("#box-rows"), String(expected[0]));
    assert.equal(await page.inputValue("#box-cols"), String(expected[1]));
    await page.click("#undo");
    assert.deepEqual(await page.evaluate(() => window.testState().puzzle), before);
  }
  report.checks.push("imported and legacy non-9x9 boards change to Sudoku with compatible boxes and intact clues");
}
async function editorRegressions(page, report) {
  await page.evaluate(async () => {
    const { makePuzzle } = await import("./model.js");
    const puzzle = makePuzzle("killersudoku", 4);
    puzzle.cells[0] = 1;
    puzzle.cells[2] = 3;
    localStorage.setItem("gridpuzzle-session-v1", JSON.stringify({
      puzzle, uncertain: [0, 1, 2, 3], cellUncertain: [0, 2],
      cageUncertain: [0, 1, 2, 3], needsReview: true, notes: [],
    }));
    sessionStorage.clear(); // the board this tab had would stay its own (open-tabs.js)
  });
  await page.reload();
  await ready(page);
  await page.selectOption("#edit-tool", "cage");
  await page.click('[data-cell="0"]');
  await page.click('[data-cell="1"]');
  await page.fill("#cage-target", "3");
  await page.click("#save-cage");
  let review = await page.evaluate(() => window.testState());
  assert.deepEqual(review.cellUncertain, [0, 2], "saving a cage must not confirm its digits");
  assert.deepEqual(review.cageUncertain, [2, 3]);
  assert.match(await page.locator('[data-cell="0"]').getAttribute("aria-label"), /check reading/);
  await page.click("#undo");
  review = await page.evaluate(() => window.testState());
  assert.deepEqual(review.cageUncertain, [0, 1, 2, 3], "undo restores cage warnings");
  await page.selectOption("#edit-tool", "value");
  await page.click("#review-clues");
  await sleep(400); // The round's buttons wait 350 ms after it has opened a cell.
  await page.click("#save-next");
  assert.equal(await page.locator("#cell-title").innerText(), "Row 1 · Column 3");
  await page.click("#close-cell");
  review = await page.evaluate(() => window.testState());
  assert.deepEqual(review.cellUncertain, [2]);
  assert.deepEqual(review.cageUncertain, [0, 1, 2, 3], "saving a digit must not confirm its cage");
  await page.reload();
  await ready(page);
  review = await page.evaluate(() => window.testState());
  assert.deepEqual(review.cellUncertain, [2]);
  assert.deepEqual(review.cageUncertain, [0, 1, 2, 3]);
  report.checks.push("independent cell/cage review survives editing, undo and reload");

  await page.selectOption("#puzzle-type", "sudoku");
  await page.click("#example");
  await page.click("#data-editor > summary");
  const draft = JSON.parse(await page.inputValue("#json-data"));
  draft.cells[2] = 4;
  const text = JSON.stringify(draft);
  await page.fill("#json-data", text);
  await page.click("#clean-view");
  assert.equal(await page.inputValue("#json-data"), text, "a view change preserves the JSON draft");
  await page.click("#solve");
  await page.waitForFunction(() => window.testState().result?.status === "unique", null, { timeout: 180000 });
  assert.equal(await page.inputValue("#json-data"), text, "a solver result preserves the JSON draft");
  assert.equal(await page.locator('[data-cell="2"] text').textContent(), "4");
  assert.equal(await page.locator('[data-cell="2"]').getAttribute("aria-label"), "Row 1, column 3: solution 4");
  assert.equal(await page.locator('[data-cell="0"]').getAttribute("aria-label"), "Row 1, column 1: 5");
  await page.click("#apply-json");
  assert.equal((await page.evaluate(() => window.testState().puzzle)).cells[2], 4);
  assert.equal(await page.locator('[data-cell="2"]').getAttribute("aria-label"), "Row 1, column 3: 4");
  await page.fill("#json-data", "{unfinished");
  await page.click("#clean-view");
  await page.click("#apply-json");
  assert.equal(await page.inputValue("#json-data"), "{unfinished", "invalid drafts remain editable");
  await page.click("#example");
  assert.equal(JSON.parse(await page.inputValue("#json-data")).cells[2], null, "explicit loading starts a fresh draft");
  report.checks.push("JSON drafts survive view/solver refreshes and apply explicitly");
  report.checks.push("solved cells expose answers and distinguish printed clues");

  await page.selectOption("#puzzle-type", "kakuro");
  await page.click("#example");
  for (const clue of await page.evaluate(() => window.testState().puzzle.clues)) {
    const label = await page.locator(`[data-cell="${clue.cell}"]`).getAttribute("aria-label");
    for (const direction of ["across", "down"])
      if (clue[direction] != null) assert.ok(label.includes(`${direction} ${clue[direction]}`));
  }
  report.checks.push("Kakuro black-cell labels include their across/down targets");
  await page.selectOption("#puzzle-type", "sudoku");
  await page.click("#example");
  await supersededImport(page, report);
}
// A JSON import whose file is still being read when a later action loads
// another board: its late error must not replace that board's status. Then
// the page's file reading and the input's handler go back
// (stepThenPutBack()).
async function supersededImport(page, report) {
  // Delay the actual file-reading handler so a later UI action supersedes it.
  await page.evaluate(() => {
    const input = document.querySelector("#json-file");
    const pending = window.pendingImport = { text: File.prototype.text, handler: input.onchange };
    File.prototype.text = () => new Promise((resolve) => { pending.release = resolve; });
    input.onchange = (event) => { pending.completed = pending.handler(event); };
  });
  await stepThenPutBack(report, "file reading after a superseded import", async () => {
    await page.setInputFiles("#json-file", { name: "old.json", mimeType: "application/json", buffer: Buffer.from("{invalid") });
    await page.waitForFunction(() => Boolean(window.pendingImport.release));
    await page.click("#example");
    const status = await page.locator("#status").innerText();
    await page.evaluate(async () => {
      window.pendingImport.release("{invalid");
      await window.pendingImport.completed;
    });
    assert.equal(await page.locator("#status").innerText(), status, "a superseded import cannot replace the current status");
  }, () => page.evaluate(() => {
    File.prototype.text = window.pendingImport.text;
    document.querySelector("#json-file").onchange = window.pendingImport.handler;
    delete window.pendingImport;
  }));
  report.checks.push("superseded JSON import errors are ignored");
}
async function installControlledCamera(page) {
  // Controlled media and queued timers exercise the real application's task
  // wiring in both engines, without depending on CI camera hardware.
  await stubCamera(page, "tracks");
  await page.evaluate(() => {
    const video = document.querySelector("#video");
    const timeout = window.setTimeout;
    const camera = window.cameraTest = { queued: [] };
    // Stopped tracks are counted by the shared camera stub.
    Object.defineProperty(camera, "stopped", { get: () => window.__camera.stopped });
    Object.defineProperty(video, "srcObject", { configurable: true, writable: true, value: null });
    Object.defineProperty(video, "play", { configurable: true, value: async () => {} });
    window.setTimeout = (fn, ms, ...args) => {
      if (ms === 800 || ms === 900 || (ms === 100 && fn.name === "tick")) { camera.queued.push(fn); return -1; }
      return timeout(fn, ms, ...args);
    };
    // Count the solvers started from here on: the page already has
    // one, and the camera and the following Solve must reuse it.
    const NativeWorker = window.Worker;
    camera.solverWorkers = 0;
    window.Worker = function Worker(url, options) {
      if (String(url).includes("solver-worker")) camera.solverWorkers++;
      return new NativeWorker(url, options);
    };
    window.Worker.prototype = NativeWorker.prototype;
    camera.restore = () => {
      window.setTimeout = timeout;
      window.Worker = NativeWorker;
      delete video.srcObject;
      delete video.play;
      window.__camera.restore();
      delete window.cameraTest;
    };
  });
}
// The camera-ownership check's read of its page after its solve wait failed
// (shownAfterSolveWait()), by its name in the report's `readsCutShort`.
const SOLVE_WAIT_READ = "page after camera ownership's solve wait";

// What the page showed when the camera-ownership check's solve wait failed,
// for the failure's message after the wait's own: the status text and
// detail, the result's status and the controlled camera's count of new
// solver workers. The read goes through readWithin() with READ_LIMIT
// (watch.cjs), as stepThenPutBack()'s call does, since Playwright gives
// page.evaluate() no timeout: a page that will not answer, as in the WebKit
// hang or with its main thread kept busy (web/TESTING.md), cannot hold the
// step there, before its call that puts the camera back. A read still waiting
// at the limit is named in the engine's report's `readsCutShort`, as
// `page after camera ownership's solve wait: no answer within 19.9 s`, the
// list made when it first gets a name, and the message then says that the
// page did not answer within 19.9 s; a read that fails leaves the page unread,
// and the message says why.
async function shownAfterSolveWait(page, report) {
  const { values: { [SOLVE_WAIT_READ]: read }, cutShort } = await readWithin({
    [SOLVE_WAIT_READ]: [async () => {
      try {
        return { seen: await page.evaluate(() => ({
          status: document.querySelector("#status-text")?.textContent,
          detail: document.querySelector("#status-detail")?.textContent,
          result: window.testState().result?.status ?? null,
          solverWorkers: window.cameraTest?.solverWorkers,
        })) };
      } catch (error) { return { error }; }
    }, null],
  }, READ_LIMIT);
  if (cutShort.length) {
    report.readsCutShort = [...(report.readsCutShort ?? []), ...cutShort];
    return `the page did not answer within ${READ_LIMIT / 1000} s`;
  }
  if ("error" in read) return `the page could not be read: ${read.error?.message || String(read.error)}`;
  return `the page showed ${JSON.stringify(read.seen)}`;
}
async function cameraOwnershipRegressions(page, report) {
  await page.selectOption("#puzzle-type", "sudoku");
  await page.click("#example");
  const before = await page.evaluate(() => window.testState().puzzle);
  await installControlledCamera(page);
  // The controlled camera goes back after the step (stepThenPutBack()).
  await stepThenPutBack(report, "camera after camera ownership", async () => {
    for (const action of ["edit", "solve"]) {
      await page.click("#camera");
      await page.waitForFunction(() => document.querySelector("#status-text").textContent === "Camera ready.");
      // The live view is now full-screen. Invoke the actual editor handlers
      // without a pointer hit-test through that overlay; the streamed-camera
      // suite covers the user's visible Close/Review controls separately.
      if (action === "edit") await page.dispatchEvent('[data-cell="0"]', "click");
      else await page.dispatchEvent("#solve", "click");
      assert.equal(await page.locator("#camera-panel").isHidden(), true, `${action} closes the camera`);
      assert.equal(await page.evaluate(() => window.cameraTest.stopped), action === "edit" ? 1 : 2);
      await page.evaluate(async () => {
        const pending = window.cameraTest.queued.splice(0);
        for (const fn of pending) await fn();
      });
      assert.deepEqual(await page.evaluate(() => window.testState().puzzle), before);
      assert.equal(await page.evaluate(() => window.cameraTest.queued.length), 0, "cancelled capture never restarts");
      if (action === "edit") await page.click("#close-cell");
      else {
        await page.waitForFunction(() => window.testState().result?.status === "unique", null, { timeout: 180000 })
          .catch(async (error) => {
            // Say what the page showed, so a timeout explains itself, that it
            // did not answer within READ_LIMIT or why it could not be read
            // (shownAfterSolveWait()).
            throw new Error(`${error.message}; ${await shownAfterSolveWait(page, report)}`);
          });
        assert.equal(await page.evaluate(() => window.cameraTest.solverWorkers), 0,
          "the camera's previews and the Solve after them reuse the page's solver");
      }
    }
  }, () => page.evaluate(() => window.cameraTest.restore()));
  report.checks.push("editing and solving stop live capture, including already queued detection callbacks");
}
async function confirmationRegressions(page, report) {
  await page.evaluate(async () => {
    const { demo } = await import("./model.js");
    localStorage.setItem("gridpuzzle-session-v1", JSON.stringify({
      puzzle: demo(), cellUncertain: [0], needsReview: true, notes: [],
    }));
    sessionStorage.clear();
  });
  await page.reload();
  await ready(page);
  // Closing the camera leaves the page a solver, warm by now or not: no part of the board.
  const board = async () => ({ ...(await page.evaluate(() => window.testState())), solverWarm: null });
  const before = await board();
  await installControlledCamera(page);
  // The controlled camera goes back after the step (stepThenPutBack()).
  await stepThenPutBack(report, "camera after confirmation", async () => {
    let stopped = 0;
    for (const action of ["back", "escape", "confirm"]) {
      await page.click("#camera");
      await page.waitForFunction(() => document.querySelector("#status-text").textContent === "Camera ready.");
      await page.dispatchEvent("#solve", "click");
      assert.equal(await page.locator("#confirm-dialog").isVisible(), true);
      assert.equal(await page.locator("#camera-panel").isHidden(), true,
        "capture must stop before confirmation, not after accepting it");
      assert.equal(await page.evaluate(() => window.cameraTest.stopped), ++stopped);
      await page.evaluate(async () => {
        const pending = window.cameraTest.queued.splice(0);
        for (const fn of pending) await fn();
      });
      assert.equal(await page.evaluate(() => window.cameraTest.queued.length), 0);
      assert.deepEqual(await board(), before,
        "opening confirmation preserves the board and its review flags");
      if (action === "back") await page.click("#confirm-back");
      else if (action === "escape") await page.keyboard.press("Escape");
      else await page.click("#confirm-solve");
    }
    await page.waitForFunction(() => window.testState().result?.status === "unique", null, { timeout: 180000 });
    assert.deepEqual(await page.evaluate(() => window.testState().puzzle), before.puzzle);
  }, () => page.evaluate(() => window.cameraTest.restore()));
  // A replacement board invalidates the modal. An old confirmation must not
  // implicitly accept a transcription that was never shown in that dialog.
  await page.evaluate((puzzle) => {
    localStorage.setItem("gridpuzzle-session-v1", JSON.stringify({
      puzzle, cellUncertain: [0], needsReview: true, notes: [],
    }));
    sessionStorage.clear();
  }, before.puzzle);
  await page.reload();
  await ready(page);
  await page.click("#solve");
  const replacement = await page.evaluate(async () => {
    const { loadPuzzle } = await import("./app.js");
    const { demo } = await import("./model.js");
    loadPuzzle(demo("str8ts"));
    return window.testState().puzzle;
  });
  await page.click("#confirm-solve");
  const stale = await page.evaluate(() => window.testState());
  assert.equal(stale.busy, false);
  assert.equal(stale.result, null);
  assert.deepEqual(stale.puzzle, replacement);
  assert.match(await page.locator("#status-text").innerText(), /Puzzle changed/);
  await page.click("#solve");
  await page.waitForFunction(() => window.testState().result?.status === "unique", null, { timeout: 180000 });
  report.checks.push("confirmation stops capture, preserves unchecked clues on dismissal, and rejects a replaced puzzle");
}
async function run() {
  const server = await serve({ pages: true });
  try {
    await engines("recognition-regressions.json", async (page, report, name) => {
      Object.assign(report, { scans: [], checks: [] });
      await page.goto(server.base);
      await ready(page);
      // Exercise the real import handler, not just the pure validator. A tiny
      // positive box increment used to hang render/conflict loops.
      await page.click("#example");
      const before = await page.evaluate(() => window.testState().puzzle);
      const invalid = { ...before, boxRows: 1e-12 };
      await page.setInputFiles("#json-file", {
        name: "bad.json",
        mimeType: "application/json",
        buffer: Buffer.from(JSON.stringify(invalid)),
      });
      await page.waitForFunction(() =>
        document.querySelector("#status").classList.contains("error"),
      );
      assert.deepEqual(
        await page.evaluate(() => window.testState().puzzle),
        before,
      );
      report.checks.push(
        "malformed imports rejected without modifying the board",
      );
      // Seed saved review metadata through the documented data-only local store.
      await page.evaluate(
        (p) => {
          localStorage.setItem(
            "gridpuzzle-session-v1",
            JSON.stringify({
              puzzle: p,
              uncertain: [0, 1],
              needsReview: true,
              notes: [],
            }),
          );
          sessionStorage.clear();
        },
        before,
      );
      await page.reload();
      await ready(page);
      await page.click("#review-clues");
      assert.equal(
        await page.locator("#cell-title").innerText(),
        "Row 1 · Column 1",
      );
      await sleep(400); // The round's buttons wait 350 ms after it has opened a cell.
      await page.click("#save-next");
      assert.equal(
        await page.locator("#cell-title").innerText(),
        "Row 1 · Column 2",
      );
      assert.equal(
        await page.evaluate(() => document.activeElement?.id),
        "cell-value",
        "Save & next keeps focus in the next clue editor",
      );
      assert.deepEqual(
        (await page.evaluate(() => window.testState())).uncertain,
        [1],
      );
      await sleep(400);
      await page.click("#save-next");
      assert.deepEqual(
        (await page.evaluate(() => window.testState())).uncertain,
        [],
      );
      assert.equal(
        (await page.evaluate(() => window.testState())).needsReview,
        true,
      );
      assert.equal(await page.locator("#cell-dialog").isVisible(), false);
      assert.equal(
        await page.evaluate(() => document.activeElement?.getAttribute("data-cell")),
        "1",
        "finishing guided review restores focus to the last edited cell",
      );
      await page.keyboard.press("ArrowRight");
      assert.equal(
        await page.evaluate(() => document.activeElement?.getAttribute("data-cell")),
        "2",
        "arrows continue navigating after guided review",
      );
      report.checks.push("save-and-next confirms only the edited cell");
      await layoutAndKeyboardRegressions(page, report);
      await importedBoardTypeRegressions(page, report);
      await editorRegressions(page, report);
      await cameraOwnershipRegressions(page, report);
      await confirmationRegressions(page, report);
      // No OCR call should be needed to reject a blank photograph.
      const blank = await page.evaluate(() => {
        const c = document.createElement("canvas");
        c.width = c.height = 400;
        const x = c.getContext("2d");
        x.fillStyle = "white";
        x.fillRect(0, 0, 400, 400);
        return c.toDataURL().split(",")[1];
      });
      await page.setInputFiles("#photo-file", {
        name: "blank.png",
        mimeType: "image/png",
        buffer: Buffer.from(blank, "base64"),
      });
      await page.waitForFunction(
        () =>
          document.querySelector("#status-text").textContent ===
          "No grid found. Set the four corners.",
      );
      await page.click("#read-photo");
      await page.waitForFunction(() => !window.testState().busy);
      assert.match(
        await page.locator("#status-text").innerText(),
        /No printed clues/,
      );
      report.checks.push("blank photo rejected without inventing clues");
      for (const [label, options] of [
        ["baseline", {}],
        ["serif", { font: "Georgia" }],
        ["shifted", { shiftX: 4, shiftY: -4 }],
        ["perspective-shadow", { perspective: true }],
        ["four-by-four", { small: true }],
        ["layout-draft", { small: true, layout: true }],
        ["transparent", { small: true, transparent: true }],
        ["transparent-fallback", { small: true, transparent: true, fallback: true }],
        ["binary", { small: true, binary: true }],
        ["multi-digit", { path: true }],
      ]) {
        report.scans.push(await scan(page, report, label, options));
        if (label === "four-by-four") await wrongTypeRegressions(page, report);
      }
      await page.screenshot({
        path: `browser-artifacts/${name}-scanner-improved.png`,
        fullPage: true,
      });
    }, { context: SMALL_PHONE });
  } finally {
    server.close();
  }
}
module.exports = { run, stepThenPutBack, scan, supersededImport, cameraOwnershipRegressions, confirmationRegressions };
main(module, run);
