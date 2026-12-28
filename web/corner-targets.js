// The two sums a Kakuro page prints in a black cell, white on black: the run
// across above the diagonal from the cell's top left to its bottom right
// corner, the run down below it. The digits stand anywhere on their side, and
// on a photograph the cell itself can be off by a tenth, so the printed
// diagonal is found first and each side is searched up to it, where one fixed
// window for each sum used to be.

// What stands out from a black cell, in levels: the diagonal by `line`, a number
// by `print`, a neighbour's paper by `beside`. Print begins half way (`cut`) from
// the cell's ground to its own level, and at `cap` at the latest.
const BLACK = { line: 30, print: 40, least: 0, beside: 60, cut: 0.5, cap: 135 };
// In a grey cell there is less contrast. There the diagonal's is the measure
// (greyCells): numbers and the grid's lines have half of it at `least`, printer's
// dots less.
const GREY = { line: 12, print: 25, cut: 0.4, cap: 255 };
// How much darker than the cell beside it one must be to count as printed grey:
// 3 %, as the difference of two logarithms.
const DARKER = Math.log(0.97);
// How far the diagonal may lie off the cell's own, in cells.
const DRIFT = 0.22;

// The level that `share` of the counted pixels are at or under.
function percentile(levels, count, share) {
  let level = 0;
  for (let seen = levels[0]; seen < count * share && level < 255; ) seen += levels[++level];
  return level;
}
const median = (list) => {
  const sorted = [...list].sort((a, b) => a - b);
  return (sorted[(sorted.length - 1) >> 1] + sorted[sorted.length >> 1]) / 2;
};
// The connected pieces (8-connected) of a mask, as boxes with their area.
function pieces(mask, w, h) {
  const seen = new Uint8Array(mask.length), stack = [], found = [];
  for (let start = 0; start < mask.length; start++) {
    if (!mask[start] || seen[start]) continue;
    const box = { area: 0, minx: w, miny: h, maxx: -1, maxy: -1 };
    seen[start] = 1;
    stack.push(start);
    while (stack.length) {
      const at = stack.pop(), y = Math.floor(at / w), x = at % w;
      box.area++;
      if (x < box.minx) box.minx = x;
      if (x > box.maxx) box.maxx = x;
      if (y < box.miny) box.miny = y;
      if (y > box.maxy) box.maxy = y;
      for (let yy = Math.max(0, y - 1); yy <= Math.min(h - 1, y + 1); yy++)
        for (let xx = Math.max(0, x - 1); xx <= Math.min(w - 1, x + 1); xx++) {
          const next = yy * w + xx;
          if (mask[next] && !seen[next]) { seen[next] = 1; stack.push(next); }
        }
    }
    found.push(box);
  }
  return found;
}

// The part of the grid that holds a cell, with a margin around it. `u` and `v`
// say where a column and a row lie in the cell, from 0 to 1: `u - v` is zero on
// the cell's own diagonal and positive above it.
function frame(width, height, cell) {
  const { w: cw, h: ch } = cell, margin = 0.06,
    x0 = Math.max(0, Math.round(cell.x - margin * cw)), y0 = Math.max(0, Math.round(cell.y - margin * ch)),
    w = Math.min(width, Math.round(cell.x + (1 + margin) * cw)) - x0, h = Math.min(height, Math.round(cell.y + (1 + margin) * ch)) - y0;
  return { x0, y0, w, h, unit: Math.min(cw, ch),
    u: Float64Array.from({ length: w }, (_, x) => (x0 + x + 0.5 - cell.x) / cw),
    v: Float64Array.from({ length: h }, (_, y) => (y0 + y + 0.5 - cell.y) / ch) };
}
const inside = (at, edge) => at > edge && at < 1 - edge;

