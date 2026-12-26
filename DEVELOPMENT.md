# Development Notes

## Runtime baseline

GridPuzzle targets **Python 3.14 and newer**. Python 3.14 is the tested minimum; compatibility branches, CI jobs, dependency pins, and syntax constraints for older releases should not be added unless the support policy changes explicitly. Do not add an artificial upper bound for future Python releases.

The Hidato, Kakuro, Numbrix, and Slitherlink corpora under `Examples/` are active runtime inputs. They must remain in the repository and are exercised through isolated scheduled corpus jobs.

## Architecture

### Solver pipeline

```text
solve(grid)
  → clone once at the public API boundary     # caller-owned grid stays unchanged
  → _solve_full(working_grid)
    → AtomicSolver.solve_atomic()             # constraint propagation loop
      → _update_step()                        # rules + guarantees to a fixpoint
      → _solve_power_actions()                # profile-selected deductions
    → if NONE: guess the value of a cell or the place of a value,
       first where contradictions came up or guesses failed,
       using nested trail_mark()/trail_undo() scopes;
       strike the guess out when it is done, and deduce again
```

Top-level process-pool branches are independent copied/pickled grids. Within a process, Nishio, forcing chains, forcing nets, and backtracking reuse one mutable grid through transactional trail scopes. Backtracking drives an explicit stack of suspended generators, one for each level of guesses, without consuming Python call frames; closing the stack unwinds every trial in LIFO order.

### The solver in Blood

`blood/` is a complete second version of this solver, in another language, that does the same in the same order and logs it in the same words. A change of a rule, a technique, their order, the choice of guesses or a log line belongs in both. `blood/compare/` holds the two against each other: complete logs, single techniques and rules, reading, answers and the command line. CI checks, lints and tests it on Linux and Windows and uses its command line, but does not compare the two. Run the comparison after such a change; `blood/README.md` says how. What the solver answers, logs and prints is also written down, in `blood/known/`, and `blood test` fails when that changes: a change that is meant writes these files anew ([how](blood/known/README.md)), and the pull request shows what it changes. Python walks sets, so which of several equal deductions it finds first is left to chance; the comparison uses a copy with a fixed order (`blood/compare/ordered.py`).

### Technique profiles

Every grid class declares a `TechniqueProfile`:

- `FULL` runs the complete house/geometry hierarchy: locked candidates, skyscrapers, empty rectangles, wings, chains, ALS, Sue de Coq, fish, AIC, contradiction techniques, and backtracking.
- `GENERIC` retains deductions that depend only on declared rules and guarantees: rule helpers, tuple reasoning, forcing chains, Nishio, forcing nets, and backtracking. It excludes Sudoku-specific geometric patterns.
- `TUPLES` performs rule/guarantee propagation, naked tuples and ordinary branching. It is the quick search's profile (below); no family declares it.
- `RULES_ONLY` performs rule/guarantee propagation without the expensive generic power tier, and leaves the rest to a search that weighs failed guesses and starts over (below).

The measured defaults are:

| Family | Profile |
|---|---|
| Sudoku, Killer Sudoku, Futoshiki, KenKen, Latin and diagonal Latin squares | `FULL` |
| Kakuro, pandiagonal Latin squares | `GENERIC` |
| Hidato, Numbrix, Slitherlink | `RULES_ONLY` |
| Str8ts | `RULES_ONLY` |

The path choices are evidence-based. On the retained Parade expert Numbrix, `GENERIC` produced the same deterministic solution but took roughly four times as long as `RULES_ONLY`. On the retained Hidato corpus, the complete path rule plus pre-seeded value-presence guarantees made the generic tuple and contradiction tier redundant; `RULES_ONLY` preserved exact solutions and removed the two former path timeouts. Kakuro remains `GENERIC` because its overlapping sum/all-different runs still benefit from generic deductions.

Str8ts declares `RULES_ONLY` in `gridsolver/grid_classes/str8ts.py`; it is reached only through the browser data contract, where a solve is capped at two solutions. Do not infer technique applicability from the compact one-row storage layout. Add or change a profile only after independent solution equivalence and family-specific benchmarks.

### The quick search

`solve(..., quick_steps=n)` first searches by the puzzle's rules and naked tuples alone (`TUPLES`), for at most `n` search steps; one step is one propagation pass: at the root, after a guess, or after a guess was struck out. A search that ends within them is the answer: complete, and validated like any other. Otherwise the family's own profile starts over. The option is off by default, so the command line and the library solve as the table above says. `gridsolver/web_api.py`, the Python side of the phone app's data contract, sets it to 10,000 (`QUICK_STEPS`).

