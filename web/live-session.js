import { recoveryCells, clearerCells, mergeRecoveredClues } from "./clue-recovery.js";
import { previewBlocker, readingCounts, CONFLICTING } from "./live-overlay.js";
import { clone, checkShape, MISFIT, TYPES } from "./model.js";
import { glyphAspect, confidentDigits, wayUpDigits, HALF_TURN_BAR } from "./turn-cues.js";

// Drops a canvas's pixels without waiting for the collector. Plain test
// objects without numeric dimensions are left alone.
export function releaseImage(image) {
  if (!image || typeof image.width !== "number") return;
  try { image.width = image.height = 0; } catch { /* plain test data */ }
}

// A view that stays unverified for LOSS_LIMIT milliseconds retires the reading.
// Verified replies on the delayed tier can arrive up to two seconds apart, so
// a view hidden for less than ALIGN_NOTICE is not announced: announcing every
// such gap made the help line alternate with the status on each reply.
const LOSS_LIMIT = 5000, ALIGN_NOTICE = 2000;

// The status of a complete reading that is not solved for the user: automatic
// solving is unticked, or (`playing`) Editing is set to Play, where the user
// means to solve the puzzle and a solution on screen would give it away. The
// line says which. Live video shows no clue digits, so it names the counts
// the legend shows too.
function solvingOff(found, playing) {
  const { recognised, uncertain } = readingCounts(found);
  const why = playing ? "Not solved automatically while Editing is set to Play" : "Automatic solving is off";
  return `Clues read (${recognised} recognised, ${uncertain} uncertain). ${why}; capture to review or play.`;
}

// The live camera never turns a reading (it reads with orient: false): only
// a still photograph's reading is checked for a quarter or a half turn, by
// reading it again turned (Scanner.orient, OCR_QUALITY.md). A live reading
// still shows the cue that check goes by (not so a cage puzzle's, whose still
// is checked by its sums: LIVE_CAMERA.md). A poor reading (fewer than half
// its value regions read as confident digits) of glyphs wider than tall is
// of a page lying a quarter turn off; one of upright-shaped glyphs that reads
// at least HALF_TURN_BAR confident digits but not one number with a 2, 3 or
// 5, of a page upside down. A clearer frame of the same page cannot mend
// either, so the help line says so in place of "move closer" or "waiting for
// a clearer frame". The still check takes one confident digit for its cue,
// since its re-read turned decides; here the cue is all there is, and a few
// digits often miss a 2, 3 or 5 by chance: a third of a Sudoku's digits are
// one, so an upright page read poorly with k confident digits has none in
// about (2/3)^k of its readings, two in three at one digit and 13% at five.
// A page upside down reads its 0s, 1s, 6s, 8s and 9s with confidence (a 9 x 9
// page in the live view read 12 confident digits). Below the floor the help
// line stays as it was. A false cue is still possible, so the text also says
// what to do if the page is upright after all. The reading is left as it was
// read.
export function turnedPage(found) {
  const values = (found?.entries ?? []).filter((entry) => entry.kind === "value");
  if (!values.length || !found.puzzle) return null;
  const confident = confidentDigits(found);
  if (confident >= values.length / 2) return null;
  const aspect = glyphAspect(values);
  if (aspect < 1) return "sideways";
  return aspect > 1 && aspect < Infinity && confident >= HALF_TURN_BAR && !wayUpDigits(found) ? "upside-down" : null;
}
export const TURNED_HELP = Object.freeze({
  sideways: "The grid looks sideways. Turn the page or the phone a quarter turn so the numbers stand upright; if they already do, move closer.",
  "upside-down": "The grid looks upside down. Turn the page or the phone half a turn so the numbers stand upright; if they already do, move closer.",
});
// A page that does not fit the type that was set by hand (misfit in model.js).
// The camera is modal: the type is changed with it closed.
const typeHelp = (found) => found.misfit ? `${MISFIT(found.asked)} Close the camera and choose Automatic detection.` : null;
// The status of a complete reading that shows no solution: what its page's
// turn calls for, if it looks turned (which can also spoil the type's marks),
// then the type, and only then what the picture lacks.
const explained = (found, message) => TURNED_HELP[turnedPage(found)] ?? typeHelp(found) ?? message;

