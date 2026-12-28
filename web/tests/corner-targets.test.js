// The two sums in a Kakuro page's black cell (corner-targets.js): found whole
// wherever they stand on their side of the printed diagonal, and handed to the
// OCR without anything else of the cell. And the pages that print them dark on
// light grey, whose blocked cells are found by the diagonal and the shade.
import test from "node:test";
import assert from "node:assert/strict";
import { cornerTargets, targetPixels } from "../corner-targets.js";
import { prepareScan } from "../scan-analysis.js";
import { applyDigitVotes, digitSamples, puzzleFromReadings } from "../scanner.js";

const S = 100;
// Digits as 5 x 7 dots, three pixels a dot: "1" is a bar, the others a frame
// with a middle bar, enough for boxes.
const DOTS = { 1: ["..#..", ".##..", "..#..", "..#..", "..#..", "..#..", ".###."], 8: [".###.", "#...#", "#...#", ".###.", "#...#", "#...#", ".###."],
  2: [".###.", "#...#", "....#", "...#.", "..#..", ".#...", "#####"] };
function grid(cols, rows, level) {
  const w = cols * S, h = rows * S, g = new Uint8Array(w * h).fill(level);
  const put = (x, y, v) => { if (x >= 0 && y >= 0 && x < w && y < h) g[Math.round(y) * w + Math.round(x)] = v; };
  return { g, w, h, put,
    rect(x, y, rw, rh, v) { for (let yy = y; yy < y + rh; yy++) for (let xx = x; xx < x + rw; xx++) put(xx, yy, v); },
    // A black cell at (x, y) with its diagonal (`rule`: its level) and the sums' text, each at its place in the cell.
    cell(x, y, { ground = 25, print = 240, rule = print, line = true, numbers = [] } = {}) {
      this.rect(x, y, S, S, ground);
      if (line) for (let k = 0; k < S; k += 0.5) for (let t = -1; t <= 1; t++) put(x + k + t, y + k, rule);
      for (const [text, tx, ty] of numbers)
        [...text].forEach((digit, n) => DOTS[digit].forEach((dots, r) => [...dots].forEach((dot, c) => {
          if (dot === "#") this.rect(x + tx + n * 18 + c * 3, y + ty + r * 3, 3, 3, print);
        })));
      return this;
    } };
}
const box = ({ kind, x, y, w, h, glyphCount }) => [kind, x, y, w, h, glyphCount];
const find = (page, x = 0, y = 0, options) => cornerTargets(page.g, page.w, page.h, { x, y, w: S, h: S }, options).map(box);