It is there for readings that missed a clue. Such a board usually has several solutions, and no technique can choose between them, however long it looks: a 28-clue Sudoku with one clue missed took the app 15 seconds, then 0.06 (`benchmarks/quick_search_2026-12-22.md`). The app ran this solver until December 2026; it now runs the one in `blood/`, which searches the same way. The 3,801 boards of the scanner corpus that get this search, whole or with one or three clues missed or one misread, all end within 1,000 steps; 9 of them need more than 100 and the hardest, a 9 × 9 Futoshiki without any number, 525, which take 4 seconds. Large boards take more: an empty square of 25 × 25 up to 600, all of them right guesses, and of 60 Sudokus of that size with part of their clues 16 took more than 1,000 and 7 more than 10,000. The techniques would not help there, since they take minutes. In Sudokus 1,000 steps cost about 1 second at 9 × 9, 2 at 16 × 16 and 10 at 25 × 25.

### Compact keyed grids

`CompactGrid` stores only real puzzle variables and maps each solver cell to a stable domain key:

- Hidato/Numbrix keys are board coordinates.
- Kakuro keys are white-cell coordinates.
- Slitherlink keys are horizontal or vertical edge identifiers.

`values_by_key()` decodes a returned `ImmutableGrid`, and each family implements `format_solution()` for geometry-aware output. Subclasses must copy immutable geometry and detach mutable metadata through `_copy_extra_state_to()`.

### New family rule models

**Hidato and Numbrix** share `ConsecutiveAdjacencyRule`. A separate whole-grid `ElementsAtMostOnce` rule and one pre-seeded presence `Guarantee` per value form the permutation model, preserving independent propagation and final validation. The path rule performs:

- immediate predecessor/successor support checks: an interior value needs two distinct neighbours offering its predecessor and successor;
- fixed-clue graph-distance filtering;
- bipartite parity filtering for orthogonal Numbrix;
- layered forward/backward support pruning between fixed clues and endpoint layers, computed on per-value cell bitsets;
- all-different filtering by bipartite matching (Régin, `rules/matching.py`): a value stays at a cell only if some perfect matching of values to cells uses that pair, which catches the pigeonhole dead ends the layered walks miss, such as a region of free cells that the gaps reaching it cannot fill;
- complete-path validation after all cells are known.

Hidato supplies orthogonal plus diagonal adjacency and permits blocked cells. Numbrix supplies orthogonal adjacency and rejects blocked cells. Blocked cells can split a Hidato board into separate regions that no single path visits; the grid then gets an `UnsatisfiableRule` naming the region count instead of the path rule, which still rejects a disconnected graph given to it directly.

**Kakuro** uses the existing `SumAndElementsAtMostOnce` rule. The grid constructor validates that runs are straight, contiguous, maximal between black cells or board edges, arithmetically feasible with distinct digits, and that every white cell belongs to exactly one horizontal and one vertical run. It also adds an `UnsatisfiableRule` for every connected group of runs whose across totals differ from its down totals: both totals count the same cells, so such a puzzle has no solution, and it now reports that at the first propagation instead of after an exhaustive search.

**Futoshiki** has a `LineRule` for each row and column with an inequality sign, up to 9 x 9. It fills the line cell by cell and remembers only which values are taken and, where a sign follows, the last one: then it goes back over the values that lead to a full line and drops the others. This is exact for the line, where `ElementsAtMostOnce` and `IneqRule` see its different values and one sign apart. A longer line has too many sets of taken values.

**KenKen** gives every cage two rules: the one of its operator (`SumRule`, `ProdRule`, `DiffRule`, `DivRule`), which looks at one cell against the target, and a `CageRule`, which lists every way to fill the cage and keeps the values that some way still uses. The list also says which values are certain to be in the cage. A cage with more than 3,000 ways has only its operator's rule.

**Pandiagonal Latin squares** up to 13 x 13 have a `PlacementsRule`. The cells of one value are a solution of the queens problem on a torus, and there are few of these: 4,524 for 13 x 13, 88 for 11 x 11, none where 2 or 3 divides the size. The rule keeps those that still fit and takes the value from the cells none of them uses. For 17 x 17 there are 140,692, too many to list.

