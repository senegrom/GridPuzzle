# TODO

Solver work that is open, and ideas that were measured and rejected, so that nobody repeats them blindly. The records in
[benchmarks/](benchmarks/README.md) have more of these at their ends, under "Tried and left out".

## Open

A Killer Sudoku of 25 x 25 whose cages are parts of rows with 12 and 13 cells, without any given digit, is not done after five
minutes ([record](benchmarks/solver_memory_pruning_2026-09-23.md)).

Boards that hardly anybody has can take long: random Kakuros of 20 x 20 and more with several solutions, Sudokus of 25 x 25
with many clues missing, and empty Hidatos and Numbrixes of that size
([record](benchmarks/blood_solver_speed_2026-12-26.md#where-the-first-solver-was-better)).

## Rejected, with the measurements

- **Fish that start from the guarantees** instead of the covers (June 2026): the same finds, but five times as slow. In a grid
  with many houses nearly every choice of guarantees can be covered, so hardly any can be left out early.
- **Leaving techniques out by their success so far** (inference chains within forcing chains, after 30 tries of which less than
  half found something). It looked good on ordinary puzzles, but a search for all solutions of a pandiagonal square took twice
  as long, and one of 13 x 13 four times. How often a technique finds something does not tell what that is worth. A better sign
  would be whether it ends the branch of a forcing chain.
- **XY-chains that come back to their first cell through its own two values** (December 2026). They are passed over, although
  they can say something in a KenKen, where the forcing chain finds that later. With the exact condition in `blood/chains.blood`,
  `steps[i].from == 0`, no step changed on 4,931 boards with all techniques, but the log told many findings twice.
- **Limits on techniques by the depth of the search, as an option.** Nobody would have set it. One limit is built in: after the
  first guess the solver only deduces ([record](benchmarks/exact_rules_2026-12-24.md)).
