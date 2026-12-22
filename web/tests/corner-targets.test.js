// The two sums in a Kakuro page's black cell (corner-targets.js): found whole
// wherever they stand on their side of the printed diagonal, and handed to the
// OCR without anything else of the cell.
import test from "node:test";
import assert from "node:assert/strict";
import { cornerTargets, targetPixels } from "../corner-targets.js";
import { prepareScan } from "../scan-analysis.js";
import { applyDigitVotes, digitSamples } from "../scanner.js";

const S = 100;
// Digits as 5 x 7 dots, three pixels a dot: "1" is a bar, the others a frame
// with a middle bar, enough for boxes.
const DOTS = { 1: ["..#..", ".##..", "..#..", "..#..", "..#..", "..#..", ".###."], 8: [".###.", "#...#", "#...#", ".###.", "#...#", "#...#", ".###."],
  2: [".###.", "#...#", "....#", "...#.", "..#..", ".#...", "#####"] };
function grid(cols, rows, level) {
  const w = cols * S, h = rows * S, g = new Uint8Array(w * h).fill(level);
  const put = (x, y, v) => { if (x >= 0 && y >= 0 && x < w && y < h) g[Math.round(y) * w + Math.round(x)] = v; };
  return { g, w, h, put,
    rect(x, y, rw, rh, v) { for (let yy = y; yy < y + rh; yy++) for (let xx = x; xx < x + rw; xx++) put(xx, yy, v); },
    // A black cell at (x, y) with its diagonal and the sums' text, each at its place in the cell.
    cell(x, y, { ground = 25, print = 240, line = true, numbers = [] } = {}) {
      this.rect(x, y, S, S, ground);
      if (line) for (let k = 0; k < S; k += 0.5) for (let t = -1; t <= 1; t++) put(x + k + t, y + k, print);
      for (const [text, tx, ty] of numbers)
        [...text].forEach((digit, n) => DOTS[digit].forEach((dots, r) => [...dots].forEach((dot, c) => {
          if (dot === "#") this.rect(x + tx + n * 18 + c * 3, y + ty + r * 3, 3, 3, print);
        })));
      return this;
    } };
}
const box = ({ kind, x, y, w, h, glyphCount }) => [kind, x, y, w, h, glyphCount];
const find = (page, x = 0, y = 0, options) => cornerTargets(page.g, page.w, page.h, { x, y, w: S, h: S }, options).map(box);

test("both sums are found whole, also where one fixed window for each cut them", () => {
  const page = grid(1, 1, 25).cell(0, 0, { numbers: [["12", 58, 14], ["28", 14, 64]] });
  assert.deepEqual(find(page), [["across", 61, 14, 30, 21, 2], ["down", 14, 64, 33, 21, 2]]);
  // As far right as the number across stands on some pages, and the one below it.
  const wide = grid(1, 1, 25).cell(0, 0, { numbers: [["22", 40, 6], ["88", 22, 72]] });
  assert.deepEqual(find(wide), [["across", 40, 6, 33, 21, 2], ["down", 22, 72, 33, 21, 2]]);
});
test("one sum alone is found on its side, and a blank black cell has none", () => {
  assert.deepEqual(find(grid(1, 1, 25).cell(0, 0, { numbers: [["8", 66, 12]] })), [["across", 66, 12, 15, 21, 1]]);
  assert.deepEqual(find(grid(1, 1, 25).cell(0, 0, { numbers: [["1", 20, 60]] })), [["down", 23, 60, 9, 21, 1]]);
  assert.deepEqual(find(grid(1, 1, 25).cell(0, 0)), []);
  assert.deepEqual(find(grid(1, 1, 25).cell(0, 0, { line: false })), []);
});
test("print that a photograph has greyed is found by its own contrast; texture is not print", () => {
  assert.deepEqual(find(grid(1, 1, 30).cell(0, 0, { ground: 30, print: 95, numbers: [["12", 58, 14], ["28", 14, 64]] })),
    [["across", 61, 14, 30, 21, 2], ["down", 14, 64, 33, 21, 2]]);
  assert.deepEqual(find(grid(1, 1, 30).cell(0, 0, { ground: 30, print: 60, numbers: [["12", 58, 14]] })), []);
});
test("a cell that is off by a tenth keeps its sums, and nothing of its neighbours", () => {
  // White cells to the right and below, black ones to the left and above: each
  // shows a strip where the cell's frame is off, with its line and its number.
  for (const [dx, dy] of [[9, 0], [-9, 0], [0, 9], [0, -9], [7, 7], [-6, 5]]) {
    // The print is grey, as on a photograph, the paper beside it white.
    const print = 105, page = grid(3, 3, 235).cell(0, 100, { print, numbers: [["88", 60, 14]] }).cell(100, 0, { print, numbers: [["22", 16, 70]] }).cell(100, 100, { print, numbers: [["12", 58, 14], ["28", 14, 64]] });
    assert.deepEqual(find(page, 100 + dx, 100 + dy), [["across", 161, 114, 30, 21, 2], ["down", 114, 164, 33, 21, 2]], `${dx}, ${dy}`);
  }
});
test("where the grid may be no Kakuro, only a printed diagonal makes a sum", () => {
  const plain = { line: false, numbers: [["8", 42, 38]] }; // a Str8ts numeral in the middle
  assert.deepEqual(find(grid(1, 1, 25).cell(0, 0, plain), 0, 0, { needLine: true }), []);
  assert.deepEqual(find(grid(1, 1, 25).cell(0, 0, { numbers: [["8", 66, 12]] }), 0, 0, { needLine: true }), [["across", 66, 12, 15, 21, 1]]);
  // A numeral with a slanted stroke of its own, which does not run through the cell.
  const slanted = grid(1, 1, 25).cell(0, 0, { line: false });
  for (let k = 36; k < 64; k += 0.5) for (let across = -2; across <= 2; across++) slanted.put(k + across, k, 240);
  slanted.rect(58, 36, 8, 14, 240);
  assert.deepEqual(find(slanted, 0, 0, { needLine: true }), []);
});
test("the OCR gets the number alone, dark on white, however close the line and the other sum are", () => {
  const page = grid(3, 3, 25).cell(S, S, { print: 120, numbers: [["8", 46, 20], ["8", 36, 56]] });
  // Also where the cell's frame is off, so that the line does not run where the cell's own diagonal does.
  for (const [dx, dy] of [[0, 0], [8, 0], [-8, 0], [0, 8]]) {
    const targets = cornerTargets(page.g, page.w, page.h, { x: S + dx, y: S + dy, w: S, h: S });
    assert.deepEqual(targets.map(({ kind }) => kind), ["across", "down"], `${dx}, ${dy}`);
    for (const target of targets) {
      const { values, w, h } = targetPixels(target, page.g, page.w);
      assert.ok(w <= target.w + 10 && h <= target.h + 10);
      assert.deepEqual([...new Set(values)].sort((a, b) => a - b), [0, 255], "black on white");
      // Its ink is the digit's: 17 dots of 3 x 3 pixels, less what the line's edge takes.
      const ink = values.filter((v) => v === 0).length;
      assert.ok(ink > 0.8 * 153 && ink <= 153, `${target.kind} at ${dx}, ${dy}: ${ink}`);
    }
    const grey = targetPixels(targets[0], page.g, page.w, true).values;
    assert.equal(Math.min(...grey), 0); assert.equal(Math.max(...grey), 255);
  }
});