**Slitherlink** has one rule, `BoardLoopRule` (`gridsolver/rules/loop.py`), for clues, corners and the loop together. The loop has an inside and an outside, and it uses a line exactly when the areas beside the line are on different sides. The rule keeps groups of areas whose sides are known relative to each other; the space around the board is one of the areas. It adds what each clue and each crossing says about the areas around it until nothing new follows, and reads the lines off. This way a deduction passes through places where no line is known yet, which rules that count lines cannot do. Two things remain:

- while the loop has several pieces, a line that would close one of them is off;
- the inside hangs together, so every line of the loop touches the same part of the areas that are not known to be outside; the lines beyond that part are off. Without this a board cut in two by a wall of zeros was searched to the end.

`tests/test_loop_rule.py` holds every deduction to a list of all loops of small boards. `AllowedValueCountRule` and `SingleLoopRule` in `gridsolver/rules/topology.py`, which modelled Slitherlink until December 2026, are used by no grid class now.

### File loading

`create_from_file()` supports both historical class-prefixed files and retained CSP-Rules solve forms; `create_from_str()` (`gridpuzzle --str`) detects the format the same way.

Format detection is deliberately conservative:

1. Ignore blank lines, `;` comments and `#` comment lines.
2. If the first meaningful line begins with `solve` or `solve-tatham` inside an opening parenthesis, route the text to the CSP-Rules parser.
3. Otherwise, if no `::` appears outside comments, the text cannot be class-prefixed: route it to the CSP-Rules parser when it holds a solve form outside comments and quoted strings. Header lines may then precede the form, as the Mebane Slitherlink files' uncommented `Mellon rating = N` line does, and the parser reads the first solve form, as the corpus runner does.
4. Otherwise preserve the historical `<Class>::<payload>` path. A text with neither a `::` nor a solve form, such as a bare value string, ends there with its "no :: class separator" error.

Never detect format from a `.clp` suffix, and never search the complete text when a `::` appears outside comments: historical class-prefixed files often contain appended solver transcripts with later `(solve ...)` text. `tests/test_cli_and_loading.py` loads every shipped example through this route and checks that each CSP-Rules example gives the grid the corpus runner reads.

### Key design decisions

**The public solve API is non-mutating.**
`solve(grid)` creates one working clone before solving. The caller's givens, candidates, rules, guarantees, fill state, and caches are not used as mutable search state.

**Speculative work uses reversible trails.**
Candidate sets are `TrailedSet` objects that snapshot once per nested frame. Known assignments, rule/guarantee transitions, parent cache dictionaries, and fish dirty fingerprints are restored by `trail_undo()`. The event-driven propagation queue is part of the same frame state, so sibling branches cannot inherit consumed or branch-only work. Every speculative scope must undo in `finally`. See `TRAIL_DESIGN.md` for the invariants and test coverage.

**The search guesses where contradictions came up.**
A rule that finds a contradiction can name the cells where it shows: `InvalidGrid(cells=...)`. `apply_rules` counts them per cell in `Grid.trouble`, undoing a trial keeps the count, and guesses prefer cells with a high count, as the next paragraphs tell. A search that keeps failing for one reason so turns to that reason: the 112 Slitherlinks of a collection take 3,358 steps with the count, and seven of them do not end within 3,000 steps each without it (`benchmarks/slitherlink_one_rule_2026-12-24.md`). Counting the guessed cell instead of the cells of the contradiction took three times as many steps. Only `BoardLoopRule` names cells; a Slitherlink starts with the number of clues beside each line. The count chooses the order of the guesses and nothing else. It must be the same on every run, because a capped answer depends on it, so a grid does not count once it holds an extension rule with its own hash: such a hash can put the rules in another order on every run, and so change which rule meets a contradiction first.

**Basic propagation is event-driven.**
Candidate and known-value changes mark their cells dirty. An index of the live rules by cell and a scan of the live guarantees then find what touches those cells; newly registered rules and guarantees are queued explicitly. Guarantee additions also wake only guarantee-consuming rules that can contain them. The first pass after a clone still schedules every live constraint, and structural changes invalidate the index.

**Rules that only pass things on are skipped without news.**
At-most-once and inequality rules turn known values and guarantees into eliminations and never look at the other candidates; they declare `watches_candidates = False`. After its first turn such a rule gets only the guarantees that came since and whose cells it all contains, and it has no turn at all without one of those or a newly known cell. Which rules are due, and in what order, is unchanged: a guarantee that one rule adds still reaches the later ones of the same pass. The flag is not inherited, so a subclass that looks at candidates gets every turn. For the same reason guarantees are compared with each other only when one of the two is new.

