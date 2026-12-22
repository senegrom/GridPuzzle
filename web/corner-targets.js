// The two sums a Kakuro page prints in a black cell, white on black: the run
// across above the diagonal from the cell's top left to its bottom right
// corner, the run down below it. The digits stand anywhere on their side, and
// on a photograph the cell itself can be off by a tenth, so the printed
// diagonal is found first and each side is searched up to it, where one fixed
// window for each sum used to be.

// White print stands out from its cell by this much, or it is texture.
const PRINT = 40;
// How far the diagonal may lie off the cell's own, in cells.
const DRIFT = 0.22;

// The level that `share` of the counted pixels are at or under.
function percentile(levels, count, share) {
  let level = 0;
  for (let seen = levels[0]; seen < count * share && level < 255; ) seen += levels[++level];
  return level;
}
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

// `cell`: { x, y, w, h } on the straightened grid `g` (`width` x `height`,
// grey). Returns up to two targets { kind, x, y, w, h, glyphCount, side }: the
// box of a sum's ink, and the side of the diagonal it was found on, from which
// targetPixels takes it. `unsure`: the grid may be no Kakuro, so a cell without
// a light diagonal has sums only if the place of one is clear of print.
export function cornerTargets(g, width, height, cell, { unsure = false } = {}) {
  const { w: cw, h: ch } = cell, margin = 0.06, unit = Math.min(cw, ch),
    x0 = Math.max(0, Math.round(cell.x - margin * cw)), y0 = Math.max(0, Math.round(cell.y - margin * ch)),
    w = Math.min(width, Math.round(cell.x + (1 + margin) * cw)) - x0, h = Math.min(height, Math.round(cell.y + (1 + margin) * ch)) - y0;
  if (w < 12 || h < 12) return [];
  // Where a column and a row lie in the cell, from 0 to 1: `u - v` is zero on
  // the cell's own diagonal and positive above it.
  const u = Float64Array.from({ length: w }, (_, x) => (x0 + x + 0.5 - cell.x) / cw),
    v = Float64Array.from({ length: h }, (_, y) => (y0 + y + 0.5 - cell.y) / ch),
    inside = (at, edge) => at > edge && at < 1 - edge;

  // The printed diagonal: of the lines parallel to the cell's own, the one
  // whose pixels are the lightest on the average.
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
  if (percentile(levels, count, 0.998) - ground < PRINT) return []; // A blank black cell.
  const mean = (bin) => sums[bin] / Math.max(1, counts[bin]), place = (bin) => (2 * bin / bins - 1) * DRIFT;
  let best = 0, offset = 0, band = 0.02, line = false;
  for (let bin = 1; bin < bins; bin++) if (mean(bin) > mean(best)) best = bin;
  if (mean(best) - ground >= 30) {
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
  if (unsure && !line) {
    // None is printed, or a dark one: the two sums stand clear of its place,
    // which a numeral in the cell's middle, as Str8ts prints them, crosses.
    let print = 0, all = 0;
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        if (!inside(v[y], 0.08) || !inside(u[x], 0.08) || Math.abs(u[x] - v[y]) > 0.03) continue;
        all++;
        if (g[(y0 + y) * width + x0 + x] > ground + PRINT) print++;
      }
    if (print > 0.01 * all) return [];
  }

  const targets = [], mask = new Uint8Array(w * h);
  for (const [kind, sign] of [["across", 1], ["down", -1]]) {
    // Each row's pixels on this side of the diagonal: from the first to before
    // the second column.
    const spans = Array.from(v, (at) => {
      let from = 0, to = w;
      if (sign > 0) while (from < w && u[from] - at - offset <= band) from++;
      else while (to > 0 && offset - (u[to - 1] - at) <= band) to--;
      return [from, to];
    });
    // Beside a white cell its paper can show along this side's outer edges:
    // columns and rows light over most of their length are not this cell's.
    const columns = new Uint32Array(w), rows = new Uint32Array(h), lightColumns = new Uint32Array(w), lightRows = new Uint32Array(h);
    for (let y = 0; y < h; y++)
      for (let x = spans[y][0]; x < spans[y][1]; x++) {
        const light = g[(y0 + y) * width + x0 + x] > ground + 60;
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
    // small digit covers less than a hundredth of its side.
    levels.fill(0);
    count = 0;
    for (let y = top; y < bottom; y++) {
      if (!inside(v[y], 0.03)) continue;
      for (let x = Math.max(left, spans[y][0]); x < Math.min(right, spans[y][1]); x++)
        if (inside(u[x], 0.03)) { levels[g[(y0 + y) * width + x0 + x]]++; count++; }
    }
    const paper = percentile(levels, count, 0.5);
    let print = percentile(levels, count, 0.985);
    if (print - paper < PRINT) print = percentile(levels, count, 0.996);
    if (!count || print - paper < PRINT) continue;
    const cutoff = Math.min(135, (paper + print) / 2);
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
      const over = side.sign * ((x + xx + 0.5 - side.x) / side.w - (y + yy + 0.5 - side.y) / side.h - side.offset);
      if (over <= side.band) continue;
      const level = (g[(y + yy) * width + x + xx] - side.paper) / (side.print - side.paper);
      values[yy * w + xx] = grey ? 255 - 255 * level : level > 0.5 ? 0 : 255;
    }
  return { values, w, h };
}
