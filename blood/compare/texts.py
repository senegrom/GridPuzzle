"""Collect puzzle texts for readings.py, and damage them.

usage: python texts.py GRIDPUZZLE_REPO OUT.json [--damaged N] [--small N] [--cages N] [--seed N] [--whole WHOLE.json]

Writes a list of {"name", "text", "class"?, "by_columns", "spaced", "file"}: every example file of the repository in every
layout, and every text that its tests load. --damaged adds so many damaged versions of these, --small so many small puzzles
of all kinds, most of them damaged, and --cages so many cage puzzles whose labels are mostly digits, some of which can be
read in several ways. --whole takes the undamaged texts from an earlier OUT.json instead of the repository, and leaves
them out: running the tests takes half a minute.
"""

import argparse
import ast
import functools
import itertools
import json
import os
import pathlib
import random
import sys
import tempfile

TESTS = [
    "basic",
    "cage_rules",
    "cli_and_loading",
    "compact_api_hardening",
    "compact_cage_dictionary",
    "differential",
    "examples_lsq",
    "family_oracles",
    "handler_aware_logging",
    "input_contracts",
    "iterable_loading",
    "new_puzzle_families",
    "parser_fuzzing",
    "pretty_print",
    "puzzle_loading",
    "rich_output",
    "rule_inputs",
    "solution_validation",
    "solver_api",
]


def case(name, text, file=False, by_columns=False, spaced=False, **more):
    return {"name": name, "text": text, "file": file, "by_columns": by_columns, "spaced": spaced, **more}


def examples(repo):
    for path in sorted((repo / "Examples").rglob("*")):
        if (
            path.suffix in {".pzl", ".clp", ".sdk"}
            or path.parent.name == "LatinSquares"
            and path.suffix == ".txt"
        ):
            text = path.read_bytes().decode()
            for by_columns, spaced in itertools.product((False, True), repeat=2):
                yield case(path.relative_to(repo / "Examples").as_posix(), text, True, by_columns, spaced)


def of_tests(repo):
    """The texts that the tests load, noted down while the tests run, and those they pass on to other programs."""
    import pytest
    from gridsolver.abstract_grids import csp_rules_loading, grid, grid_loading
    from gridsolver.grid_classes import futoshiki, kenken, killer_sudoku

    found, test = [], [""]

    def note(text, row_wise=True, space_sep=False, **more):
        if isinstance(text, str):
            found.append(case(test[0], text, by_columns=row_wise is False, spaced=space_sep is True, **more))

    def spy(owner, name, how):
        original = getattr(owner, name)

        @functools.wraps(original)
        def spied(*args, **options):
            how(*args, **options)
            return original(*args, **options)

        setattr(owner, name, spied)

    def named(text, class_, *layout, **options):
        note(text, *layout, **options, **{"class": getattr(class_, "__name__", class_)})

    def method(self, text, *layout, **options):
        named(text, type(self), *layout, **options)

    spy(grid_loading, "create_from_str", note)
    spy(grid_loading, "create_from_str_and_class", named)
    spy(csp_rules_loading, "create_from_csp_rules", note)
    spy(csp_rules_loading, "is_csp_rules_text", note)
    for owner in (grid.Grid, futoshiki.Futoshiki, kenken.Kenken, killer_sudoku.KillerSudoku):
        spy(owner, "load", method)

    class Names:
        @staticmethod
        def pytest_runtest_setup(item):
            test[0] = item.name

    files = [repo / "tests" / f"test_{name}.py" for name in TESTS]
    with tempfile.TemporaryDirectory(dir=".") as scratch:
        pytest.main(
            [
                "-q",
                "-x",
                "-m",
                "not slow",
                "-p",
                "no:cacheprovider",
                "--rootdir",
                str(repo),
                "-c",
                str(repo / "pyproject.toml"),
                "--basetemp",
                scratch + "/tests",
                *map(str, files),
            ],
            plugins=[Names()],
        )
    for file in sorted((repo / "tests").glob("test_*.py")):
        for node in ast.walk(ast.parse(file.read_text(encoding="utf-8"))):
            if (
                isinstance(node, ast.Constant)
                and isinstance(node.value, str)
                and ("::" in node.value or "(solve" in node.value)
            ):
                found.append(case(file.stem, node.value))
    seen = set()
    for one in found:
        key = json.dumps({**one, "name": ""})
        if key in seen or len(one["text"]) > 50_000:
            continue
        seen.add(key)
        yield one
        if "class" not in one:
            yield {**one, "file": True}


