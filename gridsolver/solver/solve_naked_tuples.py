from gridsolver.abstract_grids.grid import Grid
from gridsolver.rules.matching import tight_groups
from gridsolver.rules.rules import InvalidGrid
from gridsolver.solver.logger import CoordToString
from gridsolver.solver.solver_log import lg as _lg
from gridsolver.util import iter_bits


# noinspection PyProtectedMember
def remove_naked_tuples(grid: Grid) -> None:
    """Take the values of each naked tuple, cells with only as many values between them, from the rest of its group.

    One matching per group finds the tuples of every size. A hidden tuple is
    a naked one of the other cells.
    """
    known = grid._known
    cands = grid._candidates
    masks = grid.candidate_value_masks
    c = CoordToString(grid.rows)

    for cells in grid.unique_rule_cells:
        unknown = sorted(cell for cell in cells if known[cell] == 0)
        tuples = tight_groups([masks[cell] for cell in unknown])
        if tuples is None:
            _lg.on and _lg.logr("TooManyNakedTuple", "fewer values than cells - invalid", c(cells))
            raise InvalidGrid(cells=unknown)
        taken = 0
        for index, (members, values) in enumerate(tuples):
            for member in members:
                lost = masks[unknown[member]] & taken
                if not lost:
                    continue
                possible = cands[unknown[member]]
                for others, theirs in tuples[:index] if _lg.on else ():
                    if lost & theirs:
                        _lg.logr(
                            f"NakedTuple@{len(others)}",
                            f"{set(iter_bits(theirs))} in {c([unknown[other] for other in others])} - "
                            f"removed {set(iter_bits(lost & theirs))} from {set(possible)}",
                            c(unknown[member]),
                        )
                possible.difference_update(tuple(iter_bits(lost)))
                if not possible:
                    raise InvalidGrid(cells=unknown)
            taken |= values
