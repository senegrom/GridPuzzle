// The window for one cell: what its number fields refuse and in which words,
// the round through the doubtful clues, and what a save changes. Runs the
// production openCell/openPlayCell dialogs, the Blocked checkbox and the
// window's and Save cage's handlers with controlled browser I/O, as
// play-actions.test.js does.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import * as model from "../model.js";
import { captureEdit, restoreEdit, rememberEdit, prepareEdit, undoEdit } from "../edit-history.js";

const source = fs.readFileSync(new URL("../app.js", import.meta.url), "utf8");
function section(first, last) {
  const start = source.indexOf(first), end = source.indexOf(last, start);
  assert.ok(start >= 0 && end > start, `Missing production section: ${first}`);
  return source.slice(start, end).replace(/export function /g, "function ");
}
function harness(t) {
  const nodes = new Map();
  const $ = (id) => {
    let value = id === "edit-tool" ? "clues" : id === "time-limit" ? "30" : "";
    if (!nodes.has(id)) nodes.set(id, {
      get value() { return value; }, set value(to) { value = String(to); }, // text, as in a browser
      textContent: "", hidden: false, disabled: false, open: false, checked: false, dataset: {},
      setAttribute() {}, removeAttribute() {}, focus() {}, select() {},
      showModal() { this.open = true; }, close() { this.open = false; },
      querySelector: (selector) => $(`${id}/${selector}`),
    });
    return nodes.get(id);
  };
  class Worker { postMessage() {} terminate() {} }
  const clock = { ms: 1000 };
  // What another tab did with the board, which the page learns when it looks.
  const elsewhere = { change: null };
  const context = vm.createContext({
    ...model, $, Worker, URL, console, performance: { now: () => clock.ms },
    captureEdit, restoreEdit, prepareEdit, undoEdit, arrived() {}, scanner: { cancel() {} }, stopCamera() {}, taskStopped: () => false, boardLoaded() {}, intoView() {},
    render() {}, persist() {}, setLayout() {}, savePrefs() {}, remember: () => rememberEdit(context.api.state),
    catchUp() { const { change } = elsewhere; elsewhere.change = null; change?.(context.api.state); return change ? "taken" : null; },
    drawBoard() {}, setInterval: () => 0, clearInterval() {}, setTimeout: () => 0, clearTimeout() {},
  });
  context.noWebAssembly = () => null;
  const code = [
    fs.readFileSync(new URL("../task-controller.js", import.meta.url), "utf8").replace(/^export /gm, ""),
    section("const state =", "const storage ="),
    section("function reviewCells()", '$("puzzle-type").addEventListener("change", typeControl);'),
    section("function status(", "function remember()"),
    section("const tasks =", "function svg("),
    section("function playMode()", "function cellAction("),
    section("function openCell(", "function numberInput("),
    section("function numberInput(", '$("close-cell").onclick ='),
    section('$("save-cage").onclick =', '$("stop").onclick ='),
    section("function cellAction(", '$("board").onkeydown ='),
    section('for (const tool of document.querySelectorAll(".subeditor"))', '$("edit-tool").onchange ='),
    section('$("edit-tool").onchange =', '$("save-cage").onclick ='),
    'const applyType = $("apply-type");',
    section("applyType.onclick =", "function openCell("),
    section("function ensureWorker()", '$("next-solution").onclick ='),
    "globalThis.api = { state, tasks, loadPuzzle, openCell, openPlayCell, cellAction };",
  ].join("\n").replaceAll("import.meta.url", '"http://localhost/app.js"');
  // How the board is held still, in its order, and a tap on a button of the Cages or Inequalities tool.
  const events = [], around = { true: [], false: [] }, press = (id) => { for (const act of [...around.true, $(id).onclick, ...around.false]) act(); };
  Object.assign(context, {
    document: { querySelectorAll: (selector) => (selector === ".subeditor" ? [{ addEventListener: (_click, act, before = false) => around[before].push(act) }] : []) },
    holdStill(node) { events.push(`hold ${node === $("board") ? "the board" : "another"}${context.api.tasks.busy ? " as a task runs" : ""}`); return () => events.push(`let go, ${$("status-text").textContent}`); },
    drawBoard() { events.push("draw"); },
  });
  vm.runInContext(code, context);
  t.after(() => context.api.tasks.stop());
  return { ...context.api, $, clock, elsewhere, events, press, on: (height) => { context.matchMedia = (query) => ({ matches: query === "(max-height: 600px)" && height <= 600 }); }, submit: () => $("cell-form").onsubmit({ preventDefault() {} }),
    error: () => $("cell-error").textContent };
}

