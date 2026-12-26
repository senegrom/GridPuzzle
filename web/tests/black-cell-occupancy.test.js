import test from "node:test";
import assert from "node:assert/strict";
import { detectBlackCells, normalizeScanContrast, prepareScan } from "../scan-analysis.js";
import { makePuzzle } from "../model.js";
import { Scanner } from "../scanner.js";

function shadedBoard(fade = 1) {
  const width = 300, height = 300, gray = new Uint8Array(width * height).fill(200);
  const fill = (x, y, w, h, value) => {
    for (let yy = y; yy < y + h; yy++)
      for (let xx = x; xx < x + w; xx++) gray[yy * width + xx] = value;
  };
  // A dark printed digit lowers this shaded cell's mean below the cutoff,
  // but most of the cell is paper, not structural black ink.
  fill(100, 100, 100, 100, 100);
  fill(140, 125, 20, 50, 0);
  // A real black cell can still contain a light printed digit.
  fill(200, 200, 100, 100, 50);
  fill(240, 225, 20, 50, 190);
  for (let i = 0; i < gray.length; i++)
    gray[i] = Math.round(255 - (255 - gray[i]) * fade);
  return { gray, width, height };
}

for (const fade of [1, 0.65, 0.35]) {
  test(`black occupancy distinguishes a shaded numbered cell at contrast ${fade}`, () => {
    const { gray, width, height } = shadedBoard(fade);
    const normalized = normalizeScanContrast(gray);
    const black = detectBlackCells(normalized.gray, width, height, 3, 3);
    assert.equal(black[4], false, "a low mean alone is not solid black evidence");
    assert.equal(black[8], true, "retain the numbered solid black cell");
    assert.deepEqual(black.flatMap((value, i) => value ? [i] : []), [8]);
  });
}

// A 9 x 9 page of 50 px cells between black lines, each cell's ground given.
function drawn(levels, numeral = null) {
  const size = 450, gray = new Uint8Array(size * size).fill(20);
  levels.forEach((level, i) => {
    const x0 = (i % 9) * 50 + 2, y0 = Math.floor(i / 9) * 50 + 2;
    for (let y = y0; y < y0 + 46; y++) for (let x = x0; x < x0 + 46; x++) gray[y * size + x] = level;
    if (numeral?.[i] !== undefined) for (let y = y0 + 10; y < y0 + 36; y++) for (let x = x0 + 19; x < x0 + 27; x++) gray[y * size + x] = numeral[i];
  });
  return gray;
}
function page(levels, { numeral = null, strict = false } = {}) {
  return detectBlackCells(drawn(levels, numeral), 450, 450, 9, 9, strict).flatMap((is, i) => (is ? [i] : []));
}
const paper = () => Array(81).fill(210);

