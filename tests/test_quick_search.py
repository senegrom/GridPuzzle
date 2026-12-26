"""solve(quick_steps=...): the puzzle's rules and naked tuples first, for so many search steps."""
import json

import pytest

from gridsolver import web_api
from gridsolver.abstract_grids.csp_rules_loading import create_from_csp_rules
from gridsolver.abstract_grids.grid import Grid, TechniqueProfile
from gridsolver.abstract_grids.immutable_grid import ImmutableGrid
from gridsolver.rules.unique import ElementsAtMostOnce
from gridsolver.solver import solver
from gridsolver.solver.solver import QUIET, solve
from gridsolver.solver.validation import InvalidSolutionError

# A Sudoku of 28 clues with one solution. With its first clue missed it has 19,
# and the techniques took 9 seconds to report two of them.
SUDOKU = [int(c) or None for c in
          "050001400" "019004502" "300800100" "100000000" "000010674" "000308001" "834000010" "000000200" "900060048"]


def payload(kind, n, cells=None, **extra):
    return {"version": 1, "type": kind, "rows": n, "cols": n, "boxRows": 3, "boxCols": 3,
            "cells": cells or [None] * (n * n), **extra}


def missed(cells, count):
    """The cells without the first `count` of their clues."""
    left = list(cells)
    for i in [i for i, value in enumerate(cells) if value][:count]:
        left[i] = None
    return left


@pytest.fixture
def searches(monkeypatch):
    """Which searches solve() runs, and how each ends."""
    seen = []

    def recorded(name):
        run = getattr(solver, name)

        def search(*args):
            found = run(*args)
            seen.append((name, None if found is None else len(found)))
            return found
        monkeypatch.setattr(solver, name, search)

    recorded("_solve_quickly")
    recorded("_solve_thoroughly")
    return seen


def steps_of(grid, max_sols):
    """The search steps the quick search takes to the end, counted by the limit itself."""
    return next(n for n in range(1, 1000) if solver._solve_quickly(grid, max_sols, n) is not None)


def test_the_quick_search_is_off_unless_asked_for(searches):
    solve(Grid(1), log_level=QUIET)
    assert searches == [("_solve_thoroughly", 1)]


@pytest.mark.parametrize("count, answer", [(0, 1), (1, 2), (3, 2)])
def test_a_search_that_ends_within_its_steps_is_the_answer(searches, count, answer):
    grid = web_api.build_grid(payload("sudoku", 9, missed(SUDOKU, count)))
    found = solve(grid, max_sols=2, log_level=QUIET, quick_steps=100)
    assert len(found) == answer
    assert searches == [("_solve_quickly", answer)]


def test_a_search_that_needs_more_steps_leaves_the_answer_to_the_techniques(searches):
    grid = web_api.build_grid(payload("sudoku", 9, SUDOKU))
    needed = steps_of(grid, 2)
    assert needed > 1, "a board the rules settle at once would not test the limit"
    thorough = solve(grid, max_sols=2, log_level=QUIET)
    searches.clear()
    assert solve(grid, max_sols=2, log_level=QUIET, quick_steps=needed) == thorough
    assert searches == [("_solve_quickly", 1)]
    searches.clear()
    assert solve(grid, max_sols=2, log_level=QUIET, quick_steps=needed - 1) == thorough
    assert searches == [("_solve_quickly", None), ("_solve_thoroughly", 1)]


def test_a_step_is_the_root_or_one_trial():
    square = web_api.build_grid(payload("latinsquare", 2))  # the root, then 1 or 2 in one cell
    assert solver._solve_quickly(square, -1, 2) is None
    assert len(solver._solve_quickly(square, -1, 3)) == 2


def test_the_techniques_start_over_with_the_familys_own_profile(monkeypatch):
    profiles, run = [], solver._solve_full

    def recorded(grid, *args):
        profiles.append(grid.technique_profile)
        return run(grid, *args)
    monkeypatch.setattr(solver, "_solve_full", recorded)
    assert len(solve(web_api.build_grid(payload("latinsquare", 2)), log_level=QUIET, quick_steps=1)) == 2
    assert profiles == [TechniqueProfile.TUPLES, TechniqueProfile.FULL]


def test_a_copy_hook_cannot_change_what_the_techniques_then_search():
    class WritingGrid(Grid):
        def _copy_extra_state_to(self, result):
            self[0] = 1  # into the grid it copies

    grid = WritingGrid(1, 3, max_elem=3)
    grid.add_rule_checked(ElementsAtMostOnce(grid, cells=(0, 1, 2)))
    assert len(solve(grid, log_level=QUIET, quick_steps=1)) == 6
    assert grid.known == (0, 0, 0)


def test_without_a_cap_both_searches_find_every_solution():
    square = web_api.build_grid(payload("latinsquare", 3))
    every = solve(square, log_level=QUIET)
    assert len(every) == 12
    assert solve(square, log_level=QUIET, quick_steps=1000) == every


def test_an_unfinished_quick_search_takes_back_every_trial():
    grid = web_api.build_grid(payload("latinsquare", 4))
    grid.technique_profile = TechniqueProfile.RULES_ONLY
    outer, steps = grid.trail_mark(), [7]
    try:
        assert solver._solve_full(grid, steps, -1, set(), 3) is None
        assert steps == [7]
        assert grid.known == (0,) * 16
        assert all(grid.get_candidates(cell) == {1, 2, 3, 4} for cell in range(16))
        assert [frame.token for frame in grid._trail_state.marks] == [outer]
    finally:
        grid.trail_undo(outer)


