"""The links and the search of alternating inference chains.

A node, a value in some cells, is weakly linked to everything it rules out:
through houses, through explicit relations and through partial groups alike.
"""
import random
from collections import deque

import pytest

from gridsolver.abstract_grids.grid import Grid
from gridsolver.grid_classes.sudoku import Sudoku
from gridsolver.rules.uneq import UneqRule
from gridsolver.rules.unique import ElementsAtMostOnce
from gridsolver.solver import solve_aic
from gridsolver.solver.candidate_topology import CandidateTopology, iter_cells


def _pairs(topology: CandidateTopology) -> list[tuple[int, int, int]]:
    """The weak links between cells for the same value, each cell's in order: (cell, other cell, value)."""
    number = {
        (1 << cell, value): index
        for index, (cell, value) in enumerate(
            (cell, value)
            for value in range(1, topology.grid.max_elem + 1)
            for cell in iter_cells(topology.candidate_masks[value])
        )
    }
    nodes = list(number)
    losing = [topology.visible_from_mask(cells) & topology.candidate_masks[value] for cells, value in nodes]
    return [
        (cells.bit_length() - 1, nodes[other][0].bit_length() - 1, value)
        for (cells, value), linked in zip(nodes, solve_aic._weak_links(topology, number, losing))
        for other in linked
        if nodes[other][1] == value
    ]


def test_cells_of_a_sudoku_are_linked_through_their_houses():
    topology = CandidateTopology.build(Sudoku(2, 2, 2, 2))
    pairs = _pairs(topology)

    assert len(pairs) == len(set(pairs)) == 16 * 7 * 4
    assert all(topology.house_peer_masks[cell] >> other & 1 for cell, other, _ in pairs)


@pytest.mark.parametrize("rules", (
    lambda grid: (UneqRule(grid, origin_cell=0, rel_cells=[2]),),
    lambda grid: (ElementsAtMostOnce(grid, cells=[0, 2]),),
    lambda grid: (UneqRule(grid, origin_cell=0, rel_cells=[2]), ElementsAtMostOnce(grid, cells=[0, 2])),
))
def test_cells_that_differ_without_a_house_are_linked_once(rules):
    grid = Grid(1, 3, max_elem=3)
    grid.add_rules_checked(rules(grid))
    topology = CandidateTopology.build(grid)

    assert topology.houses == ()
    assert sorted(_pairs(topology)) == sorted((*pair, value) for pair in ((0, 2), (2, 0)) for value in range(1, 4))


def _chain_from(start, strong, weak, losing, nodes):
    """The end and length of the first chain from ``start`` that removes something, by a plain queue."""
    visited = {(start, False)}
    queue = deque()
    for other in strong[start]:
        visited.add((other, True))
        queue.append((other, True, 1))
    while queue:
        index, true, depth = queue.popleft()
        if (
            true and depth >= 3 and index != start
            and nodes[index][1] == nodes[start][1] and losing[start] & losing[index]
        ):
            return index, depth
        if depth < solve_aic._MAX_DEPTH:
            for other in (weak if true else strong)[index]:
                if (other, not true) not in visited:
                    visited.add((other, not true))
                    queue.append((other, not true, depth + 1))
    return None


def test_all_searches_at_once_find_the_first_start_of_a_chain():
    dice = random.Random(11)
    found = set()
    for _ in range(400):
        count = dice.randint(3, 40)

        def links(share):
            linked = [[] for _ in range(count)]
            for first in range(count):
                for second in range(first):
                    if dice.random() < share / count:
                        linked[first].append(second)
                        linked[second].append(first)
            return linked

        strong, weak = links(1.5), links(2)
        nodes = [(1 << index, dice.randint(1, 3)) for index in range(count)]
        losing = [sum(1 << cell for cell in range(10) if dice.random() < .15) for _ in nodes]
        chains = [_chain_from(start, strong, weak, losing, nodes) for start in range(count)]
        first = next((start for start, chain in enumerate(chains) if chain), None)

        assert solve_aic._first_start(strong, weak, losing, nodes) == first
        if first is not None:
            assert solve_aic._shortest_chain(first, strong, weak, losing, nodes) == chains[first]
            found.add(chains[first][1])
        else:
            found.add(None)
    assert found == {None, 3, 5, 7, 9}
