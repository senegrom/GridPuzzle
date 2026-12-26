// Says what is wrong with the targets of the corpus, for validate_target.py. Each line on stdin is a puzzle and its solution,
// or null, in a JSON array; each gets a line on stdout, a message or null.
import { createInterface } from "node:readline";
import { solve } from "../blood/solver.mjs";
import { wrong } from "../web/solution-check.js";

function fault(puzzle, solution) {
  // The solver refuses a puzzle that is not well formed before it searches. Whether it then finds one solution, several or
  // none says nothing against the target: a photograph shows what somebody printed or wrote.
  const { status, message } = solve(JSON.stringify(puzzle));
  if (status === "invalid") return message;
  if (status === "error") throw Error(message);
  if (solution === null) return null;
  // Its solution would be the edges of the loop, and no source gives those.
  if (puzzle.type === "slitherlink") return "Slitherlink solutions must be edge assignments, not cell values";
  const broken = wrong(puzzle, { cells: solution });
  return broken && `The stored solution breaks a rule: ${broken}`;
}

for await (const line of createInterface({ input: process.stdin, crlfDelay: Infinity })) console.log(JSON.stringify(fault(...JSON.parse(line))));
