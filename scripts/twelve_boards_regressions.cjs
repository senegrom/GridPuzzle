/* Twelve small boards, one of each family, the whole way that a person goes with them: printed on a page, chosen as a
   photograph, read, solved, and what the app then draws, on the board and over the photograph, read back and compared
   with what was printed. The detection, the recognizer and the solver are the real ones. */
const assert = require("node:assert/strict");
const { SMALL_PHONE, serve, engines, main, sleep } = require("./harness.cjs");

/* The boards as printed and as solved, two spaces between the rows; "." is a blank cell, "#" a black one. Each needs
   the rule of its own family (tests/app-solver.test.mjs), and has what its family draws: boxes that are not square,
   signs in four directions, all four operators, a cage with a corner and one of a single cell, both sums in one black
   cell, a black cell with a number and one without, numbers above the board's size, zeros beside the loop. The two cage
   boards are ones that are read well: a lone 1 as a cage's number often is not, nor 11 in Arial, nor a Killer's sum of
   one digit. */
const BOARDS = {
  sudoku: { boxes: [2, 3], cells: "1 . . . 5 .  . . 6 . . .  2 3 1 . . 4  . . . . 3 .  . . . 6 . .  . 4 . . . 2",
    answers: ["1 2 3 4 5 6  4 5 6 1 2 3  2 3 1 5 6 4  5 6 4 2 3 1  3 1 2 6 4 5  6 4 5 3 1 2"] },
  killersudoku: { boxes: [2, 3], cages: "a a a b b b  c c a d d b  e c f f d d  e c f f g g  e e h i i g  h h h i i g",
    numbers: "14 10 13 15 15 16 18 12 13", answers: ["5 6 2 3 1 4  3 4 1 6 5 2  4 5 6 2 3 1  2 1 3 5 4 6  6 3 4 1 2 5  1 2 5 4 6 3"] },
  diagonallatinsquare: { cells: "1 2 . 4  . . 1 .  . . . .  . . . .", answers: ["1 2 3 4  3 4 1 2  4 3 2 1  2 1 4 3"] },
  pandiagonallatinsquare: { cells: "1 2 3 4 .  . . 5 . .  . . . . .  . . . . .  . . . . .",
    answers: ["1 2 3 4 5  3 4 5 1 2  5 1 2 3 4  2 3 4 5 1  4 5 1 2 3"] },
  futoshiki: { cells: ". . . 4  3 . 1 .  . 1 . .  . . . .", signs: [[0, 1], [0, 4], [6, 5], [15, 11], [8, 12], [14, 13]], // the smaller cell first
    answers: ["1 2 3 4  3 4 1 2  2 1 4 3  4 3 2 1"] },
  kenken: { cages: "a b b c  a d e c  f d e e  f g g h", numbers: "1- 12* 2/ 3/ 10+ 5+ 2/ 3", answers: ["2 4 3 1  3 1 4 2  1 3 2 4  4 2 1 3"] },
  str8ts: { cells: "1 2 . .  . . 4 1  . 4 . .  # . . .", black: [7, 12], answers: ["1 2 3 4  2 3 4 1  3 4 1 2  # 1 2 3"] },
  hidato: { cells: "1 . . 5  10 # 3 .  # . . 7", answers: ["1 2 4 5  10 # 3 6  # 9 8 7"] },
  numbrix: { cells: "1 . . .  . . 6 .  9 . . 12", answers: ["1 2 3 4  8 7 6 5  9 10 11 12"] },
  kakuro: { cells: "# # # #  # # . .  # . . .  # . . .",
    sums: [[2, { down: 21 }], [3, { down: 23 }], [5, { across: 16, down: 5 }], [8, { across: 13 }], [12, { across: 20 }]],
    answers: ["# # # #  # # 7 9  # 2 5 6  # 3 9 8"] },
  slitherlink: { cells: "3 1 0 .  2 2 . 0  2 3 1 .", answers: ["3 1 0 .  2 2 . 0  2 3 1 ."], loop: "H00 H21 H30 H31 V00 V01 V10 V11 V20 V22" },
  latinsquare: { cells: "1 . . 4  2 3 . .  3 . 1 .  . 1 . .", answers: ["1 2 3 4  2 3 4 1  3 4 1 2  4 1 2 3"] },
  // And one more, for the button "Other solution".
  "latinsquare with two solutions": { cells: "1 2 3 4  2 1 4 3  3 4 . .  4 3 . .", answers: ["1 2 3 4  2 1 4 3  3 4 1 2  4 3 2 1", "1 2 3 4  2 1 4 3  3 4 2 1  4 3 1 2"] },
};
const table = (text) => text.split("  ").map((row) => row.split(" ").map((v) => (v === "." ? null : /\d/.test(v) ? Number(v) : v)));

