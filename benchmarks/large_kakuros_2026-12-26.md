# Large Kakuros, 26 December 2026

Real Kakuros take a few steps. But on random ones of 12 x 12 and more that have
several solutions, as with missing or wrong clues, the solver in Blood could get
stuck, while the app's first solver, which learns from every dead end, answered
all of them.

## What changed

- A Kakuro weighs failed guesses against few options and starts over when many
  have failed, as paths, loops and Str8ts do (`Grid.learns`, `Puzzle.learns`).
- The quick search may take 10,000 steps on every board. Before, that was so in
  squares of more than 16 x 16 only, and 1,000 elsewhere.

## Boards

140 Kakuros made by a program, 20 for each size from 8 x 8 to 25 x 25, with up to
40 % black cells and mostly no digit given; in about one of seven a total or a digit is
wrong. 108 have several solutions, 9 have one and 23 none.

## Results

Steps of the quick search, at most 10,000 for each board, are the same in both
languages:

| | Before | Now |
|---|---:|---:|
| Boards not done | 29 | 9 |
| Boards with more than 1,000 steps | 32 | 20 |
| Steps in all | 303,205 | 139,056 |

No board takes more steps than before. The 45 real Kakuros take the same 141
steps, and 45 with one clue misread the same 45.

The solver files of the app in Node 24, processor time, at most 5 seconds for each
board:

| | First solver | Before | Now |
|---|---:|---:|---:|
| Boards not done | 0 | 25 | 7 |
| All boards | 8.1 s | 134.6 s | 45.9 s |

## Tried and left out

Boards not done after 10,000 steps, of the first 56, where it is 15 without any
change and 5 now:

| Idea | Result |
|---|---|
| Start over without weighing failures | 14 |
| Weigh failures without starting over | 12 |
| Try first what a cell held last | 3, but 6 instead of 4 of 40 paths with few numbers |
| With the value held last: count too where contradictions show | 2 instead of 3, but it depends on the order of the rules |
| With the value held last: 1, 4 or 64 instead of 16 as the weight, 30 or 300 failures instead of 100 | 2 to 8 instead of 3 |
| The same in squares | 25 x 25 Sudokus with clues missed: 9 instead of 7 of 60; pandiagonal squares: 14 instead of 12 of 50 |
