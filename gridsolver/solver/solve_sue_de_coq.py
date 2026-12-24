from gridsolver.abstract_grids.grid import Grid
from gridsolver.rules.rules import InvalidGrid
from gridsolver.solver.candidate_topology import cells_mask, iter_cells
from gridsolver.solver.logger import CoordToString
from gridsolver.solver.solve_als import iter_als
from gridsolver.solver.solver_log import lg as _lg
from gridsolver.util import iter_bits


# noinspection PyProtectedMember
def sue_de_coq(grid: Grid) -> None:
    """Sue de Coq (Two-Sector Disjoint Subsets) technique.

    Consider intersection I of a box B and a line L (row/column), with n_I unsolved cells
    and candidate union C_I. Find:
    - ALS_B: n_B cells in box-remainder with (n_B+1) candidates V_B
    - ALS_L: n_L cells in line-remainder with (n_L+1) candidates V_L

    Conditions:
    - V_B ∩ V_L = ∅ (disjoint)
    - |V_B ∩ C_I| + |V_L ∩ C_I| = |C_I| - n_I + 2  (locked set equation)

    Eliminations:
    - V_B values locked to ALS_B ∪ I within box → eliminate V_B from box-remainder - ALS_B
    - V_L values locked to ALS_L ∪ I within line → eliminate V_L from line-remainder - ALS_L
    """
    if len(grid.full_houses) < 3:
        return

    c = CoordToString(grid.rows)
    cands = grid._candidates
    values = grid.candidate_value_masks
    unknown = cells_mask(cell for cell, value in enumerate(grid._known) if value == 0)
    rows_n = grid.rows

    # Separate into boxes and lines
    boxes = []
    lines = []
    for house in grid.full_houses:
        r = {cell % rows_n for cell in house}
        co = {cell // rows_n for cell in house}
        (boxes if len(r) > 1 and len(co) > 1 else lines).append(cells_mask(house))

    for box in boxes:
        for line in lines:
            # Unsolved cells in intersection
            isect_cells = tuple(iter_cells(box & line & unknown))
            n_I = len(isect_cells)
            if n_I < 2:
                continue

            # Candidates in intersection
            C_I = 0
            for cell in isect_cells:
                C_I |= values[cell]

            if C_I.bit_count() <= n_I:
                continue  # Already a locked set, nothing to do

            # Box-remainder and line-remainder unsolved cells
            box_rem = tuple(iter_cells(box & ~line & unknown))
            line_rem = tuple(iter_cells(line & ~box & unknown))
            if not box_rem or not line_rem:
                continue

            # Required: |V_B ∩ C_I| + |V_L ∩ C_I| = |C_I| - n_I + 2
            required_overlap = C_I.bit_count() - n_I + 2
            line_als_by_overlap: dict[int, list[tuple[int, int]]] = {}
            for als in iter_als(line_rem, values, C_I):
                line_als_by_overlap.setdefault((als[1] & C_I).bit_count(), []).append(als)
            if not line_als_by_overlap:
                continue

            for box_als_cells, box_als_vals in iter_als(box_rem, values, C_I):
                needed_line_overlap = required_overlap - (box_als_vals & C_I).bit_count()
                for line_als_cells, line_als_vals in line_als_by_overlap.get(needed_line_overlap, ()):
                    # Disjoint check
                    if box_als_vals & line_als_vals:
                        continue

                    # Valid Sue de Coq! Apply eliminations: V_B is locked to
                    # ALS_B ∪ I within the box, V_L to ALS_L ∪ I within the line.
                    made_progress = False
                    for name, rest, als_cells, als_vals in (
                        ("box", box_rem, box_als_cells, box_als_vals),
                        ("line", line_rem, line_als_cells, line_als_vals),
                    ):
                        for cell in rest:
                            if als_cells >> cell & 1:
                                continue
                            for val in iter_bits(als_vals & values[cell]):
                                _lg.on and _lg.logr("SueDeCoq",
                                         f"{val} removed from {name}-rem (locked to ALS+intersection)",
                                         c(cell))
                                cands[cell].discard(val)
                                if not cands[cell]:
                                    raise InvalidGrid()
                                made_progress = True

                    if made_progress:
                        return
