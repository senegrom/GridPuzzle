"""Describe the puzzles the Python solver reads from texts, as readings.blood does for the Blood solver.

usage: python readings.py ORDERED_COPY TEXTS.json [--same-as READINGS_EXE] [--jobs N]

TEXTS.json is a list of {"name", "text", "class"?, "by_columns", "spaced", "file"}: with "file" the text is that of a
file, with "class" it is only the values of a puzzle of that class. Prints one line per text: its name, whether it is a
CSP-Rules form, and either all that the text decides about the puzzle or why it is refused.

--same-as runs the Blood program on the same texts, compares line by line, and counts for every outcome how often
both agree. The exit status is 0 if they always do.
"""

import argparse
import collections
import concurrent.futures
import io
import itertools
import json
import pathlib
import re
import subprocess
import sys
import tempfile
import zlib

sys.dont_write_bytecode = True
a = argparse.ArgumentParser()
a.add_argument("copy")
a.add_argument("texts")
a.add_argument("--same-as", default="")
a.add_argument("--jobs", type=int, default=1)
args = a.parse_args()
sys.path.insert(0, args.copy)
from gridsolver.abstract_grids import csp_rules_loading, grid_loading  # noqa: E402
from gridsolver.grid_classes.compact_grid import CompactGrid  # noqa: E402
from gridsolver.grid_classes.slitherlink import Slitherlink  # noqa: E402
from gridsolver.grid_classes.sudoku import Sudoku  # noqa: E402


class File(type(pathlib.Path())):
    """A file whose text is not on the disk."""

    def read_text(self, encoding):
        return io.TextIOWrapper(io.BytesIO(self.content.encode()), encoding=encoding).read()


def outcome(case):
    layout = {"row_wise": not case["by_columns"], "space_sep": case["spaced"]}
    try:
        if case["file"]:
            file = File("text")
            file.content = case["text"]
            return describe(grid_loading.create_from_file(file, **layout))
        if "class" in case:
            return describe(grid_loading.create_from_str_and_class(case["text"], case["class"], **layout))
        return describe(grid_loading.create_from_str(case["text"], **layout))
    except (TypeError, ValueError) as error:
        return f"refused: {error}"


def describe(grid):
    boxes = (
        (grid.format_args.inner_grid_row, grid.format_args.inner_grid_col)
        if isinstance(grid, Sudoku)
        else (0, 0)
    )
    parts = [
        f"{type(grid).__name__} {grid.rows}x{grid.cols} of {grid.max_elem}, boxes {boxes[0]}x{boxes[1]}, {grid.technique_profile.value}"
    ]
    loop = isinstance(grid, Slitherlink)
    if isinstance(grid, CompactGrid):
        places = [] if loop else [row * grid.board_cols + col for row, col in grid.cell_to_key]
        parts.append(f"board {grid.board_rows}x{grid.board_cols}: {listed(places)}")
    else:
        parts.append(
            f"board {grid.rows}x{grid.cols}: {listed(cell % grid.rows * grid.cols + cell // grid.rows for cell in range(grid.len))}"
        )
    parts.append(
        "clues: "
        + ",".join("." if clue is None else str(clue) for row in (grid.clues if loop else ()) for clue in row)
    )
    parts.append("neighbours: " + ";".join(map(listed, getattr(grid, "adjacency", ()))))
    parts.append("ends: " + ";".join(f"{a}-{b}" for a, b in getattr(grid, "edge_endpoints", ())))
    parts.append(
        "rules: " + "; ".join(f"{kind(rule)} in {listed(sorted(rule.cells))}" for rule in grid.rules)
    )
    parts.append(
        "guarantees: " + "; ".join(f"{one.val} in {listed(sorted(one.cells))}" for one in grid.guarantees)
    )
    parts.append(
        "cells: "
        + ",".join(
            map(cell, grid.known, grid._candidates, itertools.repeat(set(range(1, grid.max_elem + 1))))
        )
    )
    parts.append(f"trouble: {listed(grid.trouble)}")
    return " | ".join(parts)


