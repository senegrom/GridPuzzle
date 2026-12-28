/* Real Play dialogs and solver; delayed callbacks are controlled explicitly. */
const assert = require("node:assert/strict");
const { serve, engines, main } = require("./harness.cjs");
async function ready(page) {
  await page.waitForSelector('body[data-ready="true"]');
  await page.evaluate(async () => { window.playApp = await import("./app.js"); });
}
async function seed(page, { review = true, play = [null, 1, null, null], blank = false, misread = false } = {}) {
  await page.evaluate(async ({ review, play, blank, misread }) => {
    const { makePuzzle } = await import("./model.js"), puzzle = makePuzzle("latinsquare", 2);
    if (!blank) puzzle.cells[0] = 1;
    // A 1 read as a 2, in doubt: it clashes with no clue, and leaves no solution.
    if (misread) puzzle.cells[3] = 2;
    localStorage.setItem("gridpuzzle-session-v1", JSON.stringify({
      puzzle, play, needsReview: review, cellUncertain: review ? [misread ? 3 : 1] : [], cageUncertain: [], notes: misread || blank ? ["Read from a photograph."] : [],
    }));
    localStorage.setItem("gridpuzzle-settings-v2", JSON.stringify({ editing: "play", type: "auto", limit: "30" }));
    sessionStorage.clear(); // the board this tab had would stay its own (open-tabs.js)
  }, { review, play, blank, misread });
  await page.reload(); await ready(page);
}
const state = (page) => page.evaluate(() => playApp.getState());
const text = (page) => page.textContent("#status-text");
async function done(page, pattern) {
  await page.waitForFunction((pattern) => !playApp.getState().busy && new RegExp(pattern).test(document.getElementById("status-text").textContent), pattern, { timeout: 180000 });
}
async function enter(page, index, value) {
  await page.click(`[data-cell="${index}"]`);
  await page.fill("#cell-value", String(value)); await page.click("#save-cell");
  await page.waitForFunction(() => !document.getElementById("cell-dialog").open);
}
async function exercise(page, report, base) {
  await page.addInitScript(() => {
    window.playRequests = 0; window.heldPlay = [];
    const post = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function (message, ...rest) {
      if (message.puzzle) {
        window.playRequests++;
        if (window.holdPlay) {
          window.heldPlay.push({ message, handler: this.onmessage });
          return;
        }
      }
      return post.call(this, message, ...rest);
    };
  });
  report.checks = [];
  await page.goto(base); await ready(page); await seed(page);
  const before = await state(page);
  await page.click("#check-play");
  assert.equal(await page.locator("#confirm-dialog").isVisible(), true);
  assert.match(await page.textContent("#confirm-solve"), /check answers/);
  assert.equal(await page.evaluate(() => playRequests), 0);
  await page.click("#confirm-back");
  assert.deepEqual(await state(page), before);
  await page.click("#hint-play"); await page.keyboard.press("Escape");
  assert.deepEqual(await state(page), before);
  assert.equal(await page.evaluate(() => playRequests), 0);
  report.checks.push("Check and Hint require scan confirmation; Back and Escape preserve uncertainty and answers");

  await page.click("#hint-play");
  assert.match(await page.textContent("#confirm-solve"), /one hint/);
  await page.click("#confirm-solve"); await done(page, "^Hint:");
  let s = await state(page);
  assert.equal(s.play[1], 2); assert.deepEqual(s.hints, [1]);
  assert.equal(s.result, null); assert.equal(s.playing, true);
  assert.equal(s.needsReview, false); assert.deepEqual(s.cellUncertain, []);
  assert.deepEqual(s.puzzle, before.puzzle);
  await page.click("#check-play"); await done(page, "^1 right · 0 wrong · 2 to go$");
  report.checks.push("confirmed Hint uses the real unique solution privately and later Check stays private");

  await seed(page); await page.click("#check-play"); await page.click("#confirm-solve");
  await done(page, "^0 right · 1 wrong · 2 to go$");
  s = await state(page); assert.deepEqual(s.playWrong, [1]); assert.equal(s.result, null); assert.equal(s.playing, true);
  report.checks.push("confirmed Check resumes checking, not Reveal");

  await seed(page, { play: [null, 2, 2, null] }); await enter(page, 3, 1);
  assert.equal(await page.locator("#confirm-dialog").isVisible(), true);
  assert.equal(await page.evaluate(() => playRequests), 0);
  await page.click("#confirm-solve"); await done(page, "^Puzzle complete");
  assert.equal((await state(page)).result, null);
  report.checks.push("automatic final-cell checking cannot bypass scan confirmation");

  // A clue read wrong leaves no solution, one not read several.
  const wrong = /^The highlighted clues were read with doubt: check those first/, missed = /A clue may be missing: check the highlighted cells first, then the puzzle type\.$/;
  for (const [button, says, how, line] of [["check-play", "^These clues have no solution", { misread: true }, wrong], ["solve", "^No solution to these clues", { misread: true }, wrong],
    ["check-play", "^Multiple solutions:", { blank: true }, missed], ["solve", "^More than one solution", { blank: true }, missed]]) {
    await seed(page, { ...how, play: [null, 1, null, null] });
    // The note's first line names the way that works in the editing tool, which Solve changes; the reading's own notes follow it.
    const doubts = () => page.evaluate(() => ({ cells: playApp.getState().cellUncertain, review: playApp.getState().needsReview,
      drawn: [...document.querySelectorAll("#board g.board-cell.uncertain")].map((cell) => Number(cell.dataset.cell)),
      notes: document.getElementById("review-note").textContent.split("\n").slice(1), saved: JSON.parse(localStorage.getItem("gridpuzzle-session-v1")).cellUncertain }));
    const read = await doubts(), doubt = how.misread ? 3 : 1; assert.deepEqual([read.cells, read.drawn, read.notes], [[doubt], [doubt], ["Read from a photograph."]]);
    await page.click(`#${button}`); await page.click("#confirm-solve"); await done(page, says);
    assert.deepEqual(await doubts(), read, "the clue confirmed in doubt is highlighted again, with its note");
    assert.match(await page.textContent("#status-detail"), line);
    await page.reload(); await ready(page); assert.deepEqual(await doubts(), read, "also after a reload");
    await page.click(`#${button}`); assert.equal(await page.locator("#confirm-dialog").isVisible(), true, "and asked about again");
    await page.click("#confirm-back");
  }
  report.checks.push("a board without a solution, and one with several, highlights the clues confirmed in doubt again, after Check and after Solve, also over a reload");

  await seed(page); await page.click("#hint-play");
  await page.evaluate(async () => playApp.loadPuzzle((await import("./model.js")).makePuzzle("latinsquare", 3)));
  const replacement = await state(page);
  await page.click("#confirm-solve");
  assert.match(await text(page), /Puzzle changed/);
  assert.deepEqual((await state(page)).play, replacement.play);
  assert.equal(await page.evaluate(() => playRequests), 0);
  report.checks.push("a replacement board invalidates the pending Play action");

  for (const play of [[1, 2, 2, 1], [2, 1, 1, 2]]) {
    await seed(page, { review: false, blank: true, play });
    for (const action of ["check", "hint"]) {
      await page.click(`#${action}-play`); await done(page, "^Multiple solutions:");
      s = await state(page);
      assert.deepEqual(s.play, play); assert.deepEqual(s.hints, []); assert.deepEqual(s.playWrong, []);
      assert.equal(s.result, null); assert.equal(s.playing, true);
      assert.equal(await page.locator("#board .wrong").count(), 0);
    }
  }
  await page.click("#solve"); await done(page, "More than one solution");
  assert.equal((await state(page)).result.solutions.length, 2);
  report.checks.push("both valid 2x2 Latin solutions are preserved, never marked wrong or overwritten by arbitrary hints; Reveal still works");

  // Controlled result delivery supplements the real-runtime checks above.
  await seed(page, { review: false });
  await page.evaluate(() => { window.holdPlay = true; });
  await page.click("#hint-play");
  assert.equal((await state(page)).busy, true);
  await page.click("#stop");
  const stopped = await state(page);
  await page.evaluate(() => {
    const { handler, message } = heldPlay.shift();
    handler({ data: { type: "result", id: message.id, result: {
      status: "unique", complete: true, solutions: [{ cells: [1, 2, 2, 1] }],
    } } });
  });
  assert.deepEqual((await state(page)).play, stopped.play);
  assert.match(await text(page), /^Stopped/);
  await page.evaluate(() => { window.holdPlay = false; });
  await page.click("#check-play"); await done(page, "1 wrong");
  report.checks.push("Stop ignores a delayed Hint result and the next real Check works");

  await page.evaluate(() => { window.holdPlay = true; });
  // Invalidate the cached checking solution before testing mode cancellation.
  await page.evaluate(async () => playApp.loadPuzzle((await import("./model.js")).demo()));
  await page.selectOption("#edit-tool", "play"); await page.click("#hint-play");
  await page.selectOption("#edit-tool", "value");
  await page.evaluate(() => {
    const { handler, message } = heldPlay.shift();
    handler({ data: { type: "result", id: message.id, result: {
      status: "unique", complete: true, solutions: [{ cells: Array(81).fill(1) }],
    } } });
  });
  assert.equal((await state(page)).play.some(Number.isInteger), false);
  assert.equal((await state(page)).busy, false);
  report.checks.push("changing editing mode cancels a pending Hint");

  await seed(page, { review: false });
  assert.ok(await page.locator("#board .conflict").count() > 0);
  await page.click("#solve"); await done(page, "Solved · unique");
  assert.equal(await page.locator("#board .conflict").count(), 0);
  assert.equal((await state(page)).play[1], 1, "Reveal keeps, but does not display, the user's old answer");
  report.checks.push("Reveal does not inherit conflict marks from hidden Play answers");


  // Failed structural edits must preserve an already-computed solution.
  // Restore a fresh session so a rejected cage cannot hide an extra undo entry.
  await page.evaluate(async () => {
    const { makePuzzle } = await import("./model.js"), puzzle = makePuzzle("kenken", 2);
    puzzle.cells[0] = 1;
    puzzle.cages = [
      { cells: [0, 1], target: 3, op: "+" },
      { cells: [2, 3], target: 3, op: "+" },
    ];
    localStorage.setItem("gridpuzzle-session-v1", JSON.stringify({ puzzle }));
    localStorage.setItem("gridpuzzle-settings-v2", JSON.stringify({ editing: "value", type: "auto", limit: "30" }));
    sessionStorage.clear();
  });
  await page.reload(); await ready(page);
  await page.click("#solve"); await done(page, "Solved · unique");
  await page.selectOption("#edit-tool", "cage");
  await page.click('[data-cell="0"]'); await page.click('[data-cell="3"]');
  await page.fill("#cage-target", "3"); await page.selectOption("#cage-op", "+");
  const solved = await state(page), board = await page.locator("#board").innerHTML();
  const session = await page.evaluate(() => localStorage.getItem("gridpuzzle-session-v1"));
  assert.equal(solved.result.status, "unique");
  assert.equal(await page.locator("#undo").isDisabled(), true);
  await page.click("#save-cage");
  assert.match(await text(page), /orthogonally connected/);
  assert.deepEqual(await state(page), solved);
  assert.equal(await page.locator("#board").innerHTML(), board);
  assert.equal(await page.evaluate(() => localStorage.getItem("gridpuzzle-session-v1")), session);
  assert.equal(await page.locator("#undo").isDisabled(), true);
  report.checks.push("rejected disconnected cage preserves the real solved board, selection, session and undo history");

  // Correct the selection and save a structurally valid (not necessarily
  // satisfiable) target. Only the accepted edit may invalidate the result.
  await page.click('[data-cell="3"]'); await page.click('[data-cell="1"]');
  await page.fill("#cage-target", "4"); await page.click("#save-cage");
  assert.match(await text(page), /Cage saved/);
  s = await state(page);
  assert.equal(s.result, null);
  assert.equal(s.puzzle.cages.find((cage) => cage.cells.includes(0)).target, 4);
  assert.equal(await page.locator("#undo").isDisabled(), false);
  await page.click("#undo");
  assert.deepEqual((await state(page)).puzzle, solved.puzzle);
  assert.equal((await state(page)).result, null);
  assert.equal(await page.locator("#undo").isDisabled(), true);
  await page.click("#solve"); await done(page, "Solved · unique");
  report.checks.push("accepted correction invalidates once, Undo restores the original cages, and the real solver still succeeds");
}
async function run() {
  const server = await serve({ pages: true });
  try {
    await engines("play-safety.json", async (page, report, name) => {
      await exercise(page, report, server.base);
      console.log(`${name}: Play safety regressions passed`);
    }, { timeout: 30000 });
  } finally {
    server.close();
  }
}
module.exports = { run };
main(module, run);
