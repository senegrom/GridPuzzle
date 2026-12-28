// Execute the production action/worker handlers with controlled browser I/O.
// The real DOM, dialogs and solver are exercised by play_safety_regressions.cjs.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import * as missing from "../not-loaded.js";
import * as model from "../model.js";
import { captureEdit, restoreEdit, rememberEdit, prepareEdit, undoEdit } from "../edit-history.js";
import { createTabs, TAB_NEWS } from "../open-tabs.js";
import { saveSession, restoreSession } from "../session.js";

const source = fs.readFileSync(new URL("../app.js", import.meta.url), "utf8");
function section(first, last) {
  const start = source.indexOf(first), end = source.indexOf(last, start);
  assert.ok(start >= 0 && end > start, `Missing production section: ${first}`);
  return source.slice(start, end).replace(/export function /g, "function ");
}
const plain = (v) => JSON.parse(JSON.stringify(v));
const flush = () => new Promise((resolve) => setImmediate(resolve));
// `stores`: the browser's two stores, for a page that shares the first with another
// tab (two(), at the end). Without them the page is alone.
function harness(t, failure = "", stores = null) {
  const nodes = new Map(), workers = [], timers = new Map(), events = [];
  let timerId = 0;
  const seen = []; // how far the page was asked to move to its message
  const $ = (id) => {
    if (!nodes.has(id)) nodes.set(id, {
      value: id === "edit-tool" ? "play" : id === "time-limit" ? "30" : "",
      textContent: "", hidden: false, disabled: false, open: false, dataset: {},
      setAttribute() {}, removeAttribute() {}, focus() {}, select() {},
      showModal() { this.open = true; }, close() { this.open = false; },
      querySelector: (selector) => $(`${id}/${selector}`), contains: () => false,
      getBoundingClientRect: () => ({ top: 100, bottom: 500 }),
    });
    return nodes.get(id);
  };
  class Worker {
    constructor() {
      if (failure === "constructor") throw Error("Worker unavailable");
      this.messages = []; this.terminated = false; workers.push(this);
    }
    postMessage(message) {
      if (failure === "post") throw Error("Message failed");
      this.messages.push(message);
    }
    terminate() { this.terminated = true; }
    result(result) {
      const message = this.messages.findLast((m) => m.puzzle);
      this.onmessage({ data: { id: message.id, type: "result", result } });
    }
  }
  const context = vm.createContext({
    ...model, $, Worker, URL, console, performance,
    captureEdit, restoreEdit, prepareEdit, undoEdit, TAB_NEWS, catchUp: () => null, arrived() {}, scanner: { cancel() {} }, stopCamera() {}, taskStopped: () => false, boardLoaded() {}, intoView(node, block = "start") { seen.push(block); context.wentTo = node; },
    render() { events.push("render"); }, persist() { events.push("persist"); }, setLayout() {}, savePrefs() { events.push(`savePrefs ${$("puzzle-type").value}`); }, remember: () => rememberEdit(context.api.state),
    setInterval: () => 0, clearInterval() {},
    setTimeout: (fn) => { timers.set(++timerId, fn); return timerId; },
    clearTimeout: (id) => timers.delete(id),
    ...(stores && { createTabs, TAB_NEWS, rememberEdit, innerHeight: 343, storage: stores.shared, ownStorage: stores.own,
      document: { activeElement: null, querySelector: () => [$("confirm-dialog"), $("cell-dialog")].find((dialog) => dialog.open) ?? stores.camera ?? null } }),
  });
  Object.assign(context, missing);
  const code = [
    fs.readFileSync(new URL("../task-controller.js", import.meta.url), "utf8").replace(/^export /gm, ""),
    section("const state =", "const storage ="),
    stores ? section("function remember()", "const tasks =") : "",
    section("function typeControl()", '$("puzzle-type").addEventListener("change", typeControl);'),
    section("function status(", "function remember()"),
    section("const tasks =", "function svg("),
    section("function playMode()", "function cellAction("),
    section("function numberInput(", "function saveCell("),
    section('$("save-cage").onclick =', "function ensureWorker()"),
    section("function drawBoard()", "  focused = Math.min(focused,") + "return { bad, sol }; }",
    section('$("edit-tool").onchange =', '$("clear-selection").onclick ='),
    'const applyType = $("apply-type");',
    section("applyType.onclick =", "function openCell("),
    section("function ensureWorker()", '$("next-solution").onclick ='),
    section('$("apply-layout").onclick =', "function exportFile("),
    `function start(puzzle, told) { const tabs = { open() { if (puzzle) state.puzzle = puzzle; return told; } }, setupOffline = () => {}; ${section("setupOffline($);", '$("build-label").textContent')} }`,
    `globalThis.api = { start, state, tasks, requestSolve, solveNow, playSolution, hintPlay, checkPlayAnswers, reportPlayProgress, loadPuzzle, drawBoard, mutate, typeControl, openPlayCell, savePlayCell,
      persist, arrived${stores ? ", tabs" : ""} };`,
  ].join("\n").replaceAll("import.meta.url", '"http://localhost/app.js"');
  vm.runInContext(code, context);
  const { state, tasks } = context.api;
  state.puzzle = model.makePuzzle("latinsquare", 2);
  state.puzzle.cells[0] = 1;
  state.play = [null, 1, null, null];
  const unique = { status: "unique", complete: true, elapsed: 0.1, solutions: [{ cells: [1, 2, 2, 1], edges: [] }] };
  t.after(() => tasks.stop());
  return { ...context.api, $, workers, timers, unique, events, seen, ask: (confirm) => { context.confirm = confirm; }, on: (height) => { context.matchMedia = (query) => ({ matches: height <= Number(/^\(max-height: (\d+)px\)$/.exec(query)[1]) }); }, wentTo: () => context.wentTo,
    worker: () => workers.at(-1), text: () => $("status-text").textContent };
}

test("a hint leaves the page where its button is, and what it says in words is brought into view", async (t) => {
  for (const [button, status, moves] of [["hint-play", "unique", 0], ["hint-play", "no-solution", 1], ["hint-play", "multiple", 1], ["check-play", "unique", 1]]) {
    const h = harness(t); h.$(button).onclick(); await new Promise(setImmediate);
    h.worker().result(status === "unique" ? h.unique : { status, complete: true, solutions: [] }); await new Promise(setImmediate);
    assert.deepEqual(h.seen, Array(moves).fill("nearest"), `${button}, ${status}: ${h.text()}`);
  }
  const done = harness(t); done.state.play = [null, 2, 2, 1]; done.$("hint-play").onclick(); await new Promise(setImmediate);
  done.worker().result(done.unique); await new Promise(setImmediate);
  assert.match(done.text(), /already right/); assert.deepEqual(done.seen, ["nearest"]);
});
for (const next of [null, "Another line."])
  test(`a check ended by another editing tool ${next ? "leaves the line that came next" : "says that it stopped, not that it runs"}`, (t) => {
    const h = harness(t); h.$("check-play").onclick();
    assert.match(h.text(), /^Checking your answers/); assert.equal(h.$("stop").hidden, false);
    h.$("edit-tool").value = "value"; h.$("edit-tool").onchange();
    if (next) h.$("status-text").textContent = next;
    for (const run of [...h.timers.values()]) run();
    assert.equal(h.text(), next ?? "Stopped."); assert.equal(h.$("stop").hidden, true);
    if (!next) assert.equal(h.$("status-detail").textContent, "Your answers are unchanged.");
  });
