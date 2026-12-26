// solver-worker.js with the real solver: answers, a fresh start after a fault, retry after a
// failed load, and one shared load for a warm-up and the solve that follows it.
import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import vm from "node:vm";

import { wrong } from "../solution-check.js";

const source = fs.readFileSync(new URL("../solver-worker.js", import.meta.url), "utf8")
  .replace('import { wrong } from "./solution-check.js";', "");
const wasm = fs.readFileSync(new URL("../../blood/solver.wasm", import.meta.url));
const SQUARE = { version: 1, type: "sudoku", rows: 4, cols: 4, boxRows: 2, boxCols: 2,
  cells: [1, 2, 3, 4, 3, 4, null, 2, 2, 1, 4, 3, 4, 3, 2, 1] };

function workerHarness({ failures = 0, fault = 0, check = wrong } = {}) {
  const messages = [];
  let loads = 0;
  const self = { postMessage: (m) => messages.push(m) };
  const instantiate = async (bytes) => {
    const { instance } = await WebAssembly.instantiate(bytes);
    const real = instance.exports;
    return { instance: { exports: { ...real, solve_json: (...args) => { if (fault-- > 0) throw new WebAssembly.RuntimeError("unreachable"); return real.solve_json(...args); } } } };
  };
  vm.runInContext(source, vm.createContext({ self, wrong: check, performance, TextEncoder, TextDecoder, Uint8Array, JSON,
    WebAssembly: { instantiate, RuntimeError: WebAssembly.RuntimeError },
    fetch: async () => { loads++; const ok = failures-- <= 0; return { ok, status: ok ? 200 : 503, arrayBuffer: async () => wasm }; } }));
  return { messages, get loads() { return loads; }, warm: () => self.onmessage({ data: { type: "warm" } }),
    async solve(id, puzzle = SQUARE) { await self.onmessage({ data: { id, puzzle } }); return messages.findLast((m) => m.type === "result" && m.id === id).result; } };
}

test("solves with the shipped solver and reports the time it took", async () => {
  const h = workerHarness(), result = await h.solve(1);
  assert.equal(result.status, "unique");
  assert.deepEqual([...result.solutions[0].cells], [1, 2, 3, 4, 3, 4, 1, 2, 2, 1, 4, 3, 4, 3, 2, 1]);
  assert.equal(typeof result.elapsed, "number");
  assert.equal(result.complete, true);
  assert.equal((await h.solve(2, { ...SQUARE, cells: Array(16).fill(null) })).status, "multiple");
  assert.equal((await h.solve(3, { ...SQUARE, rows: 5 })).message, "Expected exactly 20 row-major cells");
  assert.equal(h.loads, 1, "one loaded solver serves every puzzle");
});

test("the largest boards are answered, also with hardly a clue", async () => {
  // They take hundreds of guesses one within the other, and a web page has little stack for that. And their answers are the
  // longest there are.
  const blank = (type, size, more = {}) => ({ version: 1, type, rows: size, cols: size, cells: Array(size * size).fill(null), ...more });
  const boxes = { boxRows: 5, boxCols: 5 }, lines = Array.from({ length: 25 }, (_, r) => ({ cells: Array.from({ length: 25 }, (_, c) => r * 25 + c), op: "+", target: 325 }));
  // A Sudoku that takes more steps by rules alone than smaller boards get. The techniques would take minutes with it.
  const some = Array.from({ length: 625 }, (_, i) => {
    const r = Math.floor(i / 25), c = i % 25;
    return (r * r * 19 + c * c * 7 + r * c * 3 + c) % 101 < 43 ? (((r % 5) * 5 + Math.floor(r / 5) + c) % 25) + 1 : null;
  });
  const h = workerHarness();
  for (const puzzle of [blank("sudoku", 25, boxes), blank("sudoku", 25, { ...boxes, cells: some }), blank("killersudoku", 25, { ...boxes, cages: lines }), blank("kenken", 25, { cages: lines }),
    blank("latinsquare", 25), blank("diagonallatinsquare", 25), blank("pandiagonallatinsquare", 11), blank("futoshiki", 25), blank("slitherlink", 25),
    blank("hidato", 16), blank("numbrix", 20), blank("str8ts", 9)]) {
    const { status, message } = await h.solve(puzzle.type, puzzle);
    assert.equal(status, "multiple", `${puzzle.type}: ${message}`);
  }
});

test("a fault is reported and the next puzzle gets a fresh solver", async () => {
  const h = workerHarness({ fault: 1 });
  assert.deepEqual({ ...(await h.solve(1)) }, { status: "error", message: "The solver failed or ran out of memory. Close other tabs and try again." });
  assert.equal((await h.solve(2)).status, "unique");
  assert.equal(h.loads, 2);
});

test("a solution that breaks a rule is never shown", async () => {
  const h = workerHarness({ check: () => "box 0 0" }), result = await h.solve(1);
  assert.equal(result.status, "error");
  assert.match(result.message, /breaks a rule \(box 0 0\)/);
});

test("the check notices a wrong value, clue, box and size", () => {
  const good = { cells: [1, 2, 3, 4, 3, 4, 1, 2, 2, 1, 4, 3, 4, 3, 2, 1], edges: [] };
  assert.equal(wrong(SQUARE, good), null);
  const changed = (i, v) => ({ ...good, cells: good.cells.with(i, v) });
  assert.equal(wrong(SQUARE, changed(6, 2)), "line 1");
  assert.equal(wrong(SQUARE, changed(0, 2)), "clue 0");
  assert.equal(wrong({ ...SQUARE, cells: Array(16).fill(null) }, { cells: [1, 2, 3, 4, 2, 3, 4, 1, 3, 4, 1, 2, 4, 1, 2, 3], edges: [] }), "box 0 0");
  assert.equal(wrong(SQUARE, { cells: [1], edges: [] }), "size");
});

test("a solver that failed to load is retried on the next request", async () => {
  const h = workerHarness({ failures: 1 });
  assert.match((await h.solve(1)).message, /503/);
  assert.equal((await h.solve(2)).status, "unique");
  assert.equal(h.loads, 2);
});

test("a failed warm-up says so without an id, and the solve after it loads again", async () => {
  const h = workerHarness({ failures: 1 });
  await h.warm();
  assert.deepEqual(h.messages.map((m) => [m.type, m.id]), [["warm-error", undefined]]);
  assert.equal((await h.solve(7)).status, "unique");
});

test("a solve during warm-up shares the warm-up's load instead of starting another", async () => {
  const h = workerHarness();
  await Promise.all([h.warm(), h.solve(1)]);
  assert.equal(h.loads, 1);
  assert.equal(h.messages.filter((m) => m.type === "ready").length, 1);
});
