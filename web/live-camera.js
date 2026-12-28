import { createTrackingRecovery, MAX_VERIFIED_TRACK_AGE } from "./tracking-recovery.js";
import { createFrameScheduler } from "./live-frame-scheduler.js";
import { qualityMessage } from './scan-quality.js';
import { Scanner } from "./scanner.js";
import { makePuzzle, boxShape, checkShape, sizeNeeded, TYPES } from "./model.js";
import { validQuad } from "./geometry.js";
import { createLiveTracker, isLostFrame, lostFrame, REFUSAL_LIMIT } from "./live-tracker.js";
import { pictureless } from "./live-tracking-pixels.js";
import { createLiveSession, releaseImage, boxGuess, SET_BOXES } from "./live-session.js";
import { createLiveSolver } from "./live-solver.js";
import { drawLiveOverlay, readingCounts, drawGuide, drawPreviewBar } from "./live-overlay.js";
import { noWebAssembly } from "./not-loaded.js";

// The size of a snapshot of the video, scaled uniformly to a long side of at
// most `maxSide`: the snapshot's own and the one the settings are keyed on.
function frameSize(video, maxSide = 1600) {
  if (!video.videoWidth || !video.videoHeight) throw Error("The camera is not ready yet.");
  const scale = Math.min(1, maxSide / Math.max(video.videoWidth, video.videoHeight));
  return [Math.max(1, Math.round(video.videoWidth * scale)), Math.max(1, Math.round(video.videoHeight * scale))];
}
function videoFrame(video) {
  const [width, height] = frameSize(video), canvas = document.createElement("canvas");
  if (canvas.width !== width) canvas.width = width;
  if (canvas.height !== height) canvas.height = height;
  canvas.getContext("2d").drawImage(video, 0, 0, canvas.width, canvas.height);
  return canvas;
}
function copyCanvas(source) {
  const canvas = document.createElement("canvas");
  canvas.width = source.width; canvas.height = source.height;
  canvas.getContext("2d").drawImage(source, 0, 0);
  return canvas;
}
// The help line while the view is frozen, and the condition for freezing: the
// result under which blue cells and Slitherlink edges are drawn (live-overlay.js).
const FROZEN_HELP = "Solution preview — frozen. Check the clues and rules. Save picture keeps it; Clear returns to the live camera.";
// The frozen help for a reading solved with a box layout guessed from the
// grid's size (boxGuess in live-session.js): the freeze says so.
const frozenHelp = (found) => {
  const guess = boxGuess(found);
  return guess ? `Solution preview — frozen, solved with ${guess}. ${SET_BOXES} Save picture keeps this picture; Clear returns to the live camera.` : FROZEN_HELP;
};
const solvedPreview = (preview) => preview?.result?.status === "unique" && preview.result.complete === true;
// The help line while a solved reading waits to freeze (readyToFreeze).
const SOLVED_WAITING = "Solution found — hold the grid steady for a moment…";
// The longest the freeze waits, from the first render that shows a reading
// solved, for a fresh frame and, with the setting "Wait up to 3 s for clearer
// clues before freezing" (freezeWait), for retries of its uncertain clues.
const REFINE_WAIT = 3000;
// Verification replies in a row that come too late to adopt (lateReply) from
// which the help line says that tracking cannot keep up (TOO_SLOW_HELP).
const LATE_LIMIT = 3;
// The longest side, in pixels, of the copies of a frame that detection gets: the usual one, and the closer look's.
const LIVE_SIDE = 640, CLOSER_SIDE = 960;
// How long the usual looks find no grid before closer ones come in between: a
// page held in full view is mostly found sooner, without any.
const CLOSER_AFTER = 1500;
const NO_GRID = "Keep the whole grid in view, in even light.";
const TOO_SLOW_HELP = "This grid takes too long to track live on this device. Save a picture to read it in the editor.";
const COUNTED = ["recognised", "uncertain", "unknown", "solution"];
// The canvas's accessible name while it shows nothing: before any session
// (index.html has the same words; app.test.js holds the two together), from
// the tap that opens the camera until the camera starts (photo-flow.js
// openCamera), and while the live view has no outline.
export const PREVIEW_NAME = "Live camera preview";
const frozenLabel = (counts) => `Frozen picture of the solved puzzle: ${counts.recognised} recognised, ${counts.uncertain} uncertain, ${counts.unknown} unread, ${counts.solution} solution entries. Live results are not confirmed.`;

