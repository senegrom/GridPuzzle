import test from "node:test";
import assert from "node:assert/strict";
import { cagePartition, CAGE_CLUE_FLOOR, CAGE_LABEL_BOX, prepareScan } from "../scan-analysis.js";
import { cageLabelCrop, puzzleFromReadings } from "../scanner.js";
import { readOperator } from "../cage-operator.js";
import { thresholdGray } from "../geometry.js";
import { sumsToMend } from "../model.js";

// A 4 x 4 board of 100 px cells: thin grid lines, then cage borders in the chosen style.
function board({ style = "inset", thickBoxes = false, borders = [["h", 1]], stray = false } = {}) {
  const size = 400, g = new Uint8Array(size * size).fill(240);
  const ink = (x0, y0, x1, y1) => {
    for (let y = Math.max(0, y0); y < Math.min(size, y1); y++) for (let x = Math.max(0, x0); x < Math.min(size, x1); x++) g[y * size + x] = 20;
  };
  for (let k = 0; k <= 4; k++) { ink(k * 100 - 1, 0, k * 100 + 1, size); ink(0, k * 100 - 1, size, k * 100 + 1); }
  if (thickBoxes) { ink(196, 0, 204, size); ink(0, 196, size, 204); }
  // A one-sided mark 8 px inside cell 1, beside the edge it shares with cell 0 (same cage).
  if (stray) ink(107, 20, 109, 80);
  for (const [axis, index] of borders) {
    const at = (index + 1) * 100; // the edge after row/column `index`
    if (style === "thick") { if (axis === "h") ink(0, at - 4, size, at + 4); else ink(at - 4, 0, at + 4, size); continue; }
    for (let s = 0; s < size; s += 14) for (const offset of [-8, 8]) { // dashed lines 8 px inside both cells
      if (axis === "h") ink(s, at + offset - 1, s + 7, at + offset + 1); else ink(at + offset - 1, s, at + offset + 1, s + 7);
    }
  }
  const mask = Uint8Array.from(g, (v) => (v < 128 ? 1 : 0));
  return { g, mask, size };
}
const sorted = (areas) => areas.map((a) => [...a].sort((x, y) => x - y)).sort((a, b) => a[0] - b[0]);
const halves = [[0, 1, 2, 3, 4, 5, 6, 7], [8, 9, 10, 11, 12, 13, 14, 15]];

test("dashed inset outlines split a KenKen board, in the inset style", () => {
  const { g, mask } = board({ style: "inset" });
  const { areas, style } = cagePartition(mask, g, 400, 400, 4, 4, "kenken");
  assert.equal(style, "inset"); assert.deepEqual(sorted(areas), halves);
});
test("an inset border needs outline ink on both sides: a one-sided mark splits nothing", () => {
  // The top row is one cage, so a false border between cells 0 and 1 would cut it in two.
  const { g, mask } = board({ style: "inset", stray: true, borders: [["h", 0]] });
  assert.deepEqual(sorted(cagePartition(mask, g, 400, 400, 4, 4, "kenken").areas), [[0, 1, 2, 3], [...Array(12).keys()].map((i) => i + 4)]);
});
test("thick lines between cages split a KenKen board, in the thick style", () => {
  const { g, mask } = board({ style: "thick", borders: [["h", 1], ["v", 1]] });
  const { areas, style } = cagePartition(mask, g, 400, 400, 4, 4, "kenken");
  assert.equal(style, "thick");
  assert.deepEqual(sorted(areas), [[0, 1, 4, 5], [2, 3, 6, 7], [8, 9, 12, 13], [10, 11, 14, 15]]);
});
test("a Killer board's thick box lines are not cage borders; its dashed outlines are", () => {
  const { g, mask } = board({ style: "inset", thickBoxes: true, borders: [["h", 0]] });
  const { areas, style } = cagePartition(mask, g, 400, 400, 4, 4, "killersudoku");
  assert.equal(style, "inset");
  assert.deepEqual(sorted(areas), [[0, 1, 2, 3], [4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15]]);
});
test("thin grid lines alone make one cage", () => {
  const { g, mask } = board({ borders: [] });
  assert.deepEqual(sorted(cagePartition(mask, g, 400, 400, 4, 4, "kenken").areas), [[...Array(16).keys()]]);
});
test("prepareScan reads one clue region per cage, at its head, placed by the print style", () => {
  for (const style of ["inset", "thick"]) {
    const { g } = board({ style });
    const data = new Uint8ClampedArray(400 * 400 * 4);
    g.forEach((v, i) => { data[4 * i] = data[4 * i + 1] = data[4 * i + 2] = v; data[4 * i + 3] = 255; });
    const prepared = prepareScan({ width: 400, height: 400, data }, "kenken", 4, 4);
    assert.deepEqual(sorted(prepared.cageAreas), halves, style);
    const labels = prepared.entries.filter((e) => e.kind === "label");
    assert.deepEqual(labels.map((e) => e.cell).sort((a, b) => a - b), [0, 8]);
    assert.ok(labels.every((e) => e.cageLabel));
    // The lower cage's head is cell 8, whose corner is at (0, 200): its clue region
    // starts inside the dashed outline (8 px in) for the inset style and just past
    // the 8 px border line for the thick style. The pixels are written out rather
    // than taken from CAGE_LABEL_BOX, so a change to the boxes must change them too.
    const head = labels.find((e) => e.cell === 8);
    assert.deepEqual([head.x, head.y, head.w, head.h], { inset: [11, 212, 69, 32], thick: [5, 204, 70, 36] }[style], style);
  }
});

