"""Alternating inference chains with grouped strong links.

A node says that a value is in one of its cells, up to three. At least one of
two strongly linked nodes is true, at most one of two weakly linked ones. A
chain of links that begins and ends with a strong one and takes both kinds in
turn shows that its first or its last node is true. If both are about the same
value, no cell that sees all cells of both can hold it.
"""
from gridsolver.abstract_grids.grid import Grid
from gridsolver.rules.rules import InvalidGrid
from gridsolver.solver.candidate_topology import CandidateTopology, iter_cells
from gridsolver.solver.logger import CoordToString
from gridsolver.solver.solver_log import lg as _lg

# The cells as a bitset, and the value.
type Node = tuple[int, int]

_MAX_DEPTH = 9


# noinspection PyProtectedMember
def alternating_inference_chain(
    grid: Grid,
    topology: CandidateTopology | None = None,
) -> None:
    """Remove a value from one cell by the first chain that allows it."""
    topology = CandidateTopology.build(grid) if topology is None else topology
    topology.validate_for(grid)
    links = _strong_links(topology)
    if not links:
        return

    # Every node of a chain has a strong link, so the others are left out.
    nodes = list(links)
    number = {node: index for index, node in enumerate(nodes)}
    strong = [[number[node] for node in linked] for linked in links.values()]
    losing = [
        topology.visible_from_mask(cells) & topology.candidate_masks[value]
        for cells, value in nodes
    ]
    weak = _weak_links(topology, number, losing)
    start = _first_start(strong, weak, losing, nodes)
    if start is None:
        return

    end, depth = _shortest_chain(start, strong, weak, losing, nodes)
    target = next(iter_cells(losing[start] & losing[end]))
    value = nodes[start][1]
    coord = CoordToString(grid.rows)
    _lg.on and _lg.logr(
        "AIC",
        f"{value} removed (chain len {depth}: "
        f"{coord(tuple(iter_cells(nodes[start][0])))}.."
        f"{coord(tuple(iter_cells(nodes[end][0])))})",
        coord(target),
    )
    grid._candidates[target].discard(value)
    if not grid._candidates[target]:
        raise InvalidGrid()


def _strong_links(topology: CandidateTopology) -> dict[Node, dict[Node, None]]:
    """The strongly linked nodes, in the order they are found."""
    links: dict[Node, dict[Node, None]] = {}

    def add(first: Node, second: Node) -> None:
        links.setdefault(first, {})[second] = None
        links.setdefault(second, {})[first] = None

    values = range(1, topology.grid.max_elem + 1)
    places = [[house & topology.candidate_masks[value] for value in values] for house in topology.house_masks]
    # The last two places of a value in a complete house.
    for in_house in places:
        for value, cells in zip(values, in_house):
            if cells.bit_count() == 2:
                first, second = iter_cells(cells)
                add((1 << first, value), (1 << second, value))

    # The two candidates of a cell.
    for cell, possible in enumerate(topology.candidate_value_masks):
        if possible.bit_count() == 2:
            first, second = iter_cells(possible)
            add((1 << cell, first), (1 << cell, second))

    # The places of a value within a second house, and those outside of it.
    for house, in_house in zip(topology.house_masks, places):
        for value, cells in zip(values, in_house):
            if not 3 <= cells.bit_count() <= 6:
                continue
            for other in topology.house_masks:
                inside = cells & other
                outside = cells & ~other
                if inside and outside and max(inside.bit_count(), outside.bit_count()) <= 3:
                    add((inside, value), (outside, value))
    return links


def _weak_links(
    topology: CandidateTopology,
    number: dict[Node, int],
    losing: list[int],
) -> list[list[int]]:
    """For each node the numbers of those that are false if it is true.

    These are the same value in a cell that sees all of its cells, house by
    house, the other values of its cell, and groups that its cell sees.
    """
    singles = [0] * len(topology.candidate_masks)
    groups = []
    for (cells, value), index in number.items():
        if cells.bit_count() == 1:
            singles[value] |= cells
        else:
            groups.append((index, value))

    weak = []
    for (cells, value), index in number.items():
        rest = losing[index] & singles[value]
        found = []
        if cells.bit_count() == 1:
            for house in topology.house_masks:
                if house & cells:
                    found += iter_cells(rest & house)
                    rest &= ~house
        found += iter_cells(rest)
        numbers = [number[1 << cell, value] for cell in found]
        if cells.bit_count() == 1:
            for other, places in enumerate(singles):
                if places & cells and other != value:
                    numbers.append(number[cells, other])
        weak.append(numbers)
    for group, value in groups:
        for cell in iter_cells(losing[group] & singles[value]):
            weak[number[1 << cell, value]].append(group)
    return weak


def _first_start(
    strong: list[list[int]],
    weak: list[list[int]],
    losing: list[int],
    nodes: list[Node],
) -> int | None:
    """The first node from which a chain removes something.

    Most states have no chain, and many nodes to start from. So the searches
    from all of them go on at once: each node has two bitsets of starts, those
    whose chains find it true and those whose chains find it false.
    """
    # Which starts lose their value in a cell where this node does too.
    seeing: dict[tuple[int, int], int] = {}
    for index, (_, value) in enumerate(nodes):
        for cell in iter_cells(losing[index]):
            seeing[cell, value] = seeing.get((cell, value), 0) | 1 << index
    meeting = []
    for index, (_, value) in enumerate(nodes):
        starts = 0
        for cell in iter_cells(losing[index]):
            starts |= seeing[cell, value]
        meeting.append(starts & ~(1 << index))

    false = [1 << index for index in range(len(nodes))]
    true = _spread(strong, false, [0] * len(nodes))
    # The rules know what a single link means.
    at_once = true
    for _ in range(_MAX_DEPTH // 2):
        false = _spread(weak, true, false)
        true = _spread(strong, false, true)

    starts = 0
    for found, single, useful in zip(true, at_once, meeting):
        starts |= found & ~single & useful
    return next(iter_cells(starts), None)


def _spread(links: list[list[int]], source: list[int], reached: list[int]) -> list[int]:
    """Add to what has reached each node what is at its neighbours."""
    result = []
    for starts, linked in zip(reached, links):
        for index in linked:
            starts |= source[index]
        result.append(starts)
    return result


def _shortest_chain(
    start: int,
    strong: list[list[int]],
    weak: list[list[int]],
    losing: list[int],
    nodes: list[Node],
) -> tuple[int, int]:
    """End and length of the first of the shortest chains from ``start`` that remove something."""
    true: set[int] = set()
    false = {start}
    edge = [start]
    for depth in range(1, _MAX_DEPTH + 1):
        links, seen = (strong, true) if depth % 2 else (weak, false)
        reached = []
        for index in edge:
            for other in links[index]:
                if other in seen:
                    continue
                seen.add(other)
                reached.append(other)
                if (
                    depth % 2
                    and depth > 1
                    and other != start
                    and nodes[other][1] == nodes[start][1]
                    and losing[start] & losing[other]
                ):
                    return other, depth
        edge = reached
    raise RuntimeError("The start of a chain leads nowhere")
