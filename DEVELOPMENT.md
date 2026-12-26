# Development notes

Why the solver is as it is, and how it is checked, built and released. What each of its files does stands in
[blood/README.md](blood/README.md), and how a rule or a technique works in the comments of its file.

| Folder | What is in it |
|---|---|
| `blood/` | the solver with its command line and tests, what it is known to do (`known/`), and its file for the phone app, `solver.wasm` |
| `web/` | the phone app, with documents of its own |
| `scripts/` | the app's browser suites and the build of its site |
| `tests/` | tests of the repository itself, in Node: the workflows, the site's build, the app's solver file |
| `corpus/` | the tools that make the test pictures, in Python, and the benchmarks that read these, in Node |
| `Examples/` | puzzles, each of which the tests solve |
| `benchmarks/` | records of what was measured |

## How a puzzle is solved

1. A text, a file or JSON becomes a `Puzzle` (`puzzle.blood`): what never changes, and the grid to start from. A solve works
   on a copy of that grid.
2. `settle` applies the rules until they say nothing new (`propagate.blood`). Then it tries the techniques in turn
   (`techniques.blood`). The first one that finds something ends the round, and the rules have their turn again.
3. If cells are still open the search guesses (`search.blood`): a value for a cell, or a place for a value that has to be in
   one of a few. When all below a guess is searched, the guess is struck out and deduction goes on from there.
4. `check.blood` holds every solution against the rules before it is told, by definitions of its own.

With `--processes` the first guesses are shared out among threads. Their results count in the order of the guesses, so what
comes out does not depend on timing. With a limit the threads can come to other solutions than a search without them, but to the
same ones every time.

## Which techniques a family uses

Every family has a `Profile` (`puzzle.blood`), set where the puzzle is made (`squares.blood`, `boards.blood`):

| Profile | Families | Techniques |
|---|---|---|
| `Full` | Sudoku, Killer Sudoku, Futoshiki, KenKen, Latin and diagonal Latin squares | all |
| `Generic` | Kakuro, pandiagonal Latin squares | those that need no houses of a square board |
| `RulesOnly` | Hidato, Numbrix, Slitherlink, Str8ts | none: the rules, and a search that weighs failed guesses |
| `Tuples` | none; the quick search | naked tuples |

These are measured choices. An expert Numbrix of the examples took four times as long with `Generic` and came to the same
solution. In Hidatos the rule about the path left nothing for the generic techniques to find. Kakuros still gain from them,
since their runs overlap. For another profile, show on whole solves of the family that it is faster and gives the same solutions.

## The quick search

`solve` with `quick_steps` first searches by the rules and naked tuples alone, for at most so many steps. A step is one run of
`settle`: at the start, after a guess, and after a guess was struck out. If the search ends within them, that is the answer,
complete and checked. If not, the family's own profile starts from the beginning. The command line does without it. The app's
interface, `answer.blood`, allows 10,000 steps (`QUICK_STEPS`).

It is there for photographs in which a clue was missed. Such a board mostly has several solutions, and no technique can decide
between them, however long it looks: a Sudoku with 28 clues of which one was missed took the app 15 seconds, and then 0.06
([record](benchmarks/quick_search_2026-12-22.md)). Of the 3,801 boards of the scanner's corpus that get this search, whole or
with clues missed or misread, the hardest takes 525 steps. Large ones can take thousands: of 60 Sudokus of 25 x 25 with part of
their clues 16 took more than 1,000 and 7 more than 10,000, and there the techniques take minutes.

## The rules of the families

**Hidato and Numbrix.** Every number occurs once, and one rule knows the path (`paths.blood`). Two known numbers must be near
enough to each other, in a Numbrix also by the colours of a chessboard. A number between two others needs two different
neighbours that can hold them. Between known numbers only cells on some way of the right length count. And a matching finds the
cells that the numbers cannot share out, such as a region that the gaps around it cannot fill. If blocked cells split a Hidato
into regions, no path visits all, and the puzzle gets a rule that says so.

**Kakuro.** Each run has different digits with the right sum. Runs that cross each other, directly or through others, add up the
same cells across as down. If these totals differ there is no solution, which `boards.blood` notices when the puzzle is made; a
search would take very long to find it out.

**Futoshiki.** A row or column with a sign has a rule for the whole line, up to 9 cells (`signs.blood`). It goes along the line
and remembers which values can be taken by then, and so keeps exactly the values with which the line can be filled. The rules
for different values and for single signs, each alone, see less. A longer line has too many sets of taken values.

