import itertools

from gridsolver.abstract_grids.grid import Grid
from gridsolver.rules.rules import InvalidGrid
from gridsolver.solver.logger import CoordToString
from gridsolver.solver.solver_log import lg as _lg


# todo endo fins


def xy_wing(grid: Grid) -> None:
    wl = grid.weak_links
    if not any(lk for lk in wl):
        return

    cs = CoordToString(grid.rows)
    pairs = {c: frozenset(cd) for c, cd in grid.get_cells_with_candidate_length(2)}

    # A hinge xy with a pincer xi and another one yi: per i the pincers.
    wings = []
    for c, cd in pairs.items():
        with_first: dict[int, set[int]] = {}
        with_second: dict[int, set[int]] = {}
        for pincer in wl[c] & pairs.keys():
            if len(shared := cd & pairs[pincer]) == 1:
                pincers = with_first if min(cd) in shared else with_second
                pincers.setdefault(next(iter(pairs[pincer] - shared)), set()).add(pincer)
        wings += [(c, i, with_first[i], with_second[i]) for i in sorted(with_first.keys() & with_second.keys())]

    for c, i, first, second in wings:
        for l1 in first:
            for l2 in second:
                seeing_both = wl[l1] & wl[l2] - {c}
                for x in seeing_both:
                    cdt = grid._candidates[x]
                    if i in cdt:
                        _lg.on and _lg.logr("WingXY",
                                 f"{i} removed from {cdt} w/ " +
                                 f"{cs(c)}, pincers {cs(l1)}, {cs(l2)}", cs(x))
                        cdt.remove(i)
                        if not cdt:
                            raise InvalidGrid()


def xyz_wing(grid: Grid) -> None:
    wl = grid.weak_links
    if not any(lk for lk in wl):
        return

    cs = CoordToString(grid.rows)
    cd2_cells = grid.get_cells_with_candidate_length(2)
    cd3_cells = grid.get_cells_with_candidate_length(3)

    for c, cd in cd3_cells:
        links = {
            frozenset([x1, x2]): {c2 for c2, cd2 in cd2_cells if cd2 == {x1, x2} and c2 in wl[c]}
            for x1, x2 in itertools.combinations(cd, 2)}

        for (a, a_cells), (b, b_cells) in itertools.combinations(links.items(), 2):
            i = next(iter(a & b))
            for l1 in a_cells:
                for l2 in b_cells:
                    seeing_three = wl[l1] & wl[l2] & wl[c] - {c}
                    for x in seeing_three:
                        cdt = grid._candidates[x]
                        if i in cdt:
                            _lg.on and _lg.logr("WingXYZ",
                                     f"{i} removed from {cdt} w/ " +
                                     f"{cs(c)}, pincers {cs(l1)}, {cs(l2)}", cs(x))
                            cdt.remove(i)
                            if not cdt:
                                raise InvalidGrid()
