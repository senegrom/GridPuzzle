import test from "node:test";
import assert from "node:assert/strict";
import {
  makePuzzle,
  checkShape,
  clashingDigits,
  conflicts,
  lacksSum,
  sumsToMend,
  toCheck,
  demo,
  fitPlay,
  playConflicts,
  TYPES,
  classify,
  checkSolveReady,
  hasCageRemoval,
  hasInequalityRemoval,
  moveIndex,
  normalizePuzzle,
} from "../model.js";
import {
  homography,
  project,
  warp,
  validQuad,
  threshold,
  findGrid,
  estimateGrid,
} from "../geometry.js";

test("All family demos have bounded, valid row-major shapes", () => {
  for (const type of Object.keys(TYPES)) {
    const p = demo(type);
    assert.equal(checkShape(p), p);
    assert.equal(p.cells.length, p.rows * p.cols);
  }
});
test("Zero is preserved only for Slitherlink", () => {
  const p = makePuzzle("slitherlink", 1);
  p.cells = [0];
  assert.equal(checkShape(p).cells[0], 0);
  p.type = "sudoku";
  assert.throws(() => checkShape(p));
});
test("Bad input is rejected before rendering", () => {
  for (const p of [
    null,
    {},
    { ...makePuzzle(), type: "bad" },
    { ...demo(), rows: 26 },
    { ...demo(), cells: [true] },
    { ...demo(), extra: "ignored" },
  ])
    assert.throws(() => checkShape(p));
});
test("Duplicate clues mark BOTH cells", () => {
  const p = makePuzzle("sudoku", 4);
  p.cells[0] = p.cells[1] = 2;
  assert.deepEqual([...conflicts(p)].sort(), [0, 1]);
});
test("Ambiguous path rules require confirmation", () => {
  const a = classify({ rows: 5, cols: 5, values: [1, 25] });
  assert.equal(a.type, "numbrix");
  assert.equal(a.review, true);
});
test("Visible inequalities are not treated as Sudoku", () => {
  assert.equal(classify({ rows: 5, cols: 5, signs: 3 }).type, "futoshiki");
});
test("Projective corner correspondence and affine identity", () => {
  const q = [
      { x: 2, y: 3 },
      { x: 97, y: 8 },
      { x: 89, y: 94 },
      { x: 9, y: 82 },
    ],
    m = homography(q);
  for (const [i, [u, v]] of [
    [0, 0],
    [1, 0],
    [1, 1],
    [0, 1],
  ].entries()) {
    const p = project(m, u, v);
    assert.ok(Math.abs(p.x - q[i].x) < 1e-7);
    assert.ok(Math.abs(p.y - q[i].y) < 1e-7);
  }
  assert.equal(validQuad(q, 100, 100), true);
  assert.equal(validQuad([q[0], q[2], q[1], q[3]], 100, 100), false);
});
function image(w, h, value = 255) {
  const data = new Uint8ClampedArray(w * h * 4).fill(value);
  for (let i = 3; i < data.length; i += 4) data[i] = 255;
  return { width: w, height: h, data };
}
test("Uniform white has no false ink or confident grid", () => {
  const a = image(120, 120);
  assert.equal(
    threshold(a).reduce((a, b) => a + b, 0),
    0,
  );
  assert.equal(findGrid(a).confidence, 0);
});
test("Warp preserves orientation", () => {
  const a = image(40, 40);
  for (let i = 0; i < 40 * 40; i++) {
    a.data[4 * i] = i % 40;
    a.data[4 * i + 1] = Math.floor(i / 40);
  }
  const out = warp(
    a,
    [
      { x: 0, y: 0 },
      { x: 39, y: 0 },
      { x: 39, y: 39 },
      { x: 0, y: 39 },
    ],
    40,
    40,
  );
  assert.deepEqual(out.data, a.data);
});
test("Synthetic connected 9x9 grid is detected", () => {
  const a = image(420, 420);
  for (let y = 20; y <= 398; y++)
    for (let x = 20; x <= 398; x++) {
      const vx = (x - 20) % 42,
        vy = (y - 20) % 42;
      if (vx < 2 || vy < 2) {
        const i = (y * 420 + x) * 4;
        a.data[i] = a.data[i + 1] = a.data[i + 2] = 0;
      }
    }
  const found = findGrid(a);
  assert.ok(found.confidence > 0.8);
  assert.equal(found.rows, 9);
  assert.equal(found.cols, 9);
});

test("Construction validates type before allocating", () =>
  assert.throws(() => makePuzzle("bad")));


