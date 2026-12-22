# Quick search before the techniques, phone app only — 2026-12-22

Baseline: `14e597e47ea6de5a405e6586167c15e64efc5c08`. Python 3.14.5 on Windows,
a busy machine, CPU time at the lowest priority; one observation a board.

The app asks for at most two solutions (`gridsolver/web_api.py`). A reading that
missed a clue leaves a board with several, and the FULL profile then runs every
technique at every search step before it guesses. `solve(quick_steps=100)`
searches by the rules alone first and starts the family's own profile only if
100 steps did not end the search; boards over 16 x 16 go to that profile at once.
The solver's default is unchanged: 0 steps.

Boards: puzzles of the scanner's photograph corpus (2,515 distinct ones in ten
families; the second table searched 450, of the six families with techniques) and
six 16 x 16 and two 25 x 25 Sudokus of `Examples/`; whole, with one or three clues
missed (Futoshiki: signs), or with one number misread. Both routes gave the same
number of solutions on every board that both finished.

## Against the route before, 182 boards

| The board has | Boards | Before: median, not done within 5 to 15 s | Quick search: settled, median, longest |
|---|---:|---:|---:|
| several solutions | 72 | 0.28 s of those done, 34 not done | 72, 0.016 s, 0.67 s |
| one solution | 66 | 0.02 s, 1 | 63, 0.016 s, 0.83 s |
| no solution | 39 | 0.00 s, 1 | 38, 0.00 s, 0.09 s |
| undecided by either | 5 | 5 not done | 0, 0.66 s |

## Steps needed, 1,401 searches

| Family | Settled within 100 steps | Cost where not settled (median) |
|---|---:|---:|
| Sudoku, 4 x 4 to 16 x 16 | 685 of 685 | |
| Kakuro | 74 of 74 | |
| Killer Sudoku | 160 of 160 | |
| Latin square | 160 of 160 | |
| Futoshiki | 161 of 162 | 0.14 s |
| KenKen | 125 of 160 | 0.12 s |

The hardest of the six 16 x 16 examples need more: up to 193 steps, and one with
three clues missed over 200, at about 0.01 s a step (100 steps: 0.6 to 1.0 s; 1.7 s
in the app's runtime). The two 25 x 25 examples are not settled by 200 steps
either, and there 100 steps cost 2 to 3 s: in the app's runtime `a_suyan51` took
4.0 s without the quick search and 7.6 s with it, of the live camera's 8. So the
app does not ask for it on boards over 16 x 16. Hidato, Numbrix, Slitherlink and Str8ts search by
their rules alone already and are searched once, as before.

## In the app's runtime (Pyodide 314.0.8 under Node, CPU time)

| Board | Before | Now |
|---|---:|---:|
| Sudoku, 28 clues | 0.03 s | 0.08 s |
| the same, one clue missed | 15.42 s | 0.06 s |
| KenKen 7 x 7 | 0.06 s | 0.12 s |
| KenKen 9 x 9, not settled by 100 steps | 1.89, 2.16 s | 2.14, 2.30 s |
