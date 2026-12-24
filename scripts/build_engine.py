"""Build engine/solver.wasm, the app's solver, from its Blood source.

    python scripts/build_engine.py

Needs Blood (https://blood-lang.org), as `blood` or the command in the BLOOD
environment variable. engine/solver.json records what the file was built from;
tests/test_engine.py fails when a source has changed since.
"""

from __future__ import annotations

import hashlib
import json
import os
import shutil
import subprocess
from pathlib import Path

ENGINE = Path(__file__).resolve().parent.parent / "engine"


def sources_digest() -> str:
    """SHA-256 over every Blood source but the tests, whichever line endings the checkout uses."""
    digest = hashlib.sha256()
    for path in sorted(ENGINE.glob("[!.]*.blood")):
        if not path.stem.endswith("_tests"):
            digest.update(path.name.encode() + b"\0" + path.read_bytes().replace(b"\r\n", b"\n") + b"\0")
    return digest.hexdigest()


def main() -> None:
    blood = os.environ.get("BLOOD") or shutil.which("blood")
    if not blood:
        raise SystemExit("Blood is not installed: see https://blood-lang.org, or set BLOOD to its command")
    environment = os.environ | {
        # Always from scratch: Blood 0.0.21 can reuse outdated code after some
        # edits (anomalyco/blood issue 2519).
        "BLOOD_QUERY_V2_COLD": "1",
        # No SIMD: it made no difference in speed, and iOS before 16.4 lacks it.
        "BLOOD_CPU": "-mno-simd128",
    }
    wasm = ENGINE / "solver.wasm"
    subprocess.run(
        [blood, "build", "gridpuzzle", "--target", "wasm32-unknown-unknown", "--emit", "cdylib", "--opt", "s", "-o", str(wasm)],
        cwd=ENGINE, env=environment, check=True,
    )
    version = subprocess.run([blood, "--version"], capture_output=True, text=True, check=True).stdout.split()[1]
    built = {"blood": version, "sources": sources_digest(), "wasm": hashlib.sha256(wasm.read_bytes()).hexdigest()}
    (ENGINE / "solver.json").write_text(json.dumps(built, indent=2) + "\n", encoding="utf-8", newline="\n")
    print(f"Built {wasm.name}, {wasm.stat().st_size} bytes, with Blood {version}")


if __name__ == "__main__":
    main()