def test_the_caller_keeps_its_grid_and_its_profile():
    grid = web_api.build_grid(payload("sudoku", 9, missed(SUDOKU, 1)))
    known, profile = grid.known, grid.technique_profile
    solve(grid, max_sols=2, log_level=QUIET, quick_steps=100)
    assert (grid.known, grid.technique_profile) == (known, profile)
    assert "technique_profile" not in vars(grid)
    assert type(grid).technique_profile is TechniqueProfile.FULL


def test_a_family_that_only_searches_by_its_rules_is_searched_once(searches):
    grid = web_api.build_grid({"type": "numbrix", "rows": 3, "cols": 3, "cells": [1] + [None] * 8})
    assert len(solve(grid, max_sols=2, log_level=QUIET, quick_steps=1)) == 2
    assert searches == [("_solve_thoroughly", 2)]


def test_the_quick_answer_is_checked_like_any_other(monkeypatch):
    grid = Grid(1, 1, max_elem=2)
    grid[0] = 1
    monkeypatch.setattr(solver, "_solve_quickly", lambda *_: {ImmutableGrid([2], 1, 1, 2)})
    with pytest.raises(InvalidSolutionError, match="changes given cell"):
        solve(grid, log_level=QUIET, quick_steps=1)


def test_it_comes_before_the_parallel_search_too(monkeypatch):
    def pool(*_):
        raise AssertionError("no processes for a board the rules settle")
    monkeypatch.setattr(solver, "_solve_top_parallel", pool)
    grid = web_api.build_grid(payload("sudoku", 9, SUDOKU))
    assert len(solve(grid, max_sols=2, processes=2, log_level=QUIET, quick_steps=100)) == 1


@pytest.mark.parametrize("steps, error", [(True, TypeError), (1.0, TypeError), ("5", TypeError), (None, TypeError), (-1, ValueError)])
def test_quick_steps_is_a_number_of_steps(steps, error):
    with pytest.raises(error, match="quick_steps must be"):
        solve(Grid(1), quick_steps=steps)


# What a reading with a missed or misread clue gives the app, one board a family
# whose techniques would search on. None of these may reach them.
SQUARE_7 = [(r + c) % 7 + 1 for r in range(7) for c in range(7)]
SEVERAL = {
    "sudoku": payload("sudoku", 9, missed(SUDOKU, 1)),
    "latinsquare": payload("latinsquare", 7, [v if i % 3 == 0 else None for i, v in enumerate(SQUARE_7)]),
    "diagonallatinsquare": payload("diagonallatinsquare", 7),
    "pandiagonallatinsquare": payload("pandiagonallatinsquare", 7),
    "futoshiki": payload("futoshiki", 6, inequalities=[{"less": 0, "greater": 1}, {"less": 7, "greater": 13}]),
    "killersudoku": payload("killersudoku", 9, cages=[{"cells": list(range(9 * r, 9 * r + 9)), "target": 45} for r in range(9)]),
    "kenken": payload("kenken", 6, cages=[{"cells": list(range(6 * r, 6 * r + 6)), "target": 21, "op": "+"} for r in range(6)]),
    "kakuro": payload("kakuro", 5, ["#" if i < 5 or i % 5 == 0 else None for i in range(25)],
                      clues=[{"cell": i, "down": 20} for i in range(1, 5)] + [{"cell": 5 * i, "across": 20} for i in range(1, 5)]),
}


@pytest.mark.parametrize("kind", SEVERAL)
def test_the_app_says_at_once_that_a_board_has_several_solutions(searches, kind):
    result = json.loads(web_api.solve_json(json.dumps(SEVERAL[kind])))
    assert (result["status"], result["countIsLowerBound"], len(result["solutions"])) == ("multiple", True, 2)
    assert result["solutions"][0] != result["solutions"][1]
    assert searches == [("_solve_quickly", 2)]


def test_a_kakuro_with_several_solutions_needs_a_search_that_starts_over():
    # Without that this one, made by a program, took 5,883 steps instead of 248.
    grid = create_from_csp_rules("""(solve 10
16 . . . . 20 . . . . /
21 . . . . 16 . . . . /
b b 7 . . b 18 . . . /
b b 23 . . . 11 . . . /
b b 19 . . . b b b b /
b b b b 20 . . . . . /
10 . . 29 . . . . . . /
14 . . 16 . . . . b b /
b b b b b b b b b b //
10 . . b b b 15 . . b /
11 . . b b b 9 . . b /
22 . . . . . b b b b /
26 . . . . . 3 . . b /
b b b 30 . . . . . b /
7 . . b b 16 . . . b /
13 . . . . 16 . . . b /
25 . . . . 13 . . b b /
20 . . . . 4 . . b b //)""")
    assert len(solver._solve_quickly(grid, 2, 1000) or ()) == 2


def test_the_app_says_at_once_that_a_misread_digit_leaves_no_solution(searches):
    cells = list(SUDOKU)
    assert cells[10] == 1
    cells[10] = 7  # no other 7 stands in its row, its column or its box
    assert web_api.solve_payload(payload("sudoku", 9, cells))["status"] == "no-solution"
    assert searches == [("_solve_quickly", 0)]


def test_the_app_leaves_a_board_the_rules_do_not_settle_to_the_techniques(searches, monkeypatch):
    monkeypatch.setattr(web_api, "QUICK_STEPS", 1)
    assert web_api.solve_payload(payload("sudoku", 9, SUDOKU))["status"] == "unique"
    assert searches == [("_solve_quickly", None), ("_solve_thoroughly", 1)]


def test_the_app_searches_the_largest_boards_quickly_too(searches):
    square = [None] + [(r + c) % 25 + 1 for r in range(25) for c in range(25)][1:]
    assert web_api.solve_payload(payload("latinsquare", 25, square))["status"] == "unique"
    assert searches == [("_solve_quickly", 1)]
