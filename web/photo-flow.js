import { onEditUndo } from "./edit-history.js";
import { fitReviewNotes } from "./session.js";
import { createScanDiagnostics } from "./scan-diagnostics.js";
import { setupDiagnosticsUI } from "./diagnostics-ui.js";
import { rotatePhotoSource, photoDetail, hasPhotoSource } from './photo-detail.js';
import { TYPES, MISFIT, CAGE_LIKE, CLUELESS, clueless, isCage, sizeNeeded, checkShape, clashingDigits, fitPlay, fitBlackReadings, makePuzzle, toCheck } from "./model.js";
import { fallbackCorners, turnCorners, validQuad } from "./geometry.js";
import { importPhoto } from "./photo-import.js";
import { turnCue } from "./turn-cues.js";
import { noWebAssembly } from "./not-loaded.js";
import { createLiveCamera, PREVIEW_NAME } from "./live-camera.js";
import { readingCounts } from "./live-overlay.js";
import { cameraModal } from "./camera-modal.js";
import { onHomeScreen } from "./download.js";
import { intoView } from "./into-view.js";
import { TASK_STOPPED } from "./task-controller.js";

// The line the camera's panel starts every session with, until the camera
// writes its first (openCamera). index.html has the same text for the panel
// before any session, and app.test.js holds the two together. It promises no
// solution: the previews show one only with automatic solving ticked and
// Editing not set to Play, and the camera's own aiming line says so there
// (live-camera.js).
export const CAMERA_START_HELP = "Hold the whole grid steady. Recognition appears here.";

