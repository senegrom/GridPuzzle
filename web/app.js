import { nextReviewCell, structuralReview } from "./model.js";
import { createTaskController, TASK_STOPPED } from "./task-controller.js";
import { prepareEdit, restoreEdit, rememberEdit, undoEdit } from "./edit-history.js";
import { setupPhotoFlow } from "./photo-flow.js";
import { setupOffline } from "./offline.js";
import { setupCaptureGallery } from "./capture-store.js";
import { downloadBlob } from "./download.js";
import { intoView, holdStill } from "./into-view.js";
import { ignoreDoubleTaps } from "./double-tap.js";
import { noWebAssembly, solverMissing } from "./not-loaded.js";
import {
  TYPES,
  makePuzzle,
  demo,
  clone,
  checkShape,
  normalizePuzzle,
  changePuzzleType,
  conflicts,
  sumsToMend,
  lacksSum,
  solveReady,
  cageLabel,
  cageName,
  plural,
  reviewLabel,
  toCheck,
  FILLED_IN,
  isCage,
  blackCells,
  sameMarks,
  clueless,
  boxShape,
  moveIndex,
  hasCageRemoval,
  hasInequalityRemoval,
  checkSolveReady,
  maxValue,
  playable,
  isPlayableCell,
  fitPlay,
  playConflicts,
  checkPlay,
  nextHint,
} from "./model.js";
import { Scanner } from "./scanner.js";
import { homography, project } from "./geometry.js";
import { createTabs, TAB_NEWS } from "./open-tabs.js";
import { createBackup, parsePuzzleFile, readPuzzleFile, puzzleDefinition } from "./backup.js";

const $ = (id) => document.getElementById(id),
  NS = "http://www.w3.org/2000/svg",
  scanner = new Scanner();
const state = {
  // Which board this is, by a number that the other open tabs know it by
  // (open-tabs.js), also once its clues are corrected; null until it is saved.
  board: null,
  puzzle: makePuzzle(),
  layout: null,
  uncertain: new Set(),
  blackReadings: [],
  cageUncertain: new Set(),
  needsReview: false,
  confirmed: null, // what the last confirmation took off the board (confirmTranscription)
  notes: [],
  result: null,
  solution: 0,
  photo: null,
  rectified: null,
  puzzleSource: null,
  photoSource: null,
  // The readings of `photo`, by their source (puzzleSource): the type each was
  // asked as, or "auto", and whether it came back without a single clue.
  photoReads: new Map(),
  corners: null,
  photoRows: 0,
  photoCols: 0,
  view: "board",
  selected: [],
  history: [],
  // Play mode: the user's answers per cell, the cells filled by hints, the
  // cells found wrong at the last check, and the solution used for checking
  // (kept off the board and out of the session store).
  play: [],
  hints: new Set(),
  playFeedback: null,
  playSolution: null,
  solverWarm: false,
};
state.play = fitPlay(state.puzzle, []);
let worker = null,
  confirmationJob = null,
  cancelSolver = null,
  playEditing = false,
  editing = 0,
  roundAt = null, // when the round through the doubtful clues opened this cell; null for one opened from the board
  focused = 0,
  renderedJson = "";
const storage = {
  get: (key) => {
    try {
      return JSON.parse(localStorage.getItem(key));
    } catch {
      return null;
    }
  },
  text: (key) => {
    try {
      return localStorage.getItem(key);
    } catch {
      return null;
    }
  },
  // Says whether it was saved.
  set: (key, value) => {
    try {
      localStorage.setItem(key, JSON.stringify(value));
      return true;
    } catch {
      // Private/storage-full mode must not break solving, but the promised
      // autosave is broken: say so once, after the current action's status.
      if (storageWarned) return false;
      storageWarned = true;
      // (After a timer of its own: a task that this action stops says
      // "Stopped." after one, unless another line has come.)
      setTimeout(() => status(
        "Your puzzle is not being saved in this browser.",
        "Private browsing or full storage blocks autosave. Export a session backup to keep your progress and review warnings.",
        "warning",
      ), 0);
      return false;
    }
  },
};
let storageWarned = false;
// What belongs to this tab alone: loaded anew it still has it.
const ownStorage = {
  get: (key) => {
    try {
      return JSON.parse(sessionStorage.getItem(key));
    } catch {
      return null;
    }
  },
  set: (key, value) => {
    try {
      sessionStorage.setItem(key, JSON.stringify(value));
    } catch {
      /* Then a tab loaded anew starts with what all tabs have. */
    }
  },
};
for (const [value, label] of Object.entries(TYPES)) {
  const option = document.createElement("option");
  option.value = value;
  option.textContent = label;
  $("puzzle-type").append(option);
}
const applyType = document.createElement("button");
applyType.id = "use-type";
applyType.hidden = true;
$("type-help").after(applyType);
const prefs = storage.get("gridpuzzle-settings-v2");
if (prefs) {
  if (prefs.type === "auto" || Object.hasOwn(TYPES, prefs.type))
    $("puzzle-type").value = prefs.type;
  for (const id of ["auto-capture", "auto-solve", "freeze-wait"])
    if (typeof prefs[id] === "boolean") $(id).checked = prefs[id];
  if (["0", "30", "90", "300"].includes(prefs.limit))
    $("time-limit").value = prefs.limit;
  if (prefs.editing === "play") $("edit-tool").value = "play";
}
function savePrefs() {
  storage.set("gridpuzzle-settings-v2", {
    type: $("puzzle-type").value,
    "auto-capture": $("auto-capture").checked,
    "auto-solve": $("auto-solve").checked,
    "freeze-wait": $("freeze-wait").checked,
    limit: $("time-limit").value,
    editing: $("edit-tool").value === "play" ? "play" : "value",
  });
}
for (const id of ["puzzle-type", "auto-capture", "auto-solve", "freeze-wait", "time-limit", "edit-tool"])
  $(id).addEventListener("change", savePrefs);
const layoutFields = {
  rows: "rows", cols: "cols", boxRows: "box-rows", boxCols: "box-cols",
};
function setLayout(layout) {
  state.layout = Object.fromEntries(
    Object.entries(layoutFields).map(([key, id]) => {
      $(id).value = layout[key];
      return [key, layout[key]];
    }),
  );
}
for (const [key, id] of Object.entries(layoutFields))
  $(id).addEventListener("input", () => {
    // Keep incomplete/invalid input editable until Read or Apply validates it.
    state.layout[key] = $(id).value;
  });