test("a solve that is stopped, or that runs out of its time, says that the puzzle was not solved", (t) => {
  for (const [end, line] of [[(h) => h.$("stop").onclick(), "Stopped."], [(h) => [...h.timers.values()].at(-1)(), "Search limit reached. Increase the limit to continue from a fresh search."]]) {
    const h = harness(t); h.$("solve").onclick(); h.worker().onmessage({ data: { id: h.tasks.id, type: "status", message: "Solving the puzzle." } });
    end(h); assert.deepEqual([h.text(), h.$("status-detail").textContent], [line, "The puzzle was not solved."]);
  }
});
test("a line that says the same as the stopped task's, but came after it, stays", (t) => {
  const h = harness(t), text = h.$("status-text");
  // Each status is a text node of its own, as in a browser.
  let words = "Last edit undone.", node = {};
  Object.defineProperty(text, "textContent", { get: () => words, set(value) { words = value; node = {}; } });
  Object.defineProperty(text, "firstChild", { get: () => node });
  h.tasks.begin(); h.tasks.stop(); text.textContent = "Last edit undone.";
  for (const run of [...h.timers.values()]) run();
  assert.equal(h.text(), "Last edit undone.", "set by what stopped the task");
  h.tasks.begin(); h.tasks.stop();
  for (const run of [...h.timers.values()]) run();
  assert.equal(h.text(), "Stopped.", "left over from before the task");
});
test("the warning that the puzzle is not being saved outlasts a task that the same tap stops", (t) => {
  const h = harness(t), code = section("const storage = {", "let storageWarned =");
  const timers = [], shown = [];
  const storage = vm.runInNewContext(`let storageWarned = false; ${code}\nstorage`, {
    localStorage: { setItem() { throw Error("full"); } }, setTimeout: (run) => timers.push(run), queueMicrotask: (run) => run(),
    status: (text) => { shown.push(text); h.$("status-text").textContent = text; } });
  h.tasks.begin(); h.$("status-text").textContent = "Straightening the photograph…";
  // The change of editing tool: its preference is saved first, then it stops the task.
  storage.set("settings", 1); h.tasks.stop();
  for (const run of [...timers, ...h.timers.values()]) run();
  assert.equal(h.text(), "Your puzzle is not being saved in this browser.");
  storage.set("settings", 2); assert.equal(shown.length, 1, "said once");
});
test("Undo of an answer keeps the solution that Check and Hint compare with; Undo of a clue does not", (t) => {
  const h = harness(t), solution = h.unique.solutions[0].cells;
  rememberEdit(h.state); h.state.play[2] = 1; h.state.playSolution = solution;
  h.$("undo").onclick();
  assert.equal(h.state.play[2], null); assert.equal(h.state.playSolution, solution);
  rememberEdit(h.state); h.state.puzzle.cells[3] = 1; h.state.playSolution = solution;
  h.$("undo").onclick();
  assert.equal(h.state.puzzle.cells[3], null); assert.equal(h.state.playSolution, null);
});
test("Undo goes back thirty steps, and what it brings back is what the app finds when it is opened again", (t) => {
  const h = harness(t), stored = new Map(), storage = { get: (key) => stored.get(key), set: (key, value) => stored.set(key, plain(value)) };
  h.events.push = (event) => { if (event === "persist") saveSession(storage, h.state); };
  h.state.puzzle = model.makePuzzle("latinsquare", 6); h.state.play = Array(36).fill(null);
  for (let cell = 0; cell < 31; cell++) { rememberEdit(h.state); h.state.play[cell] = 1; }
  const answers = (play) => play.filter(Number.isInteger).length;
  for (let left = 30; left > 0; left--) {
    h.$("undo").onclick();
    assert.deepEqual([answers(h.state.play), answers(restoreSession(storage)?.play ?? [])], [left, left], `step ${31 - left}`);
  }
});

// The clues a reading left in doubt, and what the page says of them.
function doubtful(h) {
  h.state.uncertain.add(0); h.state.cageUncertain.add(3); h.state.needsReview = true;
  h.state.notes = ["Read from a photograph."]; h.state.blackReadings = [{ cell: 0, value: 2 }];
  return () => plain({ uncertain: [...h.state.uncertain], black: h.state.blackReadings, cages: [...h.state.cageUncertain], review: h.state.needsReview, notes: h.state.notes });
}
const DOUBTS = { uncertain: [0], black: [{ cell: 0, value: 2 }], cages: [3], review: true, notes: ["Read from a photograph."] },
  NONE = { uncertain: [], black: [], cages: [], review: false, notes: [] };
const answer = (status, count = 0) => ({ status, complete: true, elapsed: 0.1, solutions: Array.from({ length: count }, (_, i) => ({ cells: i ? [1, 2, 2, 1] : [1, 1, 2, 2], edges: [] })) });
for (const [name, press] of [["Solve", "solve"], ["Check", "check-play"], ["Hint", "hint-play"]])
  test(`${name} highlights the doubtful clues again where the board has no solution or several, and only there`, async (t) => {
    for (const [result, after, line] of [[answer("no-solution"), DOUBTS, /^The highlighted clues were read with doubt: check those first/],
      [answer("multiple", 2), DOUBTS, /A clue may be missing: check the highlighted cells first, then the puzzle type\.$/], [answer("unique", 1), NONE],
      [{ status: "error", message: "It stopped." }, NONE], [{ status: "invalid", message: "Bad data." }, NONE]]) {
      const h = harness(t), review = doubtful(h);
      h.$(press).onclick(); h.$("confirm-solve").onclick();
      assert.deepEqual(review(), NONE, "confirmed");
      h.events.length = 0; h.worker().result(result); await flush();
      assert.deepEqual(review(), after, result.status);
      if (after === NONE) continue;
      assert.deepEqual(h.events, ["persist", "render"], "kept over a reload, and shown");
      assert.match(h.$("status-detail").textContent, line);
      if (press === "solve" && result.status === "multiple") assert.deepEqual([...h.state.result.solutions[0].cells], [1, 1, 2, 2], "both solutions stay to be seen");
      // As after the reading: the next Solve asks about them again.
      h.$(press).onclick(); assert.equal(h.$("confirm-dialog").open, true);
      assert.match(h.$("confirm-text").textContent, /2 cells were highlighted/);
    }
  });
test("a board without a solution whose clues were not in doubt is told so in the words from before", (t) => {
  const h = harness(t); h.$("solve").onclick(); h.worker().result(answer("no-solution"));
  assert.match(h.$("status-detail").textContent, /^Check the transcription, puzzle type and structural clues\./);
  // A reading with a note alone, such as boxes suggested from the size: the note is back, and no cell is named.
  h.state.needsReview = true; h.state.notes = ["Boxes suggested."];
  h.$("solve").onclick(); h.$("confirm-solve").onclick(); h.worker().result(answer("no-solution"));
  assert.deepEqual(plain([h.state.needsReview, h.state.notes]), [true, ["Boxes suggested."]]);
  assert.match(h.$("status-detail").textContent, /^Check the transcription/);
});
test("a board with several solutions whose clues were not in doubt points to a missed clue and the type, and to no highlight", async (t) => {
  const h = harness(t); h.$("solve").onclick(); h.worker().result(answer("multiple", 2));
  assert.deepEqual([h.text(), h.$("status-detail").textContent], ["More than one solution", "Check for a missed clue or an incorrect puzzle type."]);
  h.$("edit-tool").value = "play"; h.$("check-play").onclick(); h.worker().result(answer("multiple", 2)); await flush();
  assert.match(h.$("status-detail").textContent, /^Your answers are unchanged\. Check for missing printed clues/);
});
// The question before solving counts the cells still marked, and says nothing
// of marks where there are none: after a review, or after a clean reading.
test("the question before solving names marked cells only where there are any", (t) => {
  const h = harness(t), asked = () => { h.$("solve").onclick(); assert.equal(h.$("confirm-dialog").open, true); h.$("confirm-back").onclick(); return h.$("confirm-text").textContent.trim(); };
  h.state.needsReview = true; assert.equal(asked(), "Latin square · 2 × 2.");
  h.state.uncertain.add(0); assert.equal(asked(), "Latin square · 2 × 2. 1 cell was highlighted for review: check it first.");
  h.state.cageUncertain.add(3); assert.equal(asked(), "Latin square · 2 × 2. 2 cells were highlighted for review: check them first.");
  // The dialog's own words, below, speak of the photograph and the rules alone.
  const dialog = fs.readFileSync(new URL("../index.html", import.meta.url), "utf8").match(/<dialog id="confirm-dialog"[\s\S]*?<\/dialog>/)[0];
  assert.doesNotMatch(dialog, /highlight/);
});
// The app cannot tell a digit written into the puzzle from print. It says so
// where that may be why nothing fits: a photograph was read, and it holds digits.
test("no solution to a photograph's digits ends with the word about digits filled in by hand", async (t) => {
  const last = / Digits written on the paper count as printed clues: clear them, or photograph an empty copy\.$/;
  for (const press of ["solve", "check-play"]) for (const review of [false, true]) {
    const h = harness(t), said = async (source) => {
      h.state.puzzleSource = source; h.$("edit-tool").value = "play"; if (review) doubtful(h);
      h.$(press).onclick(); if (review) h.$("confirm-solve").onclick(); h.worker().result(answer("no-solution")); await flush();
      return h.$("status-detail").textContent;
    };
    assert.match(await said(7), last, press); assert.match(await said(7), review ? /^The highlighted clues were read with doubt/ : /^Check the /);
    assert.doesNotMatch(await said(null), last, "a typed or imported puzzle");
    h.state.puzzle.cells[0] = null; assert.doesNotMatch(await said(7), last, "no digit was read");
  }
});
test("a board that lacks something says where to put it in, and nothing of an upload", (t) => {
  const cages = "Choose Cages under Editing to add what is missing.", said = (puzzle, press) => {
    const h = harness(t); h.state.puzzle = puzzle; h.state.play = [null, 1]; h.$(press).onclick(); assert.equal(h.workers.length, 0);
    return [h.text(), h.$("status-detail").textContent];
  };
  for (const press of ["solve", "check-play", "hint-play"]) {
    const kakuro = model.demo("kakuro"), black = model.demo("kakuro"), killer = model.demo("killersudoku"), kenken = model.demo("kenken"), hidato = model.makePuzzle("hidato", 2); kakuro.clues.pop(); black.cells[3] = null; black.clues.splice(2, 1); killer.cages.pop(); kenken.cages[1].target = null; hidato.cells = [1, 1, null, null];
    assert.deepEqual(said(kakuro, press), ["Row 3, column 1 has no across sum.", "A black cell shows “?” where a sum is missing."]);
    assert.deepEqual(said(black, press), ["Row 2, column 1 is in no across run. Check which cells are black.", ""], "no cell shows one");
    assert.deepEqual(said(killer, press), ["Cages must cover every cell before solving; 4 cells still need a cage.", cages]);
    assert.deepEqual(said(kenken, press), ["Row 2, column 1: this cage has no number.", cages]);
    assert.deepEqual(said(hidato, press), ["Hidato clues must not repeat a number before solving.", ""]);
  }
});
test("the doubts outlast a solve that was stopped, and belong to that board alone", (t) => {
  const h = harness(t), review = doubtful(h);
  h.$("solve").onclick(); h.$("confirm-solve").onclick(); h.tasks.stop();
  h.$("solve").onclick(); assert.equal(h.$("confirm-dialog").open, false, "already confirmed");
  h.worker().result(answer("no-solution")); assert.deepEqual(review(), DOUBTS);
  // Confirmed again and edited since: the doubts were about another board.
  h.$("solve").onclick(); h.$("confirm-solve").onclick(); h.tasks.stop();
  h.loadPuzzle({ ...plain(h.state.puzzle), cells: [2, null, null, null] });
  h.$("solve").onclick(); h.worker().result(answer("no-solution"));
  assert.deepEqual(review(), NONE);
});