def cell(value, candidates, every):
    shown = str(value) if value else "."
    return (
        shown if candidates == ({value} if value else every) else f"{shown}{{{listed(sorted(candidates))}}}"
    )


def listed(items):
    return ",".join(map(str, items))


def kind(rule):
    match type(rule).__name__:
        case "ElementsAtMostOnce":
            return "AtMostOnce"
        case "ElementsAtLeastOnce":
            return "AtLeastOnce"
        case "SumRule":
            return f"Sum {rule.sum}"
        case "SumAndElementsAtMostOnce":
            return f"SumAtMostOnce {rule.sum}"
        case "DiffRule":
            return f"Difference {rule.diff}"
        case "ProdRule":
            return f"Product {rule.prod}"
        case "DivRule":
            return f"Quotient {rule.div}"
        case "CageRule":
            return f"Cage {len(rule.ways)} {zlib.crc32(';'.join(map(listed, rule.ways)).encode()):08x}"
        case "IneqRule":
            return f"Less {rule.lt_cell}<{rule.gt_cell}"
        case "LineRule":
            return f"Line {listed(rule.signs)}"
        case "ConsecutiveAdjacencyRule":
            return "Path"
        case "BoardLoopRule":
            return "Loop"
        case "PlacementsRule":
            return f"Placements {listed(map(len, rule.placements))}"
        case "UnsatisfiableRule":
            return f"Unsatisfiable: {rule.reason}"


def line(case):
    form = "form" if csp_rules_loading.is_csp_rules_text(case["text"]) else "values"
    return f"{case['name']}\t{form}\t{outcome(case)}\n"


def idle():
    import ctypes

    k = ctypes.WinDLL("kernel32")
    k.GetCurrentProcess.restype = ctypes.c_void_p
    k.SetPriorityClass(ctypes.c_void_p(k.GetCurrentProcess()), 0x40)


def main():
    sys.stdout.reconfigure(encoding="utf-8", newline="\n")
    cases = json.loads(pathlib.Path(args.texts).read_text(encoding="utf-8"))
    with (
        concurrent.futures.ProcessPoolExecutor(args.jobs, initializer=idle) as pool,
        tempfile.TemporaryFile("w+", encoding="utf-8", newline="\n") as ours,
    ):
        lines = pool.map(line, cases, chunksize=50) if args.jobs > 1 else map(line, cases)
        if not args.same_as:
            for one in lines:
                print(one, end="")
            return 0
        status = subprocess.run([args.same_as, args.texts], stdout=ours).returncode
        if status:
            print(f"{args.same_as} ended with status {status}")
        ours.seek(0)
        count, differ = collections.Counter(), []
        for case, theirs, here in itertools.zip_longest(cases, lines, ours, fillvalue=""):
            count[sort(theirs), theirs == here] += 1
            if theirs != here:
                differ.append((case["name"], theirs, here))
    for what in sorted({what for what, _ in count}):
        print(f"{count[what, True]:7} the same {count[what, False]:5} different  {what}")
    for name, theirs, here in differ[:20]:
        at = next((i for i, (a, b) in enumerate(zip(theirs, here)) if a != b), min(len(theirs), len(here)))
        print(
            f"\n{name}\n  Python: {theirs[max(at - 60, 0) : at + 140].strip()!r}\n  Blood:  {here[max(at - 60, 0) : at + 140].strip()!r}"
        )
    return int(bool(status or differ))


def sort(outcome):
    """What the outcome is about, without the details."""
    what = outcome.split("\t", 2)[-1].strip()
    if not what.startswith("refused"):
        return "read: " + what.split()[0]
    what = re.sub(r"'(?:\\.|[^'\\])*'|\"(?:\\.|[^\"\\])*\"", "'...'", what)
    what = re.sub(r"(coverage: ).*", r"\1...", what)
    return re.sub(r"\d+", "N", what)


if __name__ == "__main__":
    sys.exit(main())