// The printed diagonal: of the lines parallel to the cell's own, the one whose
// pixels are the lightest on the average (`peak`: by how much). Null for a blank
// cell. `covered`: the share of the cell that is print, half as light or more.
function diagonal(g, width, { x0, y0, w, h, unit, u, v }, limits = BLACK) {
  const bins = Math.max(8, Math.round(2 * DRIFT * unit)), sums = new Float64Array(bins), counts = new Uint32Array(bins), levels = new Uint32Array(256);
  let count = 0;
  for (let y = 0; y < h; y++) {
    if (!inside(v[y], 0.08)) continue;
    for (let x = 0; x < w; x++) {
      if (!inside(u[x], 0.08)) continue;
      const level = g[(y0 + y) * width + x0 + x], bin = Math.floor(((u[x] - v[y]) / DRIFT + 1) * bins / 2);
      levels[level]++;
      count++;
      if (bin >= 0 && bin < bins) { sums[bin] += level; counts[bin]++; }
    }
  }
  const ground = percentile(levels, count, 0.5);
  if (percentile(levels, count, 0.998) - ground < limits.print) return null;
  const mean = (bin) => sums[bin] / Math.max(1, counts[bin]), place = (bin) => (2 * bin / bins - 1) * DRIFT;
  let best = 0, offset = 0, band = 0.02, line = false;
  for (let bin = 1; bin < bins; bin++) if (mean(bin) > mean(best)) best = bin;
  if (mean(best) - ground >= limits.line) {
    const edge = ground + (mean(best) - ground) * 0.35;
    let from = best, to = best;
    while (from > 0 && mean(from - 1) > edge) from--;
    while (to < bins - 1 && mean(to + 1) > edge) to++;
    // A line is narrow, and light over most of its length. A numeral in the
    // cell's middle, as Str8ts prints them, is light there alone.
    const middle = (place(from) + place(to + 1)) / 2, half = (place(to + 1) - place(from)) / 2;
    if (half <= 0.08) {
      const parts = 10, light = new Float64Array(parts), all = new Uint32Array(parts);
      for (let y = 0; y < h; y++)
        for (let x = 0; x < w; x++) {
          const along = Math.floor(((u[x] + v[y]) / 2 - 0.1) / 0.8 * parts);
          if (along < 0 || along >= parts || Math.abs(u[x] - v[y] - middle) > half) continue;
          light[along] += g[(y0 + y) * width + x0 + x];
          all[along]++;
        }
      line = light.filter((sum, k) => sum / Math.max(1, all[k]) > edge).length >= 0.8 * parts;
    }
    if (line) {
      offset = middle;
      band = half + 1 / unit;
    }
  }
  const peak = mean(best) - ground;
  return { ground, line, offset, band, peak, covered: levels.subarray(Math.ceil(ground + 0.5 * peak)).reduce((sum, some) => sum + some, 0) / count };
}

// `cell`: { x, y, w, h } on the straightened grid `g` (`width` x `height`,
// grey). Returns up to two targets { kind, x, y, w, h, glyphCount, side }: the
// box of a sum's ink, and the side of the diagonal it was found on, from which
// targetPixels takes it. `unsure`: the grid may be no Kakuro, so a cell without
// a light diagonal has sums only if the place of one is clear of print.
export function cornerTargets(g, width, height, cell, { unsure = false } = {}) {
  const at = frame(width, height, cell), { x0, y0, w, h, u, v } = at;
  if (w < 12 || h < 12) return [];
  const found = diagonal(g, width, at);
  if (!found) return []; // A blank black cell.
  if (unsure && !found.line) {
    // None is printed, or a dark one: the two sums stand clear of its place,
    // which a numeral in the cell's middle, as Str8ts prints them, crosses.
    let print = 0, all = 0;
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        if (!inside(v[y], 0.08) || !inside(u[x], 0.08) || Math.abs(u[x] - v[y]) > 0.03) continue;
        all++;
        if (g[(y0 + y) * width + x0 + x] > found.ground + BLACK.print) print++;
      }
    if (print > 0.01 * all) return [];
  }
  return findSums(g, width, cell, at, found);
}