**KenKen.** A cage has the rule of its operator, which looks at one cell against the target, and one that lists every way to
fill the cage (`cage_ways.blood`). A cage with more than 3,000 ways has the first only.

**Pandiagonal Latin squares** up to 13 x 13. The cells of one value stand like queens on a board whose edges are glued together,
and there are few ways to place them: 88 on 11 x 11, 4,524 on 13 x 13, none where 2 or 3 divides the size. The rule keeps those
that still fit (`pandiagonal.blood`). On 17 x 17 there are 140,692, too many to list.

**Slitherlink** has one rule for the clues, the corners and the loop together (`loops.blood`). The loop has an inside and an
outside, and an edge is part of it exactly when the areas beside the edge are on different sides. So the rule keeps groups of
areas whose sides are known relative to each other. What a clue says passes that way through places where no edge is known yet,
which rules that count edges cannot do. Two things remain: while the loop has several pieces, none of them may close; and the
inside hangs together, without which a board cut in two by a wall of zeros was searched to the end.

## How a text is recognised

A file ending means nothing. `is_csp_rules` in `solve_form.blood` decides:

1. Blank lines and comments (`;`, and `#` at the start of a line) do not count.
2. If the first line that says something begins with `(solve` or `(solve-tatham`, the text is a CSP-Rules form.
3. Otherwise it is one if there is no `::` outside comments and a form comes further on. Header lines may stand before it, such
   as `Mellon rating = 2` in Mebane's Slitherlinks.
4. All else is `Class::values`.

A text with a `::` is never searched for forms: files of that kind often go on to tell how they were solved, and that has
`(solve ...)` in it.

What is malformed is an error, with exit status 2. A puzzle that is well-formed but impossible, such as a Kakuro whose totals
do not match or a Hidato in two regions, has no solution, with exit status 1.

## Decisions and their reasons

**The open states of the search wait in a list** (`explore` in `search.blood`), although a function that calls itself would be
shorter. A large board with few clues takes hundreds of guesses one within the other, a Slitherlink of 32 x 32 without any a
thousand, and every call takes stack. The program on a PC has enough of that, but a web page has 1 MB: the app's file broke on
an empty board of 25 x 25. `blood test` cannot notice that. `web/tests/solver-worker.test.js` can: it gives the app's own file
the largest boards without a clue.

**A trial works on a copy of the grid** (`Grid.trial`, `Grid.resume` in `grid.blood`). Sets of numbers below 128 need no memory
of their own, so a copy is cheap. What outgrows everything else are the rules and guarantees that have done their work, so the
copy borrows these and gives them back. What a failed trial has shown, where contradictions came up and guesses failed, outlasts
it. The price is memory: a copy for every guess that the search is within.

**No technique may conclude anything from retired rules and guarantees.** Which ones have been retired depends on the order of
the work. The ledger only knows them so that none comes back. `house_sums` asks whether a house once had to hold every value,
which is so from the start or never.

**Only techniques that need a value to occur in a group may insist on full houses.** Cages are small groups of different cells.
Locked candidates and the skyscraper argue that a value must be somewhere in a house, so they take `Grid.houses`. Fish and naked
tuples only need a group to hold a value at most once, so they take all of `Grid.groups`, cages too. With houses alone they
would lose deductions without a word.

**A guess has few outcomes, or is one that failed before.** The search takes the cell with the fewest values or the value with
the fewest places, and among equals the one where most guesses have failed. In paths, loops, Str8ts and Kakuro
(`Puzzle.learns`) failures make up for options: what counts is options / (16 + failures), so that 16 failures are worth half of
the options. In squares that gains nothing on real boards and makes hard ones harder
([record](benchmarks/failures_and_restarts_2026-12-24.md)). The counts choose the order of the guesses and nothing else, but
which solutions a limited search finds depends on that order. The rule of a Slitherlink, which is alone in its grid, also counts
where a contradiction showed (`Grid.blame`). Where there are several rules this spared hardly any steps, since it is only their
order that decides which of them meets a contradiction first ([record](benchmarks/exact_rules_2026-12-24.md)).

**A guess that is done is struck out.** No other solution has it. So the last value needs no trial, no solution comes up twice,
and a value can be guessed even where two of its places could hold it. Only the first guesses of threads are alternatives side
by side. If they look for a limited number of solutions, the places of the value have to lie in one group: elsewhere a solution
would count twice.

