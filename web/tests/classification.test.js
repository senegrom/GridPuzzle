import test from "node:test";
import assert from "node:assert/strict";
import { checkShape, classify, makePuzzle } from "../model.js";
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