// Undo of an answer puts back a copy of the same clues (captureEdit).
test("Undo of an answer given since the confirmation does not lose the doubts", (t) => {
  const h = harness(t), review = doubtful(h);
  h.$("solve").onclick(); h.$("confirm-solve").onclick(); h.tasks.stop();
  for (const cell of [2, 3]) { rememberEdit(h.state); h.state.play[cell] = 1; }
  for (const when of ["before the board had no solution", "after it"]) {
    h.$("undo").onclick(); h.$("solve").onclick(); h.worker().result(answer("no-solution"));
    assert.deepEqual(review(), DOUBTS, when);
  }
});
test("a doubtful clue that was checked and saved does not come back with the others", (t) => {
  const h = harness(t), review = doubtful(h); h.state.uncertain.add(2);
  h.$("solve").onclick(); h.$("confirm-solve").onclick(); h.worker().result(answer("no-solution"));
  // Save on a clue that is right: the same clues, one doubt less (app.js saveCell).
  h.mutate((draft) => { draft.uncertain.delete(0); draft.blackReadings = []; draft.cageUncertain.clear(); });
  const left = { uncertain: [2], black: [], cages: [], review: true, notes: ["Read from a photograph."] };
  h.$("solve").onclick(); h.$("confirm-solve").onclick(); h.worker().result(answer("no-solution"));
  assert.deepEqual(review(), left);
  // The last one saved too, and the reading confirmed as a whole: nothing is left to highlight.
  h.mutate((draft) => { draft.uncertain.clear(); draft.needsReview = false; draft.notes = []; });
  h.$("solve").onclick(); assert.equal(h.$("confirm-dialog").open, false); h.worker().result(answer("no-solution"));
  assert.deepEqual(review(), NONE);
});
test("Undo of an edit or of a loaded board brings the doubts back with the board", (t) => {
  for (const step of [(h) => h.mutate((draft) => { draft.puzzle.cells[1] = 2; }), (h) => h.loadPuzzle(model.makePuzzle("latinsquare", 3))]) {
    const h = harness(t), review = doubtful(h);
    h.$("solve").onclick(); h.$("confirm-solve").onclick(); h.tasks.stop();
    step(h); h.$("undo").onclick();
    h.$("solve").onclick(); h.worker().result(answer("no-solution")); assert.deepEqual(review(), DOUBTS);
  }
});
test("Undo says so when it stops what is running", (t) => {
  const h = harness(t); rememberEdit(h.state); rememberEdit(h.state);
  h.$("undo").onclick(); assert.deepEqual([h.text(), h.$("status-detail").textContent], ["Last edit undone.", ""]);
  h.$("solve").onclick(); assert.equal(h.tasks.busy, true);
  h.$("undo").onclick(); assert.equal(h.tasks.busy, false);
  assert.deepEqual([h.text(), h.$("status-detail").textContent], ["Last edit undone.", "The task that was running was stopped."]);
});
test("a doubtful clue without the review flag comes back too", (t) => {
  const h = harness(t); h.state.uncertain.add(0);
  h.$("solve").onclick(); h.$("confirm-solve").onclick(); h.worker().result(answer("no-solution"));
  assert.deepEqual([...h.state.uncertain], [0]);
});

test("clashing answers are counted in words that are true of every family", async (t) => {
  const h = harness(t); h.state.puzzle = model.makePuzzle("hidato", 2); h.state.puzzle.cells[0] = 1; h.state.play = [null, 1, null, null];
  const said = async () => { await h.reportPlayProgress(); return [h.text(), h.$("status-detail").textContent]; };
  assert.deepEqual(await said(), ["1 of 3 cells filled.", "1 answer clashes with another answer or a printed clue."]);
  h.state.play = [null, 1, 1, null];
  assert.deepEqual(await said(), ["2 of 3 cells filled.", "2 answers clash with another answer or a printed clue."]);
});
test("a board loaded in Play is answered in the words of Play", (t) => {
  const h = harness(t), said = (type) => { h.loadPuzzle(model.demo(type)); return [h.text(), h.$("status-detail").textContent]; };
  assert.deepEqual(said("sudoku"), ["Puzzle loaded.", "Sudoku · Tap a blank cell to enter your answer."]);
  h.$("edit-tool").value = "value";
  assert.deepEqual(said("sudoku"), ["Puzzle loaded.", "Sudoku · Tap a cell to edit its printed clue, or choose Play under Editing to solve it yourself."]);
  assert.deepEqual(said("slitherlink"), ["Puzzle loaded.", "Slitherlink · Tap any cell to edit its printed clue."]);
});
test("the line over a loaded board follows Editing as long as it stands there", (t) => {
  const h = harness(t), edit = (tool) => { h.$("edit-tool").value = tool; h.$("edit-tool").onchange(); return [h.text(), h.$("status-detail").textContent]; };
  const clues = "KenKen · Tap a cell to edit its printed clue, or choose Play under Editing to solve it yourself.";
  h.$("edit-tool").value = "value"; h.loadPuzzle(model.demo("kenken"));
  assert.equal(h.$("status-detail").textContent, clues);
  assert.deepEqual(edit("play"), ["Puzzle loaded.", "KenKen · Tap a blank cell to enter your answer."]);
  assert.deepEqual(edit("cage"), ["Puzzle loaded.", "KenKen · Tap cells to select them."]);
  assert.deepEqual(edit("value"), ["Puzzle loaded.", clues]);
  h.$("status-text").textContent = "Solved · unique solution"; h.$("status-detail").textContent = "Another line.";
  assert.deepEqual(edit("play"), ["Solved · unique solution", "Another line."]);
});
test("a new board brings its title into view, and on a low screen the message, which leaves room for the board", (t) => {
  for (const [height, place] of [[659, "board-title"], [547, "board-title"], [393, "status-place"], [331, "status-place"]]) {
    const h = harness(t); h.on(height); h.$("photo-panel").hidden = true;
    h.loadPuzzle(model.demo("sudoku")); assert.equal(h.wentTo(), h.$(place), `${height} px: a new board`);
    h.$("puzzle-type").value = "latinsquare"; h.$("apply-type").onclick(); assert.equal(h.state.puzzle.type, "latinsquare"); assert.equal(h.wentTo(), h.$(place), `${height} px: another type`);
    h.$("puzzle-type").value = "auto"; h.$("rows").value = h.$("cols").value = "9"; h.$("apply-layout").onclick(); assert.equal(h.wentTo(), h.$(place), `${height} px: another layout`);
  }
});
test("the puzzle of the last visit is named when the page opens again; a first visit and an empty board are not", (t) => {
  const came = (puzzle, editing = "value", news = null) => {
    const h = harness(t); h.state.puzzle = model.makePuzzle(); h.$("edit-tool").value = editing; h.$("status-text").textContent = "Ready when you are.";
    h.start(puzzle, news);
    return [h.text(), h.$("status-detail").textContent, h.state.puzzle.type];
  };
  assert.deepEqual(came(model.demo("futoshiki")), ["Your puzzle is still here.", "Futoshiki · Tap a cell to edit its printed clue, or choose Play under Editing to solve it yourself.", "futoshiki"]);
  assert.deepEqual(came(model.demo("sudoku"), "play"), ["Your puzzle is still here.", "Sudoku · Tap a blank cell to enter your answer.", "sudoku"]);
  assert.deepEqual(came(model.demo("sudoku"), "value", "kept"), [...TAB_NEWS.kept, "sudoku"], "another tab's news comes first");
  assert.deepEqual(came(null), ["Ready when you are.", "", "sudoku"]);
  assert.deepEqual(came(model.makePuzzle("kakuro")), ["Ready when you are.", "", "kakuro"]);
});