function typeControl() {
  const type = $("puzzle-type").value, again = rereads(type),
    // A photograph not read yet, in the crop editor: the list speaks of that
    // one, which Read puzzle reads.
    unread = state.photo && !state.photoReads.size && !$("photo-panel").hidden;
  applyType.hidden = type === state.puzzle.type || (!again && (type === "auto" || Boolean(unread)));
  applyType.textContent = again
    ? `Read the photo again ${type === "auto" ? "with Automatic detection" : `as ${TYPES[type]}`}`
    : `Use ${TYPES[type] || "this type"} for the current board`;
  // These controls configure the next scan/layout. Automatic detection may
  // propose Sudoku even when the current board belongs to another family.
  $("box-fields").hidden = !["auto", "sudoku", "killersudoku"].includes(type);
}
function reviewCells() {
  return new Set([...state.uncertain, ...state.cageUncertain]);
}
$("puzzle-type").addEventListener("change", typeControl);
function status(text, detail = "", kind = "info", progress = null) {
  delete $("status").dataset.result;
  $("read-automatic").hidden = true; // It belongs to the line it stands under.
  $("status").className = `status ${kind}`;
  $("status-text").textContent = text;
  $("status-detail").textContent = detail;
  $("progress").hidden = !tasks.busy;
  if (progress === null) $("progress").removeAttribute("value");
  else $("progress").value = progress;
}
function fail(error, detail = error?.detail ?? "Nothing was uploaded or sent to a remote solver.") {
  if (error?.name === "AbortError") return;
  status(error?.message || String(error), detail, "error");
  intoView($("status"), "nearest");
}
// A board that cannot be solved yet: what it lacks, and where to put that in.
function notReady(error) {
  fail(error, isCage(state.puzzle.type) ? "Choose Cages under Editing to add what is missing."
    : /has no \w+ sum/.test(error.message) ? "A black cell shows “?” where a sum is missing." : "");
}
function remember() {
  catchUp();
  rememberEdit(state);
}
function persist() {
  tabs.save();
}
const tabs = createTabs({ state, shared: storage, own: ownStorage });
// Another tab may have gone on with this board, or have saved another one
// (open-tabs.js): the page then shows or says so. Every change of the board asks
// first, since its save would throw away what this tab has not seen.
function catchUp() {
  const { puzzle } = state, news = tabs.look();
  if (!news) return null;
  if (state.puzzle !== puzzle) dropResult();
  const cell = $("board").contains(document.activeElement);
  render();
  if (cell) $("board").querySelector(`[data-cell="${focused}"]`)?.focus({ preventScroll: true });
  status(...TAB_NEWS[news]);
  return news;
}
// By itself a tab asks when something was saved, when it comes into view, when a
// task ends and after every tap (it may have stopped a task or closed the camera),
// but not under a running task, an open window or the camera, which are about the
// board as it was. Who sees the board then sees the line too.
function arrived() {
  if (tasks.busy || document.querySelector("dialog[open], #camera-panel:not([hidden])") || !catchUp()) return;
  const { top, bottom } = $(state.view === "photo" ? "solution-photo" : "board").getBoundingClientRect();
  if (top < innerHeight && bottom > 0) intoView($("status"), "nearest");
}
const tasks = createTaskController({
  $,
  scanner,
  status,
  // A Read's and a runtime load's deadlines count only the time the page is
  // visible, as the scanner's own do (visible-time.js).
  deadlines: scanner.deadlines,
  onStop: (wasBusy) => {
    // Settle private Check/Hint requests as well as terminating their worker.
    const cancel = cancelSolver;
    cancelSolver = null;
    cancel?.();
    stopCamera();
    // A photograph still being opened goes with the task (photo-flow.js).
    // Opening it used no solver, so a warm one stays.
    const opened = taskStopped(wasBusy);
    if (wasBusy && !opened && worker) {
      worker.terminate();
      worker = null;
      state.solverWarm = false;
    }
  },
});
const stopTask = (message) => tasks.stop(message);
const begin = (ifStopped) => tasks.begin(ifStopped);
const finish = () => {
  tasks.finish();
  arrived();
};
function invalidate() {
  stopTask();
  dropResult();
  status(
    "Puzzle changed.",
    "Solve again to check the updated clues and rules.",
  );
}
function dropResult() {
  state.result = null;
  state.playSolution = null;
  state.playFeedback = null;
  state.solution = 0;
  state.view = "board";
}
function mutate(fn) {
  catchUp();
  const draft = prepareEdit(state, fn);
  remember();
  invalidate();
  Object.assign(state, draft);
  // The doubts still open are on the board; one that was edited or saved as
  // checked must not come back with the ones confirmed earlier.
  state.confirmed = null;
  persist();
  render();
}
// The line over a board that has just come, and what a tap on a cell of it does.
// That follows Editing as long as the line stands there (edit-tool).
let tapLine = null;
function sayBoard(text) {
  const p = state.puzzle, tool = $("edit-tool").value;
  tapLine = `${TYPES[p.type]} · ${
    playMode() ? "Tap a blank cell to enter your answer."
      : ["cage", "inequality"].includes(tool) ? "Tap cells to select them."
        : playable(p) ? "Tap a cell to edit its printed clue, or choose Play under Editing to solve it yourself."
          : "Tap any cell to edit its printed clue."}`;
  status(text, tapLine);
}
const lowScreen = (height) => globalThis.matchMedia?.(`(max-height: ${height}px)`).matches;
// And the page at it: at its title, with Undo beside it, or on a low screen, as a
// phone's on its side, at the message, so that the board can be seen below.
const toBoard = () => intoView($(lowScreen(480) ? "status-place" : "board-title"));
export function loadPuzzle(payload, session = null) {
  const p = normalizePuzzle(payload);
  remember();
  invalidate();
  stopCamera();
  state.board = null;
  state.puzzle = p;
  state.confirmed = null;
  setLayout(p);
  state.uncertain = new Set(session?.uncertain ?? []);
  state.blackReadings = session?.blackReadings ?? [];
  state.cageUncertain = new Set(session?.cageUncertain ?? []);
  state.needsReview = session?.needsReview ?? false;
  state.notes = session?.notes ?? [];
  state.photo =
    state.rectified =
    state.puzzleSource =
    state.photoSource =
    state.corners =
      null;
  $("photo-panel").hidden = true;
  state.selected = [];
  state.play = fitPlay(p, session?.play ?? []);
  state.hints = new Set(session?.hints ?? []);
  if (session) { $("edit-tool").value = session.editing; savePrefs(); }
  focused = 0;
  persist();
  render({ replaceDraft: true });
  // A photograph still being opened went with the task: this line says what
  // happened (photo-flow.js boardLoaded).
  boardLoaded();
  sayBoard(session ? "Backup or puzzle imported." : "Puzzle loaded.");
  toBoard();
  warmSolver();
}
export function getState() {
  return {
    puzzle: clone(state.puzzle),
    result: clone(state.result),
    uncertain: [...reviewCells()],
    cellUncertain: [...state.uncertain],
    blackReadings: clone(state.blackReadings),
    cageUncertain: [...state.cageUncertain],
    needsReview: state.needsReview,
    busy: tasks.busy,
    play: [...state.play],
    hints: [...state.hints],
    playWrong: [...(state.playFeedback?.wrong ?? [])],
    playing: playMode(),
    solverWarm: state.solverWarm,
  };
}
function svg(tag, attrs = {}, text = null) {
  const node = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs))
    if (k === "style")
      // CSSOM writes are allowed under the strict style-src policy; a style
      // attribute set through setAttribute is not.
      for (const declaration of String(v).split(";")) {
        const at = declaration.indexOf(":");
        if (at > 0)
          node.style.setProperty(
            declaration.slice(0, at).trim(),
            declaration.slice(at + 1).trim(),
          );
      }
    else node.setAttribute(k, String(v));
  if (text !== null) node.textContent = String(text);
  return node;
}
function drawBoard() {
  const p = state.puzzle,
    board = $("board"),
    size = 72,
    margin = 5,
    playing = playMode(),
    // In play mode the board shows the user's answers, never the solution.
    sol = playing ? null : state.result?.solutions?.[state.solution],
    entries = state.play,
    flagged = reviewCells(),
    // A Kakuro that is still being typed has no clash yet: the run that looks
    // too long for its sum may be cut by a black cell to come.
    typing = p.type === "kakuro" && !flagged.size && !state.needsReview && !solveReady(p),
    bad = new Set(typing ? [] : [...conflicts(p), ...(sol ? [] : playConflicts(p, entries))]),
    wrong = state.playFeedback?.wrong ?? new Set();
  focused = Math.min(focused, p.cells.length - 1);
  $("legend-clash").hidden = !bad.size;
  // On a low screen the message is out of sight while the Cages tool is open.
  $("cage-help").textContent = cageLine(lowScreen(600) ? state.selected : []);
  board.style.minWidth = `${Math.max(240, p.cols * 34)}px`;
  board.replaceChildren();
  board.setAttribute(
    "viewBox",
    `-${margin} -${margin} ${p.cols * size + 2 * margin} ${p.rows * size + 2 * margin}`,
  );
  const cages = new Map();
  p.cages.forEach((c, k) => c.cells.forEach((i) => cages.set(i, k)));
  const loop = new Set((sol?.edges ?? []).map(String)),
    where = (i, other) => Math.floor(i / p.cols) === Math.floor(other / p.cols)
      ? `to the ${other > i ? "right" : "left"}` : other > i ? "below" : "above";
  for (let i = 0; i < p.cells.length; i++) {
    const r = Math.floor(i / p.cols),
      c = i % p.cols,
      x = c * size,
      y = r * size,
      given = p.cells[i],
      entry = given === null && Number.isInteger(entries[i]) ? entries[i] : null,
      value = sol?.cells[i] ?? given ?? entry,
      isBlack = given === "#" || (p.type === "str8ts" && (p.black || []).includes(i));
    const classes = ["board-cell"];
    if (isBlack) classes.push("blocked");
    else if (given === null && sol && Number.isInteger(value)) classes.push("answer");
    else if (entry !== null) {
      classes.push(state.hints.has(i) ? "hint" : "entry");
      if (wrong.has(i)) classes.push("wrong");
    }
    if (flagged.has(i)) classes.push("uncertain");
    if (bad.has(i)) classes.push("conflict");
    if (state.selected.includes(i)) classes.push("selected");
    // A Kakuro's sums, each in its corner; "?" where a run has none, as a cage
    // without a number shows.
    const clue = p.clues.find((q) => q.cell === i),
      sums = p.type !== "kakuro" || given !== "#"
        ? []
        : [["across", 51, 24], ["down", 21, 59]].flatMap(([direction, dx, dy]) => {
            const sum = clue?.[direction] ?? (lacksSum(p, i, direction) ? "?" : null);
            return sum === null ? [] : [{ direction, dx, dy, sum }];
          });
    const description =
      given === "#"
        ? ["blocked", ...sums.map(({ direction, sum }) => (sum === "?" ? `no ${direction} sum` : `${direction} ${sum}`))].join(", ")
        : value === null
          ? "blank"
          : `${isBlack ? "black clue " : given !== null ? "" : sol ? "solution " : state.hints.has(i) ? "hint " : "your answer "}${value}`;
    // What is drawn around the cell as lines and signs, in words: its cage on
    // the cell that prints the number, the signs, and the lines of a solved loop.
    const cage = p.cages[cages.get(i)],
      around = [
        ...(cage && i === Math.min(...cage.cells) ? [cageName(p, cage)] : []),
        ...p.inequalities.filter((q) => q.less === i || q.greater === i).map((q) =>
          q.less === i ? `smaller than the cell ${where(i, q.greater)}` : `larger than the cell ${where(i, q.less)}`),
        ...[["above", "H", r, c], ["on the right", "V", r, c + 1], ["below", "H", r + 1, c], ["on the left", "V", r, c]]
          .filter(([, ...edge]) => loop.has(String(edge))).map(([side]) => `line ${side}`),
      ];
    const review = [
      state.uncertain.has(i) ? "check reading" : "",
      state.cageUncertain.has(i) ? structuralReview(p.type, 0).label : "",
      entry !== null && !sol && wrong.has(i) ? "wrong" : "",
      bad.has(i) ? "clash" : "",
    ].filter(Boolean);
    const g = svg("g", {
      class: classes.join(" "),
      "data-cell": i,
      role: "button",
      tabindex: i === focused ? 0 : -1,
      "aria-label": [`Row ${r + 1}, column ${c + 1}: ${description}`, ...around, ...review].join(", "),
    });
    g.append(
      svg("rect", { x, y, width: size, height: size, class: "cell-hit" }),
    );
    if (sums.length) {
      g.append(svg("path", { d: `M${x},${y}l72,72`, stroke: "#829b91" }));
      for (const { dx, dy, sum } of sums)
        g.append(svg("text", { x: x + dx, y: y + dy, class: "kakuro-clue" }, sum));
    } else if (Number.isInteger(value))
      g.append(
        svg(
          "text",
          {
            x: x + 36,
            y: y + (isCage(p.type) ? 52 : 47), // below the cage's number
            style: `font-size:${value >= 100 ? 22 : 30}px`,
          },
          value,
        ),
      );
    board.append(g);
  }
  if (
    ["sudoku", "killersudoku"].includes(p.type) &&
    Number.isInteger(p.boxRows) &&
    Number.isInteger(p.boxCols) &&
    p.boxRows > 0 &&
    p.boxCols > 0
  ) {
    for (let r = 0; r <= p.rows; r += p.boxRows)
      board.append(
        svg("path", {
          d: `M0 ${r * size}H${p.cols * size}`,
          class: "box-line",
        }),
      );
    for (let c = 0; c <= p.cols; c += p.boxCols)
      board.append(
        svg("path", {
          d: `M${c * size} 0V${p.rows * size}`,
          class: "box-line",
        }),
      );
  }
  if (isCage(p.type))
    p.cages.forEach((cage, k) => {
      for (const i of cage.cells) {
        const r = Math.floor(i / p.cols),
          c = i % p.cols,
          x = c * size,
          y = r * size;
        let d = "";
        if (r === 0 || cages.get(i - p.cols) !== k)
          d += `M${x + 4} ${y + 4}h64`;
        if (c === p.cols - 1 || cages.get(i + 1) !== k)
          d += `M${x + 68} ${y + 4}v64`;
        if (r === p.rows - 1 || cages.get(i + p.cols) !== k)
          d += `M${x + 4} ${y + 68}h64`;
        if (c === 0 || cages.get(i - 1) !== k) d += `M${x + 4} ${y + 4}v64`;
        board.append(
          svg("path", {
            d,
            class: "cage-line",
            "stroke-dasharray": p.type === "killersudoku" ? "3 3" : "none",
          }),
        );
      }
      // Readable on a phone, where many columns leave small cells; a long
      // product still fits its own.
      const i = Math.min(...cage.cells),
        text = cageLabel(p, cage),
        font = Math.min(22, Math.max(13, 2.4 * p.cols), 95 / text.length);
      board.append(
        svg(
          "text",
          {
            x: (i % p.cols) * size + 8,
            y: Math.floor(i / p.cols) * size + 7 + 0.72 * font,
            "font-size": font,
            fill: "#45665e",
            "pointer-events": "none",
            "aria-hidden": "true",
          },
          text,
        ),
      );
    });
  for (const q of p.inequalities) {
    const ar = Math.floor(q.less / p.cols),
      ac = q.less % p.cols,
      br = Math.floor(q.greater / p.cols),
      bc = q.greater % p.cols,
      x = ((ac + bc + 1) * size) / 2,
      y = ((ar + br + 1) * size) / 2;
    board.append(
      svg("rect", {
        x: x - 10,
        y: y - 13,
        width: 20,
        height: 26,
        fill: "#fff",
        "pointer-events": "none",
      }),
    );
    board.append(
      svg(
        "text",
        { x, y: y + 8, class: "inequality", "aria-hidden": "true" },
        ar === br ? (ac < bc ? "<" : ">") : ar < br ? "⌃" : "⌄",
      ),
    );
  }
  if (p.type === "slitherlink") {
    for (const [orientation, r, c] of sol?.edges || [])
      board.append(
        svg("line", {
          x1: c * size,
          y1: r * size,
          x2: (c + (orientation === "H" ? 1 : 0)) * size,
          y2: (r + (orientation === "V" ? 1 : 0)) * size,
          class: "loop-edge",
        }),
      );
    for (let r = 0; r <= p.rows; r++)
      for (let c = 0; c <= p.cols; c++)
        board.append(
          svg("circle", {
            cx: c * size,
            cy: r * size,
            r: 3,
            fill: "#173536",
            "pointer-events": "none",
          }),
        );
  }
}
function canOverlay() {
  return !!(
    !playMode() &&
    state.photo &&
    state.corners &&
    state.rectified &&
    state.puzzleSource === state.photoSource &&
    state.result?.solutions?.length &&
    state.photoRows === state.puzzle.rows &&
    state.photoCols === state.puzzle.cols
  );
}
function clearPhotoMapping() {
  state.rectified = null;
  state.photoSource = null;
  state.photoRows = state.photoCols = 0;
  state.view = "board";
  $("photo-view").disabled = true;
  $("save-photo").hidden = true;
  $("solution-photo").hidden = true;
  $("board-scroll").hidden = false;
  $("clean-view").setAttribute("aria-pressed", "true");
  $("photo-view").setAttribute("aria-pressed", "false");
}
function drawOverlay() {
  if (!canOverlay()) return;
  const out = $("solution-photo"),
    ctx = out.getContext("2d"),
    p = state.puzzle,
    sol = state.result.solutions[state.solution],
    { width, height } = state.photo,
    // The quarter turns by which the page lies turned in the photograph, told by
    // the grid's top edge: it is drawn turned back, print and answers upright.
    [from, to] = state.corners,
    turns = Math.round(Math.atan2(to.y - from.y, to.x - from.x) / (Math.PI / 2));
  out.width = turns % 2 ? height : width;
  out.height = turns % 2 ? width : height;
  ctx.translate(out.width / 2, out.height / 2);
  ctx.rotate((-turns * Math.PI) / 2);
  ctx.translate(-width / 2, -height / 2);
  ctx.drawImage(state.photo, 0, 0);
  const m = homography(state.corners),
    point = (r, c) => project(m, c / p.cols, r / p.rows);
  ctx.strokeStyle = "#078772";
  ctx.lineWidth = Math.max(3, out.width / 180);
  ctx.lineCap = "round";
  if (p.type === "slitherlink")
    for (const [o, r, c] of sol.edges) {
      const a = point(r, c),
        b = point(r + (o === "V" ? 1 : 0), c + (o === "H" ? 1 : 0));
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();
    }
  else
    for (let i = 0; i < p.cells.length; i++)
      if (p.cells[i] === null && Number.isInteger(sol.cells[i])) {
        const r = Math.floor(i / p.cols),
          c = i % p.cols,
          a = point(r + 0.5, c + 0.5),
          b = point(r + 0.5, c + 1.1),
          height = point(r + 1, c + 0.5),
          font = Math.max(
            10,
            Math.min(
              Math.hypot(a.x - b.x, a.y - b.y),
              Math.hypot(a.x - height.x, a.y - height.y),
            ) * 1.05,
          );
        ctx.font = `650 ${font}px -apple-system,Arial,sans-serif`;
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.lineWidth = Math.max(2, font * 0.1);
        ctx.strokeStyle = "#ffffffee";
        ctx.fillStyle = "#067c6b";
        ctx.save();
        ctx.translate(a.x, a.y);
        ctx.rotate(Math.atan2(b.y - a.y, b.x - a.x)); // as the printed row runs
        ctx.strokeText(String(sol.cells[i]), 0, 0);
        ctx.fillText(String(sol.cells[i]), 0, 0);
        ctx.restore();
      }
}
function render({ replaceDraft = false } = {}) {
  const p = state.puzzle;
  $("board-meta").textContent =
    `${TYPES[p.type]} · ${p.rows} × ${p.cols} · ${plural(p.cells.filter(Number.isInteger).length, "printed clue")}`;
  // The pending photo/layout can differ from the board currently displayed.
  setLayout(state.layout || p);
  $("undo").disabled = !state.history.length;
  typeControl();
  for (const option of $("edit-tool").options)
    option.disabled =
      (option.value === "cage" && !isCage(p.type)) ||
      (option.value === "inequality" && p.type !== "futoshiki") ||
      (option.value === "play" && !playable(p));
  if ($("edit-tool").selectedOptions[0]?.disabled) {
    $("edit-tool").value = "value";
    savePrefs();
  }
  $("cage-editor").hidden = $("edit-tool").value !== "cage";
  $("inequality-editor").hidden = $("edit-tool").value !== "inequality";
  $("cage-op").disabled = p.type === "killersudoku";
  const playing = playMode();
  $("check-play").hidden = $("hint-play").hidden = !playing;
  $("legend-entry").hidden = !state.play.some(Number.isInteger);
  // Refresh pristine data, but do not discard a draft on a view change or an
  // asynchronous solver result. Explicit puzzle loading starts a new draft.
  if (replaceDraft || $("json-data").value === renderedJson) {
    renderedJson = JSON.stringify(p, null, 2);
    $("json-data").value = renderedJson;
  }
  drawBoard();
  const overlay = canOverlay();
  $("photo-view").disabled = !overlay;
  $("save-photo").hidden = !overlay;
  $("show-crop").hidden = !state.photo;
  if (!overlay) state.view = "board";
  $("board-scroll").hidden = state.view === "photo";
  $("solution-photo").hidden = state.view !== "photo";
  $("clean-view").setAttribute("aria-pressed", String(state.view === "board"));
  $("photo-view").setAttribute("aria-pressed", String(state.view === "photo"));
  if (overlay) drawOverlay();
  $("next-solution").hidden = playing || (state.result?.solutions?.length || 0) < 2;
  const review = reviewCells().size || state.needsReview;
  $("review-note").hidden = !review;
  const doubts = state.uncertain.size, one = doubts === 1;
  $("review-clues").hidden = !doubts;
  $("review-clues").textContent = reviewLabel(doubts);
  const sourceAvailable =
    state.rectified && state.puzzleSource === state.photoSource;
  // A tap opens every cell in doubt only under Clues, and among highlighted cages
  // or signs the digits in doubt cannot be told: there the button is the way.
  const checkMessage = doubts
    ? `${plural(doubts, "cell")} ${one ? "needs" : "need"} checking. ${
        $("edit-tool").value !== "value" || state.cageUncertain.size
          ? `The button below opens ${one ? "it" : "them one by one"}.`
          : sourceAvailable
            ? "Tap a highlighted cell to compare it with the photograph."
            : "Check the highlighted clues against the original puzzle."}`
    : "Check the puzzle type.";
  const cageMessage = state.cageUncertain.size
    ? structuralReview(state.puzzle.type, state.cageUncertain.size).message
    : "";
  // What a note says of highlighted cells ends with the last of them.
  const notes = state.notes.filter((note) => doubts || !/highlighted/.test(note));
  $("review-note").textContent = [checkMessage, cageMessage, sumsToMend(p), ...notes].filter(Boolean).join("\n");
  // Only the label changes; the decorative arrow stays hidden from readers.
  $("solve-label").textContent = playing
    ? "Reveal solution"
    : review
      ? "Check & solve"
      : "Solve puzzle";
}
const boxDefault = boxShape;
applyType.onclick = () => {
  if (rereads($("puzzle-type").value)) return readAgain();
  catchUp();
  try {
    const type = $("puzzle-type").value,
      previous = state.puzzle.type,
      next = changePuzzleType(state.puzzle, type, state.blackReadings),
      // Black-cell readings larger than the board cannot become Str8ts clues;
      // the conversion drops them, so say so rather than claiming every
      // reading was kept.
      dropped = type === "str8ts" && state.puzzle.type !== "str8ts"
        ? state.blackReadings.filter((entry) => entry.value > state.puzzle.rows).length
        : 0,
      // Structural review keeps its meaning from cage family to cage family
      // and from Futoshiki to Futoshiki (unread signs), and nowhere else.
      keepStructural = (isCage(previous) && isCage(type)) || (previous === "futoshiki" && type === "futoshiki");
    mutate((draft) => {
      draft.puzzle = next;
      if (!keepStructural) draft.cageUncertain.clear();
      draft.needsReview = draft.needsReview || Boolean(state.photo) || draft.uncertain.size > 0;
      draft.notes = [
        `Rules changed to ${TYPES[type]}. Printed clues have been kept.`,
        ...(dropped ? [`${dropped} black-cell reading${dropped === 1 ? "" : "s"} exceeded the board size and ${dropped === 1 ? "was" : "were"} not applied; those cells stay highlighted for review.`] : []),
        // The notes that explain kept highlights stay with them; an earlier
        // rule change does not, since this one replaces it.
        ...(keepStructural && draft.cageUncertain.size
          ? draft.notes.filter((note) => !note.startsWith("Rules changed to "))
          : []),
      ];
      draft.selected = [];
    });
    // The clues of its own that this type cannot be solved without.
    const lacking = isCage(type) && !next.cages.length ? "Draw the cages with Cages under Editing"
      : type === "futoshiki" && !next.inequalities.length ? "Add the signs with Inequalities under Editing"
        : type === "kakuro" && !next.clues.length ? "Tap a cell to block it and enter its sums" : null;
    status(
      `Using ${TYPES[type]}.`,
      dropped
        ? `Printed clues are preserved. ${dropped} black-cell reading${dropped === 1 ? "" : "s"} did not fit this board and ${dropped === 1 ? "stays" : "stay"} highlighted. Check the rules before solving.`
        : lacking ? `${lacking}, or choose a photo of it to read it as ${TYPES[type]}.`
          : "Printed clues and retained black-cell readings are preserved. Check the rules before solving.",
    );
    toBoard();
  } catch (error) {
    fail(error);
  }
};
// Whether another type means reading the photograph again, which it does while
// the one the board was read from is there: a reading holds only what its type
// looks for (a Sudoku's no cages, signs or sums, and no number above its size).
// Not where the rename loses nothing, and keeps the corrections made since:
// between types printed with the same marks (but a Killer's reading has no
// operators), and from Automatic's Hidato to Str8ts, whose black digits it kept.
// Nor where the photograph gave no clue: what is on the board was typed.
function rereads(type) {
  const read = state.photo ? state.photoReads.get(state.puzzleSource) : undefined, from = state.puzzle.type;
  if (!read || (read.empty && !clueless(state.puzzle))) return false;
  if (type === "auto") return read.asked !== "auto";
  if (isCage(type) || !(sameMarks(type, from) || (type === "str8ts" && from === "hidato" && read.asked === "auto"))) return true;
  try {
    changePuzzleType(state.puzzle, type, state.blackReadings);
    return false;
  } catch {
    return true;
  }
}
// Read puzzle's own tap, with the lines that tell how it goes in view.
function readAgain() {
  $("read-photo").click();
  intoView($("status-place"));
}
$("read-automatic").onclick = () => {
  $("puzzle-type").value = "auto";
  savePrefs();
  typeControl();
  readAgain();
};
function openCell(i, round = false) {
  playEditing = false;
  roundAt = round ? performance.now() : null;
  $("cell-value-label").textContent = "Printed value";
  $("save-cell").textContent = "Save clue";
  stopTask(tasks.busy ? "Stopped for editing." : null);
  editing = i;
  focused = i;
  const p = state.puzzle,
    r = Math.floor(i / p.cols),
    c = i % p.cols;
  $("cell-title").textContent = `Row ${r + 1} · Column ${c + 1}`;
  $("cell-value").value = Number.isInteger(p.cells[i]) ? p.cells[i] : "";
  $("blocked-cell").checked = p.cells[i] === "#" || (p.type === "str8ts" && (p.black || []).includes(i));
  $("block-option").hidden = !["hidato", "kakuro", "str8ts"].includes(p.type);
  const clue = p.clues.find((q) => q.cell === i);
  $("across-value").value = clue?.across ?? "";
  $("down-value").value = clue?.down ?? "";
  blockInputs();
  $("clue-crop").hidden = !(
    state.rectified &&
    state.puzzleSource === state.photoSource &&
    state.photoRows === p.rows &&
    state.photoCols === p.cols
  );
  if (!$("clue-crop").hidden) {
    const ctx = $("clue-crop").getContext("2d");
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, 180, 180);
    // The shade of a Kakuro's plain cell says something only beside others: where
    // it is in doubt, half of each neighbour stands around it.
    const plain = p.type === "kakuro" && state.uncertain.has(i) && !clue && !Number.isInteger(p.cells[i]) &&
        !(p.cells[i] === "#" && (lacksSum(p, i, "across") || lacksSum(p, i, "down"))),
      size = plain ? 90 : 180, at = (180 - size) / 2;
    // The whole photograph, moved: Safari can stretch a piece that reaches over its
    // edge (WebKit bug 329650).
    ctx.drawImage(state.rectified, at - c * size, at - r * size, p.cols * size, p.rows * size);
    if (plain) {
      ctx.strokeStyle = "#067c6b";
      ctx.lineWidth = 5;
      ctx.strokeRect(at, at, size, size);
    }
  }
  $("save-next").hidden = !state.uncertain.size;
  $("save-cell").className = state.uncertain.size ? "" : "primary";
  // In a cage puzzle the piece shows the cage's number, and the field below asks
  // for a printed value: that is another one.
  const caged = isCage(p.type) && !state.uncertain.has(i);
  $("review-position").hidden = !caged && !state.uncertain.size;
  $("review-position").textContent = caged
    ? "The small number in the corner is the cage’s: choose Cages under Editing for it."
    : `${plural(state.uncertain.size, "cell")} left to check.${state.uncertain.has(i) ? " Saving confirms this one." : ""}`;
  $("cell-dialog").showModal();
  $("cell-value").focus();
  $("cell-value").select();
}
function blockInputs() {
  // Only Str8ts prints a value in a black cell. A Kakuro's sums take its place.
  $("value-field").hidden = $("cell-value").disabled =
    $("blocked-cell").checked && state.puzzle.type !== "str8ts";
  $("kakuro-inputs").hidden =
    state.puzzle.type !== "kakuro" || !$("blocked-cell").checked;
  $("cell-error").textContent = "";
}
$("blocked-cell").onchange = blockInputs;
// A range is opt-in: clue and answer fields keep their callers' own range
// messages ("Answers must be from 1 to 9."), and a field that must not be
// blank gets no advice to leave it blank.
function numberInput(id, { min = 0, max = Number.MAX_SAFE_INTEGER, blank = true } = {}) {
  const text = $(id).value.trim();
  if (!text) return null;
  const value = /^\d+$/.test(text) ? Number(text) : NaN,
    or = blank ? ", or leave the field blank" : "";
  if (!Number.isSafeInteger(value)) throw Error(`Use a whole number${or}.`);
  if (value < min || value > max)
    throw Error(`Use a whole number from ${min} to ${max}${or}.`);
  return value;
}
// The round opens the next cell where the last one stood: the second tap of a
// double tap must not settle a clue that nobody has seen.
const justOpened = () => roundAt !== null && performance.now() - roundAt < 350;
// What the window edits of a cell: its value, whether it is black, its sums.
function contents(p) {
  const clue = p.clues.find((q) => q.cell === editing);
  return JSON.stringify([p.cells[editing], (p.black || []).includes(editing), clue?.across, clue?.down]);
}
function closeCell(still = false) {
  $("cell-dialog").close();
  // Rendering replaced the dialog's original focus target. Restore the
  // edited cell before any Save & next dialog takes focus again.
  $("board").querySelector(`[data-cell="${editing}"]`)?.focus({ preventScroll: still });
}
function saveCell(advance = false, done = "Clue saved.") {
  if (playEditing) return savePlayCell();
  if (justOpened()) return;
  const shown = contents(state.puzzle);
  catchUp();
  try {
    const next = clone(state.puzzle),
      blocked = !$("block-option").hidden && $("blocked-cell").checked;
    // A blocked cell's value field is disabled (except Str8ts), so a stale
    // value there cannot prevent saving the block.
    const entered = blocked && next.type !== "str8ts" ? null : numberInput("cell-value");
    if (next.type === "str8ts") {
      next.black = (next.black || []).filter((i) => i !== editing);
      if (blocked) next.black.push(editing);
      next.black.sort((a, b) => a - b);
      next.cells[editing] = blocked ? (entered ?? "#") : entered;
    } else next.cells[editing] = blocked ? "#" : entered;
    next.clues = next.clues.filter((q) => q.cell !== editing);
    if (blocked && next.type === "kakuro") {
      const across = numberInput("across-value", { min: 1, max: 45 }),
        down = numberInput("down-value", { min: 1, max: 45 });
      if (across !== null || down !== null)
        next.clues.push({ cell: editing, across, down });
    }
    checkShape(next);
    // Saved as it is, a clue in doubt is confirmed. Any other then stays as it
    // was, and with it the solution and what Undo takes back, or as another tab
    // has corrected it since the window was opened.
    const changed = state.uncertain.has(editing) || ![shown, contents(state.puzzle)].includes(contents(next)),
      solved = state.result?.solutions?.length > 0;
    if (changed)
      mutate((draft) => {
        draft.puzzle = next;
        draft.uncertain.delete(editing);
        draft.blackReadings = draft.blackReadings.filter((entry) => entry.cell !== editing);
      });
    const following = advance ? nextReviewCell(state.uncertain, editing) : null;
    // The round ends with a message, and the page goes to it: Safari scrolls to a
    // focused cell only after this, away from it again.
    closeCell(advance && following === null);
    if (changed) status(done, solved ? "The previous solution has been cleared." : "");
    if (advance) {
      if (following !== null) openCell(following, true);
      else {
        status(
          "Highlighted readings checked.",
          sumsToMend(state.puzzle) || (state.cageUncertain.size ? toCheck(state) : "Check the puzzle type, then solve."),
        );
        // The page has moved with the cells.
        intoView($("status"), "nearest");
      }
    }
  } catch (e) {
    // What is typed first from a printed Kakuro is a sum, which belongs in a
    // black cell, and from a cage puzzle the number of its cage.
    const way = isCage(state.puzzle.type) ? " For a cage’s number choose Cages under Editing."
      : state.puzzle.type === "kakuro" && !$("blocked-cell").checked ? " For a sum tick Blocked and use Across or Down." : "";
    $("cell-error").textContent = e.message + way;
  }
}
$("review-clues").onclick = () => {
  const cell = nextReviewCell(state.uncertain);
  if (cell !== null) openCell(cell, true);
};
$("save-next").onclick = () => saveCell(true);
// The tap that is ignored leaves the field its focus too, and with it an
// iPhone its keyboard: Safari takes the focus away when a button is pressed.
$("cell-form").onmousedown = (e) => {
  if (justOpened() && e.target.closest("button")) e.preventDefault();
};
$("cell-form").onsubmit = (e) => {
  e.preventDefault();
  saveCell();
};
// Enter in a field presses the dark button, which is not always the form's own.
$("cell-form").onkeydown = (e) => {
  if (e.key !== "Enter" || $("save-next").hidden || !e.target.matches("input")) return;
  e.preventDefault();
  if (!e.repeat) saveCell(true);
};
$("clear-cell").onclick = () => {
  if (playEditing) {
    $("cell-value").value = "";
    savePlayCell();
    return;
  }
  if (justOpened()) return;
  // A black cell loses what is written in it and stays black: only Blocked,
  // unticked, makes it white.
  if (!blackCells(state.puzzle).includes(editing)) $("blocked-cell").checked = false;
  $("cell-value").value = $("across-value").value = $("down-value").value = "";
  saveCell(roundAt !== null, "Clue cleared.");
};
$("close-cell").onclick = () => $("cell-dialog").close();
// ---- Play mode: answers live beside the puzzle, never inside it. ----
function playMode() {
  return $("edit-tool").value === "play";
}
function openPlayCell(i) {
  const p = state.puzzle;
  if (!isPlayableCell(p, i)) {
    // A printed clue in doubt can be checked here too. (An empty cell in doubt
    // takes the answer; the button below the board opens it.)
    if (state.uncertain.has(i)) return openCell(i);
    status(
      "That cell holds a printed clue.",
      "Pick a blank cell for your answer, or switch Editing to Clues to change the clue.",
    );
    return;
  }
  stopTask();
  editing = focused = i;
  playEditing = true;
  const r = Math.floor(i / p.cols),
    c = i % p.cols;
  $("cell-title").textContent = `Row ${r + 1} · Column ${c + 1}`;
  $("cell-value-label").textContent = "Your answer";
  $("save-cell").textContent = "Save answer";
  $("cell-value").value = Number.isInteger(state.play[i]) ? state.play[i] : "";
  $("value-field").hidden = $("cell-value").disabled = false;
  $("blocked-cell").checked = false;
  $("block-option").hidden = true;
  $("kakuro-inputs").hidden = true;
  $("clue-crop").hidden = true;
  $("save-next").hidden = true;
  $("save-cell").className = "primary";
  $("review-position").hidden = false;
  $("review-position").textContent =
    `Enter 1 to ${maxValue(p)}, or leave the field blank to erase.`;
  $("cell-error").textContent = "";
  $("cell-dialog").showModal();
  $("cell-value").focus();
  $("cell-value").select();
}
function savePlayCell() {
  try {
    const entered = numberInput("cell-value"),
      max = maxValue(state.puzzle);
    if (entered !== null && (entered < 1 || entered > max))
      throw Error(`Answers must be from 1 to ${max}.`);
    const changed = entered !== state.play[editing];
    if (changed) setPlay(editing, entered);
    closeCell();
    if (changed) void reportPlayProgress();
  } catch (e) {
    $("cell-error").textContent = e.message;
  }
}
function setPlay(i, value) {
  stopTask();
  remember();
  state.play[i] = value;
  state.hints.delete(i);
  state.playFeedback?.wrong.delete(i);
  persist();
  render();
}
function playCounts() {
  const p = state.puzzle,
    cells = p.cells.map((_, i) => i).filter((i) => isPlayableCell(p, i));
  return {
    total: cells.length,
    filled: cells.filter((i) => Number.isInteger(state.play[i])).length,
    clashing: [...playConflicts(p, state.play)].filter((i) =>
      Number.isInteger(state.play[i]),
    ).length,
  };
}
async function reportPlayProgress() {
  const { total, filled, clashing } = playCounts();
  if (total > 0 && filled === total) {
    await requestSolve("check");
    return;
  }
  status(
    `${filled} of ${total} cells filled.`,
    clashing
      ? `${plural(clashing, "answer")} ${clashing === 1 ? "clashes" : "clash"} with another answer or a printed clue.`
      : "Check answers compares them with the solution; Hint fills one cell.",
  );
}
// Only a completed, unique solution can justify per-cell verdicts or hints.
// It is cached until the puzzle changes, never drawn or saved to the session.
function playSolution() {
  return new Promise((resolve) => {
    if (state.playSolution) {
      resolve(state.playSolution);
      return;
    }
    try {
      checkSolveReady(state.puzzle);
    } catch (e) {
      notReady(e);
      resolve(null);
      return;
    }
    runSolver(
      (r) => {
        if (r.status === "unique" && r.complete === true) {
          state.playSolution = r.solutions[0].cells;
          resolve(state.playSolution);
          return;
        }
        const doubts = highlightDoubts(r.status);
        intoView($("status"), "nearest");
        if (r.status === "multiple") {
          state.playFeedback = null;
          render();
          status(
            "Multiple solutions: Check and Hint need a unique puzzle.",
            `Your answers are unchanged. ${doubts ? CHECK_MISSED : "Check for missing printed clues or rules; an arbitrary solution cannot label an alternative answer wrong or supply a forced hint."}`,
            "warning",
          );
          resolve(null);
          return;
        }
        if (r.status === "no-solution") render();
        status(
          r.status === "no-solution"
            ? "These clues have no solution, so answers cannot be checked."
            : r.status === "invalid"
              ? "Check the puzzle data."
              : "The solver could not finish.",
          r.message || (doubts ? CHECK_DOUBTS : "Check the printed clues and the puzzle type.") + (r.status === "no-solution" ? filledIn() : ""),
          "warning",
        );
        resolve(null);
      },
      { silent: true, onCancel: () => resolve(null) },
    );
  });
}
async function checkPlayAnswers() {
  if (!state.play.some(Number.isInteger)) {
    status("Nothing to check yet.", "Enter an answer in a blank cell first.");
    return;
  }
  const pending = playSolution(), id = tasks.id;
  const solution = await pending;
  if (!solution || id !== tasks.id || !playMode()) return;
  const result = checkPlay(state.puzzle, state.play, solution);
  state.playFeedback = { wrong: new Set(result.wrong) };
  render();
  if (!result.wrong.length && !result.remaining.length)
    status(
      "Puzzle complete. Every answer is right!",
      "Well played. Scan or load another puzzle to keep going.",
    );
  else
    status(
      `${result.correct.length} right · ${result.wrong.length} wrong · ${result.remaining.length} to go`,
      result.wrong.length
        ? "Wrong answers are marked. Tap one to change it."
        : "Keep going, or use Hint for one more cell.",
    );
}
async function hintPlay() {
  const pending = playSolution(), id = tasks.id;
  const solution = await pending;
  if (!solution || id !== tasks.id || !playMode()) return;
  const hint = nextHint(state.puzzle, state.play, solution);
  if (!hint) {
    status("Every cell is already right.", "Nothing left to fill in.");
    intoView($("status"), "nearest");
    return;
  }
  setPlay(hint.cell, hint.value);
  state.hints.add(hint.cell);
  persist();
  render();
  const p = state.puzzle,
    { total, filled } = playCounts();
  status(
    `Hint: row ${Math.floor(hint.cell / p.cols) + 1}, column ${(hint.cell % p.cols) + 1} is ${hint.value}.`,
    filled === total ? "That was the last cell." : `${filled} of ${total} cells filled.`,
  );
  if (filled === total) await requestSolve("check");
}
$("check-play").onclick = () => void requestSolve("check");
$("hint-play").onclick = () => void requestSolve("hint");
// The board for which a cage's target was typed, and for which its operator was
// chosen: each field keeps what was put into it until the board changes, the
// selection is cleared or another tool is chosen, and shows the cage's own
// otherwise.
let cageTyped = {};
$("cage-target").oninput = () => { cageTyped.target = state.puzzle; };
$("cage-op").onchange = () => { cageTyped.op = state.puzzle; };
// The cage's own number stands in the field: what is typed takes its place.
$("cage-target").onclick = () => $("cage-target").select();
// What Save cage does with the cells `selected`: the cages they meet become one,
// and the cells of these that they leave out lose theirs.
function cageLine(selected) {
  if (!selected.length) return "Select the cells of a cage. Saving replaces any intersecting cages.";
  const cages = state.puzzle.cages.filter((cage) => cage.cells.some((i) => selected.includes(i))),
    out = cages.flatMap((cage) => cage.cells).filter((i) => !selected.includes(i)).length;
  return out ? `Saving now leaves ${plural(out, "cell")} without a cage: select ${out === 1 ? "it too if it belongs" : "them too if they belong"} here.`
    : cages.length > 1 ? `Saving now makes one cage of these ${cages.length}.`
      : cages.length ? "Check the target and operator, then save the cage." : "Enter the target and save the cage.";
}
function cellAction(i) {
  const tool = $("edit-tool").value;
  if (tool === "play") return openPlayCell(i);
  if (tool === "value") return openCell(i);
  // The next cell is tapped at once, where it stands now: neither the lines above
  // the board, which can be more or fewer after this tap, nor the focus move it.
  const letGo = holdStill($("board"));
  stopTask();
  focused = i;
  if (state.selected.includes(i))
    state.selected = state.selected.filter((x) => x !== i);
  else {
    if (tool === "inequality" && state.selected.length === 2)
      state.selected = [];
    state.selected.push(i);
  }
  if (tool === "cage" && state.selected.length === 1) {
    const cage = state.puzzle.cages.find(({ cells }) => cells.includes(state.selected[0]));
    if (cageTyped.target !== state.puzzle) $("cage-target").value = cage?.target ?? "";
    if (cage && cageTyped.op !== state.puzzle) $("cage-op").value = cage.op ?? "+";
  }
  drawBoard();
  // Redrawing replaces the selected SVG node. Keep keyboard navigation on
  // that cell so arrows and Enter/Space can extend or change the selection.
  $("board").querySelector(`[data-cell="${focused}"]`)?.focus({ preventScroll: true });
  status(
    `${plural(state.selected.length, "cell")} selected.`,
    tool === "cage" ? cageLine(state.selected) : "Select the smaller cell first, then the larger adjacent cell.",
  );
  letGo();
}
$("board").onclick = (e) => {
  const cell = e.target.closest("[data-cell]");
  if (cell) cellAction(Number(cell.dataset.cell));
};
$("board").onkeydown = (e) => {
  const cell = e.target.closest("[data-cell]");
  if (!cell) return;
  const i = Number(cell.dataset.cell);
  if (["Enter", " "].includes(e.key)) {
    e.preventDefault();
    cellAction(i);
    return;
  }
  if (e.key.startsWith("Arrow")) {
    e.preventDefault();
    const next = moveIndex(i, e.key, state.puzzle.rows, state.puzzle.cols);
    if (next === i) return;
    focused = next;
    drawBoard();
    $("board").querySelector(`[data-cell="${focused}"]`)?.focus();
  }
};
// Nor do the buttons of the Cages and Inequalities tools move the board: the page
// would creep with every cage that is saved.
for (const tool of document.querySelectorAll(".subeditor")) {
  let letGo;
  // (Under its photograph the board has no place on the screen: the tool keeps its own.)
  tool.addEventListener("click", () => { letGo = holdStill(state.view === "photo" ? tool : $("board")); }, true);
  tool.addEventListener("click", () => letGo());
}
$("edit-tool").onchange = () => {
  stopTask();
  state.selected = [];
  cageTyped = {};
  render();
  if ($("status-detail").textContent === tapLine) sayBoard($("status-text").textContent);
};
$("clear-selection").onclick = () => {
  state.selected = [];
  cageTyped = {};
  drawBoard();
};
$("save-cage").onclick = () => {
  try {
    const target = numberInput("cage-target", { min: 1, max: 1e12, blank: false });
    if (!target || !state.selected.length)
      throw Error("Select cage cells and enter a positive target.");
    const cells = [...state.selected],
      op = state.puzzle.type === "killersudoku" ? "+" : $("cage-op").value;
    mutate((draft) => {
      draft.puzzle.cages = draft.puzzle.cages.filter(
        (q) => !q.cells.some((i) => cells.includes(i)),
      );
      draft.puzzle.cages.push({
        cells: cells.sort((a, b) => a - b),
        target,
        op,
      });
      cells.forEach((i) => draft.cageUncertain.delete(i));
      draft.selected = [];
    });
    status(
      "Cage saved.",
      "Every cell must belong to exactly one cage before solving.",
    );
    const whole = solveReady(state.puzzle) && !state.cageUncertain.size;
    if (lowScreen(600)) $("cage-help").textContent = `Cage saved.${whole ? "" : " Select the cells of the next one."}`;
  } catch (e) {
    fail(e);
  }
};
$("remove-cage").onclick = () => {
  if (!hasCageRemoval(state.puzzle, state.selected)) return;
  mutate((draft) => {
    draft.puzzle.cages = draft.puzzle.cages.filter(
      (q) => !q.cells.some((i) => draft.selected.includes(i)),
    );
    draft.selected = [];
  });
};
$("save-inequality").onclick = () => {
  try {
    if (state.selected.length !== 2)
      throw Error("Select the smaller cell and its larger neighbour.");
    const [less, greater] = state.selected,
      p = state.puzzle;
    if (
      Math.abs(Math.floor(less / p.cols) - Math.floor(greater / p.cols)) +
        Math.abs((less % p.cols) - (greater % p.cols)) !==
      1
    )
      throw Error("Inequality cells must share a side.");
    const sign = p.inequalities.find((q) => [less, greater].includes(q.less) && [less, greater].includes(q.greater));
    if (sign?.less === less) {
      state.selected = [];
      drawBoard();
      status("That sign is there already.", "Nothing was changed.");
      return;
    }
    mutate((draft) => {
      draft.puzzle.inequalities = draft.puzzle.inequalities.filter(
        (q) =>
          ![less, greater].includes(q.less) ||
          ![less, greater].includes(q.greater),
      );
      draft.puzzle.inequalities.push({ less, greater });
      // Sign review stays until the transcription is confirmed: a cell can
      // border another unread sign, and clearing it would hide that one.
      draft.selected = [];
    });
    if (sign) status("Sign turned round.", "The cell tapped first is now the smaller one. Undo turns the sign back.");
  } catch (e) {
    fail(e);
  }
};
$("remove-inequality").onclick = () => {
  if (!hasInequalityRemoval(state.puzzle, state.selected)) return;
  mutate((draft) => {
    draft.puzzle.inequalities = draft.puzzle.inequalities.filter(
      (q) =>
        !(
          draft.selected.includes(q.less) && draft.selected.includes(q.greater)
        ),
    );
    draft.selected = [];
  });
};
$("undo").onclick = () => {
  // Like any edit it stops a grid search, a Read or a solve, and says so.
  const stopped = tasks.busy;
  if (stopped) stopTask();
  // The tap was meant for the board as it was on the screen.
  if (catchUp()) return intoView($("status"), "nearest");
  const previous = undoEdit(state);
  if (!previous) return;
  // Undo of an answer or a hint leaves the puzzle as it is, and with it the
  // solution that Check and Hint compare with: solving it again takes the time
  // of the first solve.
  const solution = JSON.stringify(previous.puzzle) === JSON.stringify(state.puzzle) ? state.playSolution : null;
  invalidate();
  restoreEdit(state, previous);
  state.playSolution = solution;
  persist();
  render();
  status(...(previous.said ?? ["Last edit undone.", stopped ? TASK_STOPPED : ""]));
  if (previous.said) intoView($("status"), "nearest");
};
$("stop").onclick = () => {
  stopTask("Stopped.");
  intoView($("status"), "nearest");
};
function ensureWorker() {
  if (!worker) {
    const impossible = noWebAssembly();
    if (impossible) throw impossible;
    ownWorker(new Worker(new URL("./solver-worker.js", import.meta.url), {
      type: "module",
    }));
  }
  return worker;
}
// The page's solver, whether started here or handed back by the camera.
function ownWorker(w) {
  worker = w;
  state.solverWarm = false;
  w.onmessage = ({ data: m }) => {
    if (worker === w && m.type === "ready") state.solverWarm = true;
  };
  w.onerror = () => {
    if (worker !== w) return;
    w.terminate();
    worker = null;
    state.solverWarm = false;
  };
  return w;
}
// Load the solver while the user is still looking at the puzzle, so the first
// Solve, Check or Hint does not wait for it. A warm-up failure only means the
// next request loads the solver itself.
function warmSolver() {
  try {
    if (!worker) ensureWorker().postMessage({ type: "warm" });
  } catch {
    worker?.terminate();
    worker = null;
    state.solverWarm = false;
  }
}
// One job at a time; the task controller owns cancellation and deadlines.
function runSolver(onResult, { silent = false, onCancel = () => {} } = {}) {
  const id = begin(silent ? "Your answers are unchanged." : "The puzzle was not solved."), { puzzle } = state;
  cancelSolver = onCancel;
  try {
    const w = ensureWorker();
    tasks.setDeadline(() => {
      if (id === tasks.id)
        stopTask("Runtime loading timed out. Go online and retry.");
    }, 180000);
    w.onmessage = ({ data: m }) => {
      if (worker !== w || id !== tasks.id) return;
      if (m.type === "ready") {
        state.solverWarm = true;
        return;
      }
      if (m.id !== id) return;
      if (m.type === "status") {
        status(m.message, "Stop cancels this task.");
        state.solverWarm = m.message.startsWith("Solving");
        if (state.solverWarm) {
          tasks.clearDeadline();
          const seconds = Number($("time-limit").value);
          // The search limit is the user's budget on the clock, as before:
          // a desktop browser goes on searching in a hidden tab.
          if (seconds > 0)
            tasks.setDeadline(() => {
              if (id === tasks.id)
                stopTask(
                  "Search limit reached. Increase the limit to continue from a fresh search.",
                );
            }, seconds * 1000, { wallClock: true });
        }
        return;
      }
      if (m.type !== "result" || !tasks.busy) return;
      if (m.result.status === "error" && !state.solverWarm) {
        stopTask();
        fail(solverMissing(m.result.message));
        return;
      }
      cancelSolver = null;
      finish();
      // Another tab has corrected the clues meanwhile: this answers the old ones.
      if (state.puzzle !== puzzle) return onCancel();
      onResult(m.result);
    };
    w.onerror = (e) => {
      if (worker !== w || id !== tasks.id) return;
      const loaded = state.solverWarm;
      w.terminate();
      worker = null;
      state.solverWarm = false;
      stopTask();
      if (loaded)
        status(
          "The solver stopped unexpectedly.",
          e.message ||
            "The phone may have run out of memory. Retry with other tabs closed.",
          "error",
        );
      else fail(solverMissing(e.message));
    };
    status(
      silent ? "Checking your answers…" : "Starting the on-device solver…",
      state.solverWarm
        ? "The solver runtime is already loaded."
        : "The first load downloads the solver.",
    );
    w.postMessage({ id, puzzle: clone(state.puzzle) });
  } catch (error) {
    stopTask();
    fail(error);
  }
}
function requestSolve(action = "solve") {
  // Confirmation owns this transcription. Stop camera capture and pending
  // imports before a modal can hide a replacement board from the user.
  stopTask();
  catchUp();
  confirmationJob = null;
  // The buttons stand below the board, and what they answer above it. (A hint
  // is the digit in its cell, and its button is tapped again.)
  if (action !== "hint") intoView($("status"), "nearest");
  try {
    checkSolveReady(state.puzzle);
    if (action !== "solve" && !playMode()) return;
    if (action === "check" && !state.play.some(Number.isInteger)) {
      status("Nothing to check yet.", "Enter an answer in a blank cell first.");
      return;
    }
    if (reviewCells().size || state.needsReview) {
      confirmationJob = { id: tasks.id, action };
      $("confirm-dialog").querySelector("h2").textContent =
        action === "solve" ? "Solve this transcription?" : "Use this transcription for Play?";
      $("confirm-solve").textContent = {
        solve: "Use these clues & solve",
        check: "Use these clues & check answers",
        hint: "Use these clues & give one hint",
      }[action];
      const marked = reviewCells().size;
      $("confirm-text").textContent =
        `${TYPES[state.puzzle.type]} · ${state.puzzle.rows} × ${state.puzzle.cols}. ` +
        (["sudoku", "killersudoku"].includes(state.puzzle.type) && state.puzzle.boxRows > 1
          ? `Boxes: ${state.puzzle.boxRows} rows × ${state.puzzle.boxCols} columns. `
          : "") +
        (marked
          ? `${plural(marked, "cell")} ${marked === 1 ? "was" : "were"} highlighted for review: check ${marked === 1 ? "it" : "them"} first.`
          : "");
      $("confirm-dialog").showModal();
    } else return executeSolverAction(action);
  } catch (e) {
    notReady(e);
  }
}
function confirmTranscription() {
  const { uncertain, blackReadings, cageUncertain, needsReview, notes } = state;
  if (reviewCells().size || needsReview)
    state.confirmed = { uncertain, blackReadings, cageUncertain, needsReview, notes };
  Object.assign(state, { uncertain: new Set(), blackReadings: [], cageUncertain: new Set(), needsReview: false, notes: [] });
  persist();
  render();
}
// A board without a solution has a wrong clue somewhere, one with several may
// lack one, or the type or boxes are wrong, and the clues that were confirmed
// in doubt are the first to look at (the owner's choice, December 2026): their
// highlights and notes come back, for that board only. Also after a solve in
// between that was stopped or ran out of time. Whatever changes the clues drops
// them (an edit, a saved clue, another board, a Read, a capture), and Undo
// brings them back with the board (edit-history.js). Says whether any clue is
// highlighted again.
function highlightDoubts(status) {
  if (!state.confirmed || !["no-solution", "multiple"].includes(status)) return false;
  Object.assign(state, state.confirmed);
  persist();
  return reviewCells().size > 0;
}
const CHECK_DOUBTS = "The highlighted clues were read with doubt: check those first, then the puzzle type and the other clues.",
  CHECK_MISSED = "A clue may be missing: check the highlighted cells first, then the puzzle type.";
