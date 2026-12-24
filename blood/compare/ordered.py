"""Make a copy of the Python solver that visits everything in a fixed order.

usage: python ordered.py GRIDPUZZLE_REPO OUT

The original walks Python sets, whose order depends on how each set came about. That changes which of
several equal deductions is logged, not what is found. The copy visits rules and guarantees in the order
they were added, and cells and values in ascending order, as the Blood solver does, so that the two
logs can be compared line by line.
"""

import pathlib
import shutil
import sys

ORDERED_SET = '''from collections.abc import MutableSet


class OrderedSet(MutableSet):
    """A set in the order its items were added."""

    def __init__(self, items=()): self.items = dict.fromkeys(items)
    def __contains__(self, item): return item in self.items
    def __iter__(self): return iter(tuple(self.items))
    def __len__(self): return len(self.items)
    def add(self, item): self.items.setdefault(item)
    def discard(self, item): self.items.pop(item, None)
    def remove(self, item): del self.items[item]
    def update(self, items):
        for item in items: self.add(item)
    def copy(self): return OrderedSet(self.items)


'''
EDITS = {
    "abstract_grids/rule_container.py": [
        (
            "from gridsolver.rules.rules import Guarantee, Rule\n",
            ORDERED_SET + "from gridsolver.rules.rules import Guarantee, Rule\n",
        ),
        ("self.rules: set[Rule] = set()", "self.rules = OrderedSet()"),
        ("self.rules_ia: set[Rule] = set()", "self.rules_ia = OrderedSet()"),
        ("self.guarantees: set[Guarantee] = set()", "self.guarantees = OrderedSet()"),
        ("self.guarantees_ia: set[Guarantee] = set()", "self.guarantees_ia = OrderedSet()"),
    ],
    "abstract_grids/trail.py": [
        (
            "    guarantee_cache: dict[str, Any]\n    dirty_state",
            "    guarantee_cache: dict[str, Any]\n    constraints: tuple\n    dirty_state",
        ),
        (
            "    def __repr__(self) -> str:\n        return repr(set(self))\n",
            '    def __iter__(self):\n        return iter(sorted(set.__iter__(self)))\n\n    def __repr__(self) -> str:\n        return "{" + ", ".join(map(str, self)) + "}" if self else "set()"\n',
        ),
    ],
    "abstract_grids/grid.py": [
        (
            "from gridsolver.abstract_grids.rule_container import RuleContainer",
            "from gridsolver.abstract_grids.rule_container import OrderedSet, RuleContainer",
        ),
        ("        additions: set[Rule] = set()\n", "        additions = OrderedSet()\n"),
        (
            "                guarantee_cache=self._guarantee_cache,\n",
            "                guarantee_cache=self._guarantee_cache,\n                constraints=(self.rules.copy(), self.rules_ia.copy(), self.guarantees.copy(), self.guarantees_ia.copy()),\n",
        ),
        (
            "        self.has_been_filled = frame.filled\n",
            "        self.rules, self.rules_ia, self.guarantees, self.guarantees_ia = frame.constraints\n        self.has_been_filled = frame.filled\n",
        ),
    ],
    "rules/unique.py": [
        (
            "for cell in unknown_cells - guarantee.cells:",
            "for cell in sorted(unknown_cells - guarantee.cells):",
        ),
    ],
    "rules/uneq.py": [
        (
            "for possible in (candidates[cell] for cell in self.rel_cells):\n                possible.discard",
            "for possible in (candidates[cell] for cell in sorted(self.rel_cells)):\n                possible.discard",
        ),
        (
            "for possible in (candidates[cell] for cell in self.rel_cells):\n                possible -= forbidden",
            "for possible in (candidates[cell] for cell in sorted(self.rel_cells)):\n                possible -= forbidden",
        ),
        (
            "(known[cell], candidates[cell]) for cell in self.rel_cells\n",
            "(known[cell], candidates[cell]) for cell in sorted(self.rel_cells)\n",
        ),
    ],
    "solver/solve_guarantees.py": [
        ("cands[next(iter(gt.cells))].clear()", "cands[min(gt.cells)].clear()"),
        ('for values {values}"', 'for values {listed(values)}"'),
        ("            cands[union_cells.pop()].clear()\n", "            cands[min(union_cells)].clear()\n"),
        ("            for cell in union_cells:\n", "            for cell in sorted(union_cells):\n"),
        ("vs {values} w/ tuple", "vs {listed(values)} w/ tuple"),
        (
            "from gridsolver.solver.logger import CoordToString\n",
            "from gridsolver.solver.logger import CoordToString, listed\n",
        ),
    ],
    "solver/logger.py": [
        (
            "TIME_DELTA_LOG_MIN = 0.5\n",
            'TIME_DELTA_LOG_MIN = 0.5\n\n\ndef listed(values):\n    return "{" + ", ".join(map(str, sorted(values))) + "}"\n',
        ),
    ],
    "solver/solve_naked_tuples.py": [
        (
            "from gridsolver.solver.logger import CoordToString\n",
            "from gridsolver.solver.logger import CoordToString, listed\n",
        ),
        (
            "unknown_cells = [cands[cell] for cell in cells if known[cell] == 0]",
            "unknown_cells = [cands[cell] for cell in sorted(cells) if known[cell] == 0]",
        ),
        ("removed {set(key_)} from {set(p)}", "removed {listed(key_)} from {listed(p)}"),
        ('f"{key_} occuring', 'f"{listed(key_)} occuring'),
    ],
    "solver/solve_empty_rectangle.py": [
        ("for second in semi_strong[value][first]:", "for second in sorted(semi_strong[value][first]):"),
    ],
    "solver/solve_ineq_bounds.py": [
        ("    nodes = set(succ) | set(pred)\n", "    nodes = sorted(set(succ) | set(pred))\n"),
        (
            "            for nb in edges.get(node, ()):\n                reach.add(nb)",
            "            for nb in sorted(edges.get(node, ())):\n                reach.add(nb)",
        ),
    ],
    "solver/solve_wing.py": [
        ("for l1 in links1[c][i]:", "for l1 in sorted(links1[c][i]):"),
        ("for l2 in links2[c][i]:", "for l2 in sorted(links2[c][i]):"),
        ("for x in seeing_both:", "for x in sorted(seeing_both):"),
        ("for l1 in a_cells:", "for l1 in sorted(a_cells):"),
        ("for l2 in b_cells:", "for l2 in sorted(b_cells):"),
        ("for x in seeing_three:", "for x in sorted(seeing_three):"),
    ],
    "solver/solve_chain.py": [
        (
            "from gridsolver.solver.logger import CoordToString\n",
            "from gridsolver.solver.logger import CoordToString, listed\n",
        ),
        (
            "{key: set() for key in {frozenset(cd) for _, cd in cells2}}",
            "{key: set() for key in dict.fromkeys(frozenset(cd) for _, cd in cells2)}",
        ),
        ("key_l = list(key)", "key_l = sorted(key)"),
        (
            "        for cell in cells:\n            for i, val",
            "        for cell in sorted(cells):\n            for i, val",
        ),
        (
            "                    for nb in joint_nb:\n                        if other_val",
            "                    for nb in sorted(joint_nb):\n                        if other_val",
        ),
        ('f"{val} removed from {set(key)} w/ loop', 'f"{val} removed from {listed(key)} w/ loop'),
        ('f"{other_val} removed from {set(key)} w/ wing', 'f"{other_val} removed from {listed(key)} w/ wing'),
        ("        todo_weak = deque(wl[cell])\n", "        todo_weak = deque(sorted(wl[cell]))\n"),
        ("        todo_strong = deque(sl[cell])\n", "        todo_strong = deque(sorted(sl[cell]))\n"),
        ("for nb in sl[active] - visited_strong:", "for nb in sorted(sl[active] - visited_strong):"),
        ("for nb in wl[active] - visited_weak:", "for nb in sorted(wl[active] - visited_weak):"),
        ("for val in cd.copy():", "for val in sorted(cd):"),
        (
            'f"all but {val} removed from {set(cd)} w/ loop {cs(chain)}"',
            'f"all but {val} removed from {listed(cd)} w/ loop {cs(chain)}"',
        ),
        (
            "                for nb in joint_nb:\n                    if val in cands[nb]:\n                        if _lg.on:",
            "                for nb in sorted(joint_nb):\n                    if val in cands[nb]:\n                        if _lg.on:",
        ),
        ("{val} removed from {set(cands[nb])} w/ chain", "{val} removed from {listed(cands[nb])} w/ chain"),
        (
            'f"all but {val} removed from {set(cd)} w/ loop {cs(start_cell)}"',
            'f"all but {val} removed from {listed(cd)} w/ loop {cs(start_cell)}"',
        ),
        (
            "                for nb in joint_nb:\n                    if val in cands[nb]:\n                        _lg.on and",
            "                for nb in sorted(joint_nb):\n                    if val in cands[nb]:\n                        _lg.on and",
        ),
        ("for val, nb in sl[num][active]:", "for val, nb in sorted(sl[num][active]):"),
        (
            "            for nb in wl[active]:\n                if nb in visited_weak[num]:",
            "            for nb in sorted(wl[active]):\n                if nb in visited_weak[num]:",
        ),
    ],
    "solver/solve_als.py": [
        ("frozenset(cands[cell]) for cell in house\n", "frozenset(cands[cell]) for cell in sorted(house)\n"),
    ],
    "solver/solve_sue_de_coq.py": [
        ("for cell in box - intersection if", "for cell in sorted(box - intersection) if"),
        ("for cell in line - intersection if", "for cell in sorted(line - intersection) if"),
        ("for val in box_als_vals:", "for val in sorted(box_als_vals):"),
        ("for val in line_als_vals:", "for val in sorted(line_als_vals):"),
    ],
    "solver/solve_fish.py": [
        ("        for cell in group:\n", "        for cell in sorted(group):\n"),
        ("    for cell in all_gts:\n", "    for cell in sorted(all_gts):\n"),
    ],
    "solver/solve_aic.py": [
        (
            "from gridsolver.abstract_grids.grid import Grid\n",
            "from gridsolver.abstract_grids.grid import Grid\nfrom gridsolver.abstract_grids.rule_container import OrderedSet\n",
        ),
        ("links.setdefault(source, set()).add(target)", "links.setdefault(source, OrderedSet()).add(target)"),
        (
            "    group_nodes = {\n        node for node in strong if isinstance(node[0], frozenset)\n    }\n",
            "    group_nodes = [\n        node for node in strong if isinstance(node[0], frozenset)\n    ]\n",
        ),
    ],
    "solver/rulehelpers.py": [
        (
            "                if derived != 0:\n                    grid._candidates[next(iter(target))].clear()",
            "                if derived != 0:\n                    grid._candidates[min(target)].clear()",
        ),
        (
            "                    if o_sum != 0:\n                        grid._candidates[next(iter(target))].clear()",
            "                    if o_sum != 0:\n                        grid._candidates[min(target)].clear()",
        ),
    ],
    "rules/sumrules.py": [
        (") for i in intersect]", ") for i in sorted(intersect)]"),
    ],
    "rules/topology.py": [
        (
            "        for cell in cells:\n            candidates[cell].discard(self.selected_value)",
            "        for cell in sorted(cells):\n            candidates[cell].discard(self.selected_value)",
        ),
        (
            "            for cell in possible - selected:\n",
            "            for cell in sorted(possible - selected):\n",
        ),
    ],
}


def main(repo, out):
    repo, out = pathlib.Path(repo), pathlib.Path(out)
    if out.exists():
        shutil.rmtree(out)
    shutil.copytree(repo / "gridsolver", out / "gridsolver", ignore=shutil.ignore_patterns("__pycache__"))
    for name, edits in EDITS.items():
        path = out / "gridsolver" / name
        text = path.read_text(encoding="utf-8")
        for old, new in edits:
            if text.count(old) != 1:
                raise SystemExit(f"{name}: {text.count(old)} times: {old[:90]!r}")
            text = text.replace(old, new)
        path.write_text(text, encoding="utf-8", newline="\n")


if __name__ == "__main__":
    main(*sys.argv[1:])