/* A board as the app has it, and its solutions. */
function puzzleOf(name) {
  const { boxes, cages, numbers, signs = [], sums = [], black = [], cells = cages.replace(/\w/g, ".") } = BOARDS[name], rows = table(cells), areas = {};
  if (cages) table(cages).flat().forEach((letter, i) => (areas[letter] ??= []).push(i));
  return { version: 1, type: name.split(" ")[0], rows: rows.length, cols: rows[0].length, ...(boxes && { boxRows: boxes[0], boxCols: boxes[1] }),
    cells: rows.flat(), black,
    cages: Object.values(areas).map((cells, k) => ({ cells, target: parseInt(numbers.split(" ")[k], 10), op: numbers.split(" ")[k].match(/\D/)?.[0] ?? "+" })),
    inequalities: signs.map(([less, greater]) => ({ less, greater })),
    clues: sums.map(([cell, sum]) => ({ cell, ...sum })) };
}
const solutionsOf = (name) => BOARDS[name].answers.map((answer) => ({ cells: table(answer).flat(),
  edges: (BOARDS[name].loop?.split(" ") ?? []).map(([way, row, column]) => [way, Number(row), Number(column)]) }));

const blackCells = ({ cells, black }) => cells.flatMap((value, i) => (value === "#" || black.includes(i) ? [String(i)] : []));
/* The sides of its cells at which a cage ends, as [cell, side]. */
const cageEnds = ({ rows, cols }, { cells }) => cells.flatMap((i) => [
  ["top", i - cols, i < cols], ["bottom", i + cols, i >= (rows - 1) * cols], ["left", i - 1, i % cols === 0], ["right", i + 1, i % cols === cols - 1],
].filter(([, next, outside]) => outside || !cells.includes(next)).map(([side]) => [i, side]));