test("Str8ts black cells can be blank or numbered", () => {
  const p = makePuzzle("str8ts", 3);
  p.black = [4]; p.cells[4] = 3; assert.equal(checkShape(p), p);
  p.cells[4] = "#"; assert.equal(checkShape(p), p);
  assert.equal(classify({rows:9,cols:9,values:[9,1,4],black:12,blackNumbers:2,triangles:0,boxes:false}).type, "str8ts");
});

test('automatically identified boxed Sudoku still requires one rules confirmation',()=>{
  const result=classify({rows:9,cols:9,boxes:true,values:[5,3,7]});
  assert.equal(result.type,'sudoku');assert.equal(result.review,true);
});

test('browser validation rejects disconnected/overlapping/bad-arity cages early',()=>{
  const p=makePuzzle('kenken',4);p.cages=[{cells:[0,2],target:3,op:'+'}];assert.throws(()=>checkShape(p),/connected/);
  p.cages=[{cells:[0,1],target:3,op:'+'},{cells:[1,2],target:4,op:'+'}];assert.throws(()=>checkShape(p),/overlap/);
  p.cages=[{cells:[0,1,2],target:1,op:'-'}];assert.throws(()=>checkShape(p),/exactly two/);
  p.cages=[{cells:[0,1],target:1,op:'='}];assert.throws(()=>checkShape(p),/exactly one/);
});

test('Kakuro clue objects need at least one direction',()=>{
  const p=makePuzzle('kakuro',3);p.cells[0]='#';p.clues=[{cell:0}];assert.throws(()=>checkShape(p),/across or down/);
});

test("board navigation never wraps across rows or columns", () => {
  assert.equal(moveIndex(8, "ArrowRight", 9, 9), 8);
  assert.equal(moveIndex(9, "ArrowLeft", 9, 9), 9);
  assert.equal(moveIndex(4, "ArrowUp", 9, 9), 4);
  assert.equal(moveIndex(76, "ArrowDown", 9, 9), 76);
  assert.equal(moveIndex(10, "ArrowRight", 9, 9), 11);
  assert.equal(moveIndex(10, "ArrowDown", 9, 9), 19);
  assert.equal(moveIndex(10, "Enter", 9, 9), 10);
});

test("removal guards depend on puzzle state, not on editor text", () => {
  const p = { cages: [{ cells: [0, 1] }], inequalities: [{ less: 4, greater: 5 }] };
  assert.equal(hasCageRemoval(p, []), false);
  assert.equal(hasCageRemoval(p, [7]), false);
  assert.equal(hasCageRemoval(p, [1]), true);
  assert.equal(hasInequalityRemoval(p, [4]), false);
  assert.equal(hasInequalityRemoval(p, [4, 6]), false);
  assert.equal(hasInequalityRemoval(p, [4, 5]), true);
  assert.equal(hasCageRemoval(makePuzzle("sudoku", 4), [0]), false);
});

test("solve-ready cages require targets and complete coverage", () => {
  const p = makePuzzle("kenken", 4);
  p.cages = [{ cells: [0], target: 1, op: "=" }];
  assert.throws(() => checkSolveReady(p), { message: "Cages must cover every cell before solving; 15 cells still need a cage." });
  p.cages = [{ cells: Array.from({ length: 15 }, (_, i) => i), target: 40, op: "+" }];
  assert.throws(() => checkSolveReady(p), { message: "Cages must cover every cell before solving; 1 cell still needs a cage." });
  p.cages = Array.from({ length: 16 }, (_, i) => ({
    cells: [i],
    target: (i % 4) + 1,
    op: "=",
  }));
  assert.doesNotThrow(() => checkSolveReady(p));
  p.cages[0].target = null;
  assert.throws(() => checkSolveReady(p), { message: "Row 1, column 1: this cage has no number." });
  assert.doesNotThrow(() => checkSolveReady(makePuzzle("sudoku", 4)));
});