test("paper in a deep shadow is no black cell: the shadow falls off, a black cell's edge does not", () => {
  // The bottom right corner of a newspaper page in the reader's own shadow.
  const levels = paper();
  for (let r = 5; r < 9; r++) for (let c = 5; c < 9; c++) levels[r * 9 + c] = 210 - 17 * (r - 4) - 17 * (c - 4);
  assert.ok(levels[80] < 105 && levels[80] < 0.48 * 210, "as dark, for the page, as a black cell");
  assert.deepEqual(page(levels), []);
  // Printed digits on that paper change nothing.
  assert.deepEqual(page(levels, { numeral: { 80: 15, 79: 15, 71: 15 } }), []);
});
test("black cells on such a page are found, in the shadow and out of it, and grey print is black", () => {
  const levels = paper();
  for (let r = 5; r < 9; r++) for (let c = 5; c < 9; c++) levels[r * 9 + c] = 210 - 17 * (r - 4) - 17 * (c - 4);
  for (const i of [10, 40]) levels[i] = 30;
  levels[70] = 20; // among paper of 74 to 142
  levels[4] = 88; // 0.42 of the paper beside it
  // The same grey among shaded cells: the paper two cells away tells.
  for (const i of [27, 28, 29, 36, 38, 45, 46, 47]) levels[i] = 150;
  levels[37] = 88;
  assert.deepEqual(page(levels, { numeral: { 40: 200, 70: 150 } }), [4, 10, 37, 40, 70]);
});
test("where the family is not known, paper in a hard shadow is no black cell: its lines are darker still", () => {
  // The phone's own shadow over two columns and the last row, its edge along the lines.
  const levels = paper();
  for (let i = 0; i < 81; i++) if (i % 9 > 6 || i > 71) levels[i] = 62;
  assert.equal(page(levels).length, 25, "for a chosen family with black cells they stay in question");
  assert.deepEqual(page(levels, { strict: true }), []);
  assert.deepEqual(page(levels, { strict: true, numeral: { 80: 15, 8: 10, 44: 20 } }), []);
  // Black cells, in that shadow and out of it, have no darker line around them.
  for (const i of [10, 40]) levels[i] = 34;
  levels[80] = levels[79] = 26;
  assert.deepEqual(page(levels, { strict: true, numeral: { 40: 200, 80: 70 } }), [10, 40, 79, 80]);
  // Automatic is the page whose family is not known; its clues in the shadow are read as any other's.
  const numeral = { 80: 210, 8: 10, 44: 15 }, gray = drawn(levels, numeral), data = new Uint8ClampedArray(gray.length * 4);
  gray.forEach((level, i) => data.set([level, level, level, 255], 4 * i));
  const scan = (type) => prepareScan({ width: 450, height: 450, data }, type, 9, 9), black = (type) => scan(type).black.flatMap((is, i) => (is ? [i] : []));
  assert.deepEqual(black("auto"), [10, 40, 79, 80]); assert.ok(black("hidato").length > 20);
  // Nor does that shadow speak against a type set by hand that has no black cells.
  for (const type of ["sudoku", "killersudoku", "latinsquare", "futoshiki"]) assert.deepEqual(black(type), [10, 40, 79, 80], type);
  assert.deepEqual([8, 44].map((cell) => scan("auto").entries.some((e) => e.kind === "value" && e.cell === cell)), [true, true]);
  // Once Automatic has named it a Str8ts, its clues are read again on the board's own black cells, and on others as before.
  const again = (known) => prepareScan({ width: 450, height: 450, data }, "str8ts", 9, 9, known).black.flatMap((is, i) => (is ? [i] : []));
  assert.deepEqual(again([10, 40, 79, 80]), [10, 40, 79, 80]);
  assert.deepEqual(again(black("str8ts")), black("str8ts"));
  assert.deepEqual(again([10, 40]), black("str8ts"), "a layout that neither rule finds changes nothing");
  // The price: grey cells between black lines count for a chosen family alone.
  const grey = paper(); grey[40] = 80;
  assert.deepEqual(page(grey), [40]); assert.deepEqual(page(grey, { strict: true }), []);
});
test("a block of black cells is black to its innermost one", () => {
  const levels = paper(), block = [];
  for (let r = 0; r < 5; r++) for (let c = 0; c < 5; c++) { levels[r * 9 + c] = 25 + 2 * c; block.push(r * 9 + c); }
  assert.deepEqual(page(levels), block);
  // It vouches for cells up to one and a half times and five levels lighter.
  const inner = (block, at) => { const board = paper(); for (let r = 0; r < 5; r++) for (let c = 0; c < 5; c++) board[r * 9 + c] = block; board[20] = at; return page(board).includes(20); };
  assert.equal(inner(40, 65), true); assert.equal(inner(40, 66), false);
  assert.equal(inner(4, 11), true); assert.equal(inner(4, 12), false);
  // And not for shadowed paper beside it.
  for (const i of [45, 46, 47]) levels[i] = 95;
  assert.deepEqual(page(levels), block);
});
test("every targeted read is told the board's own black cells, and a full read of none", async () => {
  const scanner = new Scanner(), asked = [], enough = Error("enough");
  scanner.geometry = async (op, task) => { asked.push([op, task.type, task.known]); throw enough; };
  const canvas = { width: 9, height: 9, getContext: () => ({ getImageData: (x, y, w, h) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }) }) },
    str8ts = { ...makePuzzle("str8ts", 4), black: [9, 2] }, hidato = makePuzzle("hidato", 4);
  hidato.cells[3] = hidato.cells[12] = "#";
  for (const puzzle of [str8ts, hidato, makePuzzle("sudoku", 4)]) await assert.rejects(scanner.readCells(canvas, [], { puzzle }, [0]), enough);
  await assert.rejects(scanner.read(canvas, [], "str8ts", 4, 4), enough);
  assert.deepEqual(asked, [["prepare", "str8ts", [2, 9]], ["prepare", "hidato", [3, 12]], ["prepare", "sudoku", []], ["prepare", "str8ts", undefined]]);
});
