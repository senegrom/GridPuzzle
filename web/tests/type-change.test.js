import test from "node:test";
import assert from "node:assert/strict";
import { changePuzzleType, checkShape, makePuzzle, normalizePuzzle, sameMarks } from "../model.js";
import { puzzleFromReadings } from "../scanner.js";

function automaticBlackGrid() {
  return puzzleFromReadings({
    entries: [{ kind: "value", cell: 0, text: "1", confidence: 99 }],
    black: [false, false, false, false, true, false, false, false, false],
    meta: { boxes: false, rows: 3, cols: 3 },
    mask: new Uint8Array(900), width: 30, height: 30,
  }, "auto", 3, 3).puzzle;
}

test("an automatic Hidato proposal can become Str8ts without losing readings", () => {
  const proposal = automaticBlackGrid(), before = structuredClone(proposal);
  assert.equal(proposal.type, "hidato");
  assert.deepEqual(proposal.black, []);
  const corrected = changePuzzleType(proposal, "str8ts");
  assert.equal(corrected.type, "str8ts");
  assert.deepEqual(corrected.black, [4]);
  assert.deepEqual(corrected.cells, before.cells);
  assert.doesNotThrow(() => checkShape(corrected));
  assert.deepEqual(proposal, before, "conversion must not mutate the undo snapshot");
  corrected.cells[0] = 2;
  corrected.black.push(0);
  assert.deepEqual(proposal, before, "the converted board must own its arrays");
});

test("all existing blocked positions become Str8ts black metadata in row-major order", () => {
  const p = makePuzzle("hidato", 4);
  p.cells[0] = "#";
  p.cells[6] = "#";
  p.cells[15] = "#";
  p.cells[2] = 4;
  const corrected = changePuzzleType(p, "str8ts");
  assert.deepEqual(corrected.black, [0, 6, 15]);
  assert.deepEqual(corrected.cells, p.cells);
});

test("switching an existing Str8ts board preserves numbered black clues", () => {
  const p = makePuzzle("str8ts", 3);
  p.black = [0, 4];
  p.cells[0] = 2;
  p.cells[4] = "#";
  assert.deepEqual(changePuzzleType(p, "str8ts"), p);
});

test("a board with no blocked cells can still switch to Str8ts", () => {
  const p = makePuzzle("latinsquare", 4);
  p.cells[0] = 4;
  assert.deepEqual(changePuzzleType(p, "str8ts"), { ...p, type: "str8ts" });
});

test("type correction never repairs malformed imported Str8ts metadata", () => {
  const invalid = { ...automaticBlackGrid(), type: "str8ts" };
  for (const validate of [checkShape, normalizePuzzle, (p) => changePuzzleType(p, "str8ts")])
    assert.throws(() => validate(invalid), /outside the allowed range|listed as black/);
});

test("out-of-range Hidato readings remain an error instead of being erased", () => {
  const p = automaticBlackGrid();
  p.cells[0] = 8;
  const before = structuredClone(p);
  assert.throws(() => changePuzzleType(p, "str8ts"), /outside the allowed range/);
  assert.deepEqual(p, before);
});

for (const [rows, cols] of [[3, 4], [10, 10]])
  test(`incompatible ${rows} by ${cols} boards cannot become Str8ts`, () => {
    const p = makePuzzle("hidato", rows, cols), before = structuredClone(p);
    assert.throws(() => changePuzzleType(p, "str8ts"), /square|9/);
    assert.deepEqual(p, before);
  });

test("directional Kakuro clues are not silently dropped during type correction", () => {
  const p = makePuzzle("kakuro", 3);
  p.cells[0] = "#";
  p.clues = [{ cell: 0, across: 3 }];
  const before = structuredClone(p);
  assert.throws(() => changePuzzleType(p, "str8ts"), /structural clues/);
  assert.deepEqual(p, before);
  p.clues = [];
  assert.deepEqual(changePuzzleType(p, "str8ts").black, [0]);
});

test("cages, inequalities and Str8ts metadata cannot be discarded by switching types", () => {
  const cage = makePuzzle("kenken", 4);
  cage.cages = [{ cells: [0], target: 1, op: "=" }];
  const inequality = makePuzzle("futoshiki", 4);
  inequality.inequalities = [{ less: 0, greater: 1 }];
  const black = changePuzzleType(automaticBlackGrid(), "str8ts");
  for (const p of [cage, inequality, black]) {
    const before = structuredClone(p);
    assert.throws(() => changePuzzleType(p, "hidato"), /structural clues/);
    assert.deepEqual(p, before);
  }
});

test("non-sum KenKen cages cannot become Killer Sudoku cages", () => {
  const p = makePuzzle("kenken", 4);
  p.cages = [{ cells: [0, 1], target: 2, op: "*" }];
  assert.throws(() => changePuzzleType(p, "killersudoku"), /must be sums/);
});

