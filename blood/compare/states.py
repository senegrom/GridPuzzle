"""Apply the rules of both solvers to random states, and compare what becomes of these.

usage: python states.py ORDERED_COPY STATES_EXE [--kinds KIND,...] [--count N] [--seed N] [--jobs N]

A KIND is that of a rule, as in rule.blood, or Mixed for several rules at once, or Runs for sums that cross each
other as in a Kakuro, or Cages for boards with cages and what cages.blood finds out about them. Of each kind --count
states are made. Most leave values possible that satisfy the rule, the others are damaged. They hold known cells, few
or many candidates, and guarantees of all shapes. After each step (every rule once, every guarantee once, and so on,
and in the end all of them until nothing changes) cells, rules and guarantees have to be the same in both solvers,
also those that a contradiction leaves half done.

Prints for every kind how many states there were and what the first step did to them, and the first differences. The
exit status is 0 if there are none. Works in the current folder, where it leaves the lists of states that differ.
"""

import argparse
import collections
import concurrent.futures
import itertools
import json
import math
import os
import random
import subprocess
import sys
import tempfile
import zlib

sys.dont_write_bytecode = True
a = argparse.ArgumentParser()
a.add_argument("copy")
a.add_argument("exe")
a.add_argument("--kinds", default="")
a.add_argument("--count", type=int, default=1000)
a.add_argument("--seed", type=int, default=1)
a.add_argument("--jobs", type=int, default=3)
args = a.parse_args()
sys.path.insert(0, args.copy)
from gridsolver import web_api  # noqa: E402
from gridsolver.abstract_grids.grid import Grid, SolveStatus  # noqa: E402
from gridsolver.rules import cages, lines, rules, straights, sumrules, uneq, unique  # noqa: E402
from gridsolver.solver import propagation, rulehelpers, solve_guarantees  # noqa: E402

rng = random.Random()


# What the Python solver makes of a state ------------------------------------------------------------------------------


def rule(grid, r):
    cells, n = r["cells"], r["numbers"]
    match r["kind"]:
        case "AtMostOnce":
            return unique.ElementsAtMostOnce(grid, cells)
        case "AtLeastOnce":
            return unique.ElementsAtLeastOnce(grid, cells)
        case "Sum":
            return sumrules.SumRule(grid, cells, n[0])
        case "SumAtMostOnce":
            return sumrules.SumAndElementsAtMostOnce(grid, cells, n[0])
        case "Difference":
            return sumrules.DiffRule(grid, cells, n[0])
        case "Product":
            return sumrules.ProdRule(grid, cells, n[0])
        case "Quotient":
            return sumrules.DivRule(grid, cells, n[0])
        case "Cage":
            return cages.CageRule(grid, cells, itertools.batched(n, len(cells)))
        case "Less":
            return uneq.IneqRule(grid, n[1], n[0])
        case "Line":
            return lines.LineRule(grid, cells, [sign - 1 for sign in n])
        case "Unequal":
            return uneq.UneqRule(grid, n[0], [c for c in cells if c != n[0]])
        case "ApartByTwo":
            return uneq.DiffGe2Rule(grid, n[0], [c for c in cells if c != n[0]])
        case "Street":
            return straights.ConsecutiveSetRule(grid, cells)
        case reason:
            return rules.UnsatisfiableRule(grid, cells, reason)


def kind(r):
    match type(r).__name__:
        case "ElementsAtMostOnce":
            return "AtMostOnce"
        case "ElementsAtLeastOnce":
            return "AtLeastOnce"
        case "SumRule":
            return f"Sum {r.sum}"
        case "SumAndElementsAtMostOnce":
            return f"SumAtMostOnce {r.sum}"
        case "DiffRule":
            return f"Difference {r.diff}"
        case "ProdRule":
            return f"Product {r.prod}"
        case "DivRule":
            return f"Quotient {r.div}"
        case "CageRule":
            return f"Cage {len(r.ways)} {zlib.crc32(';'.join(map(listed, r.ways)).encode()):08x}"
        case "IneqRule":
            return f"Less {r.lt_cell}<{r.gt_cell}"
        case "LineRule":
            return f"Line {listed(r.signs)}"
        case "UneqRule":
            return f"Unequal {r.origin_cell}"
        case "DiffGe2Rule":
            return f"ApartByTwo {r.origin_cell}"
        case "ConsecutiveSetRule":
            return "Street"
        case "ConsecutiveAdjacencyRule":
            return "Path"
        case "BoardLoopRule":
            return "Loop"
        case "PlacementsRule":
            return f"Placements {listed(map(len, r.placements))}"
        case "UnsatisfiableRule":
            return f"Unsatisfiable: {r.reason}"


