import test, { after } from "node:test";
import assert from "node:assert/strict";

// The worker module installs self.onmessage; each request gets exactly one
// reply, { result } with its pixel buffers transferred or { error }.
const posted = [], previousSelf = globalThis.self;
globalThis.self = { postMessage: (message, transfer = []) => posted.push({ message, transfer }) };
after(() => { if (previousSelf === undefined) delete globalThis.self; else globalThis.self = previousSelf; });
await import("../geometry-worker.js");
const worker = globalThis.self;
function send(data) {
  posted.length = 0; worker.onmessage({ data });
  assert.equal(posted.length, 1, "exactly one reply per request");
  return posted[0];
}
function board(size = 360, cells = 4, margin = 40) {
  const data = new Uint8ClampedArray(size * size * 4).fill(255), step = (size - 2 * margin) / cells;
  const paint = (x, y, w, h) => {
    for (let yy = y; yy < y + h; yy++) for (let xx = x; xx < x + w; xx++) data.fill(0, 4 * (yy * size + xx), 4 * (yy * size + xx) + 3);
  };
  for (let i = 0; i <= cells; i++) {
    const at = Math.round(margin + i * step);
    paint(at - 1, margin - 1, 3, size - 2 * margin + 3); paint(margin - 1, at - 1, size - 2 * margin + 3, 3);
  }
  return { width: size, height: size, data };
}
const corners = [{ x: 40, y: 40 }, { x: 320, y: 40 }, { x: 320, y: 320 }, { x: 40, y: 320 }];

test("detect replies with corners inside the image, sharpness and quality, and transfers nothing", () => {
  const { message, transfer } = send({ op: "detect", image: board(), thorough: false, rows: 4, cols: 4 });
  assert.equal(message.error, undefined);
  const { result } = message;
  assert.ok(result.confidence >= .8, `a plain grid is found (confidence ${result.confidence})`);
  assert.equal(result.corners.length, 4);
  for (const p of result.corners) assert.ok(p.x >= 0 && p.y >= 0 && p.x <= 359 && p.y <= 359, JSON.stringify(p));
  assert.ok(Number.isFinite(result.sharpness)); assert.equal(typeof result.quality, "object");
  assert.deepEqual(transfer, []);
});

// Half the size: every pixel the mean of four.
function half({ width, height, data }) {
  const w = width >> 1, h = height >> 1, out = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) for (let c = 0; c < 4; c++) {
    const at = 4 * (2 * y * width + 2 * x) + c;
    out[4 * (y * w + x) + c] = (data[at] + data[at + 4] + data[at + 4 * width] + data[at + 4 * width + 4]) / 4;
  }
  return { width: w, height: h, data: out };
}
test("a closer look at a live frame finds the grid on its own copy and is judged on the usual one", () => {
  // Marks in the cells, so that there is something to judge.
  const image = board(720, 4, 80), usual = half(image);
  for (let r = 0; r < 4; r++) for (let c = 0; c < 4; c++) for (let y = 0; y < 50; y++) for (let x = 0; x < 12; x++)
    image.data.fill(0, 4 * ((130 + r * 140 + y) * 720 + 144 + c * 140 + x), 4 * ((130 + r * 140 + y) * 720 + 144 + c * 140 + x) + 3);
  const judged = half(image), closer = send({ op: "detect", image, judged, thorough: true, rows: 4, cols: 4 }).message.result,
    plain = send({ op: "detect", image: judged, thorough: false, rows: 4, cols: 4 }).message.result, itself = send({ op: "detect", image, rows: 4, cols: 4 }).message.result;
  assert.deepEqual([closer.rows, closer.cols], [4, 4]); assert.deepEqual(closer.corners, itself.corners, "corners in the closer copy's pixels");
  assert.ok(closer.corners.some((p) => p.x > usual.width), JSON.stringify(closer.corners));
  assert.equal(closer.sharpness, plain.sharpness); assert.notEqual(closer.sharpness, itself.sharpness);
  assert.ok(plain.quality.assessable && Math.abs(closer.quality.cellPixels - plain.quality.cellPixels) < 1, `${closer.quality.cellPixels} ${plain.quality.cellPixels}`);
  assert.ok(itself.quality.cellPixels > 1.8 * plain.quality.cellPixels, "which the closer copy would have doubled");
});

test("warp output is bounded to 32..1600 pixels a side and its buffer is transferred", () => {
  for (const [width, height, expected] of [[5000, 10, [1600, 32]], [300, 200, [300, 200]]]) {
    const { message, transfer } = send({ op: "warp", image: board(), corners, width, height });
    const { image, meta } = message.result;
    assert.deepEqual([image.width, image.height], expected);
    assert.equal(image.data.length, expected[0] * expected[1] * 4);
    assert.ok(meta); assert.deepEqual(transfer, [image.data.buffer]);
  }
});

test("prepare transfers the warped image, mask and grayscale buffers", () => {
  const { message, transfer } = send({ op: "prepare", image: board(), corners, width: 400, height: 400, type: "latinsquare", rows: 4, cols: 4 });
  const { result } = message;
  assert.equal(message.error, undefined); assert.ok(Array.isArray(result.entries));
  assert.deepEqual(transfer, [result.image.data.buffer, result.mask.buffer, result.g.buffer]);
});

test("the worker gives a closer look every reading but the smaller copies: a lattice of dots", () => {
  const size = 720, image = { width: size, height: size, data: new Uint8ClampedArray(size * size * 4).fill(255) };
  for (let r = 0; r <= 7; r++) for (let c = 0; c <= 7; c++) for (let y = -4; y <= 4; y++) for (let x = -4; x <= 4; x++) {
    const at = 4 * ((115 + r * 70 + y) * size + 115 + c * 70 + x);
    if (x * x + y * y <= 17) image.data.fill(0, at, at + 3);
  }
  const judged = half(image), closer = send({ op: "detect", image, judged, thorough: true, rows: 7, cols: 7 }).message.result,
    usual = send({ op: "detect", image: judged, thorough: false, rows: 7, cols: 7 }).message.result;
  assert.deepEqual([closer.rows, closer.cols, closer.confidence >= .8], [7, 7, true], "found");
  assert.ok(usual.confidence < .8, "and not the quick way");
});

test("failures reply with a message instead of throwing out of the worker", () => {
  assert.deepEqual(send({ op: "rotate", image: board() }).message, { error: "Unknown image task" });
  const crossed = [corners[0], corners[2], corners[1], corners[3]];
  assert.match(send({ op: "warp", image: board(), corners: crossed, width: 300, height: 300 }).message.error, /clockwise/);
  const broken = send({ op: "detect", image: null });
  assert.equal(typeof broken.message.error, "string"); assert.equal(broken.message.result, undefined);
  assert.deepEqual(broken.transfer, []);
});
