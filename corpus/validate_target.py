"""Check a target before it is stored, by what the app itself goes by.

blood/solver.wasm refuses a puzzle that is not well formed. web/solution-check.js
holds the solution, where there is one, against the ORIGINAL puzzle, so that a
completed witness cannot overwrite givens or blocked cells or bypass cage rules.
Both run in Node, in validate_target.mjs.
"""
import atexit
import json
import subprocess
from functools import cache
from pathlib import Path

CHECK = Path(__file__).with_name("validate_target.mjs")


class InvalidTargetError(ValueError):
    """The puzzle is not well formed, or its stored solution breaks a rule."""


@cache
def checker() -> subprocess.Popen:
    """One process for all targets of a run: they come by the thousand."""
    process = subprocess.Popen(["node", str(CHECK)], stdin=subprocess.PIPE, stdout=subprocess.PIPE, encoding="utf-8")
    atexit.register(process.communicate)  # ends its input, and so the process
    return process


def validate_target(puzzle: dict, solution: list | None = None) -> None:
    """Raise InvalidTargetError with what is wrong. Any other exception means
    that the check itself failed, and says nothing about the target.

    A transcription with no solution has a checked shape, not a proved solution
    or uniqueness.
    """
    process = checker()
    process.stdin.write(json.dumps([puzzle, solution]) + "\n")
    process.stdin.flush()
    answer = process.stdout.readline()
    if not answer:
        raise RuntimeError(f"{CHECK.name} has ended without an answer")
    fault = json.loads(answer)
    if fault is not None:
        raise InvalidTargetError(fault)