test("a Play answer above the puzzle's values gets the Play range message", (t) => {
  const h = harness(t); h.loadPuzzle(model.makePuzzle("sudoku", 9));
  h.$("edit-tool").value = "play"; h.openPlayCell(0);
  h.$("cell-value").value = "1000"; h.submit();
  assert.equal(h.error(), "Answers must be from 1 to 9.");
  assert.equal(h.$("cell-dialog").open, true); assert.equal(h.state.play[0], null);
});
const SUM = " For a sum tick Blocked and use Across or Down.", CAGE = " For a cage’s number choose Cages under Editing.";
for (const [type, size, value, range, way = ""] of [["sudoku", 9, "1000", "1 to 9"], ["killersudoku", 4, "0", "1 to 4", CAGE], ["kenken", 4, "24", "1 to 4", CAGE], ["hidato", 4, "17", "1 to 16, one for each white cell"],
  ["slitherlink", 4, "5", "0 to 4"], ["kakuro", 5, "16", "1 to 9", SUM]])
  test(`a clue of ${value} in a ${size} × ${size} ${type} is refused with its place and the range of the type`, (t) => {
    const h = harness(t); h.loadPuzzle(model.makePuzzle(type, size));
    h.openCell(size + 2); h.$("cell-value").value = value; h.submit();
    assert.equal(h.error(), `Row 2, column 3: ${value} is outside the allowed range, ${range}.${way}`);
    assert.equal(h.$("cell-dialog").open, true); assert.equal(h.state.puzzle.cells[size + 2], null);
  });
test("a black cell that leaves too few numbers for another clue names that clue", (t) => {
  const h = harness(t); h.loadPuzzle(model.demo("hidato"));
  h.openCell(1); h.$("blocked-cell").checked = true; h.$("blocked-cell").onchange(); h.submit();
  assert.equal(h.error(), "Row 3, column 3: 9 is outside the allowed range, 1 to 8, one for each white cell.");
});
test("a sum typed as a Kakuro value is told where it belongs, and the refusal goes once Blocked is ticked", (t) => {
  const h = harness(t); h.loadPuzzle(model.makePuzzle("kakuro", 3));
  h.openCell(0); h.$("cell-value").value = "16\\7"; h.submit();
  assert.equal(h.error(), `Use a whole number, or leave the field blank.${SUM}`);
  h.$("blocked-cell").checked = true; h.$("blocked-cell").onchange(); assert.equal(h.error(), "");
  h.$("across-value").value = "46"; h.submit();
  assert.equal(h.error(), "Use a whole number from 1 to 45, or leave the field blank.");
  h.openCell(1); assert.equal(h.error(), "");
});
// Values numberInput refuses: a blocked cell's disabled field is not read.
for (const [type, name] of [["hidato", "Hidato"], ["kakuro", "Kakuro"]]) for (const stale of ["12a", "99999999999999999999"])
  test(`a value left in the disabled field (${stale}) cannot stop a ${name} cell being blocked`, (t) => {
    const h = harness(t); h.loadPuzzle(model.makePuzzle(type, 3));
    h.openCell(0); h.$("cell-value").value = stale;
    h.$("blocked-cell").checked = true; h.$("blocked-cell").onchange();
    assert.equal(h.$("cell-value").disabled, true, "Blocked disables the value field");
    h.submit();
    assert.equal(h.error(), ""); assert.equal(h.$("cell-dialog").open, false);
    assert.equal(h.state.puzzle.cells[0], "#");
  });
// A Kakuro run target is a sum of up to nine different digits: 1 to 45.
function kakuroClue(t, across, down) {
  const h = harness(t); h.loadPuzzle(model.makePuzzle("kakuro", 3));
  h.openCell(0); h.$("blocked-cell").checked = true; h.$("blocked-cell").onchange();
  h.$("across-value").value = across; h.$("down-value").value = down; h.submit();
  return h;
}
for (const [across, down] of [["46", ""], ["", "46"], ["0", ""], ["", "0"]])
  test(`a Kakuro ${across ? "across" : "down"} target of ${across || down} is refused with the 1 to 45 range`, (t) => {
    const h = kakuroClue(t, across, down);
    assert.equal(h.error(), "Use a whole number from 1 to 45, or leave the field blank.");
    assert.equal(h.$("cell-dialog").open, true);
    assert.equal(h.state.puzzle.cells[0], null); assert.equal(h.state.puzzle.clues.length, 0);
  });