test("solve-ready Kakuro localizes missing and too-short runs before Python loads", () => {
  const p = makePuzzle("kakuro", 3);
  p.cells = ["#", "#", "#", "#", null, null, "#", null, null];
  p.clues = [
    { cell: 1, down: 4 },
    { cell: 2, down: 6 },
    { cell: 3, across: 3 },
    { cell: 6, across: 7 },
  ];
  assert.doesNotThrow(() => checkSolveReady(p));
  // The black cell whose corner is empty is named, and the board shows "?" there.
  p.clues = p.clues.filter((q) => q.cell !== 6);
  assert.throws(() => checkSolveReady(p), { message: "Row 3, column 1 has no across sum." });
  assert.deepEqual([lacksSum(p, 6, "across"), lacksSum(p, 6, "down"), lacksSum(p, 3, "across"), lacksSum(p, 0, "down")], [true, false, false, false]);
  p.clues = [];
  assert.throws(() => checkSolveReady(p), { message: "Row 1, column 2 has no down sum; 3 more are missing." });
  p.clues = [{ cell: 1, down: 4 }, { cell: 2, down: 6 }];
  assert.throws(() => checkSolveReady(p), { message: "Row 2, column 1 has no across sum; 1 more is missing." });
  const q = makePuzzle("kakuro", 2);
  q.cells = ["#", null, "#", "#"];
  q.clues = [{ cell: 0, across: 1 }];
  assert.throws(() => checkSolveReady(q), /2 to 9/);
});
// No sum can be missing where no black cell starts a run of two or more: a
// white cell at the edge of the board, or alone between black cells.
test("a Kakuro white cell that no run holds is named, and no corner lacks a sum for it", () => {
  const p = demo("kakuro"), lacking = () => p.cells.flatMap((v, i) => v === "#" ? ["across", "down"].filter((direction) => lacksSum(p, i, direction)) : []);
  p.cells[0] = null; assert.deepEqual(lacking(), []);
  assert.throws(() => checkSolveReady(p), { message: "Row 1, column 1 is in no across run. Check which cells are black." });
  p.cells = ["#", "#", "#", "#", null, "#", "#", null, "#"]; p.clues = [{ cell: 1, down: 3 }];
  assert.deepEqual(lacking(), [], "one white cell has no sum");
  // A run ends at the edge of the board: the next row is not part of it.
  const q = makePuzzle("kakuro", 2, 3); q.cells = [null, null, "#", null, null, null]; q.clues = [{ cell: 2, across: 1 }];
  assert.ok(!lacksSum(q, 2, "across")); assert.equal(conflicts(q).size, 0);
  assert.throws(() => checkSolveReady(p), { message: "Row 2, column 2 is in no across run. Check which cells are black." });
});

// --- model / persistence guards --------------------------------------------
test("a Str8ts # outside the black list is reported as such, not as an out-of-range value", () => {
  const p = makePuzzle("str8ts", 3);
  p.cells[4] = "#";
  assert.throws(() => checkShape(p), /listed as black/);
});

for (const op of [null, "", false, {}, 1])
  test(`invalid cage operator ${JSON.stringify(op)} fails before Python starts`, () => {
    const p = makePuzzle("kenken", 2);
    p.cages = [1, 2, 2, 1].map((target, i) => ({ cells: [i], target, op }));
    assert.throws(() => normalizePuzzle(p), /operator/);
    assert.throws(() => checkSolveReady(p), /operator/);
  });