// What was filled in by hand may be why a photograph's digits have no solution.
const filledIn = () =>
  state.puzzleSource !== null && playable(state.puzzle) && state.puzzle.cells.some(Number.isInteger) ? ` ${FILLED_IN}` : "";
function executeSolverAction(action) {
  if (action === "solve") return solveNow();
  if (!playMode()) return;
  // Both explicit confirmation and the already-reviewed route reach here.
  checkSolveReady(state.puzzle);
  confirmTranscription();
  return action === "hint" ? hintPlay() : checkPlayAnswers();
}
function solveNow() {
  try {
    checkSolveReady(state.puzzle);
  } catch (e) {
    notReady(e);
    return;
  }
  confirmTranscription();
  state.result = null;
  state.solution = 0;
  state.view = "board";
  // Revealing the solution is the end of play mode for this board, and the
  // saved preference must agree or a reload would show the answers again.
  if (playMode()) {
    $("edit-tool").value = "value";
    savePrefs();
  }
  persist();
  render();
  runSolver((r) => {
    state.result = r;
    const doubts = highlightDoubts(r.status);
    render();
    if (r.status === "unique")
      status(
        "Solved · unique solution",
        `Completed and validated in ${r.elapsed.toFixed(2)} seconds. Original clues are preserved.`,
      );
    else if (r.status === "multiple")
      status(
        "More than one solution",
        doubts ? CHECK_MISSED : "Check for a missed clue or an incorrect puzzle type.",
        "warning",
      );
    else if (r.status === "no-solution")
      status(
        "No solution to these clues.",
        (doubts ? CHECK_DOUBTS
          : "Check the transcription, puzzle type and structural clues.") + filledIn(),
        "warning",
      );
    else
      status(
        r.status === "invalid"
          ? "Check the puzzle data."
          : "The solver could not finish.",
        r.message || "Please retry.",
        "error",
      );
    $("status").dataset.result = r.status;
    // Once more, now that the bar has the buttons it keeps: it can have cut the
    // page at its end, where Safari drops the way it was on.
    intoView($("status"), "nearest");
  });
}
$("solve").onclick = () => requestSolve();
$("confirm-solve").onclick = () => {
  const confirmedJob = confirmationJob;
  confirmationJob = null;
  $("confirm-dialog").close();
  if (catchUp() === "taken" || confirmedJob === null || confirmedJob.id !== tasks.id) {
    status(
      "Puzzle changed while confirmation was open.",
      "Check the current clues and choose Solve, Check or Hint again.",
      "warning",
    );
    return;
  }
  try {
    void executeSolverAction(confirmedJob.action);
  } catch (error) {
    fail(error);
  }
};
$("confirm-back").onclick = () => {
  confirmationJob = null;
  $("confirm-dialog").close();
};
$("confirm-dialog").oncancel = () => { confirmationJob = null; };
$("next-solution").onclick = () => {
  if (state.result?.solutions?.length) {
    state.solution = (state.solution + 1) % state.result.solutions.length;
    render();
  }
};
$("clean-view").onclick = () => {
  state.view = "board";
  render();
};
$("photo-view").onclick = () => {
  state.view = "photo";
  render();
};
$("example").onclick = () => {
  try {
    loadPuzzle(
      demo(
        $("puzzle-type").value === "auto" ? "sudoku" : $("puzzle-type").value,
      ),
    );
  } catch (e) {
    fail(e);
  }
};
$("new-board").onclick = () => {
  try {
    const type =
        $("puzzle-type").value === "auto" ? "sudoku" : $("puzzle-type").value,
      n = ["sudoku", "killersudoku"].includes(type)
        ? 9
        : type === "kenken"
          ? 6
          : 5;
    loadPuzzle(makePuzzle(type, n));
  } catch (e) {
    fail(e);
  }
};
$("apply-layout").onclick = () => {
  try {
    const rows = Number($("rows").value),
      cols = Number($("cols").value),
      type =
        $("puzzle-type").value !== "auto"
          ? $("puzzle-type").value
          // Automatic reads a photograph of any size, as a Hidato can have.
          : $("photo-panel").hidden ? state.puzzle.type : "hidato";
    const next = makePuzzle(type, rows, cols);
    // The box fields are hidden for families without boxes; a blank or stale
    // value there must neither fail the layout nor leak into the puzzle.
    if (["sudoku", "killersudoku"].includes(type)) {
      next.boxRows = Number($("box-rows").value);
      next.boxCols = Number($("box-cols").value);
    } else [next.boxRows, next.boxCols] = boxShape(rows);
    checkShape(next);
    // While the crop editor is open these fields speak of its photograph, which
    // Read puzzle reads at this size: another board would close it.
    if (!$("photo-panel").hidden) {
      if (!tasks.busy) status(`The puzzle will be read as ${rows}\u00a0×\u00a0${cols}.`, "Check the corners, then read the puzzle.");
      intoView($("status-place"));
      return;
    }
    if (
      type === state.puzzle.type &&
      rows === state.puzzle.rows &&
      cols === state.puzzle.cols
    ) {
      mutate((draft) => {
        draft.puzzle.boxRows = next.boxRows;
        draft.puzzle.boxCols = next.boxCols;
      });
      toBoard();
    } else if (
      confirm(
        `Changing the board type or dimensions here clears existing clues.${applyType.hidden || rereads($("puzzle-type").value) ? "" : ` “${applyType.textContent}” keeps them.`} Clear this board?`,
      )
    )
      loadPuzzle(next);
  } catch (e) {
    fail(e);
  }
};
function exportFile(value, name) {
  downloadBlob(new Blob([JSON.stringify(value, null, 2)], { type: "application/json" }), name);
}
$("export-json").onclick = () => {
  try { exportFile(createBackup(state, $("edit-tool").value), `gridpuzzle-${state.puzzle.type}-backup.json`); }
  catch (error) { fail(error); }
};
$("export-definition").onclick = () => {
  try { exportFile(puzzleDefinition(state), `gridpuzzle-${state.puzzle.type}.json`); }
  catch (error) { fail(error); }
};
function importPuzzleFile(payload) {
  const session = parsePuzzleFile(payload);
  loadPuzzle(session.puzzle, session);
}
$("save-photo").onclick = () => {
  if (!canOverlay()) {
    status("Read the adjusted crop before exporting an overlay.");
    return;
  }
  drawOverlay();
  // A canvas the browser cannot encode, for lack of memory on a phone as a
  // rule, gives no blob: the tap then says so instead of doing nothing.
  $("solution-photo").toBlob((blob) => {
    if (blob) downloadBlob(blob, "gridpuzzle-solution.png");
    else status(
      "Could not save the overlay.",
      "The browser could not make the picture, usually for lack of memory. Close other tabs or apps and try again.",
      "warning",
    );
  });
};
$("import-json").onclick = () => $("json-file").click();
$("json-file").onchange = async (e) => {
  let id = tasks.id;
  try {
    const file = e.target.files[0];
    if (!file) return;
    // Selecting a file is a new intent even if preflight validation rejects
    // it. Do not let an older read overwrite this attempt's board or error.
    stopTask();
    id = tasks.id;
    if (file.size > 200000)
      throw Error("Puzzle files must be smaller than 200 KB.");
    const text = await file.text();
    if (id === tasks.id) importPuzzleFile(readPuzzleFile(text));
  } catch (error) {
    if (id === tasks.id) fail(error, "Your board is unchanged.");
  } finally {
    e.target.value = "";
  }
};
$("apply-json").onclick = () => {
  // A rejected draft also supersedes pending file/photo reads and solves.
  stopTask();
  try {
    if ($("json-data").value.length > 200000)
      throw Error("Puzzle data is too large.");
    importPuzzleFile(JSON.parse($("json-data").value));
  } catch (e) {
    fail(e);
  }
};

