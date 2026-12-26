# From Python to Blood — 2026-12-26

The solver was written in Python from 2020 on and a second time in Blood in
December 2026: the same rules and techniques, tried in the same order and logged
in the same words. Then the Python version went. The tag `archive/python-solver`
has both of them, with the scripts that gave both the same work (`blood/compare/`,
explained in `blood/README.md` there), so the comparison can be repeated.

Decision: **the solver in Blood takes its place**. No difference was found but
those listed below, and it is more than 40 times as fast.

## What was compared

Python walks hash sets, so which of several equal deductions it tells first is
left to chance. Logs were therefore compared with a copy of it that walks them in
a fixed order, answers with the original.

On 26 December, after the last change of the search:

| What | How much | Different |
|---|---:|---:|
| Complete logs, line by line, two solutions wanted, the way the phone app asks | 7,569 boards, 271,413 lines | 0 |
| The same with all techniques from the start, for 600 of the boards with all solutions | 9,069 boards, 508,481 lines | 0 |
| Everything in `blood/known/`: 1,828 answers, 277 logs, 25 techniques on 47 positions, 1,532 texts, 127 command lines | all | 16 command lines, as meant |
| Single techniques on random positions | 2,439 tries | 0 |

The boards are 2,771 real puzzles, 2,018 with clues missed or misread, and
random ones of all twelve families. A log ends after 2,000 to 20,000 lines or
some seconds of Python; that cut 238 of them short.

On 25 December, before the last change of the search and without any difference
but those below: what each rule makes of 121,000 random states, 52,000 texts,
whole and damaged, 9,800 answers in JSON and 670 command lines.

## Time

Two solutions wanted, as the app asks: the real puzzles take Python 41 seconds and
the solver in Blood 0.9, those with mistakes 76 and 1.3.

## What went without a replacement

- `--module`, which solved a puzzle written as Python code, and kinds of rules
  added from outside. A Blood program inside a checkout can put puzzles together
  from the rules there are (`blood/examples.blood`).
- Use from Python programs. `gridpuzzle --json` answers any program in JSON.
- `--colour`: `--plain` takes the place of `--colour No`, and nothing that of
  `--colour Rich`, the coloured HTML for notebooks. The log is text and no longer
  goes through Python's `logging`.
- Shortened options, a puzzle given twice of which the last one counts, and
  numbers written like `1_0`.
- `pip install`, and with it every system that has Python. Where there is neither
  a ready-made program nor a Blood compiler, `blood/solve.mjs` runs the phone
  app's solver in Node.
- Rule classes that no puzzle used, and the settings of the grid printer.

## What is different

- The steps on the way to a solution can come in another order, and be a few more
  or less, but the solutions are the same. Python's own order changed from run to
  run; now it is always the same.
- `--class` takes any case, and a text may begin with `-`. `--json`, `--statistics`
  and `--version` are new. Lines always end in `\n`.
- Only `0` to `9` are digits, not those of other scripts. Numbers after an option
  have 64 bits.
- Wrong options, files that cannot be read and text that is no JSON are reported in
  other words. A fault that nobody foresaw, such as no memory left, ends with status
  101 instead of 3.
- Messages that named arguments or functions of the Python solver, such as
  `row_wise=False`, say in plain words what is wrong.
- At detail 11 and above only slow techniques are told, not slow rules.
- For every guess that it is within, the solver keeps a copy of the grid, where
  Python kept a list of changes. That takes more memory on large boards without
  clues.
- `(solve 99999999999 0)` is refused. Python built that many empty rows until the
  memory was full.
- A KenKen cage whose product is 2^64 or more goes without the list of the ways
  to fill it. On a 9 x 9 board no cage of fewer than 21 cells comes to that.
