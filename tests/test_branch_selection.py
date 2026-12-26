"""Branch choice: few candidates and many failures, then peer pressure with the implicit global peer scope.

Implicit global peers reproduce the exact explicit branch order, follow rule
changes and rollback, never materialise a clique on large Slitherlink
boards. The cell with the fewest candidates comes first, then the one where
more contradictions came up or guesses failed, then the one with more candidate
pressure; where there are no techniques, failures make up for more candidates.
The place of a value is guessed instead if that ranks better, in parallel capped
searches only where its places exclude each other. Without techniques a search
in which many guesses fail starts over.
"""

import logging
import pickle
import random

import pytest

from gridsolver.abstract_grids.grid import Grid, TechniqueProfile
from gridsolver.grid_classes.latins_square import LatinSquare
from gridsolver.grid_classes.path_puzzles import Numbrix
from gridsolver.grid_classes.slitherlink import Slitherlink
from gridsolver.rules.rules import Guarantee
from gridsolver.rules.topology import AllowedValueCountRule
from gridsolver.rules.uneq import UneqRule
from gridsolver.rules.unique import ElementsAtMostOnce
from gridsolver.solver import solver
from gridsolver.solver.atomic_solver import collect_power_stats
from gridsolver.solver.solver import _atomic_pass_or_branches, _solve_full


def _reference_branch_choice(grid):
    """Direct pairwise definition; deliberately independent of cached peers."""
    choices = []
    for cell, possible in enumerate(grid._candidates):
        if len(possible) <= 1:
            continue
        peers = set()
        for rule in grid.rules:
            if cell in rule.cells:
                peers.update(rule.cells)
        peers.discard(cell)
        pressure = sum(
            len(possible & grid._candidates[peer])
            for peer in peers if grid._known[peer] == 0
        )
        choices.append(((len(possible), -grid.trouble[cell], -pressure, cell), cell))
    if not choices:
        raise ValueError("No cell has more than one candidate")
    return min(choices)[1]


def _assert_branch_choice(grid):
    expected = _reference_branch_choice(grid)
    actual, possible = grid.get_smallest_candidate_set_gt1()
    assert actual == expected
    assert possible is grid._candidates[actual]


def _global_count_rule(grid):
    return AllowedValueCountRule(
        grid, range(grid.len), 1, range(grid.len + 1),
    )


@pytest.mark.parametrize("seed", range(16))
def test_implicit_global_peers_preserve_exact_branch_order(seed):
    rng = random.Random(seed)
    grid = Grid(1, 12, max_elem=5)
    grid.add_rule_checked(_global_count_rule(grid))
    for cell in range(grid.len):
        possible = set(rng.sample(range(1, 6), rng.randint(1, 5)))
        grid.get_candidates(cell).intersection_update(possible)
        if len(possible) == 1 and rng.randrange(2):
            grid[cell] = next(iter(possible))
        grid.trouble[cell] = rng.randrange(1 + seed % 3)
    _assert_branch_choice(grid)
    assert grid._rule_cache["branch_peers"] is None
    mark = grid.trail_mark()
    try:
        grid[0] = min(grid.get_candidates(0))
        grid.get_candidates(1).intersection_update({1, 2})
        _assert_branch_choice(grid)
    finally:
        grid.trail_undo(mark)
    _assert_branch_choice(grid)
    for clone in (grid.deepcopy(), pickle.loads(pickle.dumps(grid))):
        _assert_branch_choice(clone)


def test_implicit_global_peers_follow_rule_changes_and_rollback():
    grid = Grid(1, 5, max_elem=3)
    local = AllowedValueCountRule(grid, (0, 1), 1, (0, 1, 2))
    grid.add_rule_checked(local)
    _assert_branch_choice(grid)
    local_cache = grid._rule_cache["branch_peers"]
    mark = grid.trail_mark()
    try:
        global_rule = _global_count_rule(grid)
        grid.add_rule_checked(global_rule)
        _assert_branch_choice(grid)
        assert grid._rule_cache["branch_peers"] is None
        grid.deactivate_rule(global_rule)
        _assert_branch_choice(grid)
        assert grid._rule_cache["branch_peers"] == local_cache
    finally:
        grid.trail_undo(mark)
    assert grid._rule_cache["branch_peers"] is local_cache
    _assert_branch_choice(grid)


def test_large_slitherlink_branching_does_not_materialize_a_clique():
    grid = Slitherlink([[None] * 30 for _ in range(30)])
    cell, possible = grid.get_smallest_candidate_set_gt1()
    assert (cell, possible) == (0, {1, 2})
    assert grid._rule_cache["branch_peers"] is None


def test_global_peer_branching_preserves_no_choice_error():
    grid = Grid(1, 2, max_elem=2)
    grid.add_rule_checked(_global_count_rule(grid))
    grid[0] = 1
    grid[1] = 2
    with pytest.raises(ValueError, match="No cell"):
        grid.get_smallest_candidate_set_gt1()