// The number on each side of a cell's diagonal.
function findSums(g, width, cell, { x0, y0, w, h, u, v }, { ground, offset, band }, limits = BLACK) {
  const { w: cw, h: ch } = cell, targets = [], mask = new Uint8Array(w * h), levels = new Uint32Array(256);
  for (const [kind, sign] of [["across", 1], ["down", -1]]) {
    // Each row's pixels on this side of the diagonal: from the first to before
    // the second column.
    const spans = Array.from(v, (at) => {
      let from = 0, to = w;
      if (sign > 0) while (from < w && u[from] - at - offset <= band) from++;
      else while (to > 0 && offset - (u[to - 1] - at) <= band) to--;
      return [from, to];
    });
    // Beside a white cell its paper can show along this side's outer edges, and
    // around a grey cell the grid's lines do: columns and rows light over most of
    // their length are not this cell's.
    const columns = new Uint32Array(w), rows = new Uint32Array(h), lightColumns = new Uint32Array(w), lightRows = new Uint32Array(h);
    for (let y = 0; y < h; y++)
      for (let x = spans[y][0]; x < spans[y][1]; x++) {
        const light = g[(y0 + y) * width + x0 + x] > ground + limits.beside;
        if (inside(v[y], 0.05)) { columns[x]++; if (light) lightColumns[x]++; }
        if (inside(u[x], 0.05)) { rows[y]++; if (light) lightRows[y]++; }
      }
    const neighbour = (light, all, at, length) => all[at] > 0.2 * length && light[at] > 0.6 * all[at];
    let left = 0, right = w, top = 0, bottom = h;
    for (let step = 0; step < 0.25 * w; step++) {
      if (sign > 0 && neighbour(lightColumns, columns, w - 1 - step, h)) right = w - 1 - step;
      if (sign < 0 && neighbour(lightColumns, columns, step, h)) left = step + 1;
    }
    for (let step = 0; step < 0.25 * h; step++) {
      if (sign > 0 && neighbour(lightRows, rows, step, w)) top = step + 1;
      if (sign < 0 && neighbour(lightRows, rows, h - 1 - step, w)) bottom = h - 1 - step;
    }
    // This side's own contrast: white print is grey in a photograph. A single
    // small digit can cover less than 1.5 % of its side.
    levels.fill(0);
    let count = 0;
    for (let y = top; y < bottom; y++) {
      if (!inside(v[y], 0.03)) continue;
      for (let x = Math.max(left, spans[y][0]); x < Math.min(right, spans[y][1]); x++)
        if (inside(u[x], 0.03)) { levels[g[(y0 + y) * width + x0 + x]]++; count++; }
    }
    const paper = percentile(levels, count, 0.5);
    let print = percentile(levels, count, 0.985);
    if (print - paper < limits.print) print = percentile(levels, count, 0.996);
    if (!count || print - paper < limits.print || percentile(levels, count, 0.996) - paper < limits.least) continue;
    const cutoff = Math.min(limits.cap, paper + (print - paper) * limits.cut);
    mask.fill(0);
    for (let y = top; y < bottom; y++)
      for (let x = Math.max(left, spans[y][0]); x < Math.min(right, spans[y][1]); x++)
        if (g[(y0 + y) * width + x0 + x] > cutoff) mask[y * w + x] = 1;
    const glyphs = pieces(mask, w, h).map((p) => ({ ...p, w: p.maxx - p.minx + 1, h: p.maxy - p.miny + 1 })).filter((p) =>
      p.h >= Math.max(4, 0.1 * ch) && p.h <= 0.55 * ch && p.w <= 0.5 * cw && p.area >= Math.max(4, 0.002 * cw * ch) &&
      // What comes in over the edge of the search is a neighbour's, also the
      // strip that its slanted edge leaves beside the columns taken off above.
      p.minx > left && p.miny > top && p.maxx < right - 1 && p.maxy < bottom - 1 &&
      // And what is long and thin is left over from a line, upright or slanted.
      !(p.w < 0.05 * cw && p.h > 0.4 * ch) && !(p.w > 0.08 * cw && p.area < 0.2 * p.w * p.h));
    if (!glyphs.length) continue;
    // The number: the tallest piece, and those beside it on the same line.
    const tallest = glyphs.reduce((a, b) => (b.h > a.h ? b : a)), number = [tallest], rest = new Set(glyphs);
    rest.delete(tallest);
    for (let added = true; added; ) {
      added = false;
      for (const p of rest)
        if (number.some((q) => Math.min(p.maxy, q.maxy) - Math.max(p.miny, q.miny) + 1 >= 0.5 * Math.min(p.h, q.h) &&
          Math.max(p.minx - q.maxx, q.minx - p.maxx) - 1 <= 0.14 * cw)) { number.push(p); rest.delete(p); added = true; }
    }
    const minx = Math.min(...number.map((p) => p.minx)), maxx = Math.max(...number.map((p) => p.maxx)),
      miny = Math.min(...number.map((p) => p.miny)), maxy = Math.max(...number.map((p) => p.maxy));
    if (maxx - minx + 1 > 0.8 * cw || maxy - miny + 1 > 0.6 * ch) continue;
    targets.push({ kind, x: x0 + minx, y: y0 + miny, w: maxx - minx + 1, h: maxy - miny + 1,
      glyphCount: number.filter((p) => p.h >= 0.55 * tallest.h).length,
      side: { x: cell.x, y: cell.y, w: cw, h: ch, sign, offset, band, paper, print,
        left: x0 + left, right: x0 + right, top: y0 + top, bottom: y0 + bottom } });
  }
  return targets;
}