// The page: cells of 90 px and a margin of 60.
const CELL = 90, MARGIN = 60;
/* Prints a board as a newspaper does. Runs in the browser. */
function print({ puzzle: { type, rows, cols, boxRows = rows, boxCols = cols, cells, black, cages, inequalities, clues }, ends, CELL, MARGIN }) {
  const canvas = document.createElement("canvas"), context = canvas.getContext("2d"), ink = "#141414", paper = "#f7f7f5",
    killer = type === "killersudoku", place = (i) => [i % cols, Math.floor(i / cols)];
  // Places are counted in cells, thicknesses and heights in pixels.
  const line = (x, y, toX, toY, width, colour = ink) => {
    context.strokeStyle = colour; context.lineWidth = width;
    context.beginPath(); context.moveTo(x * CELL, y * CELL); context.lineTo(toX * CELL, toY * CELL); context.stroke();
  };
  const write = (text, x, y, height, colour = ink) => {
    context.fillStyle = colour; context.font = `${height}px "DejaVu Sans", Arial, sans-serif`;
    context.fillText(String(text), x * CELL, y * CELL);
  };
  canvas.width = cols * CELL + 2 * MARGIN; canvas.height = rows * CELL + 2 * MARGIN;
  context.fillStyle = paper; context.fillRect(0, 0, canvas.width, canvas.height);
  context.translate(MARGIN, MARGIN);
  context.textAlign = "center"; context.textBaseline = "middle";
  context.fillStyle = ink;
  cells.forEach((value, i) => { if (value === "#" || black.includes(i)) context.fillRect(...place(i).map((v) => v * CELL), CELL, CELL); });
  if (type === "slitherlink")
    for (let r = 0; r <= rows; r++) for (let c = 0; c <= cols; c++) { context.beginPath(); context.arc(c * CELL, r * CELL, 4, 0, 7); context.fill(); }
  else {
    // Lines of 2 px come out as 2 or 3 in the reading, and uneven ones pass for a Sudoku's boxes. In a KenKen thick lines
    // are its cages.
    const thin = type === "kenken" ? 2 : 3;
    for (let c = 0; c <= cols; c++) line(c, 0, c, rows, c % boxCols ? thin : 6);
    for (let r = 0; r <= rows; r++) line(0, r, cols, r, r % boxRows ? thin : 6);
  }
  cells.forEach((value, i) => { const [x, y] = place(i); if (Number.isInteger(value)) write(value, x + 0.5, y + 0.52, 40, black.includes(i) ? "#fff" : ink); });
  for (const { cell, across, down } of clues) {
    const [x, y] = place(cell);
    line(x, y, x + 1, y + 1, 1.5, "#fff");
    if (across) write(across, x + 0.7, y + 0.26, 24, "#fff");
    if (down) write(down, x + 0.31, y + 0.75, 24, "#fff");
  }
  // A Killer's cages have a broken line inside their edge, a KenKen's a thick one on it.
  const inset = killer ? 0.08 : 0, sides = { top: [0, 0, 1, 0], bottom: [0, 1, 1, 1], left: [0, 0, 0, 1], right: [1, 0, 1, 1] };
  context.setLineDash(killer ? [7, 4] : []);
  for (const [cell, side] of ends) {
    const [x, y] = place(cell), [x1, y1, x2, y2] = sides[side].map((v) => inset + v * (1 - 2 * inset));
    line(x + x1, y + y1, x + x2, y + y2, killer ? 2.5 : 6);
  }
  context.setLineDash([]);
  context.textAlign = "left";
  for (const { cells, target, op } of cages) {
    const [x, y] = place(cells[0]), sign = killer || cells.length === 1 ? "" : { "+": "+", "*": "×", "-": "−", "/": "÷" }[op];
    // (Smaller than this, a KenKen's ÷ in Arial is read as +.)
    write(`${target}${sign}`, x + (killer ? 0.14 : 0.12), y + 0.24, killer ? 20 : 29);
  }
  // A sign stands in a gap of the line, its tip towards the smaller cell.
  for (const { less, greater } of inequalities) {
    const [x, y] = place(less), [toX, toY] = place(greater), dx = toX - x, dy = toY - y, atX = (x + toX + 1) / 2, atY = (y + toY + 1) / 2;
    context.fillStyle = paper; context.fillRect(atX * CELL - 13, atY * CELL - 13, 26, 26);
    for (const side of [-0.12, 0.12]) line(atX - 0.09 * dx, atY - 0.09 * dy, atX + 0.09 * dx + side * dy, atY + 0.09 * dy + side * dx, 3);
  }
  return canvas.toDataURL("image/png").split(",")[1];
}

/* What the board shows, by the places where it is, counted in cells from the board's upper left corner: the middles of
   its texts and of the loop's lines, the lines around boxes, points along the cages' lines, and the cells that are dark.
   Runs in the browser. */
function boardShown() {
  const all = (selector) => [...document.getElementById("board").querySelectorAll(selector)], cells = all(".cell-hit"),
    size = cells[0].getBBox().width,
    box = (node) => { const { x, y, width, height } = node.getBBox(); return { x: x / size, y: y / size, width: width / size, height: height / size }; },
    middle = (node) => { const { x, y, width, height } = box(node); return { x: x + width / 2, y: y + height / 2 }; },
    dark = (node) => getComputedStyle(node).fill.match(/[\d.]+/g).slice(0, 3).reduce((sum, v) => sum + Number(v), 0) < 384;
  return {
    texts: all("[data-cell] text").map((node) => ({ text: node.textContent, ...middle(node), legible: dark(node) !== dark(node.parentNode.querySelector(".cell-hit")) })),
    loose: all("text").filter((node) => !node.closest("[data-cell]")).map((node) => ({ text: node.textContent, ...middle(node) })),
    dark: cells.flatMap((cell, i) => (dark(cell) ? [i] : [])),
    loop: all(".loop-edge").map(middle),
    boxes: all(".box-line").map(box),
    cages: all(".cage-line").flatMap((path) => Array.from({ length: Math.ceil(path.getTotalLength() / size * 20) }, (_, k) => {
      const { x, y } = path.getPointAtLength((k + 0.5) * size / 20); return { x: x / size, y: y / size };
    })),
  };
}

