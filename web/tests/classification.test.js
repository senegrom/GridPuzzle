import test from "node:test";
import assert from "node:assert/strict";
import { checkShape, classify, makePuzzle } from "../model.js";
import { puzzleFromReadings } from "../scanner.js";
import { prepareScan } from "../scan-analysis.js";
test("Clear box geometry wins over an out-of-range OCR transcription", () => {
  assert.equal(
    classify({ rows: 9, cols: 9, boxes: true, values: [1, 38, 9] }).type,
    "sudoku",
  );
});
test("Structural cage and blocked-cell cues still override box geometry", () => {
  assert.equal(
    classify({ rows: 9, cols: 9, boxes: true, labels: 4 }).type,
    "killersudoku",
  );
  assert.equal(
    classify({ rows: 9, cols: 9, boxes: true, black: 4 }).type,
    "hidato",
  );
});

test("multiple centered black digits distinguish Str8ts from a stray Kakuro read", () => {
  assert.equal(
    classify({ rows: 9, cols: 9, black: 22, blackNumbers: 4, triangles: 1 }).type,
    "str8ts",
  );
  assert.equal(
    classify({ rows: 9, cols: 9, black: 22, blackNumbers: 1, triangles: 4 }).type,
    "kakuro",
  );
});

test("a grid that is not square is never proposed as a family of square ones", () => {
  // One stray sign, or two labels, made the whole Read fail with "This type
  // needs a square grid.", though the user had chosen no type.
  for (const evidence of [{ signs: 1 }, { labels: 2 }, { labels: 3, operators: 1 }, { signs: 4, labels: 5, black: 9, triangles: 3 }, { boxes: true }, { values: [3] }])
    for (let rows = 2; rows <= 25; rows++) for (let cols = 2; cols <= 25; cols++) {
      const { type } = classify({ rows, cols, ...evidence });
      assert.doesNotThrow(() => checkShape(makePuzzle(type, rows, cols)), `${rows} x ${cols} ${JSON.stringify(evidence)}`);
    }
  assert.equal(classify({ rows: 10, cols: 8, signs: 2 }).type, "numbrix");
  assert.equal(classify({ rows: 12, cols: 20, signs: 1, black: 40, triangles: 30 }).type, "kakuro");
  assert.equal(classify({ rows: 5, cols: 5, signs: 1 }).type, "futoshiki");
});

// The evidence of real pages, as Automatic had it from them (December 2026).
const digits = (count, beyond = 0) => Array.from({ length: 81 }, (_, i) => (i < beyond ? 45 + i : i < count ? (i % 9) + 1 : null));
test("a few stray marks do not make a Sudoku another family", () => {
  const type = (evidence) => classify({ rows: 9, cols: 9, ...evidence }).type;
  // Player's notes: strokes between the cells, some of a sign's shape; digits
  // in the corners; and two digits read as one number.
  for (const boxes of [true, false]) {
    assert.equal(type({ boxes, values: digits(36), signs: 1 }), "sudoku", "one mark, however well shaped");
    assert.equal(type({ boxes, values: digits(24), signs: 22, signMarks: 50 }), "sudoku", "half of the marks are no signs");
    assert.equal(type({ boxes, values: digits(33), labels: 18 }), "sudoku", "corner notes beside many digits");
    assert.equal(type({ boxes, values: digits(26, 11) }), "sudoku", "42 % of the numbers misread");
    assert.equal(type({ boxes, values: digits(37, 1), signs: 7, signMarks: 30, labels: 10 }), "sudoku");
  }
  assert.equal(type({ boxes: true, values: digits(4), signs: 9 }), "sudoku", "a Futoshiki prints no box lines");
});
test("the families are still named by what their pages hold", () => {
  const board = (rows, evidence) => classify({ rows, cols: rows, ...evidence }).type, few = (n) => digits(n).slice(0, 25);
  assert.equal(board(5, { values: few(4), signs: 9, signMarks: 9 }), "futoshiki");
  assert.equal(board(5, { values: few(4), signs: 18, signMarks: 20 }), "futoshiki", "one sign in ten may be smudged");
  assert.equal(board(5, { values: few(4), signs: 7, signMarks: 8 }), "futoshiki", "and one mark on any page");
  assert.equal(board(5, { values: few(4), signs: 7, signMarks: 9 }), "sudoku");
  assert.equal(board(9, { values: digits(41), signs: 7 }), "futoshiki", "more than one sign to six digits");
  assert.equal(board(9, { values: digits(42), signs: 7 }), "sudoku");
  assert.equal(board(6, { values: few(8), signs: 12, uneven: true }), "sudoku", "a thick border with a clue beside it looks like a sign");
  assert.equal(board(9, { values: digits(3), labels: 25, boxes: true }), "killersudoku");
  assert.equal(board(6, { values: [], labels: 12, operators: 9 }), "kenken");
  assert.equal(board(6, { values: few(6), labels: 7 }), "killersudoku", "more clues in the corners than digits in the cells");
  assert.equal(board(6, { values: few(7), labels: 7 }), "sudoku");
  assert.equal(board(9, { values: digits(26, 14) }), "numbrix", "over half of its numbers are beyond nine");
  assert.equal(board(9, { values: digits(15, 12), signs: 3 }), "numbrix", "with three stray marks too");
  assert.equal(board(9, { values: digits(0) }), "sudoku", "nothing read says nothing");
});
test("a sign counts by its shape, not by what the OCR read between two cells", () => {
  const value = (cell) => ({ kind: "value", cell, text: String((cell % 4) + 1), confidence: 95, x: 0, y: 0, w: 20, h: 40 }),
    mark = (cell, more) => ({ kind: "hsign", cell, other: cell + 1, text: "", confidence: 0, x: 0, y: 0, w: 10, h: 10, ...more }),
    read = (entries) => puzzleFromReadings({ entries, black: Array(16).fill(false), meta: { rows: 4, cols: 4, boxes: false }, mask: new Uint8Array(1600), width: 40, height: 40 }, "auto", 4, 4).puzzle;
  assert.equal(read([value(0), value(5), mark(1, { text: "<" }), mark(9, { text: ">" })]).type, "sudoku");
  const signs = read([value(0), mark(1, { chevron: "<" }), mark(9, { chevron: ">" }), mark(13, { chevron: ">" })]);
  assert.equal(signs.type, "futoshiki"); assert.equal(signs.inequalities.length, 3);
});

