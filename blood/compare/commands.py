"""Compare the two command lines: what they print, and their exit statuses.

usage: python commands.py ORDERED_COPY GRIDSOLVER_EXE [PUZZLES.json] [--count N] [--cells N] [--seconds N] [--seed N] [--jobs N]

Gives both the built-in puzzles, wrong options, and N puzzles of PUZZLES.json as texts, with every kind of option. PUZZLES.json
is a list of {"name", "payload"}; --cells leaves out boards with more cells. What takes Python longer than --seconds is
left out. Only times and the wording of usage errors may differ. The exit status is 0 if nothing else does.
"""

import argparse
import collections
import concurrent.futures
import ctypes
import io
import itertools
import json
import os
import pathlib
import random
import re
import subprocess
import sys
import tempfile
import threading
import time

sys.dont_write_bytecode, os.environ["PYTHONDONTWRITEBYTECODE"] = (
    True,
    "1",
)  # also in processes that the solver starts
a = argparse.ArgumentParser()
a.add_argument("copy")
a.add_argument("exe")
a.add_argument("puzzles", nargs="?")
a.add_argument("--count", type=int, default=200)
a.add_argument("--cells", type=int, default=625)
a.add_argument("--seconds", type=float, default=5)
a.add_argument("--seed", type=int, default=1)
a.add_argument("--jobs", type=int, default=1)
options = a.parse_args()
sys.path.insert(0, options.copy)
from gridsolver import cli, web_api  # noqa: E402

LABELS = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ!$%&()=?@[]{}|~<>;,_#^"
NAMES = {
    "sudoku": "Sudoku",
    "killersudoku": "KillerSudoku",
    "kenken": "Kenken",
    "futoshiki": "Futoshiki",
    "latinsquare": "LatinSquare",
    "diagonallatinsquare": "DiagonalLatinSquare",
    "pandiagonallatinsquare": "PandiagonalLatinSquare",
}


def written(p):
    """A puzzle of the web app as (class, values), or as ("", CSP-Rules form); None if neither can hold it."""
    try:
        web_api.build_grid(p)
    except TypeError, ValueError:
        return None
    kind, n, cells = p["type"], p["rows"], p["cells"]
    square = n == p["cols"]

    def shown(blank):
        return ["." if v is None else blank if v == "#" else str(v) for v in cells]

    if kind in ("hidato", "numbrix"):
        return (
            ("", f"(solve {kind} topological {n} {len(cells) - cells.count('#')} {' '.join(shown('B'))})")
            if square
            else None
        )
    if kind == "slitherlink":
        return "", f"(solve {n} {p['cols']} {' '.join(shown('.'))})"
    if kind == "kakuro":
        if not square or any(v != "#" for v in cells[:n] + cells[::n]):
            return None
        targets = {clue["cell"]: clue for clue in p["clues"]}

        def line(at, way):
            if cells[at] != "#":
                return "."
            total = targets.get(at, {}).get(way)
            return str(total) if total else "B"

        across = [" ".join(line(r * n + c, "across") for c in range(n)) for r in range(1, n)]
        down = [" ".join(line(r * n + c, "down") for r in range(n)) for c in range(1, n)]
        return "", f"(solve {n} {' / '.join(across)} // {' / '.join(down)} //)"
    if kind not in NAMES or n > 35 or kind.endswith("sudoku") and p["boxRows"] != p["boxCols"]:
        return None
    values = "".join("." if v is None else str(v) if v < 10 else chr(ord("a") + v - 10) for v in cells)
    if kind in ("killersudoku", "kenken"):
        if any(cells) or len(p["cages"]) > len(LABELS):
            return None
        label = {cell: LABELS[i] for i, cage in enumerate(p["cages"]) for cell in cage["cells"]}
        entries = "".join(
            LABELS[i]
            + ("" if kind == "killersudoku" else cage.get("op", "+").replace("=", "+"))
            + str(cage["target"])
            for i, cage in enumerate(p["cages"])
        )
        return NAMES[kind], "".join(label[i] for i in range(n * n)) + ":" + entries
    if kind == "futoshiki":
        signs = {(s["less"], s["greater"]) for s in p["inequalities"]}

        def sign(one, other):
            return "<" if (one, other) in signs else ">" if (other, one) in signs else "-"

        values += "".join(sign(r * n + c, r * n + c + 1) for r in range(n) for c in range(n - 1)) + "".join(
            sign(r * n + c, r * n + c + n) for c in range(n) for r in range(n - 1)
        )
    return NAMES[kind], values


