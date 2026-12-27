// The live camera samples the video only for the pipeline's own work: a
// snapshot to verify a candidate, the guide or a reading, and one per
// detection. While it aims at nothing, no tracking pixels are read back,
// detection gets the snapshot itself, and with nothing ever found the help
// line carries only the detector's guidance. The production camera, tracker
// and tracking core run on a fake clock, and every canvas records what is
// drawn into it, what is read back from it and every assignment of its size.
import test from "node:test";
import assert from "node:assert/strict";
import { createLiveCamera } from "../live-camera.js";
import { createLiveTracker } from "../live-tracker.js";
import { createTrackingCore } from "../live-tracking-core.js";
import { createScanDiagnostics } from "../scan-diagnostics.js";
import { makePuzzle } from "../model.js";

const flush = () => new Promise((resolve) => setImmediate(resolve));
const GRID = 440, CELLS = 4;
// The aiming line of a camera whose previews solve nothing (the settings here
// have automatic solving off): it promises no solution.
const AIMING = "Hold the grid steady. Recognition appears here automatically.";
const GUIDANCE = "Keep the whole grid in view, in even light.";
const STALLED = "Waiting for a new camera frame. Old readings are hidden; capture to review.";

// A printed 4x4 grid with a different glyph in every cell, its top-left grid
// corner at (x, y) of a W x H frame (as in live-overlay-view.test.js).
function scene(W, H, x, y, other = false) {
  const data = new Uint8ClampedArray(W * H * 4).fill(255);
  const rect = (left, top, w, h, value) => {
    for (let yy = Math.max(0, top); yy < Math.min(H, top + h); yy++)
      for (let xx = Math.max(0, left); xx < Math.min(W, left + w); xx++) {
        const at = 4 * (yy * W + xx); data[at] = data[at + 1] = data[at + 2] = value;
      }
  };
  const cell = GRID / CELLS;
  for (let i = 0; i <= CELLS; i++) { rect(x + i * cell - 1, y - 1, 3, GRID + 3, 20); rect(x - 1, y + i * cell - 1, GRID + 3, 3, 20); }
  for (let r = 0; r < CELLS; r++) for (let c = 0; c < CELLS; c++) {
    const left = x + c * cell + 38, top = y + r * cell + 30;
    rect(left, top, 8, 50, 30); rect(left, top, 30, 8, 30);
    if ((r + c) % 2) rect(left + 22, top + 21, 8, 29, 30);
    if (r % 2) rect(left, top + 42, 30, 8, 30);
    if (other) rect(left + 12, top + 10 * ((r + c) % 3), 24, 8, 30);
  }
  return { width: W, height: H, data };
}
const cornersAt = (x, y) => [{ x, y }, { x: x + GRID, y }, { x: x + GRID, y: y + GRID }, { x, y: y + GRID }];