test("Kakuro across and down targets of 45 are saved", (t) => {
  const h = kakuroClue(t, "45", "45");
  assert.equal(h.error(), ""); assert.equal(h.$("cell-dialog").open, false);
  assert.equal(h.state.puzzle.cells[0], "#");
  assert.equal(JSON.stringify(h.state.puzzle.clues), JSON.stringify([{ cell: 0, across: 45, down: 45 }]));
});
test("a KenKen target above the limit names the range without blank advice", (t) => {
  const h = harness(t); h.loadPuzzle(model.makePuzzle("kenken", 2));
  const before = JSON.stringify(h.state.puzzle);
  h.state.selected = [0]; h.$("cage-target").value = "1000000000001"; h.$("cage-op").value = "=";
  h.$("save-cage").onclick();
  assert.equal(h.$("status-text").textContent, "Use a whole number from 1 to 1000000000000.");
  assert.equal(JSON.stringify(h.state.puzzle), before);
});
// The round through the doubtful clues, here the first three cells of a board
// whose first row is 1 2 3 4.
function round(t) {
  const h = harness(t), puzzle = model.makePuzzle("latinsquare", 4);
  puzzle.cells.splice(0, 4, 1, 2, 3, 4);
  h.loadPuzzle(puzzle, { uncertain: [0, 1, 2], needsReview: true, notes: [], editing: "value" });
  h.$("review-clues").onclick();
  return { ...h, at: () => h.$("cell-dialog").open ? h.$("cell-title").textContent : "closed",
    left: () => [...h.state.uncertain], row: () => [...h.state.puzzle.cells.slice(0, 4)], field: () => h.$("cell-value").value };
}
const BUTTONS = { "Save & next": (h) => h.$("save-next").onclick(), Clear: (h) => h.$("clear-cell").onclick(), "Save clue": (h) => h.submit() };
test("in a round Clear goes on to the next doubtful clue, as Save & next does", (t) => {
  const h = round(t);
  h.clock.ms += 400; BUTTONS.Clear(h);
  assert.deepEqual([h.at(), h.left(), h.row()], ["Row 1 · Column 2", [1, 2], [null, 2, 3, 4]]);
  h.clock.ms += 400; BUTTONS["Save & next"](h);
  assert.deepEqual([h.at(), h.left(), h.row()], ["Row 1 · Column 3", [2], [null, 2, 3, 4]]);
  h.clock.ms += 400; BUTTONS.Clear(h);
  assert.deepEqual([h.at(), h.left(), h.row()], ["closed", [], [null, 2, null, 4]]);
  assert.equal(h.$("status-text").textContent, "Highlighted readings checked.");
});
test("Clear takes what is written in a black cell and leaves it black; Blocked, unticked, makes it white", (t) => {
  for (const [type, cell, change] of [["kakuro", 1, (p) => { p.clues = p.clues.filter((clue) => clue.cell !== 1); }], ["str8ts", 0, null], ["hidato", 2, null]]) {
    const h = harness(t), puzzle = type === "hidato" ? model.makePuzzle(type, 3) : model.demo(type);
    if (type !== "kakuro") puzzle.cells[cell] = "#"; if (type === "str8ts") puzzle.black = [...new Set([...puzzle.black, cell])];
    h.loadPuzzle(puzzle, { uncertain: [cell], needsReview: true, notes: [], editing: "value" });
    h.$("review-clues").onclick(); h.clock.ms += 400; BUTTONS.Clear(h);
    assert.equal(h.state.puzzle.cells[cell], "#", type); assert.equal(h.$("status-text").textContent, "Highlighted readings checked.");
    if (change) { change(puzzle); assert.equal(JSON.stringify(h.state.puzzle.clues), JSON.stringify(puzzle.clues)); assert.match(h.$("status-detail").textContent, /^1 sum is missing/); }
    h.openCell(cell); h.$("blocked-cell").checked = false; h.$("blocked-cell").onchange(); BUTTONS.Clear(h);
    assert.equal(h.state.puzzle.cells[cell], null, type);
  }
});
test("Enter in a field presses the dark button: Save & next where it is shown, once however long the key is held", (t) => {
  const h = round(t), enter = (more = {}) => { let kept = false; h.$("cell-form").onkeydown({ key: "Enter", repeat: false, target: { matches: (what) => what === "input" }, preventDefault() { kept = true; }, ...more }); return kept; };
  assert.equal(enter({ key: "5" }), false); assert.equal(enter({ target: { matches: () => false } }), false, "on a button, which it presses by itself");
  h.clock.ms += 400; assert.equal(enter({ repeat: true }), true); assert.equal(h.at(), "Row 1 · Column 1");
  h.$("cell-value").value = "4"; assert.equal(enter(), true);
  assert.deepEqual([h.at(), h.left(), h.row()], ["Row 1 · Column 2", [1, 2], [4, 2, 3, 4]]);
  h.state.uncertain.clear(); h.openCell(3); assert.equal(enter(), false, "the form's own button is the dark one");
});
test("Clear on a cell opened from the board closes the window; Save & next begins a round there", (t) => {
  const h = round(t); h.$("cell-dialog").close();
  h.openCell(0); BUTTONS.Clear(h);
  assert.deepEqual([h.at(), h.left()], ["closed", [1, 2]]);
  h.openCell(1); BUTTONS["Save & next"](h); h.clock.ms += 400; BUTTONS.Clear(h);
  assert.deepEqual([h.at(), h.left(), h.row()], ["closed", [], [null, 2, null, 4]]);
});
for (const [button, press] of Object.entries(BUTTONS))
  test(`the second tap of a double tap on ${button} settles no clue that nobody has seen`, (t) => {
    const h = round(t), before = h.row();
    h.clock.ms += 200; press(h);
    assert.deepEqual([h.at(), h.left(), h.row(), h.field()], ["Row 1 · Column 1", [0, 1, 2], before, "1"], "the clue that Review has just opened");
    h.clock.ms += 200; BUTTONS["Save & next"](h); h.clock.ms += 340; press(h);
    assert.deepEqual([h.at(), h.left(), h.row(), h.field()], ["Row 1 · Column 2", [1, 2], before, "2"], "the clue that Save & next has just opened");
    h.clock.ms += 10; press(h); assert.deepEqual(h.left(), [2], "a later tap counts");
    // Nobody waits on a cell that was tapped on the board.
    h.openCell(2); press(h); assert.deepEqual([h.at(), h.left()], ["closed", []]);
  });
