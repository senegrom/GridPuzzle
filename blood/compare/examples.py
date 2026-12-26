"""Write the example puzzles of this repository as a list of {"name", "payload"}, which the other scripts take.

usage: python examples.py OUT.json
"""

import json
import pathlib
import sys

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[2]))
from tests.test_app_solver import example_puzzles  # noqa: E402

puzzles = [{"name": name, "payload": payload} for name, payload in example_puzzles().items()]
pathlib.Path(sys.argv[1]).write_text(json.dumps(puzzles), encoding="utf-8")
print(f"{len(puzzles)} puzzles")