test("compatible rule changes preserve explicitly selected Sudoku box orientation", () => {
  const p = { ...makePuzzle("latinsquare", 6), boxRows: 3, boxCols: 2 };
  p.cells[0] = 6;
  assert.deepEqual(changePuzzleType(p, "sudoku"), { ...p, type: "sudoku" });
  assert.throws(() => changePuzzleType(p, "auto"), /explicit puzzle type/);
});

test("a board with black cells says why it cannot become a family without them, and what to do", () => {
  const p = makePuzzle("hidato", 9);
  p.cells[72] = p.cells[80] = "#"; p.cells[0] = 5;
  const before = structuredClone(p);
  assert.throws(() => changePuzzleType(p, "sudoku"), {
    message: "Sudoku has no black cells, and this board has 2 (the first in row 9, column 1). Choose a photo of it to read it as Sudoku, or clear them first." });
  assert.deepEqual(p, before);
  // A grid the family cannot take is the first thing to say; a path or a loop can be any size.
  const long = makePuzzle("hidato", 10, 8); long.cells[19] = "#";
  assert.throws(() => changePuzzleType(long, "sudoku"), { message: "A Sudoku needs a square grid, not 10\u00a0×\u00a08. Choose another type, or start a blank board." });
  assert.throws(() => changePuzzleType(long, "slitherlink"), /^Error: Slitherlink has no black cells, and this board has 1 \(the first in row 3, column 4\)\./);
  for (const type of ["kakuro", "str8ts"]) assert.doesNotThrow(() => changePuzzleType(p, type));
});

test("a refused change of type names what stands in the way, and the way out", () => {
  const board = (type, change) => ({ ...makePuzzle(type, 4), ...change }), black = Array(16).fill(null); black[0] = "#";
  for (const [p, name] of [
    [board("kenken", { cages: [{ cells: [0], target: 1, op: "=" }] }), "cages"],
    [board("futoshiki", { inequalities: [{ less: 0, greater: 1 }] }), "inequality signs"],
    [board("kakuro", { cells: black, clues: [{ cell: 0, across: 9 }] }), "sums"],
    [board("str8ts", { cells: black, black: [0] }), "black cells"]])
    assert.throws(() => changePuzzleType(p, "sudoku"), { message: `This board has structural clues for a different puzzle type (${name}). Choose a photo of it to read it as Sudoku, or start a blank board.` });
  const path = makePuzzle("hidato", 9), loop = makePuzzle("slitherlink", 5);
  path.cells[0] = 9; path.cells[27] = 45; loop.cells[7] = 0;
  assert.throws(() => changePuzzleType(path, "sudoku"), { message: "The 45 in row 4, column 1 is outside the allowed range of a Sudoku (1 to 9). Choose a photo of it to read it as Sudoku, or correct it first." });
  assert.throws(() => changePuzzleType(loop, "latinsquare"), { message: "The 0 in row 2, column 3 is outside the allowed range of a Latin square (1 to 5). Choose a photo of it to read it as Latin square, or correct it first." });
  assert.throws(() => changePuzzleType(path, "slitherlink"), { message: "The 9 in row 1, column 1 is outside the allowed range of a Slitherlink (0 to 4). Choose a photo of it to read it as Slitherlink, or correct it first." });
  // What stands in the way first is said first: no reading helps a grid of another shape.
  const wide = makePuzzle("hidato", 10); wide.cells[0] = 45;
  assert.throws(() => changePuzzleType(wide, "str8ts"), { message: "A Str8ts needs a grid from 2 × 2 to 9 × 9, not 10\u00a0×\u00a010. Choose another type, or start a blank board." });
});

test("a grid that the type cannot have is refused by the type's name and the size", () => {
  assert.throws(() => checkShape(makePuzzle("killersudoku", 10, 12)), { message: "A Killer Sudoku needs a square grid, not 10\u00a0×\u00a012." });
  assert.throws(() => checkShape(makePuzzle("str8ts", 7, 9)), { message: "A Str8ts needs a square grid, not 7\u00a0×\u00a09." });
  for (const n of [1, 10]) assert.throws(() => checkShape(makePuzzle("str8ts", n)), { message: `A Str8ts needs a grid from 2 × 2 to 9 × 9, not ${n}\u00a0×\u00a0${n}.` });
  for (const type of ["hidato", "numbrix", "kakuro", "slitherlink"]) assert.doesNotThrow(() => checkShape(makePuzzle(type, 10, 12)), type);
});

test("types printed with the same marks are told from those that are not", () => {
  const kin = [["sudoku", "latinsquare", "diagonallatinsquare", "pandiagonallatinsquare"], ["hidato", "numbrix"], ["killersudoku", "kenken"], ["futoshiki"], ["kakuro"], ["slitherlink"], ["str8ts"]];
  for (const [i, group] of kin.entries()) for (const a of group) for (const [j, other] of kin.entries()) for (const b of other) assert.equal(sameMarks(a, b), i === j, `${a} and ${b}`);
});