function image(page) {
  const data = new Uint8ClampedArray(page.g.length * 4);
  page.g.forEach((level, i) => { data[4 * i] = data[4 * i + 1] = data[4 * i + 2] = level; data[4 * i + 3] = 255; });
  return { width: page.w, height: page.h, data };
}
test("a scan of a Kakuro board has one region for each printed sum", () => {
  const page = grid(3, 3, 240).cell(0, 0, { line: false }).cell(100, 0, { numbers: [["12", 14, 64]] }).cell(200, 0, { numbers: [["8", 18, 64]] })
    .cell(0, 100, { numbers: [["11", 56, 14]] }).cell(0, 200, { numbers: [["2", 66, 14]] });
  for (const type of ["kakuro", "auto"]) {
    const { entries, black } = prepareScan(image(page), type, 3, 3), sums = entries.filter((e) => ["across", "down"].includes(e.kind));
    assert.deepEqual(black.flatMap((is, i) => (is ? [i] : [])), [0, 1, 2, 3, 6]);
    assert.deepEqual(sums.map((e) => [e.kind, e.cell, e.glyphCount]), [["down", 1, 2], ["down", 2, 1], ["across", 3, 2], ["across", 6, 1]], type);
    assert.ok(sums.every((e) => e.invert && e.text === "" && e.side));
    assert.deepEqual(entries.slice(-sums.length), sums, "after the other regions, whose places in the atlas they do not change");
  }
  assert.ok(!prepareScan(image(page), "hidato", 3, 3).entries.some((e) => ["across", "down"].includes(e.kind)));
  // A Str8ts page's numbered black cells have no sums, whichever family it is taken for.
  const numbered = grid(3, 3, 240);
  for (const [x, y] of [[0, 0], [200, 100], [100, 200]]) numbered.cell(x, y, { line: false, numbers: [["8", 42, 38]] });
  const { entries } = prepareScan(image(numbered), "auto", 3, 3);
  assert.deepEqual(entries.filter((e) => e.invert).map((e) => [e.kind, e.cell]), [["blackvalue", 0], ["blackvalue", 5], ["blackvalue", 7]]);
});
test("a sum gets the two single readings that a digit gets, the grey one of its own crop", (t) => {
  const kept = [globalThis.document, globalThis.ImageData], drawn = [];
  t.after(() => { [globalThis.document, globalThis.ImageData] = kept; });
  globalThis.ImageData = class { constructor(data, width, height) { Object.assign(this, { data, width, height }); } };
  globalThis.document = { createElement: () => ({ getContext: () => ({ putImageData(image) { drawn.push(image); }, fillRect() {}, drawImage() {} }), toDataURL: () => "png" }) };
  const page = grid(1, 1, 25).cell(0, 0, { print: 120, numbers: [["12", 58, 14], ["8", 20, 60]] }),
    entries = cornerTargets(page.g, page.w, page.h, { x: 0, y: 0, w: S, h: S }),
    samples = digitSamples(entries, new Map(entries.map((entry, i) => [i, { width: entry.w + 10, height: entry.h + 10 }])), page.g, page.w, page.h, S, S, 1);
  assert.deepEqual(samples.map(({ index, kind, psm }) => [index, kind, psm]), [[0, "binary", "7"], [0, "gray", "7"], [1, "binary", "10"], [1, "gray", "10"]]);
  assert.equal(drawn.length, 2);
  for (const { data } of drawn) assert.deepEqual([Math.min(...data), Math.max(...data)], [0, 255], "its contrast is stretched, and the line is not in it");
});
test("a sum's single readings outvote the atlas, as a digit's do", () => {
  const entry = { kind: "across", cell: 0, text: "l2", confidence: 40, glyphCount: 2, side: {} };
  applyDigitVotes([entry], [{ index: 0, kind: "binary", text: "12", confidence: 91 }, { index: 0, kind: "gray", text: "12", confidence: 88 }]);
  assert.equal(entry.text, "12");
});