for (const action of ["check", "hint"]) {
  for (const flag of ["needsReview", "uncertain", "cageUncertain"]) {
    test(`${action} requires confirmation for ${flag}, even with a cached solution`, (t) => {
      const h = harness(t);
      if (flag === "needsReview") h.state.needsReview = true;
      else h.state[flag].add(1);
      h.state.playSolution = h.unique.solutions[0].cells;
      const before = [...h.state.play];
      h.$(`${action}-play`).onclick();
      assert.equal(h.$("confirm-dialog").open, true);
      assert.equal(h.workers.length, 0);
      assert.deepEqual(h.state.play, before);
      assert.match(h.$("confirm-solve").textContent, action === "check" ? /check answers/ : /one hint/);
      h.$("confirm-back").onclick();
      assert.equal(h.$("confirm-dialog").open, false);
      assert.ok(flag === "needsReview" ? h.state.needsReview : h.state[flag].has(1));
      assert.deepEqual(h.state.play, before);
    });
  }
  test(`confirming ${action} resumes only that private action`, async (t) => {
    const h = harness(t);
    h.state.needsReview = true; h.state.uncertain.add(1);
    h.requestSolve(action); h.$("confirm-solve").onclick();
    assert.equal(h.state.needsReview, false);
    assert.equal(h.state.uncertain.size, 0);
    h.worker().result(h.unique); await flush();
    assert.equal(h.state.result, null);
    assert.equal(h.$("edit-tool").value, "play");
    if (action === "check") {
      assert.match(h.text(), /0 right · 1 wrong · 2 to go/);
      assert.deepEqual([...h.state.playFeedback.wrong], [1]);
    } else {
      assert.match(h.text(), /^Hint:/);
      assert.equal(h.state.play[1], 2);
      assert.deepEqual([...h.state.hints], [1]);
    }
  });
  test(`Escape cancels ${action} confirmation without accepting any reading`, async (t) => {
    const h = harness(t); h.state.needsReview = true;
    h.requestSolve(action); h.$("confirm-dialog").oncancel();
    h.$("confirm-solve").onclick(); await flush();
    assert.equal(h.state.needsReview, true); assert.equal(h.workers.length, 0);
  });
  test(`replacing the board invalidates a pending ${action} confirmation`, async (t) => {
    const h = harness(t); h.state.needsReview = true;
    h.requestSolve(action);
    h.loadPuzzle(model.makePuzzle("latinsquare", 3));
    const before = plain(h.state.puzzle);
    h.$("confirm-solve").onclick(); await flush();
    assert.deepEqual(plain(h.state.puzzle), before);
    assert.ok(h.workers.every((w) => !w.messages.some((m) => m.puzzle)));
    assert.equal(h.state.result, null);
    assert.match(h.text(), /Puzzle changed/);
  });
}

test("automatic completion checking uses the same review gate", async (t) => {
  const h = harness(t); h.state.needsReview = true; h.state.play = [null, 2, 2, 1];
  await h.reportPlayProgress();
  assert.equal(h.$("confirm-dialog").open, true);
  assert.match(h.$("confirm-solve").textContent, /check answers/);
  assert.equal(h.workers.length, 0);
});
for (const cells of [[1, 2, 2, 1], [2, 1, 1, 2]]) {
  test(`a valid alternative ${cells.join("")} is never compared to the first completion`, async (t) => {
    const h = harness(t); h.state.puzzle = model.makePuzzle("latinsquare", 2); h.state.play = [...cells];
    const multiple = { status: "multiple", complete: true, solutions: [
      { cells: [1, 2, 2, 1] }, { cells: [2, 1, 1, 2] },
    ] };
    for (const action of ["check", "hint"]) {
      h.requestSolve(action); h.worker().result(multiple); await flush();
      assert.match(h.text(), /Multiple solutions/);
      assert.deepEqual(h.state.play, cells);
      assert.equal(h.state.playFeedback, null); assert.equal(h.state.playSolution, null);
      assert.equal(h.state.hints.size, 0); assert.equal(h.state.result, null);
    }
  });
}
for (const result of [
  { status: "unique", complete: false, solutions: [{ cells: [1, 2, 2, 1] }] },
  { status: "no-solution" }, { status: "invalid" }, { status: "error" },
]) {
  test(`a ${result.status}/${result.complete} result cannot produce a hint or verdict`, async (t) => {
    const h = harness(t), before = [...h.state.play];
    h.requestSolve("hint"); h.worker().result(result); await flush();
    assert.deepEqual(h.state.play, before); assert.equal(h.state.hints.size, 0);
    assert.equal(h.state.playSolution, null); assert.equal(h.state.playFeedback, null);
  });
}

test("Stop settles an in-flight private request and ignores its late worker result", async (t) => {
  const h = harness(t), pending = h.playSolution(), worker = h.worker();
  h.tasks.stop("Stopped.");
  assert.equal(await pending, null); assert.equal(worker.terminated, true);
  worker.result(h.unique); await flush();
  assert.equal(h.state.playSolution, null); assert.match(h.text(), /Stopped/);
});
// Until the search begins it is the solver that did not come, and memory has
// nothing to do with it.
const MISSING = "The solver could not be loaded. Check the connection and reload the app.";
for (const [what, lose, says] of [
  ["whose script does not come", (h) => h.worker().onerror({}), [MISSING, ""]],
  ["whose modules do not fit", (h) => h.worker().onerror({ message: "SyntaxError: no wrong" }), [MISSING, "(SyntaxError: no wrong)"]],
  ["whose solver does not come", (h) => h.worker().result({ status: "error", message: "Load failed" }), [MISSING, "(Load failed)"]],
  ["that ends while it searches", (h) => { h.status("Solving and checking uniqueness…"); h.worker().onerror({}); },
    ["The solver stopped unexpectedly.", "The phone may have run out of memory. Retry with other tabs closed."]],
])
  test(`a worker ${what} settles the private request, restores idle controls and says so`, async (t) => {
    const h = harness(t), pending = h.playSolution();
    h.status = (message) => h.worker().onmessage({ data: { id: h.tasks.id, type: "status", message } });
    lose(h);
    assert.equal(await pending, null); assert.equal(h.tasks.busy, false);
    assert.equal(h.$("solve").disabled, false);
    assert.deepEqual([h.text(), h.$("status-detail").textContent], says);
  });
