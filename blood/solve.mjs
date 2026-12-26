// Solves the puzzles of a JSON array on stdin with solver.wasm and writes their answers as one.
// A solution that breaks a rule adds `wrong` to its answer.
import { readFileSync } from "node:fs";
import { wrong } from "../web/solution-check.js";

const ROOM = 1 << 17;
const wasm = new WebAssembly.Module(readFileSync(new URL("./solver.wasm", import.meta.url)));
const engine = new WebAssembly.Instance(wasm).exports;
engine.__wasm_call_ctors?.();

const answers = JSON.parse(readFileSync(0, "utf8")).map((puzzle) => {
  const text = new TextEncoder().encode(JSON.stringify(puzzle));
  const input = engine.blood_alloc(text.length, 16), output = engine.blood_alloc(ROOM, 16);
  new Uint8Array(engine.memory.buffer, input, text.length).set(text);
  const length = engine.solve_json(input, text.length, output, ROOM);
  const answer = JSON.parse(new TextDecoder().decode(new Uint8Array(engine.memory.buffer, output, length)));
  engine.blood_free(input, text.length);
  engine.blood_free(output, ROOM);
  const fault = (answer.solutions ?? []).map((solution) => wrong(puzzle, solution)).find(Boolean);
  return fault ? { ...answer, wrong: fault } : answer;
});
process.stdout.write(JSON.stringify(answers));
