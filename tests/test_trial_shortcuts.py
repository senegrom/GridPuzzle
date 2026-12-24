"""Trials that can show nothing new are left out: the result is that of all trials.

Nishio leaves out the small cells that a forcing chain has just tried in vain,
a forcing net the branches after which nothing could follow any more.
"""
import random

import pytest

from gridsolver.abstract_grids.grid import Grid, SolveStatus
from gridsolver.examples.catalog import get_example
from gridsolver.grid_classes.latins_square import LatinSquare
from gridsolver.rules.rules import InvalidGrid, Rule
from gridsolver.solver.propagation import BranchConsensus, propagate_basic
from gridsolver.solver.solve_forcing_chain import MAX_FORCING_CHAIN_CANDIDATES, forcing_chain
from gridsolver.solver.solve_forcing_net import forcing_net
from gridsolver.solver.solve_nishio import nishio


def _state(grid: Grid) -> tuple:
    return grid.known, tuple(map(frozenset, grid._candidates)), frozenset(grid.guarantees)


def _result(grid: Grid, technique, *args) -> tuple:
    work = grid.deepcopy()
    try:
        technique(work, *args)
    except InvalidGrid:
        return ("invalid", *_state(work))
    return _state(work)


def _positions(count: int):
    """Positions of a Sudoku that basic propagation leaves open, with some candidates gone."""
    dice = random.Random(8)
    start = get_example("t").deepcopy()
    propagate_basic(start)
    while count:
        grid = start.deepcopy()
        for _ in range(dice.randint(0, 40)):
            possible = dice.choice(grid._candidates)
            if len(possible) > 2:
                possible.discard(dice.choice(sorted(possible)))
        if propagate_basic(grid) is SolveStatus.NONE:
            count -= 1
            yield grid


def test_nishio_needs_no_cell_that_a_forcing_chain_tried_in_vain():
    """That happens on boards with several solutions, such as a nearly empty Latin square."""
    dice = random.Random(2)
    vain = 0
    for _ in range(12):
        grid = LatinSquare(5)
        for cell in dice.sample(range(25), dice.randint(2, 6)):
            grid[cell] = (cell % 5 + 2 * (cell // 5)) % 5 + 1
        propagate_basic(grid)
        if _result(grid, forcing_chain) == _state(grid):
            vain += 1
            assert _result(grid, nishio) == _result(grid, nishio, MAX_FORCING_CHAIN_CANDIDATES + 1)
    assert vain > 5


def test_nishio_tries_cells_of_the_size_it_is_asked_for():
    class _NoOne(Rule):
        def apply(self, known, candidates, guarantees=None):
            if any(known[cell] == 1 for cell in self.cells):
                raise InvalidGrid()
            return False, None, None

    grid = Grid(1, 2, max_elem=6)
    grid.add_rule_checked(_NoOne(grid, cells=(0, 1)))
    grid._candidates[0].intersection_update({1, 2, 3})

    nishio(grid, 5)

    assert grid._candidates[0] == {1, 2, 3}
    assert grid._candidates[1] == {2, 3, 4, 5, 6}


def test_a_forcing_net_stops_only_when_nothing_can_follow(monkeypatch):
    positions = list(_positions(12))
    shortened = [_result(grid, forcing_net) for grid in positions]
    monkeypatch.setattr(BranchConsensus, "is_void", lambda self, grid: False)

    assert [_result(grid, forcing_net) for grid in positions] == shortened
    assert any(result != _state(grid) for result, grid in zip(shortened, positions))


@pytest.mark.parametrize(("branches", "void"), (
    ([], False),
    ([{0: 1, 1: 2}], False),               # the only branch so far fills both cells
    ([{0: 1}, {0: 2}], True),              # they differ in one cell and leave the other alone
    ([{0: 1, 1: 1}, {0: 2, 1: 1}], False),  # they agree on the second cell
))
def test_branches_are_void_when_they_agree_on_nothing(branches, void):
    grid = Grid(1, 2, max_elem=2)
    consensus = BranchConsensus()
    for values in branches:
        mark = grid.trail_mark()
        for cell, value in values.items():
            grid[cell] = value
        consensus.observe(grid)
        grid.trail_undo(mark)

    assert consensus.is_void(grid) is void


def test_a_last_candidate_that_every_branch_sets_still_follows():
    grid = Grid(1, 2, max_elem=2)
    grid._candidates[1].discard(2)
    consensus = BranchConsensus()
    for value in (1, 2):
        mark = grid.trail_mark()
        grid[0], grid[1] = value, 1
        consensus.observe(grid)
        grid.trail_undo(mark)

    assert not consensus.is_void(grid)
