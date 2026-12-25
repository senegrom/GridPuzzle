# Trail-based propagation — design and implementation record

## Status

Implemented in August 2026. Nishio, forcing chains, forcing nets, and the
backtracking search use reversible trail scopes instead of a complete
`Grid.deepcopy()` for every speculative branch; `Grid.deepcopy()` remains for
the public non-mutating solve boundary and for each process-pool task (see
"Process-pool boundary"). The design is closed: a replacement needs complete
solution-set equivalence and fresh corpus measurements, because Python-level
journaling adds overhead to every candidate mutation (`TODO.md`, standing
rules).

## Problem

A speculative branch typically changes a small fraction of the grid before it
is discarded. Copying known values, every candidate set, rule and guarantee
sets, and cache containers at each branch made the cost proportional to the
whole state rather than to the changes made by that branch.

## Implemented architecture

### Shared trail state

Each grid owns one `TrailState`, shared by the grid and all trailed containers.
It contains:

- a stack of `TrailFrame` objects;
- an append-only entry journal for the active nested scopes;
- monotonically increasing frame tokens;
- the event-driven propagation dirty state.

A frame records its token, the journal start position, `has_been_filled`, and
the parent structural and guarantee-cache dictionaries. It also snapshots the
parent dirty worklists and full-pass flags. Marks must be undone in strict LIFO
order.

### Candidate sets

Candidate sets are `TrailedSet` instances. On the first actual mutation within
a frame, a set records one complete snapshot and the previous snapshot token.
Further mutations in the same frame do not add duplicate snapshots. Undo uses
base `set` methods so restoration itself is not journalled.

All mutating operations used by the solver are covered: `add`, `clear`,
`difference_update`, `discard`, `intersection_update`, `pop`, `remove`,
`symmetric_difference_update`, `update`, and the in-place operators.
Algorithmic `copy()` deliberately returns a plain set.

### Known values, rules, and guarantees

Known assignments are journalled in `Grid.__setitem__`. Rule and guarantee
changes already pass through five central methods, which journal additions and
deactivations:

- `add_rule_checked`;
- `deactivate_rule`;
- `add_gtee_checked`;
- `deactivate_gtee`;
- `replace_gtees`, for many of both at once.

Undo replays those entries in reverse and restores the exact active/inactive
sets.

### What a rollback keeps

`Grid.trouble` and `Grid.failures`, the counts of contradictions and of failed
guesses that order the guesses (`DEVELOPMENT.md`), are not journalled: what a
failed trial showed is there for the next one. They are no part of the puzzle's
state, and grid equality leaves them out. A clone gets its own copy, so every
process-pool task starts from the counts of the root, whichever worker runs it.

A guess that is done is struck out outside its own scope, one level up. What is
struck out before the first guess belongs to no scope and stays, also when the
search starts over.

### Structural caches

A branch never clears a cache object owned by its parent frame. Structural
invalidation inside a trail scope swaps in a fresh dictionary. Undo restores
the parent dictionary references recorded by the frame. The guarantee-only
cache follows the same rule.

### Event-driven propagation

Every candidate set knows its cell index. An actual candidate mutation, or a
new known assignment, marks that cell for both rule and guarantee propagation.
Rule and guarantee additions queue the new object directly. A cached index of the
rules by cell (`RuleIndex`, bitsets over the live rules) and a scan of the live
guarantees expand cell events into only the constraints that can observe them;
guarantee additions separately wake guarantee-consuming rules that contain their
first cell. The guarantees that came since the rules last had their turn are kept
in order, also those gone again, because they decide which rules are due.

New grids and explicit clones begin with full-pass flags set, ensuring every
constraint is applied once before incremental selection begins. A trail frame
copies the complete dirty state. Undo restores that copy after replaying the
journal, so work consumed inside a branch and work created only by that branch
both disappear at the rollback boundary.

### Fish memoisation

