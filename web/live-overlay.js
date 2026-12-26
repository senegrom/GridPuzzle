import { homography, project, validQuad } from "./geometry.js";
import { blackCells, checkShape, checkSolveReady, conflicts, lacksSum, clueless, CLUELESS } from "./model.js";

export const SCAN_COLOURS = Object.freeze({
  recognised: "#22c55e", uncertain: "#facc15", unknown: "#ef4444", solution: "#3b82f6",
});

// Colour is not the only cue: unread/unfilled cells use '?', uncertain values
// carry '?', and solver entries are never allowed to replace printed evidence.
export function overlayCells(found, result = null) {
  if (!found?.puzzle) return [];
  const p = found.puzzle;
  checkShape(p);
  const cellUncertain = new Set(found.cellUncertain ?? found.uncertain ?? []);
  const uncertain = new Set([...cellUncertain,
    ...(found.cageUncertain ?? []), ...conflicts(p)]);
  const marked = new Set(found.markedCells ?? []);
  const solution = result?.status === "unique" && result.complete === true
    && result.solutions?.[0]?.cells?.length === p.cells.length ? result.solutions[0].cells : null;
  const black = new Set(p.black ?? []);
  return p.cells.flatMap((value, cell) => {
    if (value === "#") return marked.has(cell) ? [{ cell, value: "?", kind: "unknown" }] : [];
    if (Number.isInteger(value)) return [{ cell, value,
      kind: uncertain.has(cell) ? "uncertain" : "recognised" }];
    if (black.has(cell)) return [];
    // A missed printed clue is not an empty answer slot.
    if (marked.has(cell) || (!Array.isArray(found.markedCells) && cellUncertain.has(cell))) return [{ cell, value: "?", kind: "unknown" }];
    if (Number.isInteger(solution?.[cell])) return [{ cell, value: solution[cell], kind: "solution" }];
    return []; // An empty answer slot is not a failed printed clue.
  });
}
// The counts that the legend and the accessible names give of a reading: its
// cells as the pictures colour them, and the clues that stand in no cell of
// their own.
export function readingCounts(found, result = null) {
  const counts = { recognised: 0, uncertain: 0, unknown: 0, solution: 0 };
  for (const { kind } of overlayCells(found, result)) counts[kind]++;
  for (const cage of found?.puzzle?.cages ?? []) counts[cage.target == null ? "unknown" : "recognised"]++;
  // A Kakuro's sums stand in black cells, which the pictures leave alone.
  if (found?.puzzle?.type === "kakuro")
    for (const cell of blackCells(found.puzzle)) for (const direction of ["across", "down"])
      if (found.puzzle.clues.some((clue) => clue.cell === cell && clue[direction] != null)) counts.recognised++;
      else if (lacksSum(found.puzzle, cell, direction)) counts.unknown++;
  // A Slitherlink's solution is its loop, drawn edge by edge.
  counts.solution += result?.solutions?.[0]?.edges?.length ?? 0;
  return counts;
}

// Why a reading cannot carry a solution preview yet, or null when it can. The
// message names the actual obstacle instead of blaming red cells for everything.
// The live video shows no clue digits, so the cells meant are named by the
// legend entry that counts them, not by a colour on screen.
const UNREAD = "Some printed marks could not be read (unread clue ? in the legend). Move closer for a clearer read.";
// The blocker for readings that break the rules (live-session.js names a box
// layout guessed from the grid's size, in which they may only seem to).
export const CONFLICTING = "Conflicting readings (uncertain ? in the legend) must be corrected before a solution can be shown.";
export function previewBlocker(found) {
  try {
    const p = found.puzzle, cages = p.cages ?? [], unread = cages.filter((cage) => cage.target == null).length;
    if (unread) return `${unread} of ${cages.length} cage clues could not be read. Move closer, or save the picture and fill ${unread === 1 ? "it" : "them"} in.`;
    // Not one clue on a grid that was sharp enough to be read: the type or the
    // print is the cause, and no other distance helps.
    if (clueless(p)) return `${CLUELESS} ${found.cageLike ? "This looks like a cage puzzle: close the camera and set KenKen or Killer Sudoku."
      : "Close the camera and check the puzzle type, or save the picture and enter the clues."}`;
    checkSolveReady(p);
    if (conflicts(p).size) return CONFLICTING;
    const marked = new Set(found.markedCells ?? []);
    for (const cell of Array.isArray(found.markedCells) ? [] : found.cellUncertain ?? found.uncertain ?? [])
      if (p.cells[cell] === null) return UNREAD;
    for (const cell of marked) if (!Number.isInteger(p.cells[cell])) return UNREAD;
    return null;
  } catch (error) {
    return `${error?.message || "The readings are incomplete."} Check the readings and the puzzle type.`;
  }
}

