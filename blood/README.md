# The solver in Blood

The complete Python solver of [`gridsolver/`](../gridsolver), written in [Blood](https://blood-lang.org) (0.0.21): the same
rules and techniques, tried in the same order and logged in the same words, about 40 times as fast. The phone app runs it as
WebAssembly (`web.blood` says how its file, `solver.wasm`, is built).

## Use

Ready-made programs for Windows, Linux and macOS are on the [release page](https://github.com/senegrom/GridPuzzle/releases/latest). To build it
yourself (on Windows with `.exe` at the end of the name):

    cd blood && mkdir out
    blood build gridsolver.main.main --release --lto thin -o out/gridpuzzle

`--lto thin` makes the solver a tenth faster.

    gridpuzzle --str "Sudoku::..29.6......1.83...96.7....9...5....2....9.31.1..8.5....8...........57.....7...2."
    gridpuzzle --file puzzle.clp --detail 1        tells every deduction
    gridpuzzle --example t --verbose               a built-in puzzle, every step with its grid
    gridpuzzle --json puzzle.json                  the web app's data, answered in JSON

`gridpuzzle --help` lists all options. The exit status is 0 if the puzzle has a solution, 1 if it has none, 2 if the input is
wrong, and 3 if the solver itself fails.

Puzzles are written like this:

- `Class::values`, the values row by row, with a dot for an open cell and letters from 10 on. A Futoshiki has its signs after
  the values, a Killer Sudoku or KenKen has cage labels instead of values, then a colon and what each cage comes to:
  `Kenken::abb acc dde: a/3 b-1 c*2 d+5 e+1`.
- The `solve` forms of CSP-Rules files for Hidato, Numbrix, Kakuro and Slitherlink: `(solve Numbrix topological 2 4 1 . 4 .)`.
- The JSON of the web app, for all of these and Str8ts.

As a library:

    let p = gridsolver.read_puzzle("LatinSquare::1 2 . . . .  . . .", gridsolver.Layout {})?
    let run = gridsolver.Run.new(gridsolver.Report.new(1, false))
    let solutions = gridsolver.solve(p, gridsolver.Options { most: .Some(2) }, mut run) { text => log.push(text) }?

`read_file`, `from_json` and functions like `sudoku` or `kakuro` make puzzles too. `answer` takes and returns JSON.

## How it is built up

- `bits`, `ledger`, `grid`: sets of cells or values, the rules and guarantees there have been, and the state of a solve.
- `puzzle`, `rule`: what a puzzle is and what it can demand. `squares` and `boards` make the twelve families.
- `propagate` applies the rules until they say nothing new. What they do is in `unique`, `sums` with `combinations`, `streets`,
  `paths`, `loops`, `cage_ways` for KenKen, `signs` for Futoshiki and `pandiagonal`. `matching` finds out which of several
  things that each need a place of their own can go where; cages, streets, paths and naked tuples use it.
  `loops` and `paths` keep what they have found out in the grid, so that a turn only looks at what is new.
- `settle` tries the techniques in turn, in the order of `techniques`. They are in `houses`, `wings`, `chains`, `locked_sets`,
  `tuples`, `fish`, `inference`, `trials`, and `cages`, which finds new rules. `placements` spares most of the searches that
  would find nothing.
- `search` tries out what deduction leaves open, first where trials have failed most often. In paths, loops, Str8ts and Kakuro
  it starts over with what it knows when many have failed. From the first trial on the solver only deduces, with fewer
  techniques. `check` holds every solution against the rules before it is told.
- `text`, `solve_form`, `cage_text`, `words` and `payload` read puzzles. `report`, `draw`, `solution` and `stats` tell about them.
  `main` is the command line, `answer` the JSON interface, `examples` has the built-in puzzles.
- `known` writes down what all this comes to, in [known/](known/README.md): answers, complete logs, what the techniques find, texts
  and command lines. `known_tests` holds the solver against these files. After a change that is meant, write them anew.

The tests hold whole puzzles of every family against a small solver of their own, which knows only what is printed on the board
(`witness_tests`), and the techniques against plain definitions (`definitions_tests`, `technique_definitions_tests`), and they
solve every puzzle in [`Examples/`](../Examples) (`examples_tests`) but the largest one, which CI gives to the finished program.

`blood check`, `blood lint` and `blood test` check everything. Blood 0.0.21 can reuse outdated code after some edits (its issue
2519); with `BLOOD_QUERY_V2_COLD=1` it starts from scratch.

## Held against the original

A change of the solver belongs in both languages. The scripts in `compare/` give both the same work and compare what comes
out. The shortest way needs no Blood program: when `known/` has been written anew, this asks the original everything that is in
there, in some five minutes.

    python compare/known.py

The others go further, with puzzles from elsewhere and texts made up on the spot. Each says at its top how it is used, and most
start a small Blood program of the same name. The most telling one compares the complete logs, here for all examples of the
repository:

    blood build gridsolver.trace.main --release -o out/trace
    python compare/examples.py out/examples.json
    python compare/ordered.py .. out/ordered
    python compare/same.py out/trace out/ordered out/examples.json --lines 300

| Script | compares |
|---|---|
| `known.py` | everything in `known/` |
| `same.py`, `trace.py` | the complete logs of puzzles, line by line, with every grid if asked for |
| `positions.py` | what each technique makes of random positions |
| `states.py` | what each rule makes of random states |
| `texts.py`, `readings.py` | the puzzles read from texts, whole and damaged, or why they are refused |
| `answers.py` | the answers in JSON to whole and damaged puzzles |
| `commands.py` | the two command lines |

`peak.py` tells the most memory a program held.

The original walks hash sets, so which of several equal deductions it tells first is left to chance. `ordered.py` makes a copy
of it that walks them in a fixed order, the same as here. Logs are compared with this copy, answers with the original.

Last run on 25 December 2026, without any difference but those listed below: the complete logs of 2,771 real puzzles and of
2,018 with clues missed or misread, up to 1,000 lines each or as far as Python came in 6 seconds; the logs of 328 puzzles
with every grid; 9,800 answers, 670 command lines, 121,000 states and 52,000 texts. On 26 December, after the last change of
the search: everything in `known/`, which is 1,828 answers, 277 complete logs, 25 techniques on 47 positions, 1,532 texts and
127 command lines; and single techniques tried 2,400 times.

Asked for two solutions as by the web app, the original needs 41 seconds for the real puzzles and this solver 0.9, for none of
them longer than 0.05. Those with mistakes take 76 and 1.3 seconds, the hardest 0.2. On boards of 25 x 25 it held at most 160 MB.

## What differs

On purpose:

- There is no `--module`, which runs Python code, and nobody can add kinds of rules from outside.
- `--plain` takes the place of `--colour No`, and nothing that of `--colour Rich`, which is for notebooks. `--json`,
  `--statistics` and `--version` are new.
- Options cannot be shortened, and the puzzle cannot be given twice. `--class` takes any case, and a text may begin with `-`.
- Which of several equal deductions comes first is fixed here and left to chance in the original. So the steps on the way can be
  others, and a few more or less, but not the solutions.
- Lines always end in `\n`.
- At detail 11 and above only slow techniques are told, not slow rules.

In corners:

- Only `0` to `9` are digits. Python also takes `1_0` and the digits of other scripts, but no number of more than 4,300 digits.
  Numbers after an option have 64 bits here, and no blanks around them.
- Wrong options, files that cannot be read, text that is no JSON and faults of the solver itself are reported in other words. A
  fault that nobody foresaw, such as no memory left, ends with status 101 instead of 3.
- For every guess that it is within, the solver keeps a copy of the grid, where the original keeps a list of changes. That is
  much for a large board without clues: a Slitherlink of 50 x 50 places takes 1.1 GB.
- Rare invisible characters stand in messages as they are; Python writes them as escapes.
- `(solve 99999999999 0)` is refused. The original builds that many empty rows until the memory is full.
- Totals of a Kakuro above 10^12 count as 10^12. No run comes to more than 45.
- A KenKen cage whose product is 2^64 or more goes without the list of the ways to fill it. On a 9 x 9 board no
  cage of fewer than 21 cells comes to that.
