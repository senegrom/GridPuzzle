from collections.abc import Generator
from dataclasses import dataclass, field
from math import inf
from numbers import Integral

from gridsolver.abstract_grids.extension_scope import sandbox_sources
from gridsolver.abstract_grids.grid import Grid, SolveStatus, TechniqueProfile
from gridsolver.abstract_grids.immutable_grid import ImmutableGrid
from gridsolver.rules.rules import Guarantee
from gridsolver.solver.atomic_solver import AtomicSolver
from gridsolver.solver.logger import QUIET as QUIET
from gridsolver.solver.solver_log import lg as _lg
from gridsolver.solver.validation import (
    _ValidationPlan,
    _validate_solution_set,
    validation_context,
)


def set_loglevel(level: int) -> None:
    """Set the detail level that solves without an explicit log_level use."""
    _lg.set_lvl(level)


def _solution_key(solution: ImmutableGrid) -> tuple[int, int, int, tuple[int, ...]]:
    return solution.rows, solution.cols, solution.max_elem, tuple(solution)


def _cap_solutions(
    solutions: set[ImmutableGrid],
    max_sols: int,
) -> set[ImmutableGrid]:
    if max_sols > 0 and len(solutions) > max_sols:
        return set(sorted(solutions, key=_solution_key)[:max_sols])
    return solutions


def _log_solution(grid: Grid, solution: ImmutableGrid) -> None:
    """Render a solution using puzzle geometry when the grid provides it."""
    formatter = getattr(grid, "format_solution", None)
    if callable(formatter):
        _lg.logs(0, formatter(solution))
        return
    _lg.logg(
        0,
        solution,
        format_args=grid.format_args,
        rules=grid.rules,
    )


def _validate_solve_options(
    max_sols: int,
    processes: int,
    quick_steps: int,
) -> tuple[int, int, int]:
    options = {"max_sols": max_sols, "processes": processes, "quick_steps": quick_steps}
    for name, value in options.items():
        if isinstance(value, bool) or not isinstance(value, Integral):
            raise TypeError(f"{name} must be an integer")

    if max_sols < -1:
        raise ValueError("max_sols must be -1 (unlimited) or non-negative")
    for name in ("processes", "quick_steps"):
        if options[name] < 0:
            raise ValueError(f"{name} must be non-negative")
    return int(max_sols), int(processes), int(quick_steps)


def solve(
    grid: Grid,
    log_level: int | None = None,
    max_sols: int = -1,
    processes: int = 0,
    quick_steps: int = 0,
) -> set[ImmutableGrid]:
    """Solve a grid without mutating it.

    ``log_level`` is this solve's detail level: None keeps the one set by
    ``set_loglevel`` (0 by default: solutions and timings only), larger
    values add search detail, -1 means every detail, and ``QUIET`` disables
    all solver output whatever logging the application configured. Output
    goes to the ``gridsolver.solver`` logger, detail 0 at INFO and deeper
    detail at DEBUG, so it is rendered only when the application's logging
    configuration admits those levels.

    With ``0 < max_sols < |solutions|`` the returned subset is deterministic
    within each mode but mode-dependent. Sequential search keeps the first
    solutions it finds. Parallel search consumes top-level branches in
    deterministic priority order, stops after the first
    consumed branch prefix reaches the cap, and uses content-key order only
    to trim that collected prefix. It does not exhaust later branches to
    compute a global content-key minimum. Repeated runs in one mode always
    agree; runs with different ``processes`` settings may select different
    subsets of the same solution space.

    With ``quick_steps`` above 0 the grid is first searched by the puzzle's
    rules and naked tuples alone (``TechniqueProfile.TUPLES``), for at most that
    many search steps. A search that ends within them is the answer, as complete
    and as checked as any other; otherwise the grid's own techniques start over.
    It pays where a puzzle has several solutions, which the techniques cannot
    decide between, however long they look. A capped subset can then be
    another one, still the same on every run.
    """
    if not isinstance(grid, Grid):
        raise TypeError("grid must be a Grid instance")
    max_sols, processes, quick_steps = _validate_solve_options(max_sols, processes, quick_steps)
    with _lg.solve_context(log_level):
        return _solve_validated(grid, max_sols, processes, quick_steps)


def _solve_validated(
    grid: Grid,
    max_sols: int,
    processes: int,
    quick_steps: int,
) -> set[ImmutableGrid]:
    if max_sols == 0:
        return set()

    with validation_context(grid) as plan:
        return _solve_with_plan(grid, max_sols, processes, quick_steps, plan)


def _solve_quickly(grid: Grid, max_sols: int, max_steps: int) -> set[ImmutableGrid] | None:
    """Search by rules and naked tuples; None when ``max_steps`` end before the search does."""
    with sandbox_sources():
        working_grid = grid.deepcopy()
    working_grid.technique_profile = TechniqueProfile.TUPLES
    return _solve_full(working_grid, [], max_sols, set(), max_steps)


