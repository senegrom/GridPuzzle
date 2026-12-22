import test from "node:test";
import assert from "node:assert/strict";
import { checkShape, classify, makePuzzle } from "../model.js";
import { puzzleFromReadings } from "../scanner.js";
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
    assert.equal(type({ boxes, values: digits(33), labels: 14 }), "sudoku", "corner notes beside many digits");
    assert.equal(type({ boxes, values: digits(26, 11) }), "sudoku", "42 % of the numbers misread");
    assert.equal(type({ boxes, values: digits(37, 1), signs: 7, signMarks: 30, labels: 10 }), "sudoku");
  }
  assert.equal(type({ boxes: true, values: digits(4), signs: 9 }), "sudoku", "a Futoshiki prints no box lines");
});
test("the families are still named by what their pages hold", () => {
  const board = (rows, evidence) => classify({ rows, cols: rows, ...evidence }).type, few = (n) => digits(n).slice(0, 25);
  assert.equal(board(5, { values: few(4), signs: 9, signMarks: 9 }), "futoshiki");
  assert.equal(board(5, { values: few(4), signs: 18, signMarks: 20 }), "futoshiki", "one sign in ten may be smudged");
  assert.equal(board(9, { values: digits(24), signs: 7, signMarks: 7 }), "futoshiki", "more than one sign to four digits");
  assert.equal(board(9, { values: digits(28), signs: 7, signMarks: 7 }), "sudoku");
  assert.equal(board(9, { values: digits(3), labels: 25, boxes: true }), "killersudoku");
  assert.equal(board(6, { values: [], labels: 12, operators: 9 }), "kenken");
  assert.equal(board(9, { values: digits(26, 14) }), "numbrix", "over half of its numbers are beyond nine");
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