// A Sudoku's boxes that the camera guessed from the grid's size, the grid
// settings being for another size (live-camera.js, locate), when the guess is
// not square: a 6 × 6 grid's boxes are 2 rows × 3 columns or 3 × 2 alike, and
// the solver is given the guess. Whatever the reading then shows of a
// solution, or of conflicts, says so and names the settings to change.
export function boxGuess(found) {
  const p = found?.puzzle;
  if (found?.guessedBoxes !== true || !["sudoku", "killersudoku"].includes(p?.type)) return null;
  const count = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
  return `boxes of ${count(p.boxRows, "row")} × ${count(p.boxCols, "column")}, guessed from the grid size`;
}
// The camera is modal: the settings are changed with it closed.
export const SET_BOXES = "If the printed boxes differ, close the camera and set Rows, Columns, Box height and Box width in Grid size & settings.";
// Why a complete reading is not solved yet: its page does not fit the type, so
// that a solution would be another puzzle's, or what previewBlocker finds,
// naming a guessed box layout when the readings conflict, which may be its
// doing.
function unsolvable(found) {
  const blocker = typeHelp(found) ?? previewBlocker(found), guess = blocker === CONFLICTING ? boxGuess(found) : null;
  return guess ? `Conflicting readings (uncertain ? in the legend) with ${guess}. ${SET_BOXES}` : blocker;
}

