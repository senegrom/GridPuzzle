"""Try single techniques on made-up positions in both solvers, and compare what they say and do.

usage: python positions.py ORDERED_COPY POSITIONS_EXE [--only LABEL,...] [--sizes SIZE,...] [--count N] [--seed N]

Puzzles rarely get as far as some techniques. A position is a solved grid in which cells may hold a few values more,
after the rules have said all they can. Besides rows and columns there may be boxes, diagonals, other groups, cells a
knight's move apart, and signs. Where a technique takes several values from a cell, it is tried again with nothing
but these in the cell, so that it runs into a contradiction.
A SIZE is small (up to 6 x 6), middle (up to 9 x 9), large (up to 13 x 13) or huge (up to 25 x 25). --count positions
are made of each. The labels are those of techniques.blood.

Prints how often each kind of deduction occurred and the first differences. The exit status is 0 if there are none.
"""

import argparse
import collections
import json
import logging
import math
import os
import random
import subprocess
import sys
import tempfile

sys.dont_write_bytecode = True
a = argparse.ArgumentParser()
a.add_argument("copy")
a.add_argument("exe")
a.add_argument(
    "--only",
    default="locked_candidate,skyscraper,empty_rectangle,ineq_bounds,"
    "xy_wing,xyz_wing,w_wing,x_chain,xy_chain,als_xz,als_xy_wing,sue_de_coq,naked_tuples,hidden_tuples,fish,finned-fish,aic,forcing_chain,nishio,forcing_net",
)
a.add_argument("--sizes", default="small,middle")
a.add_argument("--count", type=int, default=20)
a.add_argument("--seed", type=int, default=1)
args = a.parse_args()
sys.path.insert(0, args.copy)
from gridsolver.abstract_grids.grid import Grid, SolveStatus  # noqa: E402
from gridsolver.rules.rules import Guarantee, InvalidGrid  # noqa: E402
from gridsolver.rules.uneq import IneqRule, UneqRule  # noqa: E402
from gridsolver.rules.unique import ElementsAtLeastOnce, ElementsAtMostOnce  # noqa: E402
from gridsolver.solver import atomic_solver, propagation, rulehelpers  # noqa: E402
from gridsolver.solver.solver_log import lg  # noqa: E402

# Kind, size and boxes of the boards.
SHAPES = {
    "small": [
        ("latin", 3, 0, 0),
        ("latin", 4, 0, 0),
        ("sudoku", 4, 2, 2),
        ("latin", 5, 0, 0),
        ("diagonals", 5, 0, 0),
        ("sudoku", 6, 2, 3),
        ("sudoku", 6, 3, 2),
    ],
    "middle": [
        ("latin", 7, 0, 0),
        ("diagonals", 7, 0, 0),
        ("sudoku", 8, 2, 4),
        ("sudoku", 9, 3, 3),
        ("sudoku", 9, 3, 3),
        ("sudoku", 9, 3, 3),
        ("latin", 9, 0, 0),
    ],
    "large": [
        ("sudoku", 10, 5, 2),
        ("diagonals", 11, 0, 0),
        ("sudoku", 12, 3, 4),
        ("latin", 12, 0, 0),
        ("diagonals", 13, 0, 0),
    ],
    "huge": [
        ("sudoku", 15, 3, 5),
        ("sudoku", 16, 4, 4),
        ("latin", 16, 0, 0),
        ("sudoku", 20, 4, 5),
        ("sudoku", 25, 5, 5),
    ],
}
MOVES = {"king": {(0, 1), (1, 0), (1, 1)}, "knight": {(1, 2), (2, 1)}}
rng = random.Random()


def shuffled(n, block):
    """0 to n - 1 with blocks of neighbours in another order, and the numbers in each block."""
    blocks = [rng.sample(range(b, b + block), block) for b in range(0, n, block)]
    return sum(rng.sample(blocks, len(blocks)), [])


