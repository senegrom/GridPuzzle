import test from "node:test";
import assert from "node:assert/strict";
import { puzzleFromReadings } from "../scanner.js";
import { createScanDiagnostics, REASON_LABELS } from "../scan-diagnostics.js";
import { CAGE_LIKE, clueless } from "../model.js";

function readings(entries, type = "sudoku") {
  return puzzleFromReadings(
    {
      entries,
      black: Array(81).fill(false),
      meta: { boxes: true, rows: 9, cols: 9 },
      mask: new Uint8Array(900 * 900),
      width: 900,
      height: 900,
    },
    type,
    9,
    9,
  );
}
const value = (cell, text, confidence = 90) => ({
  kind: "value", cell, text, confidence, x: 10, y: 10, w: 20, h: 40,
});

const NOTE = "None of the printed marks could be read as a digit. Check the puzzle type, or enter the clues by hand. The app may not know this print.";
test("marked cells that read no digit at all produce a note that says what can be done", () => {
  const r = readings([value(4, ""), value(7, ""), value(9, "", 0)]);
  assert.equal(r.notes[0], NOTE); assert.equal(r.unreadable, true);
  assert.deepEqual(r.cellUncertain, [4, 7, 9]);
  assert.deepEqual(r.puzzle.cells.filter(Number.isInteger), []);
});

test("readings with a digit, a sum or a cage number carry no such note", () => {
  const stray = [value(4, ""), value(7, ""), value(9, "")], sum = { kind: "across", cell: 0, text: "17", confidence: 95, x: 0, y: 0, w: 20, h: 20 },
    target = { kind: "label", cell: 0, text: "17", confidence: 95, x: 0, y: 0, w: 20, h: 20, cageLabel: true };
  for (const [what, r] of [["one digit", readings([value(4, "8"), value(7, ""), value(9, "")])], ["two marks alone", readings([value(4, ""), value(7, "")])],
    // Three specks on a page whose sums or cage numbers were all read (photo-6).
    ["a Kakuro's sums", readings([...stray, sum], "kakuro")], ["a KenKen's numbers", readings([...stray, target], "kenken")]]) {
    assert.equal(r.notes.includes(NOTE), false, what); assert.equal(r.unreadable, false, what);
  }
  // Without them it is the same page as before.
  for (const type of ["kakuro", "kenken"]) assert.equal(readings(stray, type).unreadable, true, type);
});

test("the report holds the counts and the version that the note leaves out", () => {
  const d = createScanDiagnostics({ build: "abc123" }), found = readings([value(4, ""), value(7, ""), value(9, "")]);
  d.begin("photo", { type: "sudoku", rows: 9, cols: 9 });
  d.event({ stage: "checking", reason: "ocr-complete", regions: 24, read: 0, calls: 5 });
  d.event({ stage: "checking", reason: "read-complete", found });
  const report = d.snapshot();
  assert.equal(report.build, "abc123"); assert.equal(report.reason, "no-digits");
  assert.deepEqual(report.events.map(({ reason, regions, read }) => [reason, regions, read]), [["ocr-complete", 24, 0], ["read-complete", undefined, undefined]]);
  assert.match(REASON_LABELS["no-digits"], /none could be read as a digit/);
  d.event({ stage: "checking", reason: "read-complete", found: readings([value(4, "8")]) });
  assert.equal(d.snapshot().reason, "read-complete");
});

test("the camera's next look does not take back what the last one said, and another stage does", () => {
  const d = createScanDiagnostics(), now = (stage, reason) => { d.event({ stage, reason }); return d.snapshot().reason; };
  d.begin("live", {}); now("detecting", "started"); assert.equal(now("detecting", "no-grid"), "no-grid");
  assert.equal(now("detecting", "started"), "no-grid"); assert.equal(now("detecting", "grid-cut"), "grid-cut");
  assert.equal(now("reading", "started"), "started"); assert.equal(now("detecting", "started"), "started");
  assert.equal(d.snapshot().events.filter(({ reason }) => reason === "started").length, 4, "the report still lists every look");
});
test("a reading says which type it was asked as, and only a type set by hand is doubted", () => {
  const sudoku = Array.from({ length: 17 }, (_, i) => value(4 * i, String((i % 9) + 1)));
  for (const [type, misfit] of [["sudoku", false], ["killersudoku", true], ["kenken", true], ["diagonallatinsquare", true], ["auto", false]]) {
    const r = readings(sudoku, type);
    assert.deepEqual([r.asked, r.misfit], [type, misfit], type);
  }
  // Three cages with their number are a cage puzzle's, though some of its clues were read in cells.
  const number = (cell) => ({ kind: "label", cell, text: "12", confidence: 95, x: 0, y: 0, w: 20, h: 20, cageLabel: true });
  for (const [cells, misfit] of [[[1], true], [[1, 21], true], [[1, 21, 41], false]]) assert.equal(readings([...sudoku, ...cells.map(number)], "kenken").misfit, misfit, `${cells.length} cage numbers`);
});

test("a page with black cells under a path that was set by hand is judged by its numbers", () => {
  const read = (numbers, type) => puzzleFromReadings({ entries: numbers.map((n, i) => value(2 * i, String(n))), black: Array.from({ length: 81 }, (_, i) => i > 60),
    meta: { rows: 9, cols: 9 }, mask: new Uint8Array(8100), width: 90, height: 90 }, type, 9, 9);
  const str8ts = Array.from({ length: 24 }, (_, i) => (i % 9) + 1), hidato = Array.from({ length: 24 }, (_, i) => 2 * i + 1);
  for (const [numbers, type, misfit] of [[str8ts, "hidato", true], [str8ts, "numbrix", true], [str8ts, "str8ts", false], [hidato, "hidato", false], [hidato, "numbrix", true]])
    assert.equal(read(numbers, type).misfit, misfit, `${numbers === hidato ? "a Hidato" : "a Str8ts"} as ${type}`);
  assert.equal(read(hidato, "auto").puzzle.type, "hidato", "Automatic goes by the black cells as before");
});
test("thick and thin borders without one mark in a cell are a cage puzzle's; Automatic says so instead of naming a box pattern", () => {
  const read = (entries, meta, type = "auto") => puzzleFromReadings({ entries, black: Array(36).fill(false), meta: { rows: 6, cols: 6, boxes: true, uneven: true, ...meta }, mask: new Uint8Array(3600), width: 60, height: 60 }, type, 6, 6);
  const cages = read([]);
  assert.equal(cages.cageLike, true); assert.deepEqual(cages.notes, [CAGE_LIKE]); assert.equal(clueless(cages.puzzle), true);
  // A mark in a cell, borders all alike, a type set by hand, or cages that were read: nothing of the kind.
  for (const [what, r] of [["a mark", read([value(4, "")])], ["a digit", read([value(4, "8")])], ["one thickness", read([], { uneven: false })], ["KenKen set", read([], {}, "kenken")],
    ["corner numbers", read([0, 9].map((cell) => ({ kind: "label", cell, text: "12", confidence: 90, x: 0, y: 0, w: 5, h: 5 })))]]) {
    assert.equal(r.cageLike, false, what); assert.equal(r.notes.includes(CAGE_LIKE), false, what);
  }
});
