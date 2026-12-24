# The same deductions in less time — 2026-12-24

Baseline: the tree in which Slitherlink had just got its one rule; candidate: the
same tree with the changes below. Python 3.14.5 (GIL build) on Windows, lowest
priority on a PC that other jobs kept loaded, so CPU time is compared, counted in
the processor's cycles.

Decision: **accept**. Every deduction, its order and its log line stay as they were.

The faster search for naked tuples measured here is not in the repository: on the same day
one matching per group took its place (`exact_rules_2026-12-24.md`). The other changes went on
top of that. There they take all 2,771 puzzles from 55.1 to 34.6 s, with the same steps and
answers. The last nineteen of them, puzzle by puzzle against the version without them: every
eighth puzzle but Slitherlink the app's way 2.36 to 1.17 s (333, least of three rounds), 67
puzzles with all techniques from the start 3.66 to 2.27 s (least of two).

## Whole solves

2,771 puzzles, 2,535 of the scanner's corpus and 236 of `Examples/`, solved through
`gridsolver/web_api.py`: two solutions asked for, 100 quick steps first, at most 60 s
each. One observation a puzzle, one tree after the other:

| Family | Puzzles | Baseline | Candidate |
|---|---:|---:|---:|
| Pandiagonal Latin square | 9 | 250.3 s, 3 not done | 52.8 s |
| Sudoku | 2,192 | 151.1 s | 51.6 s |
| Futoshiki | 59 | 43.4 s | 18.2 s |
| KenKen | 81 | 27.3 s | 13.9 s |
| Slitherlink | 112 | 6.3 s | 6.5 s |
| Kakuro | 45 | 4.4 s | 3.3 s |
| Hidato | 49 | 3.0 s | 2.7 s |
| Killer Sudoku | 83 | 1.4 s | 1.1 s |
| Str8ts, Latin square, Numbrix | 141 | 1.5 s | 1.2 s |
| together | 2,771 | 488.7 s | 151.4 s |

Every answer is the same, both solutions where there are two; the three 13 x 13 boards
that the baseline did not finish take 8.5 to 21.3 s.

The two trees in turn within one run:

| Puzzles | Baseline | Candidate |
|---|---:|---:|
| the 25 slowest but Slitherlink, each to the same search step | 140.0 s | 37.1 s |
| 200 ordinary ones, least of five rounds | 2.12 s | 1.21 s |
| the 112 Slitherlink boards, least of three rounds | 5.64 s | 5.38 s |

With all techniques from the start, as on the command line, least of two rounds:

| Case | Baseline | Candidate |
|---|---:|---:|
| Example `t` | 66.0 s | 21.6 s |
| Example `b` | 1.73 s | 1.14 s |
| Examples `a`, `c`, `d`, `f`, `m`, `s` together | 0.52 s | 0.36 s |
| 4x4 Sudoku with two givens, all 24 solutions | 2.35 s | 1.12 s |
| 6x6 Sudoku with eight givens, 20 solutions | 9.56 s | 3.86 s |
| 5x5 Latin square with five givens, all 48 solutions | 10.93 s | 4.81 s |
| Blank 4x4 Sudoku, all 288 solutions (elapsed, median of three) | 32.9 s | 12.4 s |
| The 37 tests marked slow (elapsed, once) | 431 s | 147 s |

## What changed

Shares are of the time just before the change, on the hard and the ordinary puzzles
of the second table.