def _solve_with_plan(
    grid: Grid,
    max_sols: int,
    processes: int,
    quick_steps: int,
    plan: _ValidationPlan,
) -> set[ImmutableGrid]:
    solutions = None
    if quick_steps and grid.technique_profile is not TechniqueProfile.RULES_ONLY:
        solutions = _solve_quickly(grid, max_sols, quick_steps)
    if solutions is None:
        solutions = _solve_thoroughly(grid, max_sols, processes)

    # Check every generated solution before capping the returned subset. This
    # turns any future unsound deduction into an immediate, local failure rather
    # than allowing a plausible-looking invalid grid to escape the solver.
    _validate_solution_set(plan, solutions)
    solutions = _cap_solutions(solutions, max_sols)

    if _lg.is_enabled(0):
        for index, solution in enumerate(
            sorted(solutions, key=_solution_key)
        ):
            _lg.logs(0, f"Solution {index}", header=True)
            _log_solution(grid, solution)

        if not solutions:
            _lg.logs(0, "No solution found.", header=True)

    return solutions


def _solve_thoroughly(grid: Grid, max_sols: int, processes: int) -> set[ImmutableGrid]:
    """Search with the grid's own techniques to the end."""
    # Protect captured caller references, including subclass copy hooks. Normal
    # Grid.deepcopy still makes just one API-boundary clone and resets trails.
    with sandbox_sources():
        working_grid = grid.deepcopy()
    if processes > 1:
        return _solve_top_parallel(
            working_grid,
            max_sols,
            processes,
        )
    return _solve_full(
        working_grid,
        [],
        max_sols,
        set(),
    )


def _atomic_pass_or_branches(
    grid: Grid,
    steps: list[int],
    hidden_pair_checked_gts: set[Guarantee],
    *,
    allow_overlapping_guarantee_branches: bool = True,
) -> tuple[set[ImmutableGrid] | None, list[tuple[int, int]], bool]:
    """Run one atomic pass; return (final_solutions, branches, from_guarantee).

    ``final_solutions`` is non-None when the pass settled the grid (solved or
    invalid). Otherwise ``branches`` lists the guesses, (cell, value), one of
    which every solution has. The sequential search takes the first of them,
    strikes it out when it is done, and asks again; the parallel search takes
    them all. Their order is always the same, and with it the subset of the
    solutions that a ``max_sols`` cap leaves.
    """
    status = AtomicSolver(
        grid,
        steps,
        hidden_pair_checked_gts,
    ).solve_atomic()
    if status is SolveStatus.SOLVED:
        return {
            ImmutableGrid(
                grid.known,
                grid.rows,
                grid.cols,
                grid.max_elem,
                type(grid).__name__,
            )
        }, [], False
    if status is SolveStatus.INVALID:
        return set(), [], False

    test_cell, possible = grid.get_smallest_candidate_set_gt1()
    guarantee = grid.get_smallest_guarantee()

    # At-least-once guarantee branches overlap when the value can occur in
    # several cells at once: one solution then satisfies multiple branches.
    # Where they are searched side by side, a positive cap threads per-branch
    # remainders, which duplicate solutions silently consume, so capped
    # parallel searches must use disjoint branches: a guarantee within a group
    # whose cells all differ, or else one cell.
    if (
        guarantee is not None
        and grid.rank_guarantee(guarantee) < grid.rank_cell(test_cell)
        and (
            allow_overlapping_guarantee_branches
            or any(guarantee.cells <= group for group in grid.unique_rule_cells)
        )
    ):
        return None, [
            (cell, guarantee.val) for cell in sorted(guarantee.cells)
        ], True
    return None, [(test_cell, value) for value in sorted(possible)], False


def _solve_top_parallel(
    grid: Grid,
    max_sols: int,
    processes: int,
) -> set[ImmutableGrid]:
    """Run one atomic pass, then distribute deterministic first-level branches."""
    from gridsolver.solver.solve_parallel import pool_size, solve_parallel_trials

    settled, branches, _ = _atomic_pass_or_branches(
        grid,
        [0],
        set(),
        allow_overlapping_guarantee_branches=max_sols == -1,
    )
    if settled is not None:
        return settled

    _lg.logs(
        0,
        f"Parallel: {len(branches)} top-level branches on "
        f"{pool_size(processes, len(branches))} processes",
    )
    # ``grid`` is already the solver-owned clone. The executor pickles it once
    # under worker_serialization(), where Grid.__getstate__ drops the trail,
    # the derived caches and the trail-aware memos, so workers never receive
    # root-pass caches and a second full-grid clone here would be redundant.
    return solve_parallel_trials(
        grid,
        branches,
        max_sols,
        processes,
    )


