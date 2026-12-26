# The solver

GridPuzzle's solver and its command line, written in [Blood](https://blood-lang.org) (0.0.21). The phone app runs it as
WebAssembly; `web.blood` says how its file, `solver.wasm`, is built. What the program can do and how puzzles are written is in
the [readme above](../README.md), and why the solver is as it is in [DEVELOPMENT.md](../DEVELOPMENT.md).

## Build

Ready-made programs for Windows, Linux and macOS are on the [release page](https://github.com/senegrom/GridPuzzle/releases/latest). To build
one yourself takes Blood 0.0.21 and what that needs: Clang on Linux, Apple's command line tools on a Mac, LLVM and Microsoft's C++
build tools on Windows. Then (on Windows with `.exe` at the end of the name):

    cd blood && mkdir out
    blood build gridsolver.main.main --release --lto thin -o out/gridpuzzle

`--lto thin` makes the solver a tenth faster.

Where there is no compiler for it, the app's file runs in Node, with a list of puzzles in the app's JSON:

    echo '[{"type": "latinsquare", "rows": 2, "cols": 2, "cells": [1, null, null, null]}]' | node blood/solve.mjs

## As a library

    let p = gridsolver.read_puzzle("LatinSquare::1 2 . . . .  . . .", gridsolver.Layout {})?
    let run = gridsolver.Run.new(gridsolver.Report.new(1, false))
    let log = ""
    let solutions = gridsolver.solve(p, gridsolver.Options { most: .Some(2) }, mut run) { text => log.push(text) }?

A solution lists the values of all cells; `solutions[0][p.cell(place)]` is the one at a place of a square board, whose places
count row by row. `read_file`, `from_json` and functions like `sudoku` or `kakuro` make puzzles too, and `p.start.add_rule` puts
more rules on their cells, as in `examples.blood`. `answer` takes and returns JSON.

This is for packages in the same checkout. Other programs can call `gridpuzzle --json`.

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

## Tests

`blood check`, `blood lint` and `blood test` check everything. Blood 0.0.21 can reuse outdated code after some edits (its issue
2519); with `BLOOD_QUERY_V2_COLD=1` it starts from scratch.

- `witness_tests` hold whole puzzles of every family against a small solver of their own, which knows only what is printed on
  the board. `definitions_tests` and `technique_definitions_tests` hold the techniques against plain definitions, and
  `soundness_tests` the rules against all ways to fill their cells.
- `examples_tests` solve every puzzle in [`Examples/`](../Examples) but the largest one, which CI gives to the finished program, and
  those that the readme shows.
- `known` writes down what the solver comes to, in [known/](known/README.md): answers, complete logs, what the techniques find
  (`positions`), what is read from texts (`readings`) and what the command line prints. `known_tests` hold the solver against
  these files. After a change that is meant, write them anew.

What a change does to puzzles from elsewhere shows with the program `trace`, built before and after the change:

    blood build gridsolver.trace.main --release -o out/trace
    out/trace ../web/tests/fixtures/payloads.json

It says in a line for each puzzle of the file how the solver got to its solutions, with a checksum of the log. If the lines of
both programs are the same, so are the logs. `--help` tells the options, such as `--full` for the logs themselves.