// A rows x cols board of cw x ch px cells on `paper`: 2 px grid lines, then
// cage borders after the given rows ("h") or columns ("v"), as 8 px lines
// (thick) or as outlines dashed `dash` of a cell inside both cells (inset);
// one with a width of its own, ["h", 1, 4], is a line that wide.
// `heavy` strokes single interior edges [r, c, "h"|"v"], 8 px wide or as wide
// as a fourth number says, `clues` prints "10+" in the top-left
// corner of the given cells, and `mask` is prepareScan's adaptive threshold,
// under which dim paper is not ink.
function print({ rows = 4, cols = 4, cw = 100, ch = 100, paper = 240, style = "inset", dash = 0.08, borders = [["h", 1]], heavy = [], clues = [] } = {}) {
  const w = cols * cw, h = rows * ch, g = new Uint8Array(w * h).fill(paper);
  const ink = (x0, y0, x1, y1) => {
    for (let y = Math.max(0, Math.round(y0)); y < Math.min(h, Math.round(y1)); y++)
      for (let x = Math.max(0, Math.round(x0)); x < Math.min(w, Math.round(x1)); x++) g[y * w + x] = 20;
  };
  for (let k = 0; k <= cols; k++) ink(k * cw - 1, 0, k * cw + 1, h);
  for (let k = 0; k <= rows; k++) ink(0, k * ch - 1, w, k * ch + 1);
  for (const [axis, index, wide = style === "thick" ? 8 : 0] of borders) {
    const horizontal = axis === "h", at = (index + 1) * (horizontal ? ch : cw), inside = dash * (horizontal ? ch : cw);
    if (wide) { if (horizontal) ink(0, at - wide / 2, w, at + wide / 2); else ink(at - wide / 2, 0, at + wide / 2, h); continue; }
    for (let s = 0; s < (horizontal ? w : h); s += 14) for (const d of [-inside, inside])
      if (horizontal) ink(s, at + d - 1, s + 7, at + d + 1); else ink(at + d - 1, s, at + d + 1, s + 7);
  }
  for (const [r, c, axis, wide = 8] of heavy) // over the middle 80% of the edge
    if (axis === "v") ink((c + 1) * cw - wide / 2, (r + 0.1) * ch, (c + 1) * cw + wide / 2, (r + 0.9) * ch);
    else ink((c + 0.1) * cw, (r + 1) * ch - wide / 2, (c + 0.9) * cw, (r + 1) * ch + wide / 2);
  for (const cell of clues) {
    const x = (cell % cols) * cw + 0.14 * cw, y = Math.floor(cell / cols) * ch + 0.12 * ch, u = 0.1 * ch;
    ink(x, y, x + 2, y + u);                                                    // "1"
    ink(x + 5, y, x + 12, y + 2); ink(x + 5, y + u - 2, x + 12, y + u);         // "0"
    ink(x + 5, y, x + 7, y + u); ink(x + 10, y, x + 12, y + u);
    ink(x + 15, y + u / 2 - 1, x + 21, y + u / 2 + 1); ink(x + 17, y + 2, x + 19, y + u - 2); // "+"
  }
  const data = new Uint8ClampedArray(w * h * 4);
  g.forEach((v, i) => { data[4 * i] = data[4 * i + 1] = data[4 * i + 2] = v; data[4 * i + 3] = 255; });
  return { g, mask: thresholdGray(g, w, h), image: { width: w, height: h, data } };
}
const quarters = [[0, 1, 4, 5], [2, 3, 6, 7], [8, 9, 12, 13], [10, 11, 14, 15]];

