// A part of the app that does not come, and a browser without WebAssembly: what
// is said, and what is not tried then. In real browsers, one lost file after the
// other: scripts/lost_file_checks.cjs.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import { createOCRRuntime } from "../ocr-runtime.js";
import { createLiveCamera } from "../live-camera.js";
import { recognitionMissing } from "../not-loaded.js";
import { Scanner } from "../scanner.js";

const read = (name) => fs.readFileSync(new URL(`../${name}`, import.meta.url), "utf8");
const IMPOSSIBLE = { message: "This browser cannot read or solve puzzles.",
  detail: "It has WebAssembly switched off, as in an iPhone’s Lockdown Mode. Open the app on another device." };
function withoutWebAssembly(t) {
  const own = Object.getOwnPropertyDescriptor(globalThis, "WebAssembly");
  delete globalThis.WebAssembly;
  t.after(() => Object.defineProperty(globalThis, "WebAssembly", own));
}

test("the browser's own words follow in brackets, without the addresses in them", () => {
  assert.equal(recognitionMissing("Load failed").detail, "It needs one download of about 5 MB. (Load failed)");
  assert.equal(recognitionMissing("The script at 'https://example.test/GridPuzzle/vendor/aaaaaaaaaaaa/tesseract/tesseract.min.js' failed to load.").detail,
    "It needs one download of about 5 MB. (The script at 'tesseract.min.js' failed to load.)");
  assert.equal(recognitionMissing().detail, "It needs one download of about 5 MB.");
});

// These people would be sent online for nothing, or to an update.
test("without WebAssembly no reader is loaded, and that is what is said", async (t) => {
  withoutWebAssembly(t);
  let workers = 0;
  const ocr = createOCRRuntime({ makeWorker() { workers++; }, updateAdvice: (next) => `Use the update, then ${next}.` });
  ocr.prepare();
  await assert.rejects(ocr.recognize({ png: "a" }), IMPOSSIBLE);
  assert.equal(workers, 0);
});

test("without WebAssembly the live camera says so once and tries nothing, and Save picture works", (t) => {
  const document = globalThis.document;
  t.after(() => { globalThis.document = document; });
  const context = new Proxy({}, { get: (_, key) => key === "getImageData" ? (_x, _y, width, height) => ({ width, height, data: new Uint8ClampedArray(width * height * 4) })
    : key === "measureText" ? () => ({ width: 1 }) : () => {}, set: () => true });
  const canvas = () => ({ width: 64, height: 64, dataset: {}, getContext: () => context, setAttribute() {} });
  globalThis.document = { createElement: canvas };
  const lines = [], tried = [], timers = [], help = { set textContent(line) { lines.push(line); } };
  const start = () => {
    lines.length = tried.length = timers.length = 0;
    const live = createLiveCamera({ $: (id) => (id === "camera-help" ? help : { hidden: true }), video: { videoWidth: 64, videoHeight: 64, readyState: 4 }, canvas: canvas(),
      getSettings: () => ({ type: "auto", rows: 9, cols: 9, boxRows: 3, boxCols: 3, enabled: true }),
      detector: { detect() { tried.push("detect"); return new Promise(() => {}); }, cancel() {} },
      reader: { prepare() { tried.push("load the reader"); }, read() { tried.push("read"); return new Promise(() => {}); }, cancel() {} },
      solver: { prepare() { tried.push("load the solver"); }, solve: () => new Promise(() => {}), cancel() {} },
      tracker: { anchor: () => new Promise(() => {}), verify: () => new Promise(() => {}), reset() {} },
      setTimer: (fn) => timers.push(fn), clearTimer() {}, now: () => 0 });
    live.start();
    return live;
  };
  start().stop();
  assert.deepEqual(tried, ["load the reader", "load the solver"]);
  assert.equal(timers.length, 1, "the camera looks for its next picture");
  withoutWebAssembly(t);
  const live = start();
  assert.deepEqual([lines, tried, timers], [[`${IMPOSSIBLE.message} ${IMPOSSIBLE.detail}`], [], []]);
  const { photo, found } = live.capture();
  assert.deepEqual([photo.width, found], [64, null]);
  live.stop();
});

// The question itself threw there, and nobody got an answer for three minutes.
test("the solver's worker answers also where WebAssembly is missing", async () => {
  const messages = [], self = { postMessage: (message) => messages.push(message) };
  vm.runInNewContext(read("solver-worker.js").replace(/^import .*$/m, ""), { self, WebAssembly: undefined,
    fetch: async () => ({ ok: true, arrayBuffer: async () => new ArrayBuffer(8) }) });
  await self.onmessage({ data: { id: 1, puzzle: {} } });
  await self.onmessage({ data: { type: "warm" } });
  assert.deepEqual(messages.map(({ type, result }) => result?.status ?? type), ["status", "error", "warm-error"]);
});

// Where the script of Tesseract's worker does not come, Tesseract gives no
// reason, and the host's answer failed on that: nothing was said for 90 s.
test("a reader whose own worker does not come is answered at once, with a reason", async () => {
  const messages = [], self = { Worker: class { terminate() {} }, location: { href: "https://example.test/ocr-host-worker.js" }, postMessage: (message) => messages.push(message), close() {} };
  vm.runInNewContext(read("ocr-host-worker.js"), { self, URL, Uint8Array, importScripts() { self.Tesseract = { createWorker: () => Promise.reject(undefined) }; } });
  await self.onmessage({ data: { type: "warm" } });
  await self.onmessage({ data: { id: 1, png: new ArrayBuffer(0), keepAlive: true } });
  assert.deepEqual(messages.map((message) => ({ ...message })), [{ error: "worker.min.js did not load", fatal: true }, { id: 1, error: "worker.min.js did not load" }]);
});

test("a picture worker that never answered did not load; one that had answered failed", async (t) => {
  const Worker = globalThis.Worker, workers = [];
  globalThis.Worker = class { constructor() { workers.push(this); } postMessage() {} terminate() {} };
  t.after(() => { globalThis.Worker = Worker; });
  const scanner = new Scanner(), ask = () => scanner.geometry("detect", { image: { data: new Uint8ClampedArray(16), width: 2, height: 2 } });
  const missing = "Image processing could not be loaded. Go online and try again, or reload the app.";
  for (const [event, detail] of [[{}, ""], [{ message: "Importing binding name 'prepareScan' is not found." }, "(Importing binding name 'prepareScan' is not found.)"]]) {
    const lost = ask();
    workers.at(-1).onerror(event);
    await assert.rejects(lost, { message: missing, detail });
  }
  const answered = ask();
  workers.at(-1).onmessage({ data: { result: {} } });
  await answered;
  const failed = ask();
  assert.equal(workers.length, 3, "the same worker");
  workers.at(-1).onerror({});
  await assert.rejects(failed, { message: "Image processing failed" });
});
