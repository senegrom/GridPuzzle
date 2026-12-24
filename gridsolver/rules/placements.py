"""Pandiagonal Latin squares: the few ways to place one value on the whole board."""

from collections.abc import Iterable, MutableSequence, Sequence
from functools import cache, reduce
from operator import or_

from gridsolver.abstract_grids.gridsize_container import GridSizeContainer
from gridsolver.rules.rules import Guarantee, InvalidGrid, Rule, RuleAlwaysSatisfied
from gridsolver.util import iter_bits


@cache
def pandiagonal_placements(n: int) -> tuple[int, ...]:
    """Every choice of one cell in each row, column and broken diagonal of an n x n board.

    A choice is a mask of cells. There are few: 4,524 for n = 13, 88 for 11 and
    none where 2 or 3 divides n, but 140,692 for n = 17.
    """
    # With the first row's cell in the first column; shifts give the others.
    choices = [(1, 1, 1, 1)]
    for row in range(1, n):
        choices = [
            (cells | 1 << row + n * col, cols | 1 << col, falling | 1 << (col - row) % n, rising | 1 << (col + row) % n)
            for cells, cols, falling, rising in choices
            for col in range(n)
            if not (cols >> col | falling >> (col - row) % n | rising >> (col + row) % n) & 1
        ]
    board = (1 << n * n) - 1
    return tuple((cells << n * col | cells >> n * (n - col)) & board for cells, *_ in choices for col in range(n))


class PlacementsRule(Rule):
    """Every value stands on the cells of one of its placements.

    The rules of the lines see one line at a time. A value can still have a cell
    in each of them and no place on the board as a whole.
    """

    __slots__ = ("placements",)

    def __init__(self, gsz: GridSizeContainer, placements: Iterable[Sequence[int]]) -> None:
        """``placements`` lists, for each value from 1 on, masks of cells."""
        super().__init__(gsz, range(gsz.rows * gsz.cols), None)
        self.placements = tuple(map(tuple, placements))

    def apply(
        self,
        known: MutableSequence[int],
        candidates: tuple[set[int], ...],
        guarantees: Iterable[Guarantee] | None = None,
    ) -> tuple[bool, tuple[Rule, ...] | None, None]:
        cells_of = [0] * (self._max_elem + 1)
        for cell, possible in enumerate(candidates):
            for value in possible:
                cells_of[value] |= 1 << cell

        left = []
        for value, placements in enumerate(self.placements, 1):
            elsewhere = ~cells_of[value]
            fitting = [cells for cells in placements if not cells & elsewhere]
            if not fitting:
                raise InvalidGrid()
            for cell in iter_bits(cells_of[value] & ~reduce(or_, fitting)):
                candidates[cell].discard(value)
                if not candidates[cell]:
                    raise InvalidGrid(cells=(cell,))
            left.append(fitting)

        count = sum(map(len, left))
        if count == self._max_elem:
            raise RuleAlwaysSatisfied()
        if count == sum(map(len, self.placements)):
            return False, None, None
        return False, (PlacementsRule(GridSizeContainer(self._rows, self._cols, self._max_elem), left),), None

    def __hash__(self) -> int:
        return hash((super().__hash__(), tuple(map(len, self.placements))))

    def __eq__(self, other: object) -> bool:
        return super().__eq__(other) and self.placements == other.placements