export function createLiveCamera({ $, video, canvas, getSettings,
  detector = new Scanner(), reader = new Scanner(), solver = createLiveSolver(), tracker = createLiveTracker(),
  diagnostics = null, solverWorker = null, onSolverReleased = null, onViewChange = null,
  setTimer = setTimeout, clearTimer = clearTimeout, now = () => performance.now() }) {
  let active = false, detection = null, epoch = 0, lastDetect = -Infinity, trackAfter = -Infinity, anchorMs = 0;
  // Whether a closer look is due (see locate) and from when on, and whether one
  // found the grid that no usual look has found since. `part`: the help line of
  // the last closer look where it saw only a part of a lattice of dots, which
  // the usual looks cannot see. `asked`: the line that last asked for the grid.
  let closer = false, closerFrom = -Infinity, held = false, part = "", asked = NO_GRID;
  const noCloser = (ms) => { closer = false; closerFrom = Math.max(closerFrom, now() + ms); };
  let ownVerifiedAt = -Infinity;
  // Verification frames of the camera's own readback lost in a row, for want
  // of a picture (live-tracker.js), since the last verification that
  // completed; see track().
  let lostInRow = 0;
  // Verification replies of the epoch `lateEpoch` that came in a row too late
  // to adopt, their snapshot older than STALE: the worker answers, slower than
  // the view can use, as a 25 × 25 grid can on a slow phone (a verification's
  // deadline grows with its anchors' cells, live-tracker.js). That is no
  // tracking failure: nothing is retired, and tracking goes on. From
  // LATE_LIMIT on the help line says so (heartbeat) until a reply is adopted;
  // before, such a reply failed the worker at two seconds, and with a longer
  // deadline the camera would wait on the candidate in silence.
  let lateReplies = 0, lateEpoch = -1;
  // Whether the last heartbeat held that line (TOO_SLOW_HELP).
  let slowHeld = false;
  let raw = null, guide = null, guideFrame = null, displayed = null;
  // "live" while frames are sampled, tracked and read. The first render that
  // shows a verified, unique and complete solution freezes the view: the
  // canvas keeps that composition on its own frame (`raw`), and nothing is
  // sampled, detected, tracked, read or solved until resume() (Clear) or
  // stop(). `seenFrame`: a frame was processed since start() or resume(),
  // which `startedAt` dates, so a camera that delivers none can say so.
  // `pausedPicture`: Clear played the player paused at the freeze again
  // (resume()), and no frame it reported since has been processed: drawing
  // the video can still give the picture of the freeze (WebKit), so a live
  // capture waits.
  let view = "live", frozen = null, seenFrame = false, pausedPicture = false, startedAt = -Infinity, awaitingFirstFrame = false;
  let settingsKey = "", setting = null, proofs = {}, pendingCandidate = null;
  let frameSerial = 0, adoptedAt = -Infinity, sampledAt = -Infinity, laggedAt = -Infinity, retryTrackingAt = 0;
  // The freeze's wait (readyToFreeze): since when the reading whose sample
  // frame is `solvedReading` has been shown solved.
  let solvedSince = -Infinity, solvedReading = null;
  // Two tiers of verified evidence. `raw` is the adopted snapshot, the frame
  // the latest proofs verified; the video on screen is newer. The evidence is
  // live while that snapshot is at most FRESH old. Once one is older, the
  // outline over the video still follows it, marked as catching up in
  // `data-delayed` and the accessible label, so a device whose worker takes a
  // second per frame gets a trailing outline rather than none. It returns to
  // live only after snapshots have stayed within FRESH for LIVE_SETTLE: with
  // replies of 300-400 ms, or a worker pausing for an anchor, the snapshot's
  // age crosses FRESH on every reply, and the mark would flip with it. A reply
  // is adopted while its own snapshot is within STALE; beyond that the snapshot
  // and its proofs are dropped, and a worker that never answers reaches the
  // failure path. FRESH also bounds the frame a live capture keeps its reading
  // on and, for REFINE_WAIT, the frame the view freezes on.
  const FRESH_TRACK_AGE = 500, LIVE_SETTLE = 2000, STALE_TRACK_AGE = MAX_VERIFIED_TRACK_AGE;
  const recovery = createTrackingRecovery({ now });
  let lastPaint = null, solverPrepared = false, unmatchedCandidates = 0;
  // Whether the previews solve a complete reading: with automatic solving
  // ticked, and not while Editing is set to Play (the settings' `playing`),
  // where the user means to solve the puzzle and a solution on screen would
  // give it away. The camera then only reads, as without automatic solving:
  // nothing is solved, nothing freezes, and the help line says which of the
  // two it is.
  const playing = () => getSettings()?.playing === true;
  const solves = () => getSettings()?.autoSolve !== false && !playing();
  function prepareSolver() {
    if (solves() && !solverPrepared) {
      solverPrepared = true; solver.prepare?.();
    }
  }
  // Closing the camera stops a running preview search, which only termination
  // can do, and hands an idle or warming worker to onSolverReleased, so Solve
  // after live scanning does not start another. Without a taker, or
  // with an injected solver that cannot release one, it is terminated.
  function retireSolver() {
    const idle = solver.release ? solver.release() : (solver.cancel(), null);
    if (idle) onSolverReleased ? onSolverReleased(idle) : idle.terminate();
  }
  const contentCanvas = document.createElement("canvas"), detectCanvas = document.createElement("canvas");
  let closerCanvas = null; // made for the first closer look
  const release = releaseImage;
  // The scratch canvases are sized only when the frames change size.
  // Assigning a canvas its size again resets it: WebKit and Chromium keep a
  // bitmap of the same size, but clear it and reset the context's state.
  // Each draw then clears the bitmap itself, as that reset did, so a frame
  // that draws nothing (a video without a picture) leaves no earlier frame's
  // pixels to detect or verify.
  function scratch(canvas, width, height, options) {
    if (canvas.width !== width) canvas.width = width;
    if (canvas.height !== height) canvas.height = height;
    const ctx = canvas.getContext("2d", options);
    ctx.clearRect(0, 0, width, height);
    return ctx;
  }
  // The newest picture of the camera that no adopted frame replaces: while
  // nothing is verified (aiming, or once a found grid is lost), frames are
  // sampled only for detection, and none is adopted. It is the frame such a
  // detection got for itself once done with it, also when its anchor failed
  // in the worker, or the frame a verification failed on; sampled at
  // `scannedAt`. A live capture on a stalled feed keeps it (an interrupted
  // iPhone camera draws black), and so do the diagnostics. The adoption of a
  // frame at least as new releases it, so beside an adopted frame it is
  // always the newer one.
  let scanned = null, scannedAt = -Infinity;
  function keepScanned(image, at) {
    if (at > scannedAt) { release(scanned); scanned = image; scannedAt = at; } else release(image);
  }
  function dropScanned() { release(scanned); scanned = null; scannedAt = -Infinity; }
  function discardCandidate() { release(pendingCandidate?.image); pendingCandidate = null; }
  // Every path that stops trusting the current proofs drops them here.
  function dropProofs() { proofs = {}; }
  const ids = frames => [...new Set(frames.map(frame => frame?.anchor?.id)
    .filter(Number.isSafeInteger))].slice(0, 6);
  // The anchors the worker keeps and compares each new detection with. The
  // pending candidate comes first: detection waits for its verdict.
  const anchorIds = () => ids([pendingCandidate, ...session.trackingFrames, guideFrame]);
  // The anchors a verification checks: only those whose proofs are read. Each
  // costs a full content comparison, about 100 ms for a 9x9 photograph on a
  // desktop, while the reference, the best frame and the challenger are
  // compared through their anchor-time matches. The guide outline needs its
  // own proof only without a preview, whose corners it otherwise follows.
  const verifyIds = () => ids([pendingCandidate, ...session.proofFrames, session.preview ? null : guideFrame]);
  // The tracking pixels' size: the snapshot's, at most 1280 on the long side.
  function trackingSize(image) {
    const scale = Math.min(1, 1280 / Math.max(image.width, image.height));
    return [Math.max(2, Math.round(image.width * scale)), Math.max(2, Math.round(image.height * scale))];
  }
  function contentPixels(image) {
    const [width, height] = trackingSize(image);
    const ctx = scratch(contentCanvas, width, height, { willReadFrequently: true });
    ctx.drawImage(image, 0, 0, width, height);
    return ctx.getImageData(0, 0, width, height);
  }
  // A snapshot's tracking pixels in the transport of the tracker's worker
  // (live-tracker.js), one per worker, so each anchor is verified on pixels
  // resampled the way it was built: a bitmap of the snapshot, which the worker
  // draws at the tracking size and reads back ("bitmap"), or that readback
  // done here ("imagedata", as before, and for a tracker without transports).
  // Once the transport is known, the readback or the bitmap's copy of the
  // snapshot happens in the caller's tick; until then it waits for the
  // handshake. A bitmap that cannot be made loses its frame, and so does one
  // that is not the snapshot's size: WebKit resolves with a blank 1 × 1
  // bitmap when it cannot allocate the copy (createBlankImageBuffer in its
  // ImageBitmap.cpp). Stretched over the tracking pixels, that would give an
  // anchor with nothing in it, which every later blank frame "verifies" at the
  // detection's corners whatever the camera does. The tracker's error for a
  // lost frame is an AbortError, which drops that frame alone; only losses
  // that persist give bitmaps up (REFUSAL_LIMIT in live-tracker.js). A
  // readback of the camera's own that is transparent at every point the
  // worker checks a bitmap's at is a snapshot of a video that had no picture
  // to draw: that frame is lost too rather than verified (or anchored) on
  // nothing (live-tracking-pixels.js).
  async function contentFrame(image) {
    const [width, height] = trackingSize(image), size = [image.width, image.height];
    const transport = !tracker.ready ? "imagedata" : tracker.transport ?? await tracker.ready();
    if (transport !== "bitmap") {
      const pixels = contentPixels(image);
      if (pictureless(pixels)) throw tracker.readbackBlank?.() ?? lostFrame();
      return { image: pixels, width, height };
    }
    let bitmap;
    try { bitmap = await createImageBitmap(image); } catch { throw tracker.bitmapFailed(); }
    if (bitmap.width !== size[0] || bitmap.height !== size[1]) { bitmap.close(); throw tracker.bitmapFailed(); }
    return { bitmap, width, height };
  }
  // Registration, feature extraction and all content checks live exclusively
  // in the worker. A proof is usable only with the pixels shown on the canvas.
  // A detection retired while its pixels were prepared posts nothing, and its
  // bitmap is closed (every bitmap is transferred or closed).
  async function anchorOf(image, corners, rows, cols, current) {
    const frame = await contentFrame(image);
    if (!current()) { frame.bitmap?.close(); return null; }
    const points = corners.map(p => ({ x: p.x * (frame.width - 1) / (image.width - 1),
      y: p.y * (frame.height - 1) / (image.height - 1) }));
    return (await tracker.anchor({ ...frame, corners: points, rows, cols, anchors: anchorIds() })).anchor;
  }
  const sampleAge = () => now() - sampledAt;
  // Detection spacing while a reading is tracked (see tick). A new detection
  // then only offers a sharper frame, clues to retry or a changed grid, which
  // verification notices too. The worker builds one anchor at a time and
  // verifies nothing meanwhile, so the spacing runs from the previous
  // candidate's verdict, not its start, and grows with the last anchor's cost:
  // an anchor over half the live tier ages the view onto the delayed tier,
  // which then holds for LIVE_SETTLE as well, and such pauses are kept to about
  // a quarter of the time.
  function trackGap() {
    const pause = anchorMs > FRESH_TRACK_AGE / 2 ? anchorMs + LIVE_SETTLE : anchorMs;
    return Math.max(1000, 3 * pause);
  }
  // Whether the verified view on screen is in the delayed tier (see above).
  function delayedTier() {
    if (!Object.values(proofs).some(Boolean)) return false;
    if (sampleAge() > FRESH_TRACK_AGE) laggedAt = now();
    return now() - laggedAt < LIVE_SETTLE;
  }
  function isCurrent(frame) {
    if (!raw || !frame?.anchor || !scheduler.fresh || sampleAge() > STALE_TRACK_AGE) return false;
    const proof = proofs[frame.anchor.id];
    return proof ? { corners: proof.corners.map(p => ({
      x: p.x * (raw.width - 1) / (proof.width - 1), y: p.y * (raw.height - 1) / (proof.height - 1),
    })), stale: delayedTier() } : false;
  }
  function sameScene(a, b) {
    return a.anchor?.id === b.anchor?.id || b.anchor?.matches?.[a.anchor?.id] === true;
  }
  // One writer for the help line. The session dedups its own status, so the
  // camera's guidance goes through it too, and a later status is not skipped
  // as a repeat of a line that was overwritten in between.
  const say = (message) => { if (active) session.notify(message); };
  // The aiming line promises a solution only where the previews solve.
  const aiming = () => getSettings()?.enabled === false
    ? "Automatic reading is switched off. Hold the grid steady and capture to crop and read in the editor."
    : solves() ? "Hold the grid steady. Recognition and solution appear here automatically."
      : "Hold the grid steady. Recognition appears here automatically.";
  // Detector guidance (no grid, a timeout, rules the grid contradicts) ends a
  // streak of rejected candidates: the alignment message the heartbeat holds
  // describes a grid that is still being found, and must not hide this one.
  const guidance = (message) => { unmatchedCandidates = 0; say(message); };
  // The detector gave no grid to follow: nothing is outlined or shown, and the
  // session keeps saying why while it still holds a reading.
  const lost = (message) => { guide = guideFrame = null; session.suspend(message); guidance(message); };
  const session = createLiveSession({
    read: async (frame, progress, onPreview = () => {}) => {
      const boxed = (found) => {
        if (["sudoku", "killersudoku"].includes(found.puzzle.type)) {
          found.puzzle.boxRows = frame.boxRows; found.puzzle.boxCols = frame.boxCols;
          // Boxes guessed from the grid's size (see locate) are marked for the
          // messages about the reading's solution, and noted for the editor's
          // review as the photo flow notes a box layout it suggested.
          if (frame.guessedBoxes) {
            found.guessedBoxes = true;
            const note = `Box layout ${frame.boxRows} rows × ${frame.boxCols} columns was suggested from the grid size, not read from the photograph. Confirm it before solving.`;
            if (!found.notes?.includes(note)) found.notes = [...(found.notes ?? []), note];
          }
        }
        return found;
      };
      const found = boxed(await reader.read(frame.image, frame.corners, frame.settings.type, frame.rows, frame.cols, progress,
        { onPreview: (partial) => onPreview(boxed(partial)), onDiagnostic: event => diagnostics?.event(event),
          orient: false }).catch((error) => {
        // The reader's advice is for a photograph, whose crop and size can be set.
        throw /^No printed clues found\b/.test(error?.message) ? Error("No printed clues found. Move closer, or hold the page in even light.") : error;
      }));
      // A live overlay is explicitly a preview. Capturing must not silently
      // confirm inferred rules or accept OCR on behalf of the user.
      found.needsReview = true;
      return found;
    },
    // A targeted retry's progress stays off the help line: the session's
    // status names the retry ("Re-reading N unclear clues…") while it runs.
    // The reader's own lines ("Straightening the photograph…", then one per
    // OCR step) went through say, which writes whatever the camera holds or
    // the session says: each was announced in the polite live region, and
    // the next heartbeat wrote the held line back.
    readCells: typeof reader.readCells === 'function' ? (frame, found, cells) =>
      reader.readCells(frame.image, frame.corners, found, cells, () => {},
        { onDiagnostic: event => diagnostics?.event(event) }) : null,
    onEvent: event => diagnostics?.event(event),
    solve: (puzzle) => { prepareSolver(); return solver.solve(puzzle); },
    autoSolve: solves, playing,
    // Realignment retires the pending read, not the warm OCR engine.
    cancelRead: () => reader.cancel({ keepEngine: true }),
    // Realignment retires answers, not an idle interpreter; older/injected
    // solvers keep the cancel contract. Closing the camera goes to retireSolver.
    cancelSolve: () => !active ? retireSolver() : solver.invalidate ? solver.invalidate() : solver.cancel(),
    // A solved reading is never shown live: it freezes, or waits to. Its hold
    // (holdSolved), from its publication on, keeps the session's text for a
    // solution on screen ("Solution preview — check…") off the help line, a
    // polite live region, also when the reading returns after a blink. Only a
    // hold, never a render: validate() publishes on every call (render →
    // validate → onChange).
    onChange: (preview) => { if (active && view === "live" && solvedPreview(preview)) holdSolved(); },
    onStatus: message => { $("camera-help").textContent = message; },
    // No verification runs while the worker builds an anchor.
    lossPaused: () => detection?.anchoring === true,
    isCurrent, sameScene, now, setTimer, clearTimer,
  });
  // The counts of a reading, in the canvas's data attributes (the suites wait
  // on them), with the solution's only when a result is given.
  function countCells(found, result) {
    const counts = readingCounts(found, result);
    for (const key of COUNTED) canvas.dataset[key] = String(counts[key]);
    return counts;
  }
  // The legend below the viewfinder shows the counts (data-count on each
  // colour's name, which CSS shows in the name's place) while a reading is
  // live or frozen: live video carries no clue digits. The solution is
  // counted only in the frozen picture, since none is drawn over live video.
  // `null` clears them.
  function showLegend(counts, solved = false) {
    for (const key of COUNTED) {
      const node = $(`legend-${key}`), value = counts && (solved || key !== "solution") ? String(counts[key]) : null;
      if (node?.getAttribute?.("data-count") === value) continue;
      if (value === null) node?.removeAttribute?.("data-count");
      else node?.setAttribute?.("data-count", value);
    }
  }
  // The canvas letterboxes its bitmap (raw's size) in the video's box like the
  // video, so raw coordinates land on the video only while raw has the
  // video's shape: not after a rotation or a change of stream resolution,
  // until syncSettings starts over with frames of the new shape, nor while
  // the video has no shape at all. The outline and the freeze need it (the
  // paused video stays visible behind the frozen still). Called only with raw.
  function aspectMatches() {
    const ratio = video.videoWidth / video.videoHeight;
    return Number.isFinite(ratio) && Math.abs(raw.width / raw.height - ratio) <= .005 * ratio;
  }
  // At the frame's own scale (two pixels, or a 500th of a 1200- to 1600-pixel
  // frame) the outline would be under a CSS pixel wide on a phone, whose
  // viewfinder shows the frame at a third of its size or less. Over live video
  // it is the only thing drawn, so there it is sized in CSS pixels through the
  // canvas's contain scale, with a dark halo for white paper; the frozen and
  // saved pictures keep the frame's scale, as does a canvas not laid out.
  const LIVE_LINE = 2.5, LIVE_HALO = 1;
  function liveStroke(width, height) {
    const scale = Math.min(canvas.clientWidth / width, canvas.clientHeight / height);
    return scale > 0 && Number.isFinite(scale) ? { line: LIVE_LINE / scale, halo: LIVE_HALO / scale } : {};
  }
  function liveLabel(mode, delayed, counts) {
    if (mode === "none") return PREVIEW_NAME;
    const reading = displayed ? `; reading: ${counts.recognised} recognised, ${counts.uncertain} uncertain, ${counts.unknown} unread clues` : "";
    return `Live camera. Grid outline shown${reading}.${delayed ? " The overlay is catching up with the camera." : ""}`;
  }
  // The live video is the display. Over it this canvas is transparent and
  // holds only the outline of the latest verified proof, which can trail the
  // video by a reply: never clue digits, never a solution. A solved reading
  // freezes the view instead (readyToFreeze), on its own verified frame; at
  // the shutter (capture) it freezes without waiting.
  function render(shutter = false) {
    // A stopped camera paints nothing: the page may show a captured picture.
    if (!active || view !== "live") return;
    session.validate();
    displayed = session.preview;
    // With a preview the outline follows its corners; guideFrame is then not
    // verified at all (see verifyIds).
    guide = displayed?.corners || (guideFrame && isCurrent(guideFrame)?.corners) || null;
    if (raw && aspectMatches() && (shutter ? solvedPreview(displayed) : readyToFreeze())) { freezeNow(); return; }
    const mode = guide && aspectMatches() ? "outline" : "none";
    // How long a found grid shows its outline over the live video, and how
    // long nothing (performance.overlay); aiming at nothing does not count.
    diagnostics?.overlay?.(session.anchorFrame || guideFrame ? mode : null);
    // The evidence's tier, as data-delayed and in the label; only an outline
    // or a reading makes it matter.
    const delayed = !!(guide || displayed) && delayedTier();
    const width = raw?.width ?? canvas.width, height = raw?.height ?? canvas.height;
    // Validation still runs on every heartbeat. Only painting is deduplicated,
    // on what the paint shows: the outline rounded to half a pixel, so
    // sub-pixel jitter of the proofs does not repaint, and the reading and
    // tier the counts and the label describe.
    const visual = { mode, width, height, found: displayed?.found, delayed,
      geometry: mode === "none" ? "" : guide.map(p => `${Math.round(p.x * 2)},${Math.round(p.y * 2)}`).join(" ") };
    if (lastPaint && Object.keys(visual).every(key => lastPaint[key] === visual[key])) {
      diagnostics?.rendering?.({ painted: false }); return;
    }
    const paintStarted = now();
    if (canvas.width !== width) canvas.width = width;
    if (canvas.height !== height) canvas.height = height;
    const ctx = canvas.getContext("2d");
    ctx.clearRect(0, 0, width, height);
    if (mode === "outline") drawGuide(ctx, guide, width, liveStroke(width, height));
    const counts = countCells(displayed?.found, null);
    showLegend(displayed ? counts : null);
    canvas.dataset.overlay = mode;
    canvas.dataset.delayed = delayed ? "1" : "0";
    canvas.setAttribute("aria-label", liveLabel(mode, delayed, counts));
    lastPaint = visual;
    diagnostics?.rendering?.({ painted: true, milliseconds: now() - paintStarted });
  }
  // A preview is published only when its frame verifies on `raw` in this very
  // validation, so a solved one freezes on its own pixels. The freeze waits,
  // for at most REFINE_WAIT from the first render that showed this reading
  // solved, until raw is at most FRESH old, so the still does not jump back to
  // a framing the user has left, and, with the setting on (refineWait), until
  // no retry may still change an uncertain clue. The wait is keyed to the
  // reading's sample frame, which a blink, a merged retry and a re-solve keep
  // and a new full reading replaces. STALE still bounds the frame's age (the
  // preview needs a current proof).
  function readyToFreeze() {
    if (!solvedPreview(displayed)) return false;
    if (displayed.sample !== solvedReading) { solvedReading = displayed.sample; solvedSince = now(); }
    if (now() - solvedSince >= REFINE_WAIT) return true;
    return sampleAge() <= FRESH_TRACK_AGE && !(refineWait() && session.refining);
  }
  // "Wait up to 3 s for clearer clues before freezing", off by default. Read
  // at every freeze decision and kept out of the reading's identity
  // (syncSettings), so a change applies to the reading on screen at its next
  // render and resets nothing.
  function refineWait() { return getSettings()?.freezeWait === true; }
  // The help line for a solved reading that is not frozen yet. While the
  // freeze waits (readyToFreeze), for a fresh frame or, with the setting on,
  // for a retry, it asks the user to hold the grid steady; a reading that
  // this render or the next freezes keeps the line as it stands until the
  // frozen help replaces it.
  function holdSolved() {
    if (sampleAge() > FRESH_TRACK_AGE || (refineWait() && session.refining)) session.hold(SOLVED_WAITING);
    else session.keep();
  }
  // The frozen, captured and saved picture: the frame, its reading with the
  // given result, the outline and the bar with PREVIEW and the legend.
  function composeView(ctx, image, preview, result) {
    ctx.drawImage(image, 0, 0);
    if (preview) {
      drawLiveOverlay(ctx, image.width, image.height, preview.corners, preview.found, result);
      drawGuide(ctx, preview.corners, image.width);
    }
    drawPreviewBar(ctx, image.width, image.height);
  }
  // The one camera-frame paint of a live session: the solved composition on
  // the frame it was verified on, the picture that stays until Clear.
  function freezeNow() {
    const paintStarted = now();
    if (canvas.width !== raw.width) canvas.width = raw.width;
    if (canvas.height !== raw.height) canvas.height = raw.height;
    composeView(canvas.getContext("2d"), raw, displayed, displayed.result);
    const counts = countCells(displayed.found, displayed.result);
    showLegend(counts, true);
    canvas.dataset.overlay = "composition";
    canvas.dataset.delayed = "0";
    canvas.setAttribute("aria-label", frozenLabel(counts));
    diagnostics?.rendering?.({ painted: true, milliseconds: now() - paintStarted });
    enterFrozen();
  }
  function cancelDetection() {
    const job = detection;
    detection = null;
    if (job) clearTimer(job.deadline);
    detector.cancel();
  }
  // The freeze abandons a detection in flight rather than cancelling it:
  // cancelling an in-flight request terminates the detector's warm geometry
  // worker, which Clear would then start again. locate's current() fences the
  // reply by epoch and identity, and its finally releases the frame.
  function abandonDetection() {
    const job = detection;
    detection = null;
    if (job) clearTimer(job.deadline);
  }
  // Keep the solved composition: no frame is sampled and no detection,
  // tracking, OCR, retry or solve runs until Clear. The epoch fences every
  // continuation in flight, and the view fences the tick that froze (its
  // epoch is already the new one). The reading itself is retired: Clear
  // starts over, since a kept reading would refreeze on the next verified frame.
  function enterFrozen() {
    view = "frozen"; frozen = { preview: displayed };
    epoch++; scheduler.stop(); abandonDetection(); discardCandidate(); tracker.reset();
    dropProofs(); guideFrame = null; lastPaint = null; solvedReading = null;
    session.invalidate("frozen"); // The OCR engine and an idle interpreter are kept.
    canvas.setAttribute?.("data-view", "frozen");
    diagnostics?.overlay?.(null);
    diagnostics?.event({ stage: "complete", reason: "frozen" });
    say(frozenHelp(frozen.preview.found));
    updateRestartControl();
    onViewChange?.("frozen");
  }
  // `own`: detection got the snapshot itself, since nothing was verified on
  // it (otherwise it gets a copy of the frame tracking verifies).
  async function locate(image, settings, key, owner, own) {
    const job = {}, at = now(), close = closer && at >= closerFrom, limit = close ? 4000 : 8000;
    detection = job; lastDetect = at;
    if (close) closer = false; // whatever becomes of it, also if its picture cannot be drawn: a usual look is next
    const current = () => active && owner === epoch && key === settingsKey && detection === job;
    // Grid detection is small, bounded geometry work. Do not let a stalled
    // worker hold the live view hostage to the scanner's longer OCR timeout.
    job.deadline = setTimer(() => {
      if (!current()) return;
      cancelDetection();
      if (close) return; // see below: as if it had not been
      guide = guideFrame = null; session.invalidate();
      guidance("Grid detection timed out. Keep the grid steady — retrying…");
    }, limit);
    try {
      // Detection copies the pixels synchronously, so each canvas serves every call.
      const draw = (canvas, side) => {
        const scale = Math.min(1, side / Math.max(image.width, image.height));
        const width = Math.round(image.width * scale), height = Math.round(image.height * scale);
        scratch(canvas, width, height).drawImage(image, 0, 0, width, height);
        return canvas;
      };
      // A live frame is read the quick way: the last-resort readings cost
      // more than the interval between frames, and most grids held in front of
      // the camera are found without them. A faint or blurred page often is
      // not. So where the usual looks have found no grid for CLOSER_AFTER,
      // closer ones come in between: more pixels, and every reading but the
      // smaller copies. After one the next waits three times as long as it took,
      // so they take a quarter of the time at most, however slow the device; one
      // that fails or runs out of time is as if it had not been. What they find by
      // its lines and of another size than the controls' or 9 x 9 is hardly ever a
      // grid (GRID_DETECTION.md, "A closer look").
      const usual = draw(detectCanvas, LIVE_SIDE), small = close ? draw(closerCanvas ??= document.createElement("canvas"), CLOSER_SIDE) : usual;
      diagnostics?.event({stage:"detecting",reason:"started",background:session.busy || !!session.preview});
      let found;
      try { found = await detector.detect(small, { thorough: close, rows: settings.rows, cols: settings.cols, ...(close && { judged: usual }) }); }
      // (An answer can come after the phone has slept: none counts for more than its deadline.)
      finally { if (close) noCloser(3 * Math.min(limit, now() - at)); }
      if (!current()) return;
      diagnostics?.geometry({ ...found, width: small.width, height: small.height, coordinateSpace: "detector-input" });
      const corners = found.corners?.map((p) => ({ x: p.x * (image.width - 1) / (small.width - 1), y: p.y * (image.height - 1) / (small.height - 1) }));
      // Of the size expected: the controls', which may be the last puzzle's, or
      // 9 x 9, the usual one. For dots 9 x 9 says nothing: it is where the controls
      // start, hardly a Slitherlink has it, and one of 10 x 10 with a corner out
      // of view shows it.
      const sized = (rows, cols) => found.rows === rows && found.cols === cols, dots = found.dots && ["auto", "slitherlink"].includes(settings.type);
      const expected = dots ? sized(settings.rows, settings.cols) && !sized(9, 9) : sized(settings.rows, settings.cols) || sized(9, 9);
      const missed = found.confidence < .8 || !validQuad(corners, image.width, image.height) || (close && !dots && !expected);
      // A grid that is followed is in the picture with all its cells: found again
      // at its size it is whole, however near to the edge it has come.
      const followed = Object.values(proofs).some(Boolean);
      const cut = found.cut && !expected && !(followed && guideFrame?.rows === found.rows && guideFrame?.cols === found.cols);
      if (missed) {
        if (close) { held = false; part = ""; } else closer = true;
        // That a usual look misses a grid which only the closer one finds says
        // nothing new, as long as the view follows it.
        if (held && followed) return;
        diagnostics?.event({stage:"detecting",reason:part ? "grid-cut" : "no-grid"});
        lost(asked = part || NO_GRID); return;
      }
      // Nor does one look that makes something else of a followed grid, or of the
      // paper beside it, call it a part.
      if (cut && followed) return;
      if (close) closer = true; else noCloser(CLOSER_AFTER);
      held = close;
      const rows = found.rows || settings.rows, cols = found.cols || settings.cols;
      const selected = settings.rows === rows && settings.cols === cols &&
        ["auto", "sudoku", "killersudoku"].includes(settings.type);
      const [br, bc] = selected ? [settings.boxRows, settings.boxCols] : boxShape(rows);
      // Boxes guessed from the grid's size, the settings being for another
      // size or type, that are not square: a 6 × 6 Sudoku's boxes are 2 rows ×
      // 3 columns or 3 × 2, and the guess can be the wrong one. A reading of
      // the frame then says so wherever it shows a result (boxGuess). Boxes that
      // the page put into the settings by itself, with a typed or a found size,
      // are as much a guess. (A size like 7 has no boxes but its rows, which is
      // none.)
      const guessedBoxes = (!selected || settings.suggestedBoxes === true) && br !== bc && br > 1;
      const puzzle = makePuzzle(settings.type === "auto" ? "hidato" : settings.type, rows, cols);
      // Auto validates the boxes only after recognition chooses a boxed type.
      // Other families must never inherit hidden, possibly incomplete inputs.
      if (["sudoku", "killersudoku"].includes(puzzle.type)) {
        puzzle.boxRows = br; puzzle.boxCols = bc;
      }
      try { checkShape(puzzle); } catch (error) {
        // The detected grid contradicts the chosen rules (a 9 × 6 board for
        // Sudoku, a 12 × 12 Str8ts): no anchor is built, so nothing is
        // verified and no outline or reading is shown, and the help line says
        // why instead of failing every frame. A reading, or a read in
        // progress, outlasts it as it outlasts a moment without a grid: a
        // 9 × 9 grid whose outer column is out of the picture is found as
        // 9 × 8, which is why the line asks for the whole grid too.
        const needed = sizeNeeded(puzzle.type, rows, cols);
        lost(`Detected ${rows} × ${cols}, which does not fit ${TYPES[puzzle.type]}: ${needed ? `it needs ${needed}.` : error.message} Keep the whole grid in view, or change the puzzle type or the grid settings.`);
        return;
      }
      if (cut) {
        // Rows or columns may lie outside the picture (geometry.js). A part of a
        // puzzle can have a solution of its own, so it is not read.
        const line = `Only ${rows} × ${cols} cells are in view. Move back to show the whole grid.${sized(settings.rows, settings.cols) ? ""
          : ` If there are no more, close the camera and set ${rows} × ${cols} in Grid size & settings.`}`;
        held = false; part = close ? line : "";
        diagnostics?.event({ stage: "detecting", reason: "grid-cut" });
        lost(asked = line); return;
      }
      part = "";
      // Anchoring is bounded by the tracker's own, longer anchor deadline; this
      // one covers detection only, which a slow anchor must not time out.
      job.anchoring = true; clearTimer(job.deadline);
      const anchorStarted = now(), anchor = await anchorOf(image, corners, rows, cols, current);
      anchorMs = now() - anchorStarted;
      if (!current()) return;
      if (!anchor) { session.suspend(""); return; }
      const frame = { image, corners, width: image.width, height: image.height,
        rows, cols, boxRows: br, boxCols: bc, guessedBoxes, settings, key: `${key}:${rows}:${cols}:${br}:${bc}`,
        anchor };
      frame.warning = qualityMessage(found.quality) ||
        (!found.quality?.assessable && found.sharpness < 60 ? "Move closer and hold still for sharper numbers." : "");
      frame.sharpness = found.quality?.assessable ? found.quality.score : found.sharpness;
      frame.quality = found.quality;
      diagnostics?.event({stage:"quality",reason:found.quality?.reason || "found",background:session.busy || !!session.preview});
      // The detection's source is not necessarily the currently displayed
      // frame. Wait for an asynchronous proof before giving it to the session.
      discardCandidate(); pendingCandidate = frame; job.handedOff = true;
      // The next newly presented frame verifies this candidate. Do not sample
      // the video here: a delayed detector must not refresh a stalled feed.
    } catch (error) {
      if (isLostFrame(error)) reportCounts();
      if (job.anchoring && current()) { job.failed = trackingFailed(error, owner); return; }
      if (current() && !close) { guide = guideFrame = null; session.invalidate(); guidance(error.message || "Cannot find the grid. Adjust the camera."); }
    } finally {
      if (!job.handedOff) {
        // A frame detection got for itself is the newest picture scanned (see
        // `scanned`), also when its anchor failed; a copy is tracking's
        // frame, and a retired detection's frame is done with.
        if (own && (job.failed || current())) keepScanned(image, at); else release(image);
        if (current()) trackAfter = now() + trackGap();
      }
      clearTimer(job.deadline);
      if (detection === job) detection = null;
    }
  }
  // The tracker's counts of lost frames reach the export when a frame is
  // lost, and when bitmaps are given up, not only with the next verification:
  // a scan that freezes, aims or closes after them still reports them. Only
  // while the camera is on: a closed camera's diagnostics may serve a photo.
  function reportCounts() { if (active) diagnostics?.trackingStats?.(tracker.stats); }
  // Whether the failure was handled: the caller's frame, the one the worker
  // failed on, is then kept as the picture scanned unless a newer one is
  // (see `scanned`). An AbortError is none: a retired request, or a frame
  // lost to its bitmap (live-tracker.js), which the caller drops, keeping the
  // reading, its proofs and the adopted frame.
  function trackingFailed(error, owner) {
    if (!active || owner !== epoch || error?.name === "AbortError") return false;
    if (error?.name === "NotSupportedError") { transportRestart(); return true; }
    epoch++; recovery.fail(); retryTrackingAt = recovery.nextAttempt; dropProofs();
    tracker.reset(); discardCandidate(); cancelDetection();
    guide = guideFrame = null; session.invalidate(); lastDetect = trackAfter = ownVerifiedAt = -Infinity;
    diagnostics?.event({ stage: 'tracking', reason: 'worker-error', message: error.message });
    say(recovery.blocked
      ? "Background tracking repeatedly failed. Tap Restart live scanning, or save a picture to read in the editor."
      : "Background tracking is unavailable. Save a picture to read in the editor; retrying shortly…");
    diagnostics?.event({ stage: 'tracking', reason: recovery.blocked ? 'worker-paused' : 'worker-backoff' });
    updateRestartControl();
    render();
    return true;
  }
  // The tracker gave bitmaps up and reset itself (live-tracker.js: bitmap
  // frames kept being lost, or one could not be transferred, or a worker's
  // first bitmap job went unanswered): its worker, and every anchor in it, is
  // gone. Acquisition starts again on pixels read back here. That is no
  // tracking failure: no back-off, no Restart. A detection in flight is
  // abandoned, not cancelled, so the geometry worker stays warm.
  function transportRestart() {
    reportCounts();
    epoch++; dropProofs(); discardCandidate(); abandonDetection();
    guide = guideFrame = null; session.invalidate("tracking-transport");
    lastDetect = trackAfter = ownVerifiedAt = -Infinity;
    say(aiming());
    render();
  }
  // A reply of this epoch too late to adopt (see `lateReplies`); the export
  // records when they first reach LATE_LIMIT.
  function lateReply() {
    if (lateEpoch !== epoch) { lateEpoch = epoch; lateReplies = 0; }
    if (++lateReplies === LATE_LIMIT) diagnostics?.event({ stage: 'tracking', reason: 'tracking-late' });
  }
  const tooSlow = () => lateEpoch === epoch && lateReplies >= LATE_LIMIT;
  // Called by the tick only with anchors to verify.
  async function track(image, key, owner) {
    const id = ++frameSerial, at = now(), anchors = verifyIds();
    let kept = false;
    try {
      const frame = await contentFrame(image), { width, height } = frame;
      // A frame retired while its pixels were prepared posts nothing, and its
      // bitmap is closed: closing the camera, the freeze, Clear, Restart, a
      // change of settings and a tracking failure each start a new epoch.
      if (owner !== epoch) { frame.bitmap?.close(); return; }
      const result = await tracker.verify({ ...frame, anchors });
      lostInRow = 0;
      if (active && owner === epoch) diagnostics?.tracking(tracker.stats, { frame: id, age: now() - at, matched: false });
      // Fence by snapshot time: a reply is adopted while its own snapshot is
      // within STALE and newer than the last adopted one, also after an older
      // snapshot was dropped past STALE. A frozen view keeps its frame.
      if (!active || view !== "live" || owner !== epoch || key !== settingsKey || at <= adoptedAt) return;
      if (now() - at > STALE_TRACK_AGE) { lateReply(); return; }
      lateReplies = 0;
      // Display this operation's actual source snapshot, never project a late
      // result onto a newer frame. The pending slot always holds the latest
      // capture, so a slow worker cannot build up a historic video queue.
      if (raw !== image) release(raw);
      raw = image; kept = true; sampledAt = adoptedAt = at;
      // A frame scanned after this one stays the newer picture (a late reply).
      if (scannedAt <= at) dropScanned();
      proofs = Object.fromEntries(Object.entries(result.proofs).map(([anchor, proof]) =>
        [anchor, proof ? { ...proof, width, height } : null]));
      if (Object.values(proofs).some(Boolean)) { recovery.succeeded(); unmatchedCandidates = 0; }
      // Whether the reading's own frame still verifies. A rejection means the
      // grid moved away or its content changed, which only a new detection can
      // settle; a reply that is merely slow says nothing of the kind.
      const own = session.anchorFrame?.anchor?.id;
      if (own !== undefined && Object.hasOwn(result.proofs, own)) ownVerifiedAt = result.proofs[own] ? at : -Infinity;
      session.motion();
      const candidate = pendingCandidate;
      if (candidate && Object.hasOwn(result.proofs, candidate.anchor.id)) {
        pendingCandidate = null;
        const match = isCurrent(candidate);
        if (match) {
          guideFrame = { ...candidate, image: null }; guide = match.corners;
          if (!candidate.settings.enabled) {
            session.invalidate(); release(candidate.image);
            say("Automatic reading is paused (Grid size & settings). Capture to crop and read in the editor.");
          } else if (candidate.warning) {
            release(candidate.image); session.suspend(candidate.warning); say(candidate.warning);
          } else {
            session.observe(candidate); guideFrame = session.anchorFrame ?? guideFrame;
            // Reading starts with the second find. After a closer look that can
            // take seconds: once the page is outlined, the line that asked for it
            // no longer holds, and one that named a part of it never does. (While
            // the session holds another page's frame, nothing is outlined yet.)
            if ((held || asked !== NO_GRID) && isCurrent(guideFrame) && $("camera-help").textContent === asked) say(aiming());
          }
        } else {
          release(candidate.image); session.suspend(""); unmatchedCandidates++;
          const rejection = result.rejections?.[candidate.anchor.id];
          diagnostics?.event({ stage: 'tracking', reason: 'alignment-rejected',
            mismatch: rejection?.reason, region: rejection?.region });
        }
        trackAfter = now() + trackGap();
      }
      render();
      diagnostics?.tracking(tracker.stats, { frame: id, age: now() - at, matched: !!guide, stale: delayedTier(),
        rejection: Object.values(result.rejections ?? {})[0] });
    } catch (error) {
      // A frame lost to its pixels (live-tracker.js) is dropped like a
      // retired one; it is counted in the export at once, and the next frame
      // is sampled at once rather than an interval later: at a settled
      // reading's 250 ms, waiting would age the adopted frame past the live
      // tier, which marks the view as catching up for LIVE_SETTLE. Every lost
      // bitmap frame does so: their losses end when a bitmap job completes or
      // bitmaps are given up (REFUSAL_SPAN). On the camera's own readback,
      // which gives nothing up, only the first REFUSAL_LIMIT - 1 in a row do,
      // as many as the tracker rides out on bitmaps whenever they come: a
      // video that keeps having no picture would otherwise be read back here,
      // in full, at its frame rate.
      if (isLostFrame(error)) {
        reportCounts();
        if (active && owner === epoch && (tracker.transport === "bitmap" || ++lostInRow < REFUSAL_LIMIT)) scheduler.expedite();
      }
      // The frame the worker failed on is kept as the picture scanned, unless
      // a newer one is.
      if (trackingFailed(error, owner) && !kept) { keepScanned(image, at); kept = true; }
    }
    finally { if (!kept) release(image); }
  }
  function syncSettings(width, height) {
    const next = getSettings(), identitySettings = { ...next };
    // None changes what is read: automatic solving, Play and the freeze's
    // wait apply to the reading on screen.
    delete identitySettings.autoSolve; delete identitySettings.playing; delete identitySettings.freezeWait;
    const key = JSON.stringify([identitySettings, width, height]);
    if (key !== settingsKey) {
      epoch++; diagnostics?.configure?.(next); settingsKey = key; setting = next; guide = guideFrame = null;
      tracker.reset(); discardCandidate(); dropProofs(); retryTrackingAt = 0; recovery.reset();
      cancelDetection(); lastDetect = trackAfter = ownVerifiedAt = -Infinity; unmatchedCandidates = 0; session.invalidate();
    }
  }
  function updateRestartControl() {
    const button = $("restart-live");
    if (button) button.hidden = !active || view !== "live" ||
      (!recovery.blocked && unmatchedCandidates < 3 && (scheduler.fresh || !seenFrame));
  }
  function heartbeat() {
    if (!active || view !== "live") return;
    if (video.videoWidth && video.videoHeight) syncSettings(...frameSize(video));
    // Old video, or verified evidence past the stale limit, retires the proofs
    // and hides what they verified. While aiming nothing is verified or
    // adopted, so the adopted frame is always "old": nothing is dropped then,
    // and the session's loss clock does not run for a grid never found.
    if ((!scheduler.fresh || sampleAge() > STALE_TRACK_AGE) &&
      (Object.keys(proofs).length || session.anchorFrame || guideFrame)) {
      dropProofs(); guide = null;
      session.suspend();
    }
    if (!scheduler.fresh && seenFrame) diagnostics?.event({ stage: 'tracking', reason: 'video-stalled' });
    prepareSolver();
    // Conditions the camera owns take the help line while they last. A
    // camera that has delivered no frame a second after start or Clear says
    // so; the line gives way to the aiming text when the first one arrives.
    const firstFrame = !seenFrame && now() - startedAt >= 1000;
    // The line that tracking cannot keep up gives way to the aiming text once
    // a reply is adopted again, unless a reading's status takes its place (the
    // session writes that with its next verified frame).
    const wasSlow = slowHeld; slowHeld = false;
    if (recovery.blocked) session.hold('Background tracking paused after repeated failures. Restart live scanning or save a picture for review.');
    else if (!scheduler.fresh && seenFrame) session.hold('Waiting for a new camera frame. Old readings are hidden; capture to review.');
    else if (firstFrame) session.hold('Waiting for the camera to deliver a picture…');
    else if (tooSlow()) { session.hold(TOO_SLOW_HELP); slowHeld = true; }
    else if (unmatchedCandidates >= 3 && !session.busy && !session.settled)
      session.hold('Grid detected, but the printed image is not matching between frames. Save picture to read a single frame in the editor, or restart live scanning.');
    // A solved reading that is not frozen yet keeps its hold (holdSolved): the
    // wait's text while it waits for a fresh frame or a retry (readyToFreeze).
    // No solution is shown over live video meanwhile.
    else if (solvedPreview(session.preview)) holdSolved();
    else {
      session.hold(null);
      if (awaitingFirstFrame || (wasSlow && lateEpoch === epoch && !session.busy && !session.preview)) say(aiming());
    }
    awaitingFirstFrame = firstFrame && !recovery.blocked;
    render(); updateRestartControl();
    diagnostics?.scheduling?.(scheduler.stats);
  }
  const scheduler = createFrameScheduler({ video, now, setTimer, clearTimer,
    onFrame: tick, onHeartbeat: heartbeat, onError: error => say(error.message || 'Waiting for the camera…'),
    // Back off expensive snapshots when tracking is slow or a reading is
    // settled, but stay below the live tier's 500ms. Never queue history.
    interval: () => Math.max(session.settled ? 250 : 100,
      Math.min(300, (tracker.stats?.milliseconds ?? 0) * 1.5)),
  });
  // The video is the display, so a frame is sampled only for the pipeline's
  // own work: to verify a candidate, the guide or a reading, and to detect.
  // While aiming at nothing that leaves one snapshot per detection, with no
  // tracking pixels read back.
  function tick() {
    if (!active || view !== "live") return;
    seenFrame = true; pausedPicture = false;
    const started = now();
    let image = null, sampled = false;
    try {
      syncSettings(...frameSize(video));
      // On a stalled/unsupported worker the video and the manual shutter still
      // work, but no old proof or captured clue metadata survives the age
      // deadline: the adopted snapshot and its proofs are dropped. It does
      // not fence replies in flight: one whose snapshot is still within STALE
      // is adopted, on its own pixels.
      if (raw && sampleAge() > STALE_TRACK_AGE) { release(raw); raw = null; dropProofs(); session.suspend(); }
      render();
      // The render may have frozen the view. This tick's frame must then not
      // be tracked or adopted: its epoch is already the frozen one.
      if (view !== "live" || recovery.blocked || now() < retryTrackingAt) return;
      // Verification needs anchors: a candidate, the guide or a reading. One
      // candidate at a time: a new detection waits until a reply has verified
      // or rejected the pending one. Replacing it every 300 ms meant that once
      // replies took longer than that, no candidate was ever verified and
      // reading never started. Detections start every 300 ms to acquire or
      // re-find the grid; once a reading is shown, or is running or finished
      // with its own frame still verifying, they follow trackGap() instead.
      // Replies can be two seconds old and two seconds apart, so "still"
      // allows twice the stale limit.
      const verify = verifyIds().length > 0;
      const tracked = !!session.preview ||
        ((session.busy || session.settled) && now() - ownVerifiedAt <= 2 * STALE_TRACK_AGE);
      const detect = !detection && !pendingCandidate && (tracked ? now() >= trackAfter : now() - lastDetect >= 300);
      if (!verify && !detect) return;
      image = videoFrame(video); sampled = true;
      // Detection gets the snapshot itself unless tracking adopts it.
      if (detect) void locate(verify ? copyCanvas(image) : image, setting, settingsKey, epoch, !verify);
      if (verify) void track(image, settingsKey, epoch);
      image = null;
    } catch (error) { say(error.message || "Waiting for the camera…"); }
    finally {
      release(image);
      // Main-thread time of a tick that took a snapshot, including the
      // synchronous work for detection and tracking it started: detection's
      // readback, and tracking's readback or its bitmap's copy of the snapshot.
      if (sampled) diagnostics?.ticking?.(now() - started);
    }
  }
  // One solver worker per page: the one the page already started serves the
  // previews instead of a second one, and closing the
  // camera hands an idle one back (retireSolver). Adopted last, so a camera
  // that fails to construct never holds it.
  if (solverWorker) solver.adopt ? solver.adopt(solverWorker) : solverWorker.terminate();
  return {
    // The page has set the canvas back by now, in the tap that opened the
    // camera (photo-flow.js openCamera(): the page's own name, no mark);
    // until it did, the canvas still carried a frozen or captured picture's
    // state and label from the session before here (closed, or saved and
    // scanned again). The session's own are written all the same.
    start() { if (active) return; active = true; epoch++; lastDetect = trackAfter = ownVerifiedAt = closerFrom = -Infinity; noCloser(CLOSER_AFTER); part = ""; seenFrame = awaitingFirstFrame = pausedPicture = false; startedAt = now(); canvas.setAttribute?.("data-view", "live"); canvas.setAttribute?.("aria-label", PREVIEW_NAME); countCells(null, null); canvas.dataset.overlay = "none"; canvas.dataset.delayed = "0"; session.start(); recovery.reset(); solverPrepared = false;
      // Nothing can be read here: said once, and nothing is tried. Save picture works.
      const impossible = noWebAssembly();
      if (impossible) { say(`${impossible.message} ${impossible.detail}`); return; }
      reader.prepare?.(); prepareSolver(); say(aiming()); scheduler.start(); },
    stop() { active = false; epoch++; view = "live"; frozen = null; seenFrame = awaitingFirstFrame = pausedPicture = false; startedAt = -Infinity; scheduler.stop(); cancelDetection(); session.stop(); reader.cancel(); tracker.reset(); discardCandidate(); recovery.reset(); release(contentCanvas); release(detectCanvas); release(closerCanvas); closerCanvas = null; release(raw); dropScanned(); diagnostics?.overlay?.(null); lastPaint = null; solverPrepared = false; unmatchedCandidates = 0; raw = guide = guideFrame = displayed = solvedReading = null; settingsKey = ""; setting = null; dropProofs(); sampledAt = adoptedAt = laggedAt = -Infinity; showLegend(null); updateRestartControl(); },
    get view() { return view; },
    // Clear: discard the frozen picture and its reading and scan again from
    // nothing. The OCR engine, the geometry workers and an idle interpreter
    // stay warm; the page has already resumed the video. A double tap or a
    // call while live is a no-op. The first frame the video reports after
    // its pause is discarded: WebKit can still draw the picture of the freeze.
    // For the same reason a live capture waits for a frame that was scanned.
    resume() {
      if (!active || view !== "frozen") return;
      view = "live"; frozen = null; epoch++;
      release(raw); raw = displayed = guide = guideFrame = solvedReading = null; dropProofs(); lastPaint = null;
      lastDetect = trackAfter = ownVerifiedAt = -Infinity; sampledAt = adoptedAt = laggedAt = -Infinity;
      noCloser(CLOSER_AFTER); part = "";
      recovery.reset(); retryTrackingAt = 0; unmatchedCandidates = 0;
      seenFrame = awaitingFirstFrame = false; pausedPicture = true; startedAt = now();
      session.invalidate("cleared");
      canvas.getContext("2d").clearRect(0, 0, canvas.width, canvas.height);
      countCells(null, null); showLegend(null);
      canvas.dataset.overlay = "none"; canvas.dataset.delayed = "0";
      canvas.setAttribute?.("data-view", "live");
      canvas.setAttribute?.("aria-label", PREVIEW_NAME);
      diagnostics?.event({ stage: "detecting", reason: "cleared" });
      say(aiming());
      scheduler.start({ discardFirst: true }); updateRestartControl();
      onViewChange?.("live");
    },
    // The page made the video a new player while the view is live (Start
    // preview: pause, srcObject and load, or a stream attached again). A new
    // player counts its presented frames from zero, so the frame scheduler,
    // which takes a count no higher than the last one's for a repeat, would
    // scan none of them until the count passed the old player's (frames
    // counted while paused at a freeze included, on WebKit). It starts over
    // with new tokens; the frozen view and a closed camera have none running.
    replay() {
      if (!active || view !== "live") return;
      scheduler.stop(); scheduler.start();
    },
    restart() {
      if (!active || view !== "live") return;
      epoch++; scheduler.stop(); cancelDetection(); tracker.reset(); discardCandidate();
      session.invalidate(); dropProofs(); guide = guideFrame = null; lastDetect = trackAfter = ownVerifiedAt = -Infinity;
      recovery.reset(); retryTrackingAt = 0; sampledAt = adoptedAt = laggedAt = -Infinity; unmatchedCandidates = 0;
      render(); scheduler.start(); updateRestartControl();
      diagnostics?.event({ stage: 'tracking', reason: 'worker-restarted' });
      say('Restarting live scanning. Waiting for a fresh verified frame…');
    },
    // Numeric lifecycle counters only; no image or retained puzzle data.
    get stats() { return { active, view, detection: detection ? 1 : 0, candidate: pendingCandidate ? 1 : 0,
      retainedSources: Number(!!raw) + Number(!!pendingCandidate?.image) + Number(!!scanned),
      scratchPixels: [contentCanvas, detectCanvas, closerCanvas].reduce((sum, c) => sum + (c ? c.width * c.height : 0), 0),
      tracking: tracker.stats, scheduling: scheduler.stats, recovery: recovery.stats }; },
    // The frozen frame is the verified frame of the frozen reading. Live, the
    // diagnostics get the newest picture. Without an adopted frame (none
    // while nothing is verified, or dropped past the stale limit, as while
    // tracking is paused after failures), or with a newer one scanned since
    // (see `scanned`), that is the video's current frame, unverified and
    // transient: the diagnostics UI releases it once encoded; on a stalled
    // feed, which may draw black, the newest frame scanned, as a live capture
    // keeps (also a found grid's first frame, still waiting in the candidate
    // when the feed stalled right after Start, Clear or Restart). The suites'
    // pixel witnesses use adoptedFrame() instead.
    diagnosticSource() {
      if (raw && !scanned) return { image: raw, verified: view === "frozen" || !!isCurrent(session.anchorFrame) };
      const kept = scanned ?? pendingCandidate?.image;
      if (kept && !scheduler.fresh) return { image: kept, verified: false };
      try { return { image: videoFrame(video), verified: false, transient: true }; } catch { return { image: null, verified: false }; }
    },
    // The adopted snapshot itself (the frame the latest proofs verified, or
    // the frozen frame), or null: the browser suites' witness of the scene the
    // camera has seen, now that the display canvas holds only an outline.
    adoptedFrame() { return raw; },
    // Never paints the display canvas (several suites probe with it), except
    // through the render that validates first, which may freeze the view.
    capture() {
      // Never attach stale metadata, even when an async result arrived
      // mid-tick: validate against the adopted frame first. This render
      // freezes a solved reading also while its freeze waits for a fresher
      // frame or a retry: the shutter ends that wait, since no retry can run
      // after it, and the help line has said that a solution was found. The
      // frozen picture, with the solution, is then saved.
      if (view === "live") render(true);
      if (view === "frozen") {
        // Exactly the frozen composition and its own frame and reading.
        const { found, corners } = frozen.preview;
        return { photo: copyCanvas(raw), annotated: copyCanvas(canvas),
          found: { ...found, puzzle: structuredClone(found.puzzle) }, corners: corners.map((p) => ({ ...p })),
          createdAt: Date.now(), frozen: true };
      }
      // Live, the screen shows the video. Only the verified frame has a
      // reading that belongs to its pixels (its corners and clues were proven
      // on it), so it is kept, with its reading, outline and bar but no
      // solution, while it is at most FRESH old and so matches what the user
      // saw. Otherwise the frame on screen now is kept without a reading: it
      // goes to the editor's crop and read. The page shows the returned
      // picture, which is what is stored.
      const preview = displayed, verified = !!(preview?.sample && raw && sampleAge() <= FRESH_TRACK_AGE);
      // Right after Clear the video can still draw the picture of the freeze
      // (resume()). As for scanning, only a frame reported after Clear counts,
      // so the shutter waits for one rather than store that old picture.
      if (!verified && pausedPicture) throw Error("Wait for a camera frame before capturing.");
      // While no new frame is presented the video may show nothing useful: iOS
      // paints an interrupted camera (a call, another app, Split View) black.
      // The newest picture scanned is kept instead: a frame scanned after the
      // last adopted one (see `scanned`), that adopted frame, or, when the feed
      // stalled before a found grid's first frame verified (right after Start,
      // Clear or Restart), that frame, still waiting in the candidate.
      const kept = scanned ?? raw ?? pendingCandidate?.image, stalled = !verified && !!kept && !scheduler.fresh;
      const image = verified ? raw : stalled ? copyCanvas(kept) : videoFrame(video), annotated = document.createElement("canvas");
      annotated.width = image.width; annotated.height = image.height;
      composeView(annotated.getContext("2d"), image, verified ? preview : null, null);
      // Without a reading, the turn the help line names (session.turn), if
      // any, goes with the picture: the editor's crop repeats it, and a Read
      // that leaves the picture the way it lies says it in a first note
      // (photo-flow.js). A reading kept shows its own cue to the editor.
      if (!verified) return { photo: image, annotated, found: null, corners: null, createdAt: Date.now(), frozen: false, turn: session.turn };
      return { photo: copyCanvas(raw), annotated,
        found: { ...preview.found, puzzle: structuredClone(preview.found.puzzle) }, corners: preview.corners.map((p) => ({ ...p })),
        createdAt: Date.now(), frozen: false };
    },
  };
}