test("both sums are found whole, also where one fixed window for each cut them", () => {
  const page = grid(1, 1, 25).cell(0, 0, { numbers: [["12", 58, 14], ["28", 14, 64]] });
  assert.deepEqual(find(page), [["across", 61, 14, 30, 21, 2], ["down", 14, 64, 33, 21, 2]]);
  // As far right as the number across stands on some pages, and the one below it.
  const wide = grid(1, 1, 25).cell(0, 0, { numbers: [["22", 40, 6], ["88", 22, 72]] });
  assert.deepEqual(find(wide), [["across", 40, 6, 33, 21, 2], ["down", 22, 72, 33, 21, 2]]);
});
test("one sum alone is found on its side, and a blank black cell has none", () => {
  assert.deepEqual(find(grid(1, 1, 25).cell(0, 0, { numbers: [["8", 66, 12]] })), [["across", 66, 12, 15, 21, 1]]);
  assert.deepEqual(find(grid(1, 1, 25).cell(0, 0, { numbers: [["1", 20, 60]] })), [["down", 23, 60, 9, 21, 1]]);
  assert.deepEqual(find(grid(1, 1, 25).cell(0, 0)), []);
  assert.deepEqual(find(grid(1, 1, 25).cell(0, 0, { line: false })), []);
});
test("print that a photograph has greyed is found by its own contrast; texture is not print", () => {
  assert.deepEqual(find(grid(1, 1, 30).cell(0, 0, { ground: 30, print: 95, numbers: [["12", 58, 14], ["28", 14, 64]] })),
    [["across", 61, 14, 30, 21, 2], ["down", 14, 64, 33, 21, 2]]);
  assert.deepEqual(find(grid(1, 1, 30).cell(0, 0, { ground: 30, print: 60, numbers: [["12", 58, 14]] })), []);
});
test("a cell that is off by a tenth keeps its sums, and nothing of its neighbours", () => {
  // White cells to the right and below, black ones to the left and above: each
  // shows a strip where the cell's frame is off, with its line and its number.
  for (const [dx, dy] of [[9, 0], [-9, 0], [0, 9], [0, -9], [7, 7], [-6, 5]]) {
    // The print is grey, as on a photograph, the paper beside it white.
    const print = 105, page = grid(3, 3, 235).cell(0, 100, { print, numbers: [["88", 60, 14]] }).cell(100, 0, { print, numbers: [["22", 16, 70]] }).cell(100, 100, { print, numbers: [["12", 58, 14], ["28", 14, 64]] });
    assert.deepEqual(find(page, 100 + dx, 100 + dy), [["across", 161, 114, 30, 21, 2], ["down", 114, 164, 33, 21, 2]], `${dx}, ${dy}`);
  }
});
test("the slanted edge of a neighbour's paper is not taken for the number beside it", () => {
  // One pixel over a third of the cell's height or width: a turn of two degrees.
  for (const [dx, dy] of [[0, 0], [5, 0], [-5, 0], [0, 5], [0, -5]]) {
    const page = grid(3, 3, 235).cell(100, 100, { print: 105, numbers: [["12", 58, 14], ["28", 14, 64]] });
    page.rect(199, 130, 1, 35, 235); page.rect(100, 135, 1, 35, 235); page.rect(130, 100, 35, 1, 235); page.rect(135, 199, 35, 1, 235);
    assert.deepEqual(find(page, 100 + dx, 100 + dy), [["across", 161, 114, 30, 21, 2], ["down", 114, 164, 33, 21, 2]], `${dx}, ${dy}`);
  }
});
test("a one-digit sum in small print is found on either side", () => {
  for (const [kind, x, y] of [["across", 68, 14], ["down", 20, 70]]) {
    const page = grid(1, 1, 25).cell(0, 0, { line: false });
    for (let k = 0; k < S; k++) { page.put(k, k, 240); page.put(k + 1, k, 240); }
    DOTS[2].forEach((dots, r) => [...dots].forEach((dot, c) => { if (dot === "#") page.rect(x + 2 * c, y + 2 * r, 2, 2, 240); }));
    assert.deepEqual(find(page), [[kind, x, y, 10, 14, 1]]);
  }
});
test("a line up to a fifth of a cell off its place is found, and what is left of it is no number", () => {
  for (const off of [-19, -10, 10, 19]) {
    const page = grid(1, 1, 25).cell(0, 0, { line: false, numbers: [["8", 72, 8], ["8", 12, 72]] });
    for (let k = -30; k < 130; k += 0.5) for (let t = -1; t <= 1; t++) page.put(k + off + t, k, 240);
    assert.deepEqual(find(page, 0, 0, { unsure: true }), [["across", 72, 8, 15, 21, 1], ["down", 12, 72, 15, 21, 1]], `${off}`);
    for (const { side } of cornerTargets(page.g, S, S, { x: 0, y: 0, w: S, h: S })) assert.ok(Math.abs(side.offset - off / S) < 0.02, `${off}: ${side.offset}`);
  }
  // Pieces of a broken or doubled line: long and thin, upright or slanted.
  const page = grid(1, 1, 25).cell(0, 0, { numbers: [["8", 72, 30]] });
  for (let k = 0; k < 22; k++) page.put(60 + k, 6 + k, 240);
  page.rect(94, 20, 2, 45, 240);
  assert.deepEqual(find(page), [["across", 72, 30, 15, 21, 1]]);
});
test("digits of one number stand beside each other on one line", () => {
  // Old-style numerals: the second hangs lower. A speck above and a mark far off are no part of it.
  const page = grid(1, 1, 25).cell(0, 0, { numbers: [["8", 52, 6], ["8", 70, 14]] });
  assert.deepEqual(find(page), [["across", 52, 6, 33, 29, 2]]);
  page.rect(40, 70, 6, 14, 240); page.rect(8, 70, 6, 14, 240);
  assert.deepEqual(find(page)[1], ["down", 8, 70, 6, 14, 1]);
  const two = grid(1, 1, 25).cell(0, 0, { numbers: [["8", 14, 74]] }); two.rect(18, 52, 6, 12, 240);
  assert.deepEqual(find(two), [["down", 14, 74, 15, 21, 1]]);
});
test("where the grid may be no Kakuro, a numeral in the cell's middle is no sum", () => {
  const plain = { line: false, numbers: [["8", 42, 38]] }; // as Str8ts prints them
  assert.deepEqual(find(grid(1, 1, 25).cell(0, 0, plain), 0, 0, { unsure: true }), []);
  assert.deepEqual(find(grid(1, 1, 25).cell(0, 0, { numbers: [["8", 66, 12]] }), 0, 0, { unsure: true }), [["across", 66, 12, 15, 21, 1]]);
  // Kakuros without a light diagonal: none, or a dark one.
  for (const dark of [false, true]) {
    const page = grid(1, 1, 40).cell(0, 0, { ground: 40, line: false, numbers: [["12", 58, 14], ["28", 14, 64]] });
    if (dark) for (let k = 0; k < S; k++) { page.put(k, k, 5); page.put(k + 1, k, 5); }
    assert.deepEqual(find(page, 0, 0, { unsure: true }), [["across", 61, 14, 30, 21, 2], ["down", 14, 64, 33, 21, 2]]);
  }
  // A numeral with a slanted stroke of its own, which does not run through the cell.
  const slanted = grid(1, 1, 25).cell(0, 0, { line: false });
  for (let k = 36; k < 64; k += 0.5) for (let across = -2; across <= 2; across++) slanted.put(k + across, k, 240);
  slanted.rect(58, 36, 8, 14, 240);
  assert.deepEqual(find(slanted, 0, 0, { unsure: true }), []);
});
test("the OCR gets the number alone, dark on white, however close the line and the other sum are", () => {
  const page = grid(3, 3, 25).cell(S, S, { print: 120, numbers: [["8", 46, 20], ["8", 36, 56]] });
  // Also where the cell's frame is off, so that the line does not run where the cell's own diagonal does.
  for (const [dx, dy] of [[0, 0], [8, 0], [-8, 0], [0, 8]]) {
    const targets = cornerTargets(page.g, page.w, page.h, { x: S + dx, y: S + dy, w: S, h: S });
    assert.deepEqual(targets.map(({ kind }) => kind), ["across", "down"], `${dx}, ${dy}`);
    for (const target of targets) {
      const { values, w, h } = targetPixels(target, page.g, page.w);
      assert.ok(w <= target.w + 10 && h <= target.h + 10);
      assert.deepEqual([...new Set(values)].sort((a, b) => a - b), [0, 255], "black on white");
      // Its ink is the digit's: 17 dots of 3 x 3 pixels, less what the line's edge takes.
      const ink = values.filter((v) => v === 0).length;
      assert.ok(ink > 0.8 * 153 && ink <= 153, `${target.kind} at ${dx}, ${dy}: ${ink}`);
    }
    const grey = targetPixels(targets[0], page.g, page.w, true).values;
    assert.equal(Math.min(...grey), 0); assert.equal(Math.max(...grey), 255);
  }
});

