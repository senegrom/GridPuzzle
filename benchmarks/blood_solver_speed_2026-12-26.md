# The solver in Blood, three times as fast — 2026-12-26

Baseline: `00abef6`, built with `--release`; now with `--release --lto thin`.
"First" is the solver the phone app had until then (`engine/`, last in
`b60d167`): a small SAT solver that learns from conflicts and knows no
techniques. This one was to take its place, so it had to be at least as fast.

Native programs on Windows at the lowest priority, 2,753 real boards and 1,990
with clues missed or misread, two solutions wanted, the quick search first, as
the app asks (`blood/answer.blood`). The programs took turns, family by family.
Times are the best of six for every board. CPU cycles are the least of three
turns and the steadier measure on a busy PC.

Decision: **accept**, and the app is to run it. The same verdict on every board,
and the same logs as `gridsolver/`.

| Boards | First | Before | Now | Cycles against before | Against first |
|---|---:|---:|---:|---:|---:|
| 2,753 real ones | 793 ms | 1,273 ms | 504 ms | 44% | 63% |
| median | 0.121 ms | 0.189 ms | 0.073 ms | | |
| slowest | 25 ms | 116 ms | 62 ms | | |
| 1,990 missed or misread | 1,193 ms | 3,154 ms | 724 ms | 28% | 63% |
| median | 0.134 ms | 0.163 ms | 0.077 ms | | |
| slowest | 155 ms | 935 ms | 103 ms | | |

As WebAssembly in Node, which is what the app runs, the real boards take 848 ms
instead of the first solver's 1,606, the others 1,282 instead of 2,046.

Cycles by family, as a share of the first solver's:

| Family | Real | Missed or misread |
|---|---:|---:|
| Sudoku | 84% | 76% |
| Killer Sudoku | 24% | 19% |
| KenKen | 69% | 73% |
| Futoshiki | 125% | 277% |
| Latin square | 96% | 99% |
| Pandiagonal | 51% | 33% |
| Kakuro | 30% | 152% |
| Str8ts | 40% | 49% |
| Hidato | 38% | 71% |
| Numbrix | 54% | 56% |
| Slitherlink | 59% | 61% |

## What made the difference

Fewer steps, in both solvers: `failures_and_restarts_2026-12-24.md`. Cheaper
steps, with every log unchanged:

- The grid keeps what every turn used to look for: single candidates, open
  cells, the places of a value, the rules and guarantees in force. Sets of up to
  128 numbers need no memory of their own.
- Rules hear only what concerns them, and one that only passes things on waits
  until it can learn something.
- Matchings keep their lists. A Slitherlink's loop and the places of a path's
  numbers are kept from turn to turn, so a turn looks at what is new.
- All ways along a Futoshiki line and all ways to fill a KenKen cage are handled
  as sets of numbers.
- Reading, checking and telling make no copies, and what nobody reads is not put
  into words.
- Link-time optimisation: a tenth.

The open states of the search wait in a list, since a call for every guess needs
more stack than a web page has: an empty 25 x 25 board takes hundreds of guesses
one within the other, and the file built for the app broke on that.

## Where the first solver was better

- Futoshikis with few numbers: the slowest takes 42 ms instead of 2.
- Sudokus of 25 x 25 with clues missed. Of 60 such boards 16 need more than the
  1,000 steps that the quick search had at first, which is why it may take
  10,000 now. For 7 that is not enough, and then the techniques take longer
  than the app waits. The first solver needed 1.2 seconds at most. The six real
  boards of this size take 0.1 seconds at most when they are read well.
- Empty Hidatos and Numbrixes of 25 x 25, 4 to 13 seconds instead of 0.02.
- Large Kakuros with several solutions
  ([large_kakuros_2026-12-26.md](large_kakuros_2026-12-26.md)).

## Tried and left out

| Idea | Result |
|---|---|
| Sets of two words of fixed size | up to 30% on Sudokus, but the solver would exist twice or be generic over its sets |
| Superfluous guarantees by one sorted list of packed keys | 3 to 4% faster on Sudokus, 5 to 7% slower on larger boards |
| Guarantees chained by their first cell | 4 to 5% on Killers and Kakuros, 2% slower on Sudokus |
| The matching of the path rule only when its walks find nothing more | 1 to 6% slower |
| `--lto full` | as fast as thin, and builds take up to twice as long |
| A profile of real runs (PGO), code for this processor alone | nothing on top of `--lto thin` |
| `wasm-opt` on the app's file | 3 to 4% smaller when packed, the same speed, a slower first board |
| `--opt s` for the app's file | a quarter slower, a sixth smaller |
| The app's file without the log and the techniques | 115 KB smaller when packed; no board here needs them, but a Kakuro with one wrong total then takes over 7 seconds instead of 0.35 |
| Other forms of the search for large Sudokus: starting over, failures weighed, without either | 14 to 17 of the 60 boards over 1,000 steps in every form |
