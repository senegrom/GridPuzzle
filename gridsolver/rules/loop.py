"""One closed loop along the lines of a board: the whole of Slitherlink in one rule."""

from collections import Counter
from collections.abc import Iterable, MutableSequence, Sequence
from functools import cache
from itertools import product

from gridsolver.abstract_grids.gridsize_container import GridSizeContainer
from gridsolver.rules.rules import Guarantee, InvalidGrid, Rule, RuleAlwaysSatisfied


@cache
def _consequences(clue: int | None, sides: tuple[int, ...]) -> tuple[tuple[int, int, int], ...] | None:
    """What a clue, or a crossing (None), adds to what is known about the areas around it.

    ``sides`` holds the clue's cell and its four neighbours, or the four cells
    around a crossing in turn. Areas whose sides are known relative to each
    other share a group: 2 * group, plus 1 if opposite to the group's first.
    The result lists pairs of positions that are on the same side (0) or on
    different ones (1) in every way that fits; None if no way fits.
    """
    groups = 1 + max(sides) // 2
    ways = []
    for flips in product((0, 1), repeat=groups - 1):
        inside = [(0, *flips)[side >> 1] ^ side & 1 for side in sides]
        if clue is None:   # the loop does not cross itself
            fits = not inside[0] == inside[2] != inside[1] == inside[3]
        else:
            fits = sum(other != inside[0] for other in inside[1:]) == clue
        if fits:
            ways.append(inside)
    if not ways:
        return None

    news = []
    firsts = [sides.index(2 * group) for group in range(groups)]
    for index, second in enumerate(firsts):
        for first in firsts[:index]:
            relations = {way[first] ^ way[second] for way in ways}
            if len(relations) == 1:
                news.append((first, second, relations.pop()))
                break
    return tuple(news)


