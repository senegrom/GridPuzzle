"""Compare the answers of both solvers to puzzles in the web app's JSON, whole or damaged.

usage: python answers.py GRIDPUZZLE_REPO ANSWERS_EXE PUZZLES.json [--damaged N] [--cells N] [--seconds N] [--seed N] [--jobs N]

PUZZLES.json is a list of {"name", "payload"}. --damaged asks about so many damaged versions of these puzzles instead of
the puzzles themselves. --cells leaves out boards with more cells. Puzzles that take the Python solver longer than
--seconds are left out. Answers must agree in everything but the time they took, and in the words about text that is
no JSON, which come from the JSON readers. The exit status is 0 if they do.
"""

import argparse
import collections
import concurrent.futures
import copy
import ctypes
import json
import os
import pathlib
import random
import re
import subprocess
import sys
import tempfile
import threading

sys.dont_write_bytecode = True
a = argparse.ArgumentParser()
a.add_argument("repo")
a.add_argument("exe")
a.add_argument("puzzles")
a.add_argument("--damaged", type=int, default=0)
a.add_argument("--cells", type=int, default=625)
a.add_argument("--seconds", type=float, default=10)
a.add_argument("--seed", type=int, default=1)
a.add_argument("--jobs", type=int, default=1)
args = a.parse_args()
sys.path.insert(0, args.repo)
from gridsolver.web_api import TYPES, solve_json  # noqa: E402

ODD = [
    None,
    True,
    False,
    0,
    1,
    2,
    3,
    5,
    9,
    10,
    24,
    25,
    26,
    45,
    46,
    -1,
    10**12,
    10**12 + 1,
    10**30,
    1.0,
    2.5,
    -0.0,
    1e300,
    "",
    "#",
    ".",
    "1",
    "+",
    "é'\"\\\n",
    [],
    [0],
    [1, 2],
    [None],
    {},
    {"cell": 0},
    {"cells": [0], "target": 1},
    *TYPES[:3],
]
FIELDS = [
    "version",
    "type",
    "rows",
    "cols",
    "boxRows",
    "boxCols",
    "cells",
    "cages",
    "inequalities",
    "clues",
    "black",
]


