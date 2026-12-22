"""Native tests for the same adapter shipped inside the browser archive."""
import json
from pathlib import Path
import pytest
from gridsolver.web_api import build_grid, solve_payload, solve_json

# Payloads shared with the browser's own contract tests (input-safety.test.js).
FIXTURES = json.loads(
    (Path(__file__).parents[1] / "web/tests/fixtures/payloads.json").read_text(encoding="utf-8")
)


def puzzle(kind='sudoku', rows=4, cols=None, cells=None, **extra):
    cols = rows if cols is None else cols
    return dict(version=1, type=kind, rows=rows, cols=cols,
                boxRows=2, boxCols=2,
                cells=[None] * (rows * cols) if cells is None else cells, **extra)


SQUARE = [1,2,3,4, 3,4,1,2, 2,1,4,3, 4,3,2,1]


def test_row_major_and_unchanged_input():
    p = puzzle(cells=SQUARE.copy())
    p['cells'][6] = None
    before = json.dumps(p)
    result = solve_payload(p)
    assert result['status'] == 'unique'
    assert result['solutions'][0]['cells'] == SQUARE
    assert json.dumps(p) == before


def test_multiple_and_no_solution():
    assert solve_payload(puzzle())['status'] == 'multiple'
    p = puzzle(cells=SQUARE.copy())
    p['cells'][1] = 1
    assert solve_payload(p)['status'] == 'no-solution'


@pytest.mark.parametrize('kind', ['latinsquare', 'futoshiki', 'killersudoku', 'kenken'])
def test_dense_families(kind):
    extra = {}
    if kind in ('killersudoku', 'kenken'):
        extra['cages'] = [{'cells': [i], 'target': n, 'op': '+'} for i, n in enumerate(SQUARE)]
    if kind == 'futoshiki':
        extra['inequalities'] = [{'less': 0, 'greater': 1}]
    p = puzzle(kind, cells=SQUARE.copy(), **extra)
    p['cells'][0] = None
    assert solve_payload(p)['solutions'][0]['cells'] == SQUARE