**A search in which many guesses fail starts over**, in the same puzzles and only for a limited number of solutions: after 100
failed guesses, then after 200 more, 400 more and so on. The first guesses are made when nothing is known yet about where
guesses fail, and all others hang on them. The counts, the solutions and what was struck out before the first guess are kept.

**A trial only deduces.** Below a guess, and in the branches of a forcing chain, the techniques that try values out themselves
have no turn, nor have the larger fish and hidden tuples, which found nothing there on 2,659 boards.

**No technique asks twice what has just found nothing.** All techniques of a round see the same state. The grid remembers among
which guarantees hidden tuples have been looked for (`Grid.sought`), and a round what its trials have come to (`Ends` in
`trials.blood`): a value that holds at the end of a trial without a contradiction need not be tried itself.

**If every value of a cell leads to a contradiction there is no solution.** Rules only take candidates away, so that cannot be
undone.

What was tried and left out is in [TODO.md](TODO.md) and at the end of the records in [benchmarks/](benchmarks/README.md).

## What a change has to show

- A wrong number of solutions is a fault of the solver, never of the test. Every puzzle in `Examples/` has exactly one.
- No puzzle is left out because it is slow. The one board that would take a test too long goes to the finished program in CI.
- A change for speed leaves every answer as it is. It is measured on whole solves, since a gain in one function can cost more
  elsewhere. What was measured, and what was tried in vain, goes into a record in `benchmarks/`.
- A change of what the solver answers, logs or prints shows in `blood/known/`: `blood test` fails, and if the change is meant,
  the files are [written anew](blood/known/README.md), so that the pull request shows what it does.
- Two versions can be compared on puzzles from elsewhere with the program `trace` ([how](blood/README.md#tests)).

## The checks on GitHub

`CI` runs on every pull request and push but those of documents alone, and once a week, since GitHub changes its images:

- **Blood**, on Linux and Windows: `blood check`, `blood lint` and `blood test`, and the finished program, which is used outside
  the checkout. Linux builds the app's solver again; `blood/solver.wasm` has to be the file that comes out.
- **Corpus tools**, on Linux and Windows: the lint and the tests of the Python tools in `corpus/`, with exactly the packages of
  `corpus/requirements.txt`.
- The repository's own tests in Node, `tests/*.test.mjs`. "Browser branch tests" runs them too, on every pull request, because
  some of them test what decides whether the jobs of the other workflows run.

`CI result` is the check to require. What the phone app's workflows do is told in [web/TESTING.md](web/TESTING.md).

`package.json` and `package-lock.json` pin the npm packages: what the phone app ships (tesseract.js, its core and the English
model), and Playwright for the browser suites. `npm ci --ignore-scripts` installs exactly those versions, checks each package
against its SHA-512 in the lock file and runs none of their scripts. Dependabot proposes newer releases every week, also for
`corpus/requirements.txt`, apart from those that `.github/dependabot.yml` lists as put off, with the reason. By hand,
`npm install --ignore-scripts --save-exact NAME@VERSION` changes both files. A change of either runs every browser suite. A new
Playwright needs its image in the five scanner jobs too, which Dependabot does not raise: `tests/workflows.test.mjs` fails until
they agree.

## Building and releasing

**The version of Blood** stands in `blood/package.blood` and, with the checksums of its files, in
`.github/actions/setup-blood/action.yml`; a test compares the two. Dependabot does not know it. To raise it, change both and
the documents that name it, take the app's file that CI then builds, and see whether the licence texts in
`third_party/licenses/blood/` have changed. Blood is young, so read first what a release changes. 0.0.21 can reuse outdated code
after an edit; `BLOOD_QUERY_V2_COLD=1` makes it start from scratch, and the app's file is always built that way.

**The app's file**, `blood/solver.wasm`, is always the one that CI's job on Linux has built, because another system's LLVM makes
a slightly different one. If a change of the solver's sources changes it, that job fails and uploads its own (`solver-Linux`),
which goes into the pull request. `blood/web.blood` has the command. With the new file the browser suites run, and the merge
publishes the app.

**A release** is made by a tag such as `v1.0.0` (`.github/workflows/programs.yml`): raise `VERSION` in `blood/main.blood`, then
push an annotated tag whose message is the text of the release, from its third line on. Every program is built, tried on a
machine of its kind and compared with the others before anything is published. The licence texts go into the archives, since
parts of Blood's library are compiled into the programs.