def damage(rng, p):
    """Do something to a payload that a faulty program or a misread picture might."""

    def odd(*more):
        return copy.deepcopy(rng.choice([*ODD, *more]))

    lists = [k for k, v in p.items() if isinstance(v, list) and v]
    entries = [
        e
        for k in ("cages", "inequalities", "clues")
        for e in (p.get(k) if isinstance(p.get(k), list) else [])
        if isinstance(e, dict)
    ]
    count = len(p["cells"]) if isinstance(p.get("cells"), list) else 9
    match rng.randrange(16):
        case 0:
            p.pop(rng.choice(FIELDS), None)
        case 1:
            p[rng.choice([*FIELDS, "size", "it's", "naïve"])] = odd()
        case 2:
            p["type"] = rng.choice(TYPES)
        case 3:
            p[rng.choice(("rows", "cols", "boxRows", "boxCols"))] = rng.randrange(8)
        case 4 | 5 if lists:  # an entry of a list
            some = p[rng.choice(lists)]
            i = rng.randrange(len(some))
            match rng.randrange(5):
                case 0:
                    del some[i]
                case 1:
                    some.insert(i, some[rng.randrange(len(some))])
                case 2:
                    some[i] = some[rng.randrange(len(some))]
                case 3:
                    some[i] = odd()
                case 4:
                    some[i] = rng.randrange(-1, count + 2)
        case 6 | 7 | 8 | 9 if entries:  # a field of a cage, sign or clue
            entry = rng.choice(entries)
            key = rng.choice([*entry, "op", "note"])
            old = entry.get(key)
            if isinstance(old, list) and old and rng.random() < 0.8:  # the cells of a cage
                i = rng.randrange(len(old))
                match rng.randrange(4):
                    case 0:
                        del old[i]
                    case 1:
                        old.append(rng.randrange(count + 1))
                    case 2:
                        old[i] = odd(*range(count))
                    case 3:
                        old.append(old[i])
            elif isinstance(old, int) and rng.random() < 0.7:
                entry[key] = old + rng.choice((-20, -5, -1, 1, 5, 20))
            elif rng.random() < 0.2:
                entry.pop(key, None)
            else:
                entry[key] = odd("+", "-", "*", "/", "=", ":")
        case 10 if isinstance(p.get("cells"), list) and count:
            p["cells"][rng.randrange(count)] = rng.choice([None, "#", *range(-1, 7), count])
        case 11 if isinstance(p.get("cells"), list):
            p["cells"] = [None if rng.random() < 0.5 else v for v in p["cells"]]
        case 12:
            p[rng.choice(("cages", "inequalities", "clues", "black"))] = [
                odd() for _ in range(rng.randrange(3))
            ]
        case 13 if isinstance(p.get("black"), list):
            p["black"].append(rng.randrange(count))
        case 14 if count <= 625:  # another shape of the same board
            p["rows"] = rng.choice([n for n in range(1, 26) if count % n == 0 and count // n <= 25] or [1])
            p["cols"] = count // p["rows"]
        case 15:  # the clues of a black cell, or a black cell that opens
            for clue in p["clues"][:2] if isinstance(p.get("clues"), list) else []:
                if isinstance(clue, dict):
                    clue[rng.choice(("across", "down"))] = None
            if isinstance(p.get("cells"), list):
                p["cells"] = [None if v == "#" and rng.random() < 0.2 else v for v in p["cells"]]


def damaged(rng, payload):
    p = json.loads(json.dumps(payload))
    for _ in range(rng.choice((1, 1, 1, 2, 3))):
        damage(rng, p)
    text = json.dumps(p, ensure_ascii=rng.random() < 0.5)
    if rng.random() < 0.1:  # something about the text itself
        i = rng.randrange(len(text) + 1)
        text = rng.choice(
            (
                text[:i],
                text[:i] + rng.choice('{}[],:"\\ 0x\t\0') + text[i:],
                text[:i] + text[i + 1 :],
                "{" + rng.choice(('"rows":2,', '"type":"kakuro",')) + text[1:],
                re.sub(
                    r"\b[1-9]\b",
                    lambda n: rng.choice((n[0], n[0], n[0] + ".0", n[0] + "e0", "-0", "0" + n[0])),
                    text,
                    count=20,
                ),
            )
        )
    return text


class TooLong(BaseException):
    """The Python solver has had its time."""


def theirs(text):
    alarm = threading.Timer(
        args.seconds,
        ctypes.pythonapi.PyThreadState_SetAsyncExc,
        (ctypes.c_ulong(threading.get_ident()), ctypes.py_object(TooLong)),
    )
    alarm.start()
    try:
        return comparable(solve_json(text))
    except TooLong:
        return None
    finally:
        alarm.cancel()


def comparable(answer):
    answer = json.loads(answer)
    answer.pop("elapsed", None)
    if re.search(r": line \d+ column \d+ \(char \d+\)$|not valid JSON$", answer.get("message", "")):
        answer["message"] = "not JSON"
    return answer


def kind(answer):
    return answer["status"] + (
        ": " + re.sub(r"\d+", "N", re.sub(r"\[.*\]|coverage: .*", "...", answer["message"]))
        if "message" in answer
        else ""
    )


def idle():
    k = ctypes.WinDLL("kernel32")
    k.GetCurrentProcess.restype = ctypes.c_void_p
    k.SetPriorityClass(ctypes.c_void_p(k.GetCurrentProcess()), 0x40)


def main():
    puzzles = [
        c
        for c in json.loads(pathlib.Path(args.puzzles).read_text(encoding="utf-8"))
        if len(c["payload"]["cells"]) <= args.cells
    ]
    rng = random.Random(args.seed)
    if args.damaged:  # as many of every kind of puzzle
        kinds = collections.defaultdict(list)
        for c in puzzles:
            kinds[c["payload"]["type"]].append(c)
        cases = [
            (c["name"], damaged(rng, c["payload"]))
            for _ in range(args.damaged)
            for c in [rng.choice(kinds[rng.choice(sorted(kinds))])]
        ]
    else:
        cases = [(c["name"], json.dumps(c["payload"])) for c in puzzles]
    with concurrent.futures.ProcessPoolExecutor(args.jobs, initializer=idle) as pool:
        expected = list(pool.map(theirs, [text for _, text in cases], chunksize=4))
    asked = [(name, text, wanted) for (name, text), wanted in zip(cases, expected) if wanted is not None]
    with tempfile.TemporaryDirectory() as folder:
        file = os.path.join(folder, "texts.json")
        pathlib.Path(file).write_text(json.dumps([text for _, text, _ in asked]), encoding="utf-8")
        ours = subprocess.run([args.exe, file], stdout=subprocess.PIPE, encoding="utf-8").stdout.splitlines()
    print(f"{len(asked)} answers, {len(cases) - len(asked)} left out because Python took too long")
    if len(ours) != len(asked):
        print(f"only {len(ours)} answers here; the next puzzle was {asked[len(ours)][:2]}")
    count, differ = collections.Counter(), []
    for (name, text, wanted), got in zip(asked, map(comparable, ours)):
        count[kind(wanted), wanted == got] += 1
        if wanted != got:
            differ.append(
                f"\n{name}: {text[:300]}\n  Python: {str(wanted)[:300]}\n  Blood:  {str(got)[:300]}"
            )
    for what in sorted({what for what, _ in count}):
        print(f"{count[what, True]:7} the same {count[what, False]:5} different  {what}")
    print("\n".join(differ[:12]))
    return int(bool(differ) or len(ours) != len(asked))


if __name__ == "__main__":
    sys.exit(main())
