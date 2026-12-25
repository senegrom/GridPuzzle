/* Real browsers and HTTP server: one corrupt image must not discard the valid
   images before/after it, --live measures the live camera's quick path, not
   the photograph's: on a lattice of dots, which only the photograph's path
   reads, its column finds no grid, and the real command, in a process of its
   own, keeps its report when it is interrupted during a read and ends by
   itself, also when its browser will not close, and a second signal leaves
   nothing running. Invoked by the permanent scanner-settings gate. */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const zlib = require("node:zlib");
const { execFile, spawn } = require("node:child_process");
const { items, parseOptions, runDetectionBenchmark } = require("../corpus/detect_benchmark.cjs");
const { writeReport } = require("../corpus/benchmark-runner.cjs");
const { running, sleep, temporaryDirectory, watch } = require("./harness.cjs");
const { staticServer } = require("./watch.cjs");

// An 8-bit greyscale PNG of `width` x `height` pixels.
function greyPng(width, height, pixel) {
  const chunk = (type, data) => {
    const out = Buffer.alloc(12 + data.length);
    out.writeUInt32BE(data.length, 0); out.write(type, 4, "latin1"); data.copy(out, 8);
    out.writeUInt32BE(zlib.crc32(out.subarray(4, 8 + data.length)), 8 + data.length);
    return out;
  };
  const header = Buffer.alloc(13), rows = Buffer.alloc((width + 1) * height);
  header.writeUInt32BE(width, 0); header.writeUInt32BE(height, 4); header[8] = 8; // depth 8, colour type 0, no interlace
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) rows[y * (width + 1) + 1 + x] = pixel(x, y);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", header),
    chunk("IDAT", zlib.deflateSync(rows)), chunk("IEND", Buffer.alloc(0))]);
}
// A Slitherlink grid of 10 x 10 cells of 44 pixels, drawn only as 5-pixel dots
// at its lattice points: the lattice web/tests/grid-lines.test.js finds,
// without its clue strokes and caption.
const DOTS = { side: 640, cell: 44, origin: 70, cells: 10 };
function dotLattice({ side, cell, origin, cells } = DOTS) {
  return greyPng(side, side, (x, y) => {
    const dx = (x - origin + cell * 2) % cell, dy = (y - origin + cell * 2) % cell,
      near = (d) => Math.min(d, cell - d), inside = (v) => v >= origin - 2 && v <= origin + cells * cell + 2;
    return inside(x) && inside(y) && near(dx) ** 2 + near(dy) ** 2 <= 5 ? 30 : 246;
  });
}

// A command that has not ended after this long hangs. It takes seconds, and a
// loaded machine may take the three minutes the runner gives its page.
const ENDS_WITHIN = 240000;

/* What the command's process loads first, with --require. Once a checkpoint
   has put an image in `report`, with the next image's read in flight, it notes
   the processes Node has started in `processes` and raises `signal`: a real
   one where there are real signals. On Windows process.kill() just ends the
   process, so there what listens for the signal is called directly, as it
   would be. `second` is raised a second later, which is during the clean-up
   of a browser that will not close. `unclosable` makes the browser's close
   never settle, with the browser left running. */
const interrupter = ({ engineName, signal, second, report, processes, unclosable }) => `
const fs = require("node:fs"), { ChildProcess } = require("node:child_process");
const { renameSync } = fs;
const raise = (name) => { if (process.platform === "win32") process.emit(name, name); else process.kill(process.pid, name); };
let raised = false;
fs.renameSync = (from, to) => {
  renameSync(from, to);
  if (raised || to !== ${JSON.stringify(report)} || !JSON.parse(fs.readFileSync(to, "utf8")).completedImages) return;
  raised = true;
  const started = process._getActiveHandles().filter((handle) => handle instanceof ChildProcess).map(({ pid }) => pid);
  fs.writeFileSync(${JSON.stringify(processes)}, JSON.stringify(started));
  setImmediate(raise, "${signal}");
  ${second ? `setTimeout(raise, 1000, "${second}");` : ""}
};
${unclosable ? `const engine = require(require.resolve("playwright", { paths: [process.cwd()] }))["${engineName}"], { launch } = engine;
engine.launch = async function (...args) {
  const browser = await launch.apply(this, args);
  browser.close = () => new Promise(() => {});
  return browser;
};` : ""}`;

