import test, { after } from "node:test";
import assert from "node:assert/strict";
import { findGrid } from "../geometry.js";

// A page that bends in the hand: its upright lines bow by `bend` pixels in the
// middle. Every `box`-th line is thick, or the border alone.
function bowed(bend, { cells = 9, rows = cells, cols = cells, thin = 1, thick = 3, margin = 51, width = 640, height = 640, box = 3 } = {}) {
  const across = width - 2 * margin, down = height - 2 * margin, data = new Uint8ClampedArray(width * height * 4).fill(235);
  const bow = (t) => bend * Math.sin(Math.PI * t), stroke = (k, n) => (k % (box ?? n) ? thin : thick), ink = (x, y) => {
    const at = 4 * (Math.round(y) * width + Math.round(x)); data.fill(40, at, at + 3);
  };
  for (let i = 3; i < data.length; i += 4) data[i] = 255;
  for (let k = 0; k <= cols; k++) for (let d = 0; d < stroke(k, cols); d++) for (let t = 0; t <= down; t++)
    ink(margin + (k * across) / cols + bow(t / down) + d, margin + t);
  for (let k = 0; k <= rows; k++) for (let d = 0; d < stroke(k, rows); d++) for (let t = 0; t <= across; t++)
    ink(margin + t + bow(k / rows), margin + (k * down) / rows + d);
  return { width, height, data };
}
const posted = [], previous = globalThis.self;
globalThis.self = { postMessage: (message) => posted.push(message) };
after(() => { if (previous === undefined) delete globalThis.self; else globalThis.self = previous; });
await import("../geometry-worker.js");
const worker = globalThis.self, detect = (options) => { worker.onmessage({ data: { op: "detect", ...options } }); return posted.at(-1).result; };
const said = ({ rows, cols, confidence }) => [rows, cols, confidence];

test("a bent page's grid is proposed from a smaller copy where full size shows one axis only", () => {
  // The last one shows on the copy of half the size alone, the first on the smallest alone.
  for (const [bend, margin, lines] of [[14, 51, {}], [14, 51, { thin: 2, thick: 4 }], [15, 48, { thin: 2 }]]) {
    const page = bowed(bend, { ...lines, margin }), far = 640 - margin;
    assert.deepEqual(said(findGrid(page, { copies: false })), [9, 0, 0.45]);
    const found = findGrid(page);
    // Under 0.8: the app asks to check the corners, and a Read marks every cell.
    assert.deepEqual(said(found), [9, 9, 0.7]);
    // In the photograph's own pixels, no farther off than the page bends.
    [[margin, margin], [far, margin], [far, far], [margin, far]].forEach(([x, y], i) => assert.ok(Math.hypot(x - found.corners[i].x, y - found.corners[i].y) <= 20, `corner ${i}: ${JSON.stringify(found.corners[i])}`));
  }
});
test("a grid that is not square, on a page that is not square, keeps its rows, its columns and its foot", () => {
  // 460 x 700 pixels, 9 rows of 6 cells: no width may stand in for a height, no row count for a column count.
  const page = bowed(10, { rows: 9, cols: 6, width: 460, height: 700, margin: 40, box: null }), found = findGrid(page, { rows: 9, cols: 6 });
  assert.deepEqual(said(found), [9, 6, 0.7]);
  [[40, 40], [420, 40], [420, 660], [40, 660]].forEach(([x, y], i) => assert.ok(Math.hypot(x - found.corners[i].x, y - found.corners[i].y) <= 20, `corner ${i}: ${JSON.stringify(found.corners[i])}`));
  assert.deepEqual(said(findGrid(page, { rows: 6, cols: 9 })), [9, 0, 0.45]);
  assert.deepEqual(said(detect({ image: page, rows: 9, cols: 6 })), [9, 6, 0.7], "and so does the worker");
});
test("a grid found at full size is not looked for again", () => {
  for (const bend of [0, 6]) assert.deepEqual(findGrid(bowed(bend)), findGrid(bowed(bend), { copies: false }), `bend ${bend}`);
});
test("a copy counts only where it finds the size asked for, or the usual one", () => {
  const page = bowed(12, { cells: 6 });
  assert.deepEqual(said(findGrid(page)), [6, 0, 0.45], "nobody asked for 6 x 6");
  assert.deepEqual(said(findGrid(page, { rows: 6, cols: 6 })), [6, 6, 0.7]);
  for (const [rows, cols] of [[6, 9], [9, 6]]) assert.deepEqual(said(findGrid(page, { rows, cols })), [6, 0, 0.45]);
  assert.deepEqual(said(findGrid(bowed(14), { rows: 6, cols: 6 })), [9, 9, 0.7], "9 x 9 is the usual size, whatever the last photograph left in the controls");
});
test("a live frame gets no smaller copies, and its closer look none either", () => {
  const image = bowed(14);
  assert.deepEqual(said(findGrid(image, { thorough: false, rows: 9, cols: 9 })), [9, 0, 0.45]);
  assert.deepEqual(said(detect({ image, judged: bowed(14), thorough: true, rows: 9, cols: 9 })), [9, 0, 0.45], "what they propose is under the live camera's bar");
  assert.deepEqual(said(detect({ image, thorough: true, rows: 9, cols: 9 })), [9, 9, 0.7], "as a photograph gets them");
});
test("the worker hands over the size asked for, and measures no quality of a photograph's crop without a grid", () => {
  const image = bowed(12, { cells: 6 });
  assert.deepEqual(said(detect({ image, rows: 6, cols: 6 })), [6, 6, 0.7]);
  assert.deepEqual(said(detect({ image, rows: null, cols: null })), [6, 0, 0.45]);
  assert.deepEqual(said(detect({ image, thorough: false, rows: 6, cols: 6 })), [6, 0, 0.45]);
  const quality = (options) => detect({ image, ...options }).quality;
  assert.equal(quality({ rows: 9, cols: 9 }), null);
  assert.ok(quality({ rows: 6, cols: 6 }), "a proposed grid has one");
  assert.ok(quality({ thorough: false, rows: 9, cols: 9 }), "a live frame is judged at the size of the controls");
});