**The advanced power actions share one candidate topology snapshot.**
At a stalled `FULL` state, full houses, peer bitmasks, and per-value candidate locations are built once at the top of the power-action pass and consumed by locked candidate, skyscraper, empty rectangle, ALS-XZ, ALS-XY-Wing (via the derived ALS analysis), and AIC. Any action hit ends that pass, so a changed state always rebuilds the snapshot and no consumer ever observes stale bitsets.

Per-value candidate locations come from a lazy dirty-cell index. The index is absent until a real topology consumer first requests it. Once active, candidate mutations mark only their cell; the next topology request updates masks for the changed cells and coalesces repeated mutations. A speculative branch copies the derived index only on its first synchronization, while trail rollback restores the exact parent references and dirty state. Explicit grid clones start with the index inactive because it is derived data.

**A pass does not try again what has just found nothing.**
The first hit ends a pass, so all its techniques see the same state, and later ones rely on the earlier: the calls for more hidden tuples start at the sizes not tried yet, and Nishio leaves out the small cells, whose values have all survived a forcing chain. Whoever changes the order in `AtomicSolver` has to check these starting points. Fish have their own memory, a fingerprint of the guarantees and covers per value.

**Rules are immutable and shared across explicit clones.**
`Grid.deepcopy()` shallow-copies rule and guarantee sets but shares `Rule` objects. Rule cells are immutable tuples, and hashing or registration freezes all existing instance fields; attempts to alter cells, targets, or dimensions then fail. Registration also rejects rules for another shape or value domain. Deterministic `@cached_property` values may still be populated after freezing. Rule and guarantee batches are fully validated before the first live-set mutation.

**A trial only deduces.**
In the branch of a forcing chain and below a guess, `AtomicSolver` uses the grid's profile without the techniques that try values themselves (forcing chains, Nishio, forcing nets) and without the largest fish and hidden tuples, which found nothing there on 2,659 boards. So they run only until the first guess, and not again when that is struck out or the search starts over. A `ContextVar`-backed flag marks forcing chains without leaking state between concurrent solves; a guess shows in the solver's steps.

**A guess has few outcomes, or is one that failed before.**
It is a value for a cell or a place for a value, where the number of candidates, or of places, is smallest, and of equal ones where most guesses have failed. `Grid.trouble` counts the failures of each cell, `Grid.failures` those of each value in each cell, and no rollback undoes them. Of cells that are equal in this too the one with the most candidates to take from its peers comes first, of values the one whose places have the most candidates. Paths, loops and Str8ts have no techniques (`RULES_ONLY`) and leave more to the search. There, and in Kakuro (`Grid.learns`), failures make up for options: what counts is the number of options divided by 16 plus the number of failures, so 16 failures are worth half of the options. In squares that gains nothing on real boards and makes hard ones harder (`benchmarks/failures_and_restarts_2026-12-24.md`). Real Kakuros take the same steps either way, but of 140 random ones of up to 25 × 25, most of them with several solutions, 9 instead of 29 are not done after 10,000 steps (`benchmarks/large_kakuros_2026-12-26.md`). In a Slitherlink every open line has two candidates. There `Grid.trouble` also has the contradictions of the loop rule, which is the only rule of its grid, while elsewhere it would depend on the order of the rules which of them fails first. And `Slitherlink.branch_weights` adds how much a line tells: the size of the smaller of the two groups of areas beside it, which learn at once on which side they are.

**A guess that is done is struck out.**
When all below a guess is searched, no other solution has it. So the level takes the candidate out, deduces again and chooses its next guess anew. The last candidate then needs no trial, no solution comes up twice, and a value can be guessed even where two of its places could hold it. Only the first guesses of a parallel search are alternatives side by side. If that is a search for a limited number of solutions, it takes a value only if its places lie in one group of different cells: elsewhere a solution would count twice.

**A search in which many guesses fail starts over.**
The first guesses are made when nothing is known yet about where guesses fail, and all others depend on them. So in the same puzzles a search for a limited number of solutions starts over after 100 failed guesses, then after 200 more, 400 more and so on. It keeps the counts of failures, the solutions, and what it has struck out before its first guess. Paths with few numbers need this most: of 260 random Hidatos 27 were not done in 20 seconds each, now 2 are not (`benchmarks/failures_and_restarts_2026-12-24.md`).