test("a solver that has to load again after a fault, and does not come, is told as one that did not come", async (t) => {
  const h = harness(t), step = (data) => h.worker().onmessage({ data: { id: h.tasks.id, ...data } });
  h.solveNow(); step({ type: "status", message: "Solving and checking uniqueness…" }); step({ type: "result", result: { status: "error", message: "A fault." } });
  assert.deepEqual([h.text(), h.$("status-detail").textContent], ["The solver could not finish.", "A fault."]);
  h.solveNow(); step({ type: "status", message: "Loading the solver on this device…" }); step({ type: "result", result: { status: "error", message: "HTTP 502" } });
  assert.deepEqual([h.text(), h.$("status-detail").textContent], [MISSING, "(HTTP 502)"]);
});
test("where WebAssembly is switched off no solver is started, and the page says so at once", async (t) => {
  const own = Object.getOwnPropertyDescriptor(globalThis, "WebAssembly");
  delete globalThis.WebAssembly;
  t.after(() => Object.defineProperty(globalThis, "WebAssembly", own));
  const h = harness(t);
  assert.equal(await h.playSolution(), null);
  assert.equal(h.workers.length, 0); assert.equal(h.tasks.busy, false);
  assert.equal(h.text(), "This browser cannot read or solve puzzles.");
  assert.match(h.$("status-detail").textContent, /^It has WebAssembly switched off/);
});
for (const failure of ["constructor", "post"]) {
  test(`${failure} failure settles the private request rather than leaking a busy task`, async (t) => {
    const h = harness(t, failure);
    assert.equal(await h.playSolution(), null);
    assert.equal(h.tasks.busy, false); assert.equal(h.$("solve").disabled, false);
  });
}
test("deadline cancellation settles the private request without a correctness claim", async (t) => {
  const h = harness(t), pending = h.playSolution();
  [...h.timers.values()][0]();
  assert.equal(await pending, null); assert.equal(h.tasks.busy, false);
  assert.match(h.text(), /timed out/);
});
test("changing mode cancels a pending hint and ignores a delayed result", async (t) => {
  const h = harness(t), before = [...h.state.play];
  h.requestSolve("hint"); const w = h.worker();
  h.$("edit-tool").value = "value"; h.$("edit-tool").onchange();
  w.result(h.unique); await flush();
  assert.deepEqual(h.state.play, before); assert.equal(h.state.hints.size, 0);
  assert.equal(h.tasks.busy, false);
});
test("a cached hint cannot cross a task generation at its await", async (t) => {
  const h = harness(t), before = [...h.state.play]; h.state.playSolution = h.unique.solutions[0].cells;
  h.requestSolve("hint"); h.tasks.stop(); await flush();
  assert.deepEqual(h.state.play, before); assert.equal(h.state.hints.size, 0);
});
test("a superseded worker cannot complete the newer request", async (t) => {
  const h = harness(t);
  h.requestSolve("hint"); const first = h.worker();
  h.requestSolve("check"); const second = h.worker();
  first.result(h.unique); await flush();
  assert.equal(h.state.hints.size, 0); assert.equal(h.tasks.busy, true);
  second.result(h.unique); await flush();
  assert.equal(h.state.hints.size, 0); assert.match(h.text(), /1 wrong/);
});
test("the search limit starts with the words that the solver's worker sends, unless there is none", (t) => {
  const words = fs.readFileSync(new URL("../solver-worker.js", import.meta.url), "utf8").match(/await load\(status\);\s*status\("([^"]+)"\)/)[1];
  for (const [limit, left] of [["30", 1], ["0", 0]]) {
    const h = harness(t); h.$("time-limit").value = limit; h.$("solve").onclick();
    assert.equal(h.timers.size, 1, "the deadline of the load");
    const worker = h.worker(), { id } = worker.messages.findLast((m) => m.puzzle);
    worker.onmessage({ data: { id, type: "status", message: words } });
    assert.equal(h.timers.size, left, `limit ${limit}`);
    for (const run of [...h.timers.values()]) run();
    if (left) assert.match(h.text(), /^Search limit reached/);
  }
});
test("invalid cage structure is rejected before confirmation or clearing warnings", (t) => {
  const h = harness(t); h.state.puzzle = model.makePuzzle("kenken", 2); h.state.needsReview = true;
  h.requestSolve("hint");
  assert.equal(h.$("confirm-dialog").open, false); assert.equal(h.state.needsReview, true);
  assert.equal(h.workers.length, 0); assert.match(h.text(), /cover every cell/);
});
test("Reveal still confirms the transcription then leaves Play and displays the result", async (t) => {
  const h = harness(t); h.state.needsReview = true;
  h.$("solve").onclick(); h.$("confirm-solve").onclick(); h.worker().result(h.unique); await flush();
  assert.equal(h.$("edit-tool").value, "value"); assert.equal(h.state.result.status, "unique");
  assert.match(h.text(), /Solved · unique/);
});

test("Reveal does not paint conflicts from hidden Play answers onto a valid solution", (t) => {
  const h = harness(t); h.state.result = h.unique;
  assert.ok(h.drawBoard().bad.size > 0, "Play still marks the user's conflicting answer");
  h.$("edit-tool").value = "value";
  assert.equal(h.drawBoard().bad.size, 0, "Revealed valid solution must not inherit hidden answer conflicts");
});

function solvedCage(h) {
  h.state.puzzle = model.makePuzzle("kenken", 2);
  h.state.puzzle.cells[0] = 1;
  h.state.puzzle.cages = [
    { cells: [0, 1], target: 3, op: "+" },
    { cells: [2, 3], target: 3, op: "+" },
  ];
  h.state.layout = { rows: 2, cols: 2, boxRows: 1, boxCols: 2 };
  h.state.result = h.unique;
  h.state.playSolution = h.unique.solutions[0].cells;
  h.state.playFeedback = { wrong: new Set([1]) };
  h.state.solution = 1;
  h.state.view = "photo";
  h.state.puzzleSource = 7;
  h.state.uncertain = new Set([1]);
  h.state.cageUncertain = new Set([0, 3]);
  h.state.needsReview = true;
  h.state.notes = ["Retain review evidence"];
  h.state.hints = new Set([1]);
  h.state.selected = [0, 3];
  h.$("cage-target").value = "3";
  h.$("cage-op").value = "+";
}

test("rejected disconnected cage preserves the solved board, caches, metadata and task generation", (t) => {
  const h = harness(t); solvedCage(h);
  // At the undo limit a failed edit must not evict the oldest accepted edit.
  for (let i = 0; i < 30; i++) rememberEdit(h.state);
  const before = { ...h.state }, snapshot = plain(captureEdit(h.state)), id = h.tasks.id;
  const history = [...h.state.history];
  h.$("save-cage").onclick();
  assert.match(h.text(), /orthogonally connected/);
  for (const key of Object.keys(before))
    assert.equal(h.state[key], before[key], `${key} must retain its identity`);
  assert.deepEqual(plain(captureEdit(h.state)), snapshot);
  assert.deepEqual([...h.state.history], history);
  assert.equal(h.tasks.id, id);
  assert.deepEqual(h.events, [], "rejected edits must neither persist nor rerender an unchanged board");
});

test("a rejected cage does not cancel a compatible in-flight private solve", async (t) => {
  const h = harness(t); solvedCage(h);
  h.state.playSolution = null;
  const pending = h.playSolution(), worker = h.worker(), id = h.tasks.id;
  h.$("save-cage").onclick();
  assert.match(h.text(), /orthogonally connected/);
  assert.equal(h.tasks.id, id);
  assert.equal(h.tasks.busy, true);
  assert.equal(worker.terminated, false);
  worker.result(h.unique);
  assert.deepEqual(await pending, h.unique.solutions[0].cells);
});

test("accepted cage edits invalidate once, retain one undo snapshot and undo restores clues", (t) => {
  const h = harness(t); solvedCage(h);
  const before = plain(captureEdit(h.state)), id = h.tasks.id;
  h.state.selected = [0, 1]; h.$("cage-target").value = "4";
  h.$("save-cage").onclick();
  assert.match(h.text(), /Cage saved/);
  assert.equal(h.tasks.id, id + 1);
  assert.equal(h.state.result, null); assert.equal(h.state.playSolution, null);
  assert.equal(h.state.playFeedback, null); assert.equal(h.state.solution, 0);
  assert.equal(h.state.view, "board"); assert.deepEqual(plain(h.state.selected), []);
  assert.equal(h.state.puzzle.cages.find((q) => q.cells.includes(0)).target, 4);
  assert.equal(h.state.history.length, 1);
  assert.deepEqual(plain(h.state.history[0]), before);
  assert.deepEqual(h.events, ["persist", "render"]);
  h.$("undo").onclick();
  assert.deepEqual(plain(captureEdit(h.state)), before);
  assert.equal(h.state.result, null, "Undo must not revive the old result");
});

test("accepted cage edits cancel private requests and ignore stale worker completions", async (t) => {
  const h = harness(t); solvedCage(h); h.state.playSolution = null;
  const pending = h.playSolution(), worker = h.worker();
  h.state.selected = [0, 1]; h.$("cage-target").value = "4";
  h.$("save-cage").onclick();
  assert.equal(await pending, null); assert.equal(worker.terminated, true);
  worker.result(h.unique); await flush();
  assert.equal(h.state.playSolution, null); assert.equal(h.state.result, null);
  assert.match(h.text(), /Cage saved/);
});


