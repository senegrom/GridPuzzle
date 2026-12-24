"""Items that each need a place of their own, and the naked tuples found that way."""
import logging
import random
import re
from ast import literal_eval
from itertools import permutations

import pytest

from gridsolver.abstract_grids.grid import Grid
from gridsolver.rules.matching import strong_components, tight_groups
from gridsolver.rules.rules import InvalidGrid
from gridsolver.rules.unique import ElementsAtMostOnce
from gridsolver.solver import solver
from gridsolver.solver.solve_naked_tuples import remove_naked_tuples


def ways_to_place(places, count):
    """By trying: a place of its own for every item."""
    return [way for way in permutations(range(count), len(places)) if all(mask >> place & 1 for mask, place in zip(places, way))]


def test_groups_leave_each_item_the_places_that_some_way_uses():
    rng = random.Random(1)
    impossible = 0
    for _ in range(1500):
        count = rng.randint(1, 6)
        places = [sum(1 << place for place in rng.sample(range(count), rng.randint(1, min(count, 4))))
                  for _ in range(rng.randint(1, count))]
        ways = ways_to_place(places, count)
        groups = tight_groups(places)
        if groups is None:
            impossible += 1
            assert not ways
            continue
        assert sorted(item for items, _ in groups for item in items) == list(range(len(places)))
        gone = 0
        for index, (items, taken) in enumerate(groups):
            for item in items:
                assert places[item] & ~gone == sum(1 << place for place in {way[item] for way in ways})
            for way in ways:   # whatever way is taken; the last group may have places to spare
                assert index == len(groups) - 1 or sum(1 << way[item] for item in items) == taken
            gone |= taken
    assert impossible > 50


def test_components_are_numbered_against_the_arrows():
    rng = random.Random(2)
    for _ in range(300):
        n = rng.randint(1, 8)
        arrows = [rng.sample(range(n), rng.randint(0, min(n, 2))) for _ in range(n)]
        reached = [{node} for node in range(n)]
        for _ in range(n):
            for node in range(n):
                reached[node].update(*(reached[other] for other in arrows[node]))
        component = strong_components(arrows)
        for node in range(n):
            for other in reached[node]:
                assert (component[other] == component[node]) == (node in reached[other])
                assert component[other] <= component[node]


def house(*candidates, max_elem=None):
    grid = Grid(1, len(candidates), max_elem=max_elem or len(candidates))
    grid.add_rule_checked(ElementsAtMostOnce(grid, range(len(candidates))))
    for possible, wanted in zip(grid._candidates, candidates):
        possible.intersection_update(wanted)
    return grid


def test_a_tuple_of_any_size_is_found():
    # Six cells for 1 to 6, of which no two or three or four or five form a tuple; the others keep 7 to 9.
    ring = [{1, 2}, {2, 3}, {3, 4}, {4, 5}, {5, 6}, {6, 1}]
    grid = house(*ring, *[set(range(1, 10))] * 3)
    remove_naked_tuples(grid)
    assert list(grid._candidates) == [*ring, {7, 8, 9}, {7, 8, 9}, {7, 8, 9}]


def test_a_hidden_tuple_is_a_naked_one_of_the_other_cells():
    grid = house({1, 2, 3, 4}, {1, 2, 3, 5}, {3, 4, 5}, {3, 4, 5}, {3, 4, 5})   # 1 and 2 only in the first two
    remove_naked_tuples(grid)
    assert list(grid._candidates) == [{1, 2}, {1, 2}, {3, 4, 5}, {3, 4, 5}, {3, 4, 5}]


def test_a_group_smaller_than_the_domain_may_have_values_to_spare():
    grid = house({1, 2}, {1, 2}, {1, 2, 3, 4}, {3, 4, 5}, max_elem=6)
    remove_naked_tuples(grid)
    assert list(grid._candidates) == [{1, 2}, {1, 2}, {3, 4}, {3, 4, 5}]


def test_more_cells_than_values_are_a_contradiction():
    grid = house({1, 2}, {1, 2}, {1, 2}, {1, 2, 3, 4})
    with pytest.raises(InvalidGrid):
        remove_naked_tuples(grid)


def test_the_log_names_the_tuple(caplog):
    caplog.set_level(logging.DEBUG, logger="gridsolver")
    grid = house({1, 2}, {1, 2}, {1, 2, 3, 4}, {3, 4})
    with solver._lg.solve_context(-1):
        remove_naked_tuples(grid)
    [line] = [record.getMessage() for record in caplog.records if "NakedTuple" in record.getMessage()]
    assert "NakedTuple@2 - (0, 2): {1, 2} in [(0, 0), (0, 1)] - removed {1, 2} from {1, 2, 3, 4}" in line


def test_the_log_tells_only_what_a_cell_still_had(caplog):
    caplog.set_level(logging.DEBUG, logger="gridsolver")
    # The middle cell is in two groups, and the pairs of both hold a 2.
    grid = Grid(1, 5, max_elem=5)
    for cells in ((0, 1, 2), (2, 3, 4)):
        grid.add_rule_checked(ElementsAtMostOnce(grid, cells))
    for possible, wanted in zip(grid._candidates, ({1, 2}, {1, 2}, {1, 2, 3}, {2, 4}, {2, 4})):
        possible.intersection_update(wanted)
    with solver._lg.solve_context(-1):
        remove_naked_tuples(grid)
    told = [
        tuple(map(literal_eval, re.search(r"removed ({.*?}) from ({.*?})", record.getMessage()).groups()))
        for record in caplog.records if "NakedTuple" in record.getMessage()
    ]
    assert all(gone <= possible for gone, possible in told)
    assert sorted(value for gone, _ in told for value in gone) == [1, 2]
