import ast
from pathlib import Path

import pytest

from gridsolver.abstract_grids.grid import Grid, TechniqueProfile
from gridsolver.solver import solve_forcing_chain
from gridsolver.solver.atomic_solver import AtomicSolver


def test_power_action_pipeline_does_not_allocate_lambdas():
    path = (
        Path(__file__).resolve().parents[1]
        / "gridsolver/solver/atomic_solver.py"
    )
    tree = ast.parse(path.read_text(encoding="utf-8"))
    method = next(
        node
        for node in ast.walk(tree)
        if isinstance(node, ast.FunctionDef)
        and node.name == "_solve_power_actions"
    )
    assert not any(
        isinstance(node, ast.Lambda)
        for node in ast.walk(method)
    )


def test_action_dispatch_forwards_positional_arguments():
    solver = AtomicSolver(Grid(1), [], set())
    seen = []

    def action(first, second):
        seen.append((first, second))

    assert solver._act("test", action, 1, "two") == "test"
    assert seen == [(1, "two")]


@pytest.mark.parametrize("profile", (TechniqueProfile.FULL, TechniqueProfile.GENERIC))
def test_values_are_tried_out_only_before_the_first_guess(monkeypatch, profile):
    monkeypatch.setattr(AtomicSolver, "_act", lambda self, label, *_: label)
    grid = Grid(2)
    grid.technique_profile = profile

    def actions(steps):
        return list(AtomicSolver(grid, steps, set())._solve_power_actions())

    before_any_guess, below_a_guess, after_a_guess = actions([0]), actions([0, 0]), actions([1])
    token = solve_forcing_chain._in_forcing_chain.set(True)
    try:
        in_a_forcing_chain = actions([])
    finally:
        solve_forcing_chain._in_forcing_chain.reset(token)

    left_out = {"forcing_chain", "nishio", "forcing_net", "hidden_tuples", "fish3", "finned-fish2", "fish", "finned-fish"}
    assert {"forcing_chain", "nishio", "forcing_net"} <= set(before_any_guess)
    assert below_a_guess == after_a_guess == in_a_forcing_chain == [label for label in before_any_guess if label not in left_out]