class BoardLoopRule(Rule):
    """The lines of a board that form one loop, which uses each clue's number of lines around it.

    A cell of the grid is a line, 2 if the loop uses it, else 1: first the
    horizontal lines row by row, then the vertical ones.

    The loop has an inside and an outside, and it uses a line exactly when the
    areas beside the line are on different sides. So the rule keeps groups of
    areas whose sides are known relative to each other, adds what clues and
    crossings say about them until nothing new follows, and reads the lines off.
    What remains is to keep the loop from closing too early, and in one piece.
    """

    __slots__ = ("clues", "_areas", "_beside", "_ends", "_places", "_places_at")

    def __init__(self, gsz: GridSizeContainer, clues: Sequence[Sequence[int | None]]) -> None:
        self.clues = tuple(map(tuple, clues))
        rows, cols = len(self.clues), len(self.clues[0])
        outside = rows * cols

        def area(row: int, col: int) -> int:
            return row * cols + col if 0 <= row < rows and 0 <= col < cols else outside

        def above(row: int, col: int) -> int:
            return row * cols + col

        def left_of(row: int, col: int) -> int:
            return (rows + 1) * cols + row * (cols + 1) + col

        horizontal = tuple(product(range(rows + 1), range(cols)))
        vertical = tuple(product(range(rows), range(cols + 1)))
        super().__init__(gsz, range(len(horizontal) + len(vertical)), None)
        self._areas = (
            *((area(row - 1, col), area(row, col)) for row, col in horizontal),
            *((area(row, col - 1), area(row, col)) for row, col in vertical),
        )
        beside: list[list[int]] = [[] for _ in range(outside + 1)]
        for first, second in self._areas:
            beside[first].append(second)
            beside[second].append(first)
        self._beside = tuple(map(tuple, beside))
        self._ends = (
            *(((row, col), (row, col + 1)) for row, col in horizontal),
            *(((row, col), (row + 1, col)) for row, col in vertical),
        )
        # Clue, areas and lines of each place that says something; at the
        # border the loop cannot cross itself.
        self._places = (
            *(
                (
                    clue,
                    (area(row, col), area(row - 1, col), area(row, col + 1), area(row + 1, col), area(row, col - 1)),
                    (above(row, col), left_of(row, col + 1), above(row + 1, col), left_of(row, col)),
                )
                for row, clue_row in enumerate(self.clues)
                for col, clue in enumerate(clue_row)
                if clue is not None
            ),
            *(
                (
                    None,
                    (area(row - 1, col - 1), area(row - 1, col), area(row, col), area(row, col - 1)),
                    (left_of(row - 1, col), above(row, col), left_of(row, col), above(row, col - 1)),
                )
                for row, col in product(range(1, rows), range(1, cols))
            ),
        )
        places_at: list[dict[int, None]] = [{} for _ in range(outside + 1)]
        for place, (_, around, _) in enumerate(self._places):
            for number in around:
                places_at[number][place] = None
        self._places_at = tuple(places_at)

    def apply(
        self,
        known: MutableSequence[int],
        candidates: tuple[set[int], ...],
        guarantees: Iterable[Guarantee] | None = None,
    ) -> tuple[bool, None, None]:
        side = self._sides(candidates)
        undecided = False
        for line, (first, second) in enumerate(self._areas):
            across = side[first] ^ side[second]
            if across > 1:
                undecided = True
            elif len(candidates[line]) > 1:
                candidates[line].discard(2 - across)

        used = [line for line in self.cells if 1 not in candidates[line]]
        partner: dict[tuple[int, int], tuple[int, int]] = {}   # the other end of the piece that ends here
        pieces = closed = 0
        for line in used:
            first, second = self._ends[line]
            start, end = partner.get(first, first), partner.get(second, second)
            if start == second:
                closed += 1
            else:
                pieces += 1 - (first in partner) - (second in partner)
                partner[start], partner[end] = end, start
        if not undecided:
            if closed != 1:
                raise InvalidGrid()
            raise RuleAlwaysSatisfied()
        if used:
            inside = self._may_be_inside(side, used[0])
            for line, areas in enumerate(self._areas):
                if inside.isdisjoint(areas):
                    candidates[line].discard(2)   # leaves nothing to a used line: there is no loop
        for line, (first, second) in enumerate(self._ends):
            if len(candidates[line]) > 1 and (closed or pieces > 1 and partner.get(first) == second):
                candidates[line].discard(2)
        return False, None, None

    def weights(self, candidates: tuple[set[int], ...]) -> list[int]:
        """Per line how much there is to learn from it: for how many areas at least it tells at once on which side they are."""
        groups = [number >> 1 for number in self._sides(candidates)]
        sizes = Counter(groups)
        return [min(sizes[groups[first]], sizes[groups[second]]) for first, second in self._areas]

    def _sides(self, candidates: tuple[set[int], ...]) -> list[int]:
        """Per area 2 * group, plus 1 if opposite to the group's first area."""
        side = list(range(0, 2 * len(self._places_at), 2))
        groups = [[area] for area in range(len(side))]
        waiting = dict.fromkeys(range(len(self._places)))

        def join(first: int, second: int, across: int) -> bool:
            change = side[first] ^ side[second] ^ across
            if change <= 1:
                return change == 0
            larger, smaller = side[first] >> 1, side[second] >> 1
            if len(groups[larger]) < len(groups[smaller]):
                larger, smaller = smaller, larger
            for area in groups[smaller]:
                side[area] ^= change
                waiting.update(self._places_at[area])
            groups[larger] += groups[smaller]
            return True

        for line, (first, second) in enumerate(self._areas):
            possible = candidates[line]
            if not possible or len(possible) == 1 and not join(first, second, 2 in possible):
                raise InvalidGrid(cells=(line,))
        while waiting:
            place, _ = waiting.popitem()
            clue, around, lines = self._places[place]
            numbers: dict[int, int] = {}
            pattern = tuple(
                numbers.setdefault(side[area] >> 1, 2 * len(numbers) | side[area] & 1) ^ side[area] & 1
                for area in around
            )
            news = _consequences(clue, pattern)
            if news is None or not all(join(around[i], around[j], across) for i, j, across in news):
                raise InvalidGrid(cells=lines)
        return side

    def _may_be_inside(self, side: list[int], line: int) -> set[int]:
        """The areas that can be inside if the loop uses the line, since the inside hangs together."""
        outside = side[-1]
        waiting = [area for area in self._areas[line] if side[area] != outside]
        reached = set(waiting)
        while waiting:
            for area in self._beside[waiting.pop()]:
                if area not in reached and side[area] != outside:
                    reached.add(area)
                    waiting.append(area)
        return reached

    def __hash__(self) -> int:
        return hash((super().__hash__(), self.clues))

    def __eq__(self, other: object) -> bool:
        return super().__eq__(other) and self.clues == other.clues
