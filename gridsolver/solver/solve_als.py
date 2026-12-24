import itertools
from collections.abc import Iterator, Sequence
from dataclasses import dataclass

from gridsolver.abstract_grids.grid import Grid
from gridsolver.rules.rules import InvalidGrid
from gridsolver.solver.candidate_topology import CandidateTopology, iter_cells
from gridsolver.solver.logger import CoordToString
from gridsolver.solver.solver_log import lg as _lg
from gridsolver.util import iter_bits


def iter_als(
    cells: Sequence[int],
    values: Sequence[int],
    overlap: int = -1,
) -> Iterator[tuple[int, int]]:
    """Almost Locked Sets of size 1-3 among ``cells``: N cells whose candidates
    together hold N+1 values, as (cells, values) bitsets, singles first, then
    pairs, then triples, each in ``cells`` order.

    ``values`` has the candidates of each cell as a bitset. With ``overlap``,
    only sets sharing a value with it are yielded. The callers choose the
    cells: the ALS pass gives a house's unsolved cells with two or more
    candidates, Sue de Coq a box or line remainder.
    """
    for cell in cells:
        if values[cell].bit_count() == 2 and values[cell] & overlap:
            yield 1 << cell, values[cell]
    for index, first in enumerate(cells, 1):
        for second in cells[index:]:
            union = values[first] | values[second]
            if union.bit_count() == 3 and union & overlap:
                yield 1 << first | 1 << second, union
    for index, first in enumerate(cells, 1):
        for position, second in enumerate(cells[index:], index + 1):
            pair = values[first] | values[second]
            if pair.bit_count() > 4:
                continue
            for third in cells[position:]:
                union = pair | values[third]
                if union.bit_count() == 4 and union & overlap:
                    yield 1 << first | 1 << second | 1 << third, union


@dataclass(slots=True)
class ALSAnalysis:
    """The almost locked sets of one state, shared by XZ and XY-Wing."""

    topology: CandidateTopology
    # Cells and values, as bitsets.
    sets: list[tuple[int, int]]
    # Per set and value the cells elsewhere that lose the value if the set has it.
    reach: list[dict[int, int]]
    # Per set the numbers of those with a restricted common value, each with that value.
    links: list[list[tuple[int, int]]]

    def validate_for(self, grid: Grid) -> None:
        """Reject an analysis built for another mutable grid."""
        if self.topology.grid is not grid:
            raise ValueError(
                "ALSAnalysis was built for another grid"
            )

    @classmethod
    def build(
        cls,
        grid: Grid,
        topology: CandidateTopology | None = None,
    ) -> "ALSAnalysis":
        topology = CandidateTopology.build(grid) if topology is None else topology
        topology.validate_for(grid)
        candidates, places = topology.candidate_value_masks, topology.candidate_masks
        # A set that lies in two houses counts once.
        sets = list(dict.fromkeys(
            als
            for house in topology.house_masks
            for als in iter_als([cell for cell in iter_cells(house) if candidates[cell].bit_count() > 1], candidates)
        ))
        reach = [
            {
                value: topology.visible_from_mask(cells & places[value]) & places[value]
                for value in iter_bits(values)
            }
            for cells, values in sets
        ]

        links: list[list[tuple[int, int]]] = [[] for _ in sets]
        for first, (cells, values) in enumerate(sets):
            for second in range(first + 1, len(sets)):
                other_cells, other_values = sets[second]
                common = values & other_values
                if not common or cells & other_cells:
                    continue
                for value in iter_bits(common):
                    if not other_cells & places[value] & ~reach[first][value]:
                        links[first].append((second, value))
                        links[second].append((first, value))
        return cls(topology=topology, sets=sets, reach=reach, links=links)


# noinspection PyProtectedMember
def als_xz(grid: Grid, analysis: ALSAnalysis | None = None) -> None:
    """Almost Locked Set XZ technique.

    An ALS is a group of N cells within a single house that together contain
    exactly N+1 distinct candidate values. If one value is removed, the remaining
    N values are locked into the N cells.

    ALS-XZ: given two ALSs A and B:
    - They share a "restricted common" digit X: X appears in both ALSs, and all
      cells containing X in A can see all cells containing X in B. This means X
      can't be placed in both A and B simultaneously.
    - They share another digit Z that appears in both.
    - Since X must go in one ALS, the other ALS becomes a locked set containing Z.
    - Therefore Z can be eliminated from any cell that sees ALL Z-candidates in
      both ALSs.
    """
    c = CoordToString(grid.rows)
    cands = grid._candidates
    analysis = ALSAnalysis.build(grid) if analysis is None else analysis
    analysis.validate_for(grid)

    for i, (cells_a, vals_a) in enumerate(analysis.sets):
        for j, x in analysis.links[i]:
            if j < i:
                continue
            cells_b, vals_b = analysis.sets[j]
            for z in iter_bits(vals_a & vals_b & ~(1 << x)):
                for cell in iter_cells(analysis.reach[i][z] & analysis.reach[j][z]):
                    if z not in cands[cell]:
                        continue
                    _lg.on and _lg.logr(
                        "ALS-XZ",
                        f"{z} removed (X={x}) w/ ALS "
                        f"{c(tuple(iter_cells(cells_a)))}+{c(tuple(iter_cells(cells_b)))}",
                        c(cell),
                    )
                    cands[cell].discard(z)
                    if not cands[cell]:
                        raise InvalidGrid()


# noinspection PyProtectedMember
def als_xy_wing(grid: Grid, analysis: ALSAnalysis | None = None) -> None:
    """ALS-XY-Wing: three ALSs A, B and hinge C, pairwise disjoint.

    C shares restricted common X with A and restricted common Y with B (X != Y).
    For any digit Z common to A and B (Z not in {X, Y}): if a cell saw all
    Z-candidates of A and B and were Z, both A and B would lose Z, locking X
    into A and Y into B, stripping both X and Y from C — leaving C with N cells
    but only N-1 values. So Z can be eliminated from every cell (outside A, B
    and C) that sees all Z-cells of both A and B.

    With three single-cell ALSs this degenerates to the classic XY-Wing.
    """
    c = CoordToString(grid.rows)
    cands = grid._candidates
    analysis = ALSAnalysis.build(grid) if analysis is None else analysis
    analysis.validate_for(grid)

    for (cells_c, _), partners in zip(analysis.sets, analysis.links):
        for (a, x), (b, y) in itertools.combinations(partners, 2):
            cells_a, vals_a = analysis.sets[a]
            cells_b, vals_b = analysis.sets[b]
            if x == y or cells_a & cells_b:
                continue
            for z in iter_bits(vals_a & vals_b & ~(1 << x | 1 << y)):
                for cell in iter_cells(analysis.reach[a][z] & analysis.reach[b][z] & ~cells_c):
                    if z not in cands[cell]:
                        continue
                    _lg.on and _lg.logr(
                        "ALS-XY-Wing",
                        f"{z} removed (X={x},Y={y}) w/ ALS "
                        f"{c(tuple(iter_cells(cells_a)))}+{c(tuple(iter_cells(cells_b)))} "
                        f"hinge {c(tuple(iter_cells(cells_c)))}",
                        c(cell),
                    )
                    cands[cell].discard(z)
                    if not cands[cell]:
                        raise InvalidGrid()
