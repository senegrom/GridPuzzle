// Checks a solution against the puzzle's rules. It shares nothing with the solver, so a fault there
// shows up here. Returns what is wrong, or null.
export function wrong(p, s) {
  const { type, rows: R, cols: C } = p, cells = s.cells;
  const at = (r, c) => cells[r * C + c];
  if (cells.length !== R * C) return "size";
  if (type === "slitherlink") return wrongLoop(p, s);
  for (let i = 0; i < cells.length; i++) {
    if (p.cells[i] !== null && p.cells[i] !== cells[i]) return `clue ${i}`;
    if (p.cells[i] === null && !Number.isInteger(cells[i])) return `blank ${i}`;
  }
  const line = (n, f) => Array.from({ length: n }, (_, i) => f(i));
  const differ = (xs) => { const v = xs.filter((x) => x !== "#"); return new Set(v).size === v.length; };
  if (type === "hidato" || type === "numbrix") {
    const place = new Map();
    cells.forEach((v, i) => { if (v !== "#") place.set(v, i); });
    const n = cells.filter((v) => v !== "#").length;
    for (let v = 1; v <= n; v++) if (!place.has(v)) return `missing ${v}`;
    for (let v = 1; v < n; v++) {
      const a = place.get(v), b = place.get(v + 1);
      const dr = Math.abs(Math.floor(a / C) - Math.floor(b / C)), dc = Math.abs((a % C) - (b % C));
      if (type === "hidato" ? Math.max(dr, dc) !== 1 : dr + dc !== 1) return `step ${v}`;
    }
    return null;
  }
  if (type === "kakuro") {
    for (const clue of p.clues) for (const [way, dr, dc] of [["across", 0, 1], ["down", 1, 0]]) {
      if (clue[way] == null) continue;
      const run = [];
      for (let r = Math.floor(clue.cell / C) + dr, c = (clue.cell % C) + dc; r < R && c < C && at(r, c) !== "#"; r += dr, c += dc) run.push(at(r, c));
      if (!differ(run) || run.some((v) => v < 1 || v > 9) || run.reduce((a, b) => a + b, 0) !== clue[way]) return `run ${clue.cell} ${way}`;
    }
    return null;
  }
  const n = R;
  if (cells.some((v) => v !== "#" && (v < 1 || v > n))) return "range";
  for (let i = 0; i < n; i++) if (!differ(line(n, (k) => at(i, k))) || !differ(line(n, (k) => at(k, i)))) return `line ${i}`;
  if (type === "sudoku" || type === "killersudoku") {
    const br = p.boxRows ?? 3, bc = p.boxCols ?? 3;
    for (let r = 0; r < n; r += br) for (let c = 0; c < n; c += bc)
      if (!differ(line(n, (k) => at(r + Math.floor(k / bc), c + (k % bc))))) return `box ${r} ${c}`;
  }
  if (type === "diagonallatinsquare" && (!differ(line(n, (k) => at(k, k))) || !differ(line(n, (k) => at(k, n - 1 - k))))) return "diagonal";
  if (type === "pandiagonallatinsquare") for (let i = 0; i < n; i++)
    if (!differ(line(n, (k) => at(k, (k + i) % n))) || !differ(line(n, (k) => at(k, (i - k + n) % n)))) return `diagonal ${i}`;
  for (const cage of p.cages ?? []) {
    const v = cage.cells.map((i) => cells[i]), op = cage.op ?? "+";
    if (type === "killersudoku" && !differ(v)) return "cage repeats";
    const ok = op === "+" || op === "=" ? v.reduce((a, b) => a + b, 0) === cage.target
      : op === "*" ? v.reduce((a, b) => a * b, 1) === cage.target
      : op === "-" ? Math.abs(v[0] - v[1]) === cage.target
      : Math.max(...v) === cage.target * Math.min(...v);
    if (!ok) return `cage ${cage.cells}`;
  }
  for (const { less, greater } of p.inequalities ?? []) if (!(cells[less] < cells[greater])) return `sign ${less}<${greater}`;
  if (type === "str8ts") {
    const black = new Set(p.black ?? []);
    for (const down of [false, true]) for (let i = 0; i < n; i++) {
      let street = [];
      for (let k = 0; k <= n; k++) {
        const cell = down ? k * n + i : i * n + k;
        if (k < n && !black.has(cell)) { street.push(cells[cell]); continue; }
        if (street.length && Math.max(...street) - Math.min(...street) !== street.length - 1) return "street";
        street = [];
      }
    }
  }
  return null;
}

function wrongLoop(p, s) {
  const { rows: R, cols: C } = p, on = new Set(s.edges.map((e) => e.join()));
  if (on.size !== s.edges.length || !on.size) return "edges";
  for (let i = 0; i < p.cells.length; i++) {
    if (p.cells[i] !== s.cells[i]) return `clue ${i}`;
    const r = Math.floor(i / C), c = i % C;
    const count = [["H", r, c], ["H", r + 1, c], ["V", r, c], ["V", r, c + 1]].filter((e) => on.has(e.join())).length;
    if (p.cells[i] !== null && count !== p.cells[i]) return `count ${i}`;
  }
  const next = new Map();
  for (const [way, r, c] of s.edges) {
    const a = `${r},${c}`, b = way === "H" ? `${r},${c + 1}` : `${r + 1},${c}`;
    if (r > R || c > C || (way === "H" ? c >= C : r >= R)) return "off the board";
    for (const [x, y] of [[a, b], [b, a]]) next.set(x, [...(next.get(x) ?? []), y]);
  }
  for (const [, to] of next) if (to.length !== 2) return "branch";
  const start = next.keys().next().value;
  let before = null, here = start, steps = 0;
  do { const [x, y] = next.get(here), to = x === before ? y : x; before = here; here = to; steps++; } while (here !== start);
  return steps === s.edges.length ? null : "several loops";
}