**All-invalid in forcing chain raises `InvalidGrid`.**
If all candidates of a cell lead to contradictions through the constraint engine, the grid is truly invalid. Propagation only removes candidates, so an empty candidate set is irreversible. `AtomicSolver` also treats an explicit `InvalidGrid` exception as authoritative even when a custom rule does not mutate candidates before raising.

**Only techniques that need a value to appear in a group may restrict themselves to full-size groups.**
KenKen and Killer Sudoku cages create small `ElementsAtMostOnce` groups. Locked candidates and skyscraper reason that a value must occur somewhere in a house, which holds only for full all-different houses, so they read `topology.houses`. Fish covers and naked tuples only need each group to hold a value at most once, so they read every group in `unique_rule_cells`, cages included; restricting them to full-size groups would silently drop valid eliminations.

## Correctness history

**SumRule maximum bound:** the correct upper bound is `remaining_sum - remaining_unknowns + 1`, because every other unknown is at least 1. The bound applies only to unknown cells.

**ProdRule known cells:** candidate pruning must not process already known cage cells.

**Trial propagation fixpoint:** Nishio and forcing-net trials must repeat after candidate-only or structural progress, not only after a newly known value.

**Exact KenKen division:** `DivRule` uses multiplication and `divmod`; floating-point quotient comparisons are unsound beyond `2**53`.

**XY-chain cache integrity:** advanced techniques must not mutate cached structural sets. Build detached filtered views when temporary pruning is required.

**Extension validation:** subclasses of a built-in rule must satisfy both the nearest built-in closed form and their own `apply()` fallback. An `isinstance` closed-form shortcut alone can skip subclass semantics.

Extension output validation uses an explicit depth-first stack and a shared
4096-item budget. Cycles are detected along the current ancestor path only;
a shared child is validated again with each sibling's inherited guarantees.
Valid chains within the budget must not depend on Python's recursion limit.
Detached state is checked after lazy output iteration and guarantee metadata
normalization, and parent state is rechecked after the complete child traversal.
An empty iterator or a child metadata hook must not invalidate a state after
its last compatibility check.

**Given/candidate consistency:** a nonempty candidate set that excludes an
existing given is a contradiction. Basic propagation also narrows expanded
candidate sets back to their givens before selecting a branch.

## Logging and concurrency

Importing the solver does not initialize Colorama, mutate stdout, or reconfigure the root logger. Terminal configuration is explicit through `set_colouring`.

Solver output goes to loggers under the `gridsolver` namespace, and the library never sets their level. A message's detail level decides whether a solve renders it at all; its standard level decides whether the application's configuration admits it: detail 0 is INFO and every deeper detail DEBUG. `solver.QUIET` mutes a solve regardless of handlers, and `-1` still means every detail, so code that means "quiet" must pass `QUIET`. README's Logging section is the user-facing description.

Verbosity, rendered-grid buffers, output thresholds, forcing-chain recursion state, and optional technique statistics are context-local. Concurrent solves do not overwrite one another's diagnostic state.

- Windows terminal / Colorama mode uses `just_fix_windows_console()`.
- Rich terminal mode wraps byte-buffered stdout as UTF-8 when needed.
- Jupyter mode uses `Console(force_jupyter=True)`.

## Performance policy

- Per-technique diagnostics are opt-in through `collect_power_stats()`.
- Guarantee propagation and rule watching are incremental.
- Fish fingerprints and cache changes are transactional.
- `Grid.deepcopy()` is reserved for API isolation and worker seeds; recursive search uses trails.
- Structural caches use copy-on-invalidate inside trails.
- Every optimization must preserve exact deterministic solution sets and be measured with the complete selected technique profile.
- A microbenchmark win is insufficient if the ordinary solver regresses. Rejected experiments and their measurements belong under `benchmarks/`.

The first eager-global per-value candidate-mask design was rejected: it made topology construction faster but added approximately 2% geometric-mean cost to measured full solves and roughly doubled mutation/rollback cost. The accepted lazy dirty-cell design is recorded in `benchmarks/lazy_candidate_index_2026-08-10.md`. It reduced unchanged topology builds by 51.28% and dirty-cell topology/rollback rounds by 64.61%. Cold pre-activation mutations changed by +0.38%; the full-solver geometric mean changed by +0.36%, with a worst measured case of +1.62%. Every comparison used the complete technique hierarchy and exact deterministic solution fingerprints.