def test_mrv_ties_prefer_the_cell_where_a_contradiction_came_up():
    grid = Grid(1, 4, max_elem=3)
    grid.get_candidates(3).discard(1)
    assert grid.get_smallest_candidate_set_gt1()[0] == 3
    grid.get_candidates(0).discard(1)
    grid.trouble[1], grid.trouble[3] = 2, 1

    assert grid.get_smallest_candidate_set_gt1()[0] == 3, "fewer candidates than cell 1, more trouble than cell 0"


def test_a_grid_pickled_before_contradictions_were_counted_can_be_solved():
    grid = Grid(1, 2, max_elem=2)
    del grid.trouble
    assert len(solver.solve(pickle.loads(pickle.dumps(grid)), log_level=solver.QUIET)) == 4


def test_mrv_ties_prefer_the_cell_with_more_candidate_pressure():
    grid = Grid(2)
    grid.add_rule_checked(UneqRule(grid, 0, [1]))
    grid.add_rule_checked(UneqRule(grid, 0, [2]))

    cell, possible = grid.get_smallest_candidate_set_gt1()

    assert cell == 0
    assert possible == {1, 2}


def _guarantee(grid, value, cells):
    return Guarantee(value, frozenset(cells), grid.rows, grid.cols)


@pytest.mark.parametrize("group, capped, branches", [
    ((0, 1, 2), True, [(1, 4), (2, 4)]),    # 4 has two places, of which one can hold it
    ((0, 1), True, [(0, 1), (0, 2), (0, 3), (0, 4)]),    # both can: a solution would count twice
    ((0, 1), False, [(1, 4), (2, 4)]),   # without a cap that does no harm
])
def test_a_value_with_fewer_places_than_a_cell_has_candidates_is_guessed(group, capped, branches):
    grid = Grid(1, 4, max_elem=4)
    grid.add_rule_checked(ElementsAtMostOnce(grid, group))
    grid.add_gtee_checked(_guarantee(grid, 4, (1, 2)))
    settled, found, from_guarantee = _atomic_pass_or_branches(
        grid, [0], set(), allow_overlapping_guarantee_branches=not capped,
    )
    assert settled is None
    assert (found, from_guarantee) == (branches, len(branches) == 2)


def test_among_values_with_equally_few_places_the_one_that_removes_most_is_guessed():
    grid = Grid(1, 6, max_elem=6)
    few, many = _guarantee(grid, 1, (0, 1)), _guarantee(grid, 2, (3, 4))
    grid.add_gtees_checked((few, many, _guarantee(grid, 3, (0, 1, 3))))
    assert grid.get_smallest_guarantee() == few
    grid.get_candidates(0).intersection_update({1, 2, 3})
    assert grid.get_smallest_guarantee() == many


def test_failed_guesses_are_counted_at_their_cell():
    # Three cells for two values, beside a pair of cells that takes either.
    grid = Grid(1, 5, max_elem=2)
    grid.technique_profile = TechniqueProfile.RULES_ONLY
    for pair in ((0, 1), (2, 3), (3, 4), (2, 4)):
        grid.add_rule_checked(ElementsAtMostOnce(grid, pair))
    assert _solve_full(grid, [], -1, set()) == set()
    assert grid.trouble[:2] == [0, 0] != grid.trouble[2:4]
    assert {cell for cell, _ in grid.failures} == {cell for cell in range(5) if grid.trouble[cell]}


def test_failed_guesses_make_up_for_more_options_where_there_are_no_techniques():
    # The first cell has three values and the second two, and a 1 has three places and a 3 two.
    grid = Grid(1, 4, max_elem=3)
    grid.technique_profile = TechniqueProfile.RULES_ONLY
    grid.get_candidates(1).discard(3)
    grid.add_gtees_checked((_guarantee(grid, 1, (0, 2, 3)), _guarantee(grid, 3, (2, 3))))

    def guess():
        return grid.get_smallest_candidate_set_gt1()[0], grid.get_smallest_guarantee().val
    for _ in range(7):
        grid.note_failure(0, 1)
    assert guess() == (1, 3)
    for _ in range(2):
        grid.note_failure(0, 1)
    assert guess() == (0, 1)
    # Elsewhere they decide between equals.
    grid.technique_profile = TechniqueProfile.GENERIC
    assert guess() == (1, 3)
    grid.get_candidates(2).discard(1)
    grid.note_failure(2, 3)
    assert guess() == (2, 3)


def test_techniques_that_try_values_out_run_before_the_first_guess_only():
    with collect_power_stats() as stats:
        assert len(solver.solve(LatinSquare(3), log_level=solver.QUIET)) == 12
    assert stats.tries["forcing_chain"] == stats.tries["nishio"] == stats.tries["forcing_net"] == 1


def test_a_search_that_starts_over_loses_no_solution(caplog):
    # So many paths lead from a corner through all cells of a 5 x 5 square.
    path = Numbrix(5, 5)
    path[0] = 1
    with caplog.at_level(logging.DEBUG, "gridsolver"):
        found = solver.solve(path, log_level=1, max_sols=1000)
    assert "Starting over after 100 failures" in caplog.messages and "Starting over after 200 failures" in caplog.messages
    assert len(found) == 824
    assert found == solver.solve(path, log_level=solver.QUIET)
