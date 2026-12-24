"""Chains of links between claims that a cell holds a value.

A weak link joins two cells that must differ: if one holds the value, the
other does not. A strong link joins the last two places of a value, or the
two values of a cell: if one claim is false, the other is true.
"""
from collections.abc import Hashable
from typing import Any

from gridsolver.abstract_grids.grid import Grid
from gridsolver.rules.rules import InvalidGrid
from gridsolver.solver.logger import CoordToString
from gridsolver.solver.solver_log import lg as _lg


def _follow[Claim: Hashable](
    start: Claim,
    holds: bool,
    strong: Any,
    weak: Any,
) -> tuple[dict[Claim, Claim | None], dict[Claim, Claim | None]]:
    """All that follows link by link if ``start`` holds, or if it does not.

    ``strong`` and ``weak`` give the claims linked to one. Returns those that
    hold and those that do not, the nearest first, each with the claim it
    follows from.
    """
    true: dict[Claim, Claim | None] = {}
    false: dict[Claim, Claim | None] = {}
    (true if holds else false)[start] = None
    edge = [start]
    while edge:
        links, found = (weak, false) if holds else (strong, true)
        holds = not holds
        reached = []
        for claim in edge:
            for other in links[claim]:
                if other not in found:
                    found[other] = claim
                    reached.append(other)
        edge = reached
    return true, false


def _way_back(end: int, holds: bool, true: dict, false: dict) -> list[int]:
    """The chain from its end to its start."""
    way = []
    while end is not None:
        way.append(end)
        end = (true if holds else false)[end]
        holds = not holds
    return way


# noinspection PyProtectedMember
def w_wing(grid: Grid) -> None:
    cands = grid._candidates
    cs = CoordToString(grid.rows)
    sl = grid.semi_strong_links
    wl = grid.weak_links
    if not any(wl):
        return

    alike: dict[frozenset[int], list[int]] = {}
    for cell, cd in grid.get_cells_with_candidate_length(2):
        alike.setdefault(frozenset(cd), []).append(cell)

    for key, cells in alike.items():
        # every cell starts a chain: the wing case is symmetric in the pair so
        # one direction would suffice, but the LoopW elimination is per-start
        # and would silently miss skipped cells (and singleton groups entirely)
        for cell in cells:
            for val, other_val in (sorted(key), sorted(key, reverse=True)):
                true, false = _follow(cell, True, sl[val], wl)
                for le in false:
                    if le not in cells:
                        continue
                    if le == cell and val in cands[cell]:
                        _lg.on and _lg.logr("LoopW",
                                 f"{val} removed from {set(key)} w/ loop {cs(_way_back(le, False, true, false))} ",
                                 cs(cell))
                        cands[cell].discard(val)
                        if not cands[cell]:
                            raise InvalidGrid()
                    joint_nb = wl[cell] & wl[le]
                    for nb in joint_nb:
                        if other_val in cands[nb]:
                            _lg.on and _lg.logr("WingW",
                                     f"{other_val} removed from {set(key)} "
                                     f"w/ wing {cs(_way_back(le, False, true, false))}",
                                     cs(nb))
                            cands[nb].remove(other_val)
                            if not cands[nb]:
                                raise InvalidGrid()


# noinspection PyProtectedMember
def x_chain(grid: Grid) -> None:
    cands = grid._candidates
    cs = CoordToString(grid.rows)

    sl = grid.semi_strong_links
    wl = grid.weak_links
    if not any(wl):
        return

    for cell, cd in enumerate(cands):
        for val in cd.copy():
            if not sl[val][cell]:
                continue
            near = [nb for nb in wl[cell] if val in cands[nb]]
            true, false = _follow(cell, False, sl[val], wl)
            for le in true:
                if le == cell:
                    _lg.on and _lg.logr("LoopX",
                             f"all but {val} removed from {set(cd)} "
                             f"w/ loop {cs(_way_back(le, True, true, false))}",
                             cs(cell))
                    cd.intersection_update((val,))
                    if not cd:
                        raise InvalidGrid()
                for nb in near:
                    if nb in wl[le] and val in cands[nb]:
                        _lg.on and _lg.logr("ChainX",
                                 f"{val} removed from {set(cands[nb])} "
                                 f"w/ chain {cs(_way_back(le, True, true, false))}",
                                 cs(nb))
                        cands[nb].remove(val)
                        if not cands[nb]:
                            raise InvalidGrid()


# noinspection PyProtectedMember
def xy_chain(grid: Grid) -> None:
    """X-chains that may change the value in a cell with two candidates."""
    cands = grid._candidates
    cs = CoordToString(grid.rows)
    linked = grid.weak_links

    # Claims are (value, cell). A cell without weak links ends every chain.
    strong: dict[tuple[int, int], set[tuple[int, int]]] = {}

    def add_link(first: tuple[int, int], second: tuple[int, int]) -> None:
        if linked[first[1]] and linked[second[1]]:
            strong.setdefault(first, set()).add(second)
            strong.setdefault(second, set()).add(first)

    for val, cells, *_ in grid.guarantees:
        if len(cells) == 2:
            first, second = cells
            add_link((val, first), (val, second))
    for cell, cd in grid.get_cells_with_candidate_length(2):
        first, second = cd
        add_link((first, cell), (second, cell))

    # Chains neither pass through cells without strong links nor change them.
    live = {cell for _, cell in strong}
    wl = [neighbours & live for neighbours in linked]
    weak = {(val, cell): [(val, nb) for nb in wl[cell] if (val, nb) in strong] for val, cell in strong}
    valid_cells = {cell for cell in live if len(cands[cell]) > 1}

    for start in sorted(strong):
        val, start_cell = start
        if start_cell not in valid_cells:
            continue
        true, _ = _follow(start, False, strong, weak)
        cd = cands[start_cell]
        for (num, le), source in true.items():
            # length 1 not interesting
            if num != val or le not in valid_cells or source[1] == start_cell:
                continue
            if le == start_cell:
                _lg.on and _lg.logr("LoopXY",
                         f"all but {val} removed from {set(cd)} w/ loop {cs(start_cell)}", cs(start_cell))
                cd.intersection_update((val,))
                if not cd:
                    raise InvalidGrid()
            joint_nb = wl[start_cell] & wl[le]
            for nb in joint_nb:
                if val in cands[nb]:
                    _lg.on and _lg.logr("ChainXY",
                             f"{val} removed from {cands[nb]} w/ chain {cs(start_cell)}..{cs(le)}", cs(nb))
                    cands[nb].remove(val)
                    if not cands[nb]:
                        raise InvalidGrid()
