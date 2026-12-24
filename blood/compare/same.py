"""Compare the logs of both solvers puzzle by puzzle.

usage: python same.py TRACE_EXE ORDERED_COPY PUZZLES.json [the options of trace.py]

Counts, for every kind of puzzle, how many logs are the same, and names the first few that are not.
"""

import collections
import json
import pathlib
import subprocess
import sys

exe, copy, puzzles, *options = sys.argv[1:]
jobs = ["--jobs", options.pop(options.index("--jobs") + 1)] if "--jobs" in options else ["--jobs", "6"]
options = [o for o in options if o != "--jobs"]
here = pathlib.Path(__file__).parent
theirs = subprocess.Popen(
    [sys.executable, here / "trace.py", copy, puzzles, *options, *jobs],
    stdout=subprocess.PIPE,
    encoding="utf-8",
)
# Windows does not find a program by a relative path with forward slashes.
exe = pathlib.Path(exe).resolve()
ours = subprocess.run([exe, puzzles, *options], stdout=subprocess.PIPE, encoding="utf-8").stdout.splitlines()
kinds = {
    c["name"]: c["payload"]["type"] for c in json.loads(pathlib.Path(puzzles).read_text(encoding="utf-8"))
}
count, differ = collections.Counter(), []
expected = theirs.communicate()[0].splitlines()
if len(ours) != len(expected):
    print(f"{len(ours)} logs here, {len(expected)} from Python")
for a, b in zip(ours, expected):
    name = b.split("\t")[0]
    count[kinds[name], a == b] += 1
    if a != b:
        differ.append(f"  {name}: {a.split(chr(9))[1:]} instead of {b.split(chr(9))[1:]}")
for kind in sorted({k for k, _ in count}):
    print(f"{kind}: {count[kind, True]} the same, {count[kind, False]} different")
print("\n".join(differ[:12]))
sys.exit(bool(differ))