// OCR ownership and overlay visibility are deliberately separate. Motion may
// hide a result, but only changed rules/content, a timeout or Stop retires work.
// Frame identity belongs to the camera: `isCurrent(frame)` says whether the
// frame is verified against the pixels on screen (falsy, or { corners, stale })
// and `sameScene(a, b)` whether two frames show the same printed puzzle.
// `lossPaused()` says whether no proof can currently arrive (the tracking
// worker is building an anchor); that time does not count towards the loss.
// `autoSolve()` says whether a complete reading is solved; where it is not,
// `playing()` says whether Editing set to Play is why, for the status alone
// (solvingOff).
export function createLiveSession({ read, solve, cancelRead, cancelSolve, onChange, onStatus,
  isCurrent, sameScene, autoSolve = () => true, playing = () => false, readCells = null, onEvent = () => {}, lossPaused = () => false,
  now = () => performance.now(), setTimer = setTimeout, clearTimer = clearTimeout }) {
  if (typeof isCurrent !== "function") throw new TypeError("createLiveSession requires isCurrent(frame)");
  if (typeof sameScene !== "function") throw new TypeError("createLiveSession requires sameScene(a, b)");
  let active = false, generation = 0, pending = false, preview = null, stored = null;
  let solveGeneration = 0, solving = false, activeSample = null;
  let pendingRecovery = null, recoveryQuality = null, lastRecovery = -Infinity;
  const recoveryAttempts = new Map();
  // The clues last searched without a unique solution: `asked` (their text),
  // `result` (the finished answer, or "out-of-time" where the search ran out of
  // its budget) and `tries`. A re-read that gives the same clues has its
  // answer. A search that failed (no interpreter) found out nothing.
  let answered = null;
  let reference = null, best = null, challenger = null, stable = 0, attempts = 0;
  let lastRead = -Infinity, lastSharpness = 0, deadline = null;
  // lossStart: when the verified view was last lost (null while verified);
  // lossCounted: how much of the loss since then counts, updated at lossTick;
  // lossLine: what the camera's detector says of the view meanwhile.
  let lossStart = null, lossCounted = 0, lossTick = 0, lossLine = null;
  let status = "Reading printed clues… Keep the grid in view.", lastStatus = "", held = null;
  // While the camera holds a message (a stalled feed, a paused worker), the
  // session's own status stays off the help line; releasing the hold shows
  // the status again even if it is the one that was last written.
  const say = message => { if (!active || held !== null || message === lastStatus) return; lastStatus = message; onStatus(message); };
  const clearDeadline = () => { clearTimer(deadline); deadline = null; };
  const release = frame => {
    const image = frame?.image;
    if (!image) return;
    frame.image = null;
    releaseImage(image);
  };
  const publish = value => { if (preview !== value) { preview = value; onChange(value); } };
  function reset(reason = "reset") {
    onEvent({ stage: reason === "stopped" ? "idle" : "tracking", reason, cancelledRead: pending && !solving, cancelledSolve: solving });
    generation++; solveGeneration++; solving = false; clearDeadline(); pending = false; stable = 0; attempts = 0;
    release(best); release(activeSample); release(pendingRecovery?.sample); best = reference = challenger = stored = activeSample = null;
    lastRead = -Infinity; lastSharpness = 0; lossStart = lossLine = null;
    pendingRecovery = recoveryQuality = null; lastRecovery = -Infinity; recoveryAttempts.clear();
    cancelRead(); cancelSolve(); publish(null);
  }
  // The proof is passed on as the camera made it, so a delayed tier
  // (`stale: true`) reaches the published preview unchanged.
  function proof(frame) {
    if (!frame) return null;
    const match = isCurrent(frame);
    return match === true ? { corners: frame.corners } : match?.corners ? match : null;
  }
  function matches(a, b) {
    return a.key === b.key && sameScene(a, b);
  }
  // `line`: why the camera's detector gave no grid to follow (none found, one
  // that does not fit the type, one too blurred to read). It stands in place of
  // "Aligning…" and "Grid lost" until a grid is followed again or the detector
  // has another word on the view; "" is that a grid was found and could not be
  // followed, for which the session has its own line.
  function hide(line = null) {
    publish(null); release(best); best = null;
    // Nothing was ever found (the camera aimed at no grid, whose detector
    // suspends on every frame without one): there is no loss to count and
    // nothing to announce, neither "Aligning…" nor a reset as "Grid lost".
    if (!reference && !stored) return false;
    // A missing asynchronous proof hides the view, not the two already
    // verified observations of this original anchor. Resetting acquisition
    // here can starve OCR whenever worker replies span multiple camera ticks.
    // Changed content, settings and prolonged loss still reset ownership.
    // Bounded retention prevents a camera pointed elsewhere keeping old
    // images/work indefinitely. Brief motion never restarts this clock, but
    // it stands still while the worker builds an anchor: no proof can arrive
    // meanwhile, and an anchor longer than the limit once reset every read.
    const time = now();
    lossLine = line ?? lossLine;
    if (lossStart === null) { lossStart = lossTick = time; lossCounted = 0; }
    else { if (!lossPaused()) lossCounted += time - lossTick; lossTick = time; }
    if (lossCounted >= LOSS_LIMIT) {
      const why = lossLine;
      reset("grid-lost"); say(why || "Grid lost. Keep the whole puzzle in view to read again.");
    } else if (lossLine) say(lossLine);
    else if (time - lossStart >= ALIGN_NOTICE)
      say(pending ? "Aligning the grid — keeping the current read…" : "Aligning the grid — checking the printed clues…");
    return false;
  }
  function validate() {
    if (!active) return false;
    if (!autoSolve()) {
      if (solving) { solveGeneration++; solving = false; pending = false; cancelSolve(); }
      if (stored) {
        if (stored.result || stored.solveFinished) status = explained(stored.found, solvingOff(stored.found, playing()));
        stored.result = null; stored.solveFinished = false;
      }
    }
    const target = stored?.sample ?? reference;
    if (!target) return false;
    const view = proof(target);
    if (!view) return hide();
    lossStart = lossLine = null;
    commitRecovery();
    if (stored) publish({ ...stored, corners: view.corners, stale: view.stale === true });
    if (stored || pending) say(status);
    startSolve();
    return true;
  }
  function commitRecovery() {
    const job = pendingRecovery;
    if (!job) return;
    if (stored !== job.base || now() - job.finishedAt > 5000) {
      pendingRecovery = activeSample = null;
      if (stored === job.base) { stored.result = autoSolve() ? job.oldResult : null; stored.solveFinished = autoSolve() && job.oldSolveFinished; }
      onEvent({ stage: 'checking', reason: 'retry-expired' }); return;
    }
    if (!proof(job.base.sample) || !proof(job.sample)) return;
    pendingRecovery = activeSample = null;
    try {
      const found = mergeRecoveredClues(job.base.found, job.result, job.cells);
      stored = { ...job.base, found,
        result: !autoSolve() || found.recovery.changed.length ? null : job.oldResult,
        solveFinished: !autoSolve() || found.recovery.changed.length ? false : job.oldSolveFinished };
      status = explained(found, unsolvable(found) ?? `${recoveryCells(found).length} clues still need review. Re-read proposals remain unconfirmed.`);
      onEvent({ stage: 'checking', reason: 'targeted-complete', targets: job.cells,
        changed: found.recovery.changed.length, calls: job.result.ocrStats?.calls ?? 0, found });
    } catch (error) {
      stored.result = autoSolve() ? job.oldResult : null; stored.solveFinished = autoSolve() && job.oldSolveFinished;
      status = error.message || 'The retry could not be applied. Capture for review.';
      onEvent({ stage: 'checking', reason: 'retry-rejected' });
    }
  }
  function startRecovery(sample, cells) {
    const base = stored, id = ++generation, oldResult = base.result, oldSolveFinished = base.solveFinished;
    activeSample = sample; best = null; pending = true; lastRecovery = now();
    // A retry is a proposal, as a full re-read is: the reading keeps its
    // result while the retry runs, and only a merge that changes a clue
    // withdraws it (commitRecovery). So a solved reading stays solved: the
    // camera's freeze, which waits for retries at most three seconds, and its
    // shutter freeze it with its solution, and the help line keeps the
    // wait's text. No solve runs here (`pending`); cancelling is a fence.
    solveGeneration++; solving = false; cancelSolve();
    for (const cell of cells) recoveryAttempts.set(cell, (recoveryAttempts.get(cell) ?? 0) + 1);
    const previous = new Map(recoveryQuality?.cells?.map(c => [c.cell, c]) ?? []);
    for (const item of sample.quality?.cells ?? []) if (cells.includes(item.cell)) previous.set(item.cell, item);
    recoveryQuality = { ...sample.quality, cells: [...previous.values()] };
    const owns = () => active && id === generation && stored === base;
    // A failed refinement must not retire a valid full reading. Retire only
    // this request; late replies cannot mutate the retained board or a retry.
    const failed = reason => {
      if (!owns()) return;
      generation++; pending = false; pendingRecovery = activeSample = null;
      clearDeadline(); cancelRead(); release(sample);
      base.result = autoSolve() ? oldResult : null;
      base.solveFinished = autoSolve() && oldSolveFinished;
      status = reason === 'retry-timeout'
        ? 'Clue retry timed out. Keeping the previous reading; capture to review.'
        : 'Could not re-read those clues. Keeping the previous reading; capture to review.';
      onEvent({ stage: 'checking', reason, cancelledRead: reason === 'retry-timeout' });
      validate();
    };
    status = `Re-reading ${cells.length} unclear clues from a clearer frame…`; say(status);
    onEvent({ stage: 'reading', reason: 'targeted', targets: cells });
    deadline = setTimer(() => failed('retry-timeout'), 90000);
    void (async () => {
      try {
        const result = await readCells(sample, base.found, cells);
        if (!owns()) return;
        // Reserve budget before starting, but refund work explicitly skipped
        // before OCR. Keep the inspected quality and cooldown to avoid a loop
        // on identical pixels; a later genuinely clearer frame is still eligible.
        if (result.identicalCrops === true || result.ocrStats?.calls === 0) {
          for (const cell of cells) recoveryAttempts.set(cell, Math.max(0, (recoveryAttempts.get(cell) ?? 1) - 1));
          activeSample = null;
          base.result = autoSolve() ? oldResult : null;
          base.solveFinished = autoSolve() && oldSolveFinished;
          status = explained(base.found, 'No new clue evidence. Keeping the previous reading; waiting for a clearer frame.');
          onEvent({ stage: 'checking', reason: 'retry-skipped', targets: cells, calls: 0 });
          return;
        }
        pendingRecovery = { base, result, cells, sample, oldResult, oldSolveFinished, finishedAt: now() };
      } catch (error) {
        failed('retry-failed');
      } finally {
        release(sample);
        if (owns()) { pending = false; clearDeadline(); validate(); }
      }
    })();
  }
  function startSolve() {
    if (!autoSolve() || pending || pendingRecovery || !stored?.readComplete || stored.solveFinished || unsolvable(stored.found)) return;
    const target = stored, id = generation, solveId = ++solveGeneration;
    // Only a freshly verified reading can start a solve. A result arriving
    // during movement remains queued until the grid reappears unchanged.
    if (!proof(target.sample)) return;
    target.solveFinished = true; pending = true; solving = true;
    status = "Finding a solution on this device…"; say(status);
    onEvent({ stage: "solving", reason: "started" });
    void (async () => {
      try {
        // A search that ran out of its budget is tried once more, no oftener:
        // each such try ends the interpreter, which then loads again.
        const asked = JSON.stringify(target.found.puzzle), known = answered?.asked === asked ? answered : null,
          over = (answer) => answer?.status === "out-of-time";
        const result = await (known && (!over(known.result) || known.tries > 1) ? known.result : solve(clone(target.found.puzzle)));
        if (!active || id !== generation || solveId !== solveGeneration || !autoSolve() || stored !== target) return;
        const tries = (known?.tries ?? 0) + 1;
        if (result?.status === "unique") answered = null;
        else if (result?.complete === true || over(result)) answered = { asked, result, tries };
        onEvent({ stage: "checking", reason: result?.status || "unfinished" });
        // The type that Automatic detection took the page for is a guess too.
        const guess = boxGuess(target.found), as = target.found.asked === "auto" ? ` as a ${TYPES[target.found.puzzle.type]}` : "";
        if (result?.status === "unique" && result.complete === true) {
          target.result = result;
          status = "Solution preview — check the clues and rules. Tap the shutter to save this picture.";
        } else status = result?.status === "multiple" ? explained(target.found, guess
            ? `More than one solution with ${guess}. ${SET_BOXES}` : "More than one solution — check the readings and puzzle type.")
          : result?.status === "no-solution" ? explained(target.found, guess
            ? `No solution${as} with ${guess}. ${SET_BOXES}` : as
            ? `No solution${as}. Close the camera to set the puzzle type, or move closer.` : "No solution to these readings — move closer or review the clues.")
          : over(result) && tries > 1 ? "No answer in the time the live view has. Check the readings, or capture and solve in the full editor."
          : "Preview search paused. Keep the grid in view to retry, or capture and use the full editor.";
      } catch (error) {
        if (active && id === generation && solveId === solveGeneration && autoSolve()) status = error.message || "Preview search failed. Capture to review the clues.";
      } finally {
        if (active && id === generation && solveId === solveGeneration) { pending = false; solving = false; validate(); }
      }
    })();
  }
  // A newly verified camera frame: re-check what is displayed against it.
  function motion() { validate(); }
  function observe(frame) {
    if (!active) { release(frame); return; }
    // A detection can finish after the camera has moved. Verify that captured
    // frame against the current pixels, rather than rejecting its background.
    if (!proof(frame)) { release(frame); hide(); return; }
    lossLine = null;
    // Over the picture's edge a grid only loses rows and columns: with one
    // outer column out of view for a moment, 9 x 9 is found as 9 x 8. So a
    // larger one shows that the reference was cut, and takes its place at once.
    if (reference && reference.key !== frame.key && frame.rows >= reference.rows && frame.cols >= reference.cols) reset();
    if (reference && !matches(reference, frame)) {
      // First mismatch hides immediately; two matching fresh detections are
      // needed to declare a different puzzle. Neither can show the old result.
      // A smaller grid counts the same. (A change of settings starts over at
      // once: the camera invalidates the session.)
      if (!challenger || !matches(challenger, frame)) {
        challenger = { ...frame, image: null }; release(frame); hide(); return;
      }
      reset("content-changed"); say("Printed content changed — reading the new clues…");
    }
    challenger = null; lossStart = null;
    if (!reference) reference = { ...frame, image: null };
    stable++;
    const targets = readCells && stored?.readComplete ? recoveryCells(stored.found) : [];
    if (!pending && (targets.length || !best || frame.sharpness >= best.sharpness)) { if (best !== frame) release(best); best = frame; }
    else if (frame !== best) release(frame);
    if (!validate() || pending || pendingRecovery || stable < 2) return;
    if (targets.length) {
      const spent = targets.every(cell => (recoveryAttempts.get(cell) ?? 0) >= 2);
      const cells = spent ? [] : clearerCells(stored.found, recoveryQuality, best?.quality, recoveryAttempts);
      if (cells.length && now() - lastRecovery >= 1500) {
        if (best && proof(stored.sample) && matches(stored.sample, best)) startRecovery(best, cells);
        return;
      }
      // A reading that has its solution, or is not to be solved, stays, and a
      // page that looks turned waits for the turn. Any other may be wrong
      // beyond its yellow clues (a clue misread with confidence, or missed),
      // which no targeted retry looks at: it is read again in full below, at
      // the times a reading without yellow clues is.
      const turn = turnedPage(stored.found), stays = !autoSolve() || stored.result?.status === "unique" || !!turn;
      if (spent && stays) status = explained(stored.found, 'Automatic retries finished — capture to review the remaining clues.');
      // A page that looks turned waits for the turn, not for a clearer
      // frame, and the export says so in place of clearer-frame-needed.
      else status = explained(stored.found, 'Waiting for a clearer frame of the unclear clues (uncertain ? in the legend). Capture to review them manually.');
      say(status);
      onEvent({ stage: 'checking', reason: spent ? 'retry-exhausted' : turn ? `grid-${turn}` : 'clearer-frame-needed', targets });
      if (stays) return;
    }
    const elapsed = now() - lastRead, sharper = attempts > 0 && Number.isFinite(best?.sharpness) &&
      best.sharpness >= Math.max(lastSharpness * 1.3, lastSharpness + 40);
    if (sharper) { if (elapsed < 1000) return; }
    else {
      if (stored?.result?.status === "unique" || (!autoSolve() && stored?.readComplete)) return;
      if (elapsed < Math.min(24000, 3000 * 2 ** Math.max(0, attempts - 1))) return;
    }
    const id = ++generation, sample = best;
    if (!sample) return;
    best = null; activeSample = sample; pending = true; attempts = sharper ? 1 : attempts + 1;
    // The sharpest frame read so far: with yellow clues the latest frame is
    // read, and an ordinary one after a soft one is no gain in sharpness.
    lastRead = now(); lastSharpness = Math.max(lastSharpness, Number.isFinite(sample.sharpness) ? sample.sharpness : 0);
    // A full retry is a proposal until it completes. Keep the accepted reading
    // in stored so its anchor stays retained/proved and a failed partial atlas
    // cannot replace it. First acquisition still publishes partial clues.
    const base = stored?.readComplete ? stored : null;
    let reading = true;
    const owns = () => reading && active && id === generation;
    const failedRetry = reason => {
      if (!owns()) return;
      // Retire this request before cancellation, which can deliver callbacks.
      reading = false; generation++; clearDeadline(); pending = false;
      stored = base; release(sample);
      if (activeSample === sample) activeSample = null;
      cancelRead();
      status = reason === "full-retry-timeout"
        ? "Recognition retry timed out. Keeping the previous reading; capture to review."
        : "Could not re-read this frame. Keeping the previous reading; capture to review.";
      onEvent({ stage: "checking", reason, cancelledRead: reason === "full-retry-timeout" });
      // Retention is not permission to paint: proof(base.sample) still gates
      // the overlay, and prolonged loss, changed content and Stop still reset.
      validate();
    };
    status = "Reading printed clues… Keep the grid in view."; say(status);
    onEvent({ stage: "reading", reason: "full-read" });
    deadline = setTimer(() => {
      if (!owns()) return;
      if (base) { failedRetry("full-retry-timeout"); return; }
      reset(); say("Recognition timed out. Keep the grid in view to retry, or capture for manual review.");
    }, 90000);
    void (async () => {
      try {
        let found;
        try {
          found = await read(sample, message => {
            if (!owns()) return;
            status = message; if (validate()) say(message);
          }, partial => {
            if (!owns()) return;
            checkShape(partial.puzzle);
            if (!base) stored = { found: partial, result: null, corners: sample.corners, sample };
            validate();
          });
        } finally { release(sample); if (activeSample === sample) activeSample = null; }
        if (!owns()) return;
        clearDeadline(); checkShape(found.puzzle);
        stored = { found, result: null, corners: sample.corners, sample, readComplete: true };
        recoveryQuality = sample.quality; recoveryAttempts.clear();
        onEvent({ stage: 'checking', reason: 'read-complete', found });
        const turn = turnedPage(found);
        if (turn) onEvent({ stage: 'checking', reason: `grid-${turn}` });
        const blocker = unsolvable(found);
        status = blocker ? explained(found, blocker) : autoSolve() ? "Clues read — checking the current grid…" : explained(found, solvingOff(found, playing()));
        if (!blocker && !turn && !autoSolve()) onEvent({ stage: 'checking', reason: 'auto-solve-off' });
        validate();
      } catch (error) {
        if (base) failedRetry("full-retry-failed");
        else if (owns() && error?.name !== "AbortError") {
          status = error.message || "Could not read this frame. Try moving closer."; if (validate()) say(status);
          // The next try would say that it reads: what is missing can be read before it.
          if (error.notLoaded) lastRead = now();
        }
      } finally { if (owns()) { reading = false; clearDeadline(); pending = false; validate(); } }
    })();
  }
  return {
    start() { if (active) return; active = true; answered = null; reset("started"); },
    stop() { active = false; reset("stopped"); lastStatus = ""; held = null; },
    // The reason goes into the reset's diagnostics event: the camera retires
    // a reading at the freeze ("frozen") and at Clear ("cleared") too.
    invalidate(reason = "settings-or-detection") { reset(reason); },
    // One-off guidance from the camera through the same writer, so the next
    // status is not skipped as a repeat of a line that was overwritten.
    notify(message) { lastStatus = message; onStatus(message); },
    // A message the camera keeps asserting while its condition lasts, in place
    // of the status; hold(null) releases it and the status is shown again.
    // The camera calls hold(null) on every heartbeat, so only an actual
    // release may forget the last line: otherwise the unchanged status would
    // be rewritten, and announced, ten times a second.
    hold(message) {
      const released = held !== null && message === null;
      held = message;
      if (message === null) { if (released) lastStatus = ""; return; }
      if (lastStatus !== message) { lastStatus = message; onStatus(message); }
    },
    // A hold of the line as it stands: nothing is written, and the status
    // stays off the help line until the next hold, release or note.
    keep() { held = lastStatus; },
    // The turn the help line names (TURNED_HELP), or null: the line last
    // written through the session, which a hold, a note or a newer status
    // replaces. A capture without a reading takes it to the editor's crop.
    get turn() { return Object.keys(TURNED_HELP).find((turn) => TURNED_HELP[turn] === lastStatus) ?? null; },
    suspend: hide, motion, observe, validate,
    get preview() { return preview; },
    get busy() { return pending; },
    get settled() { return !!stored?.readComplete && !pending && !pendingRecovery; },
    // Whether the complete reading may still change: a read, solve or retry is
    // running or waiting to be applied, or an uncertain marked clue has an
    // automatic retry left. The camera holds a freeze for it, briefly.
    get refining() {
      if (!stored?.readComplete || !readCells) return false;
      if (pending || pendingRecovery) return true;
      return recoveryCells(stored.found).some(cell => (recoveryAttempts.get(cell) ?? 0) < 2);
    },
    // Every frame whose anchor the tracker must retain and compare new
    // detections with.
    get trackingFrames() { return [stored?.sample, reference, challenger, best, activeSample].filter(Boolean); },
    // The frames whose proofs the session reads: the anchor frame (the
    // overlay, validation and solving) and the frame being read, which becomes
    // the anchor frame once its first clues arrive and which a finished retry
    // checks before it is applied. The reference, the challenger and the best
    // frame are only compared through sameScene, which uses the matches
    // recorded when an anchor is built.
    get proofFrames() { return [stored?.sample ?? reference, activeSample].filter(Boolean); },
    get anchorFrame() { return stored?.sample ?? reference; },
  };
}