function image(page) {
  const data = new Uint8ClampedArray(page.g.length * 4);
  page.g.forEach((level, i) => { data[4 * i] = data[4 * i + 1] = data[4 * i + 2] = level; data[4 * i + 3] = 255; });
  return { width: page.w, height: page.h, data };
}
test("a scan of a Kakuro board has one region for each printed sum", () => {
  const page = grid(3, 3, 240).cell(0, 0, { line: false }).cell(100, 0, { numbers: [["12", 14, 64]] }).cell(200, 0, { numbers: [["8", 18, 64]] })
    .cell(0, 100, { numbers: [["11", 56, 14]] }).cell(0, 200, { numbers: [["2", 66, 14]] });
  page.rect(245, 230, 10, 40, 20); // and a digit in the last, white cell
  for (const type of ["kakuro", "auto"]) {
    const { entries, black } = prepareScan(image(page), type, 3, 3), sums = entries.filter((e) => ["across", "down"].includes(e.kind));
    assert.deepEqual(black.flatMap((is, i) => (is ? [i] : [])), [0, 1, 2, 3, 6]);
    assert.deepEqual(sums.map((e) => [e.kind, e.cell, e.glyphCount]), [["down", 1, 2], ["down", 2, 1], ["across", 3, 2], ["across", 6, 1]], type);
    assert.ok(sums.every((e) => e.invert && e.text === "" && e.side));
    assert.deepEqual(entries.map((e) => e.kind), ["value", ...sums.map((e) => e.kind)], "after the other regions, whose places in the atlas they do not change");
  }
  assert.ok(!prepareScan(image(page), "hidato", 3, 3).entries.some((e) => ["across", "down"].includes(e.kind)));
  // A Str8ts page's numbered black cells have no sums, whichever family it is taken for.
  const numbered = grid(3, 3, 240);
  for (const [x, y] of [[0, 0], [200, 100], [100, 200]]) numbered.cell(x, y, { line: false, numbers: [["8", 42, 38]] });
  const { entries } = prepareScan(image(numbered), "auto", 3, 3);
  assert.deepEqual(entries.filter((e) => e.invert).map((e) => [e.kind, e.cell]), [["blackvalue", 0], ["blackvalue", 5], ["blackvalue", 7]]);
  // Nor has a black cell with sums a numeral, which would make a small Kakuro a Str8ts.
  assert.ok(!prepareScan(image(page), "auto", 3, 3).entries.some((e) => e.kind === "blackvalue"));
});
// A 6 x 6 Kakuro: the clue cells with their sums (across, down) and the blank
// ones, as grey as those or `blank`, with their line too if they are `crossed`.
// `light`: how much of it a pixel gets.
const CLUES = { 2: "d", 3: "d", 7: "ad", 10: "d", 11: "d", 12: "a", 18: "a", 21: "a", 25: "a" }, BLANK = [0, 1, 4, 5, 6, 24, 29, 30, 31, 32, 33, 34, 35],
  BLOCKED = [...Object.keys(CLUES).map(Number), ...BLANK].sort((a, b) => a - b),
  PRINTED = Object.entries(CLUES).flatMap(([cell, sums]) => [...sums].map((sum) => [sum === "a" ? "across" : "down", +cell, 2]));
