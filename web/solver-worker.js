// Runs the solver (blood/solver.wasm) off the page's thread. { type: "warm" } loads it and gets
// "ready" or "warm-error"; { id, puzzle } gets "status" messages and one "result".
import { wrong } from "./solution-check.js";

const ROOM = 1 << 17; // more than the longest answer: two 25 x 25 Slitherlink loops
const KEEP = 1 << 26; // its memory never shrinks, so after a huge puzzle start afresh
let engine = null;

async function start(status) {
  if (engine) return;
  status("Loading the solver on this device…");
  const response = await fetch("./solver.wasm");
  if (!response.ok) throw Error(`HTTP ${response.status}`);
  const { instance } = await WebAssembly.instantiate(await response.arrayBuffer());
  instance.exports.__wasm_call_ctors?.();
  engine = instance.exports;
}
// A solve that arrives while the solver is loading shares that download.
let loading = null;
const load = (status) => (loading ??= start(status).finally(() => { loading = null; }));

function solve(puzzle) {
  const started = performance.now();
  const text = new TextEncoder().encode(JSON.stringify(puzzle));
  const input = engine.blood_alloc(text.length, 16) >>> 0;
  const output = engine.blood_alloc(ROOM, 16) >>> 0;
  if (!input || !output) throw Error("The solver ran out of memory.");
  new Uint8Array(engine.memory.buffer, input, text.length).set(text);
  const length = engine.solve_json(input, text.length, output, ROOM) >>> 0;
  if (length > ROOM) throw Error("The solver's answer is too long.");
  const answer = JSON.parse(new TextDecoder().decode(new Uint8Array(engine.memory.buffer, output, length)));
  engine.blood_free(input, text.length);
  engine.blood_free(output, ROOM);
  if (engine.memory.buffer.byteLength > KEEP) engine = null;
  for (const solution of answer.solutions ?? []) {
    const fault = wrong(puzzle, solution);
    if (fault) throw Error(`The solver returned a solution that breaks a rule (${fault}).`);
  }
  if (answer.solutions) answer.elapsed = (performance.now() - started) / 1000;
  return answer;
}

self.onmessage = async ({ data }) => {
  const { id, puzzle, type } = data;
  if (type === "warm") {
    // Load ahead of the first request. A failure is reported without an id, and the next solve
    // simply tries again.
    try {
      await load(() => {});
      self.postMessage({ type: "ready" });
    } catch (error) {
      self.postMessage({ type: "warm-error", message: error.message || String(error) });
    }
    return;
  }
  const status = (message) => self.postMessage({ id, type: "status", message });
  let result;
  try {
    await load(status);
    status("Solving and checking uniqueness…");
    result = solve(puzzle);
  } catch (error) {
    // After a fault its memory cannot be trusted, so the next request starts a fresh solver.
    engine = null;
    // (Asked by its name: where WebAssembly is switched off, its classes are gone too.)
    const message = error?.name === "RuntimeError"
      ? "The solver failed or ran out of memory. Close other tabs and try again." : error.message || String(error);
    result = { status: "error", message };
  }
  self.postMessage({ id, type: "result", result });
};