| Change | Effect |
|---|---|
| Naked tuples: a choice of candidate sets is given up once it holds more values than any cells can use up; later calls go on at the size the pass has not tried | hard −28%; 13x13: 164 to 1.0 ms a call |
| Rules about differing cells (`watches_candidates = False`) hear only new guarantees whose cells they all contain, and have no turn without one or a newly known cell | hard −16%, ordinary −6% |
| Guarantees: a scan instead of two indexes that every change threw away; only new ones are compared | ordinary −14%, hard −8% |
| Inference chains: the searches from all starts go on at once, a bit for each; only the first useful start is searched in order | hard −11%; 9x9: 11.7 to 3.3 ms a call |
| Plain integers are recognised before asking `numbers.Integral` | ordinary −10% |
| Changes of guarantees are booked once per pass | ordinary −6% |
| Empty rectangles: only where a strong pair starts on the line and two lines take in the whole box | 9x9: 1.1 to 0.4 ms, 13x13: 40 to 0.6 ms |
| Fish of two guarantees: only pairs of covers that two guarantees both reach into | 9x9: 4.7 to 0.9 ms, 13x13: 80 to 12 ms |
| Larger and finned fish: not where every place of the value fits a complete placement, which no fish contradicts | 9x9: 78, 84, 433 and 791 ms to 3 to 6 ms |
| Live rules are numbered, sets of them are bitsets (`RuleIndex`) | no index of all guarantees is built anew when a rule adds one |
| X-, XY- and W-chains share one breadth-first search | XY-chains 9x9: 0.9 to 0.2 ms |
| XY-wings pair the pincers by the value they share | 9x9: 0.5 to 0.04 ms |
| Hidden tuples, almost locked sets, Sue de Coq with bitsets | hidden tuples of four 9x9: 1.5 to 0.6 ms |
| Nishio leaves out cells that a forcing chain has just tried in vain; a forcing net stops when its branches agree on nothing | fewer trials that show nothing new |

Fish, plain integers, numbered rules, the later sizes of hidden tuples, locked sets and
the trials left out were also measured together: hard −27%, ordinary −26%.

## Equivalence

- Logs. Which of several equal deductions comes first depends on the order of hash
  sets, so both trees were copied with every set visited in a fixed order. There the
  logs of 3,274 puzzles are the same line by line, up to 300 lines each, 181,916 in all:
  1,256 of the puzzles above and 2,018 damaged ones with several solutions or none. Most
  techniques act in 38 to 781 of them; a forcing net and a finned fish in one, other fish
  and locked candidates in none, as something before them finds the same.
- Positions. The logs above end after 300 lines and try a technique only if the ones
  before it found nothing. So propagation, trials and every technique by itself were
  also run on positions of real boards after a few guesses and lost candidates: 4,320
  of the final tree, about 35,000 along the way. Log, grid and the order of rules and
  guarantees are the same. Every technique acts there but naked tuples of ten or more
  sets, which no puzzle needed, and Nishio, which acts in the logs.
- Fish on 115,000 small random grids with irregular groups and outdated guarantees,
  42,262 of them with a find: the same.
- The trees as they are, which walk hash sets, gave the same answers on all puzzles
  that the baseline finished, in the same number of search steps but for three, one or
  two apart: of equal chains, wings, fish and locked sets another one can come first.
  The words of each kind of log line are the same.
- `scripts/benchmark_exact_cages.py`: the same solutions, root deductions and number of
  branches in its five cases.
- New tests compare the searches with plain enumeration (`tests/test_technique_searches.py`,
  `tests/test_fish.py`) and hold what the shortcuts rely on (`tests/test_trial_shortcuts.py`,
  `tests/test_solver_propagation.py`, `tests/test_aic_extra_visibility.py`).

## Tried and left out

- Naked tuples by a matching per group before the search: slower on 9x9.
- Complete placements in front of every technique about one value: they cost 1.4 ms a
  state on 9x9, more than locked candidates, skyscrapers and empty rectangles now take
  together.
- A cache of the bit lists of recent bitsets: −4% on hard puzzles, −1% on ordinary
  ones, for tens of thousands of entries kept.
- Retired and new guarantees in two separate batches: the sets then came out in another
  order, and 50 of 200 ordinary puzzles took other steps.
- Built-in rules made without the sandbox for foreign ones, and the trail's marks read
  directly: −1.4% together.
- The covers of fish looked up by the first cell of a guarantee: −1% on hard puzzles.
