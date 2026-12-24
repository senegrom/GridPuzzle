"""Guarantee-based fish and finned fish.

For a value v and fish size f (``fish``):

- Bases are f pairwise-disjoint guarantees G1..Gf for v, each contained in the
  union of the f covers. A guarantee may span several covers: only
  containment in their union is required, and a one-cover-per-guarantee
  assumption would silently lose patterns.
- Covers are f groups from ``unique_rule_cells``, that is every
  ``ElementsAtMostOnce`` group, cages included. An elimination only needs
  each cover to hold v at most once, so a cover need not be a full-size house.
- Eliminations: v leaves every cover cell outside the union of the bases and,
  by the cannibal rule, every base cell that lies in two or more covers.

``finned_fish`` takes f + 1 covers with at least one nonempty pairwise
intersection, eliminates only in pairwise cover intersections outside the
bases, and needs three or more covers for a cannibal.

Pattern detection reads guarantees and houses, never candidates, so within
one call the result of a full enumeration is order-independent: a pure set
difference. Bases are guarantees rather than a row's or column's candidate
positions, which makes this more general than textbook fish, so equivalence
is judged against this code, not the literature. A base-first rewrite was
measured 5.5x slower and reverted; see TODO.md.
"""
import itertools
from collections import Counter
from collections.abc import Iterable, Iterator, Sequence
from numbers import Integral

from gridsolver.abstract_grids.grid import Grid
from gridsolver.abstract_grids.trail import TrailedDict
from gridsolver.rules.rules import InvalidGrid
from gridsolver.solver.candidate_topology import cells_mask, guarantee_masks, iter_cells
from gridsolver.solver.logger import CoordToString
from gridsolver.solver.solver_log import lg as _lg


# todo endo fins


def _fish_size(max_fish: object) -> int:
    if isinstance(max_fish, bool) or not isinstance(max_fish, Integral):
        raise TypeError("max_fish must be an integer")
    max_fish = int(max_fish)
    if max_fish < 2:
        raise ValueError("max_fish must be at least 2")
    return max_fish


def _value_memo(grid: Grid) -> TrailedDict:
    """Return per-value fish fingerprints tied to the grid trail.

    Parent memo entries survive speculative branches, while branch-only
    fingerprints roll back with candidates, rules, and guarantees. A
    deepcopy still starts without this optional cache and recomputes it.
    """
    memo = getattr(grid, "_fish_value_memo", None)
    if (
        not isinstance(memo, TrailedDict)
        or memo._trail_state is not grid._trail_state
    ):
        memo = TrailedDict(() if memo is None else memo, grid._trail_state)
        grid._fish_value_memo = memo
    return memo


def _covers_by_value(grid: Grid) -> tuple[tuple[int, ...], ...]:
    """For each value the groups that contain one of its guarantees, each set of cells once."""

    def build() -> tuple[tuple[int, ...], ...]:
        groups = tuple(dict.fromkeys(map(cells_mask, grid.unique_rule_cells)))
        return tuple(
            tuple(group for group in groups if any(not base & ~group for base in bases))
            for bases in guarantee_masks(grid)
        )

    return grid.cached_struct("fish_covers_by_value", build)


def _group_peers(grid: Grid) -> list[int]:
    """For each cell the cells of its groups, itself included."""

    def build() -> list[int]:
        peers = [1 << cell for cell in range(grid.len)]
        for group in grid.unique_rule_cells:
            for cell in group:
                peers[cell] |= cells_mask(group)
        return peers

    return grid.cached_rule_struct("group_peers", build)


def fish(grid: Grid, max_fish: int = 2) -> None:
    _hunt(grid, max_fish, 0, "Fish")


def finned_fish(grid: Grid, max_fish: int = 2) -> None:
    _hunt(grid, max_fish, 1, "FishFinned")


