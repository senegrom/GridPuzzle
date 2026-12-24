"""KenKen cages: every way to fill one."""

from collections.abc import Iterable, MutableSequence, Sequence
from math import prod
from operator import contains

from gridsolver.abstract_grids.gridsize_container import GridSizeContainer
from gridsolver.rules.rules import Guarantee, IdxType, InvalidGrid, Rule, RuleAlwaysSatisfied

# Published cages have a few ways, the largest one seen 2,734. Without this
# limit a dozen cells to be added up on a large board would have millions.
MOST_WAYS = 3_000


def _in_reach(operator: str, target: int, way: tuple[int, ...], missing: int, max_elem: int) -> bool:
    """Whether ``missing`` more values can bring a cage that starts with ``way`` to its target."""
    match operator:
        case "+":
            return missing <= target - sum(way) <= missing * max_elem
        case "*":
            rest, remainder = divmod(target, prod(way))
            return remainder == 0 and rest <= max_elem ** missing
        case "-":
            return missing > 0 or abs(way[0] - way[1]) == target
        case _:
            return missing > 0 or max(way) == min(way) * target


def cage_ways(
    gsz: GridSizeContainer, cells: Sequence[int], operator: str, target: int,
) -> list[tuple[int, ...]] | None:
    """Every way to fill the cage, a value per cell; None if there are more than ``MOST_WAYS``."""
    ways: list[tuple[int, ...]] = [()]
    for index, cell in enumerate(cells):
        # Cells of one row or column differ, in a cage as elsewhere.
        peers = [
            earlier for earlier, other in enumerate(cells[:index])
            if other % gsz.rows == cell % gsz.rows or other // gsz.rows == cell // gsz.rows
        ]
        ways = [
            (*way, value)
            for way in ways
            for value in range(1, gsz.max_elem + 1)
            if all(way[peer] != value for peer in peers)
            and _in_reach(operator, target, (*way, value), len(cells) - index - 1, gsz.max_elem)
        ]
        if len(ways) > MOST_WAYS:
            return None
    return ways


class CageRule(Rule):
    """The cells are filled in one of the given ways.

    The arithmetic rules look at one cell against the target. This one also
    sees what the other cells can still be.
    """

    __slots__ = ("ways",)

    def __init__(self, gsz: GridSizeContainer, cells: Iterable[IdxType], ways: Iterable[tuple[int, ...]]) -> None:
        super().__init__(gsz, cells, None)
        self.ways = tuple(ways)

    def apply(
        self,
        known: MutableSequence[int],
        candidates: tuple[set[int], ...],
        guarantees: Iterable[Guarantee] | None = None,
    ) -> tuple[bool, None, list[Guarantee]]:
        possible = [candidates[cell] for cell in self.cells]
        ways = [way for way in self.ways if all(map(contains, possible, way))]
        if not ways:
            raise InvalidGrid(cells=self.cells)
        for values, used in zip(possible, zip(*ways)):
            values.intersection_update(used)
        if len(ways) == 1:
            raise RuleAlwaysSatisfied()
        # What every way uses has its place in this cage.
        return False, None, [
            Guarantee(
                value,
                frozenset(cell for cell, values in zip(self.cells, possible) if value in values),
                self._rows,
                self._cols,
            )
            for value in sorted(set(ways[0]).intersection(*ways))
        ]

    def __hash__(self) -> int:
        return hash((super().__hash__(), self.ways))

    def __eq__(self, other: object) -> bool:
        return super().__eq__(other) and self.ways == other.ways