function board({ paper = 240, clue = 205, blank = clue, crossed = false, print = 30, rule = print, light = () => 1, also = () => {} } = {}) {
  const page = grid(6, 6, paper), at = (i) => [i % 6 * S, Math.floor(i / 6) * S];
  for (const i of BLANK) page.cell(...at(i), { ground: blank, print, line: crossed });
  for (const [i, sums] of Object.entries(CLUES)) page.cell(...at(i), { ground: clue, print, rule,
    numbers: [...(sums.includes("a") ? [["12", 58, 14]] : []), ...(sums.includes("d") ? [["28", 14, 64]] : [])] });
  for (let k = 0; k <= 6; k++) { page.rect(k * S - 1, 0, 2, 6 * S, 30); page.rect(0, k * S - 1, 6 * S, 2, 30); }
  also(page);
  page.g.forEach((level, i) => { page.g[i] = Math.round(level * light(i % page.w, Math.floor(i / page.w))); });
  return page;
}
const scan = (page, type = "kakuro") => {
  const { entries, black, meta } = prepareScan(image(page), type, page.h / S, page.w / S);
  return { entries, black: black.flatMap((is, i) => (is ? [i] : [])), sums: entries.filter((e) => e.side).map((e) => [e.kind, e.cell, e.glyphCount]), unsure: meta.unsure };
};
const whole = { black: BLOCKED, sums: PRINTED, unsure: [] };
test("dark numbers on light grey are read as white ones on black are, whatever the blank cells look like", () => {
  // Two publishers' greys and a lighter one, and a faint diagonal. Blank cells nearly black, or in a grey of their own, lighter or darker. White clue
  // cells with blank ones that are black, light grey, or have a line as well, in uneven light too; and one among these that is only grey.
  for (const page of [{ clue: 188 }, { clue: 215 }, { clue: 228 }, { rule: 185 }, { clue: 188, blank: 50 }, { clue: 188, blank: 215 }, { clue: 215, blank: 188 }, { clue: 240, blank: 30 }, { clue: 240, blank: 210 },
    { clue: 240, crossed: true }, { clue: 240, crossed: true, light: (x, y) => 1 - x / 1500 - y / 3000 }, { clue: 240, crossed: true, also: (page) => page.rect(501, 401, 98, 98, 130) }]) {
    const drawn = board(page);
    for (const type of ["kakuro", "auto"]) {
      const { entries, ...found } = scan(drawn, type), name = `${JSON.stringify(page)}, ${type}`;
      assert.deepEqual(found, whole, name);
      assert.equal(entries.length, PRINTED.length, `${name}: no numeral, sign or cage clue is asked for`);
      if (page.light) continue;
      for (const entry of entries) {
        assert.equal(entry.invert, false);
        const { values } = targetPixels(entry, drawn.g, 6 * S), ink = values.filter((v) => v === 0).length;
        assert.ok(values[0] === 255 && ink > 150 && ink <= 306, `${name}: ${entry.kind} of ${entry.cell} is ${ink} dark pixels on white`);
      }
    }
  }
  assert.deepEqual(scan(board(), "hidato").black, [], "a page set to another type by hand is not asked");
});
test("white numbers on a grey that is not black are read too, beside black cells as well", () => {
  const some = (page) => { for (const i of [2, 18]) page.cell(i % 6 * S, Math.floor(i / 6) * S, { ground: 85, print: 235, numbers: [i === 2 ? ["28", 14, 64] : ["12", 58, 14]] }); };
  for (const also of [undefined, some]) {
    const { entries, black, sums } = scan(board({ clue: 128, print: 235, also }));
    assert.deepEqual({ black, sums }, { black: BLOCKED, sums: PRINTED });
    assert.ok(entries.every((e) => e.invert));
  }
});
test("light and shadow over a page do not change which of its cells are grey", () => {
  const soft = (at, width) => 1 / (1 + Math.exp(-4 * at / width));
  for (const [name, light] of Object.entries({ falling: (x, y) => 1 - x / 1500 - y / 3000, rising: (x, y) => 0.4 + x / 1500 + y / 3000, shadow: (x, y) => 1 - 0.45 * soft(x + y - 560, 120),
    // A hand's: white cells in it are darker than half of the light ones. And one whose edge lies along a line of the grid.
    deep: (x) => 1 - 0.62 * soft(x - 250, 60), edge: (x) => (x < 400 ? 1 : 0.4),
    // Of the cells after a number two are white, whatever a stain makes of them.
    stain: (x, y) => (x > 200 && x < 300 && y > 200 && y < 300 ? 0.85 : 1), dim: () => 0.45 })) {
    const { black, sums } = scan(board({ light }));
    assert.deepEqual({ black, sums }, { black: BLOCKED, sums: PRINTED }, name);
  }
  // Its edge through the last row leaves blank cells there with one neighbour that says white and one that says grey.
  assert.deepEqual(scan(board({ clue: 215, light: (x, y) => (x + 0.7 * y > 424 ? 0.51 : 1) })).black, BLOCKED);
  // A shadow as soft as this darkens the paper on the way over a line as much as this grey does, but it does so inside the cells as well.
  assert.deepEqual(scan(board({ clue: 220, light: (x) => 1 - 0.6 * soft(x - 330, 240) })).unsure, []);
});
test("in dim light a piece of the grid's lines is not taken for the number beside it", () => {
  // Lines of one pixel, broken at places, as thin print is in a photograph.
  const page = board({ paper: 110, clue: 98, print: 58 });
  for (let k = 0; k <= 6; k++) for (let along = 0; along < 600; along++) for (const t of [-1, 0]) { page.put(k * S + t, along, along % 30 < 26 && !t ? 58 : 98); page.put(along, k * S + t, along % 30 < 26 && !t ? 58 : 98); }
  const { entries } = scan(page), boxes = entries.filter((e) => e.side).map(({ kind, cell, x, y, w, h }) => [kind, x - cell % 6 * S, y - Math.floor(cell / 6) * S, w, h]);
  assert.equal(boxes.length, PRINTED.length);
  for (const [kind, ...box] of boxes) assert.deepEqual(box, kind === "across" ? [61, 14, 30, 21] : [14, 64, 33, 21]);
});
test("a frame that is off by a twelfth of a cell keeps the blank cells", () => {
  for (const [dx, dy] of [[8, -7], [-8, 7]]) {
    const page = board({ clue: 218 }), g = page.g.slice();
    for (let y = 0; y < page.h; y++) for (let x = 0; x < page.w; x++) page.g[y * page.w + x] = g[Math.min(page.h - 1, Math.max(0, y - dy)) * page.w + Math.min(page.w - 1, Math.max(0, x - dx))];
    const { black, unsure } = scan(page);
    assert.deepEqual([black, unsure], [BLOCKED, []], `${dx}, ${dy}`);
  }
});
test("a cell whose shade is between white and grey is marked for checking", () => {
  const page = board({ also: (page) => page.rect(503, 403, 94, 94, 222) }), { image: straight, meta, mask, black, entries, unreadCells } = prepareScan(image(page), "kakuro", 6, 6);
  assert.deepEqual(meta.unsure, [29]);
  const found = puzzleFromReadings({ entries: entries.map((entry) => ({ ...entry, text: "12", confidence: 95 })), black, meta, mask, width: straight.width, height: straight.height, unreadCells }, "kakuro", 6, 6);
  assert.ok(found.uncertain.includes(29));
  assert.deepEqual(BLANK.filter((i) => found.uncertain.includes(i)), [29], "a plain one that is clear is not");
  assert.deepEqual(found.markedCells, [], "no printed mark that could not be read, which would keep the live camera from showing a solution");
  // A third of the way from white to grey is no clear white, a fifth is; and the same on the other side.
  for (const [level, marked] of [[229, true], [233, false], [215, true], [211, false]])
    assert.deepEqual(scan(board({ also: (page) => page.rect(503, 403, 94, 94, level) })).unsure, marked ? [29] : [], `${level}`);
});
test("the doubt about a cell goes on to the cells that are judged by it", () => {
  // Those in the corner, of which 35 has no others beside it.
  const corner = (levels) => scan(board({ also: (page) => { for (const [i, level] of Object.entries(levels)) page.rect(i % 6 * S + 3, Math.floor(i / 6) * S + 3, 94, 94, level); } })).unsure.sort((a, b) => a - b);
  assert.deepEqual(corner({ 29: 222, 34: 222, 35: 222 }), [29, 34, 35]);
  // 34 is nearly white, and is unsure beside a 33 and 35 that count as grey, though they are hardly that.
  assert.deepEqual(corner({ 29: 216, 33: 210, 34: 233, 35: 217 }), [29, 34, 35]);
});
test("the first row and column are blocked whatever their shade, and marked where they look white", () => {
  // Paper outside an outline with steps. And a shadow whose edge lies along the first row or column.
  const { black, unsure } = scan(board({ also: (page) => { page.rect(403, 2, 94, 96, 240); page.rect(503, 2, 95, 96, 240); } }));
  assert.deepEqual([black, unsure], [BLOCKED, [4, 5]]);
  for (const light of [(x, y) => (y < 100 ? 1 : 0.6), (x) => (x < 100 ? 1 : 0.6)]) assert.deepEqual(scan(board({ clue: 225, light })).black, BLOCKED);
  // Here a shadow leaves four of them between white and grey: they need no check.
  const shaded = scan(board({ clue: 215, light: (x, y) => (x + 0.3 * y > 217 ? 0.56 : 1) }));
  assert.deepEqual([shaded.black, shaded.unsure], [BLOCKED, []]);
  // A 7 x 7 grid that is found 0.3 of a cell too tall, above and below. Its first row holds the margin as well, and makes no white cell a blocked one.
  const page = grid(7, 7, 240), drawn = [...Array(49).keys()].filter((i) => i < 7 || i % 7 === 0);
  for (const i of drawn) page.cell(i % 7 * S, Math.floor(i / 7) * S, { ground: 205, print: 30, line: i > 0, numbers: i ? [i < 7 ? ["1", 12, 68] : ["2", 72, 10]] : [] });
  for (let k = 0; k <= 7; k++) { page.rect(k * S - 1, 0, 2, 700, 30); page.rect(0, k * S - 1, 700, 2, 30); }
  assert.deepEqual(scan(page).black, drawn);
  const g = page.g.slice();
  for (let y = 0; y < 700; y++) { const from = Math.round(y * 760 / 700 - 30); for (let x = 0; x < 700; x++) page.g[y * 700 + x] = g[from * 700 + x] ?? 240; }
  assert.deepEqual(scan(page).black, drawn);
});
test("two numbers that cover a third of their cell are read; the edge of a shadow that does is no diagonal", () => {
  // Bars for digits, as wide as soft print is.
  const bars = (page) => { for (const [x, y] of [[156, 110], [174, 110], [112, 154], [130, 154]]) page.rect(x, y, 14, 36, 30); };
  assert.deepEqual(scan(board({ also: bars })).sums, PRINTED);
  // It runs beside the diagonal of 28, which is neither the first nor the second cell of a run.
  const { black, unsure } = scan(board({ clue: 215, light: (x, y) => (x - 0.95 * y < 16 ? 0.65 : 1) }));
  assert.deepEqual([black, unsure], [BLOCKED, []]);
});
test("texture beside a number is no second number, and a digit's thin strokes belong to it", () => {
  // Printer's dots that a photograph turns into blots, with a third of the line's contrast; and a stroke above the "1" with half of it.
  const { entries, sums } = scan(board({ also: (page) => { for (const [x, y] of [[270, 14], [470, 114], [14, 270]]) page.rect(x, y, 14, 14, 155); page.rect(64, 208, 3, 6, 120); } }));
  assert.deepEqual(sums, PRINTED);
  assert.equal(entries.find((e) => e.cell === 12).y, 208);
});
// Puzzles with a line in some cells and numbers beside it, all others white with a digit in the middle.
const DIGIT = [["8", 42, 38]], ACROSS = ["2", 72, 10], DOWN = ["1", 12, 68], BOTH = [ACROSS, DOWN];
function lined(numbers, { n = 9 } = {}) {
  const page = grid(n, n, 240);
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) { const beside = numbers(r, c); page.cell(c * S, r * S, { ground: 240, print: 30, line: !!beside, numbers: beside ?? DIGIT }); }
  return page;
}
const among = (cells) => (r, c) => cells.find(([y, x]) => y === r && x === c)?.[2];
// Seven digits struck out, with the new ones beside them on either side; the paper of some cells is a little darker.
function stained(cells) {
  const page = lined(among([[0, 3], [1, 8], [2, 5], [4, 1], [5, 7], [7, 2], [8, 6]].map(([r, c], k) => [r, c, [...DIGIT, BOTH[k % 2]]])));
  for (const [r, c] of cells) for (let y = r * S; y < (r + 1) * S; y++) for (let x = c * S; x < (c + 1) * S; x++) page.g[y * page.w + x] *= 0.85;
  return page;
}
// Five clue cells as a Kakuro has them: after each number two white cells.
const FIVE = [[1, 3, BOTH], [2, 6, BOTH], [4, 1, BOTH], [5, 4, BOTH], [6, 2, BOTH]];
test("pages of other puzzles have no grey clue cells", () => {
  assert.ok(scan(lined(among(FIVE)), "auto").unsure, "five clue cells of 81 are enough");
  for (const [name, page] of Object.entries({
    "four clue cells of 81": lined(among(FIVE.slice(1))), "three of 36": lined(among([[1, 3, BOTH], [3, 1, BOTH], [2, 0, [ACROSS]]]), { n: 6 }),
    "numbers close to the lines": lined(among(FIVE.map(([r, c]) => [r, c, [["8", 54, 31], ["8", 31, 48]]]))),
    // Sudokus with marked diagonals: notes beside the line on the grid's own, digits on the lines elsewhere, and notes beside those too.
    "its own diagonal": lined((r, c) => (r === c ? (r > 0 && r < 7 ? BOTH : []) : null)),
    "more diagonals": lined((r, c) => ([2, 4].includes(Math.abs(r - c)) ? DIGIT : null)),
    "notes beside many diagonals": lined((r, c) => ([0, 1, 4, 5, 8].includes(Math.abs(r - c)) ? (c % 3 ? BOTH : DIGIT) : null)),
    // Digits that the player struck out, the new ones beside them on either side, or all on one, where each has room by chance.
    "struck out": stained([]),
    "struck out, two of them in a stain": stained([[2, 5], [4, 1]]),
    "struck out, the new ones on one side": lined(among([[1, 2], [2, 5], [3, 0], [4, 6], [5, 3], [6, 1], [7, 4]].map(([r, c]) => [r, c, [ACROSS]]))),
    // Numbers in white circles on black are another print: those cells stay as they are.
    circles: board({ clue: 25, print: 235, also: (page) => { for (const i of Object.keys(CLUES)) for (const [x, y] of [[74, 24], [26, 76]])
      for (let dy = -23; dy <= 23; dy++) for (let dx = -23; dx <= 23; dx++) if (dx * dx + dy * dy < 552) page.put(i % 6 * S + x + dx, Math.floor(i / 6) * S + y + dy, Math.abs(dx) < 3 && Math.abs(dy) < 10 ? 25 : 235); } }) }))
    assert.equal(scan(page, "auto").unsure, undefined, name);
});
test("numbers beside lines on white cells are sums only if each has room for a run after it", () => {
  for (const [name, stray] of Object.entries({ "across in the first row": [[0, 1, [ACROSS]]], "down in the first column": [[1, 0, [DOWN]]], "across before the last column": [[3, 7, [ACROSS]]], "down above the last row": [[7, 3, [DOWN]]],
    "a line in the next cell": [[8, 3, [ACROSS]], [8, 4, []]], "a line in the one after it": [[8, 3, [ACROSS]], [8, 5, []]] }))
    assert.equal(scan(lined(among([...FIVE, ...stray])), "auto").unsure, undefined, name);
});
test("a cell in which the player struck out a digit is no clue cell, on light grey print or on black", () => {
  // The old digit under the stroke, the new one beside it, in one white cell or in seven.
  const struck = (cells) => (page) => { for (const i of cells) page.cell(i % 6 * S, Math.floor(i / 6) * S, { ground: 240, print: 60, numbers: [...DIGIT, i % 2 ? ACROSS : DOWN] }); };
  for (const also of [struck([15]), struck([8, 13, 15, 17, 20, 22, 27])]) for (const type of ["kakuro", "auto"]) {
    for (const clue of [205, 228]) { const { entries, ...found } = scan(board({ clue, also }), type); assert.deepEqual(found, whole, `${clue}, ${type}`); }
    const { black, sums } = scan(board({ clue: 25, print: 235, also }), type);
    assert.deepEqual({ black, sums }, { black: BLOCKED, sums: PRINTED }, `black, ${type}`);
  }
});
test("a light grey page is read as far as it goes, with a blot beside a number or without all sums of one kind", () => {
  // In a clue cell whose side has no run: one in eleven numbers may be such a stray, not two in twelve.
  const blots = (cells) => scan(board({ also: (page) => { for (const i of cells) page.rect(i % 6 * S + 72, S + 10, 14, 21, 30); } }), "auto");
  assert.deepEqual([blots([11]).black, blots([11]).sums.length], [BLOCKED, PRINTED.length + 1]);
  assert.equal(blots([10, 11]).unsure, undefined);
  const page = grid(6, 6, 240);
  for (let k = 0; k < 6; k++) { page.cell(k * S, 0, { ground: 205, line: false }); if (k) page.cell(0, k * S, { ground: 205, print: 30, numbers: [ACROSS] }); }
  const { black, sums } = scan(page, "auto");
  assert.deepEqual([black, sums.length], [[0, 1, 2, 3, 4, 5, 6, 12, 18, 24, 30], 5]);
});
test("a sum gets the two single readings that a digit gets, the grey one of its own crop", (t) => {
  const kept = [globalThis.document, globalThis.ImageData], drawn = [];
  t.after(() => { [globalThis.document, globalThis.ImageData] = kept; });
  globalThis.ImageData = class { constructor(data, width, height) { Object.assign(this, { data, width, height }); } };
  globalThis.document = { createElement: () => ({ getContext: () => ({ putImageData(image) { drawn.push(image); }, fillRect() {}, drawImage() {} }), toDataURL: () => "png" }) };
  const page = grid(1, 1, 25).cell(0, 0, { print: 120, numbers: [["12", 58, 14], ["8", 20, 60]] }),
    entries = cornerTargets(page.g, page.w, page.h, { x: 0, y: 0, w: S, h: S }),
    samples = digitSamples(entries, new Map(entries.map((entry, i) => [i, { width: entry.w + 10, height: entry.h + 10 }])), page.g, page.w, page.h, S, S, 1);
  assert.deepEqual(samples.map(({ index, kind, psm }) => [index, kind, psm]), [[0, "binary", "7"], [0, "gray", "7"], [1, "binary", "10"], [1, "gray", "10"]]);
  assert.equal(drawn.length, 2);
  for (const { data } of drawn) assert.deepEqual([Math.min(...data), Math.max(...data)], [0, 255], "its contrast is stretched, and the line is not in it");
});
test("a sum's single readings outvote the atlas, as a digit's do", () => {
  const entry = { kind: "across", cell: 0, text: "l2", confidence: 40, glyphCount: 2, side: {} };
  applyDigitVotes([entry], [{ index: 0, kind: "binary", text: "12", confidence: 91 }, { index: 0, kind: "gray", text: "12", confidence: 88 }]);
  assert.equal(entry.text, "12");
});
