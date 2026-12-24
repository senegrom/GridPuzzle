from collections.abc import Iterable, Iterator

from gridsolver.abstract_grids.grid import Grid
from gridsolver.rules.rules import InvalidGrid, Guarantee
from gridsolver.solver.candidate_topology import cells_mask
from gridsolver.solver.logger import CoordToString
from gridsolver.solver.solver_log import lg as _lg
from gridsolver.util import iter_bits


# noinspection PyProtectedMember
def filter_guarantees(grid: Grid) -> None:
    """Follow every guarantee that a change may affect.

    One that is met or implied by another retires, and one with some cells
    left for its value is replaced by a guarantee for these.
    """
    known, cands = grid._known, grid._candidates
    dirty = grid._trail_state.dirty
    new = set(grid.guarantees) if dirty.all_guarantees else dirty.guarantees
    pending = grid.take_dirty_guarantees()
    superfluous = _superfluous(grid.guarantees, new) if new else ()
    # Those that retire, each with the one that takes its place.
    changes: list[tuple[Guarantee, Guarantee | None]] = [(guarantee, None) for guarantee in superfluous]
    try:
        for guarantee in pending:
            val, cells, rows, cols = guarantee
            if guarantee in superfluous:
                continue
            if val in [known[cell] for cell in cells]:
                changes.append((guarantee, None))
                continue
            eligible = [cell for cell in cells if val in cands[cell]]
            if not eligible:
                cands[next(iter(cells))].clear()
                raise InvalidGrid()
            if len(eligible) == 1:
                grid[eligible[0]] = val
                changes.append((guarantee, None))
            elif len(eligible) != len(cells):
                changes.append((guarantee, Guarantee(val, frozenset(eligible), rows, cols)))
    finally:
        # A contradiction also leaves what has been found so far.
        grid.replace_gtees(changes)


def _superfluous(guarantees: set[Guarantee], new: set[Guarantee]) -> set[Guarantee]:
    """Those that one with fewer cells implies. The others have been compared before the ``new`` ones came."""
    groups: dict[int, list[Guarantee]] = {guarantee.val: [] for guarantee in new}
    for guarantee in guarantees:
        if guarantee.val in groups:
            groups[guarantee.val].append(guarantee)

    found: set[Guarantee] = set()
    for group in groups.values():
        if len({len(guarantee.cells) for guarantee in group}) < 2:
            continue
        for one in group:
            if one in new:
                for other in group:
                    if other.cells < one.cells:
                        found.add(one)
                    elif one.cells < other.cells:
                        found.add(other)
    return found


type _Offer = tuple[int, int]  # the cells of a guarantee and its value, as bitsets


def _hidden_tuples(
    offers: list[_Offer],
    size: int,
    first: list[_Offer] | None = None,
    cells: int = 0,
    values: int = 0,
) -> Iterator[_Offer]:
    """The unions of ``size`` offers for different values that have at most ``size`` cells.

    With ``first``, each has one of those as its first. A union with fewer
    cells than values comes as soon as it is found, complete or not.
    """
    for index, (more_cells, value) in enumerate(offers if first is None else first, 1):
        union, chosen = cells | more_cells, values | value
        count = chosen.bit_count()
        if count == size or union.bit_count() < count:
            yield union, chosen
            continue
        rest = [
            offer for offer in (offers[index:] if first is None else offers)
            if not offer[1] & chosen and (offer[0] | union).bit_count() <= size
        ]
        if rest:
            yield from _hidden_tuples(rest, size, None, union, chosen)


# noinspection PyProtectedMember
def remove_hidden_tuples(
    grid: Grid,
    max_ht: int,
    candidate_gts: list[Guarantee] | None,
    min_ht: int = 2,
) -> None:
    """Look for ``max_ht`` down to ``min_ht`` values that share as many cells.

    With ``candidate_gts``, only for those with one of these guarantees.
    """
    cands = grid._candidates
    c = CoordToString(grid.rows)

    def offers(guarantees: Iterable[Guarantee]) -> list[_Offer]:
        return [(cells_mask(gt.cells), 1 << gt.val) for gt in guarantees if len(gt.cells) <= max_ht]

    everything = offers(grid.guarantees)
    news = None if candidate_gts is None else offers(candidate_gts)
    for size in range(min(max_ht, grid.max_elem - 1), min_ht - 1, -1):
        everything = [offer for offer in everything if offer[0].bit_count() <= size]
        if news is not None:
            news = [offer for offer in news if offer[0].bit_count() <= size]
        for tuple_cells, tuple_values in _hidden_tuples(everything, size, news):
            cells, values = frozenset(iter_bits(tuple_cells)), set(iter_bits(tuple_values))
            if len(cells) < len(values):
                _lg.on and _lg.logr(f"HiddenTuple@{size}",
                         f"Invalid: {len(cells)} < {len(values)} for values {values}",
                         c(cells))
                cands[min(cells)].clear()
                raise InvalidGrid()
            for cell in iter_bits(tuple_cells):
                if not cands[cell] <= values:
                    _lg.on and _lg.logr(f"HiddenTuple@{size}",
                             f"{cands[cell]} vs {values} w/ tuple cells {c(cells)}",
                             c(cell))
                    cands[cell].intersection_update(values)
                    if not cands[cell]:
                        raise InvalidGrid()
