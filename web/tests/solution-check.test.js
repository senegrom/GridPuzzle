// The last check of an answer before it is shown (solution-check.js), for every family: it passes the right answer, and
// names the rule that a changed board or answer breaks. No solver is needed.
import assert from "node:assert/strict";
import test from "node:test";
import { wrong } from "../solution-check.js";

const row = (text) => [...text].map((c) => (c === "." ? null : c === "#" ? "#" : Number(c)));
/* A board without clues, and its answer. */
const board = (type, rows, cols, answer, more = {}, edges = []) => ({
  puzzle: { type, rows, cols, boxRows: 2, boxCols: 2, cells: row(answer).map((v) => (v === "#" ? "#" : null)), ...more },
  solution: { cells: row(answer), edges },
});
const cage = (op, target, ...cells) => ({ cells, op, target });
const LATIN = "1234341221434321";
// Around the two cells at the top and the one below the left of them.
const LOOP = [["H", 0, 0], ["H", 0, 1], ["V", 0, 2], ["V", 1, 1], ["H", 2, 0], ["V", 0, 0], ["V", 1, 0], ["H", 1, 1]];
const RIGHT = {
  sudoku: board("sudoku", 4, 4, LATIN),
  latinsquare: board("latinsquare", 4, 4, LATIN),
  diagonallatinsquare: board("diagonallatinsquare", 4, 4, "1234341243212143"),
  pandiagonallatinsquare: board("pandiagonallatinsquare", 5, 5, "1234534512512342345145123"),
  futoshiki: board("futoshiki", 4, 4, LATIN, { inequalities: [{ less: 0, greater: 1 }, { less: 0, greater: 4 }] }),
  kenken: board("kenken", 4, 4, LATIN,
    { cages: [cage("+", 3, 0, 1), cage("*", 12, 2, 3), cage("-", 1, 4, 5), cage("/", 2, 6, 7), cage("+", 5, 1, 6, 8)] }),
  killersudoku: board("killersudoku", 4, 4, LATIN, { cages: [cage("+", 6, 0, 1, 4)] }),
  str8ts: board("str8ts", 3, 3, "123231312", { black: [4] }),
  hidato: board("hidato", 3, 3, "124653789"),
  numbrix: board("numbrix", 3, 3, "123654789"),
  kakuro: board("kakuro", 3, 3, "####12#34",
    { clues: [{ cell: 1, down: 4 }, { cell: 2, down: 6 }, { cell: 3, across: 3 }, { cell: 6, across: 7 }] }),
  slitherlink: board("slitherlink", 2, 2, "23.2", { cells: row("23.2") }, LOOP),
};

const answer = (text) => ({ solution }) => { solution.cells = row(text); };
/* A Slitherlink of this size without clues, with these lines. */
const lines = (rows, cols, edges) => ({ puzzle, solution }) => {
  Object.assign(puzzle, { rows, cols, cells: Array(rows * cols).fill(null) });
  Object.assign(solution, { cells: Array(rows * cols).fill(null), edges });
};
const around = (r, c) => [["H", r, c], ["H", r + 1, c], ["V", r, c], ["V", r, c + 1]];
const BROKEN = [
  ["latinsquare", "line", answer("1234341221433421")],
  ["sudoku", "box", answer("1234234134124123")],
  ["diagonallatinsquare", "diagonal", answer("1234214334124321")],
  // The other diagonal alone.
  ["diagonallatinsquare", "diagonal", (b) => {
    Object.assign(b.puzzle, { rows: 5, cols: 5, cells: Array(25).fill(null) }); answer("1234523451345124512351234")(b);
  }],
  ["pandiagonallatinsquare", "diagonal", answer("1234523451345124512351234")],
  ["pandiagonallatinsquare", "diagonal", answer("1234534152215345342145213")],
  ["futoshiki", "sign", ({ puzzle }) => { puzzle.inequalities[1] = { less: 4, greater: 0 }; }],
  ...RIGHT.kenken.puzzle.cages.map((_, i) => ["kenken", "cage", ({ puzzle }) => { puzzle.cages[i].target += 1; }]),
  ["killersudoku", "cage 0", ({ puzzle }) => { puzzle.cages[0].target += 1; }],
  ["killersudoku", "cage repeats", ({ puzzle }) => { puzzle.cages = [cage("+", 5, 1, 6, 8)]; }],
  // A street down that has a gap, and one across; the other way every street is whole.
  ["str8ts", "street", ({ puzzle }) => { puzzle.black = [1]; }],
  ["str8ts", "street", ({ puzzle }) => { puzzle.black = [3]; }],
  ["hidato", "step", answer("923654781")],
  ["numbrix", "step", answer("124653789")],
  ["kakuro", "run", ({ puzzle }) => { puzzle.clues[0].down += 1; }],
  ["kakuro", "run", ({ puzzle }) => { puzzle.clues[3].across += 1; }],
  ["kakuro", "run", ({ puzzle }) => { puzzle.clues[3].across -= 1; }],
  ["kakuro", "run", (b) => { b.puzzle.clues = [{ cell: 1, down: 6 }]; answer("####33#33")(b); }],
  ["slitherlink", "count", ({ puzzle, solution }) => { puzzle.cells[0] = solution.cells[0] = 3; }],
  ["slitherlink", "branch", lines(2, 2, LOOP.slice(1))],
  ["slitherlink", "branch", lines(2, 2, [...around(0, 0), ...around(1, 1)])],
  ["slitherlink", "several loops", lines(1, 3, [...around(0, 0), ...around(0, 2)])],
];

test("the right answer of every family passes", () => {
  for (const [type, { puzzle, solution }] of Object.entries(RIGHT)) assert.equal(wrong(puzzle, solution), null, type);
});

test("an answer that breaks a rule is refused, with the rule's name", () => {
  for (const [type, says, change] of BROKEN) {
    const broken = structuredClone(RIGHT[type]);
    change(broken);
    assert.match(wrong(broken.puzzle, broken.solution) ?? "nothing", new RegExp(`^${says}`), `${type}: ${says}`);
  }
});