/* Keeps in window.drawnOnPhoto what has been written and drawn over the photograph since that itself was drawn last, with
   places as shares of the picture's width and height. Runs in the browser. */
function watchPhoto() {
  const context = CanvasRenderingContext2D.prototype;
  for (const call of ["drawImage", "fillText", "moveTo", "lineTo"]) {
    const original = context[call];
    context[call] = function (...args) {
      if (this.canvas.id === "solution-photo") {
        if (call === "drawImage") window.drawnOnPhoto = [];
        else {
          const [x, y] = call === "fillText" ? args.slice(1) : args, at = this.getTransform().transformPoint({ x, y });
          window.drawnOnPhoto.push({ call, text: String(args[0]), x: at.x / this.canvas.width, y: at.y / this.canvas.height });
        }
      }
      return original.apply(this, args);
    };
  }
}

// Names for places, the same for what is seen and what is expected.
const PARTS = [["top left", "top", "top right"], ["left", "middle", "right"], ["bottom left", "bottom", "bottom right"]];
const naming = (cols) => ({
  mark: ({ text, x, y }) => `${text} at the ${PARTS[Math.floor(3 * (y % 1))]?.[Math.floor(3 * (x % 1))]} of cell ${Math.floor(y) * cols + Math.floor(x)}`,
  // A sign stands on the line between two cells.
  sign: ({ text, x, y }) => `${text} at ${Math.round(2 * x) / 2}, ${Math.round(2 * y) / 2}`,
  edge: ({ x, y }) => (Math.abs(x - Math.round(x)) < 0.2 ? `V${Math.floor(y)}${Math.round(x)}` : `H${Math.round(y)}${Math.floor(x)}`),
});

/* The problems between what is there and what should be, in words. */
function compare(what, seen, wanted) {
  const extra = [...seen], missing = wanted.filter((mark) => { const at = extra.indexOf(mark); if (at >= 0) extra.splice(at, 1); return at < 0; });
  const list = (marks) => `${marks.slice(0, 4).join("; ")}${marks.length > 4 ? " …" : ""}`;
  return missing.length || extra.length ? [`${what}: ${missing.length} missing (${list(missing)}), ${extra.length} that should not be there (${list(extra)})`] : [];
}

/* Whether the board shows this puzzle and this solution, and nothing else. */
async function checkBoard(page, puzzle, solution) {
  const { type, rows, cols, cages, inequalities, clues } = puzzle, shown = await page.evaluate(boardShown), { mark, sign, edge } = naming(cols),
    middle = (text, i, down = 0.5, across = 0.5) => mark({ text, x: i % cols + across, y: Math.floor(i / cols) + down }),
    numbers = solution.cells.flatMap((value, i) => (Number.isInteger(value) ? [middle(value, i)] : [])),
    sums = clues.flatMap(({ cell, across, down }) => [...(across ? [middle(across, cell, 0.1, 0.9)] : []), ...(down ? [middle(down, cell, 0.9, 0.1)] : [])]),
    signs = inequalities.map(({ less, greater }) => {
      const [x, y, toX, toY] = [less % cols, Math.floor(less / cols), greater % cols, Math.floor(greater / cols)];
      return sign({ text: y === toY ? (x < toX ? "<" : ">") : y < toY ? "⌃" : "⌄", x: (x + toX + 1) / 2, y: (y + toY + 1) / 2 });
    }),
    labels = cages.map(({ cells, target, op }) =>
      middle(`${target}${type === "kenken" && cells.length > 1 ? { "*": "×", "/": "÷" }[op] ?? op : ""}`, Math.min(...cells), 0.1, 0.1)),
    // The sides along whose middle a cage's line runs, inside its cell.
    sides = new Set(shown.cages.flatMap(({ x, y }) => {
      const cell = Math.floor(y) * cols + Math.floor(x), [across, down] = [x % 1, y % 1], along = (v) => v > 0.35 && v < 0.65;
      return Object.entries({ top: along(across) && down < 0.2, bottom: along(across) && down > 0.8, left: along(down) && across < 0.2, right: along(down) && across > 0.8 })
        .flatMap(([side, is]) => (is ? [`${side} of cell ${cell}`] : []));
    })),
    boxLines = puzzle.boxRows
      ? [...Array(rows / puzzle.boxRows + 1).keys()].map((k) => `under row ${k * puzzle.boxRows}`).concat([...Array(cols / puzzle.boxCols + 1).keys()].map((k) => `behind column ${k * puzzle.boxCols}`))
      : [];
  return [
    ...compare("numbers and sums", shown.texts.map(mark), [...numbers, ...sums]),
    ...compare("too pale to read", shown.texts.filter(({ legible }) => !legible).map(mark), []),
    ...compare(type === "futoshiki" ? "signs" : "cage numbers", shown.loose.map(type === "futoshiki" ? sign : mark), [...signs, ...labels]),
    ...compare("black cells", shown.dark.map(String), blackCells(puzzle)),
    ...compare("the loop", shown.loop.map(edge), type === "slitherlink" ? solution.edges.map((e) => e.join("")) : []),
    ...compare("box lines", shown.boxes.map(({ x, y, width, height }) => (width > height ? `under row ${Math.round(y)}` : `behind column ${Math.round(x)}`)), boxLines),
    ...compare("cage lines", [...sides], cages.flatMap((cage) => cageEnds(puzzle, cage)).map(([cell, side]) => `${side} of cell ${cell}`)),
  ].map((problem) => `board, ${problem}`);
}