test("the window says how many cells are left to check, and that saving confirms one of them", (t) => {
  const h = round(t), line = () => h.$("review-position").textContent;
  assert.equal(line(), "3 cells left to check. Saving confirms this one.");
  h.openCell(3); assert.equal(line(), "3 cells left to check.", "a clue that is not in doubt");
  h.state.uncertain = new Set([2]); h.openCell(2); assert.equal(line(), "1 cell left to check. Saving confirms this one.");
  h.state.uncertain.clear(); h.openCell(2); assert.equal(h.$("review-position").hidden, true);
});
test("a clue in doubt opens in Play too, and Play stays chosen; any other clue takes no answer", (t) => {
  const h = round(t); h.$("cell-dialog").close(); h.$("edit-tool").value = "play";
  h.openPlayCell(1); assert.deepEqual([h.at(), h.$("cell-value-label").textContent, h.field()], ["Row 1 · Column 2", "Printed value", "2"]);
  h.submit(); assert.deepEqual([h.at(), h.left(), h.$("edit-tool").value], ["closed", [0, 2], "play"]);
  for (const cell of [1, 3]) { h.openPlayCell(cell); assert.equal(h.at(), "closed"); assert.equal(h.$("status-text").textContent, "That cell holds a printed clue."); }
  // An empty cell in doubt takes the player's answer: nothing typed in Play becomes a printed clue.
  h.state.uncertain.add(5); h.openPlayCell(5); assert.equal(h.$("cell-value-label").textContent, "Your answer");
  h.$("cell-value").value = "3"; h.submit(); assert.deepEqual([h.state.puzzle.cells[5], h.state.play[5]], [null, 3]);
});
test("in a cage puzzle the window says that the small number is the cage's, but on a digit in doubt", (t) => {
  const h = harness(t), line = () => h.$("review-position").textContent, puzzle = model.makePuzzle("kenken", 4); puzzle.cells[5] = 3;
  h.loadPuzzle(puzzle, { uncertain: [5], cageUncertain: [0, 1, 5], needsReview: true, notes: [], editing: "value" });
  h.openCell(0); assert.equal(line(), "The small number in the corner is the cage’s: choose Cages under Editing for it."); assert.equal(h.$("review-position").hidden, false);
  h.openCell(5); assert.equal(line(), "1 cell left to check. Saving confirms this one.");
  h.state.uncertain.clear(); h.openCell(5); assert.match(line(), /^The small number/);
});
test("the one dark button is Save & next wherever it is shown", (t) => {
  const h = round(t), dark = () => h.$("save-cell").className === "primary";
  assert.deepEqual([h.$("save-next").hidden, dark()], [false, false]);
  h.$("edit-tool").value = "play"; h.openPlayCell(5);
  assert.deepEqual([h.$("save-next").hidden, dark()], [true, true]);
  h.openCell(3); assert.deepEqual([h.$("save-next").hidden, dark()], [false, false], "also on a clue without a doubt");
  h.state.uncertain.clear(); h.openCell(3); assert.deepEqual([h.$("save-next").hidden, dark()], [true, true]);
});
test("a black Kakuro cell takes its sums in the place of the value, and a Play cell its answer", (t) => {
  const h = harness(t); h.loadPuzzle(model.demo("kakuro"));
  const shown = () => ["value-field", "kakuro-inputs"].filter((id) => !h.$(id).hidden);
  h.openCell(1); assert.deepEqual(shown(), ["kakuro-inputs"]);
  h.$("blocked-cell").checked = false; h.$("blocked-cell").onchange(); assert.deepEqual(shown(), ["value-field"]);
  h.openCell(1); h.$("edit-tool").value = "play"; h.openPlayCell(5); assert.deepEqual(shown(), ["value-field"]);
});
// What stands on the board, in the status line and for Undo.
const standing = (h) => JSON.stringify([h.state.puzzle, h.state.play, [...h.state.hints], h.state.result, h.state.history.length,
  h.$("status-text").textContent, h.$("status-detail").textContent]);
const SOLVED = { status: "unique", solutions: [{ cells: [] }] };
for (const [type, cells] of [["sudoku", [0, 2]], ["kakuro", [0, 1, 3, 4, 5]], ["str8ts", [0, 4, 8]], ["slitherlink", [0]]])
  test(`a ${type} clue saved as it is changes nothing: the solution stays, and Undo takes back the edit before`, (t) => {
    const h = harness(t); h.loadPuzzle(model.demo(type)); h.state.result = SOLVED;
    for (const cell of cells) {
      const before = standing(h);
      h.openCell(cell); h.submit();
      assert.equal(h.$("cell-dialog").open, false); assert.equal(standing(h), before, `cell ${cell}`);
    }
  });
