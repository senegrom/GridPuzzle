"""Fish and finned fish against the definition in ``solve_fish``, by plain enumeration."""
import itertools
import random

import pytest

from gridsolver.abstract_grids.grid import Grid
from gridsolver.rules.rules import Guarantee
from gridsolver.rules.unique import ElementsAtMostOnce
from gridsolver.solver import solve_fish


def _random_grid(dice: random.Random) -> Grid:
    """Lines and other groups that hold value 1 at most once, and guarantees for it, some of them outdated."""
    rows, cols = dice.choice(((4, 4), (3, 5), (4, 5)))
    grid = Grid(rows, cols, max_elem=5)
    lines = [[row + col * rows for col in range(cols)] for row in range(rows)]
    lines += [[row + col * rows for row in range(rows)] for col in range(cols)]
    lines += [dice.sample(range(grid.len), dice.randint(2, 5)) for _ in range(dice.randint(0, 3))]
    grid.add_rules_checked([ElementsAtMostOnce(grid, cells) for cells in dice.sample(lines, dice.randint(4, len(lines)))])
    for cell in range(grid.len):
        if dice.random() < .5:
            grid._candidates[cell].discard(1)
    outdated = dice.random() < .4
    for cells in dice.choices(lines, k=dice.randint(2, 6)):
        left = [cell for cell in cells if 1 in grid._candidates[cell] or outdated and dice.random() < .5]
        if left:
            grid.add_gtee_checked(Guarantee(1, frozenset(left), rows, cols))
    return grid


def _lost_cells(grid: Grid, size: int, fins: int) -> set[int]:
    """The cells that fish of ``size`` bases and ``size + fins`` covers take value 1 from."""
    bases = [guarantee.cells for guarantee in grid.guarantees]
    covers = {group for group in grid.unique_rule_cells if any(base <= group for base in bases)}
    lost = set()
    for net in itertools.combinations(covers, size + fins):
        times = {cell: sum(cell in cover for cover in net) for cell in frozenset().union(*net)}
        for chosen in itertools.combinations([base for base in bases if base <= times.keys()], size):
            cells = frozenset().union(*chosen)
            if len(cells) == sum(map(len, chosen)):
                lost.update(cell for cell, count in times.items() if count > fins + (cell in cells))
    return {cell for cell in lost if 1 in grid._candidates[cell]}


@pytest.mark.parametrize(("size", "fins"), ((2, 0), (3, 0), (2, 1), (3, 1)))
def test_fish_remove_what_their_definition_says(size, fins):
    dice = random.Random(10 * size + fins)
    finds = 0
    for _ in range(300):
        grid = _random_grid(dice)
        before = [possible.copy() for possible in grid._candidates]
        lost = set().union(*(_lost_cells(grid, smaller, fins) for smaller in range(2, size + 1)))

        (solve_fish.finned_fish if fins else solve_fish.fish)(grid, size)

        assert {cell for cell in range(grid.len) if grid._candidates[cell] != before[cell]} == lost
        finds += bool(lost)
    assert finds > 30


def test_a_guarantee_with_a_lost_cell_still_makes_a_fish():
    """Until the rules have narrowed it, it can stand beside one that fills a cover alone."""
    grid = Grid(1, 6, max_elem=3)
    grid.add_rules_checked([ElementsAtMostOnce(grid, cells) for cells in ((0, 1, 2), (3, 4, 5))])
    grid.add_gtees_checked([Guarantee(1, frozenset(cells), 1, 6) for cells in ((0, 1), (2, 3, 4), (3, 4, 5))])
    grid._candidates[2].discard(1)

    solve_fish.fish(grid, 2)

    assert [1 in possible for possible in grid._candidates] == [True, True, False, True, True, False]


def test_no_fish_takes_a_place_that_fits_a_placement():
    dice = random.Random(4)
    settled = 0
    for _ in range(400):
        grid = _random_grid(dice)
        places = grid.candidate_masks[1]
        bases = solve_fish.guarantee_masks(grid)[1]
        if solve_fish._every_place_fits(bases, places, solve_fish._group_peers(grid)):
            settled += 1
            assert not any(_lost_cells(grid, size, fins) for size in (2, 3) for fins in (0, 1))
    assert settled > 40


def test_a_placement_has_every_base_and_no_group_twice():
    """Two rows with the same two columns for a value leave it no place in these below."""
    grid = Grid(3, 3)
    grid.add_rules_checked(
        [ElementsAtMostOnce(grid, [row + col * 3 for col in range(3)]) for row in range(3)]
        + [ElementsAtMostOnce(grid, [row + col * 3 for row in range(3)]) for col in range(3)]
    )
    grid.add_gtees_checked([Guarantee(1, frozenset((row, row + 3)), 3, 3) for row in (0, 1)])
    peers = solve_fish._group_peers(grid)
    bases = solve_fish.guarantee_masks(grid)[1]

    below = 1 << 2
    square = sum(1 << cell for cell in (0, 1, 3, 4))
    assert solve_fish._every_place_fits(bases, square, peers)
    assert not solve_fish._every_place_fits(bases, square | below, peers)