STEPS = {
    "rules": propagation.apply_rules,
    "guarantees": solve_guarantees.filter_guarantees,
    "propagate": propagation.propagate_basic,
    "unequal_pairs": rulehelpers.rulehelper_atmostonce,
    "cage_sums": rulehelpers.rulehelper_sum_atmostonce,
    "house_sums": rulehelpers.rulehelper_house_sums,
}


def run(case):
    """What states.blood writes about the same state."""
    grid = (
        web_api.build_grid(case["board"])
        if case["board"]
        else Grid(case["rows"], case["cols"], case["values"])
    )
    if case["only"]:
        grid.rules = type(grid.rules)(r for r in grid.rules if kind(r).split()[0] == case["only"])
    grid.add_rules_checked([rule(grid, r) for r in case["rules"]])
    grid.add_gtees_checked(
        [rules.Guarantee(g["value"], frozenset(g["cells"]), grid.rows, grid.cols) for g in case["guarantees"]]
    )
    for cell, value, options in zip(case["at"], case["known"], case["candidates"]):
        grid._known[cell] = value
        possible = grid._candidates[cell]
        set.clear(possible)
        set.update(possible, options)
    after = []
    for step in case["steps"]:
        try:
            outcome = "contradiction" if STEPS[step](grid) is SolveStatus.INVALID else "ok"
        except rules.InvalidGrid:
            outcome = "contradiction"
        after.append(f"{step} {outcome} | {describe(grid)}")
        if outcome != "ok":
            break
    return after


def describe(grid):
    every = set(range(1, grid.max_elem + 1))
    cells = [
        f"{c}={v}:{listed(options)}"
        for c, (v, options) in enumerate(zip(grid._known, grid._candidates))
        if v or options != every
    ]
    of_rules = [
        [f"{kind(r)} in {listed(sorted(r.cells))}" for r in some] for some in (grid.rules, grid.rules_ia)
    ]
    of_guarantees = [
        [f"{g.val} in {listed(sorted(g.cells))}" for g in some]
        for some in (grid.guarantees, grid.guarantees_ia)
    ]
    parts = [
        " ".join(cells),
        "; ".join(of_rules[0]),
        "; ".join(sorted(of_rules[1])),
        "; ".join(of_guarantees[0]),
        "; ".join(sorted(of_guarantees[1])),
        listed(grid.trouble),
    ]
    return " | ".join(parts)


def listed(items):
    return ",".join(map(str, items))


# Random states ---------------------------------------------------------------------------------------------------------


def board():
    """How many rows, columns and values: mostly square boards from 2 x 2 to 25 x 25."""
    if rng.random() < 0.15:
        return 1, rng.randint(2, 90), rng.choice((2, 5, 9, 9, 16, 25))
    n = rng.choice((2, 3, 4, 4, 5, 6, 6, 7, 8, 9, 9, 9, 9, 10, 12, 12, 16, 16, 20, 25, 25))
    return n, n, n


