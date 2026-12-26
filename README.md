# GridPuzzle

[![CI](https://github.com/senegrom/GridPuzzle/actions/workflows/ci.yml/badge.svg)](https://github.com/senegrom/GridPuzzle/actions/workflows/ci.yml)

Constraint-propagation solver for Sudoku, Futoshiki, Killer Sudoku, KenKen, Latin Squares, Hidato, Numbrix, Kakuro, Slitherlink, and Str8ts. It goes as far as deduction leads before it tries anything out, finds every solution, and tells each step if asked to.

There are two ways to use it: as a program for the command line, and as a phone app that reads a puzzle from a photograph.

## Ready-made programs

The [release page](https://github.com/senegrom/GridPuzzle/releases/latest) has the solver as a program for Windows and Linux (x86-64) and for macOS 13 and later (Apple chips and Intel). Download the file for your system and unpack it. The program needs nothing else:

```bash
gridpuzzle --class sudoku --str ..29.6......1.83...96.7....9...5....2....9.31.1..8.5....8...........57.....7...2.
gridpuzzle --file puzzle.clp --detail 1    # tells every deduction
gridpuzzle --example t --verbose           # a built-in puzzle, every step with its grid
gridpuzzle --json puzzle.json              # the phone app's data, answered in JSON
gridpuzzle --help
```

The programs are not signed, so Windows asks before the first start. A Mac refuses a program that a browser has downloaded until `xattr -d com.apple.quarantine gridpuzzle` is run in its folder.

They are built from [blood/](blood/README.md) on GitHub, and each has solved every puzzle in `Examples/` on a machine of its kind before it is published (`.github/workflows/programs.yml`). [blood/README.md](blood/README.md) says how to build the program yourself.

## Phone app

The same solver runs in the browser as an installable, camera-first web app at https://senegrom.github.io/GridPuzzle/. It photographs a printed puzzle, straightens it, reads the clues with on-device OCR, lets you review them, and solves on the phone; nothing leaves it. Its solver is the one in [blood/](blood/README.md), compiled to WebAssembly, and must give the answers written down in `blood/known/` (`tests/app-solver.test.mjs`). A play mode lets you enter your own answers, check them against the solution and take hints. The sources live in `web/` and the build in `scripts/build_web.cjs`; `web/README.md` and `web/TESTING.md` describe the design, the recognition trust model and the acceptance tests. Every push to `master` that changes the app, the solver or their acceptance suites rebuilds the site, runs the Chromium and WebKit acceptance suites against the real solver and OCR, and deploys; a pull request that changes them runs the same suites first.

## Puzzle types

_Sudoku_ (including 16x16 and 25x25),
_Killer Sudoku_ (additional sum constraints on areas),
_Futoshiki_ (inequality constraints),
_KenKen_ (arithmetic cage constraints),
and _Latin Square_ / _Diagonal Latin Square_ / _Pandiagonal Latin Square_
can have any size.

- **Hidato** places every value exactly once on the active cells. Consecutive values may touch orthogonally or diagonally, and blocked cells are supported.
- **Numbrix** uses the same path but permits orthogonal movement only and has no blocked cells.
- **Kakuro** fills every horizontal and vertical run of white cells with different digits that add up to its clue. Every white cell belongs to exactly one run of each orientation.
- **Slitherlink** draws one closed loop along the edges of the board, with as many edges around a cell as its clue says.
- **Str8ts**: white cells form horizontal and vertical streets that each hold a consecutive set in any order, and every number, including a clue printed on a black cell, is unique in its row and column. Boards have up to 9×9 cells.

The _Miracle Sudoku_ (`gridpuzzle --example m`) shows that the built-in rules can be put together to further puzzles. In addition to normal Sudoku rules, adjacent and knight-move-distant fields must not be equal, and horizontally or vertically adjacent fields must not differ by exactly 1. It takes a few lines in `blood/examples.blood`; the kinds of rules are in `blood/rule.blood`.

## How to write a puzzle

`Class::values`, the values row by row, with a dot for an open cell and letters from 10 on. White space does not count, unless `--space-separated` is given: then it separates the values, and these may have several digits. The classes are `Sudoku`, `KillerSudoku`, `Futoshiki`, `Kenken`, `LatinSquare`, `DiagonalLatinSquare` and `PandiagonalLatinSquare`, in any case; `--class` names the class of bare values.

```bash
gridpuzzle --str "Sudoku::1..4 .... .... .32."
gridpuzzle --str "Futoshiki::1........ -< -- -- -- -> --"
gridpuzzle --str "KillerSudoku::aabb acdd ccde ffee: a6 b7 c9 d7 e6 f5"
gridpuzzle --str "Kenken::abb acc dde: a/3 b-1 c*2 d+5 e+1"
```

- A Futoshiki has its signs after the values: first those in the rows, row by row, then those in the columns, column by column. A `<` stands before the larger cell, a `-` where there is no sign.
- A Killer Sudoku or KenKen has cage labels instead of values, then a colon and what each cage comes to.

Hidato, Numbrix, Kakuro and Slitherlink are written as in the files of CSP-Rules, of which `Examples/` has many:

```bash
gridpuzzle --str "(solve Numbrix topological 2 4 1 . 4 .)"
gridpuzzle --file Examples/Hidato/Mebane/Mebane-III.1-S.clp --max-solutions 1
gridpuzzle --file Examples/Slitherlink/Tatham/H7x7-L10-W5.clp --max-solutions 1
```

In a file lines that begin with `#` or `;` are comments.

Str8ts, boxes that are not square, Hidatos, Numbrixes and Kakuros that are not square, and given digits in a cage puzzle or a Kakuro cannot be written that way. `--json` takes them all in [the data of the phone app](web/README.md#data-contract), up to 25x25, and answers with at most two solutions. It is the way for other programs too.

## Options

`--max-solutions N` stops the search after N solutions, always the same ones; without it the program finds all. `--processes N` tries so many branches of the search at once.

`--detail` says how much is told: 0, the default, the solutions; 1 also every deduction and the first guesses; more also the guesses within these, so many levels deep; and -1, or `--verbose`, everything, with the grid after each step. `--plain` leaves the colours out, and `--statistics` adds what each technique has achieved.

`--column-wise` and `--space-separated` apply to `Class::values` only. The other notations fix their own layout, so there the two are refused instead of ignored. `gridpuzzle --help` lists all options.

The command exits with status 0 when the puzzle has a solution (or `--max-solutions 0` asked for none), 1 when it has none, and 2 when the options or the puzzle are wrong. The solver checks every solution against the rules before it tells it. Status 3 means that one broke a rule, or that the output could not be written, and 101 that the program had to break off, as when the memory is full. With `--json` the answer says itself how it went, and the status is 0 once the file could be read.

For every guess that the search is within it keeps a copy of the grid. That is little for a puzzle and much for a large board without clues: a Slitherlink of 32x32 takes 190 MB then, one of 50x50 1.1 GB.

## Solving techniques

The solver uses constraint propagation with a hierarchy of increasingly powerful techniques, resorting to backtracking only when all applicable deductive methods are exhausted. After the first guess it leaves out Nishio, forcing chains and forcing nets, which guess themselves, and the larger fish and hidden subsets.

Each family has a technique profile:

- **Full** runs the complete Sudoku/Latin-house hierarchy.
- **Generic** retains tuple reasoning, cage sums, forcing chains, Nishio, forcing nets, and backtracking, but excludes geometry-specific Sudoku patterns.
- **Tuples** adds naked subsets to the rules and leaves the rest to branching. No family has it: the phone app searches that way first.
- **RulesOnly** relies on the puzzle rules and ordinary branching, avoiding generic techniques whose measured cost exceeds their benefit for that model.

Kakuro and pandiagonal Latin squares are Generic, Hidato, Numbrix, Slitherlink and Str8ts are RulesOnly, and all others are Full.

#### Basic
- **Naked Singles / Hidden Singles** — cells with one candidate, or digits with one possible cell in a house
- **Locked Candidate** (Pointing/Claiming) — candidates confined to a box-line intersection
- **Skyscraper** — two conjugate pairs sharing a base house
- **Empty Rectangle** — a house whose candidates for a digit are confined to one row-column cross, eliminating against intersecting conjugate pairs
- **Rule of 45 / Innies** (cage puzzles) — disjoint cages inside a house, row band, or column stack force the sum of leftover cells

#### Intermediate
- **Naked / Hidden Subsets** — any number of candidates locked to as many cells; the naked ones are found by one matching per group
- **XY-Wing / XYZ-Wing / W-Wing** — three-cell patterns eliminating shared candidates
- **X-Chain / XY-Chain** — alternating strong/weak-link chains for a single or multiple digits
- **ALS-XZ / ALS-XY-Wing** (Almost Locked Sets) — N cells with N+1 candidates, restricted common digits; the wing variant chains two ALSs through a hinge ALS
- **Sue de Coq** (Two-Sector Disjoint Subsets) — box-line intersection with ALS analysis

#### Advanced
- **Fish / Finned Fish** — X-Wing, Swordfish, and Jellyfish patterns, including finned variants
- **Alternating Inference Chains (AIC)** — generalized chains with grouped strong links from box-line intersections
- **Nishio** — place a candidate, propagate, and check for contradiction via the guarantee system
- **Forcing Chain** — test each value of a small cell using the full constraint engine; contradictory values are eliminated and deductions common to every surviving branch are applied
- **Forcing Net** — test all value combinations of two cells simultaneously for common deductions

#### Rules that see a whole line, cage or value
- **Futoshiki lines** — a value stays only where some way to fill the row or column fits its signs and has different values
- **KenKen cages** — every way to fill a cage is listed; a value stays while one of them uses it
- **Placements in pandiagonal Latin squares** — the cells of one value are one of a few patterns, 4,524 on 13x13

#### Graph-specific propagation
- **Layered consecutive-path support** — removes Hidato/Numbrix candidates that cannot lie on any adjacency-supported path between fixed or endpoint value layers
- **Graph-distance and parity bounds** — two known numbers of a path must be near enough to each other; in a Numbrix the steps between them must fit the colours of a chessboard too
- **All-different matching** (Régin) — a Hidato/Numbrix value stays at a cell only if some perfect matching of values to cells uses that pair, which catches regions of free cells the remaining values cannot fill exactly
- **Inside and outside of a loop** — Slitherlink tracks which cells must lie on the same side of the loop or on different ones, combines what clues and crossings say about them, and keeps the loop from closing too early or falling into two

#### Last resort
- **Backtracking** over the values of a cell with few candidates, or over the places of a value with few places, first where earlier guesses have failed; in paths, loops, Str8ts and Kakuro a search in which many guesses fail starts over with what it has learned

The hardest built-in puzzle (`gridpuzzle -e t`) is solved entirely without backtracking; with `--statistics` it shows what each technique contributes.

## Development

The solver is written in [Blood](https://blood-lang.org), of the version that `blood/package.blood` names. In `blood/`:

```bash
blood check
blood lint
blood test
```

What is around it, the GitHub workflows, the build of the phone app and the tools of its browser suites, is tested in Node.js 22 or newer:

```bash
node --test --test-timeout=60000 tests/*.test.mjs
```

[DEVELOPMENT.md](DEVELOPMENT.md) explains why the solver is as it is, and describes the checks on GitHub.

The tools in `corpus/` collect and draw the pictures on which the app's scanner is measured. They are Python programs with packages of their own, and need Node.js too, in which the app's own files check their puzzles:

```bash
python -m pip install -r corpus/requirements.txt
python -X dev -m pytest -q corpus
```

## Documentation

- [blood/README.md](blood/README.md): how to build the solver, and what is in its files.
- [DEVELOPMENT.md](DEVELOPMENT.md): how it works, decisions and their reasons, checks and releases.
- [TODO.md](TODO.md): open items and rejected ideas.
- [benchmarks/README.md](benchmarks/README.md): the index of the measurements.
- [web/README.md](web/README.md): the phone scanner app and its own documents.
- [corpus/SOURCES.md](corpus/SOURCES.md): the test pictures, where they come from and the tools that make them.

## Acknowledgements

This repository began as Denis Berthier's CSP-Rules-V2.1, and many puzzle examples come from its corpus.

The solver was written in Python first, from 2020 on, and the last version of that is at the tag [`archive/python-solver`](https://github.com/senegrom/GridPuzzle/tree/archive/python-solver). [A record](benchmarks/port_from_python_2026-12-26.md) says how the two were compared, and what the Python version could do that this one cannot.

## License

GridPuzzle is distributed under the GNU Affero General Public License, version 3 only (AGPL-3.0-only, `LICENSE`).

The example corpora keep their own terms: the CSP-Rules files are GPL-3.0, and the newspaper transcriptions and photographs remain their publishers' copyright. [Examples/NOTICE.md](Examples/NOTICE.md) lists them.

The phone scanner self-hosts Tesseract.js and its English model under their own licences, together with the C libraries compiled into its WebAssembly cores and the Blood library code compiled into the solver. The build ships each licence text with the site, the app's footer links the list, and [third_party/licenses/README.md](third_party/licenses/README.md) lists the texts the repository vendors and where each comes from.
