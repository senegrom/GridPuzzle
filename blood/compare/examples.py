"""Write the example puzzles of this repository as a list of {"name", "payload"}, which the other scripts take.

usage: python examples.py OUT.json
"""

import json
import pathlib
import sys

known = pathlib.Path(__file__).resolve().parents[1] / "known/puzzles.txt"
lines = [line.split("\t") for line in known.read_text(encoding="utf-8").split("\n")[:-1]]
puzzles = [{"name": name, "payload": json.loads(puzzle)} for name, puzzle, _ in lines if name.startswith("Examples/")]
pathlib.Path(sys.argv[1]).write_text(json.dumps(puzzles), encoding="utf-8")
print(f"{len(puzzles)} puzzles")