// A 5 x 5 board of 100 px cells with thin lines, signs between some cells, and
// what a photograph adds: specks beside the lines.
function futoshiki({ specks = false, borders = 0, line = 2, ink = 90, ground = 0, borderInk = 20 } = {}) {
  const size = 500, data = new Uint8ClampedArray(size * size * 4).fill(255);
  const rect = (x, y, w, h, v) => { for (let yy = y; yy < y + h; yy++) for (let xx = x; xx < x + w; xx++) if (xx >= 0 && yy >= 0 && xx < size && yy < size) data.set([v, v, v, 255], 4 * (yy * size + xx)); };
  rect(0, 0, size, size, 240);
  for (let i = 0; i <= 5; i++) { rect(i * 100 - line / 2, 0, line, size, ink); rect(0, i * 100 - line / 2, size, line, ink); }
  // A sign between two cells, 20 px wide and high, its apex to the left or the right one.
  const sign = (column, row, less) => { rect(column * 100 - ground / 2, row * 100 + 50 - ground / 2, ground, ground, 240); for (let k = 0; k < 20; k++) for (const side of [-1, 1]) rect(column * 100 - 10 + (less ? k : 19 - k), row * 100 + 50 + side * Math.round(k / 2), 2, 3, 20); };
  for (const [column, row, less] of [[1, 0, true], [3, 0, false], [2, 1, true], [4, 2, true], [1, 3, false], [3, 4, true]]) sign(column, row, less);
  if (specks) for (let i = 1; i < 5; i++) for (let j = 0; j < 5; j++) { rect(i * 100 + 13, j * 100 + 40 + 3 * i, 3, 3, 60); rect(j * 100 + 44, i * 100 - 16, 3, 3, 60); }
  for (let k = 0; k < borders; k++) rect(100 * k - 1, 396, 102, 9, borderInk);
  return prepareScan({ width: size, height: size, data }, "auto", 5, 5);
}
const marks = ({ entries }) => entries.filter((e) => ["hsign", "vsign"].includes(e.kind));
test("specks of the paper beside a grid line are no marks between two cells", () => {
  for (const specks of [false, true]) {
    const found = marks(futoshiki({ specks }));
    assert.deepEqual(found.map((e) => [e.kind, e.cell, e.chevron]), [["hsign", 0, "<"], ["hsign", 2, ">"], ["hsign", 6, "<"], ["hsign", 13, "<"], ["hsign", 15, ">"], ["hsign", 22, "<"]], `specks ${specks}`);
  }
});
test("a page with some thick cell edges is no Futoshiki, and one whose lines are all thick is", () => {
  const type = (scan) => puzzleFromReadings({ ...scan, width: 500, height: 500 }, "auto", 5, 5).puzzle.type;
  assert.equal(futoshiki().meta.uneven, false); assert.equal(type(futoshiki({ specks: true })), "futoshiki");
  assert.equal(futoshiki({ borders: 1 }).meta.uneven, false, "one alone is a flaw of the print");
  assert.equal(futoshiki({ borders: 3 }).meta.uneven, true); assert.notEqual(type(futoshiki({ borders: 3 })), "futoshiki");
  assert.equal(futoshiki({ borders: 3, borderInk: 110 }).meta.uneven, false, "grey edges are none of a cage's");
  // Thick lines throughout, the signs over them or on a ground of their own that hides the line.
  for (const ground of [0, 40]) for (const line of [6, 8]) {
    const page = futoshiki({ line, ink: 20, ground });
    assert.deepEqual([page.meta.uneven, type(page)], [false, "futoshiki"], `lines of ${line}, ground ${ground}`);
  }
});
