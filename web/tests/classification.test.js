import test from "node:test";
import assert from "node:assert/strict";
import { checkShape, classify, clueless, makePuzzle, misfit } from "../model.js";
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
// A Hidato and a Numbrix as printed (janko-hidato-372, numbrix-004): cell and number.
const HIDATO = { 7: 36, 8: 30, 10: 9, 13: 17, 14: 29, 17: 10, 22: 3, 30: 20, 33: 1 },
  NUMBRIX = { 0: 25, 4: 21, 5: 6, 6: 7, 7: 10, 14: 19, 16: 1, 17: 14, 19: 18, 24: 17 };
test("a Hidato without black cells is told from a Numbrix by its numbers", () => {
  const path = (clues, side, changed = {}) => { const values = Array(side * side).fill(null); for (const [cell, n] of Object.entries({ ...clues, ...changed })) values[cell] = n; return classify({ rows: side, cols: side, values }).type; };
  // Without diagonal steps row + column + number is even at every clue, or odd at every one.
  assert.equal(path(HIDATO, 6), "hidato"); assert.equal(path(NUMBRIX, 5), "numbrix");
  // A number misread as its neighbour stands on the other side: two of ten do not make a Hidato, three do.
  assert.equal(path(NUMBRIX, 5, { 4: 22, 14: 18 }), "numbrix");
  assert.equal(path(NUMBRIX, 5, { 4: 22, 14: 18, 24: 16 }), "hidato");
  // Two of six are more than a quarter, but no more than two misread numbers.
  assert.equal(classify({ rows: 5, cols: 5, values: [25, null, null, null, 22, 6, null, 10, null, null, null, null, null, null, 18, null, null, null, null, null, null, null, null, null, 17] }).type, "numbrix");
  // Three on the other side are too few among more than twelve clues.
  const many = Object.fromEntries(Array.from({ length: 13 }, (_, i) => [i, 40 + 2 * (i % 9) + (Math.floor(i / 9) + i % 9) % 2 + (i < 3 ? 1 : 0)]));
  assert.equal(path(many, 9), "numbrix"); delete many[12]; assert.equal(path(many, 9), "hidato");
  assert.equal(classify({ rows: 6, cols: 6, values: [7, 9, 12], black: 4 }).type, "hidato", "black cells are a Hidato's");
});
// The page under a type set by hand (what is read in its cells, and what classify makes of it).
const page = (rows, evidence) => ({ ...evidence, suggested: classify({ rows, cols: rows, ...evidence }).type });
const doubted = (type, { suggested, ...evidence }) => misfit(type, suggested, evidence);
const boxed = page(9, { values: digits(28), boxes: true }), plain = page(9, { values: digits(28) }), path = page(9, { values: digits(20, 15) }), blocked = page(9, { values: digits(20), black: 20, blackNumbers: 5 });
test("a page that does not fit the type set by hand is doubted", () => {
  // A plain Sudoku with yesterday's type still in the list.
  for (const type of ["killersudoku", "kenken", "hidato", "numbrix", "kakuro", "slitherlink", "str8ts", "futoshiki"]) for (const found of [boxed, plain]) assert.equal(doubted(type, found), true, type);
  for (const type of ["latinsquare", "diagonallatinsquare", "pandiagonallatinsquare"]) assert.equal(doubted(type, boxed), true, `a page with boxes as ${type}`);
  assert.equal(doubted("sudoku", page(9, { values: digits(20), black: 20 })), true, "black cells in a Sudoku");
  assert.equal(doubted("sudoku", path), true); assert.equal(doubted("slitherlink", path), true); assert.equal(doubted("kakuro", blocked), true, "digits and no sums");
});
test("black cells are none of a Numbrix's, and a path whose numbers come twice is none", () => {
  assert.equal(doubted("numbrix", page(9, { values: digits(20, 15), black: 12 })), true);
  assert.equal(doubted("hidato", page(9, { values: digits(20, 15), black: 12 })), false);
});
test("a Futoshiki is told by three signs, whatever else was missed, but not beside a Sudoku's box lines", () => {
  const signs = (n, boxes = false) => page(5, { values: digits(8).slice(0, 25), signs: n, signMarks: n + 4, boxes });
  assert.equal(doubted("futoshiki", signs(14)), false); assert.equal(doubted("futoshiki", signs(3)), false);
  assert.equal(doubted("futoshiki", signs(2)), true); assert.equal(doubted("futoshiki", signs(3, true)), true);
});
test("a page under its own type, or under one printed alike, is not doubted", () => {
  for (const [type, found] of [["sudoku", boxed], ["sudoku", plain], ["latinsquare", plain], ["diagonallatinsquare", plain], ["hidato", path], ["numbrix", path], ["str8ts", blocked],
    ["futoshiki", page(5, { values: digits(6).slice(0, 25), signs: 9, signMarks: 9 })], ["slitherlink", page(8, { values: [0, 1, 2, 3, 3, 2, 2, 1, 1, 0], dots: true })], ["kakuro", page(9, { black: 40, triangles: 30 })],
    ["killersudoku", page(6, { labels: 14 })], ["kenken", page(6, { labels: 14, operators: 9 })], ["auto", boxed], ["auto", path]]) assert.equal(doubted(type, found), false, type);
});
test("a type is doubted only where at least three digits were read in the cells", () => {
  // A KenKen a little out of focus: its cages are found, no clue is read, its thick borders pass for boxes.
  // Automatic detection, which the line would send to, hardly ever names it.
  for (const type of ["kenken", "killersudoku"]) assert.equal(doubted(type, page(6, { boxes: true })), false, type);
  for (const type of ["kenken", "killersudoku", "hidato", "kakuro", "futoshiki", "slitherlink", "str8ts", "latinsquare"]) {
    assert.equal(doubted(type, page(9, { values: [], boxes: true })), false, `${type}: nothing read says nothing`);
    assert.equal(doubted(type, page(9, { values: [7, 7], boxes: true })), false, `${type}: two digits`);
    assert.equal(doubted(type, page(9, { values: [7, 7, 6], boxes: true })), true, `${type}: three`);
  }
});
test("a cage type is not doubted for a few digits, nor where three cages have their number", () => {
  // Another one (janko-kenken-168) of whose borders none was found: three of its numbers in 49 cells.
  const sparse = (count) => page(7, { values: digits(count).slice(0, 49) });
  for (const type of ["kenken", "killersudoku"]) { assert.equal(doubted(type, sparse(3)), false, type); assert.equal(doubted(type, sparse(4)), false, type); assert.equal(doubted(type, sparse(5)), true, type); }
  assert.equal(doubted("futoshiki", sparse(3)), true, "three are enough for the others");
  // A soft KenKen (janko-kenken-130): cages lost to their neighbours put eight clues into cells, beside the numbers of nine cages.
  const mixed = (labels, count = 9) => page(8, { values: digits(count).slice(0, 64), labels, boxes: true });
  for (const type of ["kenken", "killersudoku"]) {
    assert.equal(doubted(type, mixed(9)), false, type); assert.equal(doubted(type, mixed(3)), false, type);
    // A plain Sudoku shows one at most: the top of a digit where a cage's number would stand.
    assert.equal(doubted(type, mixed(1, 28)), true, type); assert.equal(doubted(type, mixed(2, 28)), true, type);
  }
});
test("a small path and a Slitherlink printed with lines are read under their type without doubt", () => {
  // Most numbers of a 4 x 4 path can be small, but none comes twice, as a Sudoku's do.
  assert.equal(doubted("hidato", page(4, { values: [1, 4, 3, 16, 2] })), false);
  assert.equal(doubted("numbrix", page(4, { values: [1, 4, 3, 4, 2] })), true);
  assert.equal(doubted("slitherlink", page(8, { values: [0, 1, 2, 3, 3, 2, 2, 1] })), false, "lines, but no digit above four");
  assert.equal(doubted("slitherlink", page(8, { values: [0, 1, 2, 3, 3, 2, 2, 7] })), false, "one digit misread");
});
test("a board holds no clue when it has no digit, sum, sign or cage number", () => {
  const board = (type, change = {}) => clueless({ ...makePuzzle(type, 4), ...change }), cells = Array(16).fill(null);
  assert.equal(board("sudoku"), true); assert.equal(board("kakuro", { cells: ["#", ...cells.slice(1)] }), true, "black cells alone");
  assert.equal(board("kenken", { cages: [{ cells: [0, 1], target: null, op: "+" }] }), true, "a cage without its number");
  assert.equal(board("kenken", { cages: [{ cells: [0], target: null }, { cells: [1], target: 3, op: "=" }] }), false);
  assert.equal(board("sudoku", { cells: [4, ...cells.slice(1)] }), false); assert.equal(board("slitherlink", { cells: [0, ...cells.slice(1)] }), false, "a zero is a clue");
  assert.equal(board("kakuro", { cells: ["#", ...cells.slice(1)], clues: [{ cell: 0, across: 9 }] }), false); assert.equal(board("futoshiki", { inequalities: [{ less: 0, greater: 1 }] }), false);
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
