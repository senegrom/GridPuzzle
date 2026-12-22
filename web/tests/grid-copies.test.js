import test, { after } from "node:test";
import assert from "node:assert/strict";
import { findGrid } from "../geometry.js";

// A page that bends in the hand: its upright lines bow by `bend` pixels in the
// middle.
function bowed(bend, { cells = 9, thin = 1, thick = 3, margin = 51 } = {}) {
  const size = 640, span = size - 2 * margin, data = new Uint8ClampedArray(size * size * 4).fill(235);
  const bow = (t) => bend * Math.sin(Math.PI * t), ink = (x, y) => {
    const at = 4 * (Math.round(y) * size + Math.round(x)); data.fill(40, at, at + 3);
  };
  for (let i = 3; i < data.length; i += 4) data[i] = 255;
  for (let k = 0; k <= cells; k++) for (let d = 0; d < (k % 3 ? thin : thick); d++) for (let t = 0; t <= span; t++) {
    ink(margin + (k * span) / cells + bow(t / span) + d, margin + t);
    ink(margin + t + bow(k / cells), margin + (k * span) / cells + d);
  }
  return { width: size, height: size, data };
}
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
test("a grid found at full size is not looked for again", () => {
  for (const bend of [0, 6]) assert.deepEqual(findGrid(bowed(bend)), findGrid(bowed(bend), { copies: false }), `bend ${bend}`);
});
test("a copy counts only where it finds the size asked for, or the usual one", () => {
  const page = bowed(12, { cells: 6 });
  assert.deepEqual(said(findGrid(page)), [6, 0, 0.45], "nobody asked for 6 x 6");
  assert.deepEqual(said(findGrid(page, { rows: 6, cols: 6 })), [6, 6, 0.7]);
  assert.deepEqual(said(findGrid(page, { rows: 6, cols: 9 })), [6, 0, 0.45]);
  assert.deepEqual(said(findGrid(bowed(14), { rows: 6, cols: 6 })), [9, 9, 0.7], "9 x 9 is the usual size, whatever the last photograph left in the controls");
});
test("a live frame gets no second try", () => {
  assert.deepEqual(said(findGrid(bowed(14), { thorough: false, rows: 9, cols: 9 })), [9, 0, 0.45]);
});
test("the worker hands over the size asked for", async () => {
  const posted = [], previous = globalThis.self;
  globalThis.self = { postMessage: (message) => posted.push(message) };
  after(() => { if (previous === undefined) delete globalThis.self; else globalThis.self = previous; });
  await import("../geometry-worker.js");
  const detect = (options) => { globalThis.self.onmessage({ data: { op: "detect", image: bowed(12, { cells: 6 }), ...options } }); return said(posted.at(-1).result); };
  assert.deepEqual(detect({ rows: 6, cols: 6 }), [6, 6, 0.7]);
  assert.deepEqual(detect({ rows: null, cols: null }), [6, 0, 0.45]);
  assert.deepEqual(detect({ thorough: false, rows: 6, cols: 6 }), [6, 0, 0.45]);
});