test("a changed clue is saved with a step for Undo, and a cleared solution is named only where there was one", (t) => {
  const h = harness(t), said = () => [h.$("status-text").textContent, h.$("status-detail").textContent]; h.loadPuzzle(model.demo("kakuro"));
  const change = (cell, id, value) => { h.openCell(cell); h.$(id).value = value; h.submit(); };
  h.state.result = SOLVED; let steps = h.state.history.length;
  for (const [cell, id, value, cleared] of [[1, "across-value", "3", "The previous solution has been cleared."], [1, "down-value", "5", ""], [4, "cell-value", "", ""], [4, "cell-value", "1", ""]]) {
    change(cell, id, value);
    assert.deepEqual(said(), ["Clue saved.", cleared], `${id} ${value}`); assert.equal(h.state.history.length, ++steps); assert.equal(h.state.result, null);
  }
  assert.deepEqual(JSON.parse(JSON.stringify(h.state.puzzle.clues.find((clue) => clue.cell === 1))), { cell: 1, across: 3, down: 5 });
  // A board without a solution shows none that could be cleared.
  h.state.result = { status: "no-solution", solutions: [] }; change(4, "cell-value", "2"); assert.deepEqual(said(), ["Clue saved.", ""]);
  // A screen reader hears nothing of a page that a window still covers.
  h.$("cell-dialog").close = function () { this.open = false; h.$("status-text").textContent = "covered until now"; };
  change(4, "cell-value", "3"); assert.equal(said()[0], "Clue saved.", "said once the window has closed");
});
test("a numbered Str8ts cell that turns black, or white again, is a changed clue", (t) => {
  const h = harness(t); h.loadPuzzle(model.demo("str8ts"));
  for (const [cell, checked, black] of [[0, true, [0, 4]], [4, false, [0]]]) {
    h.openCell(cell); h.$("blocked-cell").checked = checked; h.$("blocked-cell").onchange(); h.submit();
    assert.deepEqual([...h.state.puzzle.black], black); assert.deepEqual([h.state.puzzle.cells[0], h.state.puzzle.cells[4]], [1, 3]);
  }
});
test("a doubtful clue saved as it is is confirmed, which Undo takes back", (t) => {
  const h = harness(t); h.loadPuzzle(model.demo("kakuro"), { uncertain: [1, 4], needsReview: true, notes: [], editing: "value" });
  const steps = h.state.history.length, puzzle = JSON.stringify(h.state.puzzle.cells);
  for (const [cell, left] of [[1, [4]], [4, []]]) { h.openCell(cell); h.submit(); assert.deepEqual([...h.state.uncertain], left); }
  assert.equal(h.$("status-text").textContent, "Clue saved."); assert.equal(h.state.history.length, steps + 2);
  assert.equal(JSON.stringify(h.state.puzzle.cells), puzzle);
  h.$("undo").onclick(); assert.deepEqual([...h.state.uncertain], [4]);
});
test("a Play answer saved as it is, or an empty one, changes nothing: neither a hint, nor a mark, nor what Undo takes back", (t) => {
  const h = harness(t); h.loadPuzzle(model.demo("sudoku")); h.$("edit-tool").value = "play";
  const save = (cell, value) => { h.openPlayCell(cell); if (value !== undefined) h.$("cell-value").value = value; h.submit(); };
  save(2, "4"); assert.equal(h.$("status-text").textContent, "1 of 51 cells filled.");
  save(3, "6"); h.state.hints.add(3); h.state.playFeedback = { wrong: new Set([2]) }; h.$("status-text").textContent = "1 right · 1 wrong · 49 to go";
  const before = standing(h);
  for (const cell of [2, 3, 5]) save(cell);
  assert.equal(standing(h), before); assert.deepEqual([...h.state.playFeedback.wrong], [2]);
  save(2, ""); assert.equal(h.state.play[2], null); assert.equal(h.$("status-text").textContent, "1 of 51 cells filled.");
});
// Saving a cage settles its structural review ("check cage"), never a digit
// flag: a digit read in a cage's cell (often part of the cage's own clue)
// stays highlighted for the digit review until it is checked.
test("Save cage clears its cells' cage review and keeps their digit review", (t) => {
  const h = harness(t), puzzle = model.makePuzzle("kenken", 2);
  puzzle.cells[0] = 1;
  h.loadPuzzle(puzzle, { uncertain: [0], cageUncertain: [0, 1, 2, 3], needsReview: true, notes: [], editing: "cages" });
  h.state.selected = [0, 1]; h.$("cage-target").value = "3"; h.$("cage-op").value = "+";
  h.$("save-cage").onclick();
  assert.equal(h.$("status-text").textContent, "Cage saved.");
  assert.equal(JSON.stringify(h.state.puzzle.cages), JSON.stringify([{ cells: [0, 1], target: 3, op: "+" }]));
  assert.equal(JSON.stringify([...h.state.cageUncertain].sort()), "[2,3]");
  assert.equal(JSON.stringify([...h.state.uncertain]), "[0]");
  assert.equal(h.state.puzzle.cells[0], 1);
});

