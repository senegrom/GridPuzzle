"""Futoshiki: a row or column with its inequality signs."""

from collections import defaultdict
from collections.abc import Iterable, MutableSequence, Sequence

from gridsolver.abstract_grids.gridsize_container import GridSizeContainer
from gridsolver.rules.rules import Guarantee, IdxType, InvalidGrid, Rule, RuleAlwaysSatisfied


class LineRule(Rule):
    """The values along a line are all different, and rise and fall as its signs say.

    ``ElementsAtMostOnce`` and ``IneqRule`` take one of the two at a time. In
    ``a > b < c`` the larger of a and c is above two different values.
    """

    __slots__ = ("signs",)

    def __init__(self, gsz: GridSizeContainer, cells: Iterable[IdxType], signs: Sequence[int]) -> None:
        """``signs`` has 1 where the value rises from a cell to the next, -1 where it falls, else 0."""
        super().__init__(gsz, cells, None)
        self.signs = tuple(signs)

    def apply(
        self,
        known: MutableSequence[int],
        candidates: tuple[set[int], ...],
        guarantees: Iterable[Guarantee] | None = None,
    ) -> tuple[bool, None, None]:
        possible = [candidates[cell] for cell in self.cells]
        # Fill the line cell by cell. For the cells to come only the values
        # taken matter, and the last one if a sign follows. ``layers`` has for
        # each such state after a cell the states before it and the value.
        layers = []
        states: Iterable[tuple[int, int]] = ((0, 0),)
        sign = 0
        for values, next_sign in zip(possible, (*self.signs, 0)):
            layer = defaultdict(list)
            for state in states:
                taken, last = state
                for value in values:
                    if not taken >> value & 1 and (value - last) * sign >= 0:
                        layer[taken | 1 << value, value if next_sign else 0].append((state, value))
            layers.append(layer)
            states, sign = layer, next_sign
        if not states:
            raise InvalidGrid(cells=self.cells)

        # Back from the end, over the values that lead there.
        for values, layer in zip(reversed(possible), reversed(layers)):
            steps = [step for state in states for step in layer[state]]
            values.intersection_update([value for _, value in steps])
            states = {state for state, _ in steps}
        if all(len(values) == 1 for values in possible):
            raise RuleAlwaysSatisfied()
        return False, None, None

    def __hash__(self) -> int:
        return hash((super().__hash__(), self.signs))

    def __eq__(self, other: object) -> bool:
        return super().__eq__(other) and self.signs == other.signs
