import { validateRetryCells, evidenceKey } from "./clue-recovery.js";
import { numericCropBounds } from './cell-boundaries.js';
import { targetPixels } from "./corner-targets.js";
import { createOCRRuntime } from "./ocr-runtime.js";
import { imagesMissing } from "./not-loaded.js";
import { visibleTimers } from "./visible-time.js";
import { blackCells, clashingDigits, lacksSum, FILLED_IN, makePuzzle, classify, misfit, CAGE_LIKE, isCage, playable, plural } from "./model.js";
import { mapAtlas, atlasLayout, voteDigit } from "./ocr-map.js";
import { separatedCrops, applySeparatedReading } from "./ocr-segments.js";
import { aspectEligible, aspectSamples, applyAspectReading } from "./ocr-aspect.js";
import { fraction, turnCorners, otsuCut, clueHeight } from "./geometry.js";
import { readOperator } from "./cage-operator.js";
import { confidentDigits, wayUpDigits, turnCue, cageSums, HALF_TURN_BAR, HALF_TURN_FLOOR, CAGE_TURN_FLOOR } from "./turn-cues.js";
const aborted = () => new DOMException("Scan cancelled", "AbortError");
// How long a still photograph's cage check (Scanner.cageTurn) may run,
// counted from the start of the page's first reading: three quarters of the
// 120 s the photo flow gives a whole Read (photo-flow.js), the rest left for
// decoding the photograph and stopping, since a Read that runs out of that
// loses its reading. The check's three readings take several times the first
// one's time, so a slow device keeps the first reading instead of timing out.
export const CAGE_TURN_BUDGET = 90000;
function imageOf(canvas) {
  return canvas
    .getContext("2d", { willReadFrequently: true })
    .getImageData(0, 0, canvas.width, canvas.height);
}
function canvasOf(image) {
  const c = document.createElement("canvas");
  c.width = image.width;
  c.height = image.height;
  c.getContext("2d").putImageData(
    new ImageData(image.data, image.width, image.height),
    0,
    0,
  );
  return c;
}
function otsuThreshold(g, width, x, y, w, h) {
  const histogram = new Uint32Array(256);
  for (let yy = y; yy < y + h; yy++)
    for (let xx = x; xx < x + w; xx++) histogram[g[yy * width + xx]]++;
  return otsuCut(histogram);
}
export function digitCrop(entry, g, imageWidth, imageHeight, cellWidth, cellHeight, cols) {
  const pad = Math.max(2, Math.round(Math.min(cellWidth, cellHeight) * 0.05)),
    { minX, maxX, minY, maxY } = numericCropBounds(entry, imageWidth, imageHeight, cellWidth, cellHeight, cols),
    x = Math.max(minX, entry.x - pad),
    y = Math.max(minY, entry.y - pad),
    right = Math.min(maxX, entry.x + entry.w + pad),
    bottom = Math.min(maxY, entry.y + entry.h + pad),
    width = Math.max(1, right - x),
    height = Math.max(1, bottom - y),
    threshold = otsuThreshold(g, imageWidth, x, y, width, height),
    canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d"),
    pixels = context.createImageData(width, height);
  for (let yy = 0; yy < height; yy++)
    for (let xx = 0; xx < width; xx++) {
      const source = g[(y + yy) * imageWidth + x + xx],
        foreground = entry.invert ? source > threshold : source <= threshold,
        value = foreground ? 0 : 255,
        at = 4 * (yy * width + xx);
      pixels.data[at] = pixels.data[at + 1] = pixels.data[at + 2] = value;
      pixels.data[at + 3] = 255;
    }
  context.putImageData(pixels, 0, 0);
  return canvas;
}
// A cage clue as measured on the corpus: the clue box scaled to 40 px high
// with a 16 px white margin, then binarized at its own Otsu threshold, which
// read 69-93% of clean and 60-85% of printed rendered clues in the atlas.
// Returns the binarized canvas for the atlas, and the clue's ink (1 per ink
// pixel) with its darker half, only when the caller needs an operator shape.
// Killer Sudoku uses the same binarized crop, but needs neither ink array.
export function cageLabelCrop(entry, rectified, withOperator = true) {
  const height = 40, scale = height / Math.max(1, entry.h), out = document.createElement("canvas");
  out.width = Math.max(1, Math.round(entry.w * scale)) + 32;
  out.height = height + 32;
  const context = out.getContext("2d");
  context.fillStyle = "#fff";
  context.fillRect(0, 0, out.width, out.height);
  context.imageSmoothingEnabled = true;
  context.imageSmoothingQuality = "high";
  context.drawImage(rectified, entry.x, entry.y, entry.w, entry.h, 16, 16, out.width - 32, height);
  const pixels = context.getImageData(0, 0, out.width, out.height), d = pixels.data, histogram = new Uint32Array(256);
  const lum = (i) => Math.round(0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]);
  // The threshold comes from the clue box alone. Counting the white margin
  // made it the light class, so a clue on grey paper (a dim photograph)
  // turned to solid ink, paper and all. The margin stays white, since the
  // cut is always below 255.
  for (let y = 16; y < 16 + height; y++)
    for (let x = 16; x < out.width - 16; x++) histogram[lum(4 * (y * out.width + x))]++;
  const cut = otsuCut(histogram);
  // The darker half of the ink lies below the midpoint of the cut and the
  // ink's mean: there blur no longer joins a division sign's dots to its bar.
  let ink = null, core = null, darker = cut;
  if (withOperator) {
    let inkCount = 0, inkSum = 0;
    for (let v = 0; v <= cut; v++) { inkCount += histogram[v]; inkSum += v * histogram[v]; }
    darker = inkCount ? (cut + inkSum / inkCount) / 2 : cut;
    ink = new Uint8Array(out.width * out.height);
    core = new Uint8Array(out.width * out.height);
  }
  for (let i = 0, k = 0; i < d.length; i += 4, k++) {
    const value = lum(i);
    d[i] = d[i + 1] = d[i + 2] = value <= cut ? 0 : 255;
    if (withOperator) {
      ink[k] = value <= cut ? 1 : 0;
      core[k] = value <= darker ? 1 : 0;
    }
  }
  context.putImageData(pixels, 0, 0);
  return { canvas: out, ink, core };
}
const SAMPLE_HEIGHT = 64,
  SAMPLE_PAD = 16,
  SAMPLE_GRAY_LIMIT = 150;