// The production camera on a W x H video. `grid` is where the printed grid
// is, or null for a camera aimed at no grid, where the frames are blank paper
// and the detector finds none; aim() changes it while the camera runs. The
// grid's pixels are read back only at the frame's own size (frames of at
// most 1280 px, which tracking reads unscaled). `settings` are merged into
// the scanner's settings (automatic solving is off).
function simulation(t, { frame: [W, H] = [700, 700], grid = [120, 110], settings = {} } = {}) {
  let time = 0, serial = 0, frozenTime = null, failing = false, replyMs = 20, missing = false, detectFails = false;
  let other = false, faint = false, closerMs = 50, closerFailing = false, foundSize = 4, extra = {}; // see faint(), closerTakes(), closerFails(), size() and as()
  const timers = new Map(), nodes = new Map(), ops = [], created = [], posts = [], detections = [], reads = [], corners = [], inFlight = new Set();
  const setTimer = (fn, ms) => { timers.set(++serial, { fn, at: time + ms }); return serial; };
  const clearTimer = (id) => { timers.delete(id); };
  // A canvas element starts at 300 x 150. Assigning its width or height, even
  // to the same value, resets it (clears its bitmap and its context's state):
  // each assignment is recorded, as are draws, clears and readbacks.
  function canvas() {
    let width = 300, height = 150;
    const c = { dataset: {}, attributes: {}, setAttribute(name, value) { this.attributes[name] = value; } };
    const record = (op, extra = {}) => ops.push({ target: c, op, at: time, ...extra });
    Object.defineProperties(c, {
      width: { get: () => width, set(value) { record("width", { value }); width = value; } },
      height: { get: () => height, set(value) { record("height", { value }); height = value; } },
    });
    const ctx = { canvas: c, drawImage(source, ...box) { record("drawImage", { source, box }); },
      clearRect(left, top, w, h) { record("clearRect", { left, top, w, h }); },
      fillText() {}, fillRect() {}, beginPath() {}, moveTo() {}, lineTo() {}, closePath() {}, stroke() {},
      save() {}, restore() {}, translate() {}, rotate() {},
      getImageData(_x, _y, w, h) {
        record("getImageData", { w, h });
        return grid && w === W && h === H ? scene(W, H, grid[0], grid[1], other) : { width: w, height: h, data: new Uint8ClampedArray(w * h * 4).fill(255) };
      } };
    c.getContext = (_type, options) => { if (options) record("options", { options }); return ctx; };
    return c;
  }
  const previous = globalThis.document;
  globalThis.document = { createElement: () => { const c = canvas(); created.push({ canvas: c, at: time }); return c; } };
  const element = () => ({ textContent: "", hidden: true, attributes: {}, setAttribute(name, value) { this.attributes[name] = String(value); },
    getAttribute(name) { return this.attributes[name] ?? null; }, removeAttribute(name) { delete this.attributes[name]; } });
  const view = canvas(), $ = (id) => { if (!nodes.has(id)) nodes.set(id, element()); return nodes.get(id); };
  // The help line is a polite live region: every write is announced.
  const writes = []; let help = "";
  nodes.set("camera-help", { get textContent() { return help; }, set textContent(value) { help = value; writes.push(value); } });
  const tracker = createLiveTracker({ setTimer, clearTimer, makeWorker() {
    const core = createTrackingCore(), worker = {
      postMessage(message) {
        posts.push({ op: message.op, at: time, width: message.image.width, height: message.image.height });
        setTimer(() => {
          if (worker.dead) return;
          let data;
          try {
            if (failing) throw Error("injected worker failure");
            data = { id: message.id, result: core.run(message), milliseconds: 20 };
          } catch (error) { data = { id: message.id, error: error.message }; }
          worker.onmessage?.({ data });
        }, replyMs);
      },
      terminate() { worker.dead = true; },
    };
    return worker;
  } });
  const diagnostics = createScanDiagnostics({ now: () => time });
  diagnostics.begin("live", { type: "latinsquare", rows: 4, cols: 4 });
  const video = { videoWidth: W, videoHeight: H, get currentTime() { return (frozenTime ?? time) / 1000; } };
  const reading = () => {
    const puzzle = makePuzzle("latinsquare", 4, 4); puzzle.cells = [1, 2, 3, 4, ...Array(12).fill(null)];
    return { puzzle, cellUncertain: [], markedCells: [], notes: [] };
  };
  const camera = createLiveCamera({ tracker, $, canvas: view, diagnostics, video,
    getSettings: () => ({ type: "latinsquare", rows: 4, cols: 4, boxRows: 2, boxCols: 2, enabled: true, autoSolve: false, ...settings }),
    detector: { detect(input, options) {
      // The camera hands detection its frame scaled to at most 640 pixels, or to 960 for a closer look.
      const close = !!options.judged;
      detections.push({ input, at: time, close, options, size: [input.width, input.height], judged: close && [options.judged.width, options.judged.height] });
      const sx = (input.width - 1) / (W - 1), sy = (input.height - 1) / (H - 1), at = missing || (faint && !close) ? null : grid;
      return new Promise((resolve, reject) => {
        inFlight.add(reject);
        setTimer(() => {
          inFlight.delete(reject);
          if (detectFails || (close && closerFailing)) reject(Error("injected detector failure"));
          else resolve(at
            ? { confidence: .99, rows: foundSize, cols: foundSize, ...extra, sharpness: 200, corners: cornersAt(...at).map((p) => ({ x: p.x * sx, y: p.y * sy })) }
            : { confidence: .2, rows: 0, cols: 0, sharpness: 10, corners: null });
        }, close ? closerMs : 50);
      });
      // As the scanner does, this rejects the requests in flight.
    }, cancel() { for (const reject of inFlight) reject(Object.assign(Error("Cancelled"), { name: "AbortError" })); inFlight.clear(); } },
    reader: { read: (_image, at) => { reads.push(time); corners.push(at); return new Promise((resolve) => setTimer(() => resolve(reading()), 500)); }, cancel() {} },
    solver: { solve: () => new Promise(() => {}), cancel() {}, invalidate() {} },
    now: () => time, setTimer, clearTimer });
  async function advance(ms) {
    const end = time + ms;
    for (;;) {
      const next = [...timers.entries()].filter(([, job]) => job.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
      if (!next) break;
      const [id, job] = next; time = Math.max(time, job.at); timers.delete(id); job.fn(); await flush();
    }
    time = end; await flush();
  }
  async function until(predicate, limit = 10000, step = 10) {
    for (let waited = 0; !predicate() && waited < limit; waited += step) await advance(step);
    return predicate();
  }
  const on = (target, op) => ops.filter((o) => o.target === target && (!op || o.op === op));
  const drawnFrom = (target) => on(target, "drawImage").map((o) => o.source);
  t.after(() => { camera.stop(); globalThis.document = previous; });
  camera.start();
  return { camera, view, video, ops, created, posts, detections, reads, corners, writes, diagnostics, advance, until, on, drawnFrom,
    // The camera's scratch canvases, made at construction: the tracking
    // pixels, then the detection input.
    contentCanvas: created[0].canvas, detectCanvas: created[1].canvas,
    // Snapshots: canvases drawn from the video.
    snapshots: () => created.filter(({ canvas: c }) => drawnFrom(c).includes(video)),
    // The frame each detection was handed: the canvas drawn into its input.
    detected: () => drawnFrom(created[1].canvas),
    get now() { return time; }, get help() { return help; },
    // Where the grid is, and whether it is another page's, with other glyphs.
    aim(value, page = other) { grid = value; other = page; }, stall() { frozenTime = time; }, unstall() { frozenTime = null; }, fail(value) { failing = value; },
    replyDelay(ms) { replyMs = ms; },
    // The detector misses the grid that is still in view.
    miss(value) { missing = value; },
    // The grid in view is one that only a closer look finds; how long such a look takes, and that it fails.
    faint(value) { faint = value; }, closerTakes(ms) { closerMs = ms; }, closerFails(value) { closerFailing = value; },
    // The phone sleeps: time passes, and what was due meanwhile comes when it wakes.
    async sleep(ms) { time += ms; await advance(0); },
    // The size of the grid that the detector finds, and what else it says of it: `dots`, `cut` (geometry.js).
    size(value) { foundSize = value; }, as(value) { extra = value; },
    // The detector rejects every request (a failing geometry worker).
    failDetect(value) { detectFails = value; },
    reasons: () => diagnostics.snapshot().events.map((e) => e.reason) };
}

// The looks from one on: "u" for a usual one, "C" for a closer one.
const looks = (h, from = 0) => h.detections.slice(from).map((d) => d.close ? "C" : "u").join("");

test("where the usual looks find no grid for a second and a half a closer one comes in, and goes on where it finds the grid", async (t) => {
  // A phone's 1440 x 1920 stream: 1200 x 1600 snapshots. The page is faint.
  const h = simulation(t, { frame: [1440, 1920] });
  h.faint(true);
  assert.ok(await h.until(() => h.detections.at(-1)?.close), "a closer look");
  const usual = h.detections[0], closer = h.detections.at(-1);
  assert.match(looks(h), /^u{5,6}C$/); assert.ok(closer.at >= 1500 && closer.at < 1900, `after ${closer.at} ms`);
  assert.deepEqual([usual.size, usual.options.thorough], [[480, 640], false]);
  assert.deepEqual([closer.size, closer.options.thorough], [[720, 960], true]);
  assert.deepEqual([closer.judged, closer.options.rows, closer.options.cols], [[480, 640], 4, 4], "with the usual copy to judge its sharpness by");
  // It takes 50 ms here, so it has rested by the next detection.
  const from = h.detections.length; await h.advance(5000);
  assert.match(looks(h, from), /^C{4,}$/);
});

test("without a grid the looks take turns; a usual look that finds one ends the closer ones, until it has found none for as long again", async (t) => {
  // Reading is paused, so the camera looks every 300 ms also at a grid it follows.
  const h = simulation(t, { grid: null, settings: { enabled: false } }), idle = () => h.until(() => h.camera.stats.detection === 0);
  await h.advance(6000);
  assert.match(looks(h), /^u{5,6}(Cu){4,}C?$/);
  // A closer look is due, but has to rest, when a usual one finds the grid.
  h.closerTakes(600); await h.until(() => h.detections.at(-1).close); await h.advance(1300); await idle();
  assert.match(looks(h), /Cuu+$/);
  h.aim([120, 110]); const from = h.detections.length; await h.advance(5000); await idle();
  assert.match(looks(h, from), /^u{12,}$/, "no closer look where the usual one finds the grid");
  const lost = h.detections.length, last = h.detections.at(-1).at; h.miss(true);
  assert.ok(await h.until(() => h.detections.at(-1).close));
  assert.match(looks(h, lost), /^u{4,5}C$/); assert.ok(h.detections.at(-1).at - last >= 1500, `${h.detections.at(-1).at - last}`);
});

for (const enabled of [true, false])
  test(`a usual look that misses a grid which only the closer one finds changes nothing while the view follows it (${enabled ? "read" : "outlined only"})`, async (t) => {
    // Each closer look takes 600 ms, so the next comes 1.8 s later at the earliest, and usual ones between.
    const h = simulation(t, { settings: { enabled } });
    h.faint(true); h.closerTakes(600);
    assert.ok(await h.until(() => enabled ? h.view.dataset.recognised === "4" : h.view.dataset.overlay === "outline", 20000));
    const from = h.detections.length, said = h.writes.length;
    for (let i = 0; i < 300; i++) { await h.advance(50); assert.equal(h.view.dataset.overlay, "outline", `${h.now}: ${looks(h, from)}`); }
    assert.match(looks(h, from), /^u*(Cu+){3,}C?$/); assert.ok(!h.writes.slice(said).includes(GUIDANCE), `${h.writes.slice(said)}`);
    if (!enabled) {
      // The closer look's own miss counts, at once. (A reading would outlast it.)
      await h.until(() => h.camera.stats.detection === 0 && h.detections.at(-1).close); h.miss(true); const missed = h.detections.length;
      assert.ok(await h.until(() => h.view.dataset.overlay !== "outline")); assert.equal(h.help, GUIDANCE);
      const closer = h.detections.slice(missed).find((d) => d.close); assert.ok(h.now - closer.at >= 600 && h.now - closer.at < 650, `${h.now - closer.at}`);
      h.miss(false); assert.ok(await h.until(() => h.view.dataset.overlay === "outline"), "and it is found again");
    }
    // Aimed elsewhere, the view follows nothing, and a usual look says so.
    await h.until(() => h.camera.stats.detection === 0 && h.detections.at(-1).close);
    h.aim(null); const away = h.detections.length;
    assert.ok(await h.until(() => h.help === GUIDANCE, 3000)); assert.match(looks(h, away), /^u+$/);
  });

test("once a closer look has found the page the help line no longer asks for it, though the reading starts later", async (t) => {
  const h = simulation(t);
  h.faint(true); h.closerTakes(600);
  await h.until(() => h.detections.at(-1)?.close); assert.equal(h.help, GUIDANCE);
  assert.ok(await h.until(() => h.view.dataset.overlay === "outline")); assert.equal(h.reads.length, 0);
  assert.equal(h.help, AIMING);
  const said = h.writes.length, at = h.now;
  assert.ok(await h.until(() => h.reads.length > 0)); assert.ok(h.now - at > 1500, `${h.now - at}`);
  assert.deepEqual(h.writes.slice(said).filter((line) => [AIMING, GUIDANCE].includes(line)), [], "said once, and usual looks that miss the page do not bring the old line back");
  // A page that the usual look finds is read a moment later: the line goes on to the reading.
  const clear = simulation(t, { grid: null }); await clear.advance(1000); assert.equal(clear.help, GUIDANCE);
  const before = clear.writes.length; clear.aim([120, 110]); assert.ok(await clear.until(() => clear.reads.length > 0));
  assert.ok(!clear.writes.slice(before).includes(AIMING), `${clear.writes.slice(before)}`);
});

test("a faint page swapped for another: the help line asks for the grid until the new page is outlined", async (t) => {
  // At its first find the session still holds the other page's frame, so nothing is outlined.
  const h = simulation(t);
  h.faint(true); h.closerTakes(600); assert.ok(await h.until(() => h.view.dataset.recognised === "4", 20000));
  for (let k = 0; k < 3; k++) {
    await h.advance(5000 + 170 * k); h.aim(k % 2 ? [120, 110] : [150, 130], k % 2 === 0); const from = h.now;
    while (h.now < from + 8000) { await h.advance(50); assert.ok(h.help !== AIMING || h.view.dataset.overlay === "outline", `swap ${k}, after ${h.now - from} ms`); }
    assert.equal(h.reads.length, k + 2, "and the new page is read");
  }
});

test("a closer look counts for the size in the controls or 9 x 9 only", async (t) => {
  for (const [size, counts] of [[4, true], [9, true], [3, false], [8, false]]) {
    const h = simulation(t, { settings: { type: "auto" } });
    h.faint(true); h.size(size);
    await h.advance(5000);
    assert.equal(h.help === GUIDANCE, !counts, `${size} x ${size}: ${h.help}`);
    assert.match(looks(h), counts ? /^u+C{3,}$/ : /^u+(Cu){3,}C?$/, `${size} x ${size}`);
    h.camera.stop();
  }
});

// The line for a grid that may go on outside the picture, with the way out for a whole one.
const PART = (size, way = true) => `Only ${size} × ${size} cells are in view. Move back to show the whole grid.${way ? ` If there are no more, close the camera and set ${size} × ${size} in Grid size & settings.` : ""}`;

test("a lattice of dots counts at any size for Automatic and Slitherlink, where a further row had room on every side", async (t) => {
  // The controls hold 4 x 4 here, but in the last rows 9 x 9, where they start.
  const nine = { rows: 9, cols: 9, boxRows: 3, boxCols: 3 };
  for (const [settings, size, cut, line] of [
    [{ type: "auto" }, 10, false, null], [{ type: "slitherlink" }, 10, false, null], [{ type: "sudoku" }, 10, false, GUIDANCE],
    [{ type: "auto" }, 10, true, PART(10)], [{ type: "slitherlink" }, 7, true, PART(7)], [{ type: "auto" }, 9, true, PART(9)],
    [{ type: "auto" }, 4, true, null], // the size that somebody set
    [{ type: "auto", ...nine }, 9, false, null], [{ type: "auto", ...nine }, 9, true, PART(9, false)], // a 10 x 10 page with a corner out of view shows 9 x 9
    [{ type: "sudoku", ...nine }, 9, true, null],
  ]) {
    const h = simulation(t, { settings }), what = `${settings.type}, controls ${settings.rows ?? 4}, ${size} x ${size}${cut ? ", cut" : ""}`;
    h.faint(true); h.size(size); h.as({ dots: true, cut });
    await h.advance(5000);
    if (line) assert.deepEqual([h.help, h.reads.length, h.view.dataset.overlay], [line, 0, "none"], what);
    else assert.ok(h.reads.length > 0, `${what}: ${h.help}`);
    h.camera.stop();
  }
});

test("a grid that runs over the picture's edge counts at the size in the controls and at 9 x 9 alone; else the line names the part in view", async (t) => {
  for (const [size, cut, line] of [[4, true, null], [9, true, null], [3, false, null], [3, true, PART(3)], [8, true, PART(8)]]) {
    const h = simulation(t, { settings: { type: "auto" } });
    h.size(size); h.as({ cut });
    await h.advance(3000);
    if (line) assert.deepEqual([h.help, h.reads.length, h.view.dataset.overlay], [line, 0, "none"], `${size}, cut ${cut}`);
    else assert.ok(h.reads.length > 0, `${size}, cut ${cut}: ${h.help}`);
    // The usual look sees the grid well: no closer one is called for.
    assert.match(looks(h), /^u{2,}$/);
    if (line) { // Moved back, the line goes with the first outline, and the whole grid is read at once.
      h.size(9); h.as({ cut: false }); assert.ok(await h.until(() => h.view.dataset.overlay === "outline", 1500)); assert.deepEqual([h.help, h.reads.length], [AIMING, 0]);
      assert.ok(await h.until(() => h.reads.length > 0, 1500), h.help); assert.equal(h.reasons().includes("grid-cut"), true);
    }
    h.camera.stop();
  }
});

test("the line for a part of a dot lattice, which only the closer looks see, stays through the usual ones between them", async (t) => {
  const h = simulation(t, { settings: { type: "auto" } });
  h.faint(true); h.closerTakes(600); h.size(10); h.as({ dots: true, cut: true });
  assert.ok(await h.until(() => h.help === PART(10))); const from = h.detections.length, said = h.writes.length;
  await h.advance(12000);
  assert.match(looks(h, from), /^u+(Cu+){3,}C?$/); assert.deepEqual([...new Set(h.writes.slice(said))], [PART(10)], "nothing else is said meanwhile");
  assert.ok(await h.until(() => h.camera.stats.detection === 0 && !h.detections.at(-1).close)); assert.equal(h.diagnostics.snapshot().reason, "grid-cut", "nor in the panel");
  // Once a closer look sees no grid there, or a usual one sees another, it goes.
  h.miss(true); assert.ok(await h.until(() => h.help === GUIDANCE, 4000)); h.miss(false);
  // With the whole lattice in view it goes at once, though the reading starts with the next closer look.
  assert.ok(await h.until(() => h.help === PART(10), 4000)); h.as({ dots: true, cut: false });
  assert.ok(await h.until(() => h.view.dataset.overlay === "outline", 4000)); assert.deepEqual([h.help, h.reads.length], [AIMING, 0]);
  h.aim([258, 110]); h.as({ dots: true, cut: true }); assert.ok(await h.until(() => h.help === PART(10), 4000)); h.faint(false); h.as({}); assert.ok(await h.until(() => h.reads.length > 0, 2000), h.help);
  h.faint(true); h.as({ dots: true, cut: true }); h.camera.stop(); const again = h.writes.length; h.camera.start(); await h.advance(1000);
  assert.deepEqual([...new Set(h.writes.slice(again))], [AIMING, GUIDANCE], "and a camera that starts again does not remember it");
});

test("a page read at its whole size keeps its reading while a column is out of view for a moment", async (t) => {
  const h = simulation(t, { settings: { type: "auto" } });
  h.size(9); assert.ok(await h.until(() => h.view.dataset.recognised === "4", 5000));
  // Followed, it is all in view: a look that takes it for a part (a band printed beside it) changes nothing.
  const reads = h.reads.length, said = h.writes.length, from = h.detections.length; h.size(8); h.as({ cut: true });
  for (let i = 0; i < 80; i++) { await h.advance(50); assert.deepEqual([h.view.dataset.recognised, h.view.dataset.overlay], ["4", "outline"]); }
  assert.ok(h.detections.length >= from + 2); assert.ok(!h.writes.slice(said).includes(PART(8)));
  // Moved to the edge it is not.
  h.aim([258, 110]);
  assert.ok(await h.until(() => h.help === PART(8), 3000), h.help); assert.equal(h.view.dataset.overlay, "none"); await h.advance(1000); assert.equal(h.reasons().includes("content-changed"), false);
  h.size(9); h.as({}); assert.ok(await h.until(() => h.view.dataset.recognised === "4" && h.help !== PART(8), 3000), h.help); assert.equal(h.reads.length, reads, "it is not read again");
});

test("a grid that is outlined is read when it is found again at its size, however near to the edge it has come", async (t) => {
  // The phone comes a little closer after the first find, as the view asks for nothing else.
  const h = simulation(t, { settings: { type: "auto" } });
  h.faint(true); h.closerTakes(600); h.size(10); h.as({ dots: true, cut: false });
  assert.ok(await h.until(() => h.view.dataset.overlay === "outline", 6000)); assert.equal(h.reads.length, 0);
  h.as({ dots: true, cut: true }); assert.ok(await h.until(() => h.reads.length > 0, 8000), h.help);
  assert.ok(!h.writes.includes(PART(10)));
});

test("the usual look takes a grid of any size, as before", async (t) => {
  const h = simulation(t, { settings: { type: "auto" } });
  h.size(3); await h.advance(3000);
  assert.notEqual(h.help, GUIDANCE); assert.match(looks(h), /^u{2,}$/);
});

test("a camera that starts again starts with the usual looks, whatever the last closer one took", async (t) => {
  const h = simulation(t);
  h.faint(true); h.closerTakes(3000);
  await h.until(() => h.detections.at(-1)?.close); await h.advance(3100);
  h.camera.stop(); const from = h.detections.length, at = h.now;
  h.camera.start(); assert.ok(await h.until(() => h.detections.length > from && h.detections.at(-1).close, 5000));
  assert.match(looks(h, from), /^u{5,6}C$/); assert.ok(h.detections.at(-1).at - at >= 1500);
});

test("on a slow device closer looks take a quarter of the time at most, and the usual ones go on", async (t) => {
  const h = simulation(t, { grid: null });
  h.closerTakes(1200);
  await h.advance(30000);
  const close = h.detections.filter((d) => d.close), usual = h.detections.filter((d) => !d.close);
  assert.ok(close.length >= 5, `${close.length} closer looks in 30 s`);
  const gaps = close.slice(1).map((d, i) => d.at - close[i].at);
  assert.ok(gaps.every((gap) => gap >= 4 * 1200), `three times as long between two: ${gaps.join(" ")}`);
  assert.ok(usual.length >= 60, `${usual.length} usual looks`);
  // A grid that a usual look finds for a moment meanwhile does not shorten that rest.
  const from = h.detections.length; await h.until(() => h.detections.length > from && h.detections.at(-1).close); const last = h.detections.at(-1).at;
  await h.advance(1300); h.aim([120, 110]); await h.advance(400); h.aim(null); const then = h.detections.length;
  assert.ok(await h.until(() => h.detections.length > then && h.detections.at(-1).close)); assert.ok(h.detections.at(-1).at - last >= 4 * 1200, `${h.detections.at(-1).at - last}`);
});

test("a usual look that finds the grid ends the closer ones also where slow anchors keep detections far apart", async (t) => {
  const h = simulation(t, { grid: null });
  h.closerTakes(600); h.replyDelay(300);
  await h.until(() => h.detections.at(-1)?.close); await h.advance(1300);
  h.aim([120, 110]); const from = h.detections.length;
  await h.advance(30000);
  const found = h.detections.slice(from); assert.ok(found.some((d, i) => i && d.at - found[i - 1].at > 1500), "far apart"); assert.match(looks(h, from), /^u{3,}$/);
});

for (const [name, wrong, took] of [["runs out of time", (h) => h.closerTakes(60000), 4000], ["fails", (h) => { h.closerTakes(500); h.closerFails(true); }, 500]]) {
  test(`a closer look that ${name} is as if it had not been: the usual ones go on`, async (t) => {
    const h = simulation(t, { grid: null });
    wrong(h); await h.advance(40000);
    const close = h.detections.filter((d) => d.close), gaps = close.slice(1).map((d, i) => d.at - close[i].at);
    assert.ok(gaps.length >= 1 && gaps.every((gap) => gap >= 4 * took), `closer looks take a quarter of the time: ${gaps.join(" ")}`);
    assert.ok(h.detections.length - close.length >= 80, looks(h)); assert.doesNotMatch(looks(h), /CC/);
    assert.deepEqual([...new Set(h.writes)].filter((line) => line !== AIMING), [GUIDANCE], "and the help line says nothing of it");
    // Not even one under way holds up a page in full view for longer than that.
    const from = h.detections.length; await h.until(() => h.detections.length > from && h.detections.at(-1).close, 20000);
    h.aim([120, 110]); assert.ok(await h.until(() => h.reads.length > 0, took + 1000), "a clear page is read");
  });
  test(`a closer look that ${name} takes nothing away from a page that is followed`, async (t) => {
    const h = simulation(t);
    h.faint(true); assert.ok(await h.until(() => h.view.dataset.recognised === "4", 20000));
    wrong(h); const from = h.detections.length, said = h.writes.length;
    for (let i = 0; i < 400; i++) { await h.advance(50); assert.deepEqual([h.view.dataset.recognised, h.view.dataset.overlay], ["4", "outline"], `${h.now}: ${looks(h, from)}`); }
    assert.match(looks(h, from), /C.*u.*C/); assert.deepEqual(h.writes.slice(said), []); assert.equal(h.reads.length, 1);
  });
}

test("a closer look whose picture cannot be drawn does not keep the usual ones out", async (t) => {
  // Its canvas gives no context: a browser may refuse one when the memory for canvases is short.
  const h = simulation(t, { frame: [1200, 900], grid: null }), make = globalThis.document.createElement;
  globalThis.document.createElement = () => { const c = make(), own = c.getContext; c.getContext = (...args) => c.width === 960 ? null : own(...args); return c; };
  await h.advance(10000);
  assert.ok(h.detections.length >= 15 && h.detections.every((d) => !d.close), `${looks(h)}`);
  h.aim([400, 300]); assert.ok(await h.until(() => h.reads.length > 0, 3000), "a clear page is read");
});

test("a closer look that was under way while the phone slept does not keep the next ones away for as long", async (t) => {
  const h = simulation(t, { grid: null });
  h.closerTakes(600);
  await h.until(() => h.detections.at(-1)?.close); await h.sleep(600000);
  const from = h.detections.length; await h.advance(15000);
  assert.match(looks(h, from), /C/);
});

test("a closer look's corners are brought to the frame's own size", async (t) => {
  // A 1200 x 900 frame: 960 x 720 for the closer look, 640 x 480 for the usual copy that comes with it.
  const h = simulation(t, { frame: [1200, 900], grid: [400, 300] });
  h.faint(true); assert.ok(await h.until(() => h.corners.length > 0), "the page is read");
  assert.ok(h.detections.at(-1).close);
  cornersAt(400, 300).forEach((p, i) => assert.ok(Math.hypot(p.x - h.corners[0][i].x, p.y - h.corners[0][i].y) < 1.5, JSON.stringify(h.corners[0])));
});

test("the closer look's canvas is made when it is first needed, and let go with the camera", async (t) => {
  const h = simulation(t), own = () => h.created.filter(({ canvas: c }) => h.detections.some((d) => d.close && d.input === c)).length;
  await h.advance(5000);
  assert.equal(own(), 0); assert.match(looks(h), /^u{3,}$/);
  const before = h.camera.stats.scratchPixels;
  h.aim(null); await h.advance(5000);
  assert.equal(own(), 1, "one canvas for all closer looks");
  assert.equal(h.camera.stats.scratchPixels - before, 700 * 700, "counted with the others");
  h.camera.stop(); assert.equal(h.camera.stats.scratchPixels, 0);
});

test("aiming at no grid samples one frame per detection, every 300 ms, and reads back no tracking pixels", async (t) => {
  // A phone's 1440 x 1920 stream: 1200 x 1600 snapshots, 960 x 1280 tracking pixels.
  const h = simulation(t, { frame: [1440, 1920], grid: null });
  await h.advance(9980); // Between two detections: none is running.
  assert.equal(h.camera.stats.detection, 0);
  const ticks = h.camera.stats.scheduling.processed, snapshots = h.snapshots();
  assert.ok(ticks >= 95, `the scheduler still processes a frame every 100 ms: ${ticks}`);
  assert.equal(snapshots.length, h.detections.length, "one snapshot per detection");
  assert.ok(snapshots.length >= 30 && snapshots.length <= 34, `${snapshots.length} snapshots in 10 s`);
  const gaps = snapshots.slice(1).map((s, i) => s.at - snapshots[i].at);
  assert.ok(gaps.every((gap) => gap >= 300 && gap <= 400), `one detection every 300 ms: ${gaps.join(" ")}`);
  assert.deepEqual(h.detected(), snapshots.map((s) => s.canvas), "each detection got its own snapshot");
  assert.deepEqual(h.ops.filter((o) => o.op === "getImageData"), [], "nothing is read back: no 960 x 1280 tracking pixels");
  assert.deepEqual(h.posts, [], "nothing goes to the tracker");
  assert.deepEqual([h.detectCanvas.width, h.detectCanvas.height], [480, 640], "detection's own input");
  assert.equal(h.camera.adoptedFrame(), null, "nothing is adopted while aiming");
  assert.deepEqual(snapshots.filter((s) => s.canvas.width > 0).map((s) => s.canvas), [snapshots.at(-1).canvas], "only the newest is kept");
  assert.deepEqual([snapshots.at(-1).canvas.width, snapshots.at(-1).canvas.height], [1200, 1600]);
  // The tick metric counts the ticks that sampled the video.
  assert.equal(h.diagnostics.snapshot().performance.tick.count, snapshots.length);
});

test("with nothing tracked detection gets the snapshot itself; with a grid tracked, a copy of the frame tracking verifies", async (t) => {
  const h = simulation(t);
  await h.advance(100);
  const [first] = h.detected();
  assert.deepEqual(h.drawnFrom(first), [h.video], "the first detection gets the snapshot itself");
  assert.equal(h.snapshots().length, 1); assert.equal(h.created.length, 3, "and no copy is made");
  // Its candidate is verified on a later frame, which is adopted. From then
  // on a detection's frame is also tracked, so detection gets a copy.
  assert.ok(await h.until(() => h.camera.adoptedFrame()), "the candidate verifies");
  assert.ok(await h.until(() => h.detected().length >= 3, 3000));
  for (const copy of h.detected().slice(1)) {
    const [snapshot, ...rest] = h.drawnFrom(copy);
    assert.deepEqual(rest, []);
    assert.deepEqual(h.drawnFrom(snapshot), [h.video], "a copy of a snapshot");
    assert.ok(h.on(h.contentCanvas, "drawImage").some((o) => o.source === snapshot), "which tracking verifies");
  }
});

// While a reading is tracked most sampled ticks only verify: they count in
// performance.tick too, not only the ticks that also detect.
test("every tick that samples counts in performance.tick, also one that only verifies", async (t) => {
  const h = simulation(t);
  assert.ok(await h.until(() => h.view.dataset.recognised === "4"));
  await h.advance(2000);
  const snapshots = h.snapshots().length, detections = h.detections.length;
  assert.ok(snapshots >= detections + 5, `ticks that only verify sample too: ${snapshots} snapshots, ${detections} detections`);
  assert.equal(h.diagnostics.snapshot().performance.tick.count, snapshots, "every sampling tick counted");
});

// Once nothing is left to verify the camera is back to sampling one frame per
// detection, as when it aimed at nothing from the start: after a guide's grid
// leaves view or a detection fails (either drops the guide), and after a lost
// reading is retired.
test("once a guide's grid leaves view, the camera samples only for detection again", async (t) => {
  const h = simulation(t, { settings: { enabled: false } });
  assert.ok(await h.until(() => h.view.dataset.overlay === "outline"), "the guide alone is tracked");
  h.aim(null);
  assert.ok(await h.until(() => h.help === GUIDANCE, 3000), "detection finds no grid");
  await h.advance(500);
  const snapshots = h.snapshots().length, detections = h.detections.length, posts = h.posts.length;
  await h.advance(3000);
  assert.ok(h.detections.length - detections >= 9, "a detection every 300 ms");
  assert.equal(h.snapshots().length - snapshots, h.detections.length - detections, "one snapshot per detection");
  assert.equal(h.posts.length, posts, "nothing more goes to the tracker");
});

test("a failing detection drops the guide, and the camera samples only for detection", async (t) => {
  const h = simulation(t, { settings: { enabled: false } });
  assert.ok(await h.until(() => h.view.dataset.overlay === "outline"), "the guide alone is tracked");
  h.failDetect(true);
  assert.ok(await h.until(() => h.help === "injected detector failure", 3000), "a detection fails");
  await h.advance(500);
  const snapshots = h.snapshots().length, detections = h.detections.length, posts = h.posts.length;
  await h.advance(3000);
  assert.equal(h.view.dataset.overlay, "none", "no outline without a guide");
  assert.ok(h.detections.length - detections >= 9, "detection retries every 300 ms");
  assert.equal(h.snapshots().length - snapshots, h.detections.length - detections, "one snapshot per detection");
  assert.equal(h.posts.length, posts, "nothing more goes to the tracker");
});

test("after a lost reading is retired, the camera samples only for detection again", async (t) => {
  const h = simulation(t);
  assert.ok(await h.until(() => h.view.dataset.recognised === "4"));
  h.aim(null);
  assert.ok(await h.until(() => h.reasons().includes("grid-lost"), 8000), "the reading is retired");
  await h.advance(2500); // Past the stale limit of the last adopted frame.
  const snapshots = h.snapshots().length, detections = h.detections.length, posts = h.posts.length;
  await h.advance(3000);
  assert.ok(h.detections.length - detections >= 9, "a detection every 300 ms");
  assert.equal(h.snapshots().length - snapshots, h.detections.length - detections, "one snapshot per detection");
  assert.equal(h.posts.length, posts, "nothing more goes to the tracker");
  assert.equal(h.camera.adoptedFrame(), null, "the last adopted frame has aged out");
  assert.equal(h.camera.stats.retainedSources, 1, "the newest scanned frame is kept instead");
});

test("the scratch canvases' sizes are assigned only when they change, and each draw starts on a cleared bitmap", async (t) => {
  const h = simulation(t);
  assert.ok(await h.until(() => h.camera.adoptedFrame()));
  await h.advance(3000);
  assert.ok(h.posts.filter((p) => p.op === "verify").length >= 10, "many verifications");
  assert.ok(h.detections.length >= 3, "several detections");
  const sizes = (target) => h.on(target).filter((o) => o.op === "width" || o.op === "height").map((o) => `${o.op} ${o.value}`);
  assert.deepEqual(sizes(h.contentCanvas), ["width 700", "height 700"], "the tracking pixels' canvas: once");
  assert.deepEqual(sizes(h.detectCanvas), ["width 640", "height 640"], "the detection input: once");
  // A frame that draws nothing (a video without a picture) must not leave
  // the previous frame's pixels to verify or detect.
  for (const target of [h.contentCanvas, h.detectCanvas]) {
    const mine = h.on(target).filter((o) => o.op === "drawImage" || o.op === "clearRect");
    assert.ok(mine.filter((o) => o.op === "drawImage").length >= 3);
    mine.forEach((o, i) => { if (o.op === "drawImage") assert.equal(mine[i - 1]?.op, "clearRect", "a draw on a cleared bitmap"); });
    for (const o of mine)
      assert.deepEqual(o.op === "clearRect" ? [o.left, o.top, o.w, o.h] : o.box, [0, 0, target.width, target.height], `${o.op} over the whole bitmap`);
  }
  // The tracking pixels are read back on every processed frame: a CPU-backed
  // context where the browser honours the hint.
  assert.ok(h.on(h.contentCanvas, "options").every((o) => o.options.willReadFrequently === true));
  assert.ok(h.on(h.contentCanvas, "options").length > 0);
  h.camera.stop();
  assert.deepEqual([h.contentCanvas.width, h.detectCanvas.width], [0, 0], "closing releases them");
});

test("a new frame shape resizes the detection input once, and draws fill it", async (t) => {
  const h = simulation(t, { grid: null });
  await h.advance(1000);
  h.video.videoHeight = 525;
  const changed = h.ops.length;
  await h.advance(1000);
  const sizes = h.on(h.detectCanvas).filter((o) => o.op === "width" || o.op === "height").map((o) => `${o.op} ${o.value}`);
  assert.deepEqual(sizes, ["width 640", "height 640", "height 480"]);
  const draws = h.ops.slice(changed).filter((o) => o.target === h.detectCanvas && o.op === "drawImage");
  assert.ok(draws.length >= 2);
  for (const o of draws) assert.deepEqual(o.box, [0, 0, 640, 480], "the 4:3 frame over the whole input");
});

// The tracking pixels keep the frame's shape: a 4:3 frame of at most 1280
// pixels is read back at its own size, not squashed into a square.
test("the tracking pixels of a 4:3 frame keep its shape", async (t) => {
  const h = simulation(t, { frame: [700, 525], grid: [120, 40] });
  assert.ok(await h.until(() => h.camera.adoptedFrame()), "the grid verifies");
  assert.deepEqual([h.contentCanvas.width, h.contentCanvas.height], [700, 525]);
  const reads = h.on(h.contentCanvas, "getImageData");
  assert.ok(reads.length >= 2, "the anchor's and a verification's");
  for (const o of reads) assert.deepEqual([o.w, o.h], [700, 525], "read back at the frame's shape");
  for (const o of h.on(h.contentCanvas, "drawImage")) assert.deepEqual(o.box, [0, 0, 700, 525], "drawn over the whole bitmap");
});

test("aiming without an adopted frame, the diagnostics get the current frame, unverified and transient", async (t) => {
  const h = simulation(t, { grid: null });
  await h.advance(1000);
  assert.equal(h.camera.adoptedFrame(), null);
  const before = h.created.length, source = h.camera.diagnosticSource();
  assert.equal(source.verified, false); assert.equal(source.transient, true);
  assert.equal(h.created.length, before + 1, "drawn for the report");
  assert.deepEqual(h.drawnFrom(source.image), [h.video], "from the video now");
});

// While aiming no frame is adopted, so on a stalled feed (an interrupted
// iPhone camera draws black) the newest frame detection scanned is the last
// picture: a live capture and the diagnostics keep it, as they keep the last
// adopted frame otherwise.
test("aiming at no grid, a stalled feed keeps the newest frame detection scanned for a capture and the diagnostics", async (t) => {
  const h = simulation(t, { grid: null });
  await h.advance(1000);
  const scanned = h.detected().at(-1);
  assert.equal(h.camera.stats.retainedSources, 1, "the newest scanned frame is kept");
  assert.ok(scanned.width > 0);
  // Frames still arrive: a capture draws the video, the frame on screen now.
  assert.deepEqual(h.drawnFrom(h.camera.capture().photo), [h.video]);
  h.stall(); await h.advance(700);
  assert.equal(h.help, STALLED);
  const shot = h.camera.capture();
  assert.equal(shot.found, null); assert.equal(shot.frozen, false);
  assert.notEqual(shot.photo, scanned, "a copy");
  assert.deepEqual(h.drawnFrom(shot.photo), [scanned], "of the newest frame scanned, not of the video");
  assert.equal(h.drawnFrom(shot.annotated)[0], shot.photo);
  const source = h.camera.diagnosticSource();
  assert.equal(source.image, scanned, "the report's picture too"); assert.equal(source.verified, false);
  assert.equal(source.transient, undefined, "the camera's own: the report does not release it");
  h.camera.stop();
  assert.equal(scanned.width, 0, "closing releases it");
  assert.equal(h.camera.stats.retainedSources, 0);
});

test("a detection that ends after the camera closed keeps no frame", async (t) => {
  const h = simulation(t, { grid: null });
  await h.advance(120);
  assert.equal(h.camera.stats.detection, 1, "a detection is running");
  const frame = h.detected().at(-1);
  h.camera.stop();
  await h.advance(100);
  assert.equal(frame.width, 0, "its frame is released when it ends");
  assert.equal(h.camera.stats.retainedSources, 0);
});

// Nor does one that ends after the camera was opened again: the picture of the
// old session must not become the new session's newest frame scanned.
test("a detection that ends after the camera closed and opened again keeps no frame of the old session", async (t) => {
  const h = simulation(t, { grid: null });
  await h.advance(120);
  assert.equal(h.camera.stats.detection, 1, "a detection is running");
  const frame = h.detected().at(-1), detections = h.detections.length;
  h.camera.stop(); h.camera.start();
  await h.advance(40);
  assert.equal(h.detections.length, detections, "the new session has not detected yet");
  assert.equal(frame.width, 0, "the old detection's frame is released when it ends");
  assert.equal(h.camera.stats.retainedSources, 0, "and not kept");
});

// While a frame is adopted, a detection's frame is a copy of one tracking
// verifies, and the adopted frame is the newest picture: the copy is released
// as soon as the detection is done with it, not kept beside it.
test("with a reading tracked, a detection that finds no grid releases its copy at once", async (t) => {
  const h = simulation(t);
  assert.ok(await h.until(() => h.view.dataset.recognised === "4"));
  h.miss(true);
  const count = h.detections.length;
  assert.ok(await h.until(() => h.detections.length > count, 3000), "a detection of the tracked grid starts");
  const copy = h.detected().at(-1);
  assert.ok(h.drawnFrom(copy).every((source) => source !== h.video), "it got a copy");
  await h.advance(60); // Its reply has come; the next adoption has not.
  assert.ok(h.reasons().includes("no-grid"), "it found no grid");
  assert.equal(copy.width, 0, "its copy is released");
  assert.equal(h.camera.stats.retainedSources, 1, "only the adopted frame is kept");
});

test("the scanned frame gives way to the first adopted one", async (t) => {
  const h = simulation(t, { grid: null });
  await h.advance(1000);
  const scanned = h.detected().at(-1);
  h.aim([120, 110]);
  assert.ok(await h.until(() => h.camera.adoptedFrame()), "a grid comes into view and verifies");
  assert.equal(scanned.width, 0, "the scanned frame is released");
  assert.equal(h.camera.stats.retainedSources, 1, "only the adopted frame is kept");
  // On a stalled feed the capture now keeps the adopted frame.
  h.stall(); await h.advance(700);
  assert.deepEqual(h.drawnFrom(h.camera.capture().photo), [h.camera.adoptedFrame()]);
});

// Once a found grid is lost nothing is verified, so no frame is adopted while
// detection keeps looking, and the last adopted frame ages towards the stale
// limit. The frames detection scans meanwhile are newer: a stalled capture and
// the diagnostics keep the newest of them, not that adopted frame.
test("once a found grid is lost, a stalled feed keeps the newest frame detection scanned, not the older adopted one", async (t) => {
  const h = simulation(t);
  assert.ok(await h.until(() => h.view.dataset.recognised === "4"));
  h.aim(null);
  assert.ok(await h.until(() => h.reasons().includes("grid-lost"), 8000), "the reading is retired");
  await h.advance(1200);
  const adopted = h.camera.adoptedFrame();
  assert.ok(adopted, "the last adopted frame is not past the stale limit yet");
  h.stall(); await h.advance(700);
  const scanned = h.detected().at(-1);
  assert.deepEqual(h.drawnFrom(scanned), [h.video], "detection's own snapshot");
  assert.ok(scanned.width > 0, "kept, not released");
  assert.ok(h.on(scanned, "drawImage")[0].at > h.on(adopted, "drawImage")[0].at + 1000, "sampled over a second after the adopted frame");
  assert.deepEqual(h.drawnFrom(h.camera.capture().photo), [scanned], "a copy of the newest frame scanned");
  const source = h.camera.diagnosticSource();
  assert.equal(source.image, scanned, "the report's picture too"); assert.equal(source.verified, false);
  assert.equal(h.camera.stats.retainedSources, 2, "both are kept until the adopted frame is past the stale limit");
  h.unstall(); await h.advance(400);
  assert.equal(h.camera.adoptedFrame(), null); assert.equal(adopted.width, 0, "which then releases it");
  assert.equal(h.camera.stats.retainedSources, 1);
});

// A tracking failure stops sampling for its back-off (two seconds, then four)
// and pauses it after three. The frame the worker failed on is then the
// newest picture: here the first grid's anchor fails before anything was
// adopted, with or without frames scanned before, the feed stalling at once or
// late in the back-off (when the next detection has failed in turn).
for (const [lead, delay] of [[0, 0], [1000, 0], [1000, 1500], [1000, 2500]]) {
  test(`a stalled capture after an anchor failure keeps the frame it failed on (aimed at nothing for ${lead} ms, stalled ${delay} ms after)`, async (t) => {
    const h = simulation(t, { grid: lead ? null : [120, 110] });
    await h.advance(lead);
    h.fail(true); h.aim([120, 110]);
    assert.ok(await h.until(() => h.camera.stats.recovery.failures === 1, 5000), "the anchor fails in the worker");
    await h.advance(delay);
    h.stall(); await h.advance(700);
    assert.equal(h.help, STALLED);
    assert.equal(h.camera.adoptedFrame(), null, "nothing was adopted");
    const failed = h.detected().at(-1);
    assert.deepEqual(h.drawnFrom(failed), [h.video], "detection's own snapshot");
    assert.ok(failed.width > 0, "kept, not released");
    const shot = h.camera.capture();
    assert.deepEqual(h.drawnFrom(shot.photo), [failed], "a copy of the frame the anchor failed on, not of the stalled video");
    assert.equal(h.camera.diagnosticSource().image, failed, "the report's picture too");
    assert.equal(h.camera.stats.retainedSources, 1, "only that frame is kept");
  });
}

// A verification can fail too: here the first grid's anchor is built, and the
// worker fails on the frame that verifies it, before anything was adopted or
// scanned. That frame is the newest picture.
test("a stalled capture after a failed verification keeps the frame the worker failed on", async (t) => {
  const h = simulation(t);
  assert.ok(await h.until(() => h.camera.stats.candidate === 1, 3000), "the first grid's anchor is built");
  h.fail(true);
  assert.ok(await h.until(() => h.camera.stats.recovery.failures === 1, 3000), "its verification fails in the worker");
  assert.equal(h.posts.at(-1).op, "verify");
  const failed = h.on(h.contentCanvas, "drawImage").at(-1).source;
  assert.deepEqual(h.drawnFrom(failed), [h.video], "a snapshot, sent for verification");
  assert.ok(failed.width > 0, "kept, not released");
  h.stall(); await h.advance(700);
  assert.equal(h.camera.adoptedFrame(), null, "nothing was adopted");
  assert.deepEqual(h.drawnFrom(h.camera.capture().photo), [failed], "not the stalled video");
  assert.equal(h.camera.stats.retainedSources, 1, "only that frame is kept");
});

// Right after Start (or Clear, or Restart) with a grid in view, the first
// detection finds it and its frame waits in the candidate for a second frame
// to verify on. A feed that stalls before then leaves no adopted or scanned
// frame, so the candidate's is the newest picture there is.
test("a feed that stalls before the first found grid verifies keeps the candidate's frame for a capture and the diagnostics", async (t) => {
  const h = simulation(t);
  assert.ok(await h.until(() => h.snapshots().length === 1, 1000), "the first frame is sampled for detection");
  h.stall(); // No frame after it.
  assert.ok(await h.until(() => h.camera.stats.candidate === 1, 1000), "the first detection finds the grid");
  await h.advance(700);
  assert.equal(h.help, STALLED);
  assert.equal(h.camera.stats.candidate, 1, "it never verifies"); assert.equal(h.camera.adoptedFrame(), null);
  const first = h.detected().at(-1);
  assert.deepEqual(h.drawnFrom(first), [h.video], "the snapshot detection was handed");
  const shot = h.camera.capture();
  assert.equal(shot.found, null);
  assert.deepEqual(h.drawnFrom(shot.photo), [first], "a copy of that frame, not the stalled video");
  const source = h.camera.diagnosticSource();
  assert.equal(source.image, first, "the report's picture too"); assert.equal(source.verified, false);
  assert.equal(source.transient, undefined, "the camera's own: the report does not release it");
});

// Replies can come late. Here a guide is tracked with replies taking 400 ms
// and its grid leaves view: detection, now on snapshots of its own, keeps a
// newer frame while verifications of earlier frames are still in flight.
// When one of them comes back, adopted or failed in the worker, the newer
// frame stays the one a stalled capture and the diagnostics keep.
for (const outcome of ["adopted", "failed"]) {
  test(`a verification of an earlier frame ${outcome} late keeps the newer frame detection scanned`, async (t) => {
    const h = simulation(t, { settings: { enabled: false } });
    assert.ok(await h.until(() => h.view.dataset.overlay === "outline"), "the guide alone is tracked");
    h.replyDelay(400); h.aim(null);
    assert.ok(await h.until(() => h.help === GUIDANCE, 3000), "detection drops the guide");
    const own = () => h.detected().filter((frame) => h.drawnFrom(frame)[0] === h.video);
    const count = own().length;
    assert.ok(await h.until(() => own().length > count && h.camera.stats.detection === 0, 1000), "a detection is done with a snapshot of its own");
    if (outcome === "failed") h.fail(true);
    const adopted = h.camera.adoptedFrame(), failures = h.camera.stats.recovery.failures;
    assert.ok(await h.until(() => outcome === "failed" ? h.camera.stats.recovery.failures > failures : h.camera.adoptedFrame() !== adopted, 1000),
      `a verification sent before the guide was dropped is ${outcome}`);
    const late = outcome === "adopted" ? h.camera.adoptedFrame() : h.on(h.contentCanvas, "drawImage").at(-1).source;
    const scanned = own().at(-1), sampled = (frame) => h.on(frame, "drawImage")[0].at;
    assert.ok(sampled(late) < sampled(scanned), `its frame is the older: ${sampled(late)} ms against ${sampled(scanned)} ms`);
    assert.ok(scanned.width > 0, "the newer frame is kept");
    if (outcome === "failed") assert.equal(late.width, 0, "the failed frame is released");
    h.stall(); await h.advance(700);
    assert.deepEqual(h.drawnFrom(h.camera.capture().photo), [scanned], "a stalled capture keeps the newer frame");
    assert.equal(h.camera.diagnosticSource().image, scanned, "as do the diagnostics");
  });
}

// During the back-off after a tracking failure, and while tracking is paused
// after three, nothing is detected or verified, so no frame is sampled either,
// though the scheduler still processes them.
test("the back-off and the pause after tracking failures sample no frame", async (t) => {
  const h = simulation(t);
  h.fail(true);
  assert.ok(await h.until(() => h.camera.stats.recovery.failures === 1), "the worker fails");
  const before = h.snapshots().length, processed = h.camera.stats.scheduling.processed;
  await h.advance(1500);
  assert.ok(h.camera.stats.scheduling.processed >= processed + 10, "frames are still processed");
  assert.equal(h.snapshots().length, before, "the two-second back-off samples none");
  assert.ok(await h.until(() => h.camera.stats.recovery.blocked, 30000), "paused after three failures");
  const paused = h.snapshots().length;
  await h.advance(5000);
  assert.equal(h.snapshots().length, paused, "the pause samples none");
  assert.equal(h.diagnostics.snapshot().performance.tick.count, paused, "and counts no tick");
});

test("aiming at no grid for ten seconds writes only the detector's guidance to the help line", async (t) => {
  const h = simulation(t, { grid: null });
  await h.advance(10000);
  assert.equal(h.writes[0], AIMING);
  const later = h.writes.slice(1);
  assert.ok(later.length >= 30, `${later.length} writes, one per detection`);
  assert.deepEqual([...new Set(later)], [GUIDANCE], "no Aligning…, no Grid lost");
  assert.equal(h.reasons().includes("grid-lost"), false, "no grid-lost reset");
});

test("aiming at no grid, a stalled feed is still reported and held on the help line", async (t) => {
  const h = simulation(t, { grid: null });
  await h.advance(1000);
  h.stall(); await h.advance(1000);
  assert.ok(h.reasons().includes("video-stalled"));
  assert.equal(h.help, STALLED);
  h.unstall(); await h.advance(1000);
  assert.equal(h.help, GUIDANCE, "the detector's guidance once frames return");
});

// The heartbeat, not only a tick, applies the settings: on a stalled feed a
// change of them retires the reading at once, not when frames return.
test("a settings change on a stalled feed retires the reading at the next heartbeat", async (t) => {
  const settings = {};
  const h = simulation(t, { settings });
  assert.ok(await h.until(() => h.view.dataset.recognised === "4"));
  h.stall(); await h.advance(700);
  const resets = () => h.reasons().filter((reason) => reason === "settings-or-detection").length;
  const before = resets(), processed = h.camera.stats.scheduling.processed;
  settings.rows = 5; settings.cols = 5;
  await h.advance(250);
  assert.equal(h.camera.stats.scheduling.processed, processed, "no frame was processed");
  assert.equal(resets(), before + 1, "retired by the heartbeat while the feed is stalled");
});

// With automatic reading paused only the guide is tracked, with no reading.
// A stalled feed retires its proof: when frames return, the outline waits for
// a frame verified after the stall.
test("with automatic reading paused, the outline returns after a stall only with a newly verified frame", async (t) => {
  const h = simulation(t, { settings: { enabled: false } });
  assert.ok(await h.until(() => h.view.dataset.overlay === "outline"), "the guide alone is tracked");
  assert.match(h.help, /Automatic reading is paused/);
  h.stall(); await h.advance(700);
  assert.equal(h.view.dataset.overlay, "none");
  // The first frame after the stall is sampled and sent to verification, which
  // takes 300 ms; the proof from before the stall must not bring the outline
  // back meanwhile.
  h.replyDelay(300); h.unstall();
  const verifications = h.posts.filter((p) => p.op === "verify").length;
  await h.advance(150);
  assert.equal(h.posts.filter((p) => p.op === "verify").length, verifications + 1, "a new frame is being verified");
  assert.equal(h.view.dataset.overlay, "none", "the old proof does not show the outline");
  assert.ok(await h.until(() => h.view.dataset.overlay === "outline", 1000), "the newly verified frame does");
});

// performance.overlay: while a grid is found and tracked over the live video,
// the share of the time its outline is drawn and the share with nothing over
// the video: here the grid out of view while its reading is kept (detection
// finds none, so no guide is left). Aiming at nothing and a closed camera do
// not count.
test("the diagnostics share a found grid's live time between its outline and nothing", async (t) => {
  const h = simulation(t, { grid: null });
  const overlay = () => h.diagnostics.snapshot().performance.overlay;
  await h.advance(2000);
  assert.equal(overlay().milliseconds, 0, "aiming at nothing does not count");
  h.aim([120, 110]);
  assert.ok(await h.until(() => h.view.dataset.overlay === "outline"));
  const found = h.now;
  await h.advance(1500);
  h.aim(null); await h.advance(1500);
  assert.equal(h.view.dataset.overlay, "none");
  assert.ok(h.reasons().includes("no-grid") && !h.reasons().includes("grid-lost"), "the reading is kept, the grid not found");
  const share = overlay();
  assert.ok(Math.abs(share.milliseconds - (h.now - found)) <= 110, `${share.milliseconds} ms counted of ${h.now - found}`);
  assert.ok(share.percent.outline >= 40 && share.percent.outline <= 60, `outline ${share.percent.outline} %`);
  assert.ok(share.percent.none >= 40 && share.percent.none <= 60, `none ${share.percent.none} %`);
  h.camera.stop();
  const closed = overlay().milliseconds;
  await h.advance(1000);
  assert.equal(overlay().milliseconds, closed, "a closed camera does not count");
});

// A guide without a reading (here automatic reading paused; also a frame
// with a quality warning) shows the outline too, and counts.
test("the diagnostics count a guide's outline without a reading", async (t) => {
  const h = simulation(t, { settings: { enabled: false } });
  assert.ok(await h.until(() => h.view.dataset.overlay === "outline"));
  await h.advance(1000);
  const share = h.diagnostics.snapshot().performance.overlay;
  assert.ok(share.milliseconds >= 900, `${share.milliseconds} ms`);
  assert.equal(share.percent.outline, 100);
});

// Once a found grid's reading is retired (lost for five seconds) the camera
// aims at nothing again, which performance.overlay does not count: its time
// stops at the reset, though nothing is repainted then and the last adopted
// frame has not aged out yet.
test("the diagnostics stop counting when a lost reading is retired", async (t) => {
  const h = simulation(t);
  assert.ok(await h.until(() => h.view.dataset.recognised === "4"));
  h.aim(null);
  assert.ok(await h.until(() => h.reasons().includes("grid-lost"), 8000), "the reading is retired");
  const overlay = () => h.diagnostics.snapshot().performance.overlay.milliseconds;
  const atReset = overlay();
  assert.ok(atReset > 4000, `the loss itself counted: ${atReset} ms`);
  assert.ok(h.camera.adoptedFrame(), "an adopted frame is still kept");
  await h.advance(3000);
  assert.equal(overlay(), atReset, "aiming at nothing after the reset is not counted");
});

// A camera that has delivered no frame since it started is not a stalled feed:
// it says so itself, and no video-stalled diagnostic is recorded.
test("a camera that delivers no frame holds its own message and reports no stalled feed", async (t) => {
  const h = simulation(t, { grid: null });
  h.video.videoWidth = 0; // A video with no picture yet presents no frame.
  await h.advance(2000);
  assert.equal(h.camera.stats.scheduling.observed, 0);
  assert.equal(h.help, "Waiting for the camera to deliver a picture…");
  assert.equal(h.reasons().includes("video-stalled"), false);
});

// A reading stays while its grid is lost for less than five seconds, also
// through a stalled feed: the heartbeat keeps the loss clock running for it,
// also once the detector has stopped finding a grid (no guide is left).
test("a reading lost through a stalled feed for five seconds is retired, also with no grid detected", async (t) => {
  const h = simulation(t);
  assert.ok(await h.until(() => h.view.dataset.recognised === "4"));
  assert.equal(h.reads.length, 1);
  h.aim(null); // Aimed away: the reading is hidden, and detection finds no grid.
  assert.ok(await h.until(() => h.help === GUIDANCE, 3000));
  h.stall(); await h.advance(6000);
  assert.ok(h.reasons().includes("grid-lost"), "retired while no frame came");
  assert.equal(h.help, STALLED);
  h.aim([120, 110]); h.unstall();
  assert.ok(await h.until(() => h.reads.length === 2, 3000), "the grid back in view is read again");
});
