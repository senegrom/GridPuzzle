"""Log how the Python solver works on puzzles, as trace.blood does for the Blood solver.

usage: python trace.py ORDERED_COPY PUZZLES.json [--only LABEL,...] [--root] [--grids] [--lines N] [--full] [--name TEXT] [--quick N] [--jobs N]

PUZZLES.json is a list of {"name", "payload"}. Prints one line per puzzle: its name, a checksum of the
log of every deduction and trial, its number of lines, and how many solutions were found (at most two
are asked for). --grids logs the grid after every step as well, which takes Python most of its time.
A log ends after --lines lines, 2000 unless told otherwise, and the search with it.
--only tries just the techniques with these labels, "none" for the rules alone. --root goes no further
than deduction leads, without trying out. --quick searches by the rules and naked tuples alone first, for
up to N steps, as the web app does. --full prints the logs themselves.
"""

import argparse
import concurrent.futures
import json
import logging
import pathlib
import sys
import zlib

sys.dont_write_bytecode = True
a = argparse.ArgumentParser()
a.add_argument("copy")
a.add_argument("puzzles")
a.add_argument("--only", default="")
a.add_argument("--root", action="store_true")
a.add_argument("--grids", action="store_true")
a.add_argument("--full", action="store_true")
a.add_argument("--name", default="")
a.add_argument("--quick", type=int, default=0)
a.add_argument("--jobs", type=int, default=1)
a.add_argument("--lines", type=int, default=2000)
args = a.parse_args()
sys.path.insert(0, args.copy)
from gridsolver import web_api  # noqa: E402
from gridsolver.solver import atomic_solver, logger, solver  # noqa: E402


class Enough(BaseException):
    """The log is as long as it may get."""


class Log(logging.Handler):
    def __init__(self):
        super().__init__(0)
        self.lines = []

    def emit(self, record):
        self.lines += record.getMessage().split("\n")
        if len(self.lines) >= args.lines:
            raise Enough


def trace(case):
    log = Log()
    logging.basicConfig(level=0, force=True, handlers=[log])
    logger.TIME_DELTA_LOG_MIN = 1e9
    act, only = atomic_solver.AtomicSolver._act, args.only.split(",") if args.only else None
    if only and not getattr(act, "filtered", False):

        def filtered(self, label, action, *rest):
            return act(self, label, action, *rest) if label in only else label

        filtered.filtered = True
        atomic_solver.AtomicSolver._act = filtered
    grid, level = web_api.build_grid(case["payload"]), 1000 if args.grids else 999
    try:
        if args.root:
            with solver._lg.solve_context(level):
                found = [solver.AtomicSolver(grid.deepcopy(), [0], set()).solve_atomic()].count(
                    solver.SolveStatus.SOLVED
                )
        else:
            found = len(solver.solve(grid, log_level=level, max_sols=2, quick_steps=args.quick))
    except Enough:
        found = "more"
    return case["name"], "".join(line + "\n" for line in log.lines[: args.lines]), found


def main():
    sys.stdout.reconfigure(encoding="utf-8", newline="\n")
    cases = [
        c
        for c in json.loads(pathlib.Path(args.puzzles).read_text(encoding="utf-8"))
        if args.name in c["name"]
    ]
    with concurrent.futures.ProcessPoolExecutor(args.jobs, initializer=idle) as pool:
        for name, text, found in pool.map(trace, cases) if args.jobs > 1 else map(trace, cases):
            if args.full:
                print(f"=== {name}\n{text}", end="")
            else:
                print(f"{name}\t{zlib.crc32(text.encode()):08x}\t{text.count(chr(10))}\t{found}", flush=True)


def idle():
    import ctypes

    k = ctypes.WinDLL("kernel32")
    k.GetCurrentProcess.restype = ctypes.c_void_p
    k.SetPriorityClass(ctypes.c_void_p(k.GetCurrentProcess()), 0x40)


if __name__ == "__main__":
    main()
