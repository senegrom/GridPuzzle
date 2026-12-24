# Rules that see a whole line, cage or value, and guesses with fewer outcomes — 2026-12-24

Baseline: `2ac7f9e`. Python 3.14.5 on Windows, CPU time (`time.process_time`) at
the lowest priority on a busy PC, the versions in turn puzzle by puzzle, one
observation each. Every search asks for two solutions. "App" is the way of
`gridsolver/web_api.py`, the quick search first; "default" that of `solve()`
without options. Slitherlink is left out: its loop rule was a change of its own.

Decision: **accept**. The same answers everywhere, no family slower, and every
printed board of the corpora now ends within 4 seconds in the app's way.

## Why the slow boards were slow

Not for their guesses. With all techniques nearly every one was solved without a
guess, and 70 to 90% of the time went into forcing chains, which run every other
technique for each value of each small cell. They were needed because the rules
saw one line, one sign or one cell against its target at a time, and because
naked tuples, the technique that sees several cells, first stopped at four
different candidate sets and later tried every combination of them.

## What changed

| Change | Shown on | Before | After |
|---|---|---:|---:|
| `PlacementsRule`: the cells of a value in a pandiagonal Latin square form one of 4,524 patterns (13 x 13) | 4 examples 13 x 13, app | 44 s, three over 60 s | 0.05 to 0.3 s |
| `CageRule`: the ways to fill a KenKen cage | 81 boards, app | 25.5 s | 3.0 s |
| `LineRule`: the different values of a Futoshiki line and its signs together | 59 boards, app | 40.3 s | 1.8 s |
| Naked tuples of every size by one matching per group (`rules/matching.py`) | three examples 25 x 25, default | 45, 21, 9 s | 3.1, 1.5, 1.5 s |
| These tuples in the quick search too (profile `TUPLES`), and 500 steps instead of 100 on boards of any size | the same three, app | 45, 21, 9 s | 1.0, 0.4, 0.3 s |
| A capped search may guess the place of a value; first where guesses have failed | 964 boards that need a guess, no limit | 10,084 steps, one not done in 10 s | 7,128 steps |
| Forcing chains, Nishio, forcing nets, the largest fish and hidden tuples only before the first guess | all 288 solutions of the blank 4 x 4 Sudoku, default | 29.8 s | 1.9 s |

## The examples in this repository, app, at most 60 s each

| Family | Boards | Steps before | Steps now | Before | Now |
|---|---:|---:|---:|---:|---:|
| Pandiagonal Latin square | 9 | 545 | 25 | 231.6 s, 3 not done | 0.6 s |
| Sudoku | 107 | 1,792 | 1,303 | 118.8 s | 10.8 s |
| Futoshiki | 18 | 749 | 124 | 40.8 s | 1.5 s |
| Kakuro | 8 | 148 | 92 | 3.4 s | 0.6 s |
| Hidato | 7 | 1,606 | 29 | 2.0 s | 0.1 s |
| Killer Sudoku, KenKen, Latin square, Numbrix | 15 | 229 | 111 | 0.7 s | 0.7 s |
| All | 164 | 5,069 | 1,684 | 397.4 s | 14.3 s |

## The scanner's corpus

| Boards | Way | Limit | Before | Now |
|---|---|---:|---:|---:|
| 2,659, as printed | app | 10 s | 199.6 s, 11 not done | 44.9 s, all done |
| 1,682, with clues missed or misread | app | 12 s before, 20 s now | 379 s, 28 not done | 58.3 s, one not done |
| 627 of the first, the slow ones among them | default | 10 s | 708 s, 49 not done | 439 s, 12 not done |

Of the 3,801 of these boards that get a quick search, 8 need more than 100 steps
and none more than 381. The largest loss is a 9 x 9 KenKen, from 0.27 to 1.05 s: one
of its cages has 2,734 ways, which makes its 143 steps slow, where the techniques
know the sum of a house and need no guess. The board not done is an 8 x 8 Hidato
with 9 numbers. What the default way still spends its time on are boards with
several solutions, before the first guess.

## Equivalence

- Every answer equals the baseline's where that finished, and the app's own
  solver (`engine/`) agrees on all 5,027 boards of the corpora and examples that
  finished: the number of solutions up to two, and the solution where there is one.
- Steps and solutions are the same for three values of `PYTHONHASHSEED`.
- Each rule is checked against trying everything (`tests/test_placements.py`,
  `test_cage_rules.py`, `test_line_rule.py`, `test_matching.py`).

## Tried and left out

| Idea | Result |
|---|---|
| Count the contradictions of every rule at its cells, as the loop rule does | hardly fewer steps than counting failed guesses, and which rule fails first depends on the order of a set |
| Rank cells by candidates divided by contradictions | 3% more steps than as a tie-breaker |
| Prefer a value's place also when a cell has as few candidates | 7,128 to 13,218 steps, two boards not done |
| One score for cells and values, the candidates their trials remove | 2,841 instead of 2,283 steps on the examples |
| Restarts that keep the counts | no board left that would gain |
| A line rule for Futoshiki lines without signs | no fewer steps, 10% slower |
| Forcing chains with the rules alone first | 2% slower, default way |
| AIC before the forcing chains | 2% faster, default way |
| Guess at once when two values of a forcing chain's cell both lead to a solution | no gain, default way |
| Neither fish of two nor hidden tuples inside forcing chains | 8% faster, default way; not taken, as they found something four times |