CHARACTERS = (
    "0123456789" * 6
    + "abcdeABCDEBbzZ"
    + "....::::----<<>>++*//##;;(())\"\"''\\_,=[]{}|!?"
    + "  \n\n\t\r\v\f\x1c\x1f\x85\xa0\u2003\u2028"
    + "\ufeff\u200b\0\x7f\xb2\u212a\u017féΣ字😀"
)
WORDS = [
    "::",
    ":",
    "//",
    "/",
    ".",
    "B",
    "b",
    "0",
    "007",
    "-1",
    "+3",
    "99999999999999999999999",
    "(solve 1 1 4)",
    "(solve",
    "solve-tatham",
    "Hidato",
    "topological",
    '"a4"',
    '"',
    "Sudoku::",
    "latinsquare::",
    "K",
    "é",
    "\ufeff",
    "a",
    "a+3",
    "zz",
    "\r\n",
]
COMMENTS = [
    "# (solve 1 1 4)\n",
    "; Sudoku::....\n",
    "#\n",
    ";)\n",
    "\ufeff# mark\n",
    " # not at the start\n",
    ' ; "quoted\n',
]


def damaged(rng, text):
    """`text` after a few random mishaps."""
    for _ in range(rng.choice((1, 1, 1, 2, 2, 3, 5))):
        at, to = sorted((rng.randrange(len(text) + 1), rng.randrange(len(text) + 1)))
        near = min(at + rng.choice((1, 1, 1, 2, 5)), len(text))
        lines = text.splitlines(keepends=True) or [""]
        i, j = rng.randrange(len(lines)), rng.randrange(len(lines))
        start = rng.choice([0, len(text)] + [len("".join(lines[:i]))] * 4)
        match rng.randrange(20):
            case 0 | 1:
                text = text[:at] + text[near:]  # dropped
            case 2 | 3:
                text = text[:near] + text[at:]  # doubled
            case 4:
                text = (
                    text[:at]
                    + text[near : near + 1]
                    + text[at + 1 : near]
                    + text[at : at + 1]
                    + text[near + 1 :]
                )  # swapped
            case 5 | 6 | 7:
                text = text[:at] + rng.choice(CHARACTERS) + text[at + 1 :]  # replaced
            case 8:
                text = text[:at] + rng.choice(CHARACTERS) + text[at:]  # put in
            case 9:
                del lines[i]
                text = "".join(lines)
            case 10:
                lines.insert(j, lines[i])
                text = "".join(lines)
            case 11:
                lines[i], lines[j] = lines[j], lines[i]
                text = "".join(lines)
            case 12:
                text = rng.choice((text[:at], text[at:], text[:at] + text[to:]))  # cut
            case 13:
                text = text[:start] + rng.choice(COMMENTS) + text[start:]
            case 14:
                text = text[:start] + "\ufeff" + text[start:]
            case 15:
                text = replaced(rng, text, WORDS)
            case 16:
                text = text.replace("\n", rng.choice(("\r\n", "\r", "", " ", "\v", "\u2028", "\n\n")))
            case 17:
                text = "".join(rng.choice((c.upper(), c.lower(), c)) for c in text[:at]) + text[at:]
            case 18:
                text = without_section(rng, text)
            case 19:
                text = replaced(rng, text, [str(rng.randrange(12)), str(rng.randrange(150))])
    return text


def replaced(rng, text, words):
    """`text` with one of its words, as white space separates them, replaced, or another one after it."""
    parts = text.split(" ")
    i = rng.randrange(len(parts))
    parts[i : i + rng.randrange(2)] = [rng.choice(words)]
    return " ".join(parts)


def without_section(rng, text):
    marks = [mark for mark in ("::", ":", "//", "(", ")", '"', " ") if mark in text]
    if not marks:
        return ""
    mark = rng.choice(marks)
    parts = text.split(mark)
    del parts[rng.randrange(len(parts))]
    return mark.join(parts)


