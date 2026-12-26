export const TYPES = Object.freeze({
  sudoku: "Sudoku",
  killersudoku: "Killer Sudoku",
  futoshiki: "Futoshiki",
  kenken: "KenKen",
  latinsquare: "Latin square",
  diagonallatinsquare: "Diagonal Latin square",
  pandiagonallatinsquare: "Pandiagonal Latin square",
  hidato: "Hidato",
  numbrix: "Numbrix",
  kakuro: "Kakuro",
  slitherlink: "Slitherlink",
  str8ts: "Str8ts",
});
export const clone = (value) => JSON.parse(JSON.stringify(value));
export const isCage = (type) => ["killersudoku", "kenken"].includes(type);
// Types whose pages are printed with the same marks: a Latin square with a
// Sudoku's digits, a Numbrix with a Hidato's numbers, a KenKen with a Killer's
// cages.
const MARKS = { latinsquare: "sudoku", diagonallatinsquare: "sudoku", pandiagonallatinsquare: "sudoku", numbrix: "hidato", kenken: "killersudoku" };
export const sameMarks = (a, b) => (MARKS[a] ?? a) === (MARKS[b] ?? b);
// The grid that a type needs and this size is not, or null where it fits.
export function sizeNeeded(type, rows, cols) {
  if (rows !== cols && !["hidato", "numbrix", "kakuro", "slitherlink"].includes(type)) return "a square grid";
  return type === "str8ts" && (rows < 2 || rows > 9) ? "a grid from 2 × 2 to 9 × 9" : null;
}
const sizeError = (type, rows, cols) => {
  const needed = sizeNeeded(type, rows, cols);
  return needed && `A ${TYPES[type]} needs ${needed}, not ${rows}\u00a0×\u00a0${cols}.`;
};
function dimension(n) {
  if (!Number.isInteger(n) || n < 1 || n > 25)
    throw Error("Board dimensions must be whole numbers from 1 to 25.");
  return n;
}
// A board's black cells, in order.
export const blackCells = (p) => p.type === "str8ts" ? [...(p.black ?? [])].sort((a, b) => a - b) : p.cells.flatMap((value, i) => (value === "#" ? [i] : []));
export function boxShape(n) {
  dimension(n);
  let r = Math.floor(Math.sqrt(n));
  while (n % r) r--;
  return [r, n / r];
}
export function makePuzzle(type = "sudoku", rows = 9, cols = rows) {
  dimension(rows);
  dimension(cols);
  if (!Object.hasOwn(TYPES, type))
    throw Error("Choose a supported puzzle type.");
  const [boxRows, boxCols] = boxShape(rows);
  return {
    version: 1,
    type,
    rows,
    cols,
    boxRows,
    boxCols,
    cells: Array(rows * cols).fill(null),
    cages: [],
    inequalities: [],
    clues: [],
    black: [],
  };
}
function adjacent(a,b,cols){
  return Math.abs(Math.floor(a/cols)-Math.floor(b/cols))+Math.abs((a%cols)-(b%cols))===1;
}
export function moveIndex(index, key, rows, cols) {
  let r = Math.floor(index / cols),
    c = index % cols;
  if (key === "ArrowLeft") c = Math.max(0, c - 1);
  else if (key === "ArrowRight") c = Math.min(cols - 1, c + 1);
  else if (key === "ArrowUp") r = Math.max(0, r - 1);
  else if (key === "ArrowDown") r = Math.min(rows - 1, r + 1);
  else return index;
  return r * cols + c;
}
export function hasCageRemoval(p, cells) {
  const selected = new Set(cells);
  return (
    selected.size > 0 &&
    Boolean(p?.cages?.some((cage) => cage.cells?.some((i) => selected.has(i))))
  );
}
export function hasInequalityRemoval(p, cells) {
  const selected = new Set(cells);
  return (
    selected.size === 2 &&
    Boolean(
      p?.inequalities?.some(
        (q) => selected.has(q.less) && selected.has(q.greater),
      ),
    )
  );
}
export function checkShape(p) {
  if (
    !p ||
    typeof p !== "object" ||
    Array.isArray(p) ||
    !Object.hasOwn(TYPES, p.type)
  )
    throw Error("Choose a supported puzzle type.");
  for (const k of ["rows", "cols"])
    if (!Number.isInteger(p[k]) || p[k] < 1 || p[k] > 25)
      throw Error("Board dimensions must be whole numbers from 1 to 25.");
  if (!Array.isArray(p.cells) || p.cells.length !== p.rows * p.cols)
    throw Error("The number of cells does not match the board dimensions.");
  const size = sizeError(p.type, p.rows, p.cols);
  if (size) throw Error(size);
  const allowed = new Set([
    "version", "type", "rows", "cols", "boxRows", "boxCols",
    "cells", "cages", "inequalities", "clues", "black",
  ]);
  for (const key of Object.keys(p))
    if (!allowed.has(key)) throw Error(`Unsupported puzzle field: ${key}`);
  if (p.version !== undefined && p.version !== 1)
    throw Error("Unsupported puzzle format version.");
  const blackValues = p.black === undefined ? [] : p.black;
  if (!Array.isArray(blackValues))
    throw Error("Invalid black-cell metadata.");
  const black = new Set(blackValues);
  if (black.size !== blackValues.length || [...black].some((i) => !Number.isInteger(i) || i < 0 || i >= p.cells.length))
    throw Error("Invalid black-cell metadata.");
  if (p.type !== "str8ts" && black.size)
    throw Error("Black-cell metadata is only supported for Str8ts.");
  // Name the actual problem for a Str8ts # outside the black list before the
  // generic range check would report it as an out-of-range value.
  if (p.type === "str8ts")
    p.cells.forEach((v, i) => { if (v === "#" && !black.has(i)) throw Error("Every # Str8ts cell must be listed as black."); });
  const maximum = maxValue(p);
  p.cells.forEach((v, i) => {
    if (v === null) return;
    if (v === "#" && (["hidato", "kakuro"].includes(p.type) || (p.type === "str8ts" && black.has(i)))) return;
    if (
      !Number.isInteger(v) ||
      v < (p.type === "slitherlink" ? 0 : 1) ||
      v > maximum
    )
      throw Error(`Cell ${i + 1} is outside the allowed range.`);
  });
  if (p.type === "str8ts") {
    for (const i of black) if (p.cells[i] === null) throw Error("A Str8ts black cell must contain # or a numbered clue.");
  }
  for (const key of ["boxRows", "boxCols"])
    if (p[key] !== undefined) dimension(p[key]);
  if (["sudoku", "killersudoku"].includes(p.type)) {
    const br = p.boxRows ?? 3, bc = p.boxCols ?? 3;
    if (br * bc !== p.rows || p.rows % br || p.cols % bc)
      throw Error("Box dimensions must tile the board and contain one of each value.");
  }
  for (const key of ["cages", "inequalities", "clues"]) {
    const limit = (key === "inequalities" ? 2 : 1) * p.cells.length;
    if (p[key] !== undefined && (!Array.isArray(p[key]) || p[key].length > limit))
      throw Error(`Invalid ${key}.`);
  }
  if ((p.cages || []).length && !isCage(p.type))
    throw Error("Cages require Killer Sudoku or KenKen.");
  if ((p.inequalities || []).length && p.type !== "futoshiki")
    throw Error("Inequalities require Futoshiki.");
  if ((p.clues || []).length && p.type !== "kakuro")
    throw Error("Across/down clues require Kakuro.");
  const object = (value, allowedFields, name) => {
    if (!value || typeof value !== "object" || Array.isArray(value) || Object.keys(value).some((k) => !allowedFields.includes(k)))
      throw Error(`Invalid ${name} fields.`);
  };
  const index = (i) => Number.isInteger(i) && i >= 0 && i < p.cells.length;
  const covered = new Set();
  for (const cage of p.cages || []) {
    object(cage, ["cells", "target", "op"], "cage");
    if (!Array.isArray(cage.cells) || !cage.cells.length || cage.cells.length > p.cells.length || cage.cells.some((i) => !index(i)) || new Set(cage.cells).size !== cage.cells.length)
      throw Error("Invalid cage cells.");
    if (cage.cells.some(i=>covered.has(i))) throw Error("Cages may not overlap.");
    cage.cells.forEach(i=>covered.add(i));
    const area=new Set(cage.cells), reached=new Set([cage.cells[0]]), pending=[cage.cells[0]];
    while(pending.length){const at=pending.pop();for(const other of area)if(!reached.has(other)&&adjacent(at,other,p.cols)){reached.add(other);pending.push(other);}}
    if(reached.size!==area.size) throw Error("Cage cells must be orthogonally connected.");
    if (cage.target != null && (!Number.isSafeInteger(cage.target) || cage.target < 1 || cage.target > 1e12))
      throw Error("Invalid cage target.");
    const op=cage.op === undefined ? "+" : cage.op;
    if (!["+", "-", "*", "/", "="].includes(op)) throw Error("Invalid cage operator.");
    if(p.type==="killersudoku"&&op!=="+") throw Error("Killer Sudoku cages must be sums.");
    if(["-","/"].includes(op)&&cage.cells.length!==2) throw Error("Difference and division cages require exactly two cells.");
    if(op==="="&&cage.cells.length!==1) throw Error("A = cage must contain exactly one cell.");
  }
  for (const q of p.inequalities || []) {
    object(q, ["less", "greater"], "inequality");
    if (!index(q.less) || !index(q.greater) || !adjacent(q.less,q.greater,p.cols))
      throw Error("Inequality cells must share a side.");
  }
  const clueCells = new Set();
  for (const q of p.clues || []) {
    object(q, ["cell", "across", "down"], "Kakuro clue");
    if (!index(q.cell) || p.cells[q.cell] !== "#" || clueCells.has(q.cell))
      throw Error("Each Kakuro clue needs a distinct blocked cell.");
    if(q.across==null&&q.down==null) throw Error("A Kakuro clue needs an across or down target.");
    clueCells.add(q.cell);
    for (const direction of ["across", "down"])
      if (q[direction] != null && (!Number.isInteger(q[direction]) || q[direction] < 1 || q[direction] > 45))
        throw Error("Kakuro targets must be from 1 to 45.");
  }
  return p;
}
export function normalizePuzzle(p) {
  // Validate first: never repair invalid Sudoku rules supplied by an import.
  checkShape(p);
  // Match checkShape's defaults when a valid boxed puzzle supplies only one
  // dimension; changing that shape would change its Sudoku rules.
  let boxRows = p.boxRows ?? 3, boxCols = p.boxCols ?? 3;
  // Box metadata on other families can be absent, or contain the old 3x3
  // defaults from an autosave. Keep valid explicit shapes for a later type
  // change; otherwise use a shape compatible with the board dimensions.
  if (boxRows * boxCols !== p.rows || p.rows % boxRows || p.cols % boxCols)
    [boxRows, boxCols] = boxShape(p.rows);
  return {
    ...clone(p),
    boxRows,
    boxCols,
    cages: clone(p.cages || []),
    inequalities: clone(p.inequalities || []),
    clues: clone(p.clues || []),
    black: clone(p.black || []),
  };
}
// Pending black-cell OCR evidence is separate from the strict puzzle contract.
// Rebuild bounded data-only entries; never overwrite a manually edited cell.
export function fitBlackReadings(p, readings) {
  if (!["hidato", "kakuro"].includes(p.type) || !Array.isArray(readings)) return [];
  const seen = new Set(), fitted = [];
  for (const entry of readings.slice(0, p.cells.length)) {
    const cell = entry?.cell, value = entry?.value;
    if (!Number.isInteger(cell) || cell < 0 || cell >= p.cells.length ||
        p.cells[cell] !== "#" || seen.has(cell) ||
        !Number.isInteger(value) || value < 1 || value > 999) continue;
    seen.add(cell);
    fitted.push({ cell, value });
  }
  return fitted;
}

