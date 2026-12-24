from typing import List, Optional, Set, Tuple

from gridsolver.abstract_grids.grid import Grid
from gridsolver.rules.rules import InvalidGrid, Guarantee
from gridsolver.solver.logger import CoordToString
from gridsolver.solver.solver_log import lg as _lg


# noinspection PyProtectedMember
def filter_guarantees(grid: Grid) -> None:
    dirty = grid._trail_state.dirty
    new = set(grid.guarantees) if dirty.all_guarantees else dirty.guarantees
    pending = grid.take_dirty_guarantees()
    if new:
        for guarantee in _superfluous(grid.guarantees, new):
            grid.deactivate_gtee(guarantee)

    for guarantee in pending:
        if guarantee in grid.guarantees:
            update_from_guarantee(grid, guarantee)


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


# noinspection PyProtectedMember
def update_from_guarantee(grid: Grid, gt: Guarantee) -> None:
    """Apply one live guarantee."""
    cands = grid._candidates
    known = grid._known
    val, cells = gt.val, gt.cells
    if val in [known[cell] for cell in cells]:
        grid.deactivate_gtee(gt)
        return

    eligible = [cell for cell in cells if val in cands[cell]]
    if not eligible:
        cands[next(iter(cells))].clear()
        raise InvalidGrid()

    if len(eligible) == 1:
        grid[eligible[0]] = val
        grid.deactivate_gtee(gt)
    elif len(eligible) != len(cells):
        grid.narrow_gtee(gt, eligible)


def _remove_hidden_tuples_inner(cands: Tuple[Set[int]], c: CoordToString, length,
                                depth: int,
                                remaining_cdts: List[Guarantee],
                                values: Set, prev_union: List[Optional[Set]],
                                candidates_for_round: Optional[List[Guarantee]] = None):
    for i, gt in enumerate(candidates_for_round if candidates_for_round is not None else remaining_cdts):
        union_cells = prev_union[depth - 1] | gt.cells if depth else set(gt.cells)
        values.add(gt.val)
        len_union = len(union_cells)
        len_values = len(values)
        if len_union > length:
            raise RuntimeError("Should not happen")
        if len_union < len_values:
            _lg.on and _lg.logr(f"HiddenTuple@{length}",
                     f"Invalid: {len_union} < {len_values} for values {values}",
                     c(union_cells))
            cands[union_cells.pop()].clear()
            raise InvalidGrid
        if depth == length - 1:
            for cell in union_cells:
                if not cands[cell] <= values:
                    _lg.on and _lg.logr(f"HiddenTuple@{length}",
                             f"{cands[cell]} vs {values} w/ tuple cells {c(union_cells)}",
                             c(cell))
                    cands[cell].intersection_update(values)
                    if not cands[cell]:
                        raise InvalidGrid
        else:
            prev_union[depth] = union_cells
            max_new_cells = length - len_union
            if candidates_for_round is not None:
                new_remaining_cdts = [gt2 for gt2 in remaining_cdts if
                                      gt2.val not in values and
                                      len(gt2.cells - union_cells) <= max_new_cells]
            else:
                new_remaining_cdts = [gt2 for gt2 in remaining_cdts[i + 1:] if
                                      gt2.val not in values and
                                      len(gt2.cells - union_cells) <= max_new_cells]
            if new_remaining_cdts:
                _remove_hidden_tuples_inner(cands, c, length, depth + 1,
                                            new_remaining_cdts,
                                            values, prev_union)
        values.remove(gt.val)


# noinspection PyProtectedMember
def remove_hidden_tuples(grid: Grid, max_ht, candidate_gts: Optional[List[Guarantee]], min_ht: int = 2) -> None:
    """Look for ``max_ht`` down to ``min_ht`` values that share as many cells."""
    range_start = min(max_ht, grid.max_elem - 1)
    c = CoordToString(grid.rows)
    if candidate_gts is None:
        candidates = grid.get_guarantees_shorter_than(range_start)
        for i in range(range_start, min_ht - 1, -1):
            if not candidates:
                break
            _remove_hidden_tuples_inner(grid._candidates, c, i, 0, candidates, set(), [None] * i)
            if i > 2:
                candidates = [gt for gt in candidates if len(gt.cells) <= i - 1]
        return

    candidates_for_1st = [gt for gt in candidate_gts if len(gt.cells) <= range_start]
    if not candidates_for_1st:
        return
    candidates_for_2nd = grid.get_guarantees_shorter_than(range_start)
    for i in range(range_start, min_ht - 1, -1):
        if not candidates_for_1st or not candidates_for_2nd:
            break
        _remove_hidden_tuples_inner(grid._candidates, c, i, 0, candidates_for_2nd, set(), [None] * i,
                                    candidates_for_1st)
        if i > 2:
            candidates_for_1st = [gt for gt in candidates_for_1st if len(gt.cells) <= i - 1]
            candidates_for_2nd = [gt for gt in candidates_for_2nd if len(gt.cells) <= i - 1]