// The grid outline: over live video the latest verified proof's, in the frozen
// and captured pictures their reading's. White and `line` wide, by default two
// pixels or a 500th of the frame's `width`; a dark `halo` that wide on either
// side keeps it visible on white paper.
export function drawGuide(ctx, corners, width, { line = Math.max(2, width / 500), halo = 0 } = {}) {
  ctx.beginPath(); corners.forEach((p, i) => i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)); ctx.closePath();
  if (halo > 0) { ctx.strokeStyle = "#101820b3"; ctx.lineWidth = line + 2 * halo; ctx.stroke(); }
  ctx.strokeStyle = "#ffffff"; ctx.lineWidth = line; ctx.stroke();
}

// The bar of a frozen or captured picture, kept in the saved PNG: PREVIEW and
// the meaning of the colours. Live video gets none.
export function drawPreviewBar(ctx, width, height) {
  const font = Math.max(13, Math.round(width / 55)), bar = font * 2.1;
  ctx.fillStyle = "#101820e8"; ctx.fillRect(0, height - bar, width, bar);
  ctx.font = `600 ${font}px system-ui, sans-serif`; ctx.textBaseline = "middle";
  ctx.fillStyle = "#fff"; ctx.fillText("PREVIEW", font * .6, height - bar / 2);
  const labels = [["recognised", "Read"], ["uncertain", "Check ?"], ["unknown", "Unread ?"], ["solution", "Solution"]];
  labels.forEach(([kind, label], i) => { ctx.fillStyle = SCAN_COLOURS[kind]; ctx.fillText(label, width * (.18 + i * .205), height - bar / 2); });
}

export function drawLiveOverlay(ctx, width, height, corners, found, result = null) {
  if (!validQuad(corners, width, height) || !found?.puzzle) return;
  const { rows, cols } = found.puzzle, m = homography(corners);
  // Classify before touching the context state: a rejected puzzle shape must
  // not leave an unbalanced save() behind.
  const items = overlayCells(found, result);
  ctx.save();
  ctx.textAlign = "center"; ctx.textBaseline = "middle";
  ctx.lineJoin = "round";
  for (const item of items) {
    const r = Math.floor(item.cell / cols), c = item.cell % cols;
    const a = project(m, (c + .5) / cols, (r + .5) / rows);
    const left = project(m, c / cols, (r + .5) / rows);
    const right = project(m, (c + 1) / cols, (r + .5) / rows);
    const top = project(m, (c + .5) / cols, r / rows);
    const bottom = project(m, (c + .5) / cols, (r + 1) / rows);
    const cw = Math.hypot(right.x - left.x, right.y - left.y), ch = Math.hypot(bottom.x - top.x, bottom.y - top.y);
    const text = String(item.value) + (item.kind === "uncertain" ? "?" : "");
    const size = Math.max(8, Math.min(ch * .54, cw * .83 / Math.max(1, text.length * .62)));
    ctx.save(); ctx.translate(a.x, a.y); ctx.rotate(Math.atan2(right.y - left.y, right.x - left.x));
    // A dark backing makes all four requested colours legible on white paper
    // and on black Str8ts clues, including in the saved PNG.
    ctx.font = `700 ${size}px system-ui, sans-serif`;
    ctx.fillStyle = "#101820df"; ctx.fillRect(-cw * .43, -ch * .34, cw * .86, ch * .68);
    ctx.fillStyle = SCAN_COLOURS[item.kind]; ctx.fillText(text, 0, 0);
    ctx.restore();
  }
  for (const [o, r, c] of result?.status === "unique" && result.complete ? result.solutions?.[0]?.edges ?? [] : []) {
    const a = project(m, c / cols, r / rows), b = project(m, (c + (o === "H" ? 1 : 0)) / cols, (r + (o === "V" ? 1 : 0)) / rows);
    ctx.strokeStyle = SCAN_COLOURS.solution; ctx.lineWidth = Math.max(3, width / cols * .06);
    ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
  }
  ctx.restore();
}
