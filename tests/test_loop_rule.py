"""BoardLoopRule, all of Slitherlink in one rule: whatever it says must hold for every loop that fits.

The loops of small boards are listed here without the solver. Lines have the names that Slitherlink gives them:
("H", row, column) is the line above that cell, ("V", row, column) the one to its left.
"""

import pickle
import random
from collections import defaultdict
from functools import cache
from itertools import combinations, product

import pytest

from gridsolver.abstract_grids.grid import Grid, SolveStatus
from gridsolver.abstract_grids.immutable_grid import ImmutableGrid
from gridsolver.grid_classes.slitherlink import Slitherlink
from gridsolver.rules.loop import BoardLoopRule
from gridsolver.rules.rules import InvalidGrid, Rule
from gridsolver.solver import solver
from gridsolver.solver.propagation import apply_rules, propagate_basic
from gridsolver.solver.validation import InvalidSolutionError, validate_solution

OFF, ON = Slitherlink.OFF, Slitherlink.ON
SIZES = [(1, 1), (1, 2), (2, 1), (1, 6), (6, 1), (2, 2), (2, 3), (3, 2), (2, 5), (3, 3), (3, 4)]


def around(row, col):
    return frozenset({("H", row, col), ("H", row + 1, col), ("V", row, col), ("V", row, col + 1)})


def is_loop(lines):
    """Whether a walk along the lines, with one way on at every point, uses all of them and ends where it began."""
    ways = defaultdict(list)
    for kind, row, col in lines:
        ends = (row, col), (row, col + 1) if kind == "H" else (row + 1, col)
        for here, there in (ends, ends[::-1]):
            ways[here].append(there)
    if not lines or any(len(others) != 2 for others in ways.values()):
        return False
    before = start = next(iter(ways))
    here, steps = ways[start][0], 1
    while here != start:
        before, here = here, next(point for point in ways[here] if point != before)
        steps += 1
    return steps == len(lines)


@cache
def loops(rows, cols):
    """Every loop goes around some cells: take all sets of cells and keep the borders that are one loop."""
    borders = []
    cells = list(product(range(rows), range(cols)))
    for size in range(1, len(cells) + 1):
        for inside in combinations(cells, size):
            border = frozenset()
            for cell in inside:
                border ^= around(*cell)   # a line between two of the cells drops out again
            borders.append(border)
    return [border for border in borders if is_loop(border)]


def clues_of(loop, rows, cols):
    return [[len(around(row, col) & loop) for col in range(cols)] for row in range(rows)]


def fitting(clues, lines):
    """The loops with these numbers of lines around the clues and with these lines on or off."""
    shown = [(around(row, col), clue) for row, clues_in_row in enumerate(clues) for col, clue in enumerate(clues_in_row) if clue is not None]
    return [loop for loop in loops(len(clues), len(clues[0]))
            if all(len(near & loop) == clue for near, clue in shown) and all((line in loop) == (value == ON) for line, value in lines.items())]


def position(rng, rows, cols):
    """Some clues and some lines of one loop, in three of ten cases with a mistake."""
    loop = rng.choice(loops(rows, cols))
    share = rng.choice((0, 0.2, 0.5, 1))
    clues = [[clue if rng.random() < share else None for clue in row] for row in clues_of(loop, rows, cols)]
    share = rng.choice((0, 0.1, 0.3, 0.6, 1))
    names = Slitherlink(clues).cell_to_key
    lines = {line: ON if line in loop else OFF for line in names if rng.random() < share}
    if rng.random() < 0.15:
        clues[rng.randrange(rows)][rng.randrange(cols)] = rng.randrange(5)
    elif rng.random() < 0.2:
        lines[rng.choice(names)] = rng.choice((OFF, ON))
    return clues, lines


def test_the_list_of_loops_is_complete():
    assert [len(loops(n, n)) for n in (1, 2, 3)] == [1, 13, 213]   # https://oeis.org/A140517


