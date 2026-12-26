import { createMetricWindow } from "./scan-metrics.js";
const STAGES = new Set(['idle','detecting','quality','tracking','preparing','reading','checking','solving','complete','error']);
const REASONS = new Set(['ready','no-digits','started','stopped','reset','settings-or-detection','grid-lost','content-changed',
  'found','no-grid','small','blur','contrast','full-read','targeted','identical-crops','ocr-complete','read-complete',
  'retry-skipped','retry-exhausted','video-stalled','clearer-frame-needed','targeted-complete','retry-expired','retry-rejected','retry-failed','retry-timeout',
  'full-retry-failed','full-retry-timeout',
  'worker-error','worker-paused','worker-backoff','worker-restarted','tracking-pending','unique','multiple','no-solution','invalid','unfinished','out-of-time','failed','cancelled',
  'manual-corners','review-required','auto-solve-off','alignment-rejected','frozen','cleared','camera-released','tracking-transport',
  'tracking-late','grid-sideways','grid-upside-down','grid-cut']);
const MISMATCHES = new Set(['cell-content','structural-content','invalid-content','geometry-mismatch','missing-anchor']);
// The live camera's data-overlay modes over live video.
const OVERLAYS = ['none','outline'];
// How tracking pixels reach the worker, and why (live-tracker.js).
const TRANSPORTS = ['bitmap','imagedata'];
const TRANSPORT_REASONS = ['probe','mismatch','no-pixels','unreadable','no-bitmaps','probe-failed',
  'timeout','refused','untransferable','unmade','unanswered'];
// The tracking section's fields of the latest verification's frame (tracking()).
const FRAME_KEYS = ['frame','ageMilliseconds','verified','tier','mismatch','region'];
// The handshake probe's values read back on a mismatch: channel values of the
// tracker's synthetic 2 x 2 probe (never camera pixels), at most 64.
const probeValues = value => Array.isArray(value) && value.length <= 64 && value.every(v => Number.isInteger(v) && v >= 0 && v <= 255) ? [...value] : null;
const indices = (value, max = 625) => Array.isArray(value) ? [...new Set(value.filter(i => Number.isInteger(i) && i >= 0 && i < 625))].slice(0, max) : [];
const number = value => Number.isFinite(value) ? Math.round(value * 100) / 100 : null;
const settingsOf = value => {
  const out = {};
  // `playing`: Editing was set to Play, where the live camera only reads.
  for (const key of ['type','rows','cols','boxRows','boxCols','enabled','autoSolve','playing','freezeWait']) {
    const v = value?.[key];
    if (key === 'type') { if (typeof v === 'string' && /^[a-z]{1,24}$/.test(v)) out[key] = v; }
    else if (typeof v === 'boolean' || (Number.isInteger(v) && v >= 0 && v <= 25)) out[key] = v;
  }
  return out;
};
function readingOf(found) {
  const p = found?.puzzle;
  if (!p || !Array.isArray(p.cells) || p.cells.length > 625) return null;
  return { ...settingsOf(p), cells: p.cells.map(v => v === '#' || v === null || (Number.isInteger(v) && v >= 0 && v <= 625) ? v : null),
    cellUncertain: indices(found.cellUncertain ?? found.uncertain), cageUncertain: indices(found.cageUncertain),
    markedCells: indices(found.markedCells), needsReview: !!found.needsReview,
    // Quarter turns the scanner turned a still photograph's reading by itself.
    turns: [1, 2, 3].includes(found.turns) ? found.turns : 0 };
}