test("saved signs leave sign review in place, so a chain's unread middle stays highlighted", (t) => {
  // A-B, B-C and C-D all unread along the top row of a 4 x 4 board.
  const h = harness(t);
  h.state.puzzle = model.makePuzzle("futoshiki", 4);
  h.state.cageUncertain = new Set([0, 1, 2, 3]); h.state.uncertain = new Set([1]);
  for (const pair of [[0, 1], [3, 2]]) { h.state.selected = pair; h.$("save-inequality").onclick(); }
  assert.deepEqual(plain(h.state.puzzle.inequalities), [{ less: 0, greater: 1 }, { less: 3, greater: 2 }]);
  assert.ok(h.state.cageUncertain.has(1) && h.state.cageUncertain.has(2), "B-C still has no sign and must stay visible");
  assert.deepEqual([...h.state.cageUncertain].sort(), [0, 1, 2, 3]);
  assert.deepEqual([...h.state.uncertain], [1], "a doubtful digit stays doubtful");
});

// Going through the signs one by one, a person enters a right one again, or taps
// its cells the other way round: both said only "Puzzle changed."
test("a sign entered again is said to be there already, and one entered the other way to be turned round", (t) => {
  const h = harness(t); h.state.puzzle = model.makePuzzle("futoshiki", 4); h.state.puzzle.inequalities = [{ less: 0, greater: 1 }];
  const enter = (...cells) => { h.state.selected = cells; h.$("save-inequality").onclick(); return [h.text(), h.$("status-detail").textContent]; };
  const before = h.state.puzzle;
  assert.deepEqual(enter(0, 1), ["That sign is there already.", "Nothing was changed."]);
  assert.equal(h.state.puzzle, before); assert.equal(h.state.history.length, 0, "no step for Undo");
  assert.deepEqual([...h.state.selected], [], "the next two taps select again, as after a sign that was added");
  assert.deepEqual(enter(1, 0), ["Sign turned round.", "The cell tapped first is now the smaller one. Undo turns the sign back."]);
  assert.deepEqual(plain(h.state.puzzle.inequalities), [{ less: 1, greater: 0 }]);
  h.$("undo").onclick(); assert.deepEqual(plain(h.state.puzzle.inequalities), [{ less: 0, greater: 1 }]);
  assert.equal(enter(4, 5)[0], "Puzzle changed."); assert.equal(h.state.puzzle.inequalities.length, 2);
});

test("re-applying Futoshiki keeps its sign review and notes; another family clears it", (t) => {
  const h = harness(t);
  h.state.puzzle = model.makePuzzle("futoshiki", 4);
  const note = "2 possible inequality signs could not be read. Their cells are highlighted: add each printed sign with Inequality under Editing.";
  h.state.cageUncertain = new Set([0, 1, 2]); h.state.notes = [note];
  h.$("puzzle-type").value = "futoshiki"; h.$("apply-type").onclick();
  assert.equal(h.state.puzzle.type, "futoshiki");
  assert.deepEqual([...h.state.cageUncertain].sort(), [0, 1, 2]);
  assert.ok(h.state.notes.includes(note), "the note explaining the kept highlights stays");
  h.$("puzzle-type").value = "latinsquare"; h.$("apply-type").onclick();
  assert.equal(h.state.puzzle.type, "latinsquare");
  assert.deepEqual([...h.state.cageUncertain], []);
  assert.ok(!h.state.notes.includes(note));
});

test("cage review survives a change between cage families and nothing else", (t) => {
  const h = harness(t);
  h.state.puzzle = model.makePuzzle("kenken", 4);
  h.state.cageUncertain = new Set([5, 6]);
  h.$("puzzle-type").value = "kenken"; h.$("apply-type").onclick();
  assert.deepEqual([...h.state.cageUncertain].sort(), [5, 6]);
  h.$("puzzle-type").value = "futoshiki"; h.$("apply-type").onclick();
  assert.deepEqual([...h.state.cageUncertain], [], "cage review means nothing on a Futoshiki board");
});

test("rule changes between cage families leave one rule-change note beside the scan's", (t) => {
  const h = harness(t), scan = "Cages detected. Check every boundary, target and operator.";
  h.state.puzzle = model.makePuzzle("kenken", 2);
  h.state.puzzle.cages = [{ cells: [0, 1], target: 3, op: "+" }, { cells: [2, 3], target: 3, op: "+" }];
  h.state.play = model.fitPlay(h.state.puzzle, []);
  h.state.cageUncertain = new Set([0, 1]); h.state.notes = [scan];
  // More changes than a saved session keeps notes for (session.js).
  for (let i = 0; i < 18; i++) {
    const type = i % 2 ? "kenken" : "killersudoku";
    h.$("puzzle-type").value = type; h.$("apply-type").onclick();
    assert.equal(h.state.puzzle.type, type);
    assert.deepEqual(plain(h.state.notes), [`Rules changed to ${model.TYPES[type]}. Printed clues have been kept.`, scan]);
  }
});