@pytest.mark.parametrize("rows, cols", SIZES)
def test_the_rule_never_speaks_against_a_loop_that_fits(rows, cols):
    rng = random.Random(f"{rows} x {cols}")
    seen = set()
    for _ in range(150):
        clues, lines = position(rng, rows, cols)
        grid = Slitherlink(clues)
        grid.load_key_values(lines)
        status = propagate_basic(grid)
        fits = fitting(clues, lines)
        seen.add(status)
        if status is SolveStatus.INVALID:
            assert not fits, (clues, lines)
            continue
        for line in grid.cell_to_key:
            assert {ON if line in loop else OFF for loop in fits} <= grid.get_candidates(line), (clues, lines, line)
        assert (status is SolveStatus.SOLVED) == all(grid.known) == (not grid.rules), "a finished loop, and nothing else, ends the rule"
        if status is SolveStatus.SOLVED:
            assert [grid.selected_edges(grid.known)] == fits, (clues, lines)
    assert seen == set(SolveStatus)


@pytest.mark.parametrize("rows, cols", [(1, 1), (1, 5), (4, 1), (2, 3), (3, 2), (3, 3)])
def test_a_solve_finds_every_loop_that_fits(rows, cols):
    rng = random.Random(f"{rows} by {cols}")
    for _ in range(12):
        clues, lines = position(rng, rows, cols)
        grid = Slitherlink(clues)
        grid.load_key_values(lines)
        found = [grid.selected_edges(solution) for solution in solver.solve(grid, log_level=solver.QUIET)]
        assert len(found) == len(set(found))
        assert set(found) == set(fitting(clues, lines)), (clues, lines)


