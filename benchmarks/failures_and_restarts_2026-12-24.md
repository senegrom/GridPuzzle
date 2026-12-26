# Guesses that weigh failures, and searches that start over — 2026-12-24

Baseline: `00abef6`. Python 3.14.5 on Windows, CPU time (`time.process_time`) at
the lowest priority on a busy PC, both versions in turn puzzle by puzzle, one
observation each. Every search asks for two solutions the app's way
(`gridsolver/web_api.py`), the quick search first. A step is one propagation
pass: at the start, after a guess, and after a guess was struck out. Both
solvers, `gridsolver/` and `blood/`, take the same steps.

Decision: **accept**. The same answers everywhere, a quarter fewer steps on real
and misread boards, and paths with few numbers hardly ever run for minutes. On
26 December failures and fresh starts were taken back for the puzzles that have
techniques, squares above all: see "Squares" below. The numbers are those of the
final form.

## Why some boards took thousands of steps

The search guessed where the options were fewest and stayed with its first
guesses to the end. Failures were counted, but they only decided between cells
with equally few candidates, and for a value the counts were not used at all. In
an 8 x 8 Hidato with 9 numbers the search did the same work of 400 to 2,400
steps again under each of three places of one number, which had hardly any part
in the contradictions.

## What changed

- The next guess is where the options are fewest, and of equal ones where most
  guesses failed, for cells and for values alike. In paths, loops and Str8ts,
  which have no techniques (`RULES_ONLY`), it is where the options divided by
  16 + failures are fewest.
- When all below a guess is searched, it is struck out, and the level deduces
  again and guesses anew. Before, it went through all values of one cell.
- In puzzles without techniques a search for a limited number of solutions starts
  over after 100 failed guesses, then after 200 more, 400 more and so on. It keeps
  the counts, the solutions and what is struck out before the first guess.
- In a Slitherlink the size of the smaller group of areas beside a line counts
  like failures: so many areas learn from the line on which side they are.

The techniques that are slow or try values out themselves still run only before
the first guess, not again when that is struck out. Otherwise a search for all
solutions takes half as long again on misread Sudokus.

| Boards | Steps before | Steps now | Before | Now | Slowest before | Now |
|---|---:|---:|---:|---:|---:|---:|
| 2,753 real ones | 12,297 | 11,621 | 47.3 s | 36.9 s | 2.0 s | 1.8 s |
| 1,990 with clues missed or misread | 38,204 | 26,200 | 95.1 s | 69.0 s | 25.2 s | 10.9 s |
| of these 336 Slitherlinks | 14,227 | 9,020 | 29.0 s | 22.4 s | 6.9 s | 1.3 s |
| of these 129 Hidatos | 15,987 | 8,898 | 32.3 s | 16.5 s | 25.2 s | 10.9 s |
| 260 random Hidatos | over 397,000 | over 69,000 | over 636 s, 27 not done in 20 s | over 147 s, 2 not done | | |
| 200 random Numbrix | 16,066 | 4,761 | 38.2 s | 13.2 s | 16.3 s | 2.1 s |

The times now include the quicker techniques of `faster_techniques_2026-12-24.md`,
which Sudokus owe their gain to.

The random paths have 6 to 9 rows (Numbrix 10) and show 5 to 35% of their
numbers; every fourth has one number at a wrong value.

## How much of it is chance

A board that is turned round, mirrored or counted backwards is the same puzzle,
but equal options come in another order. So such versions show what a board takes
on average, and how far one number of steps can be trusted.

| Boards | Versions | Steps on average before | Now |
|---|---:|---:|---:|
| the Hidato above | 16 | 12,701 | 9,292 |
| four more hard Hidatos | 64 | 724 | 222 |
| the six hardest Slitherlinks | 48 | 386 | 224 |
| 130 random Hidatos | 390 | over 3,714, 24 not done in 50,000 | over 364, 1 not done |
| 200 random Numbrix | 400 | 65 | 22 |
| the 82 hardest random paths | 984 | over 9,089, 144 not done | over 933, 5 not done |
| 40 paths of 8 x 8 to 15 x 15 with 1 to 5 numbers | 320 | over 9,503, 56 not done | over 2,421, 6 not done |

The first Hidato took 12,492 steps before and takes 6,522 now. That is partly
luck: its versions take from 4,500 to 25,800, and with other first limits than
100 they took 16,000 to 18,700 on average, more than before.

## Squares

At first all puzzles weighed failures and started over. On real boards of the
families with techniques that made no difference, and hard ones got harder. In
eight turned and mirrored versions each, the steps against before, as geometric
means:

| Boards | Failures and fresh starts | Only struck out, failures between equals |
|---|---:|---:|
| 57 real ones of all these families | 0.94 to 1.01 | 0.95 to 1.01 |
| 16 large Sudokus | 0.83 | 0.91 |
| 37 KenKens of 8 x 8 and 9 x 9 with one wrong target | 1.24 | 0.83 |
| 9 pandiagonal squares of 13 x 13 with few clues | 1.74 | 0.84 |

A square without solutions is searched to the end anyway, and every fresh start
does part of it again.

A Futoshiki without any number takes 525 steps instead of 284, and an empty
square of 25 x 25 needs up to 600 guesses in a row. So `QUICK_STEPS` is 1,000
now: of 3,801 boards with a quick search 9 need more than 100 steps, and two
more than 200.

## Equivalence

- Every answer equals the baseline's, and `engine/`, a solver of another kind,
  finds none, one or several solutions for the same boards.
- The complete logs of both solvers are the same: in the app's way for 4,789 real
  and misread boards and 2,640 random ones, and with all techniques for the same 4,789 and
  1,200 random ones, up to 2,000 lines each or as far as Python came in 4 seconds.
- Python counts the same steps whatever the order of its sets, as the Blood
  solver, which has a fixed order.

## Tried and left out

Steps in the Blood solver, on the sets above, the 150 hardest boards or random
paths, with several random ways to break ties where the difference was small.

| Idea | Result |
|---|---|
| Strike out only, without the other changes | no gain, 51,694 instead of 50,501 steps on real and misread boards |
| The cell of the last failure first | Hidatos three times as many steps |
| Try every value before the first guess | most hard Slitherlinks and the hardest 16 x 16 Sudoku then need no guess, but all together ten times the time |
| Try the best 1, 2, 4 or 8 cells before each guess | 19, 35, 55 and 98% more steps on the 150 hardest boards |
| Start over without weighing failures | 14% fewer steps instead of 60% |
| 4 instead of 16 | a third fewer steps on random paths, but one pandiagonal square took over 5,000 instead of 87 |
| Failures with a bounded influence: their logarithm, root, share of the largest count, a cap | 2 to 10 times as many steps on random paths |
| Halve the counts of failures at every start | a third more of the hard paths over 1,000 steps |
| Count steps instead of failed guesses | an empty 25 x 25 board needs 500 guesses in a row, all of them right, and started over again and again: 80 s instead of 0.3 |
| Limits that grow evenly: 100, 200, 300 and so on | the versions of the first Hidato 27,982 steps on average, the others the same |
| Limits that grow by half, or in Luby's sequence | 22,706 and over 39,608 steps for these versions, the others the same |
| Try what failed at once again one level up, without the guess before | alone a third fewer steps for the first Hidato; with the rest no gain |
| The value that failed least, or most, first | no difference beyond chance |
| A path joins every cell to two neighbours, as in `engine/` | 10 to 25% fewer steps, each slower, for 70 lines |
| The path rule's matching only when its walks find nothing more | 1 to 6% slower |
