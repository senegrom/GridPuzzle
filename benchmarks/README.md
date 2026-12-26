# Measurements

Each record tells what was measured, how, and what followed from it, also for ideas that were tried and left out. The
numbers depend on the machine; compare them within a record only.

Up to 24 December 2026 they are those of the solver in Python, of which this one is a copy that takes the same steps. Its
sources, and the scripts, raw numbers and older records that these name, are at the tag
[`archive/python-solver`](https://github.com/senegrom/GridPuzzle/tree/archive/python-solver).

| Record | What it says |
|---|---|
| [review3_browser](review3_browser.md) | the phone app in September 2026: faults of its imports, its offline copy and its scans that were repaired, and what was tried in both browser engines (raw results beside it, also of generated scans in `review3_recognition.json`) |
| [stack_safe_search_2026-09-10](stack_safe_search_2026-09-10.md) | why the search keeps its open states in a list |
| [solver_memory_pruning_2026-09-23](solver_memory_pruning_2026-09-23.md) | Kakuro totals and dead ends of paths, seen without a search; the Killer Sudoku of 25 x 25 that is still open |
| [quick_search_2026-12-22](quick_search_2026-12-22.md) | why the app first searches by the rules alone |
| [slitherlink_one_rule_2026-12-24](slitherlink_one_rule_2026-12-24.md) | one rule for the clues and the loop of a Slitherlink, guesses where contradictions came up |
| [exact_rules_2026-12-24](exact_rules_2026-12-24.md) | rules that see a whole cage, line or value; no forcing chains after the first guess |
| [faster_techniques_2026-12-24](faster_techniques_2026-12-24.md) | which searches of the techniques can give up early, and why nothing gets lost |
| [failures_and_restarts_2026-12-24](failures_and_restarts_2026-12-24.md) | failed guesses that weigh against few options, and searches that start over |
| [blood_solver_speed_2026-12-26](blood_solver_speed_2026-12-26.md) | the solver in Blood three times as fast, and the app's first solver, whose place it took |
| [large_kakuros_2026-12-26](large_kakuros_2026-12-26.md) | why a Kakuro starts over too, and why the quick search may take 10,000 steps |
| [port_from_python_2026-12-26](port_from_python_2026-12-26.md) | how the solver in Blood was held against the one in Python, and what the two do differently |
