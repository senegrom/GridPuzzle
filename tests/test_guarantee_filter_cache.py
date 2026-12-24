import random

import pytest

from gridsolver.abstract_grids.grid import Grid
from gridsolver.rules.rules import Guarantee, InvalidGrid
from gridsolver.solver import solve_guarantees
from gridsolver.solver.solve_guarantees import filter_guarantees


def test_the_filter_retires_what_a_guarantee_of_fewer_cells_implies(monkeypatch):
    grid = Grid(2, 3)
    larger = Guarantee(1, frozenset({0, 1, 2, 3}), 2, 3)
    smaller = Guarantee(1, frozenset({0, 1, 2}), 2, 3)
    grid.add_gtees_checked((larger, smaller))
    filter_guarantees(grid)
    assert grid.guarantees == {smaller}

    # One that comes later is implied by an old one, and implies another.
    superset = Guarantee(1, frozenset({0, 1, 2, 4}), 2, 3)
    subset = Guarantee(1, frozenset({1, 2}), 2, 3)
    grid.add_gtee_checked(superset)
    filter_guarantees(grid)
    assert superset in grid.guarantees_ia
    grid.add_gtee_checked(subset)
    filter_guarantees(grid)
    assert grid.guarantees == {subset}

    # Without a new one there is nothing to compare.
    monkeypatch.setattr(solve_guarantees, "_superfluous", None)
    grid._candidates[0].discard(2)
    filter_guarantees(grid)


def test_superfluous_guarantees_are_those_with_a_subset_of_the_same_value():
    dice = random.Random(7)
    for _ in range(200):
        grid = Grid(1, 6, max_elem=3)
        for _ in range(4):
            grid.add_gtees_checked([
                Guarantee(dice.randint(1, 3), frozenset(dice.sample(range(6), dice.randint(1, 6))), 1, 6)
                for _ in range(dice.randint(0, 5))
            ])
            live = grid.guarantees.copy()
            dirty = grid._trail_state.dirty
            new = live if dirty.all_guarantees else dirty.guarantees
            found = solve_guarantees._superfluous(live, new & live)
            assert found == {
                one for one in live
                if any(other.val == one.val and other.cells < one.cells for other in live)
            }
            for one in found:
                grid.deactivate_gtee(one)
            grid.take_dirty_guarantees()


def test_guarantee_update_shrinks_to_eligible_cells():
    grid = Grid(2)
    guarantee = Guarantee(1, frozenset({0, 1, 2}), 2, 2)
    grid.add_gtee_checked(guarantee)
    grid._candidates[0].discard(1)

    filter_guarantees(grid)

    assert guarantee in grid.guarantees_ia
    assert Guarantee(1, frozenset({1, 2}), 2, 2) in grid.guarantees


def test_guarantee_update_assigns_the_only_eligible_cell():
    grid = Grid(2)
    guarantee = Guarantee(1, frozenset({0, 1, 2}), 2, 2)
    grid.add_gtee_checked(guarantee)
    grid[0] = 2
    grid._candidates[1].discard(1)

    filter_guarantees(grid)

    assert grid[2] == 1
    assert grid.get_candidates(2) == {1}
    assert guarantee in grid.guarantees_ia


def test_a_contradiction_keeps_what_was_found_before_it():
    grid = Grid(2)
    met = Guarantee(1, frozenset({0, 1}), 2, 2)
    impossible = Guarantee(2, frozenset({2, 3}), 2, 2)
    grid.add_gtees_checked((met, impossible))
    grid[0] = 1
    for cell in (2, 3):
        grid._candidates[cell].discard(2)

    with pytest.raises(InvalidGrid):
        filter_guarantees(grid)

    # Which of the two comes first depends on their hashes.
    assert impossible in grid.guarantees
    assert grid.guarantees | grid.guarantees_ia == {met, impossible}


def test_guarantee_update_rejects_no_eligible_cell():
    grid = Grid(2)
    guarantee = Guarantee(1, frozenset({0, 1}), 2, 2)
    grid.add_gtee_checked(guarantee)
    grid._candidates[0].discard(1)
    grid._candidates[1].discard(1)

    with pytest.raises(InvalidGrid):
        filter_guarantees(grid)

    assert not grid.is_valid