// In-memory, bounded and allowlisted. No image bytes, original filenames,
// URLs, stack traces, user notes, Play answers or solver solutions enter here.
export function createScanDiagnostics({ now = () => performance.now(), build = '__BUILD_ID__' } = {}) {
  let started = now(), source = 'none', settings = {}, stage = 'idle', reason = 'ready', reading = null, geometry = null;
  let events = [], timings = {}, stageAt = started, counters = {}, tracking = {}, scheduling = {};
  let paintMetrics = createMetricWindow(), workerMetrics = createMetricWindow(), ageMetrics = createMetricWindow();
  let tickMetrics = createMetricWindow(), transportMetrics = createMetricWindow();
  let paintRequests = 0, lastMetricFrame = -1, firstReading = null;
  // Milliseconds of live time per overlay mode while a grid is tracked, and
  // the mode in force since overlayAt (null: not counted).
  let overlayTimes = {}, overlayMode = null, overlayAt = 0;
  const listeners = new Set();
  function overlayShare() {
    const times = { ...overlayTimes };
    if (overlayMode) times[overlayMode] = (times[overlayMode] ?? 0) + now() - overlayAt;
    const total = OVERLAYS.reduce((sum, mode) => sum + (times[mode] ?? 0), 0);
    return { milliseconds: number(total), percent: Object.fromEntries(OVERLAYS.map(mode => [mode, total ? number(100 * (times[mode] ?? 0) / total) : null])) };
  }
  function notify() { for (const listener of listeners) { try { listener(); } catch { /* Diagnostics cannot interrupt scanning. */ } } }
  // The tracker's part of the tracking section: its counts, and the transport
  // tracking used last, why (with the probe's values on a mismatch), and how
  // long that worker's handshake took from its start. A reset (the freeze,
  // Clear, a close) leaves the tracker none until its next worker decides,
  // which must not erase the one the scan used.
  function trackerOf(stats) {
    const decided = TRANSPORTS.includes(stats?.transport);
    const transport = decided ? stats.transport : tracking.transport ?? null;
    const transportReason = decided ? (TRANSPORT_REASONS.includes(stats.transportReason) ? stats.transportReason : null) : tracking.transportReason ?? null;
    const handshakeMilliseconds = decided ? number(stats.handshakeMilliseconds) : tracking.handshakeMilliseconds ?? null;
    const probePixels = decided ? probeValues(stats.probePixels) : tracking.probePixels ?? null;
    const out = {};
    // refusedFrames and unmadeFrames: the camera session's frames lost to a
    // bitmap the worker could not read back (refusedIncomplete, refusedBlank,
    // refusedFailed: by the worker's reason) or the camera could not make
    // (REFUSAL_LIMIT in live-tracker.js); blankReadbacks: those lost to a
    // readback of the camera's own with no picture. Kept by the tracker across
    // resets.
    for (const key of ['submitted','completed','dropped','failures','milliseconds','transportMilliseconds','active','queuedFrames','queuedAnchors',
      'refusedFrames','refusedIncomplete','refusedBlank','refusedFailed','unmadeFrames','blankReadbacks']) out[key] = number(stats?.[key]);
    out.transport = transport; out.transportReason = transportReason; out.handshakeMilliseconds = handshakeMilliseconds;
    out.probePixels = probePixels;
    return out;
  }
  function event(value) {
    const next = STAGES.has(value.stage) ? value.stage : stage, again = next === stage;
    const why = REASONS.has(value.reason) ? value.reason : 'failed';
    if (value.background !== true && next !== stage) { timings[stage] = (timings[stage] ?? 0) + now() - stageAt; stageAt = now(); stage = next; }
    const entry = { milliseconds: number(now() - started), stage: next, reason: why, ...(value.background ? {background:true} : {}) };
    if (value.targets) entry.targets = indices(value.targets, 12);
    if (MISMATCHES.has(value.mismatch)) entry.mismatch = value.mismatch;
    if (Number.isInteger(value.region) && value.region >= 0 && value.region < 4096) entry.region = value.region;
    if (why === 'alignment-rejected') counters.unmatchedCandidates = (counters.unmatchedCandidates ?? 0) + 1;
    // `read`: the regions that returned any text.
    for (const key of ['regions','read','calls','changed']) if (Number.isInteger(value[key]) && value[key] >= 0 && value[key] <= 10000) entry[key] = value[key];
    if (value.cancelledRead) counters.cancelledReads = (counters.cancelledReads ?? 0) + 1;
    if (value.cancelledSolve) counters.cancelledSolves = (counters.cancelledSolves ?? 0) + 1;
    if (stage === 'reading' && value.regions === undefined && ['full-read','targeted'].includes(why)) {
      const key = why === 'targeted' ? 'targetedReads' : 'fullReads'; counters[key] = (counters[key] ?? 0) + 1;
    }
    if (value.found) reading = readingOf(value.found);
    if (firstReading === null && why === 'read-complete' && reading && !value.found?.refining)
      firstReading = number(now() - started);
    // The camera's next look at the same stage does not take back what the last
    // one said: the panel's answer would flicker.
    if (!value.background && !(why === 'started' && again)) reason = value.found?.unreadable ? 'no-digits' : why;
    const previous = events.at(-1);
    if (!previous || previous.stage !== next || previous.reason !== why || previous.mismatch !== entry.mismatch || previous.region !== entry.region || JSON.stringify(previous.targets) !== JSON.stringify(entry.targets) || value.calls !== undefined) {
      events.push(entry); events = events.slice(-64); notify();
    }
  }
  return {
    begin(kind, value) {
      started = stageAt = now(); source = ['live','photo'].includes(kind) ? kind : 'none'; settings = settingsOf(value);
      stage = 'idle'; reason = 'ready'; reading = geometry = null; events = []; timings = {}; counters = {}; tracking = {}; scheduling = {};
      paintMetrics = createMetricWindow(); workerMetrics = createMetricWindow(); ageMetrics = createMetricWindow();
      tickMetrics = createMetricWindow(); transportMetrics = createMetricWindow();
      paintRequests = 0; lastMetricFrame = -1; firstReading = null;
      overlayTimes = {}; overlayMode = null; notify();
    },
    event,
    configure(value) { settings = settingsOf(value); reading = geometry = null; notify(); },
    geometry(found) {
      geometry = { rows: number(found.rows), cols: number(found.cols), confidence: number(found.confidence),
        width: number(found.width), height: number(found.height),
        coordinateSpace: ['source-preview', 'detector-input'].includes(found.coordinateSpace) ? found.coordinateSpace : null,
        corners: Array.isArray(found.corners) && found.corners.length === 4 ? found.corners.map(p => ({x:number(p.x),y:number(p.y)})) : null,
        quality: found.quality ? { score: number(found.quality.score), contrast: number(found.quality.contrast),
          cellPixels: number(found.quality.cellPixels), weakCells: indices(found.quality.weakCells),
          reason: ['small','blur','contrast'].includes(found.quality.reason) ? found.quality.reason : null } : null };
      notify();
    },
    rendering(value) {
      paintRequests++;
      if (value.painted) paintMetrics.add(value.milliseconds);
    },
    // Main-thread milliseconds of each camera frame the live camera sampled.
    ticking(milliseconds) { tickMetrics.add(milliseconds); },
    // The live view's overlay from now on: a data-overlay mode while a grid
    // is tracked over live video, null otherwise (aiming at nothing, frozen,
    // closed). The time since the last call goes to the mode then in force.
    overlay(mode) {
      const time = now();
      if (overlayMode) overlayTimes[overlayMode] = (overlayTimes[overlayMode] ?? 0) + time - overlayAt;
      overlayMode = OVERLAYS.includes(mode) ? mode : null; overlayAt = time;
    },
    tracking(stats, frame) {
      if (Number.isSafeInteger(frame.frame) && frame.frame > lastMetricFrame) {
        lastMetricFrame = frame.frame;
        workerMetrics.add(stats?.milliseconds); transportMetrics.add(stats?.transportMilliseconds); ageMetrics.add(frame.age);
      }
      tracking = trackerOf(stats);
      tracking.frame = number(frame.frame); tracking.ageMilliseconds = number(frame.age); tracking.verified = !!frame.matched;
      tracking.tier = frame.stale ? 'delayed' : 'live';
      if (MISMATCHES.has(frame.rejection?.reason)) {
        tracking.mismatch = frame.rejection.reason;
        const region = frame.rejection.region;
        if (Number.isInteger(region) && region >= 0 && region < 4096) tracking.region = region;
      }
    },
    // Between verifications (a frame lost to its pixels, bitmaps given up),
    // which tracking() alone would report only at the next one: the tracker's
    // counts and transport now. The fields of the latest verification's frame
    // stay, and no metric is added.
    trackingStats(stats) {
      const frame = Object.fromEntries(FRAME_KEYS.filter(key => Object.hasOwn(tracking, key)).map(key => [key, tracking[key]]));
      tracking = { ...trackerOf(stats), ...frame };
    },
    scheduling(stats) {
      scheduling = { mode: stats.mode === 'video-frame' ? 'video-frame' : 'fallback', fresh: !!stats.fresh, callbackStalled: !!stats.callbackStalled };
      for (const key of ['observed','processed','skipped','duplicates','intervalMilliseconds','fallbacks']) scheduling[key] = number(stats[key]);
    },
    snapshot() {
      return structuredClone({ format: 'gridpuzzle-diagnostic', version: 1, build, source, settings, stage, reason,
        elapsedMilliseconds: number(now() - started),
        stageMilliseconds: Object.fromEntries(Object.entries({...timings, [stage]: (timings[stage] ?? 0) + now() - stageAt}).map(([k,v]) => [k, number(v)])),
        counters, tracking, scheduling,
        performance: { firstCompletedReadingMilliseconds: firstReading, paintRequests,
          rendering: paintMetrics.snapshot(), tick: tickMetrics.snapshot(), overlay: overlayShare(), trackingWorker: workerMetrics.snapshot(),
          trackingTransport: transportMetrics.snapshot(), trackingFrameAge: ageMetrics.snapshot() }, geometry, lastReading: reading, events,
        privacy: { includesImage: false, automaticUpload: false, includesSolutions: false } });
    },
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
  };
}

