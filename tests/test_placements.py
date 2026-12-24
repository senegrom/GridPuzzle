"""Pandiagonal Latin squares: the placements of one value, and the rule that keeps to them."""
import random
from collections import Counter
from itertools import permutations

import pytest

from gridsolver.abstract_grids.grid import Grid
from gridsolver.grid_classes.latins_square import PandiagonalLatinSquare
from gridsolver.rules.placements import PlacementsRule, pandiagonal_placements
from gridsolver.rules.rules import InvalidGrid
from gridsolver.solver.solver import QUIET, solve
from gridsolver.util import iter_bits


@pytest.mark.parametrize("n", range(1, 8))
def test_the_placements_are_those_of_a_brute_force(n):
    expected = {
        sum(1 << row + n * col for row, col in enumerate(cols))
        for cols in permutations(range(n))
        if len({(col - row) % n for row, col in enumerate(cols)}) == n
        and len({(col + row) % n for row, col in enumerate(cols)}) == n
    }
    placements = pandiagonal_placements(n)
    assert len(placements) == len(expected)
    assert set(placements) == expected


@pytest.mark.parametrize("n, count", [(8, 0), (9, 0), (10, 0), (11, 88), (12, 0), (13, 4524)])
def test_the_number_of_placements_is_the_known_one(n, count):
    # Queens on a torus: https://oeis.org/A007705
    assert len(pandiagonal_placements(n)) == count


@pytest.mark.parametrize("n, seed", [(5, 1), (7, 2)])
def test_the_rule_keeps_what_some_placement_uses(n, seed):
    rng = random.Random(seed)
    placements = pandiagonal_placements(n)
    outcomes = Counter()
    for _ in range(300):
        # The cells of some placements for every value, and a few others.
        candidates = [{rng.randint(1, n)} for _ in range(n * n)]
        count = rng.randint(2, 7)
        for value in range(1, n + 1):
            for mask in rng.sample(placements, count):
                for cell in iter_bits(mask):
                    candidates[cell].add(value)
        fitting = [tuple(mask for mask in placements if all(value in candidates[cell] for cell in iter_bits(mask)))
                   for value in range(1, n + 1)]
        expected = [{value for value, masks in enumerate(fitting, 1) if any(mask >> cell & 1 for mask in masks)}
                    for cell in range(n * n)]
        grid = Grid(n)
        for possible, wanted in zip(grid._candidates, candidates):
            possible.intersection_update(wanted)
        rule = PlacementsRule(grid, [placements] * n)
        if all(fitting) and all(expected):
            outcomes["possible"] += 1
            _, (narrowed,), _ = rule.apply(grid._known, grid._candidates)
            assert list(grid._candidates) == expected
            assert narrowed.placements == tuple(fitting)
            assert narrowed.apply(grid._known, grid._candidates) == (False, None, None)
        else:
            outcomes["impossible"] += 1
            with pytest.raises(InvalidGrid):
                rule.apply(grid._known, grid._candidates)
    assert min(outcomes["possible"], outcomes["impossible"]) > 20, outcomes


def test_both_solutions_are_found():
    # In a pandiagonal 5 x 5 square each row is the one above, moved by 2 or by 3 cells.
    grid = PandiagonalLatinSquare(5)
    for col in range(5):
        grid[0, col] = col + 1
    assert {tuple(solution) for solution in solve(grid, log_level=QUIET)} == {
        tuple((col - shift * row) % 5 + 1 for col in range(5) for row in range(5)) for shift in (2, 3)
    }


@pytest.mark.parametrize("n", (2, 3, 4, 6, 8, 9))
def test_no_board_that_2_or_3_divides_has_a_solution(n):
    assert solve(PandiagonalLatinSquare(n), log_level=QUIET) == set()