/* Runs the real command on the corpus under `root`, in a process of its own,
   and checks how `signal` during a read ended it: by itself, with exit code 1,
   its report final and every process Node started for it gone. Playwright's
   handlers, left on, end such a run on SIGINT with exit code 130 and either a
   false entry in cleanupErrors or a report that still says "running"; on
   SIGTERM and SIGHUP they close the browser under it. With
   `second`, the name and exit code of a signal raised during its clean-up,
   that signal ended it: with its code and the report the run saved before its
   clean-up, which says what ended it but not what the clean-up found, and
   nothing left either, though on Linux the server outlives a process that
   just exits. */
async function interruptedCommand(engineName, root, { signal, unclosable = false, second: [secondSignal, secondCode] = [] }) {
  const how = `${engineName}, ${signal}${secondSignal ? ` then ${secondSignal}` : ""}${unclosable ? " on a browser that will not close" : ""}`,
    name = `${engineName}-detection-${signal}${secondSignal ? `-${secondSignal}` : ""}`;
  const report = `browser-artifacts/${name}.json`, processes = path.join(root, `${name}.json`), preload = path.join(root, `${name}.cjs`);
  const args = ["--corpus", root, "--engine", engineName, "--out", report], started = Date.now();
  fs.rmSync(report, { force: true });
  fs.writeFileSync(preload, interrupter({ engineName, signal, second: secondSignal, report, processes, unclosable }));
  const { code, killed, stderr } = await new Promise((resolve) => execFile(process.execPath,
    ["--require", preload, "corpus/detect_benchmark.cjs", ...args], { timeout: ENDS_WITHIN },
    (error, stdout, stderr) => resolve({ code: error ? error.code ?? error.signal : 0, killed: error?.killed ?? false, stderr })));
  assert.equal(killed, false, `${how}: the command did not end by itself within ${ENDS_WITHIN} ms: ${stderr}`);
  const saved = JSON.parse(fs.readFileSync(report, "utf8")), images = items(parseOptions(args)).map(({ family, set, name }) => ({ family, set, name }));
  assert.equal(saved.status, "interrupted", `${how}: ${stderr}`);
  assert.equal(saved.failure, `Detection benchmark interrupted by ${signal}`, how);
  assert.deepEqual(saved.cleanupErrors, unclosable && !secondSignal ? ["browser: browser cleanup timed out"] : [], how);
  assert.ok(saved.completedImages >= 1 && saved.completedImages < images.length, `${how}: ${saved.completedImages} images`);
  assert.deepEqual(saved.notRun, images.slice(saved.completedImages), how);
  assert.deepEqual([saved.ended, saved.pageErrors], [[], []], how);
  assert.equal(code, secondCode ?? 1, `${how}: ${stderr}`);
  const left = JSON.parse(fs.readFileSync(processes, "utf8"));
  assert.ok(left.length >= 2, `${how}: the server and the browser: ${left}`);
  for (const stop = Date.now() + 10000; left.some(running) && Date.now() < stop;) await sleep(100);
  assert.deepEqual(left.filter(running), [], `${how}: no process Node started for the run is left running`);
  return { signal, second: secondSignal ?? null, unclosable, exit: code, seconds: Math.round((Date.now() - started) / 100) / 10, completedImages: saved.completedImages };
}