export const STAGE_LABELS = Object.freeze({ idle: 'Ready', detecting: 'Finding the grid', quality: 'Checking image quality',
  tracking: 'Aligning and checking the current grid', preparing: 'Preparing the clue crops', reading: 'Reading printed clues',
  checking: 'Checking the readings', solving: 'Solving', complete: 'Finished', error: 'Could not complete this scan' });
export const REASON_LABELS = Object.freeze({ stopped: 'The camera is off.', cancelled: 'The last task was stopped before it was done.',
  found: 'The grid was found.',
  'manual-corners': 'The grid was not found for certain. Put the four corners on it, then read the puzzle.',
  'no-grid': 'No convincing grid found. Keep all four corners in view, or save a picture and set them yourself.',
  'grid-cut': 'The grid comes close to the edge of the picture, so rows or columns may be missing. Move back until there is paper around all of it, or set its size if that is all of it.',
  small: 'The numbers occupy too few pixels. Move closer.', blur: 'The printed clues are blurred. Hold still.',
  contrast: 'The clues have low contrast. Change the light or camera angle.',
  'clearer-frame-needed': 'Some clues need a clearer view. The camera goes on reading while you hold the grid in view; save the picture to check them yourself.',
  'worker-paused': 'Tracking paused after repeated failures. Restart live scanning or save a picture for manual review.',
  'worker-backoff': 'Tracking will retry after a short delay. You can still capture a picture.',
  'worker-restarted': 'Live tracking restarted. A fresh frame and puzzle verification are required.',
  'worker-error': 'Background tracking failed. Capture a picture for manual review or restart the camera.',
  'content-changed': 'The printed content changed. Old readings were retired.',
  'grid-lost': 'The grid was lost. Old readings are not being displayed.',
  'identical-crops': 'The retry has the same crop pixels; no additional OCR evidence was counted.',
  'alignment-rejected': 'A grid was detected, but its printed content did not match between frames. Capture a single picture for review; the report records the rejected region when available.',
  'no-digits': 'Printed marks were found, but none could be read as a digit. The app may not know this print. If an update of the app is offered, install it and read again. The report holds the counts and the app’s version.',
  'no-solution': 'These transcribed clues have no solution. Check the readings and puzzle rules.',
  multiple: 'These clues allow more than one solution. Check for a missing clue or rule.',
  unfinished: 'Search ended before a definitive result.',
  'out-of-time': 'The search ran out of the time the live view has. Check for a missed or wrong clue, or solve in the editor, which has longer.', 'review-required': 'Check the clues and confirm the rules.',
  'auto-solve-off': 'Clues can be read without revealing a solution.',
  'retry-skipped': 'No new crop evidence was read. The OCR retry allowance is unchanged; waiting for a clearer frame.',
  'retry-exhausted': 'Automatic retries finished. Capture to review the remaining clues manually.',
  'retry-timeout': 'The clue retry timed out. The previous reading is retained and only shown while verified.',
  'retry-failed': 'The clue retry failed. The previous reading is retained; capture to review.',
  'full-retry-timeout': 'Reading the grid again took too long. The previous reading is retained; capture to review.',
  'full-retry-failed': 'The grid could not be read again. The previous reading is retained; capture to review.',
  'video-stalled': 'The camera has stopped presenting new frames. Old overlays are hidden; resume the camera or capture for review.',
  'retry-rejected': 'The retry did not match the original puzzle; its readings were not applied.',
  'targeted-complete': 'The selected clue proposals were refreshed. They still require review.',
  frozen: 'The solution preview is frozen on the verified picture it was found on. Nothing is scanned until Clear.',
  cleared: 'Clear discarded the frozen solution and its reading; the camera is scanning again.',
  'camera-released': 'The camera was turned off while the solution was frozen. Clear turns it back on.',
  'tracking-transport': 'Bitmaps could not reach background tracking, so tracking reads the camera pixels on the main thread from now on and started again from a fresh frame.',
  'tracking-late': 'Background tracking answered, but too late to show: this grid takes too long to track live on this device. Save a picture to read it in the editor.',
  'grid-sideways': 'The grid looks sideways: its numbers read poorly and look wider than tall. The live camera never turns a reading, and a clearer frame cannot help: turn the page or the phone, or save the picture and review it. Read puzzle under Adjust scan checks which way up the photograph of a square grid is; for any other grid, Rotate there until its numbers stand upright.',
  'grid-upside-down': 'The grid looks upside down: its numbers read poorly, and not one confident number has a 2, 3 or 5. The live camera never turns a reading, and a clearer frame cannot help: turn the page or the phone, or save the picture and review it. Read puzzle under Adjust scan checks which way up the photograph of a square grid is; for any other grid, Rotate there until its numbers stand upright.',
});
