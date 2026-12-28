// The app's solver, blood/solver.wasm, against the answers that are written down in blood/known/puzzles.txt: to every
// example that a phone board can hold, to random boards of every kind, and to data that is refused. known_tests in blood/ asks
// these questions of the solver's sources, so what fails here alone is a file that is not made from them, or a fault that only
// WebAssembly brings out.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
import { solve } from "../blood/solver.mjs";
import { wrong } from "../web/solution-check.js";

const read = (file) => fs.readFileSync(new URL(`../${file}`, import.meta.url), "utf8");
const KNOWN = read("blood/known/puzzles.txt").split("\n").slice(0, -1).map((line) => {
  const [name, puzzle, answer] = line.split("\t");
  return { name, puzzle, answer: JSON.parse(answer) };
});
const named = (start) => KNOWN.filter(({ name }) => name.startsWith(start));

test("the app's solver gives every answer that is written down, and no solution breaks a rule", () => {
  const others = [];
  for (const { name, puzzle, answer } of KNOWN) {
    const { elapsed, ...given } = solve(puzzle);
    const broken = (given.solutions ?? []).map((solution) => wrong(JSON.parse(puzzle), solution)).filter(Boolean);
    try { assert.deepEqual([given, broken], [answer, []]); } catch { others.push({ name, puzzle, given, broken, answer }); }
  }
  assert.deepEqual(others.slice(0, 3), [], `${others.length} of ${KNOWN.length} answers differ from blood/known/puzzles.txt, or break a rule`);
});

test("every kind of puzzle and of answer is written down", () => {
  const examples = named("Examples/");
  assert.ok(examples.length > 240, `${examples.length} examples`);
  assert.deepEqual(examples.filter(({ answer }) => answer.status !== "unique").map(({ name }) => name), []);
  const seen = {};
  for (const { puzzle, answer } of named("random ")) (seen[JSON.parse(puzzle).type] ??= new Set()).add(answer.status);
  assert.equal(Object.keys(seen).length, 12);
  for (const [kind, statuses] of Object.entries(seen)) for (const status of ["unique", "multiple", "no-solution"]) assert.ok(statuses.has(status), `no ${kind} is ${status}`);
  const refusals = new Set(KNOWN.filter(({ answer }) => answer.status === "invalid").map(({ answer }) => answer.message.replace(/\d+/g, "N")));
  assert.ok(refusals.size > 60, `${refusals.size} different refusals`);
});

test("the payloads of the app's own tests are among them, and are refused where those tests expect it", () => {
  const payloads = JSON.parse(read("web/tests/fixtures/payloads.json"));
  const known = named("payload: ").map(({ name, puzzle, answer }) => ({ name: name.slice("payload: ".length), payload: JSON.parse(puzzle), solver: answer.status !== "invalid" }));
  assert.deepEqual(known, payloads.map(({ name, payload, solver }) => ({ name, payload, solver })));
});

test("the boards that a browser suite prints and photographs have the solutions written there, and need the rule of their own kind", () => {
  const { BOARDS, puzzleOf, solutionsOf } = createRequire(import.meta.url)("../scripts/twelve_boards_regressions.cjs"),
    answers = (puzzle) => solve(JSON.stringify(puzzle)).solutions?.map(({ cells }) => cells.join(" ")).sort() ?? [];
  // The next plainer kind with the same marks, which must not give that answer. A Kakuro and a Slitherlink have none.
  const plainer = { sudoku: "latinsquare", killersudoku: "kenken", diagonallatinsquare: "latinsquare", pandiagonallatinsquare: "diagonallatinsquare", futoshiki: "latinsquare",
    kenken: "latinsquare", str8ts: "latinsquare", hidato: "numbrix", numbrix: "hidato" };
  for (const name of Object.keys(BOARDS)) {
    const puzzle = puzzleOf(name), solutions = solutionsOf(name), expected = solutions.map(({ cells }) => cells.join(" ")).sort();
    assert.deepEqual(answers(puzzle), expected, name);
    for (const solution of solutions) assert.equal(wrong(puzzle, solution), null, name);
    if (!plainer[puzzle.type]) continue;
    const marks = plainer[puzzle.type] === "kenken" ? {} : { cages: [], inequalities: [], black: [], cells: puzzle.cells.map((v, i) => (puzzle.black.includes(i) ? null : v)) };
    assert.notDeepEqual(answers({ ...puzzle, ...marks, type: plainer[puzzle.type] }), expected, `${name} as a ${plainer[puzzle.type]}`);
  }
});

test("text without end is refused as well", () => {
  // A web page has 1 MB of stack for the solver, and these are too long to be written down.
  assert.deepEqual(solve("x".repeat(200_001)), { status: "invalid", message: "Puzzle data is too large" });
  for (const text of ["[".repeat(100_000) + "]".repeat(100_000), '{"a":'.repeat(30_000) + "1" + "}".repeat(30_000)]) assert.equal(solve(text).status, "invalid");
});