## Validation policy

The default workflow:

- installs from `pyproject.toml` and runs `pip check`;
- builds a wheel, installs it into a fresh virtual environment outside the
  checkout, and checks imports, the console command, a small solve, and a
  bundled example with PYTHONPATH/PYTHONHOME removed;
- compiles production, test, corpus-tool, and example sources;
- runs under Python development mode (`-X dev`);
- discovers every non-`slow` test on Linux and Windows, so new regression files cannot be silently omitted from a hand-maintained manifest;
- runs representative end-to-end examples as part of that bounded discovery;
- runs the same guarantee metadata guard on both platforms through normal test collection.
- checks, lints and tests the solver in Blood on Linux and Windows, with the
  compiler that `blood/package.blood` names, solves puzzles with its command
  line outside the checkout, and builds the app's solver again on Linux: the
  file in the repository must be the one its sources make.
- lints and tests the corpus tools in `corpus/` on Linux and Windows, with
  exactly the packages of `corpus/requirements.txt`, which Dependabot raises.
  They share nothing with the Python solver: the app's own files check their
  puzzles, in Node.
- runs the repository's own tests in Node, `tests/*.test.mjs`, on Linux and
  Windows. "Browser branch tests" runs them too, on every pull request, because
  some of them test what decides whether the jobs of this workflow run.

Corpus modules that are intentionally excluded from every push carry the
`slow` marker at module scope and are selected explicitly by extended CI. A
forward-compatibility workflow, weekly, on demand and on pull requests that
change Python code, additionally runs the bounded suite on free-threaded
Python 3.14, with the GIL required off, on Python 3.15 and on the Python 3.16
prerelease, with warnings treated as errors. That begins after the installation,
since pip's own deprecated calls are not this project's.

A forward-compatibility leg tests a CPython before its final release by
allowing prereleases, and says so in its label ("Python 3.16 prerelease").
setup-python installs the final release instead once there is one, so a leg
allows prereleases exactly when its version is missing from `FINAL_RELEASES`
in `scripts/check_runtime_pins.py`, the record of the CPython feature
releases that have a final release. `tests/test_workflows.py` checks every
leg's label and that rule on every pull request.

`package.json` and `package-lock.json` pin the npm packages: what the phone app
ships (tesseract.js, its core and the English model), and Playwright for the
browser suites. `npm ci --ignore-scripts` installs exactly those versions,
checks each package against its SHA-512 in the lock file and runs none of their
scripts. Dependabot proposes newer releases every week, apart from those that
`.github/dependabot.yml` lists as put off, with the reason. By hand,
`npm install --ignore-scripts --save-exact NAME@VERSION` changes both files. A
change of either runs every browser suite. A new Playwright needs its image in
the five scanner jobs too, which Dependabot does not raise:
`tests/workflows.test.mjs` fails until they agree.

The weekly "Runtime pins" workflow holds the forward-compatibility legs against
the releases of CPython, with `scripts/check_runtime_pins.py` (which runs
locally too; `tests/test_runtime_pins.py` tests it offline against a manifest
recorded in `tests/test_data/`). The script reads actions/python-versions'
`versions-manifest.json`, the list of CPython builds setup-python installs, and
fails with the change to make:

- a leg that allows prereleases has a final release: set the leg's
  `allow-prereleases` to false, drop "prerelease" from its label, and add its
  version to `FINAL_RELEASES`;
- a CPython is newer than every leg, from its first alpha on: add a leg for
  it, such as "Python 3.16 prerelease" with `python-version: "3.16"` and
  `allow-prereleases: true`;
- `FINAL_RELEASES` lists a version that has no final release, or lacks one
  that a leg tests and that has one.

The script checks the record against the manifest instead of deriving
its own list from it, so that the record each pull request's test relies on
cannot stay wrong for more than a week. A manifest that cannot be read fails
the job with an error that names it.

The extended workflow runs weekly, on demand and on every pull request and push
to master that changes `gridsolver/`, the example corpora, the corpus runner,
the regression tests that exercise them, `pyproject.toml` or the
setup-project action and its pins. It includes:

- existing supported example corpora;
- one job each for Hidato, Numbrix, Kakuro, and Slitherlink, which finish in seconds, with one fresh interpreter per file, a hard per-file timeout, and uploaded JSON reports;
- the slow deterministic checks: full parallel/sequential enumeration
  equivalence, the 4x4 and 6x6 Sudoku enumerations, a blank 32x32 Slitherlink
  search and the 100x100 Sudoku propagation test.