/* Whether the photograph shows the answers in their cells, or the loop on its dots, and nothing else over the print. */
async function checkPhoto(page, puzzle, solution, photograph) {
  const { rows, cols, cells } = puzzle, { mark, edge } = naming(cols), loop = solution.edges.map((e) => e.join(""));
  await page.click("#photo-view");
  assert.ok(await page.locator("#solution-photo").isVisible());
  const drawn = (await page.evaluate(() => window.drawnOnPhoto)).map(({ x, y, ...rest }) => ({ ...rest,
    x: (x * (cols * CELL + 2 * MARGIN) - MARGIN) / CELL, y: (y * (rows * CELL + 2 * MARGIN) - MARGIN) / CELL }));
  // The middles of the cells and, with a loop, of all lines between two dots: where the solution is drawn the photograph
  // has changed enough to be seen, elsewhere not at all.
  const middles = (n, m, across, down) => Array.from({ length: n * m }, (_, k) => ({ x: k % n + across, y: Math.floor(k / n) + down })),
    spots = [
      ...middles(cols, rows, 0.5, 0.5).map((spot, i) => ({ ...spot, side: 0.6, name: `cell ${i}`, marked: !loop.length && cells[i] === null })),
      ...(loop.length ? [...middles(cols, rows + 1, 0.5, 0), ...middles(cols + 1, rows, 0, 0.5)] : [])
        .map((spot) => ({ ...spot, side: 0.2, name: edge(spot), marked: loop.includes(edge(spot)) })),
    ];
  const changed = await page.evaluate(async ({ photograph, spots, CELL, MARGIN }) => {
    const image = new Image(); image.src = `data:image/png;base64,${photograph}`; await image.decode();
    const view = document.getElementById("solution-photo"), before = document.createElement("canvas");
    before.width = view.width; before.height = view.height;
    before.getContext("2d").drawImage(image, 0, 0, view.width, view.height);
    return spots.filter(({ x, y, side, marked }) => {
      const at = [x, y].map((v) => Math.round(MARGIN + (v - side / 2) * CELL)), size = Math.round(side * CELL),
        [a, b] = [before, view].map((canvas) => canvas.getContext("2d").getImageData(...at, size, size).data),
        beyond = (difference) => a.filter((v, k) => Math.abs(v - b[k]) > difference).length;
      return marked ? beyond(60) > 0.02 * a.length : beyond(8) > 0;
    }).map(({ name }) => name);
  }, { photograph, spots, CELL, MARGIN });
  await page.click("#clean-view");
  const ends = drawn.filter(({ call }) => call !== "fillText"),
    lines = ends.filter((_, k) => k % 2 === 0).map((from, k) => edge({ x: (from.x + ends[2 * k + 1].x) / 2, y: (from.y + ends[2 * k + 1].y) / 2 }));
  return [
    ...compare("answers", drawn.filter(({ call }) => call === "fillText").map(mark),
      loop.length ? [] : cells.flatMap((value, i) => (value === null ? [mark({ text: solution.cells[i], x: i % cols + 0.5, y: Math.floor(i / cols) + 0.5 })] : []))),
    ...compare("the loop", lines, loop),
    ...compare("places that look changed", changed, spots.filter(({ marked }) => marked).map(({ name }) => name)),
  ].map((problem) => `photograph, ${problem}`);
}