// How far a point lies from the printed diagonal, into its side of the cell.
const beyond = (x, y, side) => side.sign * ((x - side.x) / side.w - (y - side.y) / side.h - side.offset);

// The blocked cells of a Kakuro whose clue cells are not black (`black`: the
// cells that are). Some publishers print them light grey, with dark numbers; and
// white numbers can stand on a mere grey, as on a dim photograph. But every clue
// cell has its diagonal, a line from corner to corner, and beside it numbers with
// their runs to follow. Returns a map from every blocked cell to its sums, [] for
// a blank one, and `unsure`, the cells whose shade is not clear. Null: no such page.
export function greyCells(g, width, height, rows, cols, black, bounds = null) {
  const n = rows * cols, cw = width / cols, ch = height / rows, place = (i) => ({ x: (i % cols) * cw, y: Math.floor(i / cols) * ch, w: cw, h: ch });
  for (const dark of [true, false]) {
    // Dark print is light on the inverted picture.
    const picture = dark ? g.map((level) => 255 - level) : g, lined = new Map();
    for (let i = 0; i < n; i++) {
      if (black[i] && !dark) continue;
      const cell = place(i), at = frame(width, height, cell), found = at.w < 12 || at.h < 12 ? null : diagonal(picture, width, at, GREY);
      if (!found?.line) continue;
      const sums = findSums(picture, width, cell, at, found, { ...GREY, least: found.peak / 2, beside: Math.min(60, found.peak / 2) });
      // Two numbers can cover a third of their cell and more, on a soft picture. What
      // covers as much without a number is the edge of a sharp shadow, or a white
      // circle around one, a print that is not read.
      if (found.covered > 0.3 && !sums.length) continue;
      lined.set(i, dark ? sums.map((sum) => ({ ...sum, invert: false, side: { ...sum.side, paper: 255 - sum.side.paper, print: 255 - sum.side.print } })) : sums);
    }
    if (!enough(lined, rows, cols)) continue;
    const near = neighbours(g, width, rows, cols, (i) => bounds?.[i] ?? place(i)), cells = clueCells(lined, near, rows, cols);
    if (!cells) continue;
    // White numbers can stand in black cells as well. Beside dark ones a black
    // cell is blank, or a white one in a deep shadow.
    if (!dark) black.forEach((is, i) => { if (is) cells.set(i, cornerTargets(g, width, height, place(i))); });
    return { cells, unsure: addBlank(cells, near, rows, cols) };
  }
  return null;
}
// Whether so many cells have a line and a number well off it as on a Kakuro. On a
// Sudoku with marked diagonals the lines lie on the grid's own, and the numbers on
// them.
const enough = (cells, rows, cols) => [...cells].filter(([i, sums]) => i % cols !== Math.floor(i / cols) &&
  sums.some(({ x, y, w, h, side }) => beyond(x + w / 2, y + h / 2, side) >= 0.25)).length >= Math.max(4, 0.06 * rows * cols);
