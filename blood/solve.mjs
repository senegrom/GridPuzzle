// Solves the puzzles of a JSON array on stdin with solver.wasm and writes their answers as one.
// A solution that breaks a rule adds `wrong` to its answer.
import { readFileSync } from "node:fs";
import { solve } from "./solver.mjs";
import { wrong } from "../web/solution-check.js";

const answers = JSON.parse(readFileSync(0, "utf8")).map((puzzle) => {
  const answer = solve(JSON.stringify(puzzle));
  const fault = (answer.solutions ?? []).map((solution) => wrong(puzzle, solution)).find(Boolean);
  return fault ? { ...answer, wrong: fault } : answer;
});
process.stdout.write(JSON.stringify(answers));