Fish and finned-fish dirty fingerprints live in a `TrailedDict` tied to the
grid's `TrailState`. It snapshots once per frame, just like `TrailedSet`.
Parent fingerprints therefore survive sibling trials, while branch-only writes
and overwrites disappear on rollback. This avoids both unsafe stale skips and
the previous conservative clearing of all memo state after every trial.

`TrailedDict` covers item assignment/deletion, `clear`, `pop`, `popitem`,
`setdefault`, `update`, and `|=`. Its `copy()` returns a plain dict.

## Branch boundaries

The hot speculative paths use the same pattern:

```python
mark = grid.trail_mark()
try:
    # assign or restrict candidates, then propagate
    ...
finally:
    grid.trail_undo(mark)
```

The `finally` is mandatory: contradiction exceptions are a normal control path
in Nishio, forcing methods, and search.

Where a branch result must survive rollback, it is first converted to immutable
or detached data: an `ImmutableGrid`, a candidate intersection, a known-value
consensus, or a copied guarantee snapshot.

### Process-pool boundary

The process pool intentionally keeps a stronger isolation boundary than nested
in-process speculation:

1. the parent serializes one cache-free root grid;
2. each worker unpickles that root once in its initializer;
3. every submitted task calls `Grid.deepcopy()` on the worker root;
4. only the compact branch tuple crosses the executor queue.

This avoids repeatedly transmitting the complete puzzle while preserving
subclass copy hooks, fresh trails, empty derived caches, and complete task
isolation. Directly mutating the worker root under an outer trail passed every
correctness check but was slower, and was rejected
(`benchmarks/worker_trail_reuse_rejected_2026-08-09.md`).

A note on `guarantees_ia`: its composition is schedule-dependent bookkeeping.
The same dominated fact can land there directly on one propagation schedule
and via a narrow-then-dominate chain on another, so two byte-identical live
states may carry different inactive sets. No deduction may ever read
`guarantees_ia` as canonical; it exists only for re-add deduplication, which
is information-safe because an inactive fact was already processed to its
fixpoint conclusion.

## Correctness invariants

1. Trail marks are integer tokens and are undone in LIFO order only.
2. Every mutable object attached to the grid shares the same `TrailState`.
3. Restoration uses base-container methods and cannot create new journal
   entries.
4. A nested rollback restores the exact outer-branch snapshot token, allowing
   further outer mutations to remain journalled correctly.
5. Parent cache objects and fish fingerprints are restored, not merely cleared.
6. A `deepcopy` or pickle round trip creates or preserves a coherent shared
   trail state for its candidate sets and memo mapping.
7. Every actual candidate mutation identifies its cell to the shared dirty
   state, including after pickle restoration.
8. Dirty worklists and full-pass flags roll back with the same frame as the
   candidates, rules, guarantees, and caches they describe.
9. Caller-owned grids remain unmodified by `solve()`.
10. Process-pool tasks never solve the worker initializer root in place.

## Tests and measurements

`tests/test_trail.py` covers every candidate and mapping mutator, nested and
misordered marks, known/rule/guarantee/cache/dirty-state rollback, fish memo
rollback, pickle and deepcopy coherence, and Nishio, forcing and backtracking
without per-branch deep copies; `tests/test_stack_safe_search.py` covers the
explicit-stack driver's depth safety. Sequential/parallel equivalence is in
`tests/test_basic.py` and `tests/test_parallel_executor.py`, the process pool's root,
per-task clones and bounded submission in `tests/test_solver_api.py`, and an
independent enumeration of the complete 4x4 Sudoku solution space, with
candidate soundness after a deduction pass, in `tests/test_differential.py`.

The trail engine measured approximately performance-neutral against the
deep-copy design, with identical solution sets
(`benchmarks/trail_baseline_2026-08-08.md`); the rejected worker-root reuse
shows that removing a copy can still lose once journaling and clean-up are
counted.
