"""The app's solver, engine/solver.wasm, against the example puzzles and the Python solver.

Both take the same JSON and must give the same answer (gridsolver/web_api.py).
"""

import collections
import hashlib
import json
import random
import shutil
import subprocess
from pathlib import Path

import pytest
from gridsolver import web_api
from gridsolver.abstract_grids.grid_loading import create_from_file
from gridsolver.grid_classes.compact_grid import CompactGrid
from gridsolver.grid_classes.sudoku import Sudoku
from gridsolver.rules.sumrules import DiffRule, DivRule, ProdRule, SumRule
from gridsolver.rules.uneq import IneqRule
from scripts.build_engine import ENGINE, sources_digest

ROOT = Path(__file__).resolve().parent.parent
NODE = shutil.which("node")
needs_node = pytest.mark.skipif(NODE is None, reason="runs the solver in Node")

SQUARES = {
    "sudoku": ["1234", "3412", "2143", "4321"],
    "latinsquare": ["1234", "2341", "3412", "4123"],
    "diagonallatinsquare": ["1234", "3412", "4321", "2143"],
    "pandiagonallatinsquare": ["12345", "34512", "51234", "23451", "45123"],
}
KINDS = [*SQUARES, "futoshiki", "kenken", "killersudoku", "str8ts", "hidato", "numbrix", "kakuro", "slitherlink"]


def engine(puzzles):
    run = subprocess.run([NODE, str(ENGINE / "solve.mjs")], input=json.dumps(puzzles), capture_output=True,
                         encoding="utf-8", check=True, timeout=120)
    return json.loads(run.stdout)


def test_the_solver_is_built_from_these_sources():
    built = json.loads((ENGINE / "solver.json").read_text(encoding="utf-8"))
    assert built["sources"] == sources_digest(), "run scripts/build_engine.py and commit what it writes"
    assert built["wasm"] == hashlib.sha256((ENGINE / "solver.wasm").read_bytes()).hexdigest()


def puzzle_of(grid):
    """The app's JSON for a loaded example, or None where a phone board cannot hold it."""
    kind = type(grid).__name__.lower()
    if not isinstance(grid, CompactGrid):
        n = grid.rows
        flat = lambda cell: (cell % n) * n + cell // n  # noqa: E731  a Grid counts down its columns
        puzzle = {"type": kind, "rows": n, "cols": n, "cells": [grid.known[c * n + r] or None for r in range(n) for c in range(n)]}
        if isinstance(grid, Sudoku):
            puzzle |= {"boxRows": grid.format_args.inner_grid_row, "boxCols": grid.format_args.inner_grid_col}
        cages = []
        for rule in grid.rules:
            for of, op, target in ((DiffRule, "-", "diff"), (ProdRule, "*", "prod"), (DivRule, "/", "div"), (SumRule, "+", "sum")):
                if isinstance(rule, of) and kind in ("kenken", "killersudoku"):
                    cages.append({"cells": sorted(map(flat, rule.cells)), "op": op, "target": getattr(rule, target)})
        if cages:
            puzzle["cages"] = cages
        if kind == "futoshiki":
            puzzle["inequalities"] = [{"less": flat(rule._lt_cell), "greater": flat(rule._gt_cell)} for rule in grid.rules if isinstance(rule, IneqRule)]
        return puzzle if n <= 25 else None
    rows, cols = grid.board_rows, grid.board_cols
    puzzle = {"type": kind, "rows": rows, "cols": cols}
    if kind == "slitherlink":
        return puzzle | {"cells": [clue for row in grid.clues for clue in row]}
    known = {key: grid.known[cell] or None for key, cell in grid.key_to_cell.items()}
    puzzle["cells"] = [known.get((r, c), "#") for r in range(rows) for c in range(cols)]
    if kind == "kakuro":
        clues = collections.defaultdict(dict)
        for run in grid.runs:
            (r, c), across = run.cells[0], run.cells[0][0] == run.cells[1][0]
            clues[r * cols + c - 1 if across else (r - 1) * cols + c]["across" if across else "down"] = run.target
        puzzle["clues"] = [{"cell": cell, **clue} for cell, clue in clues.items()]
    return puzzle


def example_puzzles():
    """The app's JSON for every example that a phone board can hold, by the example's path."""
    puzzles = {}
    for path in sorted((ROOT / "Examples").rglob("*")):
        if path.suffix in (".pzl", ".clp", ".sdk"):
            try:
                grid = create_from_file(path)
            except ValueError:  # large boards separate their numbers
                grid = create_from_file(path, space_sep=True)
            if puzzle := puzzle_of(grid):
                puzzles[path.relative_to(ROOT).as_posix()] = puzzle
    return puzzles


@needs_node
def test_every_example_has_one_solution_that_keeps_the_rules():
    puzzles = example_puzzles()
    assert len(puzzles) > 200
    answers = dict(zip(puzzles, engine(list(puzzles.values())), strict=True))
    assert {name: (answer["status"], answer.get("wrong")) for name, answer in answers.items() if answer["status"] != "unique" or "wrong" in answer} == {}