The generated 49x49 through 81x81 propagation tests and broader bounded
technique-soundness states now complete quickly enough to run on every push;
the 100x100 case (17 s of the bounded suite on 2026-09-24) is marked `slow`
and runs in the slow deterministic checks.

Corpus reports distinguish:

- `unique`;
- `multiple`;
- `unsatisfiable`;
- `timeout`;
- `unsupported_variant`;
- `error`.

Unexpected timeouts, parser/solver errors, `unsatisfiable`, and `multiple` fail
the corpus matrix. The retained supported corpus consists of unique-solution
puzzles, so either wrong solution count is a soundness regression. Every shard
must also complete at least one uniquely solved case: an all-timeout or
all-unsupported run cannot pass. Missing or empty corpus directories and zero
`max_cases` fail rather than reporting a green no-op. A Slitherlink of Mebane's
with additional constraints would be reported as `unsupported_variant`, not
silently solved as an ordinary one; the corpus has none, only his 16 standard
puzzles.

There are **no timeout exemptions**. Until December 2026 Extended CI accepted
five Slitherlinks that needed more than the 60 seconds of a case; now the
slowest file of these families takes a few seconds. Should a file need an
exemption again, `--timeout-baseline FILE` reads one: the allowances, the run
they were reviewed against, the review date and the
expiry date. It names exact existing corpus paths, gives each a reason, and must
expire within 31 days of its review; its timeout must match the requested case
timeout. Expired, future-dated, malformed, duplicate, missing-file, or
out-of-repository entries fail before cases run. Never renew the dates without
reviewing fresh reports and removing recovered cases. In the baseline's last
two weeks the runner adds a warning to the run saying when it expires, so at
least two weekly runs warn while they still pass.

Reports retain the raw `timeout` status and separately list `accepted_timeouts`,
`unexpected_timeouts`, and `resolved_timeouts`. The latter identifies previously
slow cases that completed uniquely, for baseline cleanup. Case reports are
written before the runner returns a regression failure; invalid configuration
fails before launching cases. Missing report artifacts fail the upload step.

Run a family as CI does:

```bash
python scripts/run_new_family_corpus.py \
  --family slitherlink \
  --case-timeout 60 \
  --output artifacts/slitherlink-0.json
```

`--shard-index` and `--shard-count` split a family over several runs.

## Extension transaction boundary

Structural metadata is extension code too. Branch peer selection, visibility and
house construction, arithmetic helpers, and transitive inequality bounds read
extension facts through `Grid._read_rule_metadata`. Readers materialize their
scalars/tuples/frozensets inside an individual rollback scope before consulting
candidates or another rule. Metadata preparation and application are distinct
operations; validation also restores captured sources between emitted-rule nodes.
The source registry stays active inside nested scopes, which enter local grid
sandboxes directly rather than recursively dispatching public scopes.

Clones retain the source owners of shared extension rules in `_extension_sources`.
Checked registration records a new owner by identity (never Grid equality), and
native-only clones keep the tuple empty. This is source ownership, not rebinding:
a rule that reads original givens must not be redirected to the changing working
grid. Ordinary pickle serializes owners before shared rule sets, preventing a
nested source set from hashing a partially restored rule; default subclass dict
and slot state remain intact. As before, extension classes and semantic fields
must themselves support standard pickle when used with process workers.

The parallel root serializer transfers that owner graph but omits derived caches,
solver memos and active trail frames from every Grid in the payload. Ordinary
(non-worker) pickle retains the full historical grid state. Every worker task
establishes a fresh protection context before cloning, then uses nested per-hook
scopes throughout search. Owners and the worker seed must be unchanged on success,
exceptions, or interruptions, so siblings and later tasks observe pristine source
state. Context variables alone are not a process-transport mechanism.


Custom `UneqRule` subclasses are never deactivated by native inequality-union
simplification: a native union preserves only inequality, not subclass semantics.
Only exact native rules participate in the replacement optimization.

Dirty-rule selection prepares its complete result before consuming pending work.
For extension rules, watcher metadata is read inside a rollback scope over the
original active set and pending queue; hashes and equality are not used. Selection
failures are included in the propagation retry guard. Checked registration maintains
an extension marker so native selection does not pay for a sandbox.