// The round through the doubtful clues ends with what is left to put right: a
// sum that does not fit its cells is on no list of printed digits.
test("the end of the review names a sum that does not fit, and the next step where all fit", (t) => {
  const h = harness(t), puzzle = model.demo("kakuro"), rest = "Check the puzzle type, then solve.";
  const round = (across) => {
    puzzle.clues.find((clue) => clue.cell === 6).across = across;
    h.loadPuzzle(puzzle, { uncertain: [5], cageUncertain: [], needsReview: true, notes: [], editing: "value" });
    h.openCell(5); h.$("save-next").onclick(); assert.equal(h.state.uncertain.size, 0);
    return [h.$("status-text").textContent, h.$("status-detail").textContent];
  };
  assert.deepEqual(round(7), ["Highlighted readings checked.", rest]);
  assert.deepEqual(round(20), ["Highlighted readings checked.", "This sum does not fit its cells: 20 across in row 3, column 1. Check it, and that the puzzle has 3 rows and 3 columns."]);
});
test("the end of the review says that cages or signs are still to be checked, where the reading has some", (t) => {
  for (const [type, left] of [["killersudoku", /^2 cells need cage review\. Choose Cages under Editing/], ["futoshiki", /^2 cells border an inequality sign to check\./]]) {
    const h = harness(t); h.loadPuzzle(model.demo(type), { uncertain: [1], cageUncertain: [0, 1], needsReview: true, notes: [], editing: "value" });
    h.openCell(1); h.$("save-next").onclick();
    assert.equal(h.$("status-text").textContent, "Highlighted readings checked."); assert.match(h.$("status-detail").textContent, left);
  }
});