// Grayscale counterpart of digitCrop: same bounds, no binarization, dark
// digit on light ground for black-cell clues too.
function grayCrop(entry, g, imageWidth, imageHeight, cellWidth, cellHeight, cols) {
  const pad = Math.max(2, Math.round(Math.min(cellWidth, cellHeight) * 0.05)),
    { minX, maxX, minY, maxY } = numericCropBounds(entry, imageWidth, imageHeight, cellWidth, cellHeight, cols),
    x = Math.max(minX, entry.x - pad),
    y = Math.max(minY, entry.y - pad),
    width = Math.max(1, Math.min(maxX, entry.x + entry.w + pad) - x),
    height = Math.max(1, Math.min(maxY, entry.y + entry.h + pad) - y),
    canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d"),
    pixels = context.createImageData(width, height);
  for (let yy = 0; yy < height; yy++)
    for (let xx = 0; xx < width; xx++) {
      const source = g[(y + yy) * imageWidth + x + xx],
        value = entry.invert ? 255 - source : source,
        at = 4 * (yy * width + xx);
      pixels.data[at] = pixels.data[at + 1] = pixels.data[at + 2] = value;
      pixels.data[at + 3] = 255;
    }
  context.putImageData(pixels, 0, 0);
  return canvas;
}
function targetCrop(entry, g, imageWidth, grey = false) {
  const { values, w, h } = targetPixels(entry, g, imageWidth, grey), data = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < values.length; i++) {
    data[4 * i] = data[4 * i + 1] = data[4 * i + 2] = values[i];
    data[4 * i + 3] = 255;
  }
  return canvasOf({ data, width: w, height: h });
}
function sampleCanvas(source) {
  const scale = SAMPLE_HEIGHT / source.height,
    canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(source.width * scale)) + 2 * SAMPLE_PAD;
  canvas.height = SAMPLE_HEIGHT + 2 * SAMPLE_PAD;
  const context = canvas.getContext("2d");
  context.fillStyle = "#fff";
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.imageSmoothingEnabled = true;
  context.imageSmoothingQuality = "high";
  context.drawImage(source, SAMPLE_PAD, SAMPLE_PAD, canvas.width - 2 * SAMPLE_PAD, SAMPLE_HEIGHT);
  return canvas;
}
function sampleOf(source) { return sampleCanvas(source).toDataURL("image/png"); }
// Read narrow glyphs as characters and wide numeric clues as a single line.
// Both retain independent binary/grayscale evidence without dropping possible
// second or third digits. The atlas remains the third vote.
export function digitSamples(entries, crops, g, w, h, cw, ch, cols) {
  const digits = [...crops.keys()];
  const withGray = digits.length <= SAMPLE_GRAY_LIMIT,
    singles = [];
  let aspectBudget = 48; // At most 24 optional pairs, independent of the OCR-call ceiling.
  let segmentBudget = 72; // Bound optional raster packing independently of OCR calls.
  for (const i of digits) {
    // Two narrow neighbouring glyphs (for example "11") can still have a
    // portrait-shaped crop. Segmentation evidence beats the aspect heuristic.
    const psm = entries[i].glyphCount > 1 ||
      crops.get(i).width > crops.get(i).height * 0.85 ? "7" : "10";
    singles.push({ index: i, kind: "binary", psm, png: sampleOf(crops.get(i)) });
    if (withGray) {
      const target = entries[i].side, separated = entries[i].segments?.length <= segmentBudget
        ? separatedCrops(entries[i], g, w, h, cw, ch) : [];
      segmentBudget -= separated.length;
      const graySample = sampleCanvas(target ? targetCrop(entries[i], g, w, true) : grayCrop(entries[i], g, w, h, cw, ch, cols)),
        aspect = aspectBudget >= 2 && aspectEligible(entries[i]) ? aspectSamples(graySample) : [];
      aspectBudget -= aspect.length;
      singles.push({
        index: i,
        kind: "gray",
        psm,
        png: graySample.toDataURL("image/png"),
        ...(aspect.length ? { aspect } : {}),
        ...(separated.length ? { segments: separated.map(sampleOf) } : {}),
      });
    }
  }
  return singles;
}
// The atlas reading and the single-character readings vote per digit. A
// digit nobody could read keeps the atlas result, which downstream flags.
export function applyDigitVotes(entries, singles = []) {
  const byIndex = new Map();
  for (const single of singles) {
    if (!Number.isInteger(single?.index) || !entries[single.index]) continue;
    if (!byIndex.has(single.index)) byIndex.set(single.index, []);
    byIndex.get(single.index).push(single);
  }
  for (const [i, reads] of byIndex) {
    const entry = entries[i],
      original = { text: entry.text, confidence: entry.confidence },
      ordinary = [original, ...reads.filter((read) => read.kind !== "aspect")],
      whole = reads.filter((read) => !["segments", "aspect"].includes(read.kind)),
      prior = voteDigit([original, ...whole.filter((read) => read.kind !== "retry")]),
      vote = voteDigit([original, ...whole]);
    if (vote.text) {
      entry.text = vote.text;
      entry.confidence = !entry.recoveredMark && !entry.refinedCell && vote.unanimous &&
        (!reads.some((read) => read.kind === "retry") || (prior.unanimous && prior.text === vote.text))
        ? Math.max(90, vote.confidence) : 0;
    }
    applySeparatedReading(entry, ordinary);
    if (entry.glyphCount > 1 && /^\d+$/.test(entry.text) && entry.text.length < entry.glyphCount)
      entry.confidence = 0;
    applyAspectReading(entry, [original, ...reads]);
  }
  // Even a unanimous whole-crop truncation is not evidence that a detected
  // second glyph was blank. Keep the discrepancy visible if retries ran out.
  for (const entry of entries)
    if (entry.glyphCount > 1 && /^\d+$/.test(entry.text) && entry.text.length < entry.glyphCount)
      entry.confidence = 0;
}
function componentsForCages(mask, w, h, rows, cols, type) {
  const cw = w / cols,
    ch = h / rows,
    parent = Array.from({ length: rows * cols }, (_, i) => i),
    root = (i) => {
      while (parent[i] !== i) {
        parent[i] = parent[parent[i]];
        i = parent[i];
      }
      return i;
    };
  function boundary(r, c, vertical) {
    const x = vertical ? (c + 1) * cw : c * cw + 0.2 * cw,
      y = vertical ? r * ch + 0.2 * ch : (r + 1) * ch;
    const band = Math.max(1, Math.min(cw, ch) * 0.023),
      offset = Math.min(cw, ch) * 0.075;
    const strip = (d) =>
      vertical
        ? fraction(mask, w, h, x + d - band / 2, y, band, ch * 0.6)
        : fraction(mask, w, h, x, y + d - band / 2, cw * 0.6, band);
    if (type === "killersudoku")
      return Math.max(strip(-offset), strip(offset)) > 0.19;
    return Math.min(strip(-band * 1.2), strip(band * 1.2)) > 0.3;
  }
  for (let r = 0; r < rows; r++)
    for (let c = 0; c < cols; c++) {
      const i = r * cols + c;
      if (c < cols - 1 && !boundary(r, c, true)) parent[root(i)] = root(i + 1);
      if (r < rows - 1 && !boundary(r, c, false))
        parent[root(i)] = root(i + cols);
    }
  const groups = new Map();
  for (let i = 0; i < parent.length; i++) {
    const k = root(i);
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(i);
  }
  return [...groups.values()];
}
// OCR proposals must remain editable without relaxing the import/solver contract.
export function puzzleFromReadings({ entries, black, meta, mask, width, height, contrastAdjusted = false, unreadCells = [], cageAreas = null }, type, rows, cols) {
  const valueEntries = entries.filter((e) => ["value", "blackvalue"].includes(e.kind)),
    values = Array(rows * cols).fill(null),
    blackValueCells = new Set(),
    uncertain = new Set([...unreadCells, ...(meta.unsure ?? [])]),
    cageUncertain = new Set();
  for (const e of valueEntries) {
    if (/^\d{1,3}$/.test(e.text)) values[e.cell] = +e.text;
    if (e.kind === "blackvalue" && values[e.cell] !== null) blackValueCells.add(e.cell);
    if (values[e.cell] === null || e.confidence < 85 || e.recoveredMark || e.refinedCell) uncertain.add(e.cell);
  }
  const labels = entries.filter(
    (e) => e.kind === "label" && /^\d{1,12}[+\-xX*\/÷×=]?$/.test(e.text),
  );
  const signMarks = entries.filter((e) => ["hsign", "vsign"].includes(e.kind));
  const triangles = entries.filter(
    (e) => ["across", "down"].includes(e.kind) && /^\d{1,2}$/.test(e.text),
  );
  const suggested = classify({
    rows,
    cols,
    values,
    // By their shape: on 14 drawn Futoshiki pages the OCR read 7 of 111.
    signs: signMarks.filter((e) => e.chevron).length,
    signMarks: signMarks.length,
    labels: labels.length,
    operators: labels.filter((e) => /[+\-xX*\/÷×=]/.test(e.text)).length,
    // Black cells alone would name a path (classify), so one that was set by
    // hand is judged by its numbers: a Str8ts repeats them.
    black: ["hidato", "numbrix"].includes(type) ? 0 : black.filter(Boolean).length,
    blackNumbers: blackValueCells.size,
    triangles: triangles.length,
    boxes: meta.boxes,
    uneven: meta.uneven,
    dots: !meta.rows && !meta.cols,
  }),
    // Borders of two clearly different thicknesses and not one mark in a cell:
    // a cage puzzle whose clues Automatic does not see, and whose borders it
    // takes for a Sudoku's boxes. (Either alone says nothing: a third of the
    // newspapers' Sudokus have such borders.)
    cageLike = type === "auto" && Boolean(meta.uneven) && !valueEntries.length && !isCage(suggested.type);
  const chosen = type === "auto" ? suggested.type : type,
    puzzle = makePuzzle(chosen, rows, cols),
    notes = [],
    blackReadings = [];
  const max =
    chosen === "slitherlink"
      ? 4
      : ["hidato", "numbrix"].includes(chosen)
        ? rows * cols -
          (chosen === "hidato" ? black.filter(Boolean).length : 0)
        : chosen === "kakuro"
          ? 9
          : rows;
  if (chosen === "str8ts") puzzle.black = black.flatMap((v, i) => v ? [i] : []);
  puzzle.cells = values.map((v, i) => {
    if (black[i] && ["hidato", "kakuro"].includes(chosen) &&
        Number.isInteger(v) && v > 0) {
      // This family cannot represent a numbered black clue. Keep the evidence
      // for an explicit Str8ts correction and never silently confirm the loss.
      blackReadings.push({ cell: i, value: v });
      uncertain.add(i);
    }
    if (v !== null && (v > max || v < (chosen === "slitherlink" ? 0 : 1))) {
      uncertain.add(i);
      v = null;
    }
    if (black[i] && chosen === "str8ts") { if (v !== null) uncertain.add(i); return v ?? "#"; }
    if (black[i] && ["hidato", "kakuro"].includes(chosen)) return "#";
    return v;
  });
  // A digit far shorter than the grid's own clues is most likely a candidate
  // note the player wrote, one that candidateNotes, cutting at 0.4 before the
  // OCR, let through: keep the digit but highlight its cell. The clue height
  // comes from the digits read, which unread regions cannot skew, and needs
  // six of them.
  const digits = entries.filter((e) => e.kind === "value" && Number.isInteger(puzzle.cells[e.cell])),
    small = new Set();
  if (digits.length >= 6) {
    const reference = clueHeight(digits);
    for (const e of digits) if (e.h < 0.54 * reference) small.add(e.cell);
  }
  // Ahead of the per-sign and per-cage notes, which the eight-note limit
  // would otherwise let push it out.
  if (small.size)
    notes.push(small.size === 1
      ? "1 highlighted digit is much smaller than the grid's other clues, so it may be a pencil or app note. Clear it if it is not a printed clue."
      : `${small.size} highlighted digits are much smaller than the grid's other clues, so they may be pencil or app notes. Clear them if they are not printed clues.`);
  // A printed puzzle seldom gives almost half of its digits: 1 of the 203 real
  // newspaper Sudokus of the corpus does, and 9 of 10 of them with twenty digits
  // written in. In a Slitherlink nobody writes digits.
  if (playable(puzzle) && puzzle.cells.filter(Number.isInteger).length > 0.45 * puzzle.cells.filter((v) => v !== "#").length)
    notes.push(FILLED_IN);
  // A cage puzzle rarely prints a digit in its cells, and part of a cage's
  // clue can still read as one, with every reader agreeing. Its structural
  // review ("check cage") is about boundaries, targets and operators, and
  // saving a cage clears it, so every digit read on a cage board goes to
  // digit review. Its note goes ahead of the per-cage notes, as the one above.
  const cageDigits = isCage(chosen) ? puzzle.cells.flatMap((v, i) => (Number.isInteger(v) ? [i] : [])) : [];
  cageDigits.forEach((i) => uncertain.add(i));
  if (cageDigits.length)
    notes.push(cageDigits.length === 1
      ? "1 highlighted digit was read in a cell of this cage puzzle. Cage puzzles rarely print digits in their cells, and part of a cage's clue can read as one. Check it against the photo, and clear it if it is not printed in the cell."
      : `${cageDigits.length} highlighted digits were read in cells of this cage puzzle. Cage puzzles rarely print digits in their cells, and part of a cage's clue can read as one. Check each against the photo, and clear any that is not printed in its cell.`);
  if (chosen === "futoshiki") {
    // Every sign region is a proposal for review, never a confirmed clue: its
    // two cells go to structural review (the cage channel), not digit review,
    // since neither digit is in doubt. A clear chevron shape reads the sign
    // (readChevron: measured right on every rendered sign); otherwise the
    // OCR reading, if it is a sign; otherwise the region stays unread, since
    // dropping it would silently remove a printed constraint.
    const regions = entries.filter((e) => ["hsign", "vsign"].includes(e.kind)),
      read = (e) => e.chevron ?? (/^[<>^vV]$/.test(e.text) ? e.text : null);
    puzzle.inequalities = regions.flatMap((e) => {
      cageUncertain.add(e.cell); cageUncertain.add(e.other);
      const text = read(e);
      if (!text) return [];
      const smallerFirst = ["<", "^"].includes(text);
      return [{ less: smallerFirst ? e.cell : e.other, greater: smallerFirst ? e.other : e.cell }];
    });
    // What to do about them is said beside it while their cells are highlighted
    // (structuralReview in model.js).
    const unread = regions.filter((e) => !read(e)).length, proposed = regions.length - unread;
    if (regions.length)
      notes.push(`${plural(proposed, "inequality sign")} read for checking${unread ? `, ${unread} more could not be read` : ""}.`);
  }
  // A sum that was not read, or not as 1 to 45, stays out: the board shows "?"
  // there, and its note counts them (sumsToMend in model.js).
  if (chosen === "kakuro") {
    for (let i = 0; i < puzzle.cells.length; i++)
      if (puzzle.cells[i] === "#") {
        const clue = { cell: i };
        for (const d of ["across", "down"]) {
          const e = triangles.find((e) => e.cell === i && e.kind === d);
          if (e && +e.text >= 1 && +e.text <= 45) clue[d] = +e.text;
        }
        if (clue.across || clue.down) puzzle.clues.push(clue);
      }
    // Every sum is to be compared with the paper, also a missing one and a mark
    // that could not be read. A plain black cell prints nothing.
    for (const i of blackCells(puzzle))
      if (entries.some((e) => e.cell === i) || lacksSum(puzzle, i, "across") || lacksSum(puzzle, i, "down")) uncertain.add(i);
  }
  if (isCage(chosen)) {
    // An explicit cage type arrives partitioned (scan-analysis.js cagePartition).
    const areas = cageAreas ?? componentsForCages(mask, width, height, rows, cols, chosen);
    puzzle.cages = areas.flatMap((cells) => {
      const matches = labels
          .filter((e) => cells.includes(e.cell))
          .sort((a, b) => a.cell - b.cell),
        text = matches[0]?.text || "",
        target = Number.parseInt(text, 10),
        // The shape of the clue's ink names the operator before the OCR does:
        // the OCR reads a division sign as "+" and drops hyphens.
        op =
          chosen === "killersudoku"
            ? "+"
            : matches[0]?.operator || text.match(/[+\-xX*\/÷×=]/)?.[0] || "+";
      // Without a number, or with two, it shows "?", and the note below the board
      // counts such cages (sumsToMend in model.js).
      cells.forEach((i) => cageUncertain.add(i));
      const operator = op.replace(/[xX×]/, "*").replace("÷", "/");
      if ((["-", "/"].includes(operator) && cells.length !== 2) ||
          (operator === "=" && cells.length !== 1)) {
        // Do not invent a different operator or partition to make bad OCR
        // valid. Leave these cells uncovered so Solve requires a cage edit.
        notes.push(`A cage covering ${plural(cells.length, "cell")} has an incompatible “${text.match(/^\d*/)[0]}${op}” reading. Check its boundary, target and operator.`);
        return [];
      }
      return [{
        cells,
        target: matches.length === 1 && Number.isSafeInteger(target) && target > 0 ? target : null,
        op: operator,
      }];
    });
  }
  clashingDigits(puzzle).forEach((i) => uncertain.add(i));
  // Only now, after every other flag: the cells highlighted for their size
  // alone, which say nothing about how well the grid was read (confidentDigits).
  const noteSized = [...small].filter((cell) => !uncertain.has(cell) && !cageUncertain.has(cell));
  small.forEach((cell) => uncertain.add(cell));
  const needsReview =
    contrastAdjusted ||
    (type === "auto" && suggested.review) ||
    isCage(chosen) ||
    ["futoshiki", "kakuro", "hidato", "numbrix", "slitherlink", "str8ts"].includes(
      chosen,
    );
  if (contrastAdjusted)
    notes.unshift("Low-contrast photo adjusted for recognition. Check the printed clues and any black cells against the original photograph.");
  if (type === "auto") notes.unshift(cageLike ? CAGE_LIKE : suggested.reason);
  if (isCage(chosen))
    notes.unshift(
      "Cage recognition is experimental. Check the entire partition: missing boundaries can merge cages.",
    );
  if (blackReadings.length)
    notes.unshift("Digits were read on black cells. They remain highlighted; choosing Str8ts restores compatible numbered clues. Check these readings against the photograph.");
  if (["str8ts", "kakuro"].includes(chosen))
    notes.unshift(meta.unsure ? "The blocked cells look grey here: compare their pattern with the photograph. A plain one is marked only where its shade is not clear."
      : "Compare the pattern of black cells with the photograph: a plain one is not marked for checking.");
  // Marks in the cells and not one digit, sum or cage number read is a print the
  // app does not know, or an engine that failed, rather than a review task. The
  // note says what the user can do; the counts and the app's version are in the
  // report (scan-diagnostics.js).
  const unreadable = valueEntries.length >= 3 && !values.some(Number.isInteger) && !triangles.length && !labels.length;
  if (unreadable)
    notes.unshift("None of the printed marks could be read as a digit. Check the puzzle type, or enter the clues by hand. The app may not know this print.");
  return {
    puzzle,
    // The type this reading was asked as, and what it says of that type.
    asked: type,
    misfit: misfit(type, suggested.type, { values, signs: signMarks.filter((e) => e.chevron).length, labels: labels.length, black: black.filter(Boolean).length, boxes: meta.boxes }),
    cageLike,
    unreadable,
    blackReadings,
    markedCells: [...new Set([...unreadCells, ...valueEntries.map((entry) => entry.cell)])],
    uncertain: [...new Set([...uncertain, ...cageUncertain])],
    cellUncertain: [...uncertain],
    cageUncertain: [...cageUncertain],
    noteSized,
    needsReview,
    notes: [...new Set(notes)].slice(0, 8),
  };
}
export class Scanner {
  constructor() {
    this.epoch = 0;
    this.jobs = new Set();
    // One warm OCR engine and one geometry worker per scanner. Starting a
    // Tesseract worker and loading its language costs more than a whole read
    // on a phone, so successive reads must not pay it again.
    this.ocr = createOCRRuntime();
    this.geometryWorker = null;
    this.geometryBusy = false;
    // Like the OCR engine's, the image-processing deadline counts only the
    // time the page is visible (visible-time.js); app.js's task deadlines
    // run on these too.
    this.deadlines = visibleTimers();
  }
  prepare() { this.ocr.prepare(); }
  // Ends the work under way, and both workers. With `keepIdle` a worker that
  // has nothing to do stays for the page's next task. With `keepEngine` a busy
  // OCR engine stays too, for the next live frame: it finishes its call.
  cancel({ keepIdle = false, keepEngine = false } = {}) {
    this.epoch++;
    if (keepEngine) this.ocr.cancel();
    else if (!keepIdle || this.ocr.busy) this.ocr.dispose();
    for (const job of this.jobs) job.cancel();
    this.jobs.clear();
    if (!keepIdle && !keepEngine && this.geometryWorker) {
      this.geometryWorker.terminate(); this.geometryWorker = null; this.geometryBusy = false;
    }
  }
  geometry(op, options) {
    const payload = { op, ...options };
    return new Promise((resolve, reject) => {
      // Only one that has answered is kept for the next request.
      const answered = Boolean(this.geometryWorker) && !this.geometryBusy, worker = answered
        ? this.geometryWorker : new Worker(new URL("geometry-worker.js", import.meta.url), { type: "module" });
      if (!this.geometryWorker) this.geometryWorker = worker;
      if (this.geometryWorker === worker) this.geometryBusy = true;
      let settled = false;
      const end = (error, result) => {
        if (settled) return;
        settled = true;
        this.deadlines.clearTimer(timeout);
        this.jobs.delete(job);
        worker.onmessage = worker.onerror = worker.onmessageerror = null;
        if (!error && this.geometryWorker === worker) {
          this.geometryBusy = false;
        } else {
          worker.terminate();
          if (this.geometryWorker === worker) { this.geometryWorker = null; this.geometryBusy = false; }
        }
        error ? reject(error) : resolve(result);
      };
      const job = { cancel: () => end(aborted()) };
      const timeout = this.deadlines.setTimer(() => end(Error("Image processing timed out. Go online and retry.")), 180000);
      this.jobs.add(job);
      worker.onmessage = ({ data }) => {
        if (!data || typeof data !== "object" || !("result" in data || "error" in data)) return;
        end("error" in data ? Error(data.error || "Image processing failed") : null, data.result);
      };
      worker.onerror = e => end(answered ? Error(e.message || "Image processing failed") : imagesMissing(e.message));
      worker.onmessageerror = () => end(Error("Could not receive image processing results."));
      try {
        // Pixel buffers are fresh per request: transfer them instead of copying.
        worker.postMessage(payload, [payload.image, payload.judged].map((image) => image?.data?.buffer).filter(Boolean));
      } catch (error) { end(error); }
    });
  }
  // `thorough` runs the last-resort readings (inverted screens, continuous
  // runs, dot lattices). They cost a still photograph a fraction of a second
  // and would stall a live preview, which sees an unframed grid every frame,
  // if every look had them: only its closer looks do.
  // `judged`: the frame's usual copy, for the live camera's closer look: its
  // sharpness is what the camera's advice goes by, and no smaller copies are tried.
  detect(canvas, { thorough = true, rows = null, cols = null, judged = null } = {}) {
    return this.geometry("detect", { image: imageOf(canvas), thorough, rows, cols, ...(judged && { judged: imageOf(judged) }) });
  }
  readCells(canvas, corners, found, cells, onProgress = () => {}, options = {}) {
    const { type, rows, cols } = found.puzzle;
    const skipEvidence = Object.fromEntries((found.entries ?? []).filter(e => ["value", "blackvalue"].includes(e.kind)).map(e => [e.cell, e.evidence]));
    return this.read(canvas, corners, type, rows, cols, onProgress, { ...options, cells, skipEvidence, known: blackCells(found.puzzle) });
  }
  async read(canvas, corners, type, rows, cols, onProgress = () => {}, options = {}) {
    const targetCells = (options.cells ?? null) === null ? null : validateRetryCells(options.cells, rows, cols);
    if (targetCells && ['auto', 'kakuro', 'kenken', 'killersudoku'].includes(type))
      throw Error('Structural clues need a full scan and review.');
    this.cancel({ keepEngine: true });
    const epoch = this.epoch,
      check = () => {
        if (epoch !== this.epoch) throw aborted();
      };
    const found = await this.readOnce(canvas, corners, type, rows, cols, onProgress, options, targetCells, check);
    check();
    // Orientation is a property of a still photograph: a live preview keeps
    // the tracked corners, a targeted re-read keeps its grid's orientation, and
    // only a square grid reads the same size after a quarter turn.
    if (targetCells || options.orient === false || rows !== cols) return found;
    return this.orient(found, canvas, corners, type, rows, cols, onProgress, options, check);
  }
  // A photograph can reach the reader a quarter turn off: a phone labels a
  // page shot flat on a table with whatever way it happened to be held.
  // Printed clue glyphs are taller than wide, so the turn shows as glyphs
  // wider than tall, and as a poor reading. Both quarter turns are then read
  // and one is kept only when it reads clearly more confident digits. A half
  // turn keeps upright-shaped glyphs, so a poor reading of glyphs taller than
  // wide takes the half-turn check instead (halfTurn).
  async orient(found, canvas, corners, type, rows, cols, onProgress, options, check) {
    // A cage puzzle's digits are all under review, so its sums tell instead.
    if (isCage(type)) return this.cageTurn(found, canvas, corners, type, rows, cols, onProgress, options, check);
    const cue = turnCue(found), confident = confidentDigits(found);
    if (cue === "half")
      return this.halfTurn(found, canvas, corners, type, rows, cols, onProgress, options, check);
    if (cue !== "quarter") return found;
    let best = { found, confident, turns: 0 };
    for (const turns of [1, 3]) {
      check();
      onProgress("Checking which way up the photograph is…", null);
      check();
      let turned;
      try {
        turned = await this.readOnce(canvas, turnCorners(corners, turns), type, rows, cols, () => {},
          { onDiagnostic: options.onDiagnostic }, null, check);
      } catch (error) {
        // An optional orientation may have no readable clues or a failed
        // worker. Keep the best completed reading and try the other turn.
        // Cancellation/supersession, even when reported as an ordinary
        // error by a retired worker, must never return an obsolete reading.
        check();
        if (error?.name === "AbortError") throw error;
        continue;
      }
      check();
      const n = confidentDigits(turned);
      if (n > best.confident) best = { found: turned, confident: n, turns };
    }
    if (!best.turns || best.confident < Math.max(8, 2 * confident + 3)) return found;
    return {
      ...best.found,
      turns: best.turns,
      notes: [`The photograph was read turned a quarter turn ${best.turns === 1 ? "anticlockwise" : "clockwise"}: its digits read clearly better that way, so the crop corners were turned with it. Check the clues against the photograph.`, ...best.found.notes],
    };
  }
  // A page photographed upside down keeps upright-shaped glyphs and reads
  // poorly in a telling way: it still reads digits with confidence, but not
  // one with a 2, 3 or 5 (wayUpDigits). Only such a poor reading is read once
  // more half a turn round, and that reading is kept when it has at least
  // HALF_TURN_BAR numbers with a 2, 3 or 5 and reads clearly better: more
  // confident digits than the first, and at least HALF_TURN_FLOOR (or half
  // its value regions). A reading without one confident digit shows nothing
  // of the way up and is not read again.
  async halfTurn(found, canvas, corners, type, rows, cols, onProgress, options, check) {
    const confident = confidentDigits(found);
    if (!confident || wayUpDigits(found)) return found;
    check();
    onProgress("Checking which way up the photograph is…", null);
    check();
    let turned;
    try {
      turned = await this.readOnce(canvas, turnCorners(corners, 2), type, rows, cols, () => {},
        { onDiagnostic: options.onDiagnostic }, null, check);
    } catch (error) {
      // As for a quarter turn: an optional reading may fail, but never a
      // cancellation, and never with an obsolete reading returned.
      check();
      if (error?.name === "AbortError") throw error;
      return found;
    }
    check();
    const turnedConfident = confidentDigits(turned),
      turnedValues = turned.entries.filter((e) => e.kind === "value").length;
    if (wayUpDigits(turned) < HALF_TURN_BAR || turnedConfident <= confident
      || turnedConfident < Math.min(HALF_TURN_FLOOR, turnedValues / 2)) return found;
    return {
      ...turned,
      turns: 2,
      notes: ["The photograph was upside down: its digits read clearly better turned half a turn, so the crop corners were turned with it. Check the clues against the photograph.", ...turned.notes],
    };
  }
  // A cage puzzle (Killer, KenKen) chosen as the type shows its way up by its
  // sums (cageSums in turn-cues.js): a reading with a sum that can stand in
  // fewer than half its cages is read again in the other three quarter turns,
  // since nothing in it tells which. The turned reading with the most such
  // sums is kept only when it clearly reads better: at least CAGE_TURN_FLOOR
  // sums, sums in at least half its cages, and more than twice the first
  // reading's. A tie between two turns keeps the first reading. Like every
  // cage reading, a turned one waits for review. The check keeps to
  // CAGE_TURN_BUDGET, counted from the start of the first reading: once that
  // has run out it stops the turned reading in progress and keeps the first
  // reading, as a Read without the check would return it.
  async cageTurn(found, canvas, corners, type, rows, cols, onProgress, options, check) {
    const first = cageSums(found);
    if (first.sums >= first.cages / 2) return found;
    // A page of another type has no sums that a turn could find. Its digits show
    // that it stands upright, as they do for the half turn (wayUpDigits), but on
    // a cage board they are all under review.
    if (found.misfit && found.entries.filter((e) => e.kind === "value" && e.confidence >= 85 && /[235]/.test(e.text)).length >= HALF_TURN_BAR)
      return found;
    const left = CAGE_TURN_BUDGET - (found.timings?.total ?? 0);
    if (!(left > 0)) return found;
    let ranOut = false;
    // The budget stops only this check's own reading: once the read is
    // superseded, the work in progress belongs to a newer read. It stops it
    // as cancel({ keepEngine: true }) does, but leaves the read current.
    const budget = this.deadlines.setTimer(() => {
      try { check(); } catch { return; }
      ranOut = true;
      this.ocr.cancel();
      for (const job of this.jobs) job.cancel();
      this.jobs.clear();
    }, left);
    const turnCheck = () => {
      check();
      if (ranOut) throw aborted();
    };
    try {
      let best = { found, sums: first.sums, turns: 0 }, tie = false;
      for (const turns of [1, 2, 3]) {
        check();
        onProgress("Checking which way up the photograph is…", null);
        check();
        let turned;
        try {
          turned = await this.readOnce(canvas, turnCorners(corners, turns), type, rows, cols, () => {},
            { onDiagnostic: options.onDiagnostic }, null, turnCheck);
        } catch (error) {
          // As for the other turns: an optional reading may fail, but never a
          // cancellation, and never with an obsolete reading returned. A
          // reading stopped by the budget leaves the first reading.
          check();
          if (ranOut) return found;
          if (error?.name === "AbortError") throw error;
          continue;
        }
        check();
        if (ranOut) return found;
        const { sums, cages } = cageSums(turned);
        if (sums > best.sums) { best = { found: turned, sums, cages, turns }; tie = false; }
        else if (best.turns && sums === best.sums) tie = true;
      }
      if (!best.turns || tie || best.sums < Math.max(CAGE_TURN_FLOOR, 2 * first.sums + 1) || best.sums < best.cages / 2) return found;
      const how = best.turns === 2 ? "upside down: its cage sums read clearly better turned half a turn"
        : `read turned a quarter turn ${best.turns === 1 ? "anticlockwise" : "clockwise"}: its cage sums read clearly better that way`;
      return {
        ...best.found,
        turns: best.turns,
        notes: [`The photograph was ${how}, so the crop corners were turned with it. Check the cages against the photograph.`, ...best.found.notes],
      };
    } finally {
      this.deadlines.clearTimer(budget);
    }
  }
  async readOnce(canvas, corners, type, rows, cols, onProgress, { onPreview = () => {}, skipEvidence = {}, onDiagnostic = () => {}, known = null }, targetCells, check) {
    const started = performance.now();
    onDiagnostic({ stage: "preparing", reason: targetCells ? "targeted" : "full-read", targets: targetCells ?? [] });
    onProgress("Straightening the photograph…", null);
    const { image, meta, mask, g, black, entries: regions, contrastAdjusted, unreadCells, cageAreas } = await this.geometry(
      "prepare",
      {
        image: imageOf(canvas),
        corners,
        width: Math.min(1500, cols * 100),
        height: Math.min(1500, rows * 100),
        type,
        rows,
        cols,
        ...(targetCells && known ? { known } : {}),
      },
    );
    check();
    const entries = targetCells ? regions.filter(e => targetCells.includes(e.cell) && ['value', 'blackvalue'].includes(e.kind)) : regions;
    const prepared = performance.now();
    const w = image.width,
      h = image.height,
      cw = w / cols,
      ch = h / rows,
      rectified = canvasOf(image);
    const emptyRetry = () => ({
      ...puzzleFromReadings({ entries: [], black, meta, mask, width: w, height: h, contrastAdjusted, cageAreas,
        unreadCells: targetCells }, type, rows, cols),
      entries: [], targetCells, blackLayout: black.flatMap((v,i) => v ? [i] : []), rectified,
      ocrStats: { calls: 0, samples: 0 }, timings: { prepare: prepared - started, total: performance.now() - started },
    });
    if (targetCells && !entries.length) return emptyRetry();
    if (!entries.length)
      throw Error(
        "No printed clues found. Adjust the crop, dimensions or lighting.",
      );
    // One bounded atlas call for every region, plus cheap single-character
    // re-reads of the digits so that three readings can vote. The sparse-text
    // mode and character boxes preserve the original clue slots.
    const { tile, columns, rows: atlasRows } = atlasLayout(entries.length),
      atlas = document.createElement("canvas");
    atlas.width = columns * tile;
    atlas.height = atlasRows * tile;
    const ctx = atlas.getContext("2d");
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, atlas.width, atlas.height);
    // Numeric, inverted and cage-label entries have independent crops. Only
    // structural entries without those crops need a whole-grid binary image.
    let bw = null;
    const binaryCanvas = () => {
      if (bw) return bw;
      bw = document.createElement("canvas");
      bw.width = w; bw.height = h;
      const context = bw.getContext("2d"), pixels = context.createImageData(w, h);
      for (let i = 0; i < mask.length; i++) {
        const v = mask[i] ? 0 : 255;
        pixels.data[4 * i] = pixels.data[4 * i + 1] = pixels.data[4 * i + 2] = v;
        pixels.data[4 * i + 3] = 255;
      }
      context.putImageData(pixels, 0, 0);
      return bw;
    };
    const crops = new Map();
    entries.forEach((e, i) => {
      const isDigit = ["value", "blackvalue"].includes(e.kind),
        clue = e.cageLabel ? cageLabelCrop(e, rectified, type === "kenken") : null,
        // A Kakuro sum, white on black, is turned dark on white pixel by pixel:
        // canvas filters are unsupported in shipping Safari, where
        // ctx.filter = "invert(1)" is a silent no-op.
        cropped = isDigit || e.side || e.cageLabel,
        source = isDigit
          ? digitCrop(e, g, w, h, cw, ch, cols)
          : clue
            ? clue.canvas
            : e.side
              ? targetCrop(e, g, w)
              : binaryCanvas(),
        sx = cropped ? 0 : e.x,
        sy = cropped ? 0 : e.y,
        sw = cropped ? source.width : e.w,
        sh = cropped ? source.height : e.h,
        scale = Math.min((tile * 74) / 112 / sw, (tile * 72) / 112 / sh),
        dw = sw * scale,
        dh = sh * scale,
        x = (i % columns) * tile + (tile - dw) / 2,
        y = Math.floor(i / columns) * tile + (tile - dh) / 2;
      ctx.drawImage(source, sx, sy, sw, sh, x, y, dw, dh);
      if (isDigit || e.side) crops.set(i, source);
      // A KenKen clue's operator comes from the shape of its ink, which tells
      // a division sign and a hyphen from "+" (Killer clues are all sums).
      if (clue && type === "kenken") e.operator = readOperator(clue.ink, clue.canvas.width, clue.canvas.height, clue.core);
    });
    const singles = digitSamples(entries, crops, g, w, h, cw, ch, cols);
    const evidence = new Map();
    for (const single of singles) {
      if (!evidence.has(single.index)) evidence.set(single.index, []);
      evidence.get(single.index).push(single.png);
    }
    for (const [index, samples] of evidence) entries[index].evidence = evidenceKey(samples);
    if (targetCells && entries.every(e => e.evidence && e.evidence === skipEvidence[e.cell])) {
      onDiagnostic({ stage: 'checking', reason: 'identical-crops', targets: targetCells });
      return { ...emptyRetry(), identicalCrops: true };
    }
    onDiagnostic({ stage: 'reading', reason: targetCells ? 'targeted' : 'full-read', regions: entries.length, targets: targetCells ?? [] });
    check();
    onProgress("Loading printed-clue recognition…", null);
    const blob = await new Promise((resolve, reject) =>
      atlas.toBlob(
        (value) =>
          value
            ? resolve(value)
            : reject(Error("Could not encode the OCR atlas.")),
        "image/png",
      ),
    );
    check();
    const png = await blob.arrayBuffer();
    check();
    const packed = performance.now();
    // The atlas pass finishes long before the independent per-digit checks.
    // Offer it as a provisional, fully review-flagged reading so a live view
    // can show yellow clues early; only the checked transcription is returned.
    const data = await this.ocr.recognize({ png, singles }, onProgress, (atlasData) => {
      check();
      const readings = mapAtlas(atlasData, entries.length, columns, tile);
      const provisional = entries.map((entry, i) => ({ ...entry, text: readings[i].text, confidence: 0 }));
      onPreview({
        ...puzzleFromReadings({ entries: provisional, black, meta, mask, width: w, height: h, contrastAdjusted, unreadCells, cageAreas }, type, rows, cols),
        rectified, entries: provisional, refining: true, needsReview: true,
      });
    });
    check();
    const readings = mapAtlas(data, entries.length, columns, tile);
    entries.forEach((e, i) => {
      e.text = readings[i].text;
      e.confidence = readings[i].confidence;
    });
    applyDigitVotes(entries, data.singles);
    onDiagnostic({ stage: "checking", reason: "ocr-complete", regions: entries.length, read: entries.filter((e) => e.text).length, calls: data.ocrStats?.calls ?? 0 });
    return {
      ...puzzleFromReadings({ entries, black, meta, mask, width: w, height: h, contrastAdjusted, unreadCells, cageAreas }, type, rows, cols),
      rectified,
      entries,
      ...(targetCells ? { targetCells, blackLayout: black.flatMap((v,i) => v ? [i] : []) } : {}),
      retryCount: data.retryCount || 0,
      ocrStats: data.ocrStats,
      timings: { prepare: prepared - started, pack: packed - prepared, ocr: performance.now() - packed, total: performance.now() - started },
    };
  }
}