def asked(rng, puzzles, folder):
    """The command lines, as the Python solver takes them."""
    for name in "abcdfms":
        for more in ((), ("-v",), ("-d", "2", "-o", "No"), ("-p", "2")):
            yield ["-e", name, *more]
    texts = (text for p in rng.sample(puzzles, len(puzzles)) if (text := written(p)))
    for i, (kind, values) in enumerate(itertools.islice(texts, options.count)):
        text = f"{kind}::{values}" if kind else values
        source = ["--str", text]
        match rng.randrange(6):
            case 0:
                path = pathlib.Path(folder) / f"{i}.txt"
                path.write_text(f"# {i}\n; 1\n\n{text}\n", encoding="utf-8")
                source = ["--file", str(path)]
            case 1 if kind:
                source = ["-s", values, "-c", kind.lower()]
            case 2 if kind and ":" not in values:
                source = ["-s", f"{kind}::{' '.join(values)}", "--space-separated"]
            case 3 if kind not in ("", "Futoshiki"):
                source.append("--column-wise")
        more = rng.choice(
            ([], [], ["-v"], *(["-d", str(d)] for d in (0, 1, 2, 3, 11, 999, -1, -500, -1001, -1002)))
        )
        limit = rng.choice(([], ["--max-solutions", str(rng.choice((-1, 0, 1, 1, 2, 2, 3, 10)))]))
        yield (
            source
            + more
            + limit
            + rng.choice(([], [], ["-p", str(rng.randrange(4))]))
            + rng.choice(([], ["-o", "No"]))
        )
    form = str(pathlib.Path(folder) / "form.txt")
    pathlib.Path(form).write_text("a comment\n(solve 1 1 4)", encoding="utf-8")
    for wrong in (
        [],
        ["-s", "11.."],
        ["-s", ""],
        ["-s", "11..", "-c", "nothing"],
        ["-s", "LatinSquare::1", "-f", "x"],
        ["-f", "missing.txt"],
        ["-f", ""],
        ["-e", "x"],
        ["-f", form],
        ["-e", "s", "-c", "sudoku"],
        ["-f", form, "-c", "sudoku"],
        ["-e", "s", "--column-wise", "-c", "sudoku"],
        ["-s", "(solve 1 1 4)", "-c", "sudoku", "--column-wise"],
        ["-s", "(solve 2 2 9 . . .)"],
        ["-s", "Sudoku::...."],
        ["-s", "Sodoku::1..."],
        ["-s", "LatinSquare::1", "-d", "x"],
        ["-s", "LatinSquare::1", "-p", "-1"],
        ["-s", "LatinSquare::1", "--max-solutions", "-2"],
        ["-s", "LatinSquare::1", "--class_", "sudoku"],
        ["-s", "LatinSquare::1...", "-d", "2", "-v", "-d", "0", "-v"],
        ["-s", "LatinSquare::1...", "-d", "2", "-d", "0"],
        ["-s", "é::1"],
        ["-s", "LatinSquare::1", "--nothing"],
        *(
            [*source, flag]
            for source in (
                ["-e", "s"],
                ["-s", "(solve 1 1 4)"],
                ["-f", form],
                ["-s", "LatinSquare::1...", "-v"],
            )
            for flag in ("--column-wise", "--space-separated")
        ),
    ):
        yield wrong


class TooLong(BaseException):
    """The Python solver has had its time."""