/* The marks of a board by their places, as printed or as read. */
function marksOf({ cells, cages, inequalities, clues }) {
  const marks = new Map(), sorted = (list) => [...list].sort((a, b) => a - b);
  cells.forEach((value, i) => { if (Number.isInteger(value)) marks.set(`number in cell ${i}`, { value, cells: [i] }); });
  for (const { cells, target, op } of cages) marks.set(`cage ${sorted(cells)}`, { value: `${target}${cells.length > 1 ? op : ""}`, cells });
  for (const { less, greater } of inequalities) marks.set(`sign ${sorted([less, greater])}`, { value: `${less}<${greater}`, cells: [less, greater] });
  for (const { cell, ...sums } of clues) for (const [way, value] of Object.entries(sums)) if (value) marks.set(`sum ${way} of cell ${cell}`, { value, cells: [cell] });
  return marks;
}
// How many marks of a board may be misread, if they are highlighted: more of a cage puzzle's small numbers. None is, in
// either engine, in DejaVu Sans or Arial.
const misreadable = ({ cages }) => (cages.length ? 2 : 1);

const state = (page) => page.evaluate(() => window.getState());
async function solve(page) {
  await page.click("#solve");
  if (await page.locator("#confirm-dialog").isVisible()) await page.click("#confirm-solve");
  await page.waitForFunction(() => !window.getState().busy && window.getState().result, null, { timeout: 60000 });
  return (await state(page)).result;
}
/* A solver's answer in words, so that two can be compared. */
const answer = ({ status, solutions = [] }) => [status, ...solutions.map(({ cells, edges }) => `${cells.join(" ")} ${edges.map(String).sort().join(" ")}`)];

/* The page's workers for pictures: Playwright has one object for each that runs. */
const helpers = (page) => page.workers().filter((worker) => /(geometry|ocr-host)-worker/.test(worker.url()));
const until = async (page, done, what) => {
  for (const start = Date.now(); !done(helpers(page)); await sleep(50))
    assert.ok(Date.now() - start < 10000, `${what}: ${helpers(page).map((worker) => worker.url())}`);
};

/* The app goes to the background, or comes back. Returns whether a task runs. */
const away = (page, hidden) => page.evaluate((hidden) => {
  Object.defineProperty(document, "hidden", { configurable: true, value: hidden });
  document.dispatchEvent(new Event("visibilitychange"));
  return window.getState().busy;
}, hidden);