// The button under the type list. While the photograph that the board was read
// from is there, another type means another reading of it, since a reading holds
// only what its type looks for.
function photographed(t, type, asked = type, change = {}) {
  const h = harness(t), presses = [];
  h.state.puzzle = { ...model.makePuzzle(type, 6), ...change }; h.state.play = model.fitPlay(h.state.puzzle, []);
  h.state.photo = { width: 600 }; h.state.puzzleSource = 7; h.state.photoReads = new Map([[7, { asked, empty: false }]]);
  h.$("photo-panel").hidden = true; h.$("board-title").scrollIntoView = () => {}; h.$("read-photo").click = () => presses.push(`read as ${h.$("puzzle-type").value}`);
  const choose = (next) => { h.$("puzzle-type").value = next; h.typeControl(); return h.$("apply-type").hidden ? null : h.$("apply-type").textContent; };
  return { ...h, presses, choose };
}
test("with the photograph there, another type reads it again, and only a rename that loses nothing stays one", (t) => {
  const kin = [["sudoku", "latinsquare", "diagonallatinsquare", "pandiagonallatinsquare"], ["hidato", "numbrix"]];
  for (const from of Object.keys(model.TYPES)) {
    const h = photographed(t, from);
    for (const [type, name] of Object.entries(model.TYPES)) {
      const renames = kin.some((group) => group.includes(from) && group.includes(type));
      assert.equal(h.choose(type), type === from ? null : renames ? `Use ${name} for the current board` : `Read the photo again as ${name}`, `${from} to ${type}`);
    }
    assert.equal(h.choose("auto"), "Read the photo again with Automatic detection", from);
  }
  // Automatic detection would find the same again.
  assert.equal(photographed(t, "sudoku", "auto").choose("auto"), null);
});
test("the button reads the photograph with the type in the list, and leaves the board to that reading", (t) => {
  const h = photographed(t, "sudoku", "auto"), board = h.state.puzzle;
  h.choose("kenken"); h.$("apply-type").onclick();
  assert.deepEqual(h.presses, ["read as kenken"]);
  assert.equal(h.state.puzzle, board); assert.equal(h.state.history.length, 0);
  h.choose("latinsquare"); h.$("apply-type").onclick();
  assert.equal(h.presses.length, 1); assert.equal(h.state.puzzle.type, "latinsquare"); assert.equal(h.text(), "Using Latin square.");
});
test("Automatic's Hidato becomes a Str8ts with its black digits, unless a number is too large for one", (t) => {
  const cells = Array(36).fill(null); cells[0] = 5; cells[7] = "#";
  const kept = photographed(t, "hidato", "auto", { cells }); kept.state.blackReadings = [{ cell: 7, value: 3 }];
  assert.equal(kept.choose("str8ts"), "Use Str8ts for the current board"); kept.$("apply-type").onclick();
  assert.deepEqual([kept.state.puzzle.type, kept.state.puzzle.cells[7], kept.presses.length], ["str8ts", 3, 0]);
  // Read as a Hidato by the user's word, its black cells were not looked at; and a rename that would be refused is no way.
  assert.equal(photographed(t, "hidato", "hidato", { cells }).choose("str8ts"), "Read the photo again as Str8ts");
  assert.equal(photographed(t, "hidato", "auto", { cells: cells.with(0, 11) }).choose("str8ts"), "Read the photo again as Str8ts");
  assert.equal(photographed(t, "hidato", "auto", { cells }).choose("numbrix"), "Read the photo again as Numbrix", "a Numbrix has no black cells");
});
test("a board that was not read from the photograph in the crop editor is renamed", (t) => {
  // Undo has brought back the board of the photograph before.
  const h = photographed(t, "sudoku", "auto"); h.state.puzzleSource = 3;
  assert.equal(h.choose("kenken"), "Use KenKen for the current board"); assert.equal(h.choose("auto"), null);
  h.state.puzzleSource = null; assert.equal(h.choose("kenken"), "Use KenKen for the current board");
  h.state.photo = null; h.state.puzzleSource = 7; assert.equal(h.choose("kenken"), "Use KenKen for the current board");
  // While a photograph waits in the crop editor for its first Read, the list speaks of that one.
  const waiting = photographed(t, "sudoku"); waiting.state.puzzleSource = null; waiting.state.photoReads = new Map(); waiting.$("photo-panel").hidden = false;
  assert.equal(waiting.choose("kenken"), null); waiting.$("photo-panel").hidden = true; assert.equal(waiting.choose("kenken"), "Use KenKen for the current board");
});
test("clues typed after a reading that found none are renamed, and stay", (t) => {
  const h = photographed(t, "sudoku", "auto"); h.state.photoReads = new Map([[7, { asked: "auto", empty: true }]]);
  assert.equal(h.choose("futoshiki"), "Read the photo again as Futoshiki", "nothing to lose yet");
  h.mutate((draft) => { draft.puzzle.cells[0] = 3; });
  assert.equal(h.choose("futoshiki"), "Use Futoshiki for the current board"); h.$("apply-type").onclick();
  assert.deepEqual([h.state.puzzle.type, h.state.puzzle.cells[0], h.presses.length], ["futoshiki", 3, 0]);
});
test("the question before another layout names the button under the type list only where that keeps the clues", (t) => {
  for (const [asked, list, kept] of [["sudoku", "latinsquare", "“Use Latin square for the current board” keeps them."], ["sudoku", "auto", null], ["auto", "kenken", null]]) {
    const h = photographed(t, "sudoku", asked), questions = []; h.$("rows").value = h.$("cols").value = "4"; h.$("box-rows").value = h.$("box-cols").value = "2";
    h.choose(list); h.ask((text) => { questions.push(text); return false; }); h.$("apply-layout").onclick();
    assert.deepEqual(questions, [`Changing the board type or dimensions here clears existing clues.${kept ? ` ${kept}` : ""} Clear this board?`], `${asked}, ${list}`);
  }
});
test("Apply layout with a photograph open names the size it will be read at, and makes no new board", (t) => {
  const apply = (list, rows, cols) => {
    const h = photographed(t, "sudoku", "auto"), board = h.state.puzzle; h.choose(list); h.$("photo-panel").hidden = false; h.ask(() => assert.fail("asks nothing"));
    h.$("rows").value = String(rows); h.$("cols").value = String(cols); h.$("box-rows").value = "1"; h.$("box-cols").value = String(rows);
    h.$("apply-layout").onclick(); assert.equal(h.state.puzzle, board); assert.ok(h.state.photo); return h.text();
  };
  // Automatic detection reads a photograph of any size, whatever the board from before it is.
  for (const [list, rows, cols] of [["auto", 5, 5], ["auto", 10, 7], ["kakuro", 12, 10]]) assert.equal(apply(list, rows, cols), `The puzzle will be read as ${rows}\u00a0×\u00a0${cols}.`);
  assert.match(apply("sudoku", 10, 7), /^A Sudoku needs a square grid/); assert.match(apply("auto", 26, 5), /1 to 25/);
});
test("a solve goes to its answer again once the bar has the buttons it keeps", (t) => {
  const h = harness(t); h.$("solve").onclick(); const before = h.seen.length;
  h.worker().result(h.unique); assert.match(h.text(), /^Solved/); assert.deepEqual(h.seen.slice(before), ["nearest"]);
});
test("the question before solving names the boxes, but not the rows of a size that has none", (t) => {
  for (const [n, boxes] of [[6, "Boxes: 2 rows × 3 columns."], [7, undefined]]) {
    const h = harness(t); h.state.puzzle = model.makePuzzle("sudoku", n); h.state.needsReview = true;
    h.$("solve").onclick(); assert.equal(h.$("confirm-dialog").open, true); assert.equal(/Boxes:[^.]*\./.exec(h.$("confirm-text").textContent)?.[0], boxes);
  }
});
test("a type whose own clues the board lacks says how to give them", (t) => {
  for (const [type, line] of [["kenken", "Draw the cages with Cages under Editing"], ["killersudoku", "Draw the cages with Cages under Editing"],
    ["futoshiki", "Add the signs with Inequalities under Editing"], ["kakuro", "Tap a cell to block it and enter its sums"], ["str8ts", null]]) {
    const h = harness(t); h.state.puzzle = model.makePuzzle("sudoku", 4); h.$("puzzle-type").value = type; h.$("apply-type").onclick();
    assert.equal(h.text(), `Using ${model.TYPES[type]}.`);
    assert.equal(h.$("status-detail").textContent, line ? `${line}, or choose a photo of it to read it as ${model.TYPES[type]}.` : "Printed clues and retained black-cell readings are preserved. Check the rules before solving.");
  }
});
test("Read again with Automatic detection sets the list back and reads the photograph; the next line takes the offer away", (t) => {
  const h = photographed(t, "killersudoku");
  h.$("puzzle-type").value = "killersudoku"; h.$("read-automatic").onclick();
  assert.equal(h.$("puzzle-type").value, "auto"); assert.deepEqual(h.presses, ["read as auto"]); assert.ok(h.events.includes("savePrefs auto"), "kept for the next visit");
  h.mutate((draft) => { draft.puzzle.cells[0] = 1; }); h.$("edit-tool").value = "play";
  // Undo; going on with the reading: an answer in Play, a check of them, Solve; another board.
  for (const next of [() => h.$("undo").onclick(), () => h.reportPlayProgress(), () => h.$("check-play").onclick(), () => h.solveNow(), () => h.loadPuzzle(model.makePuzzle("sudoku", 4))]) {
    h.$("read-automatic").hidden = false; next(); assert.equal(h.$("read-automatic").hidden, true, h.text());
  }
});

test("inequality saves and removals write the draft, never the captured source puzzle", (t) => {
  const h = harness(t);
  h.state.puzzle = model.makePuzzle("futoshiki", 2);
  h.state.selected = [0, 1];
  const original = h.state.puzzle;
  h.$("save-inequality").onclick();
  assert.deepEqual(original.inequalities, []);
  assert.deepEqual(plain(h.state.puzzle.inequalities), [{ less: 0, greater: 1 }]);
  const saved = h.state.puzzle;
  h.state.selected = [0, 1];
  h.$("remove-inequality").onclick();
  assert.deepEqual(plain(saved.inequalities), [{ less: 0, greater: 1 }]);
  assert.deepEqual(plain(h.state.puzzle.inequalities), []);
  assert.equal(h.state.history.length, 2);
});

test("cage removal commits a detached editable board and invalidates the old solution", (t) => {
  const h = harness(t); solvedCage(h);
  const original = h.state.puzzle;
  h.state.selected = [0]; h.$("remove-cage").onclick();
  assert.equal(original.cages.length, 2);
  assert.equal(h.state.puzzle.cages.length, 1);
  assert.deepEqual(plain(h.state.puzzle.cages[0].cells), [2, 3]);
  assert.equal(h.state.result, null);
  assert.equal(h.state.history.length, 1);
});