PATH = [1, 2, None, None, None, None, None, None, 9]
DIAGONAL = [1,2,3,4, 3,4,1,2, 4,3,2,1, 2,1,4,3]
PANDIAGONAL = [(2 * (i // 5) + i % 5) % 5 + 1 for i in range(25)]
RUNS_OF_FIVE = [{'cell': 1, 'down': 5}, {'cell': 2, 'down': 5},
                {'cell': 3, 'across': 5}, {'cell': 6, 'across': 5}]


def given(solution, *cells):
    return [value if i in cells else None for i, value in enumerate(solution)]


# (the board, the same board without its family's rule, the one solution)
RULES = {
    'sudoku: the boxes': (
        puzzle(cells=given(SQUARE, 0, 3, 13, 14)),
        puzzle('latinsquare', cells=given(SQUARE, 0, 3, 13, 14)), SQUARE),
    'killersudoku: the cages': (
        puzzle('killersudoku', cages=[{'cells': [i], 'target': n} for i, n in enumerate(SQUARE)]),
        puzzle(), SQUARE),
    'kenken: the cages': (
        puzzle('kenken', 2, cages=[{'cells': [0], 'target': 1, 'op': '='}, {'cells': [2], 'target': 2, 'op': '='},
                                   {'cells': [1, 3], 'target': 1, 'op': '-'}]),
        puzzle('latinsquare', 2), [1, 2, 2, 1]),
    'futoshiki: the signs': (
        puzzle('futoshiki', 2, inequalities=[{'less': 0, 'greater': 1}]),
        puzzle('futoshiki', 2), [1, 2, 2, 1]),
    'diagonallatinsquare: the diagonals': (
        puzzle('diagonallatinsquare', cells=given(DIAGONAL, 0, 1, 8)),
        puzzle('latinsquare', cells=given(DIAGONAL, 0, 1, 8)), DIAGONAL),
    'pandiagonallatinsquare: the broken diagonals': (
        puzzle('pandiagonallatinsquare', 5, cells=given(PANDIAGONAL, 0, 1, 2, 3, 4, 5)),
        puzzle('latinsquare', 5, cells=given(PANDIAGONAL, 0, 1, 2, 3, 4, 5)), PANDIAGONAL),
    'numbrix: no diagonal steps': (
        puzzle('numbrix', 3, cells=PATH), puzzle('hidato', 3, cells=PATH), [1, 2, 3, 6, 5, 4, 7, 8, 9]),
    'kakuro: a printed digit': (
        puzzle('kakuro', 3, cells=['#', '#', '#', '#', 1, None, '#', None, None], clues=RUNS_OF_FIVE),
        puzzle('kakuro', 3, cells=['#', '#', '#', '#', None, None, '#', None, None], clues=RUNS_OF_FIVE),
        ['#', '#', '#', '#', 1, 4, '#', 4, 1]),
}


@pytest.mark.parametrize('rule', RULES)
def test_a_familys_own_rule_reaches_the_solver(rule):
    """Each board has one solution under its family's rule and several without
    it, so an adapter that loses or swaps the rule changes the answer. The
    almost full boards of test_dense_families and the app's demo boards do not
    show that: a row alone decides their blanks."""
    board, without, solution = RULES[rule]
    result = solve_payload(board)
    assert result['status'] == 'unique'
    assert result['solutions'][0]['cells'] == solution
    assert solve_payload(without)['status'] == 'multiple'


PLACES = {
    'futoshiki: two signs, one along each axis': (
        puzzle('futoshiki', 3, inequalities=[{'less': 1, 'greater': 0}, {'less': 0, 'greater': 3}]),
        [2, 1, 3, 3, 2, 1, 1, 3, 2]),
    'kakuro: a cell with both sums, and a digit above the board size': (
        puzzle('kakuro', 4, cells=['#', '#', '#', '#', '#', '#', 5, None, '#', None, None, None, '#', None, None, '#'],
               clues=[{'cell': 2, 'down': 10}, {'cell': 3, 'down': 4}, {'cell': 5, 'across': 8, 'down': 7},
                      {'cell': 8, 'across': 7}, {'cell': 12, 'across': 6}]),
        ['#', '#', '#', '#', '#', '#', 5, 3, '#', 2, 4, 1, '#', 5, 1, '#']),
    'str8ts: a black cell off the diagonal': (
        puzzle('str8ts', 3, cells=[1, '#', None, None, 1, None, None, None, None], black=[1]),
        [1, '#', 2, 2, 1, 3, 3, 2, 1]),
}


@pytest.mark.parametrize('board', PLACES)
def test_every_clue_reaches_the_solver_in_its_place(board):
    """None of these is its own mirror image, and each has more than one clue
    of its kind, so one that is lost, or put where its row and column are
    swapped, changes the answer."""
    clues, solution = PLACES[board]
    result = solve_payload(clues)
    assert result['status'] == 'unique'
    assert result['solutions'][0]['cells'] == solution


def test_a_slitherlink_loop_that_is_not_its_own_mirror_image():
    result = solve_payload(puzzle('slitherlink', 2, cells=[3, 3, 1, 1]))
    assert result['status'] == 'unique'
    assert result['solutions'][0]['edges'] == [
        ['H', 0, 0], ['H', 0, 1], ['H', 1, 0], ['H', 1, 1], ['V', 0, 0], ['V', 0, 2]]


def test_path_blocked_and_rectangular():
    p = puzzle('hidato', 2, 3, [1, '#', 5, 2, None, 4])
    result = solve_payload(p)
    assert result['status'] == 'unique'
    assert result['solutions'][0]['cells'] == [1, '#', 5, 2, 3, 4]
    p = puzzle('numbrix', 2, 3, [1, 2, 3, 6, None, 4])
    assert solve_payload(p)['solutions'][0]['cells'] == [1, 2, 3, 6, 5, 4]


def test_slitherlink_zero_and_edge_encoding():
    assert solve_payload(puzzle('slitherlink', 1, cells=[0]))['status'] == 'no-solution'
    result = solve_payload(puzzle('slitherlink', 1, cells=[4]))
    assert result['status'] == 'unique'
    assert result['solutions'][0]['edges'] == [['H', 0, 0], ['H', 1, 0], ['V', 0, 0], ['V', 0, 1]]


def test_kakuro():
    p = puzzle('kakuro', 3, cells=['#','#','#', '#',1,None, '#',None,None], clues=[
        {'cell': 1, 'down': 4}, {'cell': 2, 'down': 6},
        {'cell': 3, 'across': 3}, {'cell': 6, 'across': 7}])
    result = solve_payload(p)
    assert result['status'] == 'unique'
    assert result['solutions'][0]['cells'] == ['#','#','#', '#',1,2, '#',3,4]


@pytest.mark.parametrize('bad', [True, -1, 0, 26, 3.5, '4', None])
def test_bad_dimensions(bad):
    with pytest.raises(ValueError):
        build_grid(puzzle(rows=4) | {'rows': bad})


@pytest.mark.parametrize('change', [
    {'type': 'auto'}, {'cells': [True] * 16}, {'cells': [0] * 16},
    {'rows': 3}, {'version': 2}, {'diagonal': True},
    {'inequalities': [{'less': 0, 'greater': 1}]},
    {'cells': ['#'] * 16}, {'boxRows': 3},
    {'cages': [{'cells': [0], 'target': 1}]},
])
def test_reject_silently_ignored_or_malformed_data(change):
    with pytest.raises(ValueError):
        build_grid(puzzle() | change)


def test_missing_and_overlapping_cages():
    for cages in ([], [{'cells': [0], 'target': 1}],
                  [{'cells': [0,0], 'target': 3}]):
        with pytest.raises(ValueError):
            build_grid(puzzle('killersudoku', cages=cages))


def test_invalid_json_and_executable_text():
    assert json.loads(solve_json('import os'))['status'] == 'invalid'
    assert json.loads(solve_json('[]'))['status'] == 'invalid'
    assert json.loads(solve_json('x' * 200001))['status'] == 'invalid'


def test_browser_str8ts_numbered_black_cell():
    from gridsolver.web_api import solve_payload
    p = {
        "version": 1, "type": "str8ts", "rows": 3, "cols": 3,
        "black": [4],
        "cells": [1, 2, 3, 2, 3, 1, 3, 1, None],
        "cages": [], "inequalities": [], "clues": [],
    }
    result = solve_payload(p)
    assert result["status"] == "unique"
    assert result["solutions"][0]["cells"] == [1,2,3,2,3,1,3,1,2]


def test_unexpected_solver_exception_is_reported_not_raised(monkeypatch):
    import gridsolver.web_api as web_api

    def explode(payload):
        raise RuntimeError('unexpected solver state')

    monkeypatch.setattr(web_api, 'build_grid', explode)
    result = json.loads(solve_json('{"type": "sudoku", "rows": 4, "cols": 4, "cells": ' + json.dumps([None] * 16) + '}'))
    assert result['status'] == 'error'
    assert 'RuntimeError' in result['message']


def test_json_nested_too_deeply_is_invalid_data_not_a_solver_error(monkeypatch):
    # json.loads recurses per level. Where the stack runs out first (Windows
    # here, Pyodide in the browser) it raised RecursionError, which the
    # adapter reported as a solver error; where the text parses (Linux), the
    # payload checks reject it. Either way it is invalid data.
    for text in ('[' * 100_000 + ']' * 100_000, '{"a":' * 30_000 + '1' + '}' * 30_000):
        assert json.loads(solve_json(text))['status'] == 'invalid'

    import types
    import gridsolver.web_api as web_api

    def exhausted(text):
        raise RecursionError('maximum recursion depth exceeded while decoding a JSON array')

    monkeypatch.setattr(web_api, 'json', types.SimpleNamespace(loads=exhausted, dumps=json.dumps))
    assert json.loads(solve_json('[[]]')) == {'status': 'invalid', 'message': 'Puzzle data is nested too deeply'}


def test_a_failed_solve_still_releases_the_partition_cache(monkeypatch):
    import gridsolver.web_api as web_api
    from gridsolver.rules import sumrules

    def fill_then_fail(grid, **options):
        sumrules._PARTITION_MASKS.get(6, 30, 9)
        raise RuntimeError('solver failed after filling the cache')

    monkeypatch.setattr(web_api, 'solve', fill_then_fail)
    result = json.loads(solve_json(json.dumps(puzzle())))
    assert result['status'] == 'error'
    assert sumrules._PARTITION_MASKS.info() == (0, 0)


def test_escaped_key_error_is_a_solver_error_not_invalid_data(monkeypatch):
    # Every payload check raises ValueError or TypeError. A KeyError can only
    # be a bug, and reporting it as invalid data sent users to recheck clues.
    import gridsolver.web_api as web_api

    def lookup_bug(payload):
        return {}['missing']

    monkeypatch.setattr(web_api, 'build_grid', lookup_bug)
    result = json.loads(solve_json('{"type": "sudoku", "rows": 4, "cols": 4, "cells": ' + json.dumps([None] * 16) + '}'))
    assert result == {'status': 'error', 'message': "KeyError: 'missing'"}


def _fail_in_search(monkeypatch, fault):
    from gridsolver.abstract_grids.grid import Grid

    def pick_branch_cell(self):
        raise fault

    # Only the search calls it, after build_grid has returned.
    monkeypatch.setattr(Grid, 'get_smallest_candidate_set_gt1', pick_branch_cell)


class _Unrenderable:
    """A "solution" whose rendering raises the given exception."""

    def __init__(self, fault):
        self.fault = fault

    def __iter__(self):
        raise self.fault


def _fail_in_rendering(monkeypatch, fault):
    import gridsolver.web_api as web_api

    monkeypatch.setattr(web_api, 'solve', lambda grid, **options: {_Unrenderable(fault)})


@pytest.mark.parametrize('stage', [_fail_in_search, _fail_in_rendering], ids=['search', 'rendering'])
@pytest.mark.parametrize('fault', [ValueError('No cell has more than one candidate'),
                                   TypeError('unsupported operand type(s)')], ids=['ValueError', 'TypeError'])
def test_value_or_type_error_after_the_grid_is_built_is_a_solver_error(monkeypatch, stage, fault):
    # Only the data checks mean invalid data. The same types raised once the
    # grid is built are bugs, and 'invalid' sent users to recheck right clues.
    import gridsolver.web_api as web_api

    built = []
    build_grid = web_api.build_grid
    monkeypatch.setattr(web_api, 'build_grid', lambda payload: built.append(build_grid(payload)) or built[-1])
    stage(monkeypatch, fault)
    # Two solutions (the first and third rows' 1 and 2 swap): the search branches.
    cells = [None if i in (0, 1, 8, 9) else value for i, value in enumerate(SQUARE)]

    result = json.loads(solve_json(json.dumps(puzzle(cells=cells))))

    assert len(built) == 1
    assert result == {'status': 'error', 'message': f'{type(fault).__name__}: {fault}'}


def test_data_errors_from_building_the_grid_stay_invalid(monkeypatch):
    import gridsolver.web_api as web_api
    from gridsolver.web_api import InvalidPuzzleError

    # A payload check, and a check of a puzzle class build_grid calls.
    short = puzzle(cells=[None] * 15)
    repeated = puzzle('hidato', 2, 3, [1, 1, None, None, None, None])
    assert json.loads(solve_json(json.dumps(short))) == {
        'status': 'invalid', 'message': 'Expected exactly 16 row-major cells'}
    assert json.loads(solve_json(json.dumps(repeated))) == {
        'status': 'invalid', 'message': 'Duplicate path clue 1 at (0, 0) and (0, 1)'}
    with pytest.raises(InvalidPuzzleError, match='Expected exactly 16'):
        solve_payload(short)

    def wrong_type(payload):
        raise TypeError('cells must be a list')

    monkeypatch.setattr(web_api, 'build_grid', wrong_type)
    assert json.loads(solve_json(json.dumps(puzzle()))) == {
        'status': 'invalid', 'message': 'cells must be a list'}


@pytest.mark.parametrize("fixture", FIXTURES, ids=lambda f: f["name"])
def test_shared_payload_contract(fixture):
    if fixture["solver"]:
        build_grid(fixture["payload"])
    else:
        with pytest.raises(ValueError):
            build_grid(fixture["payload"])


def test_numbered_black_clue_changes_the_solution_count():
    puzzle = {
        "version": 1, "type": "str8ts", "rows": 3, "cols": 3,
        "cells": [1, None, None, None, 3, None, None, None, None],
        "black": [4],
    }
    assert solve_payload(puzzle)["status"] == "unique"
    puzzle["cells"][4] = "#"
    assert solve_payload(puzzle)["status"] == "multiple"


@pytest.mark.parametrize("operator", [None, "", False, {}, 1])
def test_explicit_invalid_operator_is_not_the_omitted_sum_default(operator):
    puzzle = {
        "type": "kenken", "rows": 2, "cols": 2,
        "cells": [1, 2, 2, 1],
        "cages": [{"cells": [i], "target": v, "op": operator}
                  for i, v in enumerate([1, 2, 2, 1])],
    }
    with pytest.raises(ValueError, match="operator"):
        build_grid(puzzle)


@pytest.mark.parametrize("explicit", [False, True])
def test_sum_default_and_explicit_sum_have_identical_solutions(explicit):
    puzzle = {
        "type": "kenken", "rows": 2, "cols": 2,
        "cells": [1, 2, 2, 1],
        "cages": [{"cells": [i], "target": v, **({"op": "+"} if explicit else {})}
                  for i, v in enumerate([1, 2, 2, 1])],
    }
    assert solve_payload(puzzle)["status"] == "unique"