/* One board from its print to the photograph with its solution. Returns what went wrong, in words. */
async function wholeWay(page, name, result) {
  const puzzle = puzzleOf(name), solutions = solutionsOf(name),
    photograph = await page.evaluate(print, { puzzle, ends: puzzle.cages.flatMap((cage) => cageEnds(puzzle, cage)), CELL, MARGIN });
  await page.selectOption("#puzzle-type", puzzle.type);
  // The line of the board before must not pass for this one's.
  await page.evaluate(() => { document.getElementById("status-text").textContent = ""; });
  const before = helpers(page);
  await page.setInputFiles("#photo-file", { name: "page.png", mimeType: "image/png", buffer: Buffer.from(photograph, "base64") });
  await page.waitForFunction(() => /^(Grid found|This may be the grid|No grid found)/.test(document.getElementById("status-text").textContent));
  const found = await page.textContent("#status-text"), size = `${await page.inputValue("#rows")} x ${await page.inputValue("#cols")}`;
  if (found !== "Grid found." || size !== `${puzzle.rows} x ${puzzle.cols}`) return [`the detection says "${found}", ${size}`];

  // Two helpers of this photograph's own are there for its Read, which leaves them running.
  await until(page, (now) => now.length === 2 && !now.some((worker) => before.includes(worker)), "its two helpers after the grid was found");
  const own = helpers(page), start = Date.now();
  await page.click("#read-photo");
  if (!before.length) { // the first boards' Reads go on through an app switch
    assert.equal(await away(page, true), true, "the Read runs"); await away(page, false);
  }
  await page.waitForFunction(() => !window.getState().busy, null, { timeout: 120000 });
  assert.deepEqual(helpers(page).map((worker) => own.indexOf(worker)), [0, 1], "the Read used and left the helpers that were there");
  const read = await state(page), flagged = new Set(read.uncertain), text = await page.textContent("#status-text");
  if (text !== "Puzzle read.") return [`not read: ${text}`];
  const printed = marksOf(puzzle), got = marksOf(read.puzzle),
    wrong = [...new Set([...printed.keys(), ...got.keys()])].filter((place) => printed.get(place)?.value !== got.get(place)?.value),
    unmarked = wrong.filter((place) => (printed.get(place) ?? got.get(place)).cells.some((i) => !flagged.has(i))),
    say = (places) => places.map((place) => `${place}: ${got.get(place)?.value ?? "nothing"} for ${printed.get(place)?.value ?? "nothing"}`);
  Object.assign(result, { printed: printed.size, misread: say(wrong), milliseconds: Date.now() - start });
  const problems = compare("black cells as read", blackCells(read.puzzle), blackCells(puzzle));
  if (unmarked.length) problems.push(`misread and not highlighted: ${say(unmarked).join("; ")}`);
  // A KenKen's cages are all highlighted, misread or not. So beside a number that is read right no sign may be wrong.
  const number = (mark) => parseInt(mark?.value, 10),
    signs = wrong.filter((place) => place.startsWith("cage") && number(got.get(place)) === number(printed.get(place)));
  if (signs.length) problems.push(`signs misread: ${say(signs).join("; ")}`);
  if (wrong.length > misreadable(puzzle)) problems.push(`${wrong.length} marks misread: ${say(wrong).join("; ")}`);

  // A misread board gives way to the true one, and with it goes the photograph.
  const right = !wrong.length && !problems.length;
  if (!right) await page.evaluate(async (puzzle) => (await import("./app.js")).loadPuzzle(puzzle), puzzle);
  const solved = await solve(page),
    other = compare("the solver's answer", answer(solved), answer({ status: solutions.length > 1 ? "multiple" : "unique", solutions }));
  if (other.length) return [...problems, ...other];
  for (const [k, solution] of solved.solutions.entries()) {
    if (k) await page.click("#next-solution");
    problems.push(...await checkBoard(page, puzzle, solution));
    if (right) problems.push(...await checkPhoto(page, puzzle, solution, photograph));
  }
  result.photographSeen = right;
  return problems;
}

async function run() {
  const server = await serve({ pages: true });
  try {
    await engines("twelve-boards.json", async (page, report, engine) => {
      report.boards = [];
      await page.goto(server.base);
      await page.waitForSelector('body[data-ready="true"]');
      await page.evaluate(async () => { window.getState = (await import("./app.js")).getState; });
      await page.evaluate(watchPhoto);
      await page.locator("#auto-solve").evaluate((box) => { box.checked = false; });
      for (const name of Object.keys(BOARDS)) {
        const result = { name }; report.boards.push(result);
        result.problems = await wholeWay(page, name, result);
        const { printed = 0, misread = [], milliseconds, photographSeen, problems } = result;
        // An app switch with nothing running ends the first board's helpers, a new photograph the others'.
        if (report.boards.length === 1) {
          await away(page, true); await until(page, (now) => !now.length, "in the background the page has no helpers"); await away(page, false);
        }
        console.log(`${engine}/${name}: ${printed - misread.length}/${printed} marks, ${milliseconds}ms${photographSeen ? "" : ", photograph not looked at"}${problems.length ? `, ${problems.length} PROBLEMS` : ""}`);
      }
      await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent("pagehide", { persisted: true })));
      await until(page, (now) => !now.length, "leaving the page ends its helpers");
      assert.deepEqual(report.boards.flatMap(({ name, problems }) => problems.map((problem) => `${name}: ${problem}`)), [], `${engine}: what was printed and what is shown differ`);
    }, { context: SMALL_PHONE });
  } finally {
    server.close();
  }
}
module.exports = { run, BOARDS, puzzleOf, solutionsOf };
main(module, run);
