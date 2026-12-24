"""Futoshiki: the rule for a row or column with its inequality signs."""
import random
from collections import Counter
from itertools import pairwise, permutations

import pytest

from gridsolver.abstract_grids.grid import Grid, SolveStatus
from gridsolver.grid_classes.futoshiki import Futoshiki
from gridsolver.rules.lines import LineRule
from gridsolver.rules.rules import InvalidGrid, RuleAlwaysSatisfied
from gridsolver.solver.propagation import propagate_basic


@pytest.mark.parametrize("n", range(1, 7))
def test_a_line_keeps_the_values_that_some_way_to_fill_it_uses(n):
    rng = random.Random(n)
    ends = Counter()
    for _ in range(300):
        signs = [rng.choice((-1, 0, 1)) for _ in range(n - 1)]
        share = rng.choice((0.4, 0.7, 0.9))
        grid = Grid(1, n, max_elem=n)
        for possible in grid._candidates:
            possible.intersection_update({value for value in possible if rng.random() < share} or {rng.randint(1, n)})
        ways = [
            values for values in permutations(range(1, n + 1))
            if all(value in possible for value, possible in zip(values, grid._candidates))
            and all((second - first) * sign >= 0 for (first, second), sign in zip(pairwise(values), signs))
        ]
        rule = LineRule(grid, range(n), signs)
        if not ways:
            ends["none"] += 1
            with pytest.raises(InvalidGrid) as error:
                rule.apply(grid._known, grid._candidates)
            assert error.value.cells == rule.cells
            continue
        if len(ways) == 1:
            ends["one"] += 1
            with pytest.raises(RuleAlwaysSatisfied):
                rule.apply(grid._known, grid._candidates)
        else:
            ends["several"] += 1
            assert rule.apply(grid._known, grid._candidates) == (False, None, None)
        assert list(grid._candidates) == [set(used) for used in zip(*ways)]
    assert n < 3 or min(ends[end] for end in ("none", "one", "several")) > 10, ends


def test_each_line_with_a_sign_has_its_rule():
    grid = Futoshiki(4)
    grid.ext_ineqs([((0, 0), (0, 1)), ((0, 2), (0, 1)), ((3, 3), (2, 3))])
    assert {(rule.cells, rule.signs) for rule in grid.get_rules_of_type(LineRule)} == {
        ((0, 4, 8, 12), (1, -1, 0)),    # row 0: 0 < 4 > 8
        ((12, 13, 14, 15), (0, 0, -1)),   # column 3: 14 > 15
    }
    loaded = Futoshiki(4)
    loaded.load("." * 16 + "<>----------" + "-----------" + ">")
    assert loaded == grid


def test_a_line_sees_its_signs_and_its_different_values_together():
    grid = Futoshiki(5)
    grid.ext_ineqs([((0, 0), (0, 1)), ((0, 2), (0, 1))])   # both neighbours of (0, 1) are smaller
    grid.get_candidates((0, 0)).intersection_update({2, 4})
    grid.get_candidates((0, 2)).intersection_update({2, 4})
    assert propagate_basic(grid) is SolveStatus.NONE
    assert grid[0, 1] == 5


def test_long_lines_go_without_the_rule():
    grid = Futoshiki(10)
    grid.ext_ineqs([((0, 0), (0, 1))])
    assert not grid.get_rules_of_type(LineRule)