def solved(kind, n, high, wide):
    """The values of a full grid, down the columns."""
    names = rng.sample(range(1, n + 1), n)
    if kind == "diagonals":
        step = rng.choice([k for k in range(2, n - 1) if all(math.gcd(k + d, n) == 1 for d in (-1, 0, 1))])
        return [names[(step * (c % n) + c // n) % n] for c in range(n * n)]
    if kind == "latin":
        high, wide = 1, n
    rows, cols = shuffled(n, high), shuffled(n, wide)
    return [
        names[(wide * (rows[c % n] % high) + rows[c % n] // high + cols[c // n]) % n] for c in range(n * n)
    ]


def houses(kind, n, high, wide):
    cells = range(n * n)
    yield from ([c for c in cells if c % n == i] for i in range(n))
    yield from ([c for c in cells if c // n == i] for i in range(n))
    if kind == "sudoku":
        yield from (
            [c for c in cells if (c % n // high, c // n // wide) == (i // high, i % high)] for i in range(n)
        )
    if kind == "diagonals":
        yield from ([c for c in cells if (c // n + i) % n == c % n] for i in range(n))
        yield from ([c for c in cells if (c // n + i) % n == n - 1 - c % n] for i in range(n))


def group(values, size):
    """Cells with different values."""
    found = {}
    for c in rng.sample(range(len(values)), len(values)):
        if len(found) < size:
            found.setdefault(values[c], c)
    return sorted(found.values())


def turned(n):
    """Another name for every value: some values change places in pairs or threes."""
    values, names = rng.sample(range(1, n + 1), rng.randint(2, n)), {v: v for v in range(1, n + 1)}
    while len(values) > 1:
        ring = [values.pop() for _ in range(min(len(values), rng.choice([2, 2, 3])))]
        names.update(zip(ring, ring[1:] + ring[:1]))
    return names


def position(shape):
    """A grid in which the rules are stuck, or None if there is nothing left to find."""
    kind, n, high, wide = shape
    values, cells, grid = solved(*shape), range(n * n), Grid(n, n, n)
    whole = list(houses(*shape))
    silent = rng.choice([0, 0, 0, 0.2])  # so many houses do not promise every value
    others = [group(values, rng.choice([n, rng.randint(2, n)])) for _ in range(rng.choice([0, 0, 1, 2, 5]))]
    grid.add_rules_checked([ElementsAtMostOnce(grid, h) for h in whole + others])
    grid.add_rules_checked(
        [ElementsAtLeastOnce(grid, h) for h in whole + others if len(h) == n and rng.random() >= silent]
    )
    if rng.random() < 0.25:
        move = MOVES[rng.choice(sorted(MOVES))]
        near = {
            c: [
                d
                for d in cells
                if (abs(c % n - d % n), abs(c // n - d // n)) in move and values[c] != values[d]
            ]
            for c in cells
        }
        grid.add_rules_checked([UneqRule(grid, c, near[c]) for c in cells if near[c]])
    if kind == "latin":
        density = rng.choice([0, 0.1, 0.3, 0.6])
        pairs = [
            (c, d)
            for c in cells
            for d in (c + 1, c + n)
            if d < n * n and d % n + d // n == c % n + c // n + 1 and rng.random() < density
        ]
        grid.add_rules_checked(
            [IneqRule(grid, max(p, key=values.__getitem__), min(p, key=values.__getitem__)) for p in pairs]
        )
    # Either a few solutions with swapped values lie over each other, or every cell has candidates at random.
    names, more = (
        [turned(n) for _ in range(rng.choice([1, 1, 2, 3]))],
        rng.choice([0.02, 0.05, 0.1, 0.2]) * min(1, 9 / n),
    )
    layered = rng.random() < 0.5
    for c in cells:
        rate = more if layered else rng.choice([0.2, 0.4, 0.6, 0.9]) * min(1, 9 / n)
        keep = (
            {values[c]}
            | {v for v in range(1, n + 1) if rng.random() < rate}
            | ({one[values[c]] for one in names} if layered else set())
        )
        grid._candidates[c].intersection_update(keep)
    if propagation.propagate_basic(grid) is not SolveStatus.NONE:
        return None
    rulehelpers.rulehelper_atmostonce(grid)
    if rng.random() < 0.2:
        for c in rng.sample(cells, 3):
            near = [d for d in cells if d != c and not grid._known[d] and values[c] in grid._candidates[d]]
            if not grid._known[c] and near:
                grid.add_gtee_checked(
                    Guarantee(
                        values[c], frozenset([c, *rng.sample(near, min(len(near), rng.randint(1, 2)))]), n, n
                    )
                )
    return grid if propagation.propagate_basic(grid) is SolveStatus.NONE else None


def written(name, grid):
    kinds = {
        "ElementsAtMostOnce": "at most once",
        "ElementsAtLeastOnce": "at least once",
        "UneqRule": "unequal",
        "IneqRule": "less",
    }
    rules = [
        (kinds[type(r).__name__], [r.lt_cell, r.gt_cell] if isinstance(r, IneqRule) else list(r.cells))
        for r in grid.rules
    ]
    return {
        "name": name,
        "size": grid.rows,
        "known": list(grid._known),
        "candidates": [list(options) for options in grid._candidates],
        "rules": [{"kind": kind, "cells": cells} for kind, cells in rules],
        "guarantees": [{"value": g.val, "cells": sorted(g.cells)} for g in grid.guarantees],
    }


def read(position):
    """The grid that `written` describes."""
    size = position["size"]
    grid = Grid(size, size, size)
    for c, value in enumerate(position["known"]):
        grid._candidates[c].intersection_update(position["candidates"][c])
        if value:
            grid[c] = value
    kinds = {
        "at most once": lambda cells: ElementsAtMostOnce(grid, cells),
        "at least once": lambda cells: ElementsAtLeastOnce(grid, cells),
        "unequal": lambda cells: UneqRule(grid, cells[0], cells[1:]),
        "less": lambda cells: IneqRule(grid, cells[1], cells[0]),
    }
    grid.add_rules_checked([kinds[rule["kind"]](rule["cells"]) for rule in position["rules"]])
    for one in position["guarantees"]:
        grid.add_gtee_checked(Guarantee(one["value"], frozenset(one["cells"]), size, size))
    return grid


class Log(logging.Handler):
    def __init__(self):
        super().__init__(0)
        self.text = ""

    def emit(self, record):
        self.text += record.getMessage() + "\n"


def attempt(grid, label):
    """What the solver says when it tries this technique, and the candidates it leaves."""
    log.text, act = "", atomic_solver.AtomicSolver._act

    def alone(self, one, action, *rest):
        if one != label:
            return one
        # In a solve these leave out what the techniques before them have looked at in vain.
        if one == "nishio":
            rest = (grid,)
        if one.startswith("hidden_tuples"):
            action, rest = self._hidden_tuples, (int(one[-1]) if one[-1].isdigit() else 7,)
        return act(self, one, action, *rest)

    atomic_solver.AtomicSolver._act = alone
    try:
        with lg.solve_context(1):
            next(
                one
                for one in atomic_solver.AtomicSolver(grid, [0], set())._solve_power_actions()
                if one == label
            )
    except InvalidGrid:
        log.text += "contradiction\n"
    finally:
        atomic_solver.AtomicSolver._act = act
    return log.text + " ".join(f"{{{', '.join(map(str, options))}}}" for options in grid._candidates) + "\n"


def tried(name, grid, labels):
    """Tries techniques on a position. Returns what each of them takes from every cell."""
    positions.append(written(name, grid))
    lost = {}
    for label in labels:
        after = grid.deepcopy()
        expected[f"{name} {label}"] = attempt(after, label)
        lost[label] = [set(one) - set(other) for one, other in zip(grid._candidates, after._candidates)]
    return lost


log = Log()
logging.basicConfig(level=0, force=True, handlers=[log])
positions, expected = [], {}


def main():
    for size in args.sizes.split(","):
        rng.seed(f"{args.seed} {size}")
        made = 0
        while made < args.count:
            shape = rng.choice(SHAPES[size])
            grid = position(shape)
            if grid is None:
                continue
            made += 1
            name = f"{shape[0]} {shape[1]} no. {args.seed}/{made}"
            for label, lost in tried(name, grid, args.only.split(",")).items():
                for c in [c for c, some in enumerate(lost) if len(some) > 1][:1]:
                    less = grid.deepcopy()
                    less._candidates[c].intersection_update(lost[c])
                    if propagation.propagate_basic(less) is SolveStatus.NONE:
                        tried(f"{name} less for {label}", less, [label])
    with tempfile.TemporaryDirectory() as folder:
        file = os.path.join(folder, "positions.json")
        with open(file, "w", encoding="utf-8") as out:
            json.dump(positions, out)
        ours = subprocess.run([args.exe, file, args.only], stdout=subprocess.PIPE, encoding="utf-8").stdout
    found = dict(part.split("\n", 1) for part in ours.split("=== ")[1:])
    differ = [key for key, text in expected.items() if found.get(key) != text]
    count = collections.Counter(
        line.split(" - ")[0] for text in expected.values() for line in text.split("\n")[:-2]
    )
    print(f"{len(positions)} positions, {len(expected)} trials, {len(differ)} different")
    print(", ".join(f"{what} {n}" for what, n in sorted(count.items())))
    for key in differ[:5]:
        a, b = found.get(key, "nothing").split("\n"), expected[key].split("\n")
        at = next((i for i, (x, y) in enumerate(zip(a, b)) if x != y), min(len(a), len(b)) - 1)
        print(f"  {key}, line {at + 1}:\n    {a[at][:200]}\n    instead of\n    {b[at][:200]}")
    return int(bool(differ))


if __name__ == "__main__":
    sys.exit(main())