module.exports = async function detectionFailure(engineName, png) {
  const engine = require("playwright")[engineName];
  // The harness removes it as scanner_settings' process exits, on a signal
  // too.
  const corpus = temporaryDirectory("gridpuzzle-real-detection-"), root = corpus.directory;
  let browser, server, watched;
  try {
    const folder = path.join(root, "sudoku", "decode-failure"); fs.mkdirSync(folder, { recursive: true });
    const target = { puzzle: { type: "sudoku", rows: 6, cols: 6 }, corners: [[0,0],[599,0],[599,599],[0,599]] };
    for (let n = 0; n < 3; n++) {
      fs.writeFileSync(path.join(folder, `${n}.png`), n === 1 ? Buffer.from("not a PNG") : Buffer.from(png, "base64"));
      fs.writeFileSync(path.join(folder, `${n}.json`), JSON.stringify(target));
    }
    const dots = path.join(root, "slitherlink", "dot-lattice"), end = DOTS.origin + DOTS.cells * DOTS.cell;
    fs.mkdirSync(dots, { recursive: true });
    fs.writeFileSync(path.join(dots, "0.png"), dotLattice());
    fs.writeFileSync(path.join(dots, "0.json"), JSON.stringify({ puzzle: { type: "slitherlink", rows: DOTS.cells, cols: DOTS.cells },
      corners: [[DOTS.origin, DOTS.origin], [end, DOTS.origin], [end, end], [DOTS.origin, end]] }));
    const options = parseOptions(["--corpus", root, "--engine", engineName, "--live",
      "--out", `browser-artifacts/${engineName}-detection-failure.json`]);
    const checkpoints = [];
    const report = await runDetectionBenchmark({ items: items(options), options }, {
      async launch() { browser = await engine.launch({ headless: true }); watched = watch(browser); return browser; },
      startServer() {
        server = spawn(process.execPath, staticServer(8782, "_site"), { stdio: "ignore" });
        return server;
      },
      writeReport(file, value) { checkpoints.push(value.completedImages); writeReport(file, value); },
      log() {},
    });
    // The page's uncaught errors first, as watch() collects them: one that
    // broke the run explains what fails after it.
    assert.deepEqual(watched?.errors ?? [], [], `${engineName}: uncaught page errors in the detection check`);
    assert.equal(report.status, "complete"); assert.equal(report.completedImages, 4);
    assert.deepEqual(report.live, { scale: 640, thorough: false });
    assert.deepEqual(report.closer, { scale: 960, copies: false });
    const row = (set, name) => report.results.find(r => r.set === set && r.name === name);
    const summary = set => report.summary.filter(s => s.set === set);
    // The corrupt image fails alone, in every column.
    assert.ok(row("decode-failure", "0.png").at640); assert.ok(row("decode-failure", "1.png").error);
    assert.ok(row("decode-failure", "2.png").at1600); assert.ok(row("decode-failure", "2.png").live);
    assert.deepEqual(summary("sudoku/decode-failure").map(s => [s.scale, s.thorough, s.images, s.failed]),
      [[640, undefined, 3, 1], [1600, undefined, 3, 1], [640, false, 3, 1], [960, undefined, 3, 1]]);
    // The dots are a grid to the photograph's path at both scales and to the live
    // camera's closer look, and none to its usual one, which has no dot lattice.
    const lattice = row("dot-lattice", "0.png");
    for (const at of [lattice.at640, lattice.at1600])
      assert.ok(at.confidence >= .9 && at.sizeOk && at.error <= 3, `the photograph's path reads the dots: ${JSON.stringify(at)}`);
    assert.ok(lattice.live.confidence < .9 && !lattice.live.sizeOk, `the live camera's usual look reads no dots: ${JSON.stringify(lattice.live)}`);
    assert.ok(lattice.closer.confidence >= .9 && lattice.closer.sizeOk, `its closer look reads them: ${JSON.stringify(lattice.closer)}`);
    assert.deepEqual(summary("slitherlink/dot-lattice").map(s => [s.scale, s.thorough, s.good]),
      [[640, undefined, 1], [1600, undefined, 1], [640, false, 0], [960, undefined, 1]]);
    assert.deepEqual(report.cleanupErrors, []);
    assert.deepEqual(report.pageErrors, []);
    assert.deepEqual(checkpoints, [0,1,2,3,4,4]);
    assert.deepEqual(JSON.parse(fs.readFileSync(options.out)), report);
    assert.equal(browser.isConnected(), false);
    if (server.exitCode === null && server.signalCode === null) {
      await new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(Error("benchmark server did not stop")), 5000);
        server.once("exit", () => { clearTimeout(timer); resolve(); });
      });
    }
    watched.check(engineName);
    const interrupted = [await interruptedCommand(engineName, root, { signal: "SIGINT" }),
      await interruptedCommand(engineName, root, { signal: "SIGHUP", unclosable: true }),
      await interruptedCommand(engineName, root, { signal: "SIGTERM", unclosable: true, second: ["SIGTERM", 143] })];
    return { checkpoints, completed: 4, decodeFailures: 1, browserClosed: true, serverStopped: true,
      dotLattice: { at640: lattice.at640, live: lattice.live }, interrupted };
  } catch (error) {
    throw watched ? await watched.lead(error) : error;
  } finally {
    // Only after a failure: the runner closes the browser, or gives up on it
    // for its report, and the checks above fail when it is still connected.
    if (browser?.isConnected()) await watched.close(engineName);
    if (server && server.exitCode === null && server.signalCode === null) server.kill();
    corpus.remove();
  }
};
module.exports.dotLattice = dotLattice;