// Which of the cells with a line are clue cells. Null: the page is no Kakuro. After
// each sum comes its run, two cells or more, and none lies along the first row or
// column; and there are sums of both kinds. The digits that a player writes beside
// struck out ones stand anywhere, and so do notes on a Sudoku with many marked
// diagonals. On a Kakuro digits are struck out as well. But those cells are as white
// as the next one, and in most prints a clue cell is darker.
function clueCells(lined, near, rows, cols) {
  const step = (kind) => (kind === "across" ? 1 : cols);
  // The part of the numbers that have room for a run.
  const room = (cells) => {
    const have = [...cells].flatMap(([i, sums]) => sums.map(({ kind }) => {
      const r = Math.floor(i / cols), c = i % cols;
      return (kind === "across" ? r > 0 && c < cols - 2 : c > 0 && r < rows - 2) && !cells.has(i + step(kind)) && !cells.has(i + 2 * step(kind));
    }));
    return have.filter(Boolean).length / have.length;
  };
  if (room(lined) === 1 && new Set([...lined.values()].flat().map(({ kind }) => kind)).size === 2) return lined;
  const grey = new Map([...lined].filter(([i, sums]) => median(sums.flatMap(({ kind }) => near[i].find(({ j }) => j === i + step(kind))?.lighter ?? [])) < DARKER));
  return enough(grey, rows, cols) && room(grey) >= 0.9 ? grey : null;
}
// Light and shadow change the paper more than some print does, but hardly between
// the two sides of a grid line. So each cell is compared with its neighbours there.
function neighbours(g, width, rows, cols, place) {
  const n = rows * cols, near = Array.from({ length: n }, () => []);
  // How light a cell is in eight places along the side that faces (dx, dy), and
  // whether there is ink in one.
  const side = (i, dx, dy) => Array.from({ length: 8 }, (_, k) => {
    const { x, y, w, h } = place(i), along = 0.12 + 0.095 * k, u = dx ? 0.4 + 0.34 * dx : along, v = dy ? 0.4 + 0.34 * dy : along;
    let sum = 0, count = 0, darkest = 255;
    for (let yy = Math.round(y + v * h); yy < Math.round(y + (v + (dy ? 0.2 : 0.095)) * h); yy++)
      for (let xx = Math.round(x + u * w); xx < Math.round(x + (u + (dx ? 0.2 : 0.095)) * w); xx++) { const level = g[yy * width + xx]; sum += level; count++; if (level < darkest) darkest = level; }
    const mean = Math.max(1, sum / Math.max(1, count));
    return { mean, clean: darkest >= 0.7 * mean };
  });
  // Every cell's neighbours, and how much lighter it is than each, a logarithm:
  // the middle one of the places without ink. The slope of a soft shadow goes on
  // inside both cells, which tells what it takes on the way from one to the other.
  for (let i = 0; i < n; i++)
    for (const [j, dx, dy] of [[i % cols < cols - 1 ? i + 1 : n, 1, 0], [i + cols, 0, 1]]) {
      if (j >= n) continue;
      const [start, a, b, end] = [side(i, -dx, -dy), side(i, dx, dy), side(j, -dx, -dy), side(j, dx, dy)], places = [...a.keys()],
        clean = places.filter((k) => a[k].clean && b[k].clean),
        lighter = median((clean.length ? clean : places).map((k) => {
          const first = Math.log(start[k].mean / a[k].mean), second = Math.log(b[k].mean / end[k].mean),
            slope = start[k].clean && end[k].clean && first * second > 0 ? Math.sign(first) * Math.min(Math.abs(first), Math.abs(second)) : 0;
          return Math.log(a[k].mean / b[k].mean) - slope * 0.32 / 0.68; // the ways from a to b, and through a cell
        }));
      near[i].push({ j, lighter });
      near[j].push({ j: i, lighter: -lighter });
    }
  return near;
}
// The blank cells have no line, only the shade, which they show beside those that
// are sure: the two after a number are white (0), since a run has two or more.
function addBlank(cells, near, rows, cols) {
  const n = rows * cols, grey = Array(n), steps = [];
  for (const [i, sums] of cells)
    for (const { kind } of sums)
      for (let k = 0, at = i, to = kind === "across" ? 1 : cols; k < 2; k++, at += to) {
        const next = near[at].find(({ j }) => j === at + to);
        if (!next || cells.has(next.j)) break;
        grey[next.j] = 0;
        if (!k) steps.push(next.lighter);
      }
  // How much darker than white the clue cells are, if at all, and then the blank
  // ones (1), which can have a grey of their own. The two stand side by side at the
  // rim, the first row and column: all is blocked there, since a run that began in
  // them would have no cell for its number.
  const rim = near.flatMap((_, i) => (!cells.has(i) && (i < cols || i % cols === 0) ? [i] : [])),
    step = median(steps), clue = step < DARKER ? step : 0,
    blank = clue + median(rim.flatMap((i) => near[i].flatMap(({ j, lighter }) => (cells.has(j) ? [lighter] : [])))),
    shade = blank < DARKER ? blank : clue || Math.log(0.5);
  for (const i of cells.keys()) grey[i] = clue / shade;
  // How grey a cell is by the neighbours that are known (NaN: none is). One
  // beyond a sharp shadow's edge must not outvote the others.
  const greyness = (i) => {
    const known = near[i].filter(({ j }) => grey[j] !== undefined);
    return known.reduce((sum, { j, lighter }) => sum + Math.min(1.25, Math.max(-0.25, lighter / shade + grey[j])), 0) / known.length;
  };
  // Asked again until none changes: the first answers knew few neighbours.
  const open = near.flatMap((_, i) => (grey[i] === undefined ? [i] : [])), settle = (rounded) => {
    for (let pass = 0, changed = true; changed && pass < n; pass++) {
      changed = false;
      for (const i of open) {
        const is = rounded ? Math.round(greyness(i)) : greyness(i);
        if (Number.isNaN(is) || Math.abs(is - grey[i]) < 0.01) continue;
        grey[i] = is;
        changed = true;
      }
    }
  };
  // Every cell is white or grey, so that small errors do not add up on the way
  // through the page; one that is torn between the two is grey, since most white
  // ones stand after a number and are known. But rounded answers hide a doubt from
  // the cells behind it, so then they are asked for plain ones. A cell is unsure
  // that lies between the two either time. One of the rim is blocked in any case and
  // unsure if it looks white: paper outside the outline, or a grid that is found a
  // little off. So the rim's cells are asked like the others, and do not speak for
  // them.
  const between = () => open.filter((i) => !rim.includes(i) && Math.abs(greyness(i) - 0.5) < 0.25);
  settle(true);
  const blanks = open.filter((i) => grey[i]), first = [...between(), ...rim.filter((i) => !grey[i])];
  settle(false);
  for (const i of [...rim, ...blanks]) cells.set(i, []);
  return [...new Set([...first, ...between()])];
}

// A target for the OCR, dark on white, with nothing of the diagonal, the other
// sum or a neighbour: black where it is lighter than half its own contrast, or
// (`grey`) that contrast stretched over the whole range.
export function targetPixels({ x: ex, y: ey, w: ew, h: eh, side }, g, width, grey = false) {
  const pad = Math.max(2, Math.round(Math.min(side.w, side.h) * 0.05)),
    x = Math.max(side.left, ex - pad), y = Math.max(side.top, ey - pad),
    w = Math.max(1, Math.min(side.right, ex + ew + pad) - x),
    h = Math.max(1, Math.min(side.bottom, ey + eh + pad) - y), values = new Uint8ClampedArray(w * h).fill(255);
  for (let yy = 0; yy < h; yy++)
    for (let xx = 0; xx < w; xx++) {
      if (beyond(x + xx + 0.5, y + yy + 0.5, side) <= side.band) continue;
      const level = (g[(y + yy) * width + x + xx] - side.paper) / (side.print - side.paper);
      values[yy * w + xx] = grey ? 255 - 255 * level : level > 0.5 ? 0 : 255;
    }
  return { values, w, h };
}
