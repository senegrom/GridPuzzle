// The editor's number fields keep each caller's own range check and message.
// Runs the production openCell/openPlayCell dialogs, the Blocked checkbox and
// the cell-form and Save cage handlers with controlled browser I/O, as
// play-actions.test.js does.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import * as model from "../model.js";
import { captureEdit, restoreEdit, rememberEdit, prepareEdit } from "../edit-history.js";

const source = fs.readFileSync(new URL("../app.js", import.meta.url), "utf8");
function section(first, last) {
  const start = source.indexOf(first), end = source.indexOf(last, start);
  assert.ok(start >= 0 && end > start, `Missing production section: ${first}`);
  return source.slice(start, end).replace(/export function /g, "function ");
}
function harness(t) {
  const nodes = new Map();
  const $ = (id) => {
    if (!nodes.has(id)) nodes.set(id, {
      value: id === "edit-tool" ? "clues" : id === "time-limit" ? "30" : "",
      textContent: "", hidden: false, disabled: false, open: false, checked: false, dataset: {},
      setAttribute() {}, removeAttribute() {}, focus() {}, select() {},
      showModal() { this.open = true; }, close() { this.open = false; },
      querySelector: (selector) => $(`${id}/${selector}`),
    });
    return nodes.get(id);
  };
  class Worker { postMessage() {} terminate() {} }
  const context = vm.createContext({
    ...model, $, Worker, URL, console, performance,
    captureEdit, restoreEdit, prepareEdit, scanner: { cancel() {} }, stopCamera() {}, taskStopped: () => false, boardLoaded() {}, intoView() {},
    render() {}, persist() {}, setLayout() {}, savePrefs() {}, remember: () => rememberEdit(context.api.state),
    drawBoard() {}, setInterval: () => 0, clearInterval() {}, setTimeout: () => 0, clearTimeout() {},
  });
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
    section('$("edit-tool").onchange =', '$("save-cage").onclick ='),
    'const applyType = $("apply-type");',
    section("applyType.onclick =", "function openCell("),
    section("function ensureWorker()", '$("next-solution").onclick ='),
    "globalThis.api = { state, tasks, loadPuzzle, openCell, openPlayCell, cellAction };",
  ].join("\n").replaceAll("import.meta.url", '"http://localhost/app.js"');
  vm.runInContext(code, context);
  t.after(() => context.api.tasks.stop());
  return { ...context.api, $, submit: () => $("cell-form").onsubmit({ preventDefault() {} }),
    error: () => $("cell-error").textContent };
}

test("a Play answer above the puzzle's values gets the Play range message", (t) => {
  const h = harness(t); h.loadPuzzle(model.makePuzzle("sudoku", 9));
  h.$("edit-tool").value = "play"; h.openPlayCell(0);
  h.$("cell-value").value = "1000"; h.submit();
  assert.equal(h.error(), "Answers must be from 1 to 9.");
  assert.equal(h.$("cell-dialog").open, true); assert.equal(h.state.play[0], null);
});
test("a clue above the puzzle's values gets the clue range message", (t) => {
  const h = harness(t); h.loadPuzzle(model.makePuzzle("sudoku", 9));
  h.openCell(0); h.$("cell-value").value = "1000"; h.submit();
  assert.equal(h.error(), "Cell 1 is outside the allowed range.");
  assert.equal(h.$("cell-dialog").open, true); assert.equal(h.state.puzzle.cells[0], null);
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
  const h = harness(t), puzzle = model.demo("kakuro"), rest = "Confirm the puzzle type and any structural clues, then solve.";
  const round = (across) => {
    puzzle.clues.find((clue) => clue.cell === 6).across = across;
    h.loadPuzzle(puzzle, { uncertain: [5], cageUncertain: [], needsReview: true, notes: [], editing: "value" });
    h.openCell(5); h.$("save-next").onclick(); assert.equal(h.state.uncertain.size, 0);
    return [h.$("status-text").textContent, h.$("status-detail").textContent];
  };
  assert.deepEqual(round(7), ["Highlighted readings checked.", rest]);
  assert.deepEqual(round(20), ["Highlighted readings checked.", "This sum does not fit its cells: 20 across in row 3, column 1. Check it, and that the puzzle has 3 rows and 3 columns."]);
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
  assert.deepEqual([...h.state.cageUncertain].sort(), [2, 3, 7]);
  // The next cage has no number, and the cell after it no cage.
  h.tap(7); assert.deepEqual(h.fields(), ["", "+"]); assert.match(h.line()[1], /^Saving now leaves 2 cells without a cage: select them too if they belong here\.$/);
  h.$("clear-selection").onclick(); h.tap(12); assert.equal(h.fields()[0], ""); assert.deepEqual(h.line()[1], "Enter the target and save the cage.");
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