# With so many failed guesses a search starts over for the first time, and each
# time after that with twice as many.
FAILURES = 100


class _Stopped(Exception):
    """The search is out of steps, or starts over."""


@dataclass(slots=True)
class _Progress:
    """How far a search has come."""

    max_sols: int
    steps_left: float
    # How many failed guesses let it start over, and how many there have been.
    limit: float
    failures: int = 0
    solutions: set[ImmutableGrid] = field(default_factory=set)

    @property
    def enough(self) -> bool:
        return 0 < self.max_sols <= len(self.solutions)

    def take_step(self) -> None:
        if not self.steps_left or self.failures >= self.limit:
            raise _Stopped
        self.steps_left -= 1


def _solve_full(
    grid: Grid,
    steps: list[int],
    max_sols: int,
    hidden_pair_checked_gts: set[Guarantee],
    max_steps: int | None = None,
) -> set[ImmutableGrid] | None:
    """Search ``grid``, or end unfinished with None after ``max_steps`` steps.

    A step is one propagation pass: at the start, after a guess, and after a
    guess was struck out.

    The first guesses are made when nothing is known yet about where guesses
    fail, and all others depend on them. So a search for a few solutions in
    which many guesses fail starts over, each time with more patience. It does
    not forget where guesses failed, nor what it has struck out at the start.
    In puzzles that have techniques, squares above all, that costs more than
    it saves.
    """
    may_start_over = max_sols > 0 and grid.technique_profile is TechniqueProfile.RULES_ONLY
    progress = _Progress(
        max_sols,
        steps_left=inf if max_steps is None else max_steps,
        limit=FAILURES if may_start_over else inf,
    )
    steps = [*steps, 0]
    while not _explore(grid, steps, progress, hidden_pair_checked_gts):
        if not progress.steps_left:
            return None
        _lg.logs(1, f"Starting over after {progress.limit} failures")
        progress.failures = 0
        progress.limit *= 2
    return _cap_solutions(progress.solutions, max_sols)


def _explore(
    grid: Grid,
    steps: list[int],
    progress: _Progress,
    hidden_pair_checked_gts: set[Guarantee],
) -> bool:
    """Drive suspended DFS levels without consuming Python call frames.

    True when the search is done, False when it was stopped.
    """
    pending = [_search_level(grid, steps, progress, hidden_pair_checked_gts)]
    try:
        while pending:
            checked_guarantees = next(pending[-1], None)
            if checked_guarantees is None:
                pending.pop()
            else:
                pending.append(_search_level(grid, steps, progress, checked_guarantees))
        return True
    except _Stopped:
        return False
    finally:
        # Closing from the deepest level out runs the same trail/step finally
        # blocks as normal completion, including on cancellation or hook errors.
        while pending:
            pending.pop().close()


def _search_level(
    grid: Grid,
    steps: list[int],
    progress: _Progress,
    hidden_pair_checked_gts: set[Guarantee],
) -> Generator[set[Guarantee]]:
    """Deduce, guess, and when that is done strike the guess out and go on.

    ``steps`` tells how many guesses were made before at each depth down to
    this one. The level suspends itself with each guess in place, for the next
    level to search from there, and yields what that needs.
    """
    depth = len(steps)
    while True:
        progress.take_step()
        settled, branches, from_guarantee = _atomic_pass_or_branches(
            grid,
            steps,
            hidden_pair_checked_gts,
        )
        if settled is not None:
            progress.solutions |= settled
            return

        # AtomicSolver only reads the incoming snapshot and replaces its
        # own reference after a full hidden-tuple pass. So the next level
        # shares this one immutable-by-convention snapshot.
        hidden_pair_checked_gts = set(grid.guarantees)
        cell, value = branches[0]
        guess = f"[{cell % grid.rows},{cell // grid.rows}] == {value}"
        before = len(progress.solutions)
        if _lg.is_enabled(depth):
            _lg.logstep(
                depth,
                steps,
                f"Trial{' (guarantee)' if from_guarantee else ''} {guess} with {before} previous solutions",
            )

        # Reuse the current grid for every guess. The journal restores
        # candidates, known values, rules, guarantees and branch-local memos.
        mark = grid.trail_mark()
        steps.append(0)
        try:
            grid[cell] = value
            yield hidden_pair_checked_gts
        finally:
            grid.trail_undo(mark)
            steps.pop()
            steps[-1] += 1

        if len(progress.solutions) == before:
            grid.note_failure(cell, value)
            progress.failures += 1
        if progress.enough:
            _lg.logs(
                0,
                f"Step {steps} - Reached max_sols == {progress.max_sols}",
            )
            return
        if _lg.is_enabled(depth):
            _lg.logstep(depth, steps, f"Struck out {guess}")
        possible = grid._candidates[cell]
        possible.discard(value)
        if not possible:
            return