def theirs(args):
    streams = [io.TextIOWrapper(io.BytesIO(), encoding="utf-8", newline="\n") for _ in range(2)]
    before = sys.stdout, sys.stderr
    alarm = threading.Timer(
        options.seconds,
        ctypes.pythonapi.PyThreadState_SetAsyncExc,
        (ctypes.c_ulong(threading.get_ident()), ctypes.py_object(TooLong)),
    )
    alarm.start()
    sys.stdout, sys.stderr = streams
    try:
        status = cli.main(args)
    except SystemExit as end:
        status = end.code
    except TooLong:
        return None
    finally:
        alarm.cancel()
        sys.stdout, sys.stderr = before
    for stream in streams:
        stream.flush()
    return [status, *(stream.buffer.getvalue().decode() for stream in streams)]


def ours(args):
    args = [arg for i, arg in enumerate(args) if arg != "-o" and args[i - 1] != "-o"] + ["--plain"] * (
        "-o" in args
    )
    done = subprocess.run([options.exe, *args], capture_output=True)
    return [done.returncode, done.stdout.decode(), done.stderr.decode()]


def comparable(status, out, error):
    out = re.sub(r"Took \d+\.\d{4}s", "Took a while", out)
    out = re.sub(r"(?m)^    (\x1b\[33m)?\S+ took \S+s\.(\x1b\[0m)?\n", "", out)
    error = error.strip().split("\n")[-1]
    usage = not re.match("grid(puzzle|solver): error: ", error) or re.search(
        "argument|cannot read|No such file|there is no|give one|--max-solutions must|Puzzle class 'nothing'",
        error,
    )
    return status, out, "usage" if usage and error else error.split(": ", 1)[-1]


def compare(args):
    started = time.perf_counter()
    expected = theirs(args)
    if expected is None:
        return args, None, None, 0, 0
    halfway = time.perf_counter()
    got = ours(args)
    return args, comparable(*expected), comparable(*got), halfway - started, time.perf_counter() - halfway


def idle():
    k = ctypes.WinDLL("kernel32")
    k.GetCurrentProcess.restype = ctypes.c_void_p
    k.SetPriorityClass(ctypes.c_void_p(k.GetCurrentProcess()), 0x40)


def main():
    puzzles = (
        [c["payload"] for c in json.loads(pathlib.Path(options.puzzles).read_text(encoding="utf-8"))]
        if options.puzzles
        else []
    )
    puzzles = [p for p in puzzles if len(p["cells"]) <= options.cells]
    count, differ, lines, python, blood = collections.Counter(), [], 0, 0.0, 0.0
    with (
        tempfile.TemporaryDirectory() as folder,
        concurrent.futures.ProcessPoolExecutor(options.jobs, initializer=idle) as pool,
    ):
        for args, expected, got, t, u in pool.map(
            compare, list(asked(random.Random(options.seed), puzzles, folder))
        ):
            if expected is None:
                count["too long"] += 1
                continue
            count[expected[0], expected == got] += 1
            lines, python, blood = lines + expected[1].count("\n"), python + t, blood + u
            if expected == got:
                continue
            at = next(
                (i for i, (x, y) in enumerate(zip(expected[1], got[1])) if x != y),
                min(len(expected[1]), len(got[1])),
            )
            differ.append(
                f"\n{' '.join(args)[:400]}\n  Python: {expected[0]} {expected[1][max(at - 50, 0) : at + 100]!r} {expected[2]}\n  Blood:  {got[0]} {got[1][max(at - 50, 0) : at + 100]!r} {got[2]}"
            )
    for status in (0, 1, 2, 3):
        print(f"exit status {status}: {count[status, True]} the same, {count[status, False]} different")
    print(
        f"{lines} lines; {count['too long']} left out because Python took too long; the others took it {python:.1f} s, and {blood:.1f} s here"
    )
    print("\n".join(differ[:12]))
    return int(bool(differ))


if __name__ == "__main__":
    sys.exit(main())