def read(picture):
    """A board as a picture: --- and | are lines that are on, x is one that is off."""
    width = max(map(len, picture))
    rows = [row.ljust(width) for row in picture]
    grid = Slitherlink([[None if clue == " " else int(clue) for clue in row[2::4]] for row in rows[1::2]])
    signs = {("V" if r % 2 else "H", r // 2, c): sign for r, row in enumerate(rows) for c, sign in enumerate(row[::4] if r % 2 else row[2::4])}
    grid.load_key_values({line: OFF if sign == "x" else ON for line, sign in signs.items() if sign != " "})
    return grid


def draw(grid):
    values = grid.values_by_key(grid.known)
    picture = []
    for row in range(grid.board_rows + 1):
        picture.append("+" + "+".join({0: "   ", OFF: " x ", ON: "---"}[values["H", row, col]] for col in range(grid.board_cols)) + "+")
        if row < grid.board_rows:
            clues = [*(f" {' ' if clue is None else clue} " for clue in grid.clues[row]), ""]
            picture.append("".join({0: " ", OFF: "x", ON: "|"}[values["V", row, col]] + clue for col, clue in enumerate(clues)).rstrip())
    return picture


PICTURES = {
    "a 3 in a corner uses both outer lines": (
        ["+   +   +",
         "  3",
         "+   +   +",
         "",
         "+   +   +"],
        ["+---+   +",
         "| 3",
         "+   +   +",
         "",
         "+   +   +"]),
    "a 1 in a corner uses neither": (
        ["+   +   +",
         "  1",
         "+   +   +",
         "",
         "+   +   +"],
        ["+ x +   +",
         "x 1",
         "+   +   +",
         "",
         "+   +   +"]),
    "a 2 in a corner has both neighbours inside": (
        ["+   +   +   +",
         "  2",
         "+   +   +   +",
         "",
         "+   +   +   +"],
        ["+   +---+   +",
         "  2",
         "+   +   +   +",
         "|",
         "+---+   +   +"]),
    "twos on a diagonal carry a corner to a 3": (
        ["+   +   +   +   +",
         "  2",
         "+   +   +   +   +",
         "      2",
         "+   +   +   +   +",
         "          3",
         "+   +   +   +   +"],
        ["+---+---+---+---+",
         "| 2 x   x   x   |",
         "+ x +---+---+ x +",
         "|   | 2 x   |   |",
         "+   + x +---+ x +",
         "        | 3 x   |",
         "+   + x +---+---+"]),
    "a 3 beside a 0": (
        ["+   +   +   +   +",
         "",
         "+   +   +   +   +",
         "      0   3",
         "+   +   +   +   +",
         "",
         "+   +   +   +   +"],
        ["+   +   +   +   +",
         "        |   x",
         "+   + x +---+ x +",
         "    x 0 x 3 |",
         "+   + x +---+ x +",
         "        |   x",
         "+   +   +   +   +"]),
    "the loop goes on where one way is left": (
        ["+   +   +   +",
         "    x",
         "+ x +   +   +",
         "    |",
         "+   +   +   +",
         "",
         "+   +   +   +"],
        ["+   +   +   +",
         "    x",
         "+ x +---+   +",
         "    |",
         "+   +   +   +",
         "",
         "+   +   +   +"]),
    "the loop does not close while a line is left out": (
        ["+---+   +   +   +",
         "|               |",
         "+---+   +   +   +"],
        ["+---+---+---+---+",
         "|   x   x   x   |",
         "+---+---+---+---+"]),
    "a closed loop is all there is": (
        ["+   +   +   +",
         "",
         "+   +---+   +",
         "    |   |",
         "+   +---+   +",
         "",
         "+   +   +   +"],
        ["+ x + x + x +",
         "x   x   x   x",
         "+ x +---+ x +",
         "x   |   |   x",
         "+ x +---+ x +",
         "x   x   x   x",
         "+ x + x + x +"]),
    "nothing lies beyond a wall": (
        ["+   +   +   +   +   +",
         "|         0",
         "+   +   +   +   +   +",
         "          0",
         "+   +   +   +   +   +"],
        ["+---+ x + x + x + x +",
         "|   |   x 0 x   x   x",
         "+   + x + x + x + x +",
         "        x 0 x   x   x",
         "+   + x + x + x + x +"]),
}
IMPOSSIBLE = {
    "no line at all": ["+   +   +", "  0   0", "+   +   +"],
    "a 3 that cannot get out of its corner": ["+   +   +   +", "      0   3", "+   +   +   +", "", "+   +   +   +"],
    "a small loop and one more line": ["+---+   +", "|   |   |", "+---+   +"],
    "a loop that misses a clue": ["+---+   +   +", "|   |     1", "+---+   +   +"],
    "a loop that crosses itself": ["+   +   +   +", "  2   3   1", "+   +   +   +", "      2   2", "+   +   +   +", "      3", "+   +   +   +"],
    "a line on either side of a wall": ["+   +   +   +", "|     0     |", "+   +   +   +"],
    "a line on either side of a crooked wall": ["+   +   +   +   +", "|         0", "+   +   +   +   +", "      0         |", "+   +   +   +   +"],
}


@pytest.mark.parametrize("before, after", PICTURES.values(), ids=PICTURES)
def test_what_follows_at_once(before, after):
    grid = read(before)
    propagate_basic(grid)
    assert draw(grid) == after


@pytest.mark.parametrize("picture", IMPOSSIBLE.values(), ids=IMPOSSIBLE)
def test_what_is_impossible_at_once(picture):
    grid = read(picture)
    assert not fitting(grid.clues, {line: value for line, value in grid.values_by_key(grid.known).items() if value})
    assert propagate_basic(grid) is SolveStatus.INVALID


def test_a_board_cut_in_two_needs_no_long_search():
    clues = [[None] * 8 + [0] + [None] * 8 for _ in range(8)]
    clues[4][4] = clues[4][12] = 3
    assert solver._solve_full(Slitherlink(clues), [], 1, set(), max_steps=100) == set()


@pytest.mark.parametrize("cells", [(), [(0, 0), (2, 2)], [(0, 0), (1, 1)], [(0, 0), (0, 1), (0, 2), (1, 0), (1, 2), (2, 0), (2, 1), (2, 2)]],
                         ids=["no loop", "two loops", "touching itself", "a ring"])
def test_the_border_of_these_cells_is_not_a_solution(cells):
    lines = frozenset()
    for cell in cells:
        lines ^= around(*cell)
    grid = Slitherlink([[None] * 3] * 3)
    with pytest.raises(InvalidSolutionError):
        validate_solution(grid, ImmutableGrid([ON if line in lines else OFF for line in grid.cell_to_key], 1, grid.len, 2))


def test_guesses_start_beside_clues_and_go_where_contradictions_came_up():
    clues = [[None] * 5 for _ in range(5)]
    clues[1][1] = clues[3][2] = clues[3][3] = 2

    def guess():
        return grid.cell_to_key[grid.get_smallest_candidate_set_gt1()[0]]
    grid = Slitherlink(clues)
    assert guess() == ("V", 3, 3), "the line between two clues"
    before = grid.trouble.copy()
    for _ in range(2):
        mark = grid.trail_mark()
        for line in sorted(around(1, 1))[:3]:
            grid[line] = OFF
        assert propagate_basic(grid) is SolveStatus.INVALID
        grid.trail_undo(mark)
    assert {line: now - then for line, now, then in zip(grid.cell_to_key, grid.trouble, before) if now > then} == dict.fromkeys(around(1, 1), 2)
    assert guess() in around(1, 1), "the clue that failed twice"
    assert grid.deepcopy().trouble == grid.trouble, "a solve works on a copy"


def test_a_guess_is_made_where_it_tells_most():
    # The four cells on the left are on one side, and so are those on the right.
    # The line between them tells about four cells, and all others about one.
    grid = Slitherlink([[None] * 4] * 2)
    for line in [("V", row, col) for row in (0, 1) for col in (1, 3)] + [("H", 1, col) for col in range(4)]:
        grid[line] = OFF

    def guess():
        return grid.cell_to_key[grid.get_smallest_candidate_set_gt1()[0]]
    assert propagate_basic(grid) is SolveStatus.NONE
    assert guess() == ("V", 0, 2)
    for _ in range(4):
        grid.note_failure(0, OFF)
    assert guess() == ("H", 0, 0), "a line where many guesses failed comes first"


class OneOf(Rule):
    """A user's rule: at most one of its lines is used. Its hash can be another one on every run, as that of a string is."""

    def __init__(self, gsz, cells, hash_now):
        super().__init__(gsz, cells)
        self.hash_now = hash_now

    def apply(self, known, candidates, guarantees=None):
        used = [cell for cell in self.cells if OFF not in candidates[cell]]
        if len(used) > 1:
            raise InvalidGrid()
        for cell in self.cells:
            if used and cell not in used:
                candidates[cell].discard(ON)
        return False, None, None

    def __hash__(self):
        return self.hash_now


def test_a_capped_answer_does_not_depend_on_the_order_of_the_rules():
    answers = set()
    for hash_now in range(8):
        grid = Slitherlink([[None, None, None], [0, None, None]])
        lines = ("H", 1, 0), ("H", 1, 2), ("V", 1, 3)
        grid.add_rule_checked(OneOf(grid, map(grid.compact_cell, lines), hash_now))
        answers.add(frozenset(solver.solve(grid, max_sols=1, log_level=solver.QUIET)))
    assert len(answers) == 1


def test_a_capped_answer_is_the_same_for_every_copy_and_leaves_the_board_alone():
    clues = [[None, 2, None, 1], [None] * 4, [3, None, None, 2], [None, None, 1, None]]
    grid, untouched = Slitherlink(clues), Slitherlink(clues)
    first = solver.solve(grid, max_sols=2, log_level=solver.QUIET)
    assert len(first) == 2
    for copy in (grid, grid.deepcopy(), pickle.loads(pickle.dumps(grid))):
        assert solver.solve(copy, max_sols=2, log_level=solver.QUIET) == first
    assert (grid, grid.trouble) == (untouched, untouched.trouble)


def test_rules_are_equal_if_their_clues_are():
    grid = Slitherlink([[None, 2]])
    assert {*grid.rules} == {BoardLoopRule(grid, [[None, 2]])}
    assert BoardLoopRule(grid, [[None, 2]]) != BoardLoopRule(grid, [[None, 3]])


def test_a_contradiction_of_any_kind_is_one():
    """A user's exception that does not know about cells ends a trial like any other."""
    class Reason(InvalidGrid):
        def __init__(self, reason):
            self.reason = reason

    class Never(OneOf):
        def apply(self, known, candidates, guarantees=None):
            raise Reason("never")
        __hash__ = Rule.__hash__

    grid = Grid(1, 2, max_elem=2)
    grid.add_rule_checked(Never(grid, (0, 1), 0))
    with pytest.raises(Reason):
        apply_rules(grid)
    assert solver.solve(grid, log_level=solver.QUIET) == set()
