import test from "node:test";
import assert from "node:assert/strict";
import { detectBlackCells, normalizeScanContrast } from "../scan-analysis.js";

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
function page(levels, { numeral = null } = {}) {
  const size = 450, gray = new Uint8Array(size * size).fill(20);
  levels.forEach((level, i) => {
    const x0 = (i % 9) * 50 + 2, y0 = Math.floor(i / 9) * 50 + 2;
    for (let y = y0; y < y0 + 46; y++) for (let x = x0; x < x0 + 46; x++) gray[y * size + x] = level;
    if (numeral?.[i] !== undefined) for (let y = y0 + 10; y < y0 + 36; y++) for (let x = x0 + 19; x < x0 + 27; x++) gray[y * size + x] = numeral[i];
  });
  return detectBlackCells(gray, size, size, 9, 9).flatMap((is, i) => (is ? [i] : []));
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
test("a block of black cells is black to its innermost one", () => {
  const levels = paper(), block = [];
  for (let r = 0; r < 5; r++) for (let c = 0; c < 5; c++) { levels[r * 9 + c] = 25 + 2 * c; block.push(r * 9 + c); }
  assert.deepEqual(page(levels), block);
  // It vouches for cells as dark as it is, not for shadowed paper beside it.
  for (const i of [45, 46, 47]) levels[i] = 95;
  assert.deepEqual(page(levels), block);
});
