"""Ask the Python solver everything that is written down in known/, and compare with the answers there, which are those of the
solver in Blood.

usage: python known.py [FILE ...] [--jobs N] [--seconds N]

FILE is a name like puzzles.txt or logs/Kakuro.txt. Without one all are compared, which takes some five minutes. This needs no
Blood program: known_tests holds the Blood solver against the same files. The Python solver is a copy that visits everything
in a fixed order (ordered.py). What takes it longer than --seconds is left out.

Prints where answers differ, and for each file how many are the same. The exit status is 0 if nothing differs but what is
meant to.
"""

import argparse
import collections
import concurrent.futures
import ctypes
import itertools
import json
import logging
import os
import pathlib
import re
import runpy
import sys
import tempfile
import threading
import types
import zlib

sys.dont_write_bytecode = True
HERE = pathlib.Path(__file__).resolve().parent
KNOWN = HERE.parent / "known"
REPO = HERE.parents[1]
# The questions to which the two are meant to give different answers, and why (README.md, "What differs").
SMALL = ["--str", "LatinSquare::123......"]
EXPECTED = {
    "=== " + json.dumps(args, ensure_ascii=False): why
    for why, *questions in (
        ("the help has words of its own", ["--help"], ["-h"]),
        ("options cannot be shortened", [*SMALL, "--max", "1"]),
        ("the puzzle cannot be given twice", ["-s", SMALL[1], "-s", SMALL[1]], ["-e", "s", "-e", "t"]),
        ("--class takes any case", ["--str", "1...", "-c", "LatinSquare"], ["--str", "1...", "--class_=LATINSQUARE"]),
        ("a wrong class is refused like one in the text", ["--str", "1...", "-c", "hidato"], ["--str", "1...", "-c", ""]),
        ("the text may begin with -", ["--str", "-...", "-c", "latinsquare"]),
        ("a number has nothing but digits, and 64 bits", *([*SMALL, "-d", n] for n in (" 1 ", "1_0", "9" * 20))),
        ("a number has nothing but digits, and 64 bits", [*SMALL, "-p", "-0"]),
        ("only the Blood solver has --json", ["--json", "../Examples/README.txt"]),
        ("only the Blood solver has --json", ["--json", "../Examples/README.txt", "--class", "sudoku"]),
    )
    for args in questions
}
# Every technique that says what it finds, in the order they are tried.
LABELS = [
    "locked_candidate", "skyscraper", "empty_rectangle", "ineq_bounds", "naked_tuples", "xy_wing", "xyz_wing", "w_wing",
    "x_chain", "xy_chain", "als_xz", "als_xy_wing", "sue_de_coq", "forcing_chain", "hidden_tuples3", "fish2", "hidden_tuples4",
    "fish3", "finned-fish2", "hidden_tuples", "aic", "nishio", "fish", "finned-fish", "forcing_net",
]


class TooLong(BaseException):
    """The Python solver has had its time."""


def within(seconds, work):
    """Does `work` and says whether there was time for all of it."""
    alarm = threading.Timer(
        seconds,
        ctypes.pythonapi.PyThreadState_SetAsyncExc,
        (ctypes.c_ulong(threading.get_ident()), ctypes.py_object(TooLong)),
    )
    alarm.start()
    try:
        work()
        return True
    except TooLong:
        return False
    finally:
        alarm.cancel()


def script(name, *arguments):
    """What a script beside this one defines. It looks at its arguments as soon as it is loaded."""
    sys.argv = [name, *arguments]
    return types.SimpleNamespace(**runpy.run_path(str(HERE / name)))


def start(copy, seconds):
    """Prepares a process for questions to the solver in the folder `copy`."""
    global limit, commands, positions, readings, puzzles
    k = ctypes.WinDLL("kernel32")
    k.GetCurrentProcess.restype = ctypes.c_void_p
    k.SetPriorityClass(ctypes.c_void_p(k.GetCurrentProcess()), 0x40)  # idle
    limit = seconds
    os.chdir(KNOWN.parent)  # from there the command lines name their files
    sys.path.insert(0, copy)
    commands = script("commands.py", copy, "", "--seconds", str(seconds))
    positions, readings = script("positions.py", copy, ""), script("readings.py", copy, "")
    puzzles = {name: puzzle for name, puzzle, _ in map(split, lines("puzzles.txt"))}


def lines(file):
    return (KNOWN / file).read_text(encoding="utf-8").split("\n")[:-1]


def split(line):
    return line.split("\t")


def cases(file):
    """The questions in a file, each with the lines of its answer."""
    if file == "puzzles.txt":
        return [(name, [answer]) for name, _, answer in map(split, lines(file))]
    if file == "texts.txt":
        return [(text, [read]) for text, read in map(split, lines(file))]
    found = []
    for line in lines(file):
        if line.startswith("{" if file == "techniques.txt" else "=== "):
            found.append((line, []))
        else:
            found[-1][1].append(line)
    return found


def compare(file, question, known):
    """Whether the Python solver gives the same answer, and if not, where they part. None if it takes too long."""
    ask = {"puzzles.txt": answer, "texts.txt": reading, "techniques.txt": techniques, "commands.txt": command}
    known, theirs = ask.get(file, logs)(question, known)
    if theirs is None:
        return None
    for i, (ours, other) in enumerate(itertools.zip_longest(map(str, known), map(str, theirs), fillvalue="(nothing)")):
        if ours != other:
            at = next((j for j, (a, b) in enumerate(zip(ours, other)) if a != b), min(len(ours), len(other)))
            here = slice(max(at - 60, 0), at + 240)
            return False, f"  line {i + 1}\n  Blood:  {ours[here]!r}\n  Python: {other[here]!r}"
    return True, ""


