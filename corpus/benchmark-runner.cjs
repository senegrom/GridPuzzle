/* Testable benchmark lifecycle. A report is checkpointed before startup, after
   each image, before the cleanup of a run that ended early (interrupted or
   failed) and after cleanup; it remains useful when a later image fails. */
const fs = require("node:fs");
const path = require("node:path");
const { spawn } = require("node:child_process");
const { score, isPerfect, SCORE_VERSION } = require("./score.cjs");
// What ends the page and the browser without the run asking, as the browser
// suites hear it, a clean-up with a time limit, and the word that a browser
// would not close; watch.cjs, unlike the suites' harness, leaves the process's
// signals to the benchmarks, which save their report first (interruptible()).
// And the static server's command line, as the suites start it: Python's own,
// with a listen queue that holds a browser's connections (staticServer()).
const { CLOSE_LIMIT, GONE, cleanUp, markUnclosed, staticServer, watch } = require("../scripts/watch.cjs");
const message = error => error?.message || String(error);
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
// How long an interrupted run's clean-up waits for each close: someone is
// waiting on that Ctrl+C, and a stuck close should not hold them up. A run
// nothing interrupted has CLOSE_LIMIT, since a browser that is only slow is no
// failure; here such a browser is given up on as a stuck one is.
const INTERRUPTED_CLOSE_LIMIT = 5000;
// What a signal during the clean-up of a run nothing interrupted leaves of the
// wait for each close, the one in progress counted from when the process hears
// the signal. Windows ends a process on a closing console about 5 seconds after
// it hears that, and such a run has saved nothing of what its clean-up found,
// nor, when it read every image, how it ended: the two closes a hung browser
// holds up, and the final save, have to fit in those.
const LATE_SIGNAL_CLOSE_LIMIT = 2000;
const MIME = { ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png", ".webp": "image/webp" };

/* Every image with a target file under a corpus root, families, sets and
   names in sorted order: { family, set, name, file, target, mime }. */
function* corpusImages(root) {
  root = path.resolve(root);
  for (const family of fs.readdirSync(root).sort()) {
    const familyDir = path.join(root, family);
    if (!fs.statSync(familyDir).isDirectory()) continue;
    for (const set of fs.readdirSync(familyDir).sort()) {
      const setDir = path.join(familyDir, set);
      if (!fs.statSync(setDir).isDirectory()) continue;
      for (const name of fs.readdirSync(setDir).sort()) {
        const ext = path.extname(name).toLowerCase();
        if (!MIME[ext]) continue;
        const target = path.join(setDir, name.slice(0, -ext.length) + ".json");
        if (fs.existsSync(target)) yield { family, set, name, file: path.join(setDir, name), target, mime: MIME[ext] };
      }
    }
  }
}

function summarize(results) {
  const groups = new Map();
  for (const row of results) {
    const key = `${row.family}/${row.set}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(row);
  }
  return [...groups].sort().map(([key, rows]) => {
    const ok = rows.filter(r => !r.error);
    const sum = field => ok.reduce((n, r) => n + (r[field] || 0), 0);
    const median = values => values.length ? values.sort((a, b) => a - b)[Math.floor(values.length / 2)] : null;
    return { set: key, images: rows.length, failed: rows.length - ok.length,
      gridFound: ok.filter(r => r.grid).length, unconfirmed: ok.filter(r => r.unconfirmed).length,
      printed: sum("printed"), correct: sum("correct"), wrong: sum("wrong"), missed: sum("missed"),
      invented: sum("invented"), unsafe: sum("unsafe"), topologyWrong: sum("topologyWrong"),
      topologyUnsafe: sum("topologyUnsafe"), shapeErrors: sum("shapeErrors"), perfect: ok.filter(isPerfect).length,
      flaggedCorrect: sum("flaggedCorrect"), emptyCells: sum("emptyCells"), flaggedEmpty: sum("flaggedEmpty"),
      medianCornerError: median(ok.filter(r => r.cornerError !== undefined).map(r => r.cornerError)),
      medianMs: median(ok.map(r => r.total)) };
  });
}

// A set's line. An image that failed to read counts among the images, but its
// clues and cells are in no count: without a word on it, a run with failures
// would print better figures than one without.
const summaryLine = (row) => `${row.set}: ${row.correct}/${row.printed} clues (${row.wrong} wrong, ${row.missed} missed, `
  + `${row.invented} invented), ${row.unsafe} unflagged, `
  + `${row.topologyWrong} topology errors, ${row.perfect}/${row.images} perfect, `
  + `grid found ${row.gridFound}/${row.images} (${row.unconfirmed} read through unconfirmed corners), `
  + `flags on ${row.flaggedCorrect} correct clues and ${row.flaggedEmpty}/${row.emptyCells} empty cells, `
  + `corner error ${row.medianCornerError ?? "-"}%, ${row.medianMs} ms`
  + (row.failed ? `, ${row.failed} FAILED to read: their clues are in none of these counts` : "");

// Windows refuses to replace a file that another process holds open (someone
// reading the report to check progress, an editor, a virus scanner): the
// rename fails with EPERM, EACCES or EBUSY until that handle closes. Such a
// hold is brief, so the rename is retried for about five seconds. A report
// still held after that is kept beside it, and the error names that file: the
// final save must not lose every result since the last checkpoint.
const BUSY = new Set(["EPERM", "EACCES", "EBUSY"]);
const pause = ms => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
function writeReport(file, report, { rename = fs.renameSync, attempts = 20, wait = 250 } = {}) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temporary = `${file}.${process.pid}.tmp`;
  let kept = false;
  try {
    fs.writeFileSync(temporary, JSON.stringify(report, null, 1) + "\n");
    for (let attempt = 1; ; attempt++) {
      try { rename(temporary, file); return; }
      catch (error) {
        if (!BUSY.has(error?.code)) throw error;
        if (attempt >= attempts) { kept = true; error.message += `; the report is kept as ${temporary}`; throw error; }
      }
      pause(wait);
    }
  } finally { if (!kept) fs.rmSync(temporary, { force: true }); }
}

async function abortable(promise, signal) {
  if (!signal) return promise;
  let stop;
  const interrupted = new Promise((_, reject) => {
    stop = () => reject(signal.reason || Error("Benchmark interrupted"));
    signal.addEventListener("abort", stop, { once: true });
    if (signal.aborted) stop();
  });
  try { return await Promise.race([promise, interrupted]); }
  finally { signal.removeEventListener("abort", stop); }
}

async function waitForServer(base, getError) {
  for (let attempt = 0; attempt < 80; attempt++) {
    if (getError()) throw getError();
    // HEAD: a response body left unread makes Node 24 assert when the timeout
    // signal fires, and readiness needs only the status.
    try { if ((await fetch(base, { method: "HEAD", signal: AbortSignal.timeout(1000) })).ok) return; } catch {}
    await sleep(100);
  }
  throw Error("Benchmark HTTP server did not become ready");
}

// The signals a benchmark command stops on, each with the exit code of a
// process that a second signal ends: 128 and the signal's number. SIGBREAK is
// Ctrl+Break, which only Windows raises: with nothing listening, its default
// action ends the process at once, with no report but the last checkpoint.
// Node lets every platform listen for it, but os.constants.signals names it
// (21) only on Windows, hence the codes written out.
const STOPS = { SIGHUP: 129, SIGINT: 130, SIGTERM: 143, SIGBREAK: 149 };

/* Runs a command's benchmark, `run(signal)`. The first of the signals in
   STOPS aborts `signal` with "<label> interrupted by <its name>": the run
   stops, saves its report, closes what it opened and saves it again, and the
   command ends as any incomplete run does. A second signal, of any of them,
   ends the process at once, with what the run saved last, also under a runner
   that called a command's main(). It ends it through process.exit(), since
   the default action would skip what listens for the process's exit:
   Playwright's listener, which kills the browser, and the run's, which stops
   the server. What the process did with these signals before the run, it does
   again after it, so a signal after the final save has its default action. */
async function interruptible(label, run) {
  const controller = new AbortController(), stops = new Map();
  for (const [name, code] of Object.entries(STOPS)) {
    stops.set(name, () => {
      if (controller.signal.aborted) process.exit(code);
      controller.abort(Error(`${label} interrupted by ${name}`));
    });
    process.on(name, stops.get(name));
  }
  try { return await run(controller.signal); }
  finally { for (const [name, stop] of stops) process.removeListener(name, stop); }
}

async function runBenchmark({ items, options, scan, output = "browser-artifacts/corpus-benchmark.json",
  base = "http://127.0.0.1:8780/", signal, measure,
  summarizeResults = summarize, reportMetadata = { scoreVersion: SCORE_VERSION } }, dependencies = {}) {
  // The signals are the command's (interruptible() above). Playwright's own
  // handlers, on by default for SIGINT, SIGTERM and SIGHUP (it has none for
  // SIGBREAK), would hear those as well: they close the browser under the
  // run, and on SIGINT end the process with 130 while it saves.
  const launch = dependencies.launch || (() => require("playwright")[options.engine].launch({ headless: true,
    handleSIGINT: false, handleSIGTERM: false, handleSIGHUP: false }));
  const startServer = dependencies.startServer || (() => spawn("python",
    staticServer(new URL(base).port || "80", options.site || "_site"), { stdio: "ignore" }));
  const wait = dependencies.waitForServer || waitForServer;
  const persist = dependencies.writeReport || writeReport;
  const log = dependencies.log || console.log;
  // Both OCR and detection-only measurements use this lifecycle. The callback
  // returns a row without mutating results, so an aborted read cannot append
  // late data after the final report has been saved.
  const measureItem = measure || (async (page, item) => {
    const target = JSON.parse(fs.readFileSync(item.target, "utf8"));
    const reading = await page.evaluate(scan, { data: fs.readFileSync(item.file).toString("base64"),
      mime: item.mime, puzzle: { type: target.puzzle.type, rows: target.puzzle.rows, cols: target.puzzle.cols },
      corners: options.trueCorners ? target.corners || null : null, useTrue: options.trueCorners });
    return { confidence: reading.confidence, grid: reading.grid, geometrySource: reading.geometrySource,
      total: Math.round(reading.total || 0), detected: Math.round(reading.detected || 0), error: reading.error,
      ...(!reading.error ? score(target, reading) : {}) };
  });
  const results = [], cleanupErrors = [];
  let browser, watched, context, server, serverError, failure = null, closing = false, status = "running";
  // A run that ended early lists the images it did not read in `notRun`:
  // they were not run, which is not failing. `ended` is what watch() heard
  // end without the run asking: a page that crashed or closed, a lost browser.
  // `pageErrors` is what it heard the run's pages throw, and it is only a
  // record: a benchmark measures and is no gate, so an uncaught error fails
  // neither an image nor the run. Each save reads both afresh, so the final
  // one holds what was thrown after the last checkpoint.
  const report = () => ({ ...reportMetadata,
    ...(!measure ? { recognition: { type: "reference", dimensions: "reference",
      corners: options.trueCorners ? "reference-when-available" : "detected-or-full-frame",
      clueValues: "not-supplied" } } : {}),
    options, status, totalImages: items.length,
    completedImages: results.length,
    notRun: status === "running" ? [] : items.slice(results.length).map(({ family, set, name }) => ({ family, set, name })),
    failure, ended: watched?.ended ?? [], pageErrors: watched?.errors ?? [], cleanupErrors,
    summary: summarizeResults(results), results });
  // If output cannot be opened, fail before allocating any browser/server.
  persist(output, report());
  // On Linux and macOS the server outlives a process that ends without this
  // run's clean-up, as a second signal ends it, and keeps its fixed port.
  const stopServer = () => { server.kill(); };
  try {
    signal?.throwIfAborted();
    server = startServer();
    process.once("exit", stopServer);
    server.on("error", error => { serverError = error; });
    server.on("exit", (code, reason) => {
      if (!closing) serverError = Error(`Benchmark HTTP server exited: ${code ?? reason}`);
    });
    // Told of an interrupt too, since nothing else stops this poll: left to
    // itself it would keep the process alive through all its attempts.
    await abortable(wait(base, () => serverError || (signal?.aborted ? signal.reason : null)), signal);
    if (serverError) throw serverError;
    // Not abortable: a launch left behind would hold a browser nothing closes,
    // and Playwright gives one three minutes. An interrupt during it stops the
    // run here, since a browser closed with a call in flight can hold the
    // process (see the clean-up below). The two calls after it have no limit
    // on a browser that is up but stuck, so an interrupt ends the wait.
    browser = await launch();
    watched = watch(browser);
    signal?.throwIfAborted();
    context = await abortable(browser.newContext({ serviceWorkers: "block" }), signal);
    const page = await abortable(context.newPage(), signal);
    page.setDefaultTimeout(180000);
    // Whether the page or the browser is gone. A crashed page is neither
    // closed to Playwright nor in a disconnected browser: watch() hears its
    // crash, and a read it interrupts fails with Playwright's word that its
    // target is gone (GONE), which in WebKit can come before the crash.
    const gone = (error) => watched.ended.length > 0 || page.isClosed() || !browser.isConnected()
      || (error !== undefined && GONE.test(message(error)));
    await abortable(page.goto(base), signal);
    await abortable(page.waitForSelector('body[data-ready="true"]'), signal);
    for (const [index, item] of items.entries()) {
      signal?.throwIfAborted();
      if (serverError) throw serverError;
      const row = { family: item.family, set: item.set, name: item.name };
      let itemError;
      try {
        Object.assign(row, await abortable(measureItem(page, item), signal));
      } catch (error) { row.error = message(error); itemError = error; }
      results.push(row);
      // A report still held open after the retries costs this checkpoint,
      // not the run: the next image's checkpoint or the final save writes it.
      // Any other write failure (a full or lost disk) still ends the run.
      try { persist(output, report()); }
      catch (error) {
        if (!BUSY.has(error?.code)) throw error;
        log(`  checkpoint after image ${index + 1} not saved, the report is held open (${message(error)})`);
      }
      // Invalid input is local to this image. An interrupt, or a page or
      // browser that is gone, ends the run: the image being read keeps its
      // error, and the rest are not run, rather than thousands of misleading
      // individual scan failures.
      if (signal?.aborted || gone(itemError))
        throw itemError || signal?.reason || Error("The benchmark's page or browser is gone");
      if ((index + 1) % 25 === 0 || index === items.length - 1) log(`  ${index + 1}/${items.length}`);
    }
    if (serverError) throw serverError;
    status = "complete";
  } catch (error) {
    // Said once, led by what ended, as a browser suite's failure is: after a
    // failure that says its target is gone, lead() waits up to a second for
    // what Playwright reports after it. An interrupted run says it was
    // interrupted, whatever failed with it: a Ctrl+C on a Windows console
    // reaches a browser as it starts, and the launch fails with its whole log.
    const led = watched ? await watched.lead(error) : error;
    failure = message(signal?.aborted ? signal.reason : led);
    status = signal?.aborted ? "interrupted" : "failed";
    // A second signal, or a console window closing on a slow close, can end
    // the process during the clean-up, so a run that ended early, interrupted
    // or failed by itself, says now what ended it and what was not run. A
    // complete run never comes here, and its checkpoints stay as they were.
    // This is one more checkpoint: however it fails it stops no clean-up, and
    // the final save reports a write failure.
    try { persist(output, report()); }
    catch (error) { log(`  checkpoint before the clean-up not saved (${message(error)})`); }
  } finally {
    closing = true;
    // An interrupt, also one that comes during a close, shortens the wait for it.
    const close = async (name, action, listed = () => true) => {
      const shortLimit = status === "interrupted" ? INTERRUPTED_CLOSE_LIMIT : LATE_SIGNAL_CLOSE_LIMIT;
      const failed = await cleanUp(name, action, CLOSE_LIMIT, { signal, shortLimit });
      if (failed && listed()) cleanupErrors.push(failed);
      return failed;
    };
    // Closing the context also terminates its scanner workers. Do not send a
    // new evaluate() to a crashed or stalled page just to cancel the scanner.
    // After an interrupt, also one that comes during it, its failure says
    // nothing: a Ctrl+C on a Windows console reaches the browser too, and
    // Chromium goes down under this close. It still comes first, since WebKit
    // can hang on a close with a call in flight.
    if (context) await close("context", () => context.close(), () => !signal?.aborted);
    // A browser that would not close can keep the process alive for ever. The
    // commands end with exitIfUnclosed(), after the save below.
    if (browser && await close("browser", () => browser.close())) markUnclosed();
    if (server) await close("server", () => server.kill());
    process.removeListener("exit", stopServer);
    if (cleanupErrors.length && status === "complete") status = "failed";
    try { persist(output, report()); }
    catch (error) {
      throw new AggregateError([...(failure ? [Error(failure)] : []), error],
        `Could not save benchmark report${failure ? ` after: ${failure}` : ""}: ${message(error)}`);
    }
  }
  return report();
}
/* Reading a corpus photograph the way the photo flow reads it (web/photo-flow.js),
   for corpus/benchmark.cjs: drawn on white with its long side at most 1600 px,
   read through the corners the detector proposes at any confidence, and with
   every cell flagged when that confidence is 0.8 or less, or when the lattice
   it found has another size than the target's, since the flow then holds the
   corners unconfirmed and highlights every cell of a reading through them
   unchanged. --true-corners reads through the target's outline, pulled onto
   the frame where it lies on or past the edge. */
// photo-flow.js: the photograph's longest side (MAX_SIDE), and the detector
// confidence above which its corners need no confirmation (unconfirmedCorners).
const PHOTO_MAX_SIDE = 1600, CONFIRMED = 0.8;

// The corners a reading goes through, in the scaled photograph, and whether
// the photo flow would hold them unconfirmed: at the detector's confidence of
// 0.8 or less, or at another size than the lattice it found (detectedLayout),
// which the harness always reads at the target's size and never moves.
function readingCorners({ detection, truth, size, trueCorners, puzzle }) {
  if (trueCorners && truth)
    return { unconfirmed: false, corners: truth.map(([x, y]) => ({
      x: Math.min(size.width - 1, Math.max(0, x * size.scale)),
      y: Math.min(size.height - 1, Math.max(0, y * size.scale)) })) };
  const resized = Boolean(detection.rows && detection.cols) && (detection.rows !== puzzle.rows || detection.cols !== puzzle.cols);
  return { unconfirmed: !(detection.confidence > CONFIRMED) || resized, corners: detection.corners };
}

// The reading rules every photo-flow report records, kept in this one place.
// `load`: previews come from the app's own import (importPhoto, with its EXIF
// sizing) and differ for some images from those of the runner's earlier copy
// of the flow's loader. True corners stand for the user's own crop, confirmed
// at any size (an image without a target outline still reads through the
// detector's corners, under its rules).
function photoFlowHarness(options) {
  return { load: "importPhoto", maxSide: PHOTO_MAX_SIDE, confirmedAbove: CONFIRMED, ...(options.trueCorners ? {} : { otherSize: "unconfirmed" }),
    corners: options.trueCorners ? "target, pulled onto the frame" : "detector, any confidence", read: "photoDetail" };
}

// The cells whose digits the photo flow puts under review (state.uncertain in
// web/photo-flow.js readPhoto), which the scorer takes as `uncertain`: the
// reading's digit channel (cellUncertain, which holds every black-cell reading
// too) and, through unconfirmed corners, every cell. Structural review
// (cageUncertain) stays its own channel; the scorer counts it where a flag
// costs a check, not as a flag on a digit (scoreVersion 6).
function photoFlowReview(reading, unconfirmed) {
  const digits = new Set([...(reading.cellUncertain || []), ...(reading.blackReadings || [])]);
  if (unconfirmed) for (const cell of reading.read.cells.keys()) digits.add(cell);
  return { ...reading, uncertain: [...digits] };
}

// In the page, in three steps so that the corners are chosen in Node.
// Use the production bounded importer, including EXIF sizing and safe fallbacks.
// Detect on that preview, then read through photoDetail as the app does.
async function loadPhoto({ data, mime, maxSide }) {
  const { importPhoto } = await import("./photo-import.js");
  const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0)), file = new Blob([bytes], { type: mime });
  try {
    const { image, dimensions } = await importPhoto(file, { maxSide });
    if (window.benchCanvas) window.benchCanvas.width = window.benchCanvas.height = 0;
    window.benchCanvas = image;
    return { width: image.width, height: image.height, natural: dimensions };
  } catch (error) { return { error: `load: ${error.message}` }; }
}
async function detectGrid() {
  const { Scanner } = await import("./scanner.js");
  window.benchScanner ??= new Scanner();
  const started = performance.now();
  try {
    const found = await window.benchScanner.detect(window.benchCanvas);
    return { detected: performance.now() - started,
      detection: { corners: found.corners, confidence: found.confidence, rows: found.rows, cols: found.cols } };
  } catch (error) { return { error: `detect: ${error.message}` }; }
}
async function readGrid({ corners, type, rows, cols }) {
  const { photoDetail } = await import("./photo-detail.js");
  const started = performance.now();
  let detail = null;
  try {
    detail = await photoDetail(window.benchCanvas, corners);
    const result = await window.benchScanner.read(detail.image, detail.corners, type, rows, cols);
    // Both flag channels as the scanner returns them; photoFlowReview turns
    // them into the photo flow's digit review.
    return { ms: performance.now() - started, detail: detail.enhanced, detailNote: detail.note || null,
      read: { cells: result.puzzle.cells, cages: result.puzzle.cages || [],
        clues: result.puzzle.clues || [], inequalities: result.puzzle.inequalities || [],
        black: result.puzzle.black || [] },
      cellUncertain: result.cellUncertain || [], cageUncertain: result.cageUncertain || [],
      blackReadings: (result.blackReadings || []).map((entry) => entry.cell),
      ocr: result.timings ? Math.round(result.timings.ocr) : null };
  } catch (error) { return { error: `read: ${error.message}`, detail: detail?.enhanced ?? null }; }
  finally { detail?.release(); }
}

// The preview's size, and its scale from the original's pixels (the side
// ratio, which a quarter turn from EXIF orientation leaves unchanged).
function previewSize(loaded) {
  return { width: loaded.width, height: loaded.height,
    scale: Math.max(loaded.width, loaded.height) / Math.max(loaded.natural.width, loaded.natural.height) };
}

// Configuration and provenance accompany even an interrupted photo-flow run.
function photoFlowMetadata(options) {
  return { scoreVersion: SCORE_VERSION, harness: photoFlowHarness(options),
    recognition: { type: "reference", dimensions: "reference",
      corners: options.trueCorners ? "reference-when-available" : "detector-proposal", clueValues: "not-supplied" } };
}

async function photoFlowMeasure(page, item, options) {
  const target = JSON.parse(fs.readFileSync(item.target, "utf8")), { puzzle } = target;
  const loaded = await page.evaluate(loadPhoto, { data: fs.readFileSync(item.file).toString("base64"), mime: item.mime, maxSide: PHOTO_MAX_SIDE });
  if (loaded.error) return { error: loaded.error };
  const size = previewSize(loaded), found = await page.evaluate(detectGrid);
  if (found.error) return { error: found.error };
  const { detection } = found,
    { corners, unconfirmed } = readingCorners({ detection, truth: target.corners, size, trueCorners: options.trueCorners, puzzle });
  const reading = await page.evaluate(readGrid, { corners, type: puzzle.type, rows: puzzle.rows, cols: puzzle.cols });
  const row = { confidence: detection.confidence, grid: detection.confidence > CONFIRMED, unconfirmed,
    geometrySource: options.trueCorners && target.corners ? "reference" : "detector-proposal",
    detectedRows: detection.rows || 0, detectedCols: detection.cols || 0,
    width: size.width, height: size.height, detail: reading.detail ?? null, ...(reading.detailNote ? { detailNote: reading.detailNote } : {}),
    detected: Math.round(found.detected), total: Math.round(found.detected + (reading.ms || 0)) };
  if (reading.error) return { ...row, error: reading.error };
  // Corner error is scored for a found grid, in the target's own pixels.
  const reported = row.grid ? detection.corners.map((p) => [p.x / size.scale, p.y / size.scale]) : null;
  return { ...row, ocr: reading.ocr, ...score(target, photoFlowReview({ ...reading, corners: reported }, unconfirmed)) };
}

// The corpus images a benchmark reads: by family, set and variant, a --list file
// of "set/name" lines, and a limit.
function selectImages(options) {
  const found = [], listed = options.list ? new Set(fs.readFileSync(options.list, "utf8").split(/\r?\n/).filter(Boolean)) : null;
  for (const item of corpusImages(options.corpus)) {
    if (listed && !listed.has(`${item.set}/${item.name}`)) continue;
    if (options.family && item.family !== options.family) continue;
    if (options.set && item.set !== options.set) continue;
    if (options.variant && !item.name.includes(`-${options.variant}.`)) continue;
    found.push(item);
  }
  return options.limit ? found.slice(0, options.limit) : found;
}

module.exports = { INTERRUPTED_CLOSE_LIMIT, LATE_SIGNAL_CLOSE_LIMIT, corpusImages, interruptible, runBenchmark, summarize, summaryLine, writeReport, selectImages,
  previewSize, readingCorners, readGrid, photoFlowReview, photoFlowMeasure, photoFlowHarness, photoFlowMetadata,
  PHOTO_MAX_SIDE, CONFIRMED };