# noinspection PyProtectedMember
def _hunt(grid: Grid, max_fish: int, fins: int, name: str) -> None:
    """Try fish of up to ``max_fish`` bases, the large ones first, with ``fins`` more covers."""
    max_fish = _fish_size(max_fish)
    if not grid.unique_rule_cells:
        return
    max_fish = min(max_fish, max(map(len, grid.unique_rule_cells)) - 1)
    bases_by_value, covers_by_value = guarantee_masks(grid), _covers_by_value(grid)
    peers = _group_peers(grid)
    memo = _value_memo(grid)

    for size in range(max_fish, 1, -1):
        for value in range(1, grid.max_elem + 1):
            bases, covers = bases_by_value[value], covers_by_value[value]
            if len(bases) < size or len(covers) < size + fins:
                continue
            memo_key = (bool(fins), size, value)
            fingerprint = (frozenset(bases), frozenset(covers))
            if memo.get(memo_key) == fingerprint:
                continue

            places = grid.candidate_masks[value]
            if size + fins == 2:
                nets = _open_pairs(bases, covers, places)
            elif _every_place_fits(bases, places, peers):
                nets = ()
            else:
                nets = itertools.combinations(covers, size + fins)
            for net in nets:
                once = twice = thrice = 0
                for cover in net:
                    thrice |= twice & cover
                    twice |= once & cover
                    once |= cover
                outside, inside = (twice, thrice) if fins else (once, twice)
                if not outside & places:
                    continue
                for cells in _disjoint_unions([base for base in bases if not base & ~once], size):
                    lost = places & (outside & ~cells | inside & cells)
                    if lost:
                        _eliminate(grid, net if not fins else [a & b for a, b in itertools.combinations(net, 2)],
                                   cells, lost, value, name, size)
                        places &= ~lost
            memo[memo_key] = fingerprint


def _every_place_fits(bases: Sequence[int], places: int, peers: Sequence[int]) -> bool:
    """Whether each place is in some complete placement of the value, so that no fish takes it away.

    A placement has a cell of every base and no two of one group. It then has
    one cell in each cover of a fish, all of them in its bases. A few
    placements mostly show this for all places; without one for a place after
    some steps the answer is no.
    """
    left = places
    while left:
        start = left & -left
        pending = [(places & ~peers[start.bit_length() - 1], start)]
        for _ in range(4 * len(bases)):
            if not pending:
                return False
            free, placement = pending.pop()
            needs = [base & free for base in bases if not base & placement]
            if not needs:
                break
            # The base with the fewest cells; those not seen yet come first.
            options = min(needs, key=int.bit_count)
            for some in (options & ~left, options & left):
                pending += [(free & ~peers[cell], placement | 1 << cell) for cell in iter_cells(some)]
        else:
            return False
        left &= ~placement
    return True


def _open_pairs(bases: Sequence[int], covers: Sequence[int], places: int) -> Iterable[tuple[int, int]]:
    """The pairs of ``covers`` that may lose a place to a fish of two bases.

    Once the rules have had their turn, bases consist of places, and one within
    a single cover takes up all places there. A pair of covers with such a base
    each loses nothing, and no other base fits beside one. That leaves the
    pairs with two bases that reach into both covers. Before that, any may.
    """
    spanning: Counter[tuple[int, int]] = Counter()
    for base in bases:
        reaching = []
        for index, cover in enumerate(covers):
            if base & ~cover:
                if base & cover:
                    reaching.append((index, cover))
            elif base != cover & places:
                return itertools.combinations(covers, 2)
        if base & ~places:
            return itertools.combinations(covers, 2)
        first_cell = base & -base
        spanning.update({
            (min(index, partner), max(index, partner))
            for index, cover in reaching if cover & first_cell
            for partner, other in reaching if not base & ~(cover | other)
        })
    return [(covers[first], covers[second]) for (first, second), count in sorted(spanning.items()) if count > 1]


def _disjoint_unions(sets: Sequence[int], count: int, union: int = 0) -> Iterator[int]:
    """The unions of ``count`` of the ``sets`` without a common cell."""
    for index in range(len(sets) - count + 1):
        if sets[index] & union:
            continue
        if count == 1:
            yield union | sets[index]
        else:
            yield from _disjoint_unions(sets[index + 1:], count - 1, union | sets[index])


# noinspection PyProtectedMember
def _eliminate(
    grid: Grid,
    groups: Sequence[int],
    cells: int,
    lost: int,
    value: int,
    name: str,
    size: int,
) -> None:
    """Remove ``value`` from the ``lost`` cells outside of the fish, group by group, then from those in it."""
    c = CoordToString(grid.rows)
    steps = [(f"{name}@{size}", group & ~cells) for group in groups]
    for label, some in (*steps, (f"{name}Cannibal@{size}", cells)):
        for cell in iter_cells(some & lost):
            possible = grid._candidates[cell]
            _lg.on and _lg.logr(
                label,
                f"{value} removed from {possible} w/ fish-set {c(frozenset(iter_cells(cells)))}",
                c(cell),
            )
            possible.remove(value)
            if not possible:
                raise InvalidGrid()
        lost &= ~some