test("the clue regions scale with the cells: a 6 x 6 board of 80 x 60 px cells", () => {
  const top = [...Array(18).keys()], bottom = top.map((i) => i + 18);
  for (const style of ["inset", "thick"]) {
    const prepared = prepareScan(print({ rows: 6, cols: 6, cw: 80, ch: 60, style, borders: [["h", 2]] }).image, "kenken", 6, 6);
    assert.deepEqual(sorted(prepared.cageAreas), [top, bottom], style);
    // Heads at (0, 0) and (0, 180).
    assert.deepEqual(prepared.entries.filter((e) => e.kind === "label").map((e) => [e.cell, e.x, e.y, e.w, e.h]),
      { inset: [[0, 9, 7, 55, 19], [18, 9, 187, 55, 19]], thick: [[0, 4, 2, 56, 22], [18, 4, 182, 56, 22]] }[style], style);
  }
});
test("printed clues add no clue regions of their own: one per cage, at its head", () => {
  for (const style of ["inset", "thick"]) {
    const { image } = print({ style, clues: [0, 8] });
    const labels = prepareScan(image, "kenken", 4, 4).entries.filter((e) => e.kind === "label");
    assert.deepEqual(labels.map((e) => [e.cell, e.cageLabel]), [[0, true], [8, true]], style);
  }
});
test("one heavy stroke on a dashed board does not make it thick style", () => {
  // A stray 8 px stroke on the edge between cells 5 and 6, inside the upper cage.
  const { g, mask } = print({ heavy: [[1, 1, "v"]] });
  const { areas, style } = cagePartition(mask, g, 400, 400, 4, 4, "kenken");
  assert.equal(style, "inset"); assert.deepEqual(sorted(areas), halves);
});
const cages = (picture) => { const { areas, style } = cagePartition(picture.mask, picture.g, 400, 400, 4, 4, "kenken"); return [style, sorted(areas)]; };
const whole = [[...Array(16).keys()]];
// A board whose cages' borders turn, as printed ones do: four of the grid's six
// lines are thick in one place and thin in another. Its borders are strokes `wide`
// px wide or, in `shaded`, 2 px lines in greys of their own: each kind of edge gets
// its list's levels in turn, and the last one for all that are left.
const TURNING = "aabb" + "cadb" + "ccdd" + "eeff", turned = [[0, 1, 5], [2, 3, 7], [4, 8, 9], [6, 10, 11], [12, 13], [14, 15]],
  EDGES = [...TURNING].flatMap((cage, i) => [...(i % 4 < 3 ? [[Math.floor(i / 4), i % 4, "v", TURNING[i + 1] !== cage]] : []), ...(i < 12 ? [[Math.floor(i / 4), i % 4, "h", TURNING[i + 4] !== cage]] : [])]),
  strokes = (wide) => EDGES.filter(([, , , border]) => border).map(([r, c, axis]) => [r, c, axis, wide]);