def leave(truth, values, damage=0.4):
    """Known values and candidates that leave `truth` possible, a value for some cells, but for a few accidents."""
    share, density = rng.choice((0, 0, 0.1, 0.3, 0.6, 0.9, 1)), rng.choice((0, 0.05, 0.1, 0.2, 0.4, 0.7, 1))
    known, candidates = {}, {}
    for cell, value in truth.items():
        known[cell] = value if rng.random() < share else 0
        candidates[cell] = (
            {value} if known[cell] else {value} | {v for v in range(1, values + 1) if rng.random() < density}
        )
    if rng.random() < damage:
        for _ in range(rng.choice((1, 1, 2, 4))):
            cell = rng.choice(list(truth))
            if known[cell]:
                known[cell] = rng.randint(1, values)
                candidates[cell] = {known[cell]}
            elif len(candidates[cell]) > 1:
                candidates[cell].discard(truth[cell])
            else:
                candidates[cell] = {rng.randint(1, values)}
    return known, candidates


def promises(truth, values, count):
    """Guarantees about the cells of `truth` and a few others, most of them true."""
    found = []
    for _ in range(rng.choice((0, 0, 1, 1, 2, 3, 6, 12))):
        cell = rng.choice(list(truth))
        value, area = (truth[cell], {cell}) if rng.random() < 0.85 else (rng.randint(1, values), set())
        pool = list(truth) if rng.random() < 0.75 else range(count)
        size = rng.choice((1, 1, 2, 2, 3, 4, len(truth) - 2, len(truth) - 1, len(truth)))
        area |= set(rng.sample(pool, min(max(size - len(area), 0 if area else 1), len(pool))))
        found.append({"value": value, "cells": sorted(area)})
    return found


def turns(most):
    return ["rules", "guarantees"] * rng.randint(1, most)


def case(shape, truth, own_rules, steps=None, **more):
    rows, cols, values = shape
    known, candidates = leave(truth, values, more.pop("damage", 0.4))
    return {
        "rows": rows,
        "cols": cols,
        "values": values,
        "board": None,
        "only": "",
        "at": list(truth),
        "known": list(known.values()),
        "candidates": [sorted(some) for some in candidates.values()],
        "rules": own_rules,
        "guarantees": promises(truth, values, rows * cols),
        "steps": steps or [*turns(3), "propagate"],
        **more,
    }


def about(what, cells, *numbers):
    return {"kind": what, "numbers": list(numbers), "cells": sorted(cells)}


def places(shape, most, least=1):
    count = shape[0] * shape[1]
    return sorted(
        rng.sample(range(count), rng.randint(min(least, count), max(min(most, count), min(least, count))))
    )


def missed(target, least=0):
    """`target`, or now and then another one."""
    if rng.random() < 0.8:
        return target
    return max(
        least, rng.choice((target - 1, target + 1, target - 3, target + 4, rng.randint(0, 2 * target + 2)))
    )


def different(cells, values):
    """Different values for the cells, as long as there are any."""
    order = rng.sample(range(1, values + 1), values)
    return {c: order[i] if i < values else rng.randint(1, values) for i, c in enumerate(cells)}


def anything(cells, values):
    return {c: rng.randint(1, values) for c in cells}


def at_most_once():
    shape = board()
    cells = places(shape, shape[2] + (rng.random() < 0.05))
    return case(shape, different(cells, shape[2]), [about("AtMostOnce", cells)])


def at_least_once():
    shape = board()
    cells = places(shape, shape[2] + 1, shape[2] - 1)
    return case(shape, different(cells, shape[2]), [about("AtLeastOnce", cells)])


def total():
    shape = board()
    truth = anything(places(shape, 12), shape[2])
    return case(shape, truth, [about("Sum", truth, missed(sum(truth.values())))])


def cage():
    shape = board()
    truth = different(
        places(shape, min(shape[2], 12 if rng.random() < 0.02 else rng.choice((2, 3, 4, 5, 6, 7, 8, 9)))),
        shape[2],
    )
    return case(shape, truth, [about("SumAtMostOnce", truth, missed(sum(truth.values())))])


def product():
    shape = board()
    truth = anything(places(shape, 12), shape[2])
    target = 1
    for v in truth.values():
        target *= v
    return case(shape, truth, [about("Product", truth, max(1, min(missed(target, 1), 10**12)))])


def difference():
    shape = board()
    truth = anything(places(shape, 2, 2), shape[2])
    a, b = truth.values()
    return case(shape, truth, [about("Difference", truth, missed(abs(a - b)))])


