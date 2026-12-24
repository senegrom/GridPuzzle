"""Candidate-state topology shared by advanced deduction techniques."""

from collections.abc import Iterable
from dataclasses import dataclass

from gridsolver.abstract_grids.grid import Grid
from gridsolver.util import iter_bits


def cells_mask(cells: Iterable[int]) -> int:
    mask = 0
    for cell in cells:
        mask |= 1 << cell
    return mask


# The cells of a cell bitset (bit c for cell c), ascending.
iter_cells = iter_bits


def guarantee_masks(grid: Grid) -> tuple[tuple[int, ...], ...]:
    """For each value the cells of its live guarantees; index zero is unused."""

    def build() -> tuple[tuple[int, ...], ...]:
        masks: list[list[int]] = [[] for _ in range(grid.max_elem + 1)]
        for guarantee in grid.guarantees:
            masks[guarantee.val].append(cells_mask(guarantee.cells))
        return tuple(map(tuple, masks))

    return grid.cached_guarantee_struct("guarantee_masks_by_value", build)


@dataclass(slots=True)
class CandidateTopology:
    """Immutable candidate and visibility bitsets for one stalled state.

    The grid owns the incrementally maintained per-value/per-cell candidate
    index.  This snapshot removes solved cells once and combines it with
    rule-lifecycle visibility masks.  A power-action pass can therefore reuse
    the same object until its first mutation; the atomic solver stops that pass
    immediately after a hit, so no consumer observes stale state.
    """

    grid: Grid
    houses: tuple[frozenset[int], ...]
    house_masks: tuple[int, ...]
    # The masks of each cell's houses, in the order of ``house_masks``.
    cell_houses: tuple[tuple[int, ...], ...]
    house_peer_masks: tuple[int, ...]
    peer_masks: tuple[int, ...]
    candidate_masks: tuple[int, ...]
    candidate_value_masks: tuple[int, ...]
    all_cells_mask: int

    @classmethod
    def build(cls, grid: Grid) -> "CandidateTopology":
        unique_groups = tuple(grid.unique_rule_cells)
        houses = tuple(grid.full_houses)
        house_masks = tuple(cells_mask(house) for house in houses)

        def build_peer_masks() -> tuple[
            tuple[int, ...],
            tuple[int, ...],
        ]:
            house_peers = [0] * grid.len
            for house, house_mask in zip(houses, house_masks):
                for cell in house:
                    house_peers[cell] |= house_mask & ~(1 << cell)

            # Start from complete-house visibility, then add partial
            # at-most-once groups and explicit UneqRule relations.
            peers = house_peers.copy()
            for group in unique_groups:
                if len(group) == grid.max_elem:
                    continue
                group_mask = cells_mask(group)
                for cell in group:
                    peers[cell] |= group_mask & ~(1 << cell)
            for cell, links in enumerate(grid.weak_links):
                peers[cell] |= cells_mask(links)

            return tuple(house_peers), tuple(peers)

        cell_houses = grid.cached_rule_struct(
            "houses_by_cell",
            lambda: tuple(
                tuple(mask for mask in house_masks if mask >> cell & 1)
                for cell in range(grid.len)
            ),
        )
        house_peer_masks, peer_masks = grid.cached_rule_struct(
            "candidate_peer_masks_v3",
            build_peer_masks,
        )

        all_cells_mask = (1 << grid.len) - 1
        known_mask = 0
        for cell, value in enumerate(grid._known):
            if value > 0:
                known_mask |= 1 << cell
        unsolved_mask = all_cells_mask & ~known_mask

        per_value = tuple(
            mask & unsolved_mask
            for mask in grid.candidate_masks
        )
        per_cell = tuple(
            mask if unsolved_mask & (1 << cell) else 0
            for cell, mask in enumerate(grid.candidate_value_masks)
        )

        return cls(
            grid=grid,
            houses=houses,
            house_masks=house_masks,
            cell_houses=cell_houses,
            house_peer_masks=house_peer_masks,
            peer_masks=peer_masks,
            candidate_masks=per_value,
            candidate_value_masks=per_cell,
            all_cells_mask=all_cells_mask,
        )

    def validate_for(self, grid: Grid) -> None:
        """Reject a snapshot built for another mutable grid."""
        if self.grid is not grid:
            raise ValueError(
                "CandidateTopology was built for another grid"
            )

    def visible_from_mask(self, source_mask: int) -> int:
        """Cells seeing every source cell through any weak relation."""
        if not source_mask:
            return 0
        visible = self.all_cells_mask
        for cell in iter_cells(source_mask):
            visible &= self.peer_masks[cell]
            if not visible:
                break
        return visible