const { stopCamera, taskStopped, boardLoaded } = setupPhotoFlow({
  savePicture: setupCaptureGallery($),
  // The page runs one solver worker. The camera's previews take over an idle
  // or warming one when they will solve; without automatic solving it is
  // released. While Editing is set to Play the camera asks for neither and
  // the worker stays here, alive (photo-flow.js openCamera).
  releaseSolver: (handOff) => {
    const w = worker;
    worker = null;
    state.solverWarm = false;
    if (handOff) return w;
    w?.terminate();
    return null;
  },
  // Closing the camera hands its idle worker back, so Solve after live
  // scanning does not start another.
  adoptSolver: (w) => {
    if (worker) {
      w.terminate();
      return;
    }
    try {
      ownWorker(w).postMessage({ type: "warm" });
    } catch {
      w.terminate();
      worker = null;
      state.solverWarm = false;
    }
  },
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
  getJobId: () => tasks.id,
  setDeadline: (callback, ms) => tasks.setDeadline(callback, ms),
  keepDetail: (detail) => tasks.keep(detail),
});
ignoreDoubleTaps(document);
// The logo is a link to the page itself. Loading that anew takes the photograph,
// the solution and Undo away, so a tap goes to the top instead. (The address
// stays, for a page to which this module did not come.)
document.querySelector(".brand").addEventListener("click", (e) => {
  if (e.ctrlKey || e.metaKey || e.shiftKey) return; // a tab or window of its own
  e.preventDefault();
  intoView(document.body);
});
window.addEventListener("pagehide", () => {
  stopCamera();
  stopTask();
  scanner.cancel();
  if (worker) {
    worker.terminate();
    worker = null;
    state.solverWarm = false;
  }
});
for (const moment of ["visibilitychange", "click", "change"]) document.addEventListener(moment, arrived);
// In the background the photograph's workers go, unless a task still runs: a
// phone that needs memory ends a page the sooner, the more it holds.
document.addEventListener("visibilitychange", () => { if (document.hidden && !tasks.busy) scanner.cancel(); });
for (const moment of ["pageshow", "storage"]) window.addEventListener(moment, arrived);
for (const id of ["cell-dialog", "confirm-dialog"]) $(id).addEventListener("close", arrived);

setupOffline($);
const news = tabs.open();
render();
if (news) status(...TAB_NEWS[news]);
// Over the puzzle of the last visit nobody needs an example.
else if (!clueless(state.puzzle)) sayBoard("Your puzzle is still here.");
$("build-label").textContent = "Browser scanner · __BUILD_ID__";
// Not over a line that the start has already had to say.
if ($("status-text").textContent === "Starting…")
  status("Ready when you are.", "Scan a puzzle, load an example, or tap a cell to enter clues.");
document.body.dataset.ready = "true";