// The Cages tool shows what the cage under the first cell holds, so that a
// right cage is confirmed, and a wrong target corrected, without typing the
// rest of it again: the operator went back to a sum unnoticed.
function caged(t, type = "kenken") {
  const h = harness(t), puzzle = model.makePuzzle(type, 4), op = type === "kenken" ? "*" : "+";
  puzzle.cages = [{ cells: [0, 1], target: 24, op }, { cells: [2, 3, 7], target: null, op: "+" }];
  h.loadPuzzle(puzzle, { uncertain: [], cageUncertain: [0, 1, 2, 3, 7], needsReview: true, notes: [], editing: "cage" });
  h.$("cage-op").value = "+";
  // A field holds text, whatever is put into it.
  let text = ""; Object.defineProperty(h.$("cage-target"), "value", { get: () => text, set(value) { text = String(value); } });
  const typed = (id, value, event) => { h.$(id).value = value; h.$(id)[event](); };
  return { ...h, tap: (...cells) => cells.forEach((i) => h.cellAction(i)), save: () => h.$("save-cage").onclick(),
    type: (value) => typed("cage-target", value, "oninput"), choose: (value) => typed("cage-op", value, "onchange"),
    fields: () => [h.$("cage-target").value, h.$("cage-op").value], cages: () => JSON.parse(JSON.stringify(h.state.puzzle.cages)),
    line: () => [h.$("status-text").textContent, h.$("status-detail").textContent] };
}
test("the first cell selected with the Cages tool shows its cage's target and operator, and Save cage confirms them", (t) => {
  const h = caged(t); h.tap(0);
  assert.deepEqual(h.fields(), ["24", "*"]); assert.deepEqual([...h.state.selected], [0], "one tap selects one cell");
  // Saving one cell of a cage takes the cage from the others: said before it happens.
  assert.deepEqual(h.line(), ["1 cell selected.", "Saving now leaves 1 cell without a cage: select it too if it belongs here."]);
  h.tap(1); assert.deepEqual(h.line(), ["2 cells selected.", "Check the target and operator, then save the cage."]);
  h.save(); assert.deepEqual(h.cages().find((cage) => cage.cells.includes(0)), { cells: [0, 1], target: 24, op: "*" });
  assert.deepEqual([h.line()[0], h.$("cage-help").textContent], ["Cage saved.", ""]);
  assert.deepEqual([...h.state.cageUncertain].sort(), [2, 3, 7]);
  // The next cage has no number, and the cell after it no cage.
  h.tap(7); assert.deepEqual(h.fields(), ["", "+"]); assert.match(h.line()[1], /^Saving now leaves 2 cells without a cage: select them too if they belong here\.$/);
  h.$("clear-selection").onclick(); h.tap(12); assert.equal(h.fields()[0], ""); assert.deepEqual(h.line()[1], "Enter the target and save the cage.");
});
test("a Kakuro's plain cell in doubt is shown between its neighbours, one with a number read or missing alone", (t) => {
  const h = harness(t), drawn = [], frames = []; h.loadPuzzle(model.demo("kakuro"));
  const { state } = h, { puzzle: p } = state, white = p.cells.indexOf(null), { cell: clue } = p.clues[0], all = [...p.cells.keys()];
  Object.assign(state, { rectified: {}, photoSource: 1, puzzleSource: 1, photoRows: p.rows, photoCols: p.cols, uncertain: new Set(all) });
  h.$("clue-crop").getContext = () => ({ fillRect() {}, drawImage: (_photograph, ...to) => drawn.push(to), strokeRect: (...at) => frames.push(at) });
  // The whole photograph is drawn, so that the cell lies in the frame or fills the window.
  const shown = (i) => { drawn.length = frames.length = 0; h.openCell(i); return [drawn[0], ...frames]; }, r = (i) => Math.floor(i / p.cols), c = (i) => i % p.cols,
    between = (i) => [[45 - 90 * c(i), 45 - 90 * r(i), 90 * p.cols, 90 * p.rows], [45, 45, 90, 90]], alone = (i) => [[0 - 180 * c(i), 0 - 180 * r(i), 180 * p.cols, 180 * p.rows]];
  assert.deepEqual([shown(white), shown(clue)], [between(white), alone(clue)]);
  p.clues = p.clues.filter((q) => q.cell !== clue); assert.deepEqual(shown(clue), alone(clue), "its sum is missing");
  p.cells[white] = 1; assert.deepEqual(shown(white), alone(white), "a digit was read"); p.cells[white] = null;
  p.type = "hidato"; assert.deepEqual(shown(white), alone(white), "another puzzle"); p.type = "kakuro";
  state.uncertain.delete(white); assert.deepEqual(shown(white), alone(white), "one that nobody doubts");
});
// Two cells are tapped one right after the other: the message would push the
// board, and the focus would bring the cell out from under it.
test("a cell that is selected leaves the board where it is on the screen", (t) => {
  const h = caged(t), focused = []; h.events.length = 0;
  for (const i of [0, 1]) h.$("board").querySelector(`[data-cell="${i}"]`).focus = (options) => focused.push(options?.preventScroll);
  h.tap(0, 1);
  assert.deepEqual(h.events, ["hold the board", "draw", "let go, 1 cell selected.", "hold the board", "draw", "let go, 2 cells selected."]);
  assert.deepEqual(focused, [true, true]);
  // Nor do the tool's buttons move it, or the page would creep with every cage.
  h.events.length = 0; h.press("save-cage"); assert.deepEqual(h.events, ["hold the board", "let go, Cage saved."]);
  h.events.length = 0; h.press("clear-selection"); assert.deepEqual(h.events, ["hold the board", "draw", "let go, Cage saved."]);
  // Under its photograph the board is hidden and has no place: the tool keeps its own.
  h.state.view = "photo"; h.events.length = 0; h.press("clear-selection"); assert.equal(h.events[0], "hold another"); h.state.view = "board";
  // A task that the tap ends takes its progress bar away.
  h.tasks.begin(); h.events.length = 0; h.tap(2); assert.deepEqual(h.events, ["hold the board as a task runs", "draw", "let go, 1 cell selected."]);
});
test("on a low screen, where the message is out of sight, the Cages tool says that the cage is saved", (t) => {
  const h = caged(t); h.on(547); h.tap(0, 1); h.save();
  assert.equal(h.$("cage-help").textContent, "Cage saved. Select the cells of the next one.");
});
test("the Cages tool asks for the next cage only while a cell has none, a cage no number, or one is still to be checked", (t) => {
  const whole = model.demo("kenken"), [first, second] = whole.cages, next = " Select the cells of the next one.";
  for (const [cages, unsure, says] of [[whole.cages, [], ""], [whole.cages, second.cells, next], [whole.cages, first.cells, ""],
    [whole.cages.filter((cage) => cage !== second), [], next], [whole.cages.map((cage) => (cage === second ? { ...cage, target: null } : cage)), [], next]]) {
    const h = harness(t); h.on(547); h.loadPuzzle({ ...whole, cages }, { uncertain: [], cageUncertain: unsure, needsReview: true, notes: [], editing: "cage" });
    first.cells.forEach((i) => h.cellAction(i)); h.$("save-cage").onclick();
    assert.equal(h.$("status-text").textContent, "Cage saved."); assert.equal(h.$("cage-help").textContent, `Cage saved.${says}`);
  }
});
test("correcting only the target of a cage keeps its operator, in the cage families alike", (t) => {
  for (const [type, op] of [["kenken", "*"], ["killersudoku", "+"]]) {
    const h = caged(t, type); h.tap(0, 1); h.type("8"); h.save();
    assert.deepEqual(h.cages().find((cage) => cage.cells.includes(0)), { cells: [0, 1], target: 8, op });
  }
});
test("a target typed, or an operator chosen, before the cells are tapped stays, and the other field shows the cage's own", (t) => {
  // The cage 24×, really 8×: it became 8+ unnoticed.
  const h = caged(t); h.type("8"); h.tap(0); assert.deepEqual(h.fields(), ["8", "*"]); h.tap(1); h.save();
  assert.deepEqual(h.cages().find((cage) => cage.cells.includes(0)), { cells: [0, 1], target: 8, op: "*" });
  // The next one's operator first: its number, not that of the cage saved before.
  h.choose("/"); h.tap(0, 1); assert.deepEqual(h.fields(), ["8", "/"]); h.save();
  assert.deepEqual(h.cages().find((cage) => cage.cells.includes(0)), { cells: [0, 1], target: 8, op: "/" });
});
test("two whole cages under one selection are named before they become one", (t) => {
  const h = caged(t); h.tap(0, 1, 2, 3, 7);
  assert.deepEqual(h.line(), ["5 cells selected.", "Saving now makes one cage of these 2."]);
});
test("a target or an operator just typed is not written over by the cell selected after it", (t) => {
  const h = caged(t); h.type("6"); h.choose("+"); h.tap(0); assert.deepEqual(h.fields(), ["6", "+"]);
  h.tap(0); h.tap(2); assert.deepEqual(h.fields(), ["6", "+"], "nor by another first cell");
  h.tap(3, 7); h.save(); assert.deepEqual(h.cages().find((cage) => cage.cells.includes(2)), { cells: [2, 3, 7], target: 6, op: "+" });
  // It was typed for that cage: the next one shows its own again. So it does after Clear selection and another tool.
  h.tap(0); assert.deepEqual(h.fields(), ["24", "*"]);
  for (const over of [() => h.$("clear-selection").onclick(), () => h.$("edit-tool").onchange(), () => h.$("undo").onclick()]) {
    h.type("9"); h.choose("-"); over(); h.tap(1); assert.deepEqual(h.fields(), ["24", "*"]); h.tap(1);
  }
});