// Explicit editor action, not import normalization: preserve clues and reject
// incompatible structures instead of silently dropping them. A refusal names
// the way out: a photograph, since this board has none that app.js could read
// again.
export function changePuzzleType(p, type, blackReadings = []) {
  checkShape(p);
  if (!Object.hasOwn(TYPES, type))
    throw Error("Select an explicit puzzle type.");
  const again = `Choose a photo of it to read it as ${TYPES[type]}`,
    place = (i) => `row ${Math.floor(i / p.cols) + 1}, column ${i % p.cols + 1}`,
    foreign = [["cages", p.cages, isCage(type)], ["inequality signs", p.inequalities, type === "futoshiki"],
      ["sums", p.clues, type === "kakuro"], ["black cells", p.black, type === "str8ts"]]
      .find(([, clues, kept]) => clues?.length && !kept);
  if (foreign)
    throw Error(`This board has structural clues for a different puzzle type (${foreign[0]}). ${again}, or start a blank board.`);
  if (type === "killersudoku" && (p.cages || []).some((c) => c.op && c.op !== "+"))
    throw Error(
      "Killer Sudoku cages must be sums. Correct the operators before changing the type.",
    );
  // A grid that the type cannot take at all gets that reason: reading it again
  // would not help.
  const size = sizeError(type, p.rows, p.cols);
  if (size) throw Error(`${size} Choose another type, or start a blank board.`);
  const blocked = p.cells.flatMap((value, i) => (value === "#" ? [i] : []));
  if (blocked.length && !["hidato", "kakuro", "str8ts"].includes(type))
    throw Error(`${TYPES[type]} has no black cells, and this board has ${blocked.length} (the first in ${place(blocked[0])}). ${again}, or clear them first.`);
  const next = clone(p);
  if (type === "str8ts" && p.type !== "str8ts")
    // Automatic recognition can propose Hidato for a Str8ts board without
    // numbered black clues. Its # cells already locate the black separators.
    next.black = next.cells.flatMap((value, i) => value === "#" ? [i] : []);
  if (type === "str8ts" && p.type !== "str8ts")
    for (const { cell, value } of fitBlackReadings(p, blackReadings))
      if (value <= p.rows) next.cells[cell] = value;
  next.type = type;
  const [low, high] = [type === "slitherlink" ? 0 : 1, maxValue(next)],
    outside = next.cells.findIndex((n) => Number.isInteger(n) && (n < low || n > high));
  if (outside >= 0)
    throw Error(`The ${next.cells[outside]} in ${place(outside)} is outside the allowed range of a ${TYPES[type]} (${low} to ${high}). ${again}, or correct it first.`);
  checkShape(next);
  return next;
}
export function maxValue(p) {
  return p.type === "slitherlink"
    ? 4
    : ["hidato", "numbrix"].includes(p.type)
      ? p.cells.filter((v) => v !== "#").length
      : p.type === "kakuro"
        ? 9
        : p.rows;
}
// Play mode: the user fills blank cells with answers that never enter the
// puzzle data. Families whose solution is not a digit per cell are excluded.
export const playable = (p) => p.type !== "slitherlink";
export function isPlayableCell(p, i) {
  return (
    playable(p) &&
    p.cells[i] === null &&
    !(p.type === "str8ts" && (p.black || []).includes(i))
  );
}
// Answers are kept only where they are still meaningful: a blank, playable
// cell and a value inside the family's range. Everything else becomes null.
export function fitPlay(p, play) {
  const max = maxValue(p);
  return p.cells.map((_, i) =>
    Array.isArray(play) &&
    isPlayableCell(p, i) &&
    Number.isInteger(play[i]) &&
    play[i] >= 1 &&
    play[i] <= max
      ? play[i]
      : null,
  );
}
function mergePlay(p, play) {
  const merged = clone(p);
  merged.cells = p.cells.map((v, i) =>
    v === null && Number.isInteger(play[i]) ? play[i] : v,
  );
  return merged;
}
export function playConflicts(p, play) {
  if (!playable(p) || !play.some(Number.isInteger)) return new Set();
  return conflicts(mergePlay(p, play));
}
export function checkPlay(p, play, solution) {
  const correct = [],
    wrong = [],
    remaining = [];
  p.cells.forEach((_, i) => {
    if (!isPlayableCell(p, i)) return;
    if (!Number.isInteger(play[i])) remaining.push(i);
    else if (play[i] === solution[i]) correct.push(i);
    else wrong.push(i);
  });
  return { correct, wrong, remaining };
}
// The first cell in reading order whose answer is missing or wrong.
export function nextHint(p, play, solution) {
  for (let i = 0; i < p.cells.length; i++)
    if (
      isPlayableCell(p, i) &&
      Number.isInteger(solution[i]) &&
      play[i] !== solution[i]
    )
      return { cell: i, value: solution[i] };
  return null;
}
// The editor allows useful incomplete states; Solve needs the structure the
// Python adapter will demand, reported here with a local message before the
// interpreter loads.
export function checkSolveReady(p) {
  checkShape(p);
  // Fully blocked drafts can still be edited, but the native constructors
  // require a playable cell. Numbered Str8ts separators are not white cells.
  if (p.type === "str8ts" && (p.black || []).length === p.cells.length)
    throw Error("Str8ts needs at least one white cell before solving.");
  if (p.type === "hidato" && p.cells.every((value) => value === "#"))
    throw Error("Hidato needs at least one playable cell before solving.");
  if (["hidato", "numbrix"].includes(p.type)) {
    const givens = p.cells.filter(Number.isInteger);
    if (new Set(givens).size !== givens.length)
      throw Error(`${TYPES[p.type]} clues must not repeat a number before solving.`);
  }
  if (isCage(p.type)) {
    const covered = new Set();
    for (const cage of p.cages || []) {
      if (cage.target == null)
        throw Error("Every cage needs a target before solving.");
      for (const i of cage.cells) covered.add(i);
    }
    if (covered.size !== p.cells.length)
      throw Error(
        `Cages must cover every cell before solving; ${p.cells.length - covered.size} cells still need a cage.`,
      );
  }
  if (p.type === "kakuro") {
    const white = new Set(
      p.cells.flatMap((value, i) => (value === "#" ? [] : [i])),
    );
    if (!white.size) throw Error("Kakuro needs at least one white cell.");
    const coverage = new Map(
      [...white].map((i) => [i, { across: 0, down: 0 }]),
    );
    for (const clue of p.clues || []) {
      const r = Math.floor(clue.cell / p.cols),
        c = clue.cell % p.cols;
      for (const [direction, dr, dc] of [
        ["across", 0, 1],
        ["down", 1, 0],
      ]) {
        if (clue[direction] == null) continue;
        const run = [];
        for (
          let rr = r + dr, cc = c + dc;
          rr >= 0 &&
          rr < p.rows &&
          cc >= 0 &&
          cc < p.cols &&
          white.has(rr * p.cols + cc);
          rr += dr, cc += dc
        )
          run.push(rr * p.cols + cc);
        if (run.length < 2 || run.length > 9)
          throw Error(
            `Each Kakuro ${direction} clue must start a run of 2 to 9 white cells.`,
          );
        for (const i of run) coverage.get(i)[direction]++;
      }
    }
    const incomplete = [...coverage.values()].filter(
      (count) => count.across !== 1 || count.down !== 1,
    ).length;
    if (incomplete)
      throw Error(
        `Every Kakuro white cell needs exactly one across and one down run; ${incomplete} cells are incomplete.`,
      );
  }
  return p;
}
export function conflicts(p) {
  checkShape(p);
  const bad = new Set();
  const unique = (indices) => {
    const seen = new Map();
    for (const i of indices) {
      const v = p.cells[i];
      if (!Number.isInteger(v)) continue;
      if (seen.has(v)) { bad.add(i); bad.add(seen.get(v)); }
      else seen.set(v, i);
    }
  };
  const all = Array.from({ length: p.cells.length }, (_, i) => i);
  if (["hidato", "numbrix"].includes(p.type)) unique(all);
  else if (!["kakuro", "slitherlink"].includes(p.type)) {
    for (let r = 0; r < p.rows; r++) unique(all.filter((i) => Math.floor(i / p.cols) === r));
    for (let c = 0; c < p.cols; c++) unique(all.filter((i) => i % p.cols === c));
    if (["sudoku", "killersudoku"].includes(p.type)) {
      const br = p.boxRows === undefined ? 3 : p.boxRows, bc = p.boxCols === undefined ? 3 : p.boxCols;
      for (let r = 0; r < p.rows; r += br) for (let c = 0; c < p.cols; c += bc)
        unique(all.filter((i) => Math.floor(i / p.cols) >= r && Math.floor(i / p.cols) < r + br && i % p.cols >= c && i % p.cols < c + bc));
    }
    if (["diagonallatinsquare", "pandiagonallatinsquare"].includes(p.type)) {
      const offsets = p.type === "pandiagonallatinsquare" ? Array.from({ length: p.rows }, (_, i) => i) : [0];
      for (const k of offsets) {
        unique(all.filter((i) => i % p.cols === (Math.floor(i / p.cols) + k) % p.cols));
        unique(all.filter((i) => i % p.cols === (p.cols - 1 - Math.floor(i / p.cols) + k) % p.cols));
      }
    }
  }
  // Local arithmetic feedback only: these necessary conditions do not solve
  // the board, guess a clue, or change the native solver's interpretation.
  const sumImpossible = (cells, target, distinct, limit) => {
    const values = cells.map(i => p.cells[i]).filter(Number.isInteger);
    const remaining = cells.length - values.length;
    const available = Array.from({ length: limit }, (_, i) => i + 1).filter(v => !distinct || !values.includes(v));
    if (distinct && available.length < remaining) return true;
    const total = values.reduce((a, b) => a + b, 0);
    const min = distinct ? available.slice(0, remaining).reduce((a, b) => a + b, 0) : remaining;
    const max = distinct ? (remaining ? available.slice(-remaining).reduce((a, b) => a + b, 0) : 0) : remaining * limit;
    return total + min > target || total + max < target;
  };
  if (p.type === "kakuro") for (const clue of p.clues || []) {
    const row = Math.floor(clue.cell / p.cols), col = clue.cell % p.cols;
    for (const [direction, dr, dc] of [["across", 0, 1], ["down", 1, 0]]) {
      if (clue[direction] == null) continue;
      const cells = [];
      for (let r = row + dr, c = col + dc; r < p.rows && c < p.cols && p.cells[r * p.cols + c] !== "#"; r += dr, c += dc)
        cells.push(r * p.cols + c);
      if (!cells.length) continue; // Incomplete structures remain editable.
      unique(cells);
      if (sumImpossible(cells, clue[direction], true, 9)) cells.forEach(i => bad.add(i));
    }
  }
  if (isCage(p.type)) for (const cage of p.cages || []) {
    const cells = cage.cells, values = cells.map(i => p.cells[i]).filter(Number.isInteger);
    const distinct = p.type === "killersudoku", op = distinct ? "+" : cage.op || "+";
    if (distinct) unique(cells);
    if (cage.target == null) continue;
    let impossible = false;
    if (op === "+") impossible = sumImpossible(cells, cage.target, distinct, p.rows);
    else if (op === "*") {
      const product = values.reduce((n, v) => n * BigInt(v), 1n), target = BigInt(cage.target);
      impossible = product > target || target % product !== 0n ||
        product * BigInt(p.rows) ** BigInt(cells.length - values.length) < target;
      if (values.length === cells.length) impossible ||= product !== target;
    } else if (["-", "/"].includes(op) && values.length) {
      const compatible = (a, b) => op === "-" ? Math.abs(a - b) === cage.target :
        Math.max(a, b) === cage.target * Math.min(a, b);
      impossible = values.length === 2 ? !compatible(values[0], values[1]) :
        !Array.from({ length: p.rows }, (_, i) => i + 1).some(v => compatible(v, values[0]));
    } else if (op === "=" && values.length) impossible = values[0] !== cage.target;
    if (impossible) cells.forEach(i => bad.add(i));
  }
  for (const q of p.inequalities || [])
    if (Number.isInteger(p.cells[q.less]) && Number.isInteger(p.cells[q.greater]) && p.cells[q.less] >= p.cells[q.greater]) { bad.add(q.less); bad.add(q.greater); }
  return bad;
}
export function demo(type = "sudoku") {
  if (type === "sudoku") {
    const p = makePuzzle();
    p.cells = [..."530070000600195000098000060800060003400803001700020006060000280000419005000080079"].map((v) => +v || null);
    return p;
  }
  if (type === "str8ts") { const p = makePuzzle(type, 3); p.black = [4]; p.cells = [1,2,3,2,3,1,3,1,null]; return p; }
  if (type === "slitherlink") { const p = makePuzzle(type, 2); p.cells = [2, 2, 2, 2]; return p; }
  if (type === "kakuro") {
    const p = makePuzzle(type, 3); p.cells = ["#", "#", "#", "#", 1, null, "#", null, null];
    p.clues = [{ cell: 1, down: 4 }, { cell: 2, down: 6 }, { cell: 3, across: 3 }, { cell: 6, across: 7 }]; return p;
  }
  if (["hidato", "numbrix"].includes(type)) { const p = makePuzzle(type, 3); p.cells = [1, null, 3, null, 5, null, 7, null, 9]; return p; }
  const n = type === "pandiagonallatinsquare" ? 5 : 4, p = makePuzzle(type, n);
  const solution = type === "pandiagonallatinsquare"
      ? Array.from({ length: 25 }, (_, i) => ((2 * Math.floor(i / 5) + (i % 5)) % 5) + 1)
      : type === "diagonallatinsquare"
        ? [1,2,3,4,3,4,1,2,4,3,2,1,2,1,4,3]
        : [1,2,3,4,3,4,1,2,2,1,4,3,4,3,2,1];
  p.cells = solution.map((v, i) => (i % n === 0 ? null : v));
  if (isCage(type)) p.cages = Array.from({ length: n }, (_, r) => ({ cells: Array.from({ length: n }, (_, c) => r*n+c), target:(n*(n+1))/2, op:"+" }));
  if (type === "futoshiki") p.inequalities = [{ less: 0, greater: 1 }];
  return p;
}
// Without diagonal steps the numbers of a path alternate like the squares of a
// chessboard: row + column + number has one parity at every clue. Clues on both
// sides of it are a Hidato's, or a Numbrix's that were misread: so at least
// three, and a quarter of all (OCR_QUALITY.md).
const diagonalSteps = (values, cols) => {
  const sides = [0, 0];
  values.forEach((n, i) => { if (Number.isInteger(n)) sides[(Math.floor(i / cols) + (i % cols) + n) % 2]++; });
  return Math.min(...sides) >= 3 && 4 * Math.min(...sides) >= sides[0] + sides[1];
};
// The family that a reading's evidence speaks for. No single mark decides: a
// Sudoku with the player's notes in its cells holds strokes between cells that
// read as signs, digits in the corners that read as cage clues, and now and
// then two digits read as one number. Until December 2026 one such mark was
// enough, and on 78 app screenshots of Sudokus 26 were named right
// (OCR_QUALITY.md, "Shaded cells and the automatic type").
// `signs`: the marks between cells that have a sign's shape, of `signMarks`.
// `uneven`: some cell edges are much thicker than others, as a cage puzzle's
// borders are.
export function classify({ rows, cols, values = [], signs = 0, signMarks = signs, labels = 0, operators = 0, black = 0, blackNumbers = 0, triangles = 0, boxes = false, uneven = false, dots = false }) {
  const digits = values.filter(Number.isInteger), square = rows === cols,
    beyond = digits.filter((n) => n > Math.max(rows, cols)).length,
    // Most numbers of a path are larger than the board's side.
    path = beyond > 0 && beyond * 2 >= digits.length;
  if (black && blackNumbers >= 2 && rows === cols && rows <= 9) return { type:"str8ts", review:true, reason:"Multiple centered digits on black cells suggest Str8ts. Check every black cell and printed digit." };
  if (black && triangles) return { type:"kakuro", review:true, reason:"Cross-sum layout detected. Check black cells and both clue directions." };
  // These two are square. Between a Futoshiki's cells there is hardly anything
  // but its signs, none of its lines is thicker than the others, and its digits
  // fit its side. A cage puzzle has clues in its corners and hardly a digit in
  // its cells.
  if (square && !boxes && !uneven && !path && signs && signMarks - signs <= Math.max(1, 0.1 * signMarks) && signs * 6 > digits.length) return { type:"futoshiki", review:true, reason:"Inequalities detected. Check the direction of every sign." };
  if (square && labels > 1 && labels > digits.length) return { type:operators?"kenken":"killersudoku", review:true, reason:"Cages detected. Check every boundary, target and operator." };
  if (rows === cols && boxes && !black)
    return { type:"sudoku", review:true, reason:"Sudoku box pattern detected. Confirm the type once because faint or cropped clues and extra variant rules may not be visible to automatic recognition." };
  if (black || path)
    return { type:black || diagonalSteps(values, cols) ? "hidato" : "numbrix", review:true, reason:"Number-path layout: confirm Hidato (diagonals allowed) or Numbrix (orthogonal only)." };
  if (dots && values.some(Number.isInteger) && values.filter(Number.isInteger).every((n) => n <= 4))
    return { type:"slitherlink", review:true, reason:"Loop layout suggested. Check the dimensions and clues, including zeroes." };
  return { type:rows===cols?"sudoku":"numbrix", review:true, reason:"The rules are ambiguous from the grid alone. Choose the correct type before solving." };
}
// Whether a page read under a type that was chosen by hand is printed as
// another one (`suggested`: what classify names for the same reading). The app
// then says so, solves nothing by itself and offers Automatic detection, so it
// takes good evidence: three digits at least, read in the cells. A KenKen or a
// Killer has none there, and Automatic hardly ever names these two.
export function misfit(type, suggested, { values = [], signs = 0, labels = 0, black = 0, boxes = false } = {}) {
  const digits = values.filter(Number.isInteger);
  if (type === "auto" || digits.length < 3) return false;
  // A cage puzzle whose cages were not all found puts some of their numbers into
  // cells: hardly one cell in ten, or beside the numbers of three other cages,
  // where another page shows one stray mark at most.
  if (isCage(type) && (labels >= 3 || 10 * digits.length < values.length)) return false;
  // What another page does not have, whatever else was read: a Str8ts's black
  // cells; a Slitherlink, some of which are printed with lines like any grid,
  // without a digit above four; and a path without a number twice, though on a
  // small board most of them are small. A Numbrix has no black cells at all.
  // Three signs between cells without a box's lines are a Futoshiki's, also
  // where more of them were not read than classify allows.
  if (type === "str8ts") return !black;
  if (type === "numbrix" && black) return true;
  if (type === "futoshiki" && signs >= 3 && !boxes) return false;
  if (type === "slitherlink") return 4 * digits.filter((n) => n > 4).length > digits.length;
  if (sameMarks(type, "hidato") && new Set(digits).size === digits.length) return false;
  // A Latin square prints no boxes.
  return !sameMarks(type, suggested) || (boxes && type !== "sudoku" && sameMarks(type, "sudoku"));
}
export const MISFIT = (type) => `This does not look like a ${TYPES[type]}, the puzzle type that is set.`;
export const CAGE_LIKE = "This looks like a cage puzzle. Set KenKen or Killer Sudoku as the puzzle type, then read the photo again.";
// Whether a board holds no clue at all: no digit, sum or sign, and no number on
// any cage. (Black cells and the cages' outlines are none.)
export const clueless = (p) => !p.cells.some(Number.isInteger) && !p.clues?.length && !p.inequalities?.length &&
  !p.cages?.some((cage) => cage.target != null);
export const CLUELESS = "The grid was found, but no clue could be read.";
// What the structural review channel (cageUncertain) asks of the user: cage
// checks in the cage families, inequality signs to confirm or add in Futoshiki.
export function structuralReview(type, count) {
  return type === "futoshiki"
    ? { label: "check sign", message: `${count} cells border an inequality sign to check. Confirm each sign that was read, and add any missing one with Inequality under Editing.` }
    : { label: "check cage", message: `${count} cells need cage review. Choose Cages under Editing to check their boundaries, targets and operators.` };
}
export function nextReviewCell(indices, after = -1) {
  const ordered = [...indices].sort((a, b) => a - b);
  return ordered.find((i) => i > after) ?? ordered[0] ?? null;
}