test("omitted and explicit sum operators remain accepted", () => {
  for (const op of [undefined, "+"]) {
    const p = makePuzzle("kenken", 2);
    p.cages = [1, 2, 2, 1].map((target, i) => ({ cells: [i], target, ...(op === undefined ? {} : { op }) }));
    assert.doesNotThrow(() => checkSolveReady(normalizePuzzle(p)));
  }
});
test('Kakuro duplicate and impossible partial sums have immediate feedback while valid answers do not',()=>{
 const p=demo('kakuro'),play=fitPlay(p,[]);play[5]=1;
 assert.ok(playConflicts(p,play).has(5));play[5]=2;assert.equal(playConflicts(p,play).size,0);
 const q=makePuzzle('kakuro',3,3);q.cells=['#','#','#','#',null,null,'#',null,null];q.clues=[{cell:3,across:17}];
 q.cells[4]=1;assert.ok(conflicts(q).has(4));q.cells[4]=8;assert.equal(conflicts(q).size,0);
});
// The one line in sight after a reading: how many cells to check, and a way to
// them that works there. Where nothing is in doubt it speaks of no cell.
test("the line after a reading says how many cells to check and the way", () => {
  const line = (type, cells, cages = [], taps = true) => toCheck({ puzzle: makePuzzle(type, 4), uncertain: new Set(cells), cageUncertain: new Set(cages) }, taps);
  assert.equal(line("sudoku", [1, 2, 3]), "3 cells to check: tap a highlighted one, Save & next leads through them.");
  assert.equal(line("sudoku", [1]), "1 cell to check: tap the highlighted one.");
  assert.equal(line("sudoku", []), "No cell is in doubt. Check the puzzle type and rules.");
  // A faint page, or one the app turned half a turn: nothing stands out, but the note doubts all of it.
  assert.equal(toCheck({ puzzle: makePuzzle("sudoku", 4), uncertain: new Set(), cageUncertain: new Set() }, true, true), "No single cell stands out: read the note below the board.");
  // In Play a tap answers instead, and in a cage puzzle every cell is highlighted.
  assert.equal(line("sudoku", [1, 2], [], false), "2 cells to check: “Review 2 highlighted clues” below the board leads through them.");
  assert.equal(line("kenken", [1], [0, 1]), "1 cell to check: “Review 1 highlighted clue” below the board opens it.");
  assert.match(line("kenken", [], [0, 1]), /^2 cells need cage review\. Choose Cages/);
  assert.match(line("futoshiki", [], [0, 1, 4]), /^3 cells border an inequality sign to check\./);
});
// The cells beside a sum that does not fit are empty: nothing is printed in them
// that a person could check. The sum is what to look at, so its own black cell
// shows the clash too, and words name it.
test("a Kakuro sum that does not fit its cells clashes with them, lists no empty cell to check, and is named", () => {
  const p = demo("kakuro"); p.cells[4] = null; p.clues.find((q) => q.cell === 6).across = 20;
  assert.deepEqual([...conflicts(p)].sort(), [6, 7, 8]); assert.deepEqual(clashingDigits(p), []);
  assert.equal(sumsToMend(p), "This sum does not fit its cells: 20 across in row 3, column 1. Check it, and that the puzzle has 3 rows and 3 columns.");
  for (const clue of p.clues) for (const direction of ["across", "down"]) if (clue[direction]) clue[direction] = 1;
  assert.equal(sumsToMend(p), "These sums do not fit their cells: 1 down in row 1, column 2; 1 down in row 1, column 3; 1 across in row 2, column 1 and 1 more. Check them, and that the puzzle has 3 rows and 3 columns.");
  // Every black cell of a scanned Kakuro is highlighted: that some sums are missing, and where, is said and shown apart.
  p.clues = p.clues.filter((clue) => clue.cell !== 3); p.clues.find((clue) => clue.cell === 6).across = 7; p.clues.find((clue) => clue.cell === 1).down = 4; p.clues.find((clue) => clue.cell === 2).down = 6;
  assert.equal(sumsToMend(p), "1 sum is missing: enter it where a black cell shows “?”.");
  p.clues = p.clues.slice(1); p.clues.find((clue) => clue.cell === 6).across = 20;
  assert.match(sumsToMend(p), /^2 sums are missing: enter them where a black cell shows “\?”\.\nThis sum does not fit its cells: 20 across/);
  // A digit twice in a run whose sum could be right: the digits are in doubt, not the sum.
  const twice = makePuzzle("kakuro", 1, 4); twice.cells = ["#", 3, 3, null]; twice.clues = [{ cell: 0, across: 12 }];
  assert.deepEqual([...conflicts(twice)].sort(), [1, 2]); assert.deepEqual(clashingDigits(twice).sort(), [1, 2]); assert.equal(sumsToMend(twice), "");
  assert.equal(sumsToMend(demo("kakuro")), ""); assert.equal(sumsToMend(demo("sudoku")), "");
});
test("cage numbers that do not fit are named by the cell that prints them, with the way to correct them", () => {
  const p = makePuzzle("killersudoku", 4); p.cages = [{ cells: [1, 5], target: 1, op: "+" }, { cells: [2, 3], target: 5, op: "+" }];
  assert.deepEqual([...conflicts(p)].sort(), [1, 5]); assert.deepEqual(clashingDigits(p), []);
  assert.equal(sumsToMend(p), "This cage number does not fit its cells: 1 in row 1, column 2. Correct it with Cages under Editing.");
  p.cells[1] = 3; assert.deepEqual(clashingDigits(p), [1], "a digit in such a cage may be the misread one");
  assert.equal(sumsToMend(p), "This cage number does not fit its cells: 1 in row 1, column 2. Check the digits in its cells, or correct it with Cages under Editing.");
  const k = makePuzzle("kenken", 4); k.cages = [{ cells: [6, 7], target: 100, op: "*" }, { cells: [8, 9], target: 1, op: "+" }];
  assert.equal(sumsToMend(k), "These cage numbers do not fit their cells: 100× in row 2, column 3; 1+ in row 3, column 1. Correct them with Cages under Editing.");
  k.cages = [{ cells: [6, 7], target: null, op: "*" }, { cells: [8, 9], target: 3, op: "+" }, { cells: [0, 1], target: null, op: "+" }];
  assert.equal(sumsToMend(k), "2 cage numbers are missing: enter them with Cages under Editing.");
  assert.throws(() => checkSolveReady(k), { message: "Row 1, column 1: this cage has no number; 1 more is missing." });
});
test("a KenKen product that no digits of the board make is named, and every other one is not", () => {
  // A referee that tries every pair and triple of digits.
  for (const [size, n] of [[4, 2], [6, 3], [8, 3], [9, 2]]) {
    let products = new Set([1]); for (let k = 0; k < n; k++) products = new Set([...products].flatMap((t) => Array.from({ length: size }, (_, i) => t * (i + 1))));
    const p = makePuzzle("kenken", size), cells = [0, 1, size].slice(0, n);
    for (let target = 1; target <= size ** n + 3; target++) {
      p.cages = [{ cells, target, op: "*" }];
      assert.equal(conflicts(p).size > 0, !products.has(target), `${target}× over ${n} cells of ${size} × ${size}`);
    }
    p.cells[0] = 2; p.cages = [{ cells, target: 2 * size ** (n - 1), op: "*" }]; assert.equal(conflicts(p).size, 0);
    p.cages[0].target = 3; assert.ok(conflicts(p).size > 0, "3× with a 2 in it");
  }
  // As large as a target can be, and a prime above the digits: at once.
  const big = makePuzzle("kenken", 25); big.cages = [{ cells: Array.from({ length: 12 }, (_, i) => i), target: 29 * 2 ** 10 * 3 ** 6 * 5 ** 3, op: "*" }];
  const began = performance.now(); assert.ok(conflicts(big).size > 0); assert.ok(performance.now() - began < 200, `${performance.now() - began} ms`);
});
test("a KenKen difference, ratio or single number that no digits of the board make is named, also over empty cells", () => {
  const fits = (op, target, cells = []) => { const p = makePuzzle("kenken", 4); p.cells.splice(0, cells.length, ...cells); p.cages = [{ cells: op === "=" ? [0] : [0, 1], target, op }]; return !conflicts(p).size && !sumsToMend(p); };
  for (const [op, right, wrong] of [["-", [1, 2, 3], [4, 13]], ["/", [2, 3, 4], [1, 5, 22]], ["=", [1, 4], [5, 15]]]) {
    for (const target of right) assert.equal(fits(op, target), true, `${target}${op}`);
    for (const target of wrong) assert.equal(fits(op, target), false, `${target}${op}`);
  }
  for (const [op, target, cells, ok] of [["-", 3, [2], false], ["-", 2, [2], true], ["/", 4, [3], false], ["/", 3, [3], true], ["-", 1, [2, 4], false], ["/", 2, [2, 4], true], ["=", 3, [2], false], ["=", 2, [2], true]])
    assert.equal(fits(op, target, cells), ok, `${target}${op} with ${cells}`);
});
test('Killer cages enforce distinct digits across different rows and boxes',()=>{
 const p=makePuzzle('killersudoku',4);p.cages=[{cells:[1,2,6],target:6,op:'+'}];p.cells[1]=1;p.cells[2]=4;p.cells[6]=1;
 assert.ok(conflicts(p).has(6));p.cells[2]=3;p.cells[6]=2;assert.equal(conflicts(p).size,0);
 p.cells[6]=null;p.cages[0].target=20;assert.ok(conflicts(p).has(1));
});
for (const [op,target,invalid,valid] of [['+',3,[1,3],[1,2]],['*',6,[1,2],[2,3]],['-',2,[1,2],[1,3]],['/',3,[2,3],[1,3]]])
 test(`KenKen ${op} cage arithmetic is checked without changing puzzle data`,()=>{
  const p=makePuzzle('kenken',4);p.cages=[{cells:[0,1],target,op}];
  [p.cells[0],p.cells[1]]=invalid;const before=JSON.stringify(p);assert.ok(conflicts(p).has(0));assert.equal(JSON.stringify(p),before);
  [p.cells[0],p.cells[1]]=valid;assert.equal(conflicts(p).size,0);
 });
test('KenKen products use exact integers and do not reject possible partial cages',()=>{
 const p=makePuzzle('kenken',4);p.cages=[{cells:[0,1],target:6,op:'*'}];p.cells[0]=2;assert.equal(conflicts(p).size,0);
 p.cells[0]=4;assert.ok(conflicts(p).has(0));
});