def damaged_cases(rng, count, whole):
    """So many damaged versions of `whole` ones, as many from each kind of puzzle."""
    kinds = {}
    for one in whole:
        text = one["text"]
        kinds.setdefault(kind(one), []).append(one)
        bare = "\n".join(line for line in text.splitlines() if not line.startswith("#"))
        if bare != text:
            kinds.setdefault(kind(one), []).extend([{**one, "text": bare}] * 3)
        if "::" in bare and ":" not in bare.split("::", 1)[1]:
            name, values = bare.split("::", 1)
            if len(values) < 1000:
                kinds[kind(one)].append({**one, "text": f"{name}::{' '.join(values)}", "spaced": True})
    names = sorted(kinds)
    for i in range(count):
        one = rng.choice(kinds[names[i % len(names)]])
        one = {**one, "name": f"{i} {one['name']}", "text": damaged(rng, one["text"])}
        if rng.random() < 0.1:
            one["by_columns"] = not one["by_columns"]
        if rng.random() < 0.1:
            one["spaced"] = not one["spaced"]
        if rng.random() < 0.2 and "class" not in one:
            one["file"] = not one["file"]
        yield one


def kind(one):
    """The kind of puzzle a text is meant to be, by its own words."""
    text = one.get("class", "") + one["text"].lower()
    for name in [
        "killersudoku",
        "kenken",
        "futoshiki",
        "pandiagonal",
        "diagonal",
        "latin",
        "hidato",
        "numbrix",
        "//",
        "solve-tatham",
        "solve",
        "sudoku",
    ]:
        if name in text:
            return name
    return ""


def small_cases(rng, count):
    """Small puzzles in every notation but cages, seven in ten of them damaged: a mishap leads to other faults here than in large ones."""
    for i in range(count):
        one = case(
            f"small {i}",
            "",
            spaced=rng.random() < 0.2,
            by_columns=rng.random() < 0.1,
            file=rng.random() < 0.2,
        )
        one["text"] = small_text(rng, one["spaced"])
        if rng.random() < 0.7:
            one["text"] = damaged(rng, one["text"])
        yield one


def small_text(rng, spaced):
    def clues(count, most):
        return ["." if rng.random() < 0.5 else str(rng.randint(0, most)) for _ in range(count)]

    n, kind = (
        rng.randint(1, 4),
        rng.choice(
            [
                "Sudoku",
                "LatinSquare",
                "DiagonalLatinSquare",
                "PandiagonalLatinSquare",
                "Futoshiki",
                "Hidato",
                "Numbrix",
                "Kakuro",
                "Slitherlink",
                "Tatham",
            ]
        ),
    )
    match kind:
        case "Kakuro":
            return kakuro_form(rng)
        case "Slitherlink":
            cols = rng.randint(1, 4)
            return f"(solve {n} {cols} {' '.join(clues(n * cols, 3))})"
        case "Tatham":
            places = [rng.choice("01234aab") for _ in range(rng.randint(1, 12))]
            count = sum(1 if place < "a" else ord(place) - 96 for place in places)
            rows = rng.choice([rows for rows in range(1, count + 1) if count % rows == 0])
            return f'(solve-tatham {rows} {count // rows} "{"".join(places)}")'
        case "Hidato" | "Numbrix":
            board = [
                str(value) if rng.random() < 0.4 else "." for value in rng.sample(range(1, n * n + 1), n * n)
            ]
            if kind == "Hidato":
                board = ["B" if rng.random() < 0.15 else word for word in board]
            return f"(solve {kind} topological {n} {n * n - board.count('B')} {' '.join(board)})"
    if kind == "Sudoku":
        n = rng.choice((1, 4, 4))
    values = clues(n * n, n)
    if kind == "Futoshiki":
        values += [rng.choice("--<>") for _ in range(2 * n * (n - 1))]
    return f"{kind}::{(' ' if spaced else '').join(values)}"


