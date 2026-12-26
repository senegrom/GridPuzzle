// The app's solver, solver.wasm, for programs in Node.
import { readFileSync } from "node:fs";

const ROOM = 1 << 17;
const wasm = new WebAssembly.Module(readFileSync(new URL("./solver.wasm", import.meta.url)));
const engine = new WebAssembly.Instance(wasm).exports;
engine.__wasm_call_ctors?.();

/* Its answer to a puzzle of the app, which is given as JSON text. */
export function solve(json) {
  const text = new TextEncoder().encode(json);
  const input = engine.blood_alloc(text.length, 16), output = engine.blood_alloc(ROOM, 16);
  new Uint8Array(engine.memory.buffer, input, text.length).set(text);
  const length = engine.solve_json(input, text.length, output, ROOM);
  const answer = JSON.parse(new TextDecoder().decode(new Uint8Array(engine.memory.buffer, output, length)));
  engine.blood_free(input, text.length);
  engine.blood_free(output, ROOM);
  return answer;
}