function shaded(border, thin) {
  const { g, mask } = print({ borders: [] }), levels = { true: [...border], false: [...thin] };
  for (const [r, c, axis, is] of EDGES) {
    const level = levels[is].length > 1 ? levels[is].shift() : levels[is][0];
    for (let k = 2; k < 98; k++) for (const across of [99, 100]) g[axis === "v" ? (r * 100 + k) * 400 + c * 100 + across : (r * 100 + across) * 400 + c * 100 + k] = level;
  }
  return { g, mask };
}
test("finer borders split the board too, where they are clearly darker than its thin lines", () => {
  // Of 4 px instead of 8: 0.39 of the paper's grey, 0.45 on a dim photograph; the thin lines 0.7.
  for (const paper of [240, 110])
    assert.deepEqual(cages(print({ paper, borders: [], heavy: strokes(4) })), ["thick", turned], `${paper}`);
  // Some that pass the fixed limit do not leave the finer ones behind.
  assert.deepEqual(cages(print({ borders: [], heavy: strokes(4).map((edge, k) => (k % 3 ? edge : [...edge.slice(0, 3), 8])) })), ["thick", turned]);
  // Nor do marks beside the thin lines, as pencil notes are, make it a dashed board.
  assert.deepEqual(cages(print({ borders: [["h", 0]], heavy: strokes(4) })), ["thick", turned]);
});
test("lines that differ without two clear groups end no cage", () => {
  // 0.11 of the paper's grey between borders and thin lines, and 0.05.
  assert.deepEqual(cages(shaded([100], [180])), ["thick", turned]);
  assert.deepEqual(cages(shaded([100], [136])), ["inset", whole]);
  // One faint border and one dark thin line, which leave half of the way between the groups empty, or less than a quarter.
  assert.deepEqual(cages(shaded([60, 20], [130, 164])), ["thick", turned]);
  assert.deepEqual(cages(shaded([85, 20], [115, 164])), ["inset", whole]);
});
test("lines that are darker from one side of the board to the other are no cages' borders", () => {
  // All those across, as where the cells are not square.
  assert.deepEqual(cages(print({ borders: [["h", 0, 4], ["h", 1, 4], ["h", 2, 4]] })), ["inset", whole]);
  // A dashed board in a small picture, whose pixels catch some of its thin lines whole and others half; and a little askew, so that three of them change on the way.
  assert.deepEqual(cages(print({ borders: [["h", 0, 4], ["v", 0, 4], ["v", 2, 4], ["h", 1]] })), ["inset", halves]);
  assert.deepEqual(cages(print({ borders: [["v", 0, 4], ["h", 1]], heavy: [[0, 0, "h", 4], [0, 1, "h", 4], [0, 2, "v", 4], [1, 2, "v", 4], [2, 2, "h", 4], [2, 3, "h", 4]] })), ["inset", halves]);
  // The boxes of a Killer Sudoku read as a KenKen: its dashed outlines count.
  assert.deepEqual(cages(print({ borders: [["h", 1, 4], ["v", 1, 4], ["h", 0], ["h", 2], ["v", 0], ["v", 2]] })),
    ["inset", [[0], [1, 2], [3], [4, 8], [5, 6, 9, 10], [7, 11], [12], [13, 14], [15]]]);
});
test("a small board of few cages is split too, where only half of its lines have a border", () => {
  const { g, mask } = print({ rows: 3, cols: 3, borders: [], heavy: [[0, 0, "v", 4], [0, 0, "h", 4]] });
  const { areas, style } = cagePartition(mask, g, 300, 300, 3, 3, "kenken");
  assert.equal(style, "thick"); assert.deepEqual(sorted(areas), [[0], [1, 2, 3, 4, 5, 6, 7, 8]]);
});
test("a sharp shadow across a dashed board, which darkens one edge on every line, gives it no thick borders", () => {
  const { g } = print({ borders: [["h", 1], ["v", 1]] }), shade = g.map((level, i) => (i % 400 - Math.floor(i / 400) > 50 ? level : level / 2));
  assert.deepEqual(cages({ g: shade, mask: thresholdGray(shade, 400, 400) }), ["inset", quarters]);
});
test("a board with as many outlined edges as dark ones goes by the outlines, wherever the dark ones are", () => {
  // Eight outlined edges; seven and eight dark ones, three of them outlined, one or two on every line.
  const dark = [[0, 0, "v", 4], [1, 2, "v", 4], [0, 1, "v", 4], [2, 1, "v", 4], [0, 0, "h", 4], [1, 1, "h", 4], [2, 3, "h", 4], [3, 2, "v", 4]], dashed = (n) => cages(print({ borders: [["h", 1], ["v", 1]], heavy: dark.slice(0, n) }));
  assert.deepEqual([dashed(7), dashed(8)], [["inset", quarters], ["inset", quarters]]);
});
test("on a dim photograph's grey paper thin grid lines are no cage borders, and thick ones are", () => {
  const thin = print({ paper: 110, borders: [] });
  assert.deepEqual(sorted(cagePartition(thin.mask, thin.g, 400, 400, 4, 4, "kenken").areas), [[...Array(16).keys()]]);
  const thick = print({ paper: 110, style: "thick", borders: [["h", 1], ["v", 1]] });
  const { areas, style } = cagePartition(thick.mask, thick.g, 400, 400, 4, 4, "kenken");
  assert.equal(style, "thick"); assert.deepEqual(sorted(areas), quarters);
});
test("outlines dashed 6% or 12% inside the cells split the board as well as 8%", () => {
  for (const dash of [0.06, 0.12]) {
    const { g, mask } = print({ dash, borders: [["h", 1], ["v", 1]] });
    const { areas, style } = cagePartition(mask, g, 400, 400, 4, 4, "kenken");
    assert.equal(style, "inset", `${dash}`); assert.deepEqual(sorted(areas), quarters, `${dash}`);
  }
});
test("cages come from the partition; each takes its head's clue and stays under structural review", () => {
  const entries = [{ kind: "label", cell: 0, text: "12+", confidence: 95, x: 11, y: 12, w: 69, h: 32 },
    { kind: "label", cell: 8, text: "", confidence: 0, x: 11, y: 212, w: 69, h: 32 }];
  const found = puzzleFromReadings({ entries, black: Array(16).fill(false), meta: { rows: 4, cols: 4, boxes: false },
    mask: new Uint8Array(400 * 400), width: 400, height: 400, cageAreas: halves }, "kenken", 4, 4);
  assert.deepEqual(found.puzzle.cages, [{ cells: halves[0], target: 12, op: "+" }, { cells: halves[1], target: null, op: "+" }]);
  assert.deepEqual([...found.cageUncertain].sort((a, b) => a - b), [...Array(16).keys()]);
  assert.equal(sumsToMend(found.puzzle), "1 cage number is missing: enter it with Cages under Editing.");
});