Public solve and validation capture their validation plan before search and before
any extension metadata can change the original puzzle. A context-local registry
protects caller grids even when hooks capture them rather than using their detached
arguments. Copy hooks, propagation/selection hooks, and fallback validation each
roll back incidental caller changes; lazy outputs and metadata are included.
Success, errors and interruptions unwind both source and working-grid scopes.
Native grids with canonical built-in constraints retain the non-sandbox path.
These scopes protect Grid-managed transactional state, not arbitrary Python object
state, external effects, or raw writes bypassing Grid's mutation APIs.


Third-party rule and guarantee hooks execute inside a reversible sandbox.
Rule applications receive detached known values and candidate sets, which are
validated before publication. Their iterators, metadata, hashes, equality
methods, replacement outputs, and guarantee-normalization hooks are untrusted:
unrelated candidate, known-value, rule, guarantee, dirty-queue, index, or cache
changes are rolled back before canonical outputs are committed. Sandboxes
restore constraint sets by reference, so cleanup never reruns a failing rule
hash or equality method. Ordinary speculative trails retain their existing
retryable rollback semantics.

The three derived cache dictionaries start empty inside each extension sandbox.
Cache factories rebuild sandbox-owned structures on demand; a shallow dictionary
copy would leak nested list/set mutations to the parent, while a generic deep
copy could execute arbitrary extension copy hooks. Rollback restores the exact
parent dictionaries and cached object identities. This does not change the
built-in rule fast path or ordinary speculative cache policy.

Rule additions and source removal are prepared as one structural transition,
including every extension hash and collision check. Canonical guarantees and
validated candidate changes publish only after that preparation succeeds.
Failures and interruptions leave the source scheduled for retry. Built-in
rule batches retain the in-place set fast path.

Kakuro distinguishes malformed structure from an impossible puzzle. Run geometry, coverage, and clue syntax are validated while loading; a numerically infeasible target is accepted as a structurally valid but unsatisfiable puzzle and must solve to zero solutions. Hidato draws the same line: a board whose blocked cells split the playable cells into separate regions is well-formed and solves to zero solutions, so the browser answers "no solution" and the command line exits 1, not 2.


## Exact cage generation and graph simplification (September 2026)

Sum-plus-all-different cages use a staircase bijection rather than enumerating
repeated-value partitions and discarding them. For k strictly increasing
values x[i] in 1..M, y[i] = x[i] - i is nondecreasing in 1..M-k+1, with target
sum reduced by k*(k-1)/2. The inverse x[i] = y[i] + i is unique. Consequently
every admissible partition is preserved, in the same order. The existing exact
matching, guarantee restriction, and derived-cage pipeline is UNCHANGED and
still runs before branching. There is no approximate shortcut or deferred
fallback. The historical repetition-allowing partition2() API and its tuple
cache, which nothing in the solver called any more, were removed on
2026-09-24.

Since 2026-09-23 the partitions are kept as compact bitmask arrays (4 bytes
per partition up to value 31) in a process-wide cache bounded by bytes, not
entries: 8 MiB in total, least recently used first out, and a result over
2 MiB is never retained there, only by the rules that use it, so it goes
with their grid. The browser adapter calls `release_partition_caches()`
after each solve, because its interpreter lives as long as the page. The
cage matching skips partitions that cannot support a new (cell, value) pair
and stops once every candidate pair is supported. A 12-cell cage on a 25x25
board kept 93.8 MiB under the former entry-bounded tuple cache and keeps
0.43 MiB now (`benchmarks/solver_memory_pruning_2026-09-23.md`).

Grid dimensions and domains are write-once even for mutable Grid instances;
solution identity and cached hashes cannot change through public assignments
or deletions. Clone and pickle layouts remain compatible.

KenKen product feasibility uses a greedy positive witness followed, when
needed, by complete iterative bounded-factor search. A failed greedy witness
never establishes impossibility. Factor 1 is represented as unused capacity,
not recursive work. Unsupported prime factors and product bounds are exact
rejections. This parser search is separate from puzzle-solver branching.

SingleLoopRule now uses only cyclic vertex-biconnected blocks for possible-edge
pruning. Every simple cycle lies in one such block. A viable block must contain
all selected edges; edges outside the union of viable blocks cannot be used.
This also rejects selected bridges and incompatible components without separate
bridge or connected-component passes. Selected-degree, premature-loop and final
completed-cycle checks remain in place. Linux and Windows share one CI matrix
with the existing check names and independent fail-fast-disabled execution.