def kakuro_form(rng):
    """A Kakuro whose clues need not fit. One in six is so large that a run can be too long."""
    n = rng.choice((2, 3, 4, 5, 6, 12))
    white = {(r, c) for r in range(1, n) for c in range(1, n) if rng.random() < (0.98 if n == 12 else 0.85)}

    def section(white):
        rows = [
            [
                "." if (r, c) in white else str(rng.randint(1, 30)) if (r, c + 1) in white else "B"
                for c in range(n)
            ]
            for r in range(1, n)
        ]
        return " / ".join(map(" ".join, rows)) + " //"

    return f"(solve {n} {section(white)} {section({(c, r) for r, c in white})})"


def cage_cases(rng, count):
    """Boards with cages whose labels are mostly digits, so that it is hard to say where an entry ends."""
    for i in range(count):
        family, cells, entries = wide_killer(rng) if rng.random() < 0.3 else small_cages(rng)
        spaced = rng.random() < 0.15
        yield case(
            f"cages {i}",
            f"{family}::{(' ' if spaced else '').join(cells)}:{''.join(entries)}",
            by_columns=rng.random() < 0.1,
            spaced=spaced,
        )


def small_cages(rng):
    """A small Killer Sudoku or KenKen. The targets are possible but for a few."""
    n, killer = rng.choice(
        ((4, True), (4, True), (9, True), (1, False), (2, False), (2, False), (3, False), (4, False))
    )
    labels = list(
        dict.fromkeys(
            rng.choices("0123456789" * 2 + "abAB", k=min(rng.randint(1, 8) if n < 9 else 16, n * n))
        )
    )
    cells, entries = [rng.choice(labels) for _ in range(n * n)], []
    for label in dict.fromkeys(cells):
        size, sign = (
            cells.count(label),
            "" if killer else rng.choice("+++*" + ("-/:" if cells.count(label) == 2 else "")),
        )
        low, high = (size * (size + 1) // 2, size * (2 * n + 1 - size) // 2) if killer else (size, size * n)
        entries.append(
            f"{label}{sign}{rng.randint(low, max(low, high)) if rng.random() < 0.95 else rng.randrange(200)}"
        )
    rng.shuffle(entries)
    return "KillerSudoku" if killer else "Kenken", cells, entries


def wide_killer(rng):
    """A Killer Sudoku that perhaps can be read in several ways. That takes 16 x 16 cells, where one can hold 1 as well as 11:
    a few cages of one or two cells with such targets, and large ones for the rest."""
    cells, entries = [], []
    for label in dict.fromkeys(rng.choices("1111333302456789ab", k=rng.randint(2, 6))):
        size = rng.choice((1, 1, 2))
        cells += [label] * size
        entries.append(
            label
            + rng.choice(
                ("1", "3", "11", "13", "01", "10", "12")
                if size == 1
                else ("3", "31", "13", "30", "03", "11", "10")
            )
        )
    rng.shuffle(entries)
    while len(cells) < 256:
        label, size = chr(ord("C") + len(cells) // 16), min(16, 256 - len(cells))
        cells += [label] * size
        entries.append(f"{label}{size * (size + 1) // 2}")
    return "KillerSudoku", cells, entries


def main():
    a = argparse.ArgumentParser()
    a.add_argument("repo", type=pathlib.Path)
    a.add_argument("out")
    a.add_argument("--seed", type=int, default=1)
    a.add_argument("--damaged", type=int, default=0)
    a.add_argument("--small", type=int, default=0)
    a.add_argument("--cages", type=int, default=0)
    a.add_argument("--whole", default="")
    args = a.parse_args()
    sys.dont_write_bytecode, os.environ["PYTHONDONTWRITEBYTECODE"] = (
        True,
        "1",
    )  # leave the repository as it is
    sys.path[:0] = [str(args.repo), str(args.repo / "tests")]
    rng = random.Random(args.seed)
    whole = (
        json.loads(pathlib.Path(args.whole).read_text(encoding="utf-8"))
        if args.whole
        else [*examples(args.repo), *of_tests(args.repo)]
    )
    cases = [
        *damaged_cases(rng, args.damaged, whole),
        *small_cases(rng, args.small),
        *cage_cases(rng, args.cages),
    ]
    if not args.whole:
        cases = whole + cases
    pathlib.Path(args.out).write_text(json.dumps(cases, ensure_ascii=False), encoding="utf-8")
    print(f"{len(cases)} texts")


if __name__ == "__main__":
    main()