// Just enough 2D canvas for cageLabelCrop: white fills, nearest-neighbour
// drawImage from another fake canvas, and whole-canvas pixel access.
function fakeCanvas(width = 0, height = 0) {
  const canvas = { width, height, rgba: null };
  const rgba = () => (canvas.rgba ??= new Uint8ClampedArray(canvas.width * canvas.height * 4));
  const context = {
    fillRect(x, y, w, h) {
      for (let yy = y; yy < y + h; yy++) rgba().fill(255, 4 * (yy * canvas.width + x), 4 * (yy * canvas.width + x + w));
    },
    drawImage(source, sx, sy, sw, sh, dx, dy, dw, dh) {
      for (let y = 0; y < dh; y++) for (let x = 0; x < dw; x++) {
        const from = 4 * ((sy + Math.floor((y * sh) / dh)) * source.width + sx + Math.floor((x * sw) / dw));
        rgba().set(source.rgba.subarray(from, from + 4), 4 * ((dy + y) * canvas.width + dx + x));
      }
    },
    getImageData: () => ({ data: rgba().slice() }),
    putImageData(image) { rgba().set(image.data); },
  };
  canvas.getContext = () => context;
  return canvas;
}
// The scanner reads a KenKen clue's operator from the ink and core that
// cageLabelCrop hands over, so the crop must lay the clue box out as
// readOperator expects: at (16, 16) and 40 px high. This 50 x 20 px clue box
// on grey paper ("0" and a sign) comes out at twice its size.
test("a KenKen clue's operator reads from the crop cageLabelCrop makes of it", (t) => {
  const previous = globalThis.document;
  globalThis.document = { createElement: () => fakeCanvas() };
  t.after(() => { globalThis.document = previous; });
  const signs = { "+": [[12, 9, 20, 11], [15, 6, 17, 14]], "-": [[12, 9, 18, 11]], "/": [[12, 9, 20, 11], [15, 6, 17, 8], [15, 12, 17, 14]] };
  for (const [sign, strokes] of Object.entries(signs)) {
    const source = fakeCanvas(100, 60);
    source.rgba = new Uint8ClampedArray(100 * 60 * 4).fill(170);
    const ink = (x0, y0, x1, y1) => {
      for (let y = 20 + y0; y < 20 + y1; y++) for (let x = 20 + x0; x < 20 + x1; x++) source.rgba.fill(60, 4 * (y * 100 + x), 4 * (y * 100 + x) + 3);
    };
    ink(2, 3, 10, 5); ink(2, 15, 10, 17); ink(2, 3, 4, 17); ink(8, 3, 10, 17); // an 8 x 14 px "0"
    for (const stroke of strokes) ink(...stroke); // "÷" reads as "/"
    const crop = cageLabelCrop({ x: 20, y: 20, w: 50, h: 20 }, source);
    assert.deepEqual([crop.canvas.width, crop.canvas.height], [132, 72]);
    assert.equal(readOperator(crop.ink, 132, 72, crop.core), sign, sign);
  }
});
test("a cage clue on grey paper keeps its ink, and its paper and margin stay white", (t) => {
  const previous = globalThis.document;
  globalThis.document = { createElement: () => fakeCanvas() };
  t.after(() => { globalThis.document = previous; });
  // An 80 x 40 clue box (so no scaling) holding a stroke of ink at 60, on
  // the paper of a dim photograph (170) and of a clean print (245).
  for (const paper of [170, 245]) {
    const source = fakeCanvas(200, 100);
    source.rgba = new Uint8ClampedArray(200 * 100 * 4).fill(paper);
    for (let y = 25; y < 55; y++) for (let x = 30; x < 36; x++) source.rgba.fill(60, 4 * (y * 200 + x), 4 * (y * 200 + x) + 3);
    const { canvas: out, ink } = cageLabelCrop({ x: 20, y: 20, w: 80, h: 40 }, source), at = (x, y) => out.rgba[4 * (y * out.width + x)];
    assert.deepEqual([out.width, out.height], [112, 72]);
    assert.equal(at(16 + 12, 16 + 20), 0, `stroke on paper ${paper}`);
    assert.equal(at(16 + 60, 16 + 30), 255, `paper ${paper}`);
    assert.equal(at(4, 4), 255, `margin on paper ${paper}`);
    // The ink handed to the operator reader is the same picture, 1 for ink.
    assert.deepEqual([ink[(16 + 20) * 112 + 16 + 12], ink[(16 + 30) * 112 + 16 + 60], ink[4 * 112 + 4]], [1, 0, 0]);
  }
});