test("a clue window left as it was writes nothing over what another tab has corrected meanwhile, and what was typed in it goes on top", (t) => {
  // The clue in cell 5 (or none), the same in the other tab afterwards, what is done in the window, and what stands there then.
  for (const [clue, elsewhere, press, now, said] of [[1, 3, "Save clue", 3], [null, 3, "Save clue", 3], [null, 3, "Clear", 3], [1, null, "Save clue", null],
    [1, 3, "2", 2, "Clue saved."], [1, 3, "3", 3], [1, 3, "Clear", null, "Clue cleared."], [1, 1, "Save clue", 1]]) {
    const h = harness(t), puzzle = model.makePuzzle("latinsquare", 4); puzzle.cells[5] = clue; h.loadPuzzle(puzzle);
    h.openCell(5); h.$("status-text").textContent = ""; const steps = h.state.history.length;
    h.elsewhere.change = (state) => { state.puzzle = model.clone(state.puzzle); state.puzzle.cells[5] = elsewhere; };
    if (BUTTONS[press]) BUTTONS[press](h); else { h.$("cell-value").value = press; h.submit(); }
    assert.deepEqual([h.state.puzzle.cells[5], h.$("cell-dialog").open, h.$("status-text").textContent, h.state.history.length - steps], [now, false, said ?? "", said ? 1 : 0], `${clue} here, ${elsewhere} there, ${press}`);
  }
});
test("nor does a clue in doubt, or a sum; what is still in doubt is confirmed by saving it", (t) => {
  for (const [settled, press, row, left] of [[true, "Save clue", [1, 4, 3, 4], [2]], [true, "Save & next", [1, 4, 3, 4], [2]], [false, "Save clue", [1, 2, 3, 4], [0, 2]]]) {
    const h = round(t); h.$("cell-dialog").close(); h.openCell(1);
    h.elsewhere.change = (state) => { state.puzzle = model.clone(state.puzzle); state.uncertain = new Set(settled ? [2] : [0, 1, 2]); if (settled) state.puzzle.cells[1] = 4; };
    BUTTONS[press](h); assert.deepEqual([h.row(), h.left(), h.at()], [row, left, press === "Save & next" ? "Row 1 · Column 3" : "closed"], `${press}, ${settled}`);
  }
  const h = harness(t); h.loadPuzzle(model.demo("kakuro")); h.openCell(1);
  h.elsewhere.change = (state) => { state.puzzle = model.clone(state.puzzle); state.puzzle.clues.find((clue) => clue.cell === 1).down = 9; };
  h.submit(); assert.equal(h.state.puzzle.clues.find((clue) => clue.cell === 1).down, 9);
});
test("a clue saved, a rename and a cage go onto what another tab has corrected meanwhile", (t) => {
  const correct = (state) => { state.puzzle = model.clone(state.puzzle); state.puzzle.cells[0] = 3; };
  const h = harness(t); h.loadPuzzle(model.makePuzzle("latinsquare", 4));
  h.openCell(5); h.elsewhere.change = correct; h.$("cell-value").value = "2"; h.submit();
  assert.deepEqual([h.state.puzzle.cells[0], h.state.puzzle.cells[5]], [3, 2]);
  h.state.puzzle.cells[0] = 1; h.elsewhere.change = correct; h.$("puzzle-type").value = "diagonallatinsquare"; h.$("apply-type").onclick();
  assert.deepEqual([h.state.puzzle.type, h.state.puzzle.cells[0]], ["diagonallatinsquare", 3]);
  h.loadPuzzle(model.makePuzzle("kenken", 4)); h.elsewhere.change = correct;
  h.state.selected = [5]; h.$("cage-target").value = "2"; h.$("cage-op").value = "="; h.$("save-cage").onclick();
  assert.deepEqual([h.state.puzzle.cells[0], h.state.puzzle.cages.length], [3, 1]);
});