export function setupPhotoFlow({
  $,
  state,
  scanner,
  stopTask,
  invalidate,
  begin,
  finish,
  fail,
  render,
  status,
  remember,
  persist,
  clearPhotoMapping,
  solveNow,
  boxDefault,
  setLayout,
  warmSolver,
  getJobId,
  setDeadline,
  // Keeps the second line of the status just set in view while the running
  // task goes on (task-controller.js keep).
  keepDetail,
  savePicture,
  releaseSolver,
  adoptSolver,
  liveFactory = createLiveCamera,
}) {
  let stream = null,
    cameraEpoch = 0,
    drag = -1,
    // Corners from a detection that asked for manual corners (confidence at
    // most 0.8) and that the user has not moved since: Read may still run on
    // them, but its reading must come back entirely under review.
    unconfirmedCorners = false,
    // The size of the lattice the detector found through the corners, until
    // a corner moves: a Read at another size reads cells that are not the
    // grid's, and comes back entirely under review too.
    detectedLayout = null,
    // The size in the controls is this photograph's: a detection found it, or
    // its capture was read at it. A corner that moves changes nothing here.
    sized = false,
    // Boxes the controls took from the grid's size alone, found or typed, which
    // a reading with them asks the user to confirm, and that reading's source
    // once one was taken (settleProposal).
    proposedBoxLayout = null,
    proposalSource = null,
    // The crop is still the fallback crop a new photograph starts on
    // (acceptPhoto): no detection has answered for it, no corner has moved and
    // no capture has brought its own corners. A Read through it highlights
    // every cell, so a Read tapped while a detection runs on it waits for that
    // detection: `gridSearch` holds the detection's task, the status line it
    // started with, and whether a Read waits for it.
    fallbackCrop = false,
    gridSearch = null,
    // Nobody has looked for the photograph's grid yet, because the program for
    // that did not come: the next Read looks first (requestRead).
    unsearched = false,
    // A photograph chosen from a file while it is opened (read, checked and
    // decoded), before it replaces the one in the crop editor: the opening's
    // task, and whether a Read tapped meanwhile waits for it (Read puzzle).
    opening = null,
    // An opening that a stop has just dropped, with the status on screen at
    // the stop, until the line says so (taskStopped).
    dropped = null,
    // The quarter turns by which the crop's corners stand turned from the
    // photograph's own frame: a Read that turned the photograph turned them
    // with it (turnCorners), so that handle 1 is the grid's top-left. The
    // corners a new photograph, a detection or a capture brings stand in that
    // frame; a moved corner keeps the turn, and Undo brings back the turn of
    // the corners it brings back.
    cropTurns = 0,
    live = null,
    // The opening (its cameraEpoch) that is waiting for the browser to hand
    // the camera over, behind the permission prompt as a rule: the status
    // says "Opening camera…" meanwhile (openCamera).
    asking = null,
    pendingPlayback = null,
    playbackTimer = null,
    captured = null,
    saving = false,
    // The page's idle solver while the camera opens: the live previews
    // take it over once they start, and it goes back if they never do. None
    // is parked while Editing is set to Play: the page then keeps its own.
    parkedSolver = null,
    // A Clear tap in progress, and the check that a resumed stream delivers frames.
    resuming = null,
    frameCheck = null,
    // The muted camera track a Clear (or a retry) waits on, and that attempt.
    mutedWait = null;
  // Photo undo stores geometry/review metadata, never canvases or decoded
  // pixels. Each crop change has a distinct token, so an undo cannot rewind
  // a later detection or manual adjustment, even on the same photograph.
  const photoOwners = new WeakMap();
  let cropRevision = {};
  function photoOwner() {
    if (!state.photo) return null;
    if (!photoOwners.has(state.photo)) photoOwners.set(state.photo, {});
    return photoOwners.get(state.photo);
  }
  function rememberPhotoRead() {
    const owner = photoOwner(), before = {
      corners: state.corners.map((p) => ({ ...p })),
      proposedBoxLayout: proposedBoxLayout && { ...proposedBoxLayout },
      proposalSource, unconfirmedCorners, cropTurns, revision: cropRevision,
    }, after = {};
    const previous = state.history?.at(-1);
    remember();
    cropRevision = after;
    const snapshot = state.history?.at(-1);
    if (!snapshot || snapshot === previous) return;
    onEditUndo(state, snapshot, () => {
      // restoreEdit has restored the board; the size controls stay.
      if (photoOwner() === owner && cropRevision === after) {
        state.corners = before.corners.map((p) => ({ ...p }));
        proposedBoxLayout = before.proposedBoxLayout && { ...before.proposedBoxLayout };
        proposalSource = before.proposalSource;
        unconfirmedCorners = before.unconfirmedCorners;
        cropTurns = before.cropTurns;
        cropRevision = before.revision;
      }
      // A later crop, of this photograph or of a newer one, also keeps its own
      // confirmation (a corner move, a detection or a capture's tracker).
      // Results/cell crops belong to the undone read, not to its predecessor.
      // Nothing here revives an old photo, solver result or image consent.
      clearPhotoMapping();
      drag = -1;
      // The scan report of a newer photograph is that one's own.
      if (!state.photo || photoOwner() === owner)
        diagnostics.begin("photo", { ...(state.layout || state.puzzle), type: $("puzzle-type").value,
          autoSolve: $("auto-solve").checked });
      drawCrop();
    });
  }
  const returnSolver = (worker) => (adoptSolver ? adoptSolver(worker) : worker.terminate());
  // Whether Editing is set to Play. The user then means to solve the puzzle,
  // so nothing shows its solution unasked: a still photograph's clear reading
  // is not solved (readPhoto), and the live camera only reads (openCamera).
  const inPlay = () => $("edit-tool").value === "play";
  const diagnostics = createScanDiagnostics();
  setupDiagnosticsUI({ $, diagnostics, getSource: () => diagnostics.snapshot().source === "live"
    ? (live?.diagnosticSource?.() ?? { image: null, verified: false })
    : { image: state.photo, verified: !!state.photoSource && state.photoSource === state.puzzleSource } });
  const modal = cameraModal($("camera-panel"), $("camera"));
  const CONSTRAINTS = {
    audio: false,
    video: {
      facingMode: { ideal: "environment" },
      width: { ideal: 1920 },
      height: { ideal: 1440 },
    },
  };
  // The panel's state: live, frozen (a solved picture held until Clear),
  // captured or closed. Marking only: it never plays or pauses, and harness
  // nodes may lack dataset or setAttribute.
  function markView(view) {
    $("camera-panel").setAttribute?.("data-view", view);
    $("clear-freeze").hidden = view !== "frozen";
    $("view-state").hidden = view !== "frozen";
  }
  const videoTracks = () => stream ? (stream.getVideoTracks?.() ?? stream.getTracks?.() ?? []) : [];
  // A stream Clear can simply play again: its camera is still on.
  const streamUsable = () => {
    const track = videoTracks()[0];
    return !!track && track.readyState !== "ended";
  };
  // iOS mutes a live camera track while it cannot feed it: another app or a
  // call holds the camera, Split View, system pressure. A new track would be
  // muted as well and deliver no frame, so the track is kept, and the
  // attempt goes on when it unmutes.
  const BUSY = {
    frozen: "Another app or the system is using the camera. Save picture keeps this solution; Clear finishes once the camera is free.",
    live: "Another app or the system is using the camera. The preview resumes once it is free.",
  };
  // The latest attempt runs once, and only while the track is still the
  // page's camera (not closed, turned off or replaced meanwhile).
  function afterUnmute(track, attempt) {
    mutedWait = { track, attempt };
    track.addEventListener?.("unmute", () => {
      if (mutedWait?.track !== track) return;
      const wait = mutedWait;
      mutedWait = null;
      if (videoTracks()[0] === track) void wait.attempt();
    }, { once: true });
  }
  // The live camera froze its solved view, or Clear made it live again. The
  // camera stays on while frozen (the user's choice: no new permission
  // prompt, no start-up delay on Clear): its tracks stay live and enabled,
  // and the video element stays attached, paused behind the still, so Clear
  // only plays it again inside its tap. Detaching it and attaching the same
  // stream again left WebKit's new player without a frame, so Clear timed
  // out. A paused WebKit player keeps drawing the picture of the freeze
  // while its presented count runs on: the live camera discards the first
  // frame after Clear for that.
  function onViewChange(view) {
    markView(view);
    if (view !== "frozen") return;
    $("video").pause?.();
    // Frames arrived after all: a retry offered for a silent stream is moot,
    // and the frozen row holds only Save picture and Clear.
    clearTimeout(frameCheck); frameCheck = null;
    pendingPlayback = null; $("start-camera").hidden = true;
  }
  // A camera turned off while frozen, by the page being hidden or by the
  // system ending the track, leaves the frozen picture, its reading and Save
  // picture in place. Clear asks for the camera again, which can bring the
  // permission prompt back (Safari after a while without capture, a
  // home-screen app in a new session).
  const RELEASED = {
    hidden: "The camera was turned off while the app was in the background. Save picture keeps this solution; Clear turns it back on, and the phone may ask for camera access again.",
    ended: "The camera stopped. Save picture keeps this solution; Clear tries to turn it back on, and the phone may ask for camera access again.",
  };
  function releaseStream(cause) {
    for (const track of stream?.getTracks?.() ?? []) track.stop();
    stream = null;
    $("video").srcObject = null;
    // Clear is the way back, asking for the camera inside its tap. A Start
    // preview offered for the old stream's playback has nothing left to play.
    pendingPlayback = null; $("start-camera").hidden = true;
    $("camera-help").textContent = RELEASED[cause];
    diagnostics.event({ stage: "complete", reason: "camera-released" });
  }
  // Listen before playback starts: a track can end while the browser is
  // still deciding whether to play, and a dead stream must not sit behind
  // a "Start preview" button.
  function watchTracks(acquired, epoch) {
    for (const track of acquired.getTracks())
      track.addEventListener?.("ended", () => {
        if (epoch !== cameraEpoch || stream !== acquired) return;
        if (live?.view === "frozen") releaseStream("ended");
        else { stopCamera(); cameraFailed("Camera disconnected.", "Your saved pictures and puzzle are unchanged."); }
      }, { once: true });
  }
  // Set the properties as well as the HTML attributes before assigning a
  // MediaStream. WebKit can require explicit muted inline playback.
  function attachVideo() {
    const video = $("video");
    video.muted = true;
    video.playsInline = true;
    video.srcObject = stream;
    return video;
  }
  // The browser's own words for a failure, with one full stop at their end.
  const ended = (error) => `${String(error.message || "unavailable").replace(/[.\s]+$/, "")}.`;
  // On the Home Screen iOS asks for the camera at each start of the app, and once
  // a link was opened in a window it can refuse without asking until the app is
  // closed (WebKit bugs 327237 and 329593): another try does not help there.
  const REFUSED = "The iPhone refused the camera. If it did not ask you, close the app completely and open it again.";
  // The camera again after it was turned off while frozen, asked for inside
  // the Clear tap so that a browser that prompts again can.
  async function attachStream(epoch) {
    const acquired = await navigator.mediaDevices.getUserMedia(CONSTRAINTS);
    if (epoch !== cameraEpoch || document.hidden) {
      acquired.getTracks().forEach((t) => t.stop());
      return false;
    }
    stream = acquired;
    watchTracks(acquired, epoch);
    attachVideo();
    return true;
  }
  // A playback promise can remain pending when a browser has connected a
  // stream but received no frame. Offer a recoverable explicit retry. The
  // error carries the promise, since the first frame may come all the same.
  function playWithTimeout(video) {
    let timer = null;
    const playing = video.play();
    return Promise.race([
      playing,
      new Promise((_, reject) => {
        timer = playbackTimer = setTimeout(() => reject(Object.assign(
          Error("No camera frame arrived. Tap Start preview to retry."),
          { name: "PreviewTimeout", playing },
        )), 8000);
      }),
    ]).finally(() => {
      clearTimeout(timer);
      if (playbackTimer === timer) playbackTimer = null;
    });
  }
  // A stream that plays but delivers no frame for three seconds gets Start
  // preview. Frames that arrive later take that offer back, also with
  // automatic solving off, where no freeze would ever hide it. `offered`:
  // a live retry failed and offered Start preview again, so the check only
  // waits for frames to take it back. `since`: the frame count when that
  // retry began, so frames seen before its tap cannot take its offer back.
  function watchFrames(epoch, offered = false, since = 0) {
    clearTimeout(frameCheck);
    const check = (first) => {
      frameCheck = null;
      if (epoch !== cameraEpoch || live?.view !== "live") return;
      if (live.stats?.scheduling?.observed > since) {
        if (!first && pendingPlayback === resumePlayback) { pendingPlayback = null; $("start-camera").hidden = true; }
        return;
      }
      if (first) {
        pendingPlayback = resumePlayback;
        $("start-camera").hidden = false;
        $("camera-help").textContent = "No camera frame arrived. Tap Start preview to retry.";
      }
      frameCheck = setTimeout(() => check(false), 500);
    };
    frameCheck = setTimeout(() => check(!offered), offered ? 500 : 3000);
  }
  // The page made the video a new player (Start preview's pause, srcObject
  // and load, or a stream attached again), whose count of presented frames
  // starts from zero. On a live view the live camera's frame scheduler starts
  // over at once (replay), or it would take every frame for a repeat until
  // the count passed the old player's: at once, not once play() resolves,
  // since a play() that times out or is interrupted leaves the new player in
  // place and its frames can come later. A frozen view's Clear starts the
  // scheduler afresh itself (resume).
  function newPlayer() { if (live?.view === "live") live.replay?.(); }
  // Clear: play the camera again inside the tap, asking for it first if it
  // was turned off meanwhile, and only then let the live camera scan anew.
  // The frozen picture stays on screen until playback has resumed, and stays
  // (with Save picture) if the camera cannot come back. Start preview calls
  // this again after a refused or stalled play(), and also while the view is
  // live, when the frame check offers it: only a call that began on a frozen
  // view may clear one, so a solution that freezes during that retry stays.
  // No frame check runs while a call waits, so none can take back an offer
  // that the call's failure then makes again; a live retry that fails
  // watches for frames to take its own offer back. True once a live view
  // plays that was live before.
  async function resumePlayback() {
    const epoch = cameraEpoch;
    if (!live) return;
    const view = live.view, clearing = view === "frozen";
    let seen = live.stats?.scheduling?.observed ?? 0;
    pendingPlayback = resumePlayback;
    clearTimeout(frameCheck); frameCheck = null;
    $("start-camera").disabled = true; $("clear-freeze").disabled = true;
    let owner = null;
    try {
      const camera = videoTracks()[0];
      if (camera?.muted === true && camera.readyState !== "ended") {
        $("camera-help").textContent = clearing ? BUSY.frozen : BUSY.live;
        afterUnmute(camera, clearing ? clearFrozen : resumePlayback);
        return;
      }
      if (!streamUsable()) {
        for (const track of stream?.getTracks?.() ?? []) track.stop();
        stream = null;
        $("video").srcObject = null;
        $("camera-help").textContent = "Turning the camera back on…";
        if (!(await attachStream(epoch))) {
          if (epoch === cameraEpoch) $("camera-help").textContent = RELEASED.hidden;
          return;
        }
        newPlayer(); seen = live?.stats?.scheduling?.observed ?? 0;
      } else if ($("video").srcObject !== stream) { // Inside the tap, before play().
        attachVideo(); newPlayer(); seen = live.stats?.scheduling?.observed ?? 0;
      }
      owner = stream;
      await playWithTimeout($("video"));
      // Closed, captured or released meanwhile: that path's own state stands.
      if (epoch !== cameraEpoch || !live || stream !== owner) return;
      pendingPlayback = null;
      $("start-camera").hidden = true;
      if (clearing && live.view === "frozen") live.resume?.();
      // A solution that froze while a live retry played stays as it is.
      if (live.view !== "live") return;
      $("take-photo").focus?.();
      watchFrames(epoch);
      return true;
    } catch (error) {
      // Closed, captured, or the stream released or replaced meanwhile
      // (play() then rejects): that path's own text stands. So does a view
      // that froze meanwhile: the freeze pauses the video, which rejects a
      // pending play() with an AbortError.
      if (epoch !== cameraEpoch || (owner && stream !== owner) || live?.view !== view) return;
      // With a stream, play() itself failed: refused without a gesture,
      // silent, or interrupted (WebKit rejects it with an AbortError while a
      // call or another app holds the media session). The camera is on, so
      // Start preview retries. Without one, getUserMedia failed.
      if (stream && ["NotAllowedError", "PreviewTimeout", "AbortError"].includes(error.name)) {
        $("start-camera").hidden = false;
        $("camera-help").textContent = error.name === "PreviewTimeout" ? error.message
          : error.name === "AbortError" ? "Camera playback was interrupted. Tap Start preview to resume the camera."
          : "Tap Start preview to resume the camera.";
        if (view === "live") watchFrames(epoch, true, seen);
      } else {
        const denied = error.name === "NotAllowedError", home = denied && onHomeScreen();
        $("camera-help").textContent = (home ? REFUSED : denied ? "Camera permission was denied."
          : `The camera could not turn on: ${ended(error)}`)
          + (clearing ? ` Save picture keeps this solution${denied && !home ? "; Clear tries again" : ""}.`
            : home ? "" : " Restart live scanning tries again.");
      }
    } finally {
      if (epoch === cameraEpoch) { $("start-camera").disabled = false; $("clear-freeze").disabled = false; }
    }
  }
  // The live camera reports its own end; one that never ran has nobody else.
  const cameraOff = () => diagnostics.event({ stage: "idle", reason: "stopped" });
  function stopCamera() {
    cameraEpoch++;
    if (stream && !live) cameraOff();
    live?.stop();
    live = null;
    if (parkedSolver) {
      const worker = parkedSolver;
      parkedSolver = null;
      returnSolver(worker);
    }
    pendingPlayback = null;
    clearTimeout(playbackTimer); playbackTimer = null;
    clearTimeout(frameCheck); frameCheck = null;
    // A Clear cut short by the close must not leave its button disabled.
    resuming = null; $("clear-freeze").disabled = false;
    markView("closed");
    $("start-camera").hidden = true;
    document.body?.classList.remove("camera-open");
    if (stream) for (const track of stream.getTracks()) track.stop();
    stream = null;
    $("video").srcObject = null;
    $("camera-panel").hidden = true;
    modal.close();
    captured = null;
  }
  // The panel is closed again: the page says why, where the user can read it.
  function cameraFailed(text, detail) {
    status(text, detail, "warning");
    intoView($("status"), "nearest");
  }
  async function openCamera() {
    stopTask();
    // The live view has workers of its own: not two OCR engines at once.
    scanner.cancel?.();
    // A photograph still being opened went with the task: the camera, a newer
    // choice of picture, says what happens in its own words (taskStopped).
    dropped = null;
    stopCamera();
    // Previews that solve take over the page's solver. Without automatic
    // solving the camera only reads and needs none, and the solver is released.
    // While Editing is set to Play the camera only reads too, but the solver
    // stays with the page, and alive, whatever the box says (the owner's
    // choice, November 2026): Check and Hint are what a player asks for next,
    // and they then do not wait for it to load again.
    parkedSolver = inPlay() ? null : (releaseSolver?.($("auto-solve").checked === true) ?? null);
    captured = null;
    const previewCanvas = $("live-preview");
    previewCanvas.getContext?.("2d")?.clearRect?.(0, 0, previewCanvas.width, previewCanvas.height);
    // The cleared canvas is the page's own again in what it says of itself
    // too. Its accessible name is the one index.html gives it (the owner's
    // choice, November 2026). The marks the session before left on it go
    // with the picture they described; that was not part of the choice, and
    // came with it (its view, its overlay and whether that is delayed, and
    // its counts, as data attributes: tests read them, the browser suites
    // waiting on all but the delay; nothing in the app reads them, and the
    // page gives the canvas none of its own).
    // The live camera
    // sets both when it starts, but that is only once the video plays, and
    // until then a panel opened again named its empty canvas after the last
    // session's picture, beside the new starting text below: "Frozen picture
    // of the solved puzzle: …" after a freeze, "Saved picture …" after
    // Retake. Set here, in the tap, as the help line is.
    previewCanvas.setAttribute?.("aria-label", PREVIEW_NAME);
    for (const mark of previewCanvas.getAttributeNames?.() ?? [])
      if (mark.startsWith("data-")) previewCanvas.removeAttribute(mark);
    $("take-photo").hidden = false;
    setShutter();
    $("retake-photo").hidden = $("download-live-capture").hidden = $("use-live-capture").hidden = true;
    // The help line starts every session with the panel's own text (the
    // owner's choice, November 2026). The camera writes its first line only
    // once the video plays, and until then a panel opened again showed the
    // last line of the session before: "Solution preview — frozen. …" after
    // a freeze, also with Editing set to Play since, or "Picture saved …"
    // after Retake. Set here, in the tap and while the panel is still hidden,
    // so that the old line is never on screen.
    $("camera-help").textContent = CAMERA_START_HELP;
    // "Why isn't this working?" starts closed: open, it could push these lines
    // off a small phone's screen.
    $("live-diagnostics").open = false;
    // The list of types is behind the panel: its small line names the one set.
    $("camera-type").textContent = `Puzzle type: ${TYPES[$("puzzle-type").value] ?? "Automatic detection"}.`;
    const epoch = cameraEpoch;
    try {
      if (!navigator.mediaDevices?.getUserMedia)
        throw Error("Live camera access needs HTTPS and a compatible browser.");
      status("Opening camera…", "Please allow camera access.");
      asking = epoch;
      let acquired;
      try { acquired = await navigator.mediaDevices.getUserMedia(CONSTRAINTS); }
      finally { if (asking === epoch) asking = null; }
      if (epoch !== cameraEpoch) {
        acquired.getTracks().forEach((t) => t.stop());
        return;
      }
      stream = acquired;
      watchTracks(acquired, epoch);
      $("camera-panel").hidden = false;
      modal.open();
      markView("live");
      $("close-camera").focus?.();
      const video = attachVideo();
      document.body?.classList.add("camera-open");
      let starting = false;
      // The report starts over with the camera; what was read before is past.
      const beginReport = () => diagnostics.begin("live", { type: $("puzzle-type").value, rows: Number($("rows").value), cols: Number($("cols").value),
        autoSolve: $("auto-solve").checked, playing: inPlay(), freezeWait: $("freeze-wait").checked === true });
      beginReport();
      const startPreview = async (playing = false) => {
        // One live camera, though a tap and a late first frame both ask for it.
        if (epoch !== cameraEpoch || live || starting) return;
        starting = true;
        $("start-camera").disabled = true;
        try {
          if (!playing) await playWithTimeout(video);
          if (epoch !== cameraEpoch) return;
          pendingPlayback = null;
          $("start-camera").hidden = true;
          status("Camera ready.", "Hold a clear grid steady; the shutter saves the view.");
          beginReport();
          live = liveFactory({ $, video, canvas: $("live-preview"), diagnostics,
            getSettings: () => ({
              type: $("puzzle-type").value,
              rows: Number($("rows").value), cols: Number($("cols").value),
              boxRows: Number($("box-rows").value), boxCols: Number($("box-cols").value),
              // These boxes came with a typed or a found size: a guess here too.
              suggestedBoxes: sameBoxes(proposedBoxLayout, currentLayout()),
              enabled: $("auto-capture").checked,
              autoSolve: $("auto-solve").checked,
              // Editing set to Play: the previews then solve nothing, as
              // without automatic solving, and the help line says why.
              playing: inPlay(),
              // The freeze's wait for clearer clues (off unless ticked).
              freezeWait: $("freeze-wait").checked === true,
            }),
            solverWorker: parkedSolver,
            onSolverReleased: returnSolver,
            onViewChange,
          });
          parkedSolver = null;
          live.start();
          setShutter();
        } catch (error) {
          if (epoch !== cameraEpoch) return;
          if (["NotAllowedError", "PreviewTimeout"].includes(error.name)) {
            // Camera permission may be granted while autoplay is disallowed.
            // Keep the acquired stream and let an explicit user gesture start it.
            $("start-camera").hidden = false;
            $("camera-help").textContent = error.name === "PreviewTimeout"
              ? error.message : "Camera connected. Tap Start preview to allow video playback.";
            // A camera that was slow to start, or held by a call, needs no tap.
            if (error.name === "PreviewTimeout") error.playing.then(() => startPreview(true), () => {});
            return;
          }
          stopCamera();
          cameraFailed("Camera preview could not start.", error.message || "Please retry the camera.");
        } finally {
          starting = false;
          if (epoch === cameraEpoch) $("start-camera").disabled = false;
        }
      };
      pendingPlayback = startPreview;
      await startPreview();
    } catch (e) {
      if (epoch !== cameraEpoch) return;
      stopCamera();
      cameraOff();
      $("native-camera").hidden = false;
      const denied = e.name === "NotAllowedError";
      cameraFailed(
        "Live camera could not open.",
        denied && onHomeScreen() ? `${REFUSED} Or choose a photo.`
          : `${denied ? "Camera permission was denied." : ended(e)} Choose a photo or use the phone’s camera app instead.`,
      );
    }
  }
  $("camera").onclick = openCamera;
  // Before Safari 16.4 no picture can be read: the recognition runs in a worker
  // that another worker starts, and there such a one could not load its script.
  // Array.fromAsync came with the same version. Without WebAssembly neither
  // reading nor solving works, whatever the version.
  const impossible = noWebAssembly();
  if (impossible) $("reading-needs").textContent = `${impossible.message} ${impossible.detail}`;
  $("reading-needs").hidden = !impossible && (!/^Apple/.test(globalThis.navigator?.vendor) || "fromAsync" in Array);
  const closeCamera = () => {
    stopCamera();
    status("Camera closed.", "Your puzzle and saved pictures are unchanged.");
  };
  $("close-camera").onclick = closeCamera;
  document.addEventListener("keydown", (event) => {
    // The camera panel covers the whole screen; Escape must leave it like a dialog.
    if (event.key === "Escape" && !$("camera-panel").hidden) { event.preventDefault?.(); closeCamera(); }
  });
  // The system can pause the camera's video while the view is live (another app
  // takes the camera, say). Scanning again needs its frames, and only a tap may
  // play it again on every browser: this one does, before scanning starts over.
  // Where the video cannot play yet, the help line keeps saying why.
  $("restart-live").onclick = async () => {
    if (live?.view === "live" && $("video").paused === true && !(await resumePlayback())) return;
    live?.restart?.();
  };
  // Clear, from its button or once a muted camera is free: one at a time.
  function clearFrozen() {
    if (live?.view !== "frozen" || resuming) return;
    const attempt = resuming = resumePlayback().finally(() => { if (resuming === attempt) resuming = null; });
    return attempt;
  }
  $("clear-freeze").onclick = clearFrozen;
  $("start-camera").onclick = () => {
    if (!pendingPlayback || $("start-camera").disabled) return;
    // Reset a stalled element on the user gesture, retaining the granted stream.
    const video = $("video");
    video.pause?.(); video.srcObject = stream; video.load?.();
    newPlayer();
    return pendingPlayback();
  };
  // The picture is opaque (a camera frame), so it covers the outline. Its
  // counts and accessible label replace the live view's, which described an
  // outline and a reading the picture may not have.
  function showPicture(canvas, picture, found) {
    if (canvas.width !== picture.width) canvas.width = picture.width;
    if (canvas.height !== picture.height) canvas.height = picture.height;
    canvas.getContext("2d").drawImage(picture, 0, 0);
    const counts = readingCounts(found);
    for (const [key, value] of Object.entries(counts)) canvas.setAttribute?.(`data-${key}`, String(value));
    canvas.setAttribute?.("data-delayed", "0");
    canvas.setAttribute?.("aria-label", found
      ? `Saved picture: ${counts.recognised} recognised, ${counts.uncertain} uncertain, ${counts.unknown} unread clues. Live results are not confirmed.`
      : "Saved picture without a reading. Crop and read it in the editor.");
  }
  // Save picture is off while there is nothing to save: until the live camera
  // runs, and while the last picture is being stored.
  function setShutter() { $("take-photo").disabled = saving || !live; }
  async function takePhoto() {
    if (!live || saving) return;
    let owner = cameraEpoch;
    try {
      const picture = live.capture();
      stopCamera();
      captured = picture;
      // The panel shows exactly the picture that is stored. A frozen one is
      // already on the canvas, with its own counts and label; while live the
      // screen showed the video, with at most an outline on the canvas, so the
      // picture is drawn there.
      const preview = $("live-preview");
      if (!picture.frozen) showPicture(preview, picture.annotated, picture.found);
      $("camera-panel").hidden = false;
      modal.open();
      markView("captured");
      preview.setAttribute?.("data-view", "captured");
      preview.setAttribute?.("data-overlay", "composition");
      document.body?.classList.add("camera-open");
      $("close-camera").focus?.();
      $("take-photo").hidden = true;
      $("retake-photo").hidden = false;
      // Without a live reading the picture still goes to the crop editor, so
      // "capture for manual review" is always a real path, not a dead end.
      $("use-live-capture").hidden = false;
      $("use-live-capture").textContent = picture.found
        ? "Review captured clues"
        : "Crop and read in the editor";
      $("download-live-capture").hidden = true;
      $("camera-help").textContent = "Saving this picture on your device…";
      const epoch = cameraEpoch;
      owner = epoch;
      saving = true;
      const saved = await savePicture(picture.annotated, picture.createdAt);
      if (epoch === cameraEpoch) {
        $("download-live-capture").hidden = false;
        // The reading is not on the board yet, and closing the camera loses it:
        // the line names the button that goes on.
        $("camera-help").textContent = saved
          ? `Picture saved in this browser. “${$("use-live-capture").textContent}” ${picture.found ? "puts it on the board" : "goes on with it"}.`
          : "The picture could not be stored here. Download the PNG to keep it.";
      }
    } catch (error) {
      if (owner === cameraEpoch) $("camera-help").textContent = error.message || "Could not capture this frame. Please retry.";
    } finally { saving = false; setShutter(); }
  }
  $("take-photo").onclick = () => void takePhoto();
  const CAPTURE_READY = ["Captured clues ready for review.",
    "The saved picture is unchanged. Confirm the clues and rules before solving or playing."],
    CAPTURE_CHECK = ["Checking which way up the captured picture is…",
      "Its digits may be turned, so every one stays highlighted until the check ends."],
    CAPTURE_UNCHECKED = ["Captured clues ready for review.",
      "Which way up the captured picture is could not be checked, so every digit stays highlighted."];
  // The way out of a wrong type stands beside the line that names it: a tap
  // that reads the same photograph with Automatic detection (app.js). It goes
  // with the next Read, and with the next line, whatever that says.
  const offerAutomatic = (offered) => { $("read-automatic").hidden = !offered; };
  // A reading that is no use as it is says so in place of the line just set:
  // its page does not fit the type set by hand (model.js misfit), or the board
  // holds no clue at all. `unsure`: through a crop that need not lie on the
  // grid, whose cells say nothing of the type.
  function sayUseless(found, type, unsure = false) {
    if (found.misfit && !unsure) status(MISFIT(type), "If it is one after all, check the clues and solve it.", "warning");
    else if (!clueless(found.puzzle)) return;
    else if (unsure) status("No clue could be read.", "Adjust scan: set the corners on the grid, then read the puzzle again.", "warning");
    else status(detectedLayout ? CLUELESS : "No clue could be read.",
      found.cageLike ? CAGE_LIKE
        : type === "auto" ? "Set the puzzle type and read the photo again, or enter the clues by hand."
          : isCage(type) ? "Take the photo again from closer, or enter the clues by hand."
            : "If the type is right, enter the clues by hand.", "warning");
    // Automatic detection is no way out for cages without a number: they are the
    // small print of a KenKen or a Killer, which it hardly ever names.
    offerAutomatic(!unsure && type !== "auto" && (found.misfit || !isCage(type)));
  }
  const leftToCheck = (warned) => toCheck(state, $("edit-tool").value === "value", warned),
    captureReady = () => [CAPTURE_READY[0], state.uncertain.size ? leftToCheck() : CAPTURE_READY[1]];
  // A turn in words, as Scanner.orient's cue names it (turnCue: "half" or
  // "quarter") or the live help line does (live-session.js turnedPage:
  // "upside-down" or "sideways").
  const turnWords = (turn) => (turn === "half" || turn === "upside-down" ? "upside down" : "sideways");
  // The first note of a capture of a square grid whose live reading looks
  // turned (turnCue). It and the highlight on every digit stay until the
  // check reads the picture the way it lies or a turned reading replaces the
  // board, so a check that is stopped or fails leaves them.
  const turnNote = (cue) => `The page may be ${turnWords(cue)} in the captured picture, so every digit read is highlighted. Adjust scan → Read puzzle checks which way up it is.`;
  // Its first note once the check has read the picture the way it lies, in
  // place of that note and the highlight: Read puzzle did not turn the page
  // (it tried no turn, or none read clearly better), so a turn it missed is
  // made with Rotate.
  const liesNote = (cue) => `The live reading suggested that the page may be ${turnWords(cue)}, but the check kept the captured picture the way it lies. If its numbers do not stand upright, Adjust scan → Rotate until they do, then Read puzzle.`;
  // The first note of a capture of a grid that is not square whose reading
  // looks turned: no reading turns such a grid (Scanner.read), so its picture
  // is not read again, and Rotate turns it. A Read at such a size of a
  // capture without a reading whose help line named a turn gets it too
  // (readPhoto).
  const rotateNote = (cue) => `The page may be ${turnWords(cue)} in the captured picture, and Read puzzle turns only square grids. If its numbers do not stand upright, Adjust scan → Rotate until they do, then Read puzzle.`;
  // The first note of a Read of a square grid that leaves the picture of a
  // capture without a reading the way it lies, when the help line named a
  // turn as it was taken (liveTurns): as liesNote, but the capture kept no
  // reading (its help line named the turn) and Read puzzle itself checked
  // the way up. The same Read at any other size gets rotateNote. A Read that
  // turns the picture gets the turned reading's own notes, which name the
  // turn it took.
  const keptNote = (turn) => `The live view suggested that the page may be ${turnWords(turn)}, but Read puzzle's check kept the captured picture the way it lies. If its numbers do not stand upright, Adjust scan → Rotate until they do, then Read puzzle.`;
  // A capture without a reading goes to the crop editor. When the live help
  // line named a turn as it was taken (live-camera.js capture), its photograph
  // keeps that turn here, and the status of each detection on it repeats it
  // (withTurn) with the check that fits the size a Read then reads at
  // (turnHint): Read puzzle on a square grid; Rotate first on any other. As a
  // detection ends, that is the size the controls then hold: the size found,
  // or the controls' own when no grid is found. As Find grid starts on a crop
  // that a detection or the user set, it is the controls' size, which a Read
  // tapped meanwhile reads at. On the fallback crop a new photograph starts
  // on, until a detection answers or a corner moves, a Read tapped while the
  // grid is found waits for the detection instead and reads at the size it
  // leaves (Read puzzle, below), not known yet: the status that starts that
  // detection names the turn alone, and "Still finding the grid…" names none.
  // On screen, a running task's elapsed time replaces these statuses' second
  // line within half a second (task-controller.js), so these lines keep the
  // check in view only in the status that ends a detection no Read waited
  // for. Every Read of the photograph that leaves it the way it lies, a
  // waiting Read or one tapped later, says the turn in a first note instead,
  // which stays with its reading (keptNote, rotateNote; readPhoto). Rotate
  // makes a new photograph, which keeps none.
  const liveTurns = new WeakMap();
  const turnHint = (turn, layout) => !layout
    ? `The grid looked ${turnWords(turn)} in the live view.`
    : layout.rows === layout.cols
      ? `The grid looked ${turnWords(turn)} in the live view; Read puzzle checks which way up it is.`
      : `The grid looked ${turnWords(turn)} in the live view, and Read puzzle turns only square grids: Rotate until its numbers stand upright, then Read puzzle.`;
  // `layout` null: the turn alone, for a Read whose size is not known yet.
  const withTurn = (canvas, detail, layout = currentLayout()) => {
    const turn = liveTurns.get(canvas);
    return turn ? `${detail} ${turnHint(turn, layout)}` : detail;
  };
  // The cells of a reading that hold a digit or a value region: what a turned
  // page reads wrong with confidence (6s and 9s as each other, 2s as 4s).
  function valueCells({ puzzle, entries }) {
    const read = new Set((entries ?? []).flatMap((entry) => (entry.kind === "value" ? [entry.cell] : [])));
    return puzzle.cells.flatMap((value, cell) => (Number.isInteger(value) || read.has(cell) ? [cell] : []));
  }
  $("retake-photo").onclick = openCamera;
  $("use-live-capture").onclick = () => {
    if (!captured) return;
    const picture = captured, found = picture.found;
    if (!found) {
      // No automatic reading was available (paused, blurred or undetected):
      // hand the exact captured frame to the ordinary crop-and-read flow,
      // with the turn the help line named, if any (turnHint).
      stopTask();
      stopCamera();
      if (picture.turn) liveTurns.set(picture.photo, picture.turn);
      void acceptPhoto(picture.photo);
      intoView($("status-place"));
      return;
    }
    try {
      checkShape(found.puzzle);
      // A capture is a new photograph: it resets the board's source, so a
      // suggestion whose reading was confirmed retires first (settleProposal).
      settleProposal();
      // The live camera reads each frame the way it lies (it reads with
      // orient: false), but a capture is a still photograph. When its reading
      // shows what makes Scanner.orient try a turn by the digits (a poor
      // reading of glyphs wider than tall, or of upright-shaped glyphs with
      // confident digits but none with a 2, 3 or 5: an upside-down page reads
      // 6s and 9s as each other and 2s as 4s, all with confidence), the still
      // is read again as Read puzzle reads a photograph (readPhoto's
      // `capture`). Only a square grid is ever turned; on any other the cue
      // gets a note (rotateNote). A cage puzzle's still is checked by its sums
      // instead, which its capture seldom shows this cue for (LIVE_CAMERA.md);
      // when it does, the check reads it again and the notes are the same,
      // and a cage grid is always square. The cue includes the live help
      // line's (turnedPage), which needs five confident digits for a half
      // turn where this one needs one, and the help line names the turn of
      // the reading the capture keeps, so a capture whose help line named a
      // turn shows the cue here.
      const cue = turnCue(found), check = found.puzzle.rows === found.puzzle.cols ? cue : null,
        // A box suggestion still pending that a boxed capture was read with:
        // the capture's notes say so, as a photograph's Read does, and
        // confirming its reading decides the boxes (settleProposal). The live
        // view notes boxes it guessed from the grid size in the same words
        // (live-camera.js), so the note is added only once.
        suggested = ["sudoku", "killersudoku"].includes(found.puzzle.type) && sameBoxes(proposedBoxLayout, found.puzzle),
        // The capture's own review: its flagged clues, and any digit repeated
        // under the boxes it was read with, which the captured picture shows
        // yellow and a photograph's Read flags too.
        review = {
          uncertain: new Set([...(found.cellUncertain ?? found.uncertain ?? []), ...clashingDigits(found.puzzle)]),
          notes: fitReviewNotes([...new Set([...found.notes, ...(suggested ? [boxNote(found.puzzle)] : [])])]),
        };
      const next = {
        photo: picture.photo, corners: picture.corners, board: null,
        puzzle: found.puzzle, play: fitPlay(found.puzzle, []), hints: new Set(),
        // Until the check ends, every digit is under review, and the first
        // note says why (turnNote).
        uncertain: new Set([...review.uncertain, ...(check ? valueCells(found) : [])]),
        blackReadings: fitBlackReadings(found.puzzle, found.blackReadings),
        cageUncertain: new Set(found.cageUncertain ?? []),
        needsReview: true, confirmed: null,
        notes: check ? fitReviewNotes([turnNote(cue), ...review.notes])
          : cue ? fitReviewNotes([rotateNote(cue), ...review.notes]) : [...review.notes],
        rectified: found.rectified, photoRows: found.puzzle.rows, photoCols: found.puzzle.cols, selected: [],
      };
      stopTask(); stopCamera(); remember(); invalidate();
      Object.assign(state, next);
      cropRevision = {};
      // Its corners are the live tracker's, which reads only a confident
      // lattice with both axes, at the size it read: confirmed for that size,
      // whatever an earlier photograph's crop was.
      unconfirmedCorners = false;
      fallbackCrop = false;
      cropTurns = 0;
      detectedLayout = { rows: found.puzzle.rows, cols: found.puzzle.cols };
      sized = true;
      nameSize();
      // The crop editor may still show an earlier import; this capture is
      // reviewed on the board.
      $("photo-panel").hidden = true;
      setLayout(found.puzzle);
      state.puzzleSource = state.photoSource = getJobId();
      state.photoReads = new Map([[state.puzzleSource, { asked: found.asked, empty: clueless(found.puzzle) }]]);
      if (suggested) proposalSource = state.puzzleSource;
      // The stopped camera no longer owns diagnostics. Begin a fresh context
      // for the exact unannotated capture, clearing any earlier image consent.
      diagnostics.begin("photo", { ...found.puzzle, autoSolve: $("auto-solve").checked });
      diagnostics.geometry({ rows: found.puzzle.rows, cols: found.puzzle.cols,
        width: picture.photo.width, height: picture.photo.height,
        coordinateSpace: "source-preview", corners: picture.corners });
      diagnostics.event({ stage: "checking", reason: "read-complete",
        found: { ...found, needsReview: true } });
      persist(); render({ replaceDraft: true });
      warmSolver?.();
      status(...(check ? CAPTURE_CHECK : captureReady()));
      if (!check) sayUseless(found, found.asked);
      intoView($("status-place"));
      // Read the way it lies, the capture gets its own review back, after a
      // note that the page may still be turned (liesNote).
      if (check) void readPhoto({ capture: { ...review, found, notes: fitReviewNotes([liesNote(cue), ...review.notes]) } });
    } catch (error) { fail(error); }
  };
  $("choose-photo").onclick = () => $("photo-file").click();
  $("native-camera").onclick = () => $("native-file").click();
  // A photograph chosen from a file (from the photo library, or taken with the
  // phone's camera app) is first opened: read, checked and decoded
  // (photo-import.js), as a task of its own with a status of its own, so the
  // elapsed time follows, Stop stops it, and Solve, Check and Hint are
  // unavailable, as during any task. Meanwhile the crop editor still shows the
  // photograph before it, so its controls answer for the new one instead of
  // acting on that one: a Read waits for it (Read puzzle), Find grid, Rotate
  // and the corners do nothing (whileOpening), and Hide photo drops a Read
  // that waits. Whatever stops the task drops the photograph, and the line
  // says so, unless a newer choice of picture or board took its place
  // (taskStopped). A capture and Rotate bring pictures that need no
  // decoding: their detection starts in the tap itself (acceptPhoto).
  const OPENING = ["Opening the photo…", "Photo processing stays on this device."],
    STILL_OPENING = ["Still opening the photo…", "The puzzle is read as soon as the grid is found."],
    OPENING_EDITOR = ["Still opening the photo…", "The crop editor switches to it as soon as it is open."],
    OPEN_DROPPED = ["Stopped.", "The new photo was not opened."];
  for (const id of ["photo-file", "native-file"])
    $(id).onchange = async (e) => {
      const file = e.target.files[0];
      if (!file) return;
      stopCamera();
      const epoch = begin(); // taskStopped says what a stop of it leaves
      // Opening a large photograph takes the most memory. Its workers start anew:
      // kept, the page needed 110 MB more with 48 megapixels (web/README.md).
      scanner.cancel?.();
      opening = { id: epoch, read: false };
      status(...OPENING);
      intoView($("status-place"));
      try {
        const { image: canvas } = await importPhoto(file, { current: () => epoch === getJobId() });
        if (epoch === getJobId()) {
          // The opening's task ends first, so that taking the photograph stops
          // no running task. A Read tapped while it opened is the Read tapped
          // as soon as it has: it waits for the new photograph's grid.
          const read = opening?.id === epoch && opening.read;
          opening = null;
          finish();
          const accepted = acceptPhoto(canvas);
          // Once more, now that the crop editor has opened: a browser keeps
          // what was on the screen in its place, and the editor stood above it.
          intoView($("status-place"));
          if (read) requestRead();
          await accepted;
        } else canvas.width = canvas.height = 0;
      } catch (error) {
        if (epoch === getJobId()) {
          opening = null;
          finish();
          fail(error);
        }
      } finally {
        e.target.value = "";
      }
    };
  // The page's task controller has stopped a task (app.js onStop). A
  // photograph still opening goes with it, and the line says so one
  // microtask after the stop, before the page paints, as a waiting Read's
  // answer is replaced (detectPhoto): a decode under way cannot be stopped,
  // so its end would come too late for that. A stop that set no status of
  // its own (a Play cell, a change of editing tool) leaves a line from the
  // opening's time: its own, a Read's answer, or one set meanwhile that no
  // longer holds (the answer to a Play tap on a clue cell, the elapsed time
  // under it). "Stopped." over "The new photo was not opened." replaces it.
  // A stop that set its own line (Stop, an edit, Undo, a cell opened for
  // editing or selected with the Cages or Inequalities tool) keeps it, and
  // "The new photo was not opened." is its second line, also in place of
  // Undo's that a task was stopped, or follows its own. A newer choice of
  // picture or board says what happens in its own words: another photograph's
  // opening, the camera (openCamera) and a new board (boardLoaded). Returns
  // whether the task stopped was such an opening, which used no solver: the
  // page's warm one stays (app.js).
  function taskStopped(running) {
    if (running) diagnostics.event({ stage: "idle", reason: "cancelled" });
    if (!opening || opening.id === getJobId()) return false;
    opening = null;
    const drop = dropped = { text: $("status-text").textContent, detail: $("status-detail").textContent };
    queueMicrotask(() => {
      if (dropped !== drop) return;
      dropped = null;
      if (opening) return;
      const text = $("status-text").textContent, detail = $("status-detail").textContent;
      if (text === drop.text && detail === drop.detail) status(...OPEN_DROPPED);
      // The line's own kind stays (a stop's is a warning).
      else $("status-detail").textContent =
        ["", TASK_STOPPED].includes(detail) ? OPEN_DROPPED[1] : `${detail} ${OPEN_DROPPED[1]}`;
    });
    return true;
  }
  // A new board (app.js loadPuzzle) closes the crop editor and stops the
  // running task: a photograph still being opened goes with it, and the
  // board's own line is what the page says, as the camera's is. The scanner's
  // workers go with the photograph that the board replaces.
  function boardLoaded() {
    dropped = null;
    scanner.cancel?.();
    diagnostics.event({ stage: "idle", reason: "ready" });
  }
  // Find grid, Rotate and the corners act on the photograph the crop editor
  // shows, which, while a chosen photograph opens, is the one before it: the
  // tap is answered instead, the answer's second line kept in view as a
  // waiting Read's is (task-controller.js keep), and the new photograph goes
  // on opening. While a Read waits for it, the answer is the Read's, whose
  // promise still holds.
  function whileOpening() {
    if (!opening || opening.id !== getJobId()) return false;
    const answer = opening.read ? STILL_OPENING : OPENING_EDITOR;
    status(...answer);
    keepDetail?.(answer[1]);
    return true;
  }
  function drawCrop() {
    if (!state.photo || !state.corners) return;
    const out = $("crop-canvas"),
      ctx = out.getContext("2d");
    out.width = state.photo.width;
    out.height = state.photo.height;
    ctx.drawImage(state.photo, 0, 0);
    const radius = Math.max(15, out.width / 32);
    ctx.beginPath();
    state.corners.forEach((p, i) =>
      i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y),
    );
    ctx.closePath();
    ctx.strokeStyle = "#0cbb94";
    ctx.lineWidth = Math.max(3, out.width / 220);
    ctx.stroke();
    state.corners.forEach((p, i) => {
      ctx.beginPath();
      ctx.arc(p.x, p.y, radius, 0, Math.PI * 2);
      ctx.fillStyle = "#123b3b";
      ctx.fill();
      ctx.strokeStyle = "#fff";
      ctx.lineWidth = radius / 10;
      ctx.stroke();
      ctx.fillStyle = "#fff";
      ctx.font = `bold ${radius}px sans-serif`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(i + 1, p.x, p.y);
    });
  }
  function currentLayout() {
    return {
      rows: Number($("rows").value),
      cols: Number($("cols").value),
      boxRows: Number($("box-rows").value),
      boxCols: Number($("box-cols").value),
    };
  }
  // The columns do not count: a puzzle with boxes is square, and they may be
  // typed after the rows.
  function sameBoxes(a, b) {
    return a !== null && ["rows", "boxRows", "boxCols"].every(
      (key) => a[key] === b[key],
    );
  }
  // Whether the grid's size settles its boxes: 4, 9 and 25 cells a side have a
  // single box shape (2 × 2, 3 × 3, 5 × 5), and a prime size like 7 none but
  // its rows. 6 has two (2 × 3 and 3 × 2) and 16 three, so there boxes taken
  // from the size are a suggestion to confirm.
  function boxesSettled(n) {
    for (let a = 2; a < n; a++) if (n % a === 0 && a * a !== n) return false;
    return true;
  }
  // The size with its usual boxes, which are a suggestion from here on.
  function withUsualBoxes({ rows, cols }) {
    const [boxRows, boxCols] = boxDefault(rows), layout = { rows, cols, boxRows, boxCols };
    proposedBoxLayout = boxesSettled(rows) ? null : layout;
    proposalSource = null;
    return layout;
  }
  // Boxes that a typed number of rows does not fit give way to its usual ones,
  // in view beside it, as for a size that a detection finds. Boxes typed after
  // it stay. (app.js keeps what is typed in state.layout before this runs.)
  $("rows").oninput = () => {
    const layout = currentLayout(), { rows } = layout;
    if (Number.isInteger(rows) && rows >= 1 && rows <= 25 && layout.boxRows * layout.boxCols !== rows) {
      const { boxRows, boxCols } = withUsualBoxes(layout);
      setLayout({ ...state.layout, boxRows, boxCols });
    }
    sizeTyped();
  };
  $("cols").oninput = sizeTyped;
  function sizeTyped() {
    if ($("read-size").textContent) nameSize();
  }
  // Where no grid was found, the crop editor names the size that a Read takes
  // instead: the controls', which may still be the last puzzle's.
  function nameSize() {
    // (Where nobody could look for the grid, the next Read takes the size it finds.)
    $("read-size").textContent = sized || (unsearched && fallbackCrop) ? ""
      : `The puzzle will be read as ${$("rows").value || "?"}\u00a0×\u00a0${$("cols").value || "?"}; change that in Grid size & settings.`;
  }
  // A suggestion stands until the user decides the boxes: by setting others
  // (the controls no longer show it), or by confirming the reading it came
  // with. Solve, Check and Hint clear a board's review (app.js
  // confirmTranscription), and edits keep a board's source, so a board from
  // that reading with no review left has been confirmed. Checked before a
  // Read uses the suggestion, and before a new photograph resets the board's
  // source.
  function settleProposal() {
    if (!proposedBoxLayout) return;
    const confirmed = proposalSource !== null && state.puzzleSource === proposalSource && !state.needsReview;
    if (confirmed || !sameBoxes(proposedBoxLayout, currentLayout()))
      proposedBoxLayout = proposalSource = null;
  }
  // The box controls describe the printed puzzle, upright: its boxes as they
  // stand on the board once the photograph's turn is found (Scanner.orient
  // reads a sideways or upside-down photograph turned when its digits, or a
  // Killer's cage sums, read clearly better that way) or Rotate has turned it
  // upright. No turn of the photograph or of the crop changes them. A quarter
  // turn swaps only the grid's rows and columns as the crop meets them, which
  // matters only for a grid that is not square, and such a grid is never
  // turned by a reading.
  function swapAxes({ rows, cols, boxRows, boxCols }) {
    return { rows: cols, cols: rows, boxRows, boxCols };
  }
  // The note of a reading taken with boxes suggested from the grid size.
  const boxNote = ({ boxRows, boxCols }) =>
    `Box layout ${boxRows} rows × ${boxCols} columns was suggested from the grid size, not read from the photograph. Confirm it before solving.`;
  async function acceptPhoto(canvas) {
    settleProposal();
    diagnostics.begin("photo", { ...currentLayout(), type: $("puzzle-type").value, autoSolve: $("auto-solve").checked });
    invalidate();
    // Undo goes on over a new photograph, as over a capture (the owner's
    // choice, December 2026): the board stays until the photograph is read,
    // and with it the edits or the game on it.
    state.puzzleSource = null;
    state.photoReads = new Map();
    state.photo = canvas;
    cropRevision = {};
    clearPhotoMapping();
    // The photograph starts on the crop the detector proposes when it finds
    // no grid, unconfirmed, shown while detection runs: if detection then
    // fails or is stopped, the handles are there to move, and a Read through
    // them puts every cell under review instead of doing nothing. A Read
    // tapped while the detection runs waits for it (Read puzzle, below).
    state.corners = fallbackCorners(canvas.width, canvas.height);
    unconfirmedCorners = true;
    fallbackCrop = true;
    cropTurns = 0;
    detectedLayout = null;
    sized = false;
    $("read-size").textContent = "";
    state.result = null;
    $("photo-panel").hidden = false;
    render();
    await detectPhoto(canvas);
  }
  // Of a grid that may go on outside the photograph (geometry.js `cut`), but
  // for 9 × 9, the usual size, which is taken for whole. It can still be read.
  const MAYBE_CUT = "If rows or columns are missing at the edge of the photo, take a new one with the whole grid in it.";
  // The answer to a Read tapped while the grid is still being found on the
  // fallback crop, and the line that leads into that Read once the detection
  // ends: through the corners found, or through a crop nobody confirmed.
  // Neither names a capture's turn (liveTurns): the answer comes before the
  // size the Read reads at is known, and only a capture carries a turn, whose
  // Read replaces the line that leads in with its first progress before the
  // line is painted (a capture has no original to decode first). The Read's
  // first note says the turn instead (keptNote, rotateNote).
  const STILL_FINDING = ["Still finding the grid…", "The puzzle is read as soon as the grid is found."],
    READ_FOUND = ["Grid found.", "Reading the puzzle…"],
    READ_FALLBACK = ["The grid was not found automatically.",
      "Reading the puzzle through the crop as it is, so every cell will be highlighted…"],
    // In place of the answer, once a stop that sets no status of its own (a
    // moved corner, a Play cell, a change of editing tool) has dropped the
    // Read: no detection runs any more, so a Read reads the crop as it
    // stands, at once.
    READ_DROPPED = ["Stopped.", "Read puzzle reads the crop as it is."],
    // Once Hide photo has closed the crop editor on a photograph that nobody
    // read: the message still spoke of it, over the board from before it.
    PHOTO_HIDDEN = ["The photo is hidden and not read yet.", "This is the board from before. Adjust scan brings the photo back."];
  // The answer is still the status on screen: nothing has set another since.
  const answerShown = () => $("status-text").textContent === STILL_FINDING[0];
  // Re-detection is not adoption of a new photograph or a puzzle edit. Keep
  // undo history and the old crop/mapping intact until a current result exists.
  async function detectPhoto(canvas) {
    const id = begin(READ_DROPPED[1]),
      // A capture's photograph whose help line named a turn says it (withTurn):
      // with the check for the controls' size, which a Read tapped meanwhile
      // reads at, or alone where that Read waits for the size this detection
      // leaves (on the fallback crop, below).
      finding = ["Finding the grid…",
        withTurn(canvas, "Photo processing stays on this device.", fallbackCrop ? null : currentLayout())];
    // On the fallback crop, a Read tapped while this detection runs waits for
    // it (Read puzzle, below): a new photograph's first detection, or Find
    // grid once that one failed or was stopped and no corner has moved. On a
    // crop that a detection, a capture or the user set, a Read stops it and
    // reads that crop, as before. Hide photo, which drops a waiting Read and
    // lets the detection go on, puts this detection's own line back.
    gridSearch = fallbackCrop ? { id, read: false, finding } : null;
    unsearched = false;
    diagnostics.event({stage:"detecting",reason:"started"});
    status(...finding);
    try {
      // The photograph and its current crop show while the detector works. A
      // crop canvas the browser refuses (iOS under memory pressure) must not
      // cost the detection: the drawing after it reports the failure.
      try { drawCrop(); } catch {}
      const { rows, cols } = currentLayout(),
        found = await scanner.detect(canvas, { rows, cols });
      if (id !== getJobId()) return;
      clearPhotoMapping();
      state.corners = found.corners;
      fallbackCrop = false;
      cropTurns = 0;
      cropRevision = {};
      unconfirmedCorners = !(found.confidence > 0.8);
      detectedLayout = found.rows && found.cols ? { rows: found.rows, cols: found.cols } : null;
      sized = Boolean(detectedLayout);
      diagnostics.geometry({ ...found, width: canvas.width, height: canvas.height, coordinateSpace: "source-preview" });
      diagnostics.event({stage:"idle",reason:found.confidence > .8 ? "found" : "manual-corners"});
      finish();
      // A Read comes next: its engine starts while the user looks at the corners.
      if (!document.hidden) scanner.prepare?.();
      if (found.rows && found.cols) {
        const layout = currentLayout(),
          { boxRows, boxCols } = layout;
        // Grid detection measures cells, not Sudoku box orientation. Keep a
        // compatible chosen layout, including when Find grid runs again.
        if (
          layout.rows === found.rows && layout.cols === found.cols &&
          Number.isInteger(boxRows) && Number.isInteger(boxCols) &&
          boxRows > 0 && boxCols > 0 && boxRows * boxCols === found.rows &&
          found.rows % boxRows === 0 && found.cols % boxCols === 0
        )
          setLayout(layout);
        else setLayout(withUsualBoxes(found));
      }
      drawCrop();
      // A capture's photograph whose help line named a turn says how to
      // check it, for the size the controls now hold (withTurn): the size
      // detected, or with no grid found the controls' own.
      status(
        !sized ? "No grid found. Set the four corners."
          : found.confidence > 0.8 ? "Grid found." : "This may be the grid.",
        $("photo-panel").hidden && !state.photoReads.size ? PHOTO_HIDDEN[1] : withTurn(canvas, sized
          ? `Detected ${found.rows} × ${found.cols}. ${found.cut && !(found.rows === 9 && found.cols === 9) ? `${MAYBE_CUT} ` : ""}Check the corners, then read the puzzle.`
          : "Drag them onto the corners of the grid, without titles or margins, then read the puzzle."),
      );
    } catch (e) {
      if (id === getJobId()) {
        finish();
        diagnostics.event({stage:"error",reason:"failed"});
        fail(e);
        // A Read that waited would need the same program, and read the whole
        // page once it is there.
        if (e.notLoaded && gridSearch) { unsearched = true; gridSearch = null; }
      }
    } finally {
      // A Read that waited for this detection starts now, as a Read tapped
      // now would, if the detection ended on its own: through the corners it
      // found, or through the fallback crop, every cell highlighted, when it
      // found no grid, failed, or the scanner gave up its job. Its first line
      // replaces the detection's own, which asks for a Read or reports the
      // failure. Whatever stopped the detection's task instead (Stop, a new
      // photograph or capture, Rotate, a moved corner, another task) dropped
      // the Read with it, and the answer must not go on promising it: a stop
      // with a status of its own replaced the answer, and one without (a
      // moved corner, a Play cell, a change of editing tool) leaves it, so
      // it is replaced here, and only while it is still the status on
      // screen. The real scanner rejects a stopped detection at once, so this
      // runs one microtask after the stop, before the page paints.
      if (gridSearch?.id === id) {
        const { read } = gridSearch;
        gridSearch = null;
        if (read && id === getJobId()) {
          status(...(unconfirmedCorners ? READ_FALLBACK : READ_FOUND));
          void readPhoto();
        } else if (read && answerShown()) status(...READ_DROPPED);
      }
      // However it ended, and not under a finger that stopped it: the line
      // would move the photograph away from it.
      if (canvas === state.photo && drag < 0) nameSize();
    }
  }
  // Find grid stands below the photograph, and in the wide layout what it
  // answers may be above the screen. (The search on a photograph that is new or
  // turned moves nothing: the page is on its way to the message.)
  async function showAnswer(search) {
    const photo = state.photo;
    await search;
    if (photo === state.photo) intoView($("status"), "nearest");
  }
  $("detect-photo").onclick = () => {
    if (state.photo && !whileOpening()) return showAnswer(detectPhoto(state.photo));
  };
  $("rotate-photo").onclick = () => {
    if (!state.photo || whileOpening()) return;
    const c = document.createElement("canvas");
    c.width = state.photo.height;
    c.height = state.photo.width;
    const ctx = c.getContext("2d");
    ctx.translate(c.width, 0);
    ctx.rotate(Math.PI / 2);
    ctx.drawImage(state.photo, 0, 0);
    rotatePhotoSource(state.photo, c);
    // The grid's axes turn with the photograph; its boxes are the printed
    // puzzle's and stay (swapAxes).
    setLayout(swapAxes(currentLayout()));
    if (proposedBoxLayout)
      proposedBoxLayout = swapAxes(proposedBoxLayout);
    void acceptPhoto(c);
    // This button stood below the picture, which has another height now.
    intoView($("status-place"));
  };
  // A button that goes with its bar hands its keyboard focus on.
  const passFocus = (from, to) => { if (document.activeElement === $(from)) $(to).focus({ preventScroll: true }); };
  // Whether the crop editor is open decides whose type the list speaks of
  // (app.js typeControl), so the page is drawn anew with it.
  $("hide-photo").onclick = () => {
    $("photo-panel").hidden = true;
    render();
    passFocus("hide-photo", "show-crop");
    if (!state.photoReads.size && $("stop").hidden) status(...PHOTO_HIDDEN);
    intoView($("status-place"));
    // Closing the crop editor drops a Read waiting for its grid; the
    // detection itself goes on, as before, and its own line comes back in
    // place of the answer, which promised the Read. Once a stop has ended
    // the detection's task (its answer may still be on its way), the line
    // is the one a stop leaves. It drops a Read waiting for a photograph
    // being opened alike: the photograph goes on opening, under its own line
    // again, and shows the crop editor once it has (acceptPhoto).
    if (opening?.read && opening.id === getJobId()) {
      opening.read = false;
      if ($("status-text").textContent === STILL_OPENING[0]) status(...OPENING);
    }
    if (!gridSearch?.read) return;
    gridSearch.read = false;
    if (answerShown()) status(...(gridSearch.id === getJobId() ? gridSearch.finding : READ_DROPPED));
  };
  $("show-crop").onclick = () => {
    $("photo-panel").hidden = false;
    render();
    drawCrop();
    passFocus("show-crop", "crop-canvas");
    if ($("status-text").textContent === PHOTO_HIDDEN[0]) status("Check the corners, then read the puzzle.");
    intoView($("status-place"));
  };
  $("crop-canvas").tabIndex = 0;
  $("crop-canvas").title =
    "Drag corners, or press 1–4 to select a corner and use arrow keys.";
  function cropPoint(e) {
    const b = $("crop-canvas").getBoundingClientRect();
    return {
      x: ((e.clientX - b.left) * $("crop-canvas").width) / b.width,
      y: ((e.clientY - b.top) * $("crop-canvas").height) / b.height,
    };
  }
  // The corner nearest to a finger or a mouse, if it lies within `reach` pixels
  // of the photograph, or -1.
  function cornerAt(e, reach) {
    const pt = cropPoint(e),
      dist = state.corners.map((p) => Math.hypot(p.x - pt.x, p.y - pt.y)),
      nearest = dist.indexOf(Math.min(...dist));
    return dist[nearest] <= reach ? nearest : -1;
  }
  // A finger on the photograph scrolls the page, as everywhere, and two zoom it:
  // only a single one that starts on a corner's handle, 28 CSS pixels around its
  // middle, takes that corner. The browser must hear so before it scrolls
  // (touchstart), since it ends a pointer it scrolls with. A thumb that rests
  // elsewhere on the screen does not count.
  const handleAt = (e) => cornerAt(e, 28 * $("crop-canvas").width / $("crop-canvas").getBoundingClientRect().width);
  $("crop-canvas").ontouchstart = (e) => {
    if (state.corners && e.targetTouches.length === 1 && handleAt(e.targetTouches[0]) >= 0) e.preventDefault();
  };
  // The fingers on the photograph. The first on the screen starts the count anew.
  const fingers = new Set();
  // From the finger to the corner it took, which moves by the finger's way. A
  // mouse, which does not scroll, takes a corner from further away, and the
  // corner comes to it.
  let grip = { x: 0, y: 0 };
  function letGo() {
    if (drag >= 0) nameSize();
    drag = -1;
  }
  $("crop-canvas").onpointerdown = (e) => {
    if (e.isPrimary) fingers.clear();
    fingers.add(e.pointerId);
    if (fingers.size > 1) return letGo();
    if (!state.corners) return;
    const mouse = e.pointerType === "mouse", pt = cropPoint(e);
    drag = mouse ? cornerAt(e, state.photo.width * 0.15) : handleAt(e);
    if (drag < 0 || whileOpening()) {
      drag = -1;
      return;
    }
    grip = mouse ? { x: 0, y: 0 } : { x: state.corners[drag].x - pt.x, y: state.corners[drag].y - pt.y };
    stopTask();
    $("crop-canvas").setPointerCapture(e.pointerId);
    e.preventDefault();
  };
  $("crop-canvas").onpointermove = (e) => {
    if (drag < 0) return;
    const pt = cropPoint(e);
    state.corners[drag] = {
      x: Math.max(0, Math.min(state.photo.width - 1, pt.x + grip.x)),
      y: Math.max(0, Math.min(state.photo.height - 1, pt.y + grip.y)),
    };
    cornerMoved();
  };
  $("crop-canvas").onpointerup = $("crop-canvas").onpointercancel = (e) => {
    fingers.delete(e.pointerId);
    letGo();
  };
  function cornerMoved() {
    unconfirmedCorners = false;
    fallbackCrop = false;
    cropRevision = {};
    detectedLayout = null;
    const read = state.photoSource;
    clearPhotoMapping();
    // The board loses its photograph with the first move: its note and its
    // buttons no longer speak of one.
    if (read) render();
    drawCrop();
  }
  let keyboardCorner = 0;
  $("crop-canvas").onkeydown = (e) => {
    if (!state.corners) return;
    if (/^[1-4]$/.test(e.key)) {
      keyboardCorner = Number(e.key) - 1;
      return;
    }
    const delta = {
      ArrowLeft: [-1, 0],
      ArrowRight: [1, 0],
      ArrowUp: [0, -1],
      ArrowDown: [0, 1],
    }[e.key];
    if (delta) {
      e.preventDefault();
      if (whileOpening()) return;
      stopTask();
      const p = state.corners[keyboardCorner],
        step = e.shiftKey ? 10 : 1;
      p.x = Math.max(0, Math.min(state.photo.width - 1, p.x + delta[0] * step));
      p.y = Math.max(
        0,
        Math.min(state.photo.height - 1, p.y + delta[1] * step),
      );
      cornerMoved();
    }
  };
  // `capture`: the orientation check of a capture handed to the editor, with
  // the review the capture gets back if its still reads the way it lies (its
  // own flagged clues and notes, after a note that the page may still be
  // turned). The still is read as any photograph, but its reading replaces
  // the capture's only when taken turned, and then waits for review like
  // every capture (also a quarter turn, which a photograph's Read solves
  // automatically); Undo brings the capture's reading back as it was on the
  // board. Stopped or failed, the check changes nothing: every digit stays
  // highlighted under the note that the page may be turned.
  async function readPhoto({ capture = null } = {}) {
    if (!state.photo || !state.corners) return;
    // A new Read owns the next outcome even when its settings are invalid.
    // Supersede earlier OCR before preflight, just as a new import does.
    stopTask();
    offerAutomatic(false);
    drag = -1;
    settleProposal();
    const rows = Number($("rows").value),
      cols = Number($("cols").value),
      type = $("puzzle-type").value;
    if (
      !Number.isInteger(rows) ||
      !Number.isInteger(cols) ||
      rows < 1 ||
      cols < 1 ||
      rows > 25 ||
      cols > 25
    ) {
      fail(Error("Set rows and columns to whole numbers from 1 to 25."));
      return;
    }
    if (!validQuad(state.corners, state.photo.width, state.photo.height)) {
      fail(
        Error(
          "The crop corners must surround the grid clockwise without crossing.",
        ),
      );
      return;
    }
    const boxRows = Number($("box-rows").value),
      boxCols = Number($("box-cols").value),
      // Snapshot proposal ownership with the rules, before awaiting OCR.
      reviewBoxes = sameBoxes(proposedBoxLayout, { rows, cols, boxRows, boxCols }),
      // Likewise the crop's standing: a reading from corners nobody confirmed
      // (the grid was not found and the handles were never moved) can hold
      // wrong, invented or missing clues anywhere, so every cell is reviewed.
      // So can a reading at another size through the untouched corners of a
      // lattice the detector found: they need not bound this grid.
      resized = !unconfirmedCorners && detectedLayout &&
        (rows !== detectedLayout.rows || cols !== detectedLayout.cols) ? { ...detectedLayout } : null,
      reviewAllCells = unconfirmedCorners || Boolean(resized),
      // And the turn the help line named for a capture without a reading
      // (liveTurns), when the crop stands in its picture's own frame: a
      // reading through corners an earlier Read turned took that Read's turn.
      liveTurn = !capture && !cropTurns ? liveTurns.get(state.photo) : undefined;
    try {
      if (type !== "auto") {
        const layout = makePuzzle(type, rows, cols);
        // Hidden box controls belong only to boxed families. An incomplete
        // Sudoku setting must not block a later Futoshiki/Kakuro/etc. read.
        if (["sudoku", "killersudoku"].includes(type)) {
          layout.boxRows = boxRows;
          layout.boxCols = boxCols;
        }
        checkShape(layout);
      }
    } catch (error) {
      fail(error);
      // The size is the grid's own, not one typed over it: then the type is wrong.
      offerAutomatic(Boolean(detectedLayout && !resized && sizeNeeded(type, rows, cols)));
      return;
    }
    // A capture's check keeps the capture's report (its settings, geometry and
    // reading) until a turned reading replaces the capture's own.
    if (!capture) {
      diagnostics.configure({ type, rows, cols, boxRows, boxCols, autoSolve: $("auto-solve").checked });
      diagnostics.geometry({ rows, cols, corners: state.corners, width: state.photo.width, height: state.photo.height, coordinateSpace: "source-preview" });
    }
    // Keep the accepted board, solution and still-valid photo mapping until
    // a complete replacement is ready. Crop edits already invalidate mapping.
    // The deadline covers the reader's orientation checks too, and a Read
    // that runs out loses its reading: a cage puzzle's check, the longest,
    // stops 90 s after the first reading began and keeps that reading
    // (CAGE_TURN_BUDGET in scanner.js).
    const id = begin(capture ? CAPTURE_UNCHECKED[1] : `The photo was not read${state.photoReads?.size ? " again" : ""}.`);
    setDeadline(() => {
      if (id === getJobId())
        stopTask(capture
          ? "Checking which way up the captured picture is took too long."
          : "Recognition timed out. Check the connection and try a clearer photograph.",
        );
    }, 120000);
    try {
      const photograph = state.photo, corners = state.corners.map((p) => ({ ...p })),
        detail = hasPhotoSource(photograph)
          ? await photoDetail(photograph, corners, { current: () => id === getJobId() })
          : { image: photograph, corners, release() {} };
      let found;
      try {
        if (id !== getJobId()) return;
        found = await scanner.read(detail.image, detail.corners, type, rows, cols,
          (text, p) => { if (id === getJobId()) status(...(capture ? CAPTURE_CHECK : [text, ""]), "info", p); },
          {onDiagnostic:event => { if (id === getJobId()) diagnostics.event(event); }});
        if (detail.note) found.notes = [...found.notes, detail.note];
      } finally { detail.release(); }
      if (id !== getJobId()) return;
      if (capture && !found.turns) {
        // Nobody changed the board here meanwhile: every edit stops the check.
        finish();
        state.uncertain = new Set(capture.uncertain);
        state.notes = [...capture.notes];
        persist();
        render();
        status(...captureReady());
        sayUseless(capture.found, capture.found.asked);
        return;
      }
      // Snapshot settings belong to this scan. Validate the complete candidate
      // before committing history, state or autosave, including automatic type.
      // The reading comes back upright, however the reader turned it, and the
      // box controls describe the printed puzzle upright (swapAxes): they
      // apply as set. Only a square grid is turned, so rows and columns hold.
      if (["sudoku", "killersudoku"].includes(found.puzzle.type)) {
        found.puzzle.boxRows = boxRows;
        found.puzzle.boxCols = boxCols;
      }
      checkShape(found.puzzle);
      const blackReadings = fitBlackReadings(found.puzzle, found.blackReadings),
        needsBoxReview = reviewBoxes &&
          ["sudoku", "killersudoku"].includes(found.puzzle.type),
        notes = [...found.notes];
      if (reviewAllCells)
        notes.unshift(resized
          ? `The grid was found with ${resized.rows} × ${resized.cols} cells and read as ${rows} × ${cols} through the same corners, so every cell is highlighted. Adjust the corners onto the grid's outer edge (moving any corner confirms them, even if they already sit there) and read again, or check each cell against the photograph.`
          : `The grid ${detectedLayout ? "is only proposed" : "was not found automatically"} and the crop corners were not adjusted, so every cell is highlighted. Set the corners on the grid (moving any corner confirms them, even if they already sit there) and read again, or check each cell against the photograph.`,
        );
      // Before every other note, the turn of a capture's picture that this
      // reading leaves the way it lies: Read puzzle checked a square grid's
      // way up and kept it (keptNote), and turns no other grid (rotateNote).
      // A note only: it moves no flag, and like every note it shows while the
      // reading is under review; a reading with nothing to review still
      // solves automatically (unless Editing is set to Play, below), which
      // clears the notes.
      if (liveTurn && !found.turns) notes.unshift(rows === cols ? keptNote(liveTurn) : rotateNote(liveTurn));
      if (needsBoxReview) notes.push(boxNote({ boxRows, boxCols }));
      // Prepare every editable field before touching history or accepted state.
      const next = {
        board: null,
        puzzle: found.puzzle,
        result: null,
        solution: 0,
        view: "board",
        play: fitPlay(found.puzzle, []),
        hints: new Set(),
        playFeedback: null,
        playSolution: null,
        blackReadings,
        uncertain: new Set([
          ...(found.cellUncertain ?? found.uncertain),
          // The reader flags duplicates under the size's default boxes, but
          // the board is solved under the boxes just set: a digit repeated in
          // one of those is flagged too, so it never solves automatically.
          ...clashingDigits(found.puzzle),
          ...blackReadings.map((entry) => entry.cell),
          ...(reviewAllCells ? found.puzzle.cells.keys() : []),
        ]),
        cageUncertain: new Set(found.cageUncertain || []),
        // A reading the app turned half a turn itself (Scanner.halfTurn) is a
        // guess its first note asks the user to check, and a wrong half turn
        // swaps 6s and 9s into confident clues: shown, and never auto-solved.
        // Quarter-turned readings auto-solve as before, except a capture's,
        // which waits for review like every capture. Nor is a page solved that
        // does not fit the type set by hand: under a Diagonal Latin square a few
        // Sudokus have one solution too, another one.
        needsReview: capture !== null || found.needsReview || found.misfit || found.turns === 2 || needsBoxReview || reviewAllCells,
        // What was confirmed on the board before says nothing of this reading,
        // also where it has the same clues; Undo brings both back.
        confirmed: null,
        notes: fitReviewNotes(notes),
        rectified: found.rectified,
        // A reading taken turned (see Scanner.orient) keeps the crop in step,
        // so handle 1 is the grid's top-left and the photo mapping holds.
        ...(found.turns ? { corners: turnCorners(corners, found.turns) } : {}),
        puzzleSource: id,
        photoSource: id,
        photoReads: new Map([...(state.photoReads ?? []), [id, { asked: type, empty: clueless(found.puzzle) }]]),
        photoRows: rows,
        photoCols: cols,
        selected: [],
      };
      finish();
      rememberPhotoRead();
      clearPhotoMapping();
      Object.assign(state, next);
      // The crop's corners turned with the reading (next.corners).
      if (found.turns) cropTurns = (cropTurns + found.turns) % 4;
      if (needsBoxReview) proposalSource = id;
      diagnostics.event({stage:"checking",reason:"read-complete",found});
      persist();
      render({ replaceDraft: true });
      $("photo-panel").hidden = true;
      passFocus("read-photo", "solve");
      warmSolver?.();
      // A clear reading is solved at once when automatic solving is ticked,
      // but not while Editing is set to Play: the solve shows the solution
      // and ends Play (solveNow in app.js), and someone who keeps Play on
      // means to solve the puzzle themselves. The reading then waits like any
      // other, the status says why nothing was solved, and Reveal solution is
      // a tap away. Only a chosen Sudoku or Latin square reads with nothing
      // to review (scanner.js puzzleFromReadings), and each can be played, so
      // the render above, which puts Editing back to Clues for a puzzle that
      // cannot be played (Slitherlink), decides nothing here.
      const solves = $("auto-solve").checked &&
        !state.uncertain.size &&
        !state.cageUncertain.size &&
        !state.needsReview &&
        state.puzzle.cells.some(Number.isInteger),
        playing = inPlay();
      if (capture) status("Captured clues read again, turned the right way up.",
        "Check the clues and rules against the picture before solving or playing.");
      else if (solves && playing) status(
        "Puzzle read.",
        `${TYPES[state.puzzle.type]}. Not solved automatically while Editing is set to Play: enter your answers, or tap Reveal solution.`,
      );
      else status(
        "Puzzle read.",
        // Automatic's first note says why it took the page for that type.
        `${type === "auto" ? `${TYPES[state.puzzle.type]} suggested` : TYPES[state.puzzle.type]}. ${leftToCheck(state.notes.length > (type === "auto" ? 1 : 0))}`,
      );
      sayUseless(found, type, reviewAllCells);
      intoView($("status-place"));
      if (solves && !playing) solveNow();
      else if (!found.unreadable) diagnostics.event({ stage: "checking", reason: state.uncertain.size || state.cageUncertain.size || state.needsReview ? "review-required" : "auto-solve-off" });
    } catch (e) {
      if (id === getJobId()) {
        finish();
        diagnostics.event({stage:"error",reason:"failed"});
        // The check is optional: the capture's reading stays, every digit
        // still highlighted under the note that the page may be turned.
        if (capture) status(...CAPTURE_UNCHECKED);
        else if (type !== "auto" && !reviewAllCells && /^No printed clues/.test(e.message)) {
          fail(Error(`No ${TYPES[type]} clues found. Read again with Automatic detection, or adjust the crop, dimensions or lighting.`));
          offerAutomatic(true);
        } else fail(e);
      }
    }
  }
  // Read puzzle. While a detection runs on the fallback crop, a Read through
  // that crop would only highlight every cell, so the tap is answered, the
  // detection goes on, and the Read starts when it ends (detectPhoto). The
  // answer's second line, which promises the Read, stays in view while the
  // Read waits, with the elapsed time after it (task-controller.js keep). A
  // second tap meanwhile adds nothing. Stop, a new photograph or capture,
  // Rotate, a moved corner, closing the crop editor or another task drops
  // the waiting Read, and the answer with it (detectPhoto, Hide photo).
  // While a chosen photograph opens, the crop editor still shows the one
  // before it, which a Read must not read: the tap is answered alike, and
  // the Read is the Read tapped as soon as the new photograph has opened,
  // which then waits for its grid on its fallback crop. Whatever stops the
  // opening drops it (taskStopped), and so does Hide photo.
  function requestRead() {
    if (opening && opening.id === getJobId()) {
      opening.read = true;
      status(...STILL_OPENING);
      keepDetail?.(STILL_OPENING[1]);
      return;
    }
    if (unsearched && fallbackCrop) void detectPhoto(state.photo);
    if (gridSearch && gridSearch.id === getJobId()) {
      gridSearch.read = true;
      status(...STILL_FINDING);
      keepDetail?.(STILL_FINDING[1]);
      return;
    }
    void readPhoto();
  }
  $("read-photo").onclick = () => {
    requestRead();
    intoView($("status"), "nearest");
  };
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) return;
    // A frozen solution stays on screen with its reading, and Save picture
    // still keeps it, but its camera is turned off; Clear asks for it again.
    if (live?.view === "frozen") { if (stream) releaseStream("hidden"); return; }
    // Release the camera when the page is hidden. A captured still holds no
    // camera resource, and its review path must survive an app switch, the
    // lock screen or a download prompt.
    if (captured && !stream && !live) return;
    // The status would go on speaking of a camera that is gone: "Opening
    // camera…" over the permission prompt of an opening this stop retires
    // (whatever the prompt is answered later, that camera is not opened), or
    // "Camera ready." over a preview that has closed. It says what happened.
    const prompted = asking === cameraEpoch, open = Boolean(stream);
    stopCamera();
    if (prompted) status("Camera not opened.",
      "The app went to the background before the camera opened. Tap Scan with camera to try again.");
    else if (open) status("Camera closed.",
      "It was turned off while the app was in the background. Your puzzle and saved pictures are unchanged.");
  });

  return { stopCamera, taskStopped, boardLoaded };
}