// A cage's clue sits at the top of its head cell (CAGE_LABEL_BOX). Its first
// digit used to reach into the head's value region (from 0.16 of the cell
// down), where all three readers agreed on it as a given digit with
// confidence 90-99, flagged only "check cage". Unless substantial ink reaches
// below the cell's middle, as a printed given's does, the head's value region
// now drops the ink lying wholly above it (CAGE_CLUE_FLOOR), so a given printed
// in a head is still read whole; other cells are unchanged.
function boardImage(style, marks, borders = undefined) {
  const { g } = board({ style, borders });
  for (const [cell, x0, y0, x1, y1] of marks) {
    const left = (cell % 4) * 100, top = Math.floor(cell / 4) * 100;
    for (let y = top + y0; y < top + y1; y++) for (let x = left + x0; x < left + x1; x++) g[y * 400 + x] = 20;
  }
  const data = new Uint8ClampedArray(400 * 400 * 4);
  g.forEach((v, i) => { data[4 * i] = data[4 * i + 1] = data[4 * i + 2] = v; data[4 * i + 3] = 255; });
  return { width: 400, height: 400, data };
}
test("a cage head's clue is not read as a digit in its value region", () => {
  for (const style of ["inset", "thick"]) {
    const [, y0, , y1] = CAGE_LABEL_BOX[style];
    // A clue glyph in each head (cells 0 and 8), 22 px tall, reaching 0.34
    // of the cell as the corpus's clues do, and a given in cell 5. Cell 0's
    // clue lies wholly inside the value region, which only the faint-mark
    // recovery would otherwise pick up.
    const clue = (cell, top = 12) => [cell, 20, top, 27, top + 22], given = [5, 45, 25, 53, 75];
    const prepared = prepareScan(boardImage(style, [clue(0, 18), clue(8), given]), "kenken", 4, 4);
    const values = prepared.entries.filter((e) => e.kind === "value");
    assert.deepEqual(values.map((e) => e.cell), [5], style);
    assert.deepEqual(prepared.unreadCells, [], style);
    assert.ok(y0 <= 0.12 && y1 >= 0.4 && y1 <= CAGE_CLUE_FLOOR, `${style}: the clues lie in the clue box, above the floor`);
    // A digit printed below the clue box of a head is still read.
    const below = prepareScan(boardImage(style, [clue(8), [8, 45, 50, 53, 85]]), "kenken", 4, 4);
    const read = below.entries.filter((e) => e.kind === "value");
    assert.deepEqual(read.map((e) => e.cell), [8], style);
    assert.equal(read[0].y, 250, `${style}: the mark at y 250, not the clue`);
  }
});
test("a given printed in a cage head is read whole, though its top reaches beside its clue", () => {
  for (const style of ["inset", "thick"]) {
    // Centred, as a printed given is: from 0.24 to 0.72 of the cell, beside a
    // clue reaching 0.34 (in cell 9, under a wide clue it nearly touches; in
    // cell 1, printed in two pieces, the upper one wholly above the cell's
    // middle). Cells 1, 8 and 9 are heads.
    const marks = [[1, 20, 12, 27, 34], [1, 46, 24, 54, 38], [1, 46, 41, 54, 72],
      [8, 20, 12, 27, 34], [8, 46, 24, 54, 72], [9, 14, 12, 70, 22], [9, 46, 24, 54, 72]];
    const prepared = prepareScan(boardImage(style, marks, [["h", 1], ["v", 0]]), "kenken", 4, 4);
    assert.deepEqual(sorted(prepared.cageAreas).map((cells) => cells[0]), [0, 1, 8, 9], style);
    const read = prepared.entries.filter((e) => e.kind === "value").map(({ cell, y, h }) => [cell, y, h]);
    assert.deepEqual(read, [[1, 24, 48], [8, 224, 48], [9, 224, 48]], style);
  }
});
test("cell value regions are unchanged outside cage boards", () => {
  // The same marks read as KenKen and as a Latin square: only the heads differ.
  const image = boardImage("inset", [[0, 20, 12, 27, 34], [5, 45, 25, 53, 75]]);
  const latin = prepareScan(image, "latinsquare", 4, 4).entries.filter((e) => e.kind === "value");
  assert.deepEqual(latin.map((e) => e.cell), [0, 5]);
  assert.equal(latin[0].y, 16, "a Latin square's value region starts at 0.16 of the cell");
});
test("every digit read on a cage board goes to digit review, with a note; elsewhere a confident digit does not", () => {
  const value = (cell, text) => ({ kind: "value", cell, text, confidence: 99, x: 0, y: 0, w: 8, h: 20 });
  const read = (type, entries, extra = {}) => puzzleFromReadings({ entries, black: Array(16).fill(false),
    meta: { rows: 4, cols: 4, boxes: false }, mask: new Uint8Array(400 * 400), width: 400, height: 400, ...extra }, type, 4, 4);
  // One cage per row, each summing to 10: Latin and Killer rules both hold.
  const rowsAsCages = [0, 4, 8, 12].map((head) => [head, head + 1, head + 2, head + 3]),
    labels = [0, 4, 8, 12].map((cell) => ({ kind: "label", cell, text: cell ? "10" : "10+", confidence: 95, cageLabel: true }));
  for (const type of ["kenken", "killersudoku"]) {
    const one = read(type, [value(0, "1"), ...labels], { cageAreas: rowsAsCages });
    assert.equal(one.puzzle.cells[0], 1, type);
    assert.deepEqual(one.cellUncertain, [0], type);
    assert.ok(one.notes.includes("1 highlighted digit was read in a cell of this cage puzzle. Cage puzzles rarely print digits in their cells, and part of a cage's clue can read as one. Check it against the photo, and clear it if it is not printed in the cell."), type);
    const two = read(type, [value(0, "1"), value(9, "3"), ...labels], { cageAreas: rowsAsCages });
    assert.deepEqual([...two.cellUncertain].sort((a, b) => a - b), [0, 9], type);
    assert.ok(two.notes.includes("2 highlighted digits were read in cells of this cage puzzle. Cage puzzles rarely print digits in their cells, and part of a cage's clue can read as one. Check each against the photo, and clear any that is not printed in its cell."), type);
    // The digit's flag is digit review's own: the cage review covers the cell too.
    assert.ok(two.cageUncertain.includes(0) && two.uncertain.includes(0), type);
    const none = read(type, labels, { cageAreas: rowsAsCages });
    assert.deepEqual(none.cellUncertain, [], type);
    assert.ok(!none.notes.some((note) => /cage puzzle\. Cage puzzles rarely/.test(note)), type);
  }
  const latin = read("latinsquare", [value(0, "1"), value(9, "3")]);
  assert.deepEqual(latin.cellUncertain, []);
});
