"""The searches behind the techniques against plain enumeration.

Each gives up as early as it can, so what matters is that it still finds
everything, in the order of the enumeration, which decides what is logged.
"""
import random
from itertools import combinations

from gridsolver.abstract_grids.grid import Grid
from gridsolver.rules.unique import ElementsAtMostOnce
from gridsolver.solver.solve_als import iter_als
from gridsolver.solver.solve_chain import _follow, _way_back
from gridsolver.solver.solve_guarantees import _hidden_tuples
from gridsolver.solver.solve_naked_tuples import _joined_sets, remove_naked_tuples


def _bits(dice: random.Random, width: int, most: int) -> int:
    return sum(1 << bit for bit in dice.sample(range(width), dice.randint(1, most)))


def _union(masks) -> int:
    union = 0
    for mask in masks:
        union |= mask
    return union


def test_joined_sets_are_all_choices_with_enough_cells():
    dice = random.Random(1)
    found = 0
    for _ in range(300):
        sets = [(values, dice.choice((1, 1, 1, 2, 3))) for values in {_bits(dice, 9, 4) for _ in range(dice.randint(1, 8))}]
        size = dice.randint(1, len(sets))
        most = sum(sorted((cells for _, cells in sets), reverse=True)[:size])
        expected = [
            (union, count)
            for chosen in combinations(sets, size)
            if (union := _union(values for values, _ in chosen)).bit_count() <= (count := sum(cells for _, cells in chosen))
        ]
        assert list(_joined_sets(sets, size, most)) == expected
        found += len(expected)
    assert found > 100


def test_a_naked_tuple_makes_room_for_smaller_ones_in_later_groups():
    """A caller that starts at five sets still finds the pair which that tuple leaves behind."""
    ring = [{1, 2}, {2, 3}, {3, 4}, {4, 5}, {5, 1}]    # five cells for five values
    grid = Grid(1, 9, max_elem=9)
    groups = [frozenset(range(7)), frozenset((5, 7, 8))]
    grid.add_rules_checked([ElementsAtMostOnce(grid, cells) for cells in groups])
    for cell, possible in enumerate([*ring, {1, 6, 7}, {6, 7, 8, 9}, {6, 7}, {6, 7, 8}]):
        grid._candidates[cell].intersection_update(possible)
    grid._rule_cache["unique_rule_cells"] = groups     # in this order

    remove_naked_tuples(grid, 5)
    assert grid._candidates[5] == {1, 6, 7}            # nothing for fewer sets

    remove_naked_tuples(grid, 10, 5)
    assert grid._candidates[5] == {6, 7}
    assert grid._candidates[8] == {8}


def test_hidden_tuples_are_all_choices_of_values_with_few_enough_cells():
    dice = random.Random(2)
    found = 0
    for _ in range(400):
        offers = [(_bits(dice, 8, 4), 1 << dice.randint(1, 7)) for _ in range(dice.randint(1, 9))]
        size = dice.randint(2, 4)

        def tuples(count):
            return [
                (_union(cells for cells, _ in chosen), _union(value for _, value in chosen))
                for chosen in combinations(offers, count)
                if _union(value for _, value in chosen).bit_count() == count
            ]

        # Fewer cells than values are a contradiction, see below.
        if any(cells.bit_count() < count for count in range(2, size + 1) for cells, _ in tuples(count)):
            continue
        expected = [(cells, values) for cells, values in tuples(size) if cells.bit_count() <= size]
        assert list(_hidden_tuples(offers, size)) == expected
        first = dice.sample(offers, min(2, len(offers)))
        news = {
            (_union(cells for cells, _ in chosen), _union(value for _, value in chosen))
            for chosen in combinations(offers, size) if any(offer in first for offer in chosen)
        }
        assert set(_hidden_tuples(offers, size, first)) == news & set(expected)
        found += len(expected)
    assert found > 50


def test_fewer_cells_than_values_are_told_at_once():
    one_cell, two_cells = 0b001, 0b110
    offers = [(one_cell, 1 << 1), (one_cell, 1 << 2), (two_cells, 1 << 3)]

    assert next(_hidden_tuples(offers, 2)) == (one_cell, 1 << 1 | 1 << 2)
    assert next(_hidden_tuples(offers, 3)) == (one_cell, 1 << 1 | 1 << 2)


def test_almost_locked_sets_hold_one_value_more_than_cells():
    dice = random.Random(3)
    for _ in range(300):
        values = [_bits(dice, 6, 4) for _ in range(9)]
        cells = dice.sample(range(9), dice.randint(1, 9))
        overlap = dice.choice((-1, _bits(dice, 6, 2)))
        assert list(iter_als(cells, values, overlap)) == [
            (_union(1 << cell for cell in chosen), union)
            for count in (1, 2, 3)
            for chosen in combinations(cells, count)
            if (union := _union(values[cell] for cell in chosen)).bit_count() == count + 1 and union & overlap
        ]


def test_links_are_followed_in_turn_and_level_by_level():
    dice = random.Random(4)
    for _ in range(200):
        count = dice.randint(2, 15)

        def links():
            linked = [[] for _ in range(count)]
            for first, second in combinations(range(count), 2):
                if dice.random() < 1.5 / count:
                    linked[first].append(second)
                    linked[second].append(first)
            return linked

        strong, weak = links(), links()
        holds = dice.random() < .5
        true, false = _follow(0, holds, strong, weak)

        # The claims reached after so many links, one level after the other.
        levels, seen = [{(0, holds)}], {(0, holds)}
        while levels[-1]:
            reached = {(other, not kind) for claim, kind in levels[-1] for other in (weak if kind else strong)[claim]}
            levels.append(reached - seen)
            seen |= reached
        assert {(claim, True) for claim in true} | {(claim, False) for claim in false} == seen
        distance = {claim: level for level, claims in enumerate(levels) for claim in claims}
        for kind, claims in ((True, true), (False, false)):
            steps = [distance[claim, kind] for claim in claims]
            assert steps == sorted(steps)
            for claim in claims:
                way = _way_back(claim, kind, true, false)
                assert way[0] == claim and way[-1] == 0 and len(way) == distance[claim, kind] + 1