def quotient():
    shape = board()
    cells = places(shape, 2, 2)
    a = rng.randint(1, shape[2])
    times = rng.randint(1, shape[2] // a)
    values = [a, a * times] if rng.random() < 0.5 else [a * times, a]
    return case(shape, dict(zip(cells, values)), [about("Quotient", cells, missed(times, 1))])


def filling():
    shape = board()
    cells = places(shape, 6)
    truth = anything(cells, shape[2])
    most = rng.choice((1, 2, 5, 20, 100))
    # Ways that have some values in common, and mostly the true one among them.
    ways = {
        tuple(v if rng.random() < 0.5 else rng.randint(1, shape[2]) for v in truth.values())
        for _ in range(rng.randrange(most))
    }
    if rng.random() < 0.9:
        ways.add(tuple(truth.values()))
    return case(shape, truth, [about("Cage", cells, *itertools.chain(*sorted(ways)))])


def less():
    shape = board()
    cells = places(shape, 2, 2)
    a, b = sorted(rng.sample(range(1, shape[2] + 1), 2))
    rng.shuffle(cells)
    return case(shape, dict(zip(cells, (a, b))), [about("Less", cells, *cells)])


def line():
    n = rng.choice((1, 2, 3, 4, 5, 5, 6, 7, 8, 9))
    shape = rng.choice(((n, n, n), (1, rng.randint(n, 40), n)))
    cells = places(shape, n, n)
    truth = different(cells, n)
    held = list(truth.values())
    signs = [
        1 if rng.random() < 0.5 else 0 if rng.random() < 0.1 else 2 if a < b else 0
        for a, b in itertools.pairwise(held)
    ]
    return case(shape, truth, [about("Line", cells, *signs)])


def unequal():
    shape = board()
    cells = places(shape, 3 * shape[2], 2)
    truth = anything(cells, shape[2])
    origin = rng.choice(cells)
    for c in cells:
        if c != origin and truth[c] == truth[origin] and rng.random() < 0.97:
            truth[c] = truth[c] % shape[2] + 1
    return case(shape, truth, [about("Unequal", cells, origin)])


def apart_by_two():
    shape = board()
    cells = places(shape, 9, 2)
    truth = anything(cells, shape[2])
    origin = rng.choice(cells)
    far = [v for v in range(1, shape[2] + 1) if abs(v - truth[origin]) > 1] or [truth[origin]]
    for c in cells:
        if c != origin and rng.random() < 0.97:
            truth[c] = rng.choice(far)
    return case(shape, truth, [about("ApartByTwo", cells, origin)])


def street():
    n = rng.randint(2, 9)
    size = rng.randint(2, n)
    shape = 1, rng.randint(size, 81), n
    first = rng.randint(1, n - size + 1)
    cells = places(shape, size, size)
    return case(
        shape, dict(zip(cells, rng.sample(range(first, first + size), size))), [about("Street", cells)]
    )


def unsatisfiable():
    shape = board()
    truth = anything(places(shape, 20), shape[2])
    return case(shape, truth, [about("Unsatisfiable", truth)])


def loop():
    """The edges of a board with clues, most as the border of a random area without holes has them, which is a loop."""
    rows, cols = rng.randint(1, 7), rng.randint(1, 7)
    if rng.random() < 0.05:
        rows, cols = rng.randint(8, 25), rng.randint(8, 25)
    area = {(rng.randrange(rows), rng.randrange(cols))}
    for _ in range(rng.randint(0, rows * cols)):
        r, c = rng.choice(sorted(area))
        down, right = rng.choice(((0, 1), (1, 0), (0, -1), (-1, 0)))
        if 0 <= r + down < rows and 0 <= c + right < cols:
            area.add((r + down, c + right))
    across = (rows + 1) * cols
    edges = across + rows * (cols + 1)

    def drawn(e):
        if e < across:
            r, c = divmod(e, cols)
            return ((r, c) in area) != ((r - 1, c) in area)
        r, c = divmod(e - across, cols + 1)
        return ((r, c) in area) != ((r, c - 1) in area)

    share, wrong = rng.choice((0, 0.1, 0.3, 0.6, 0.9, 1)), rng.choice((0, 0, 0, 0.01, 0.05, 0.3))
    known, candidates = [0] * edges, []
    for e in range(edges):
        v = 1 + (drawn(e) != (rng.random() < wrong))
        candidates.append([v] if rng.random() < share else [1, 2])
        if len(candidates[e]) == 1 and rng.random() < 0.8:
            known[e] = v
    clued = rng.choice((0, 0.1, 0.4, 0.7, 1))

    def true_clue(i):
        return sum(map(drawn, (i, i + cols, across + i + i // cols, across + i + i // cols + 1)))

    clues = [
        None if rng.random() >= clued else rng.randrange(5) if rng.random() < wrong else true_clue(i)
        for i in range(rows * cols)
    ]
    return {
        "rows": 1,
        "cols": edges,
        "values": 2,
        "board": {"version": 1, "type": "slitherlink", "rows": rows, "cols": cols, "cells": clues},
        "only": "",
        "at": list(range(edges)),
        "known": known,
        "candidates": candidates,
        "rules": [],
        "guarantees": [],
        "steps": [*turns(3), "propagate"],
    }


def placements():
    """A pandiagonal square that some solution fits, but for a few accidents, and with room for more."""
    n = rng.choice((5, 5, 7, 7, 7, 11))
    step = rng.choice([k for k in range(2, n - 1) if (k - 1) % n and (k + 1) % n])
    names = rng.sample(range(1, n + 1), n)
    truth = {c: names[(step * (c % n) + c // n) % n] for c in range(n * n)}
    made = case((n, n, n), truth, [], damage=0.2)
    for _ in range(rng.randrange(4)):  # the places of other values, all of a placement at once
        value, start = rng.randint(1, n), rng.randrange(n)
        for r in range(n):
            made["candidates"][r + n * ((start + step * r) % n)] = sorted(
                {value, *made["candidates"][r + n * ((start + step * r) % n)]}
            )
    made["candidates"] = [[v] if v else some for v, some in zip(made["known"], made["candidates"])]
    return {
        **made,
        "board": {
            "version": 1,
            "type": "pandiagonallatinsquare",
            "rows": n,
            "cols": n,
            "cells": [None] * (n * n),
        },
        "only": rng.choice(("Placements", "")),
    }


def path():
    """The cells of a board that a random path visits, most with what the path has there among their candidates."""
    diagonal, big = rng.random() < 0.5, rng.random() < 0.04
    rows, cols = (rng.randint(9, 25), rng.randint(9, 25)) if big else (rng.randint(1, 8), rng.randint(1, 8))
    if rows * cols < 2:
        cols += 1
    way = snake(rows, cols) if not diagonal and (big or rng.random() < 0.2) else walk(rows, cols, diagonal)
    if not diagonal and len(way) < rows * cols:
        way = snake(rows, cols)
    if rng.random() < 0.5:
        way = way[::-1]
    number = {place: i + 1 for i, place in enumerate(way)}
    grid = [(r, c) for r in range(rows) for c in range(cols)]
    truth, n = [number[place] for place in grid if place in number], len(way)
    share, near = rng.choice((0, 0.1, 0.3, 0.6, 0.9, 1)), rng.random() < 0.5
    density = rng.choice((0, 0.02, 0.05)) if big else rng.choice((0, 0.02, 0.05, 0.1, 0.3, 0.7, 1))
    known = [v if rng.random() < share else 0 for v in truth]
    candidates = [
        {v}
        if known[i]
        else {v}
        | {w for w in range(1, n + 1) if rng.random() < (density * 4 / (1 + abs(w - v)) if near else density)}
        for i, v in enumerate(truth)
    ]
    for _ in range(rng.choice((0, 0, 0, 1, 1, 2, 4))):
        i, j = rng.randrange(n), rng.randrange(n)
        if not known[i] and len(candidates[i]) > 1:
            candidates[i].discard(truth[i])
        elif known[i] and known[j]:
            known[i], known[j], candidates[i], candidates[j] = (
                known[j],
                known[i],
                candidates[j],
                candidates[i],
            )
    if rng.random() < 0.8:  # what the rule that all differ has done before
        for i in range(n):
            if not known[i]:
                candidates[i] -= set(known)
        if not all(candidates):
            return path()
    return {
        "rows": 1,
        "cols": n,
        "values": n,
        "board": {
            "version": 1,
            "type": "hidato" if diagonal else "numbrix",
            "rows": rows,
            "cols": cols,
            "cells": [None if place in number else "#" for place in grid],
        },
        "only": "",
        "at": list(range(n)),
        "known": known,
        "candidates": [sorted(some) for some in candidates],
        "rules": [],
        "guarantees": [],
        "steps": [*turns(3), "propagate"],
    }


def snake(rows, cols):
    return [(r, c if r % 2 == 0 else cols - 1 - c) for r in range(rows) for c in range(cols)]


def walk(rows, cols, diagonal):
    """The longest of a few random walks that turn to where few ways lead on."""
    steps = [
        (a, b) for a in (-1, 0, 1) for b in (-1, 0, 1) if (a, b) != (0, 0) and (diagonal or a == 0 or b == 0)
    ]
    blocked = rng.choice((0, 0.1, 0.25)) if diagonal else 0
    free = {(r, c) for r in range(rows) for c in range(cols) if rng.random() >= blocked}
    if len(free) < 2:
        return snake(rows, cols)
    best = []
    for _ in range(6):
        way, left = [rng.choice(sorted(free))], set(free)
        while True:
            left.discard(way[-1])
            onward = [n for n in ((way[-1][0] + a, way[-1][1] + b) for a, b in steps) if n in left]
            if not onward:
                break
            exits = {n: sum((n[0] + a, n[1] + b) in left for a, b in steps) for n in onward}
            way.append(
                rng.choice([n for n in onward if exits[n] <= min(exits.values()) + (rng.random() < 0.15)])
            )
        if len(way) > len(best):
            best = way
    return best if len(best) > 1 else snake(rows, cols)


def mixed():
    """Several rules that the same values satisfy, on few cells."""
    values = rng.choice((2, 3, 4, 5, 6, 9, 9, 12, 25))
    shape = 1, rng.choice((3, 5, 8, 12, 20, 40)), values
    truth = anything(range(shape[1]), values)
    own = []
    for _ in range(rng.randint(1, 3 * shape[1])):
        cells = places(shape, rng.choice((2, 2, 2, 3, 4, 6, 9)))
        held = [truth[c] for c in cells]
        differ = len(set(held)) == len(held)
        match rng.randrange(9):
            case 0 | 1 if differ:
                own.append(about("AtMostOnce", cells))
            case 2 if differ:
                own.append(about("SumAtMostOnce", cells, sum(held)))
            case 3:
                own.append(about("Sum", cells, sum(held)))
            case 4 if len(cells) == 2:
                own.append(about("Difference", cells, abs(held[0] - held[1])))
            case 5 if len(cells) == 2 and max(held) % min(held) == 0:
                own.append(about("Quotient", cells, max(held) // min(held)))
            case 6 if len(cells) == 2 and differ:
                own.append(about("Less", cells, *(cells if held[0] < held[1] else cells[::-1])))
            case 7:
                others = [c for c in cells[1:] if truth[c] != held[0]]
                if others:
                    own.append(about("Unequal", [cells[0], *others], cells[0]))
            case 8:
                others = [c for c in cells[1:] if abs(truth[c] - held[0]) > 1]
                if others:
                    own.append(about("ApartByTwo", [cells[0], *others], cells[0]))
    if not own:
        own.append(about("AtMostOnce", [0]))
    return case(
        shape, truth, own, [*turns(6), "unequal_pairs", "cage_sums", *turns(3), "propagate"], damage=0.2
    )


def runs():
    """Rows and columns of a rectangle, each with its sum and different values."""
    rows, cols = rng.randint(2, 7), rng.randint(2, 7)
    order, down, across = (rng.sample(range(9), 9) for _ in range(3))
    truth = {r * cols + c: order[(down[r] + across[c]) % 9] + 1 for r in range(rows) for c in range(cols)}
    lines = [[r * cols + c for c in range(cols)] for r in range(rows)] + [
        [r * cols + c for r in range(rows)] for c in range(cols)
    ]
    own = [
        about(
            "SumAtMostOnce",
            line,
            missed(sum(truth[c] for c in line)) if rng.random() < 0.05 else sum(truth[c] for c in line),
        )
        for line in lines
    ]
    made = case((1, rows * cols, 9), truth, own, [*turns(6), "propagate"], damage=0.1)
    return {**made, "guarantees": []} if rng.random() < 0.7 else made


def caged():
    """A square board with random cages, partly filled, and what cages and houses say together."""
    n = rng.choice((2, 3, 4, 4, 6, 6, 9, 9, 9, 12))
    high = max(h for h in range(1, n + 1) if n % h == 0 and h * h <= n)
    wide = n // high
    killer = rng.random() < 0.6
    if not killer:
        high, wide = 1, n
    lines = [
        r
        for band in rng.sample(range(wide), wide)
        for r in rng.sample(range(band * high, band * high + high), high)
    ]
    stacks = [
        c
        for stack in rng.sample(range(high), high)
        for c in rng.sample(range(stack * wide, stack * wide + wide), wide)
    ]
    order = rng.sample(range(1, n + 1), n)
    answer = [order[(r % high * wide + r // high + c) % n] for r in lines for c in stacks]
    left, found, wrong = set(range(n * n)), [], rng.choice((0, 0, 0, 0.05, 0.3))
    most = rng.choice((1, 2, 3, 4, 5, 6))
    while left:
        area = [rng.choice(sorted(left))]
        left.discard(area[0])
        for _ in range(rng.randrange(most)):
            beside = sorted(
                {
                    j
                    for i in area
                    for j in ((i - 1) if i % n else -1, (i + 1) if (i + 1) % n else -1, i - n, i + n)
                }
                & left
            )
            beside = [j for j in beside if not killer or answer[j] not in [answer[i] for i in area]]
            if not beside:
                break
            area.append(rng.choice(beside))
            left.discard(area[-1])
        target = sum(answer[i] for i in area)
        found.append(
            {
                "cells": area,
                "target": max(1, target + rng.choice((-2, -1, 1, 2))) if rng.random() < wrong else target,
            }
        )
        if not killer:  # another kind of arithmetic, if it is possible
            held = sorted(answer[i] for i in area)
            op = rng.choice("+*-/")
            if op == "*":
                found[-1].update(op=op, target=max(1, math.prod(held) + found[-1]["target"] - target))
            if len(held) == 2 and op == "-":
                found[-1].update(op=op, target=max(1, held[1] - held[0]))
            if len(held) == 2 and op == "/" and held[1] % held[0] == 0:
                found[-1].update(op=op, target=held[1] // held[0])
    payload = {
        "version": 1,
        "type": "killersudoku" if killer else "kenken",
        "rows": n,
        "cols": n,
        "cells": [None] * (n * n),
        "cages": found,
    }
    if killer:
        payload.update(boxRows=high, boxCols=wide)
    truth = {c % n * n + c // n: v for c, v in enumerate(answer)}
    steps = rng.choice(([], turns(4), ["propagate"])) + ["unequal_pairs", "cage_sums", "house_sums"]
    steps += rng.choice(([], ["house_sums"], [*turns(4), "cage_sums", "house_sums", *turns(4)]))
    made = case((n, n, n), dict(sorted(truth.items())), [], steps, damage=0.1)
    return {**made, "board": payload, "guarantees": []}


GENERATORS = {
    "AtMostOnce": at_most_once,
    "AtLeastOnce": at_least_once,
    "Sum": total,
    "SumAtMostOnce": cage,
    "Difference": difference,
    "Product": product,
    "Quotient": quotient,
    "Cage": filling,
    "Less": less,
    "Line": line,
    "Unequal": unequal,
    "ApartByTwo": apart_by_two,
    "Street": street,
    "Path": path,
    "Loop": loop,
    "Placements": placements,
    "Unsatisfiable": unsatisfiable,
    "Mixed": mixed,
    "Runs": runs,
    "Cages": caged,
}


# The comparison ---------------------------------------------------------------------------------------------------------


def compare(task):
    """Makes `size` states of one kind and compares. Returns what happened to them and the first differences."""
    what, seed, size = task
    rng.seed(f"{what} {seed}")
    cases = [GENERATORS[what]() for _ in range(size)]
    handle, name = tempfile.mkstemp(".json", dir=".")
    with open(handle, "w", encoding="utf-8", newline="\n") as file:
        file.writelines(json.dumps(one) + "\n" for one in cases)
    ours = subprocess.run([args.exe, name], stdout=subprocess.PIPE, encoding="utf-8")
    count, differ, here = collections.Counter(), [], ours.stdout.splitlines()
    for number, (one, mine) in enumerate(itertools.zip_longest(cases, here[:size], fillvalue="")):
        theirs, mine = run(one), mine.split(" || ")
        count["states"] += 1
        count[effect(one, theirs[0])] += 1
        count["contradictions in the end"] += " contradiction | " in theirs[-1][:40]
        if mine != theirs:
            differ.append((f"{what} {seed}/{size} state {number}", one, theirs, mine))
    if ours.returncode or len(here) != size:
        differ.append((f"{what} {seed}/{size}: status {ours.returncode}, {len(here)} lines", {}, [], []))
    if not differ:
        os.unlink(name)
    return what, count, differ


def effect(one, line):
    """What the first step did."""
    outcome, cells, active, retired, promised, *_ = line.split(" | ")
    if outcome.endswith("contradiction"):
        return "contradiction"
    before = " ".join(
        f"{c}={v}:{listed(some)}"
        for c, v, some in sorted(zip(one["at"], one["known"], one["candidates"]))
        if v or len(some) < one["values"]
    )
    parts = ["removed" if cells != before else "nothing removed"]
    if retired:
        parts.append("replaced" if active and not one["board"] and len(one["rules"]) == 1 else "retired")
    if promised.count(" in ") > len(one["guarantees"]) and not one["board"]:
        parts.append("new guarantees")
    return ", ".join(parts)


def main():
    sys.stdout.reconfigure(encoding="utf-8", newline="\n")
    kinds = args.kinds.split(",") if args.kinds else list(GENERATORS)
    size = min(250, args.count)
    tasks = [
        (what, args.seed * 100000 + part, min(size, args.count - part * size))
        for part in range(-(-args.count // size))
        for what in kinds
    ]
    counts, differ = {what: collections.Counter() for what in kinds}, []
    with concurrent.futures.ProcessPoolExecutor(args.jobs, initializer=idle) as pool:
        for what, count, more in pool.map(compare, tasks) if args.jobs > 1 else map(compare, tasks):
            counts[what] += count
            differ += more
    for what in kinds:
        states = counts[what].pop("states")
        bad = sum(name.startswith(what + " ") for name, *_ in differ)
        print(
            f"{what}: {states - bad} the same, {bad} different; "
            + ", ".join(f"{k}: {v}" for k, v in sorted(counts[what].items()))
        )
    for name, one, theirs, mine in differ[:8]:
        print(f"\n{name}\n  {json.dumps(one)[:1500]}")
        for a, b in itertools.zip_longest(theirs, mine, fillvalue="nothing"):
            if a != b:
                print(f"  Python: {a[:900]}\n  Blood:  {b[:900]}")
                break
    return int(bool(differ))


def idle():
    import ctypes

    k = ctypes.WinDLL("kernel32")
    k.GetCurrentProcess.restype = ctypes.c_void_p
    k.SetPriorityClass(ctypes.c_void_p(k.GetCurrentProcess()), 0x40)


if __name__ == "__main__":
    sys.exit(main())