def random_puzzle(kind, rng):
    """A small board whose clues come from a solution, sometimes one of them changed."""
    square = [[int(v) for v in row] for row in SQUARES.get("sudoku" if kind == "killersudoku" else kind, SQUARES["latinsquare"])]
    n = rows = cols = len(square)
    if kind in ("hidato", "numbrix"):
        rows, cols = 3, 4
        square = [[r * 4 + (c if r % 2 == 0 else 3 - c) + 1 for c in range(4)] for r in range(3)]
    elif kind == "kakuro":
        square = [["#"] * 4, *(["#", *row] for row in rng.choice([[[1, 2, 4], [2, 1, 3], [3, 5, 1]], [[9, 7, 8], [8, 9, 6], [1, 3, 2]]]))]
        if rng.random() < 0.5:
            square[3][3] = "#"
    solution = [value for row in square for value in row]
    puzzle = {"type": kind, "rows": rows, "cols": cols}
    if "sudoku" in kind:
        puzzle |= {"boxRows": 2, "boxCols": 2}
    if kind == "slitherlink":
        inside = {(1, 1)}
        while len(inside) < rng.randint(2, 6):
            r, c = rng.choice(sorted(inside))
            inside.add(rng.choice([(max(r - 1, 0), c), (min(r + 1, 3), c), (r, max(c - 1, 0)), (r, min(c + 1, 3))]))
        near = lambda r, c: [(r - 1, c), (r + 1, c), (r, c - 1), (r, c + 1)]  # noqa: E731
        solution = [sum(((r, c) in inside) != (cell in inside) for cell in near(r, c)) for r in range(4) for c in range(4)]
    kept = rng.sample(range(rows * cols), rng.randint(0, 10 if kind in ("slitherlink", "hidato") else 5))
    puzzle["cells"] = [value if i in kept or value == "#" else None for i, value in enumerate(solution)]
    clues = [i for i in kept if solution[i] != "#"]
    if clues and rng.random() < 0.3:
        puzzle["cells"][rng.choice(clues)] = rng.randint(1, 3 if kind == "slitherlink" else n)
    pairs = [(i, j) for i in range(n * n) for j in (i + 1, i + n) if j < n * n and (j == i + n or j % n)]
    if kind == "futoshiki":
        signs = rng.sample(pairs, rng.randint(2, 10))
        puzzle["inequalities"] = [dict(zip(("less", "greater"), sorted(pair, key=solution.__getitem__), strict=True)) for pair in signs]
    if kind in ("kenken", "killersudoku"):
        free, puzzle["cages"] = set(range(n * n)), []
        for i, j in rng.sample(pairs, len(pairs)):
            if {i, j} <= free and rng.random() < 0.8:
                free -= {i, j}
                a, b = solution[i], solution[j]
                op, target = rng.choice([("+", a + b), ("-", abs(a - b)), ("*", a * b)] if kind == "kenken" else [("+", a + b)])
                puzzle["cages"].append({"cells": [i, j], "op": op, "target": target})
        puzzle["cages"] += [{"cells": [i], "op": "+", "target": solution[i]} for i in sorted(free)]
        if rng.random() < 0.3:
            rng.choice(puzzle["cages"])["target"] += 1
    if kind == "str8ts":
        puzzle["black"] = sorted(rng.sample(range(n * n), rng.randint(0, 4)))
        puzzle["cells"] = [puzzle["cells"][i] or "#" if i in puzzle["black"] else puzzle["cells"][i] for i in range(n * n)]
    if kind == "kakuro":
        puzzle["clues"] = []
        for i in range(1, 4):
            across, down = ([v for v in line if v != "#"] for line in (square[i][1:], [square[r][i] for r in range(1, 4)]))
            puzzle["clues"] += [{"cell": i * 4, "across": sum(across) + (rng.random() < 0.1)}, {"cell": i, "down": sum(down)}]
    return puzzle


@needs_node
def test_random_small_boards_get_the_python_solvers_answer():
    rng = random.Random(20261224)
    puzzles = [random_puzzle(kind, rng) for kind in KINDS for _ in range(100)]
    seen = collections.defaultdict(set)
    for puzzle, ours in zip(puzzles, engine(puzzles), strict=True):
        theirs = json.loads(web_api.solve_json(json.dumps(puzzle)))
        assert "wrong" not in ours, puzzle
        assert {**ours, "solutions": 0} == {key: value for key, value in theirs.items() if key != "elapsed"} | {"solutions": 0}, puzzle
        if theirs["status"] == "unique":
            (mine,), (other,) = ours["solutions"], theirs["solutions"]
            assert mine["cells"] == other["cells"], puzzle
            assert sorted(mine["edges"]) == sorted(other["edges"]), puzzle
        seen[puzzle["type"]].add(theirs["status"])
    assert {kind: statuses for kind, statuses in seen.items() if not statuses >= {"unique", "multiple", "no-solution"}} == {}


@needs_node
def test_refused_puzzles_get_the_python_solvers_message():
    fixtures = json.loads((ROOT / "web/tests/fixtures/payloads.json").read_text(encoding="utf-8"))
    puzzles = [fixture["payload"] for fixture in fixtures]
    puzzles += [[], {}, {"type": "sudoku", "grid": 1}, {"type": "sudoku", "rows": 4, "cols": 4, "boxRows": 2, "boxCols": 2, "cells": [5] + [None] * 15}]
    for puzzle, ours in zip(puzzles, engine(puzzles), strict=True):
        theirs = json.loads(web_api.solve_json(json.dumps(puzzle)))
        assert (ours["status"], ours.get("message")) == (theirs["status"], theirs.get("message")), puzzle