def answer(name, known):
    from gridsolver import web_api

    said = []
    if not within(limit, lambda: said.append(web_api.solve_json(puzzles[name]))):
        return known, None
    ours, theirs = json.loads(known[0]), json.loads(said[0])
    theirs.pop("elapsed", None)
    # The two JSON readers have words of their own.
    if ours.get("message") == "Puzzle data is not valid JSON" and re.search(r": line \d+ column \d+ \(char \d+\)$", theirs.get("message", "")):
        theirs["message"] = ours["message"]
    return [json.dumps(ours)], [json.dumps(theirs)]


def checksum(text):
    return f"{zlib.crc32(text.encode()):08x}"


def reading(question, known):
    case = {"by_columns": False, "spaced": False, "file": False, **json.loads(question)}
    first, _, rest = readings.outcome(case).partition(" | ")
    form = "form" if readings.csp_rules_loading.is_csp_rules_text(case["text"]) else "values"
    return known, [f"{form}, {first}" + (f", checksum {checksum(rest)}" if rest else "")]


def listen(handler):
    """Lets `handler` alone hear what the solver tells. Each kind of question has its own, and a process gets all kinds."""
    logging.basicConfig(level=0, force=True, handlers=[handler])


def techniques(line, known):
    listen(positions.log)
    grid = positions.read(json.loads(line))
    positions.rulehelpers.rulehelper_atmostonce(grid)
    told = []
    for label in LABELS:
        *said, left = positions.attempt(grid.deepcopy(), label).split("\n")[:-1]
        if said:
            told += [f"{label} leaves {checksum(left)}", *said]
    return known, told


def command(line, known):
    from gridsolver.solver.logger import set_colouring

    args = json.loads(line.removeprefix("=== "))
    theirs = commands.theirs([other for one in args for other in (("-o", "No") if one == "--plain" else (one,))])
    set_colouring("No")  # for the questions that this process gets next
    if theirs is None:
        return known, None
    *said, status = known
    out = "".join(one + "\n" for one in said if not one.startswith("2> "))
    out = out.replace("␛", "\x1b").replace("Took a while.", "Took 0.0000s to execute.")
    errors = "\n".join(one.removeprefix("2> ") for one in said if one.startswith("2> "))
    # Only the statuses are compared where the readers of the options have words of their own.
    return commands.comparable(int(status.split()[-1]), out, errors), commands.comparable(*theirs)


def logs(heading, known):
    name = heading.removeprefix("=== ")
    told = log(puzzle(name), 999)
    if told and known[-1].startswith("With every grid: "):
        shown = log(puzzle(name), 1000)
        if shown is None:
            return known, None
        whole = "".join(line + "\n" for line in shown)
        told.append(f"With every grid: {len(shown)} lines, checksum {checksum(whole)}")
    return known, told


def puzzle(name):
    from gridsolver import web_api
    from gridsolver.abstract_grids.grid_loading import create_from_file
    from gridsolver.examples.catalog import get_example

    if name.startswith("built-in "):
        return get_example(name[-1])
    if name.startswith("board "):
        return web_api.build_grid(json.loads(puzzles[name]))
    try:
        return create_from_file(REPO / name)
    except ValueError:  # large boards have spaces between their numbers
        return create_from_file(REPO / name, space_sep=True)


def log(grid, level):
    """The lines that Python tells of a solve, or None if it takes too long."""
    from gridsolver.solver import logger, solver

    logger.TIME_DELTA_LOG_MIN = 1e9
    told, handler = [], logging.Handler(0)
    handler.emit = lambda record: told.extend(record.getMessage().split("\n"))
    listen(handler)
    return told if within(limit, lambda: solver.solve(grid, log_level=level, max_sols=2)) else None


def main():
    a = argparse.ArgumentParser()
    a.add_argument("files", nargs="*")
    a.add_argument("--jobs", type=int, default=4)
    a.add_argument("--seconds", type=float, default=300)
    args = a.parse_args()
    files = args.files or sorted(path.relative_to(KNOWN).as_posix() for path in KNOWN.rglob("*.txt"))
    unexpected = 0
    with tempfile.TemporaryDirectory() as folder:
        copy = folder + "/ordered"
        script("ordered.py").main(REPO, copy)
        with concurrent.futures.ProcessPoolExecutor(args.jobs, initializer=start, initargs=(copy, args.seconds)) as pool:
            for file in files:
                questions, known = zip(*cases(file))
                count = collections.Counter()
                for question, found in zip(questions, pool.map(compare, [file] * len(known), questions, known)):
                    if found is None:
                        count["not done in time"] += 1
                    elif found[0]:
                        count["the same"] += 1
                    elif question in EXPECTED:
                        count["different as they should be"] += 1
                        print(f"{file}: {question[:200]}: {EXPECTED[question]}")
                    else:
                        count["DIFFERENT"] += 1
                        unexpected += 1
                        print(f"\n{file}: {question[:200]}\n{found[1]}\n")
                print(f"{file}: {', '.join(f'{n} {what}' for what, n in count.items())}", flush=True)
    return int(bool(unexpected))


if __name__ == "__main__":
    sys.exit(main())
