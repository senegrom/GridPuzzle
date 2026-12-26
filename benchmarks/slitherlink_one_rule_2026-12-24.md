# Slitherlink by one rule, guesses where contradictions came up — 2026-12-24

Baseline: `2ac7f9e`. Python 3.14.5 on Windows, CPU time at the lowest priority on
a busy machine. One step is one propagation pass, at the root or after a trial.
Two solutions were asked for, as the web API does, unless the table says otherwise.

Decision: **accept**. The same solutions everywhere, and every puzzle that ran out
of time is solved in less than a second.

## What changed

- `BoardLoopRule` replaces a count rule per clue and per corner and the graph rule
  for the loop. It keeps which areas lie on the same side of the loop, so clues act
  on each other through places where no line is known yet.
- A contradiction names its cells, and the search guesses there first
  (`DEVELOPMENT.md`, "A guess has few outcomes, or is one that failed before").

## Puzzles with one solution

| Boards | Before, at most 60 s each | Now |
|---|---:|---:|
| 112 of a private collection, 16 to 375 cells | 99 done, 1,186 s | 112 done, 6.9 s, the slowest 0.9 s |
| the 99 of them done before | 135,939 steps, 405 s | 2,149 steps, 3.8 s |
| 75 of `Examples/Slitherlink` | 70 done, 447 s | 75 done, 2.1 s, the slowest 0.4 s |
| the 70 of them done before | 58,214 steps, 147 s | 774 steps, 1.0 s |

## Boards with several solutions or none

| Boards | Before | Now |
|---|---:|---:|
| 500 random ones, 8 to 13 cells a side, clues in at most 40 % of the cells, 1,000 steps each | 475 done, 90 s | 500 done, 41 s |
| 480 random ones, 9 to 14 a side, few to all clues, 1,500 steps each | 469 done, 61 s | 477 done, 32 s |
| 240 random ones, 15 to 25 a side, clues in at least 30 %, 15 s each | 228 done, 297 s | 228 done, 207 s |
| 21 cut in two by a wall of zeros, a clue on either side | 1,079 steps | 125 steps |
| 700 random ones, 1 to 4 a side, every solution | 125,002 steps, 41 s | 117,458 steps, 26 s |

336 boards of the collection with clues missed or misread take 12,350 steps and
25 s together, the slowest 2.5 s. What is left unfinished are large boards with clues
in a third of the cells and several solutions. They are not the boards the baseline
left unfinished: it did two of the 480 in 128 and 264 steps that now run on.

## Checks

- Partial positions, against all loops listed without the solver: every state (each
  line on, off or open) of every set of clues on 1 x 1, 1 x 2, 2 x 1 and 1 x 3
  boards, 12.9 million, and 3.5 million random ones on all sizes up to 12 cells. No
  value was lost that a fitting loop uses, no contradiction came where a loop fits.
- 10,549 whole boards, up to 25 cells a side, against the app's solver (`engine/`), which
  shares no code with this one: the same answer on every board.
- Every solution of 1,200 boards up to 4 x 4, 500 of them with lines given: the same
  sets as the baseline.

## Tried and left out

- Counting the guessed cell instead of the cells of the contradiction: 10,666
  steps on the 112 boards instead of 3,344.
- No counting: seven of the 112 not done within 3,000 steps each.
- Guesses that do not start beside clues: 238 instead of 226 of the 240 large boards
  done within 600 steps, but 4,273 steps instead of 3,360 on the 112 puzzles, and one
  of those not done within 2,000.
- Asking that the outside hangs together too, and letting clues say where the inside
  can be: 3,276 steps instead of 3,354 for more code, and no less time.
- Starting over after 25 to 200 steps with the counts kept: the same boards stay
  unfinished.