test("the maximum legal KenKen target survives import, save unchanged and undo", t => {
  const h = harness(t), p = model.makePuzzle("kenken", 25), cells = [];
  p.cells = Array.from({ length: 625 }, (_, i) => (16 * (i % 25 - Math.floor(i / 25)) + 2509) % 25 + 1);
  for (let r = 0; r < 12; r++) { cells.push(r * 25 + r); if (r < 11) cells.push(r * 25 + r + 1); }
  assert.equal(cells.reduce((n, i) => n * BigInt(p.cells[i]), 1n), 1000000000000n);
  p.cages = [{ cells, target: 1e12, op: "*" }, ...p.cells.flatMap((v, i) => cells.includes(i) ? [] : [{ cells: [i], target: v, op: "=" }])];
  h.loadPuzzle(JSON.parse(JSON.stringify(p)));
  const before = plain(h.state.puzzle);
  h.state.selected = cells.slice(); h.$("cage-target").value = "1000000000000"; h.$("cage-op").value = "*";
  h.$("save-cage").onclick();
  assert.match(h.text(), /Cage saved/);
  assert.equal(h.state.puzzle.cages.find(c => c.cells.length > 1).target, 1e12);
  model.checkSolveReady(h.state.puzzle); assert.equal(model.conflicts(h.state.puzzle).size, 0);
  h.$("undo").onclick(); assert.deepEqual(plain(h.state.puzzle), before);
});
for (const text of ["1000000000001", "9007199254740992", "1.5", "1e12", "0", "-1"])
  test(`invalid cage target ${text} leaves the accepted board and history untouched`, t => {
    const h = harness(t); h.loadPuzzle(model.makePuzzle("kenken", 2));
    h.state.selected = [0]; h.$("cage-target").value = text; h.$("cage-op").value = "=";
    const before = plain(h.state.puzzle), history = h.state.history.length;
    h.$("save-cage").onclick();
    assert.deepEqual(plain(h.state.puzzle), before); assert.equal(h.state.history.length, history);
    assert.doesNotMatch(h.text(), /Cage saved/);
  });

/* Two tabs with the app's own handlers over one stored session (open-tabs.js). The
   store tells nobody of a change: a tab learns of it as it looks by itself
   (arrived), or as something is done in it. Tab `a` is the one used first. */
function two(t) {
  const store = () => { const map = new Map(); return { text: (key) => map.get(key) ?? null, get: (key) => JSON.parse(map.get(key) ?? null), set: (key, value) => Boolean(map.set(key, JSON.stringify(value))) }; };
  const shared = store(), stores = [{ shared, own: store() }, { shared, own: store() }], [a, b] = stores.map((own) => harness(t, "", own));
  a.persist(); b.tabs.open();
  const answer = (h, cell, value) => { h.openPlayCell(cell); h.$("cell-value").value = value === null ? "" : String(value); h.savePlayCell(); };
  const clue = (h, cell, value) => h.mutate((draft) => { draft.puzzle.cells[cell] = value; });
  return { a, b, stores, answer, clue, stored: () => shared.get("gridpuzzle-session-v1"), play: (h) => plain(h.state.play) };
}
const TAKEN = "Your changes from another tab are shown.";
test("an answer goes on top of the other tab's, also from a window that was open meanwhile, and one left as it is erases nothing", (t) => {
  const { a, b, answer, play, stored } = two(t);
  a.openPlayCell(2);
  answer(b, 2, 2); answer(b, 3, 1);
  a.arrived(); assert.deepEqual(play(a), [null, 1, null, null], "nothing changes behind an open window");
  a.$("cell-value").value = ""; a.savePlayCell();
  assert.deepEqual([play(a), stored().play], [[null, 1, null, null], [null, 1, 2, 1]], "the empty field was what the window showed");
  assert.deepEqual(a.seen, [], "an answer moves nothing");
  a.arrived(); assert.deepEqual([play(a), a.text(), a.seen], [[null, 1, 2, 1], TAKEN, ["nearest"]], "a board in view that changes brings its line into view");
  answer(b, 1, null); answer(a, 2, 1);
  assert.deepEqual([play(a), stored().play], [[null, null, 1, 1], [null, null, 1, 1]]);
});
test("another tab's change brings its line into view also where the solution is shown over the photograph", (t) => {
  const { a, b, answer } = two(t);
  a.state.view = "photo"; a.$("board").getBoundingClientRect = () => ({ top: 0, bottom: 0 }); // hidden there
  answer(b, 2, 2); a.arrived(); assert.deepEqual([a.text(), a.seen], [TAKEN, ["nearest"]]);
});
test("Undo first shows what the other tab has done, then takes back what this tab had, and comes back", (t) => {
  const { a, b, answer, play } = two(t);
  answer(a, 2, 1); answer(b, 3, 1);
  const undo = () => { a.$("undo").onclick(); return [play(a), a.text()]; };
  assert.deepEqual(undo(), [[null, 1, 1, 1], TAKEN], "the tap was meant for the board before it");
  assert.deepEqual(undo(), [[null, 1, 1, null], "This is what this tab had."]);
  assert.deepEqual(undo(), [[null, 1, 1, 1], "Last edit undone."]);
  assert.deepEqual(undo(), [[null, 1, null, null], "Last edit undone."], "and on through its own steps");
});
test("a tab changes nothing under a running task, a window or the camera, and looks when the task ends", (t) => {
  const { a, b, stores, answer, play } = two(t), before = [null, 1, null, null];
  a.state.needsReview = true; a.persist(); b.arrived();
  a.tasks.begin(); answer(b, 2, 2); a.arrived(); assert.deepEqual(play(a), before, "a task");
  a.tasks.finish(); stores[0].camera = {}; a.arrived(); assert.deepEqual(play(a), before, "the camera");
  stores[0].camera = null; a.requestSolve(); assert.equal(a.$("confirm-dialog").open, true);
  assert.deepEqual(play(a), [null, 1, 2, null], "what somebody does here looks in any case");
  answer(b, 3, 1); a.arrived(); assert.deepEqual(play(a), [null, 1, 2, null], "the question before solving");
  a.$("confirm-back").onclick(); a.arrived(); assert.deepEqual(play(a), [null, 1, 2, 1]);
});
for (const [how, elsewhere, line] of [["an answer given", ({ b, answer }) => answer(b, 2, 2), /^Solved/], ["a clue corrected", ({ b, clue }) => clue(b, 3, 1), /^Your changes from another tab are shown\.$/]])
  test(`a solver's answer ${/^Solved/.test("Solved") && line.test("Solved") ? "stands" : "is dropped"} after ${how} in another tab meanwhile`, (t) => {
    const w = two(t), { a } = w; a.solveNow(); elsewhere(w);
    const kept = line.test("Solved");
    a.worker().result(a.unique);
    assert.match(a.text(), line); assert.equal(a.state.result === null, !kept);
    assert.deepEqual([w.play(a)[2], a.state.puzzle.cells[3]], kept ? [2, null] : [null, 1], "and the other tab's change is there");
    assert.deepEqual([w.stored().play[2], w.stored().puzzle.cells[3]], kept ? [2, null] : [null, 1], "and stays saved");
  });
test("a solution on the board stays with another tab's answers and goes with its corrected clues", (t) => {
  const { a, b, answer, clue } = two(t); a.solveNow(); a.worker().result(a.unique); a.state.playSolution = [1, 2, 2, 1];
  answer(b, 2, 2); a.arrived(); assert.deepEqual([a.state.result, plain(a.state.playSolution), a.text()], [a.unique, [1, 2, 2, 1], TAKEN]);
  clue(b, 3, 1); a.arrived(); assert.deepEqual([a.state.result, a.state.playSolution, a.state.view], [null, null, "board"]);
});
test("Check and Hint do not hang when the clues were corrected in another tab meanwhile", async (t) => {
  const { a, b, clue } = two(t), asked = a.playSolution(); clue(b, 3, 1);
  a.worker().result(a.unique); assert.equal(await asked, null); assert.equal(a.state.playSolution, null);
});
test("a question before solving is void once another tab has changed the board", (t) => {
  const { a, b, clue } = two(t); a.state.needsReview = true; a.persist(); b.arrived(); a.requestSolve();
  assert.equal(a.$("confirm-dialog").open, true); clue(b, 3, 1);
  a.$("confirm-solve").onclick();
  assert.equal(a.text(), "Puzzle changed while confirmation was open."); assert.equal(a.workers.length, 0); assert.equal(a.state.puzzle.cells[3], 1);
  // Another board in the other tab does not touch this one's question.
  a.state.needsReview = true; a.requestSolve(); b.arrived(); b.loadPuzzle(model.demo("kakuro"));
  a.$("confirm-solve").onclick(); assert.equal(a.workers.length, 1);
});
test("a new board leaves the other tab's last answers to Undo, and that tab its board", (t) => {
  const { a, b, answer, play } = two(t); answer(b, 2, 2);
  a.loadPuzzle(model.demo("futoshiki")); b.arrived();
  assert.deepEqual([b.state.puzzle.type, play(b), b.text()], ["latinsquare", [null, 1, 2, null], "This tab shows its own board."]);
  a.$("undo").onclick(); assert.deepEqual(play(a), [null, 1, 2, null]);
  b.arrived(); answer(b, 3, 1); a.arrived(); assert.deepEqual(play(a), [null, 1, 2, 1], "the same board again");
});
