# The phone app's solver

A small, fast solver for the app in [`web/`](../web/README.md), written in [Blood](https://blood-lang.org) and
compiled to one WebAssembly file, `solver.wasm`. It takes the same JSON as `solve_json` in
`gridsolver/web_api.py` and gives the same answers; it has none of the Python solver's techniques or steps.

A general solver with conflict learning (`sat.blood`) does the search. The rest translates the puzzles for it:
`board.blood` (values, cages, streets), `path.blood` (Hidato, Numbrix) and `loop.blood` (Slitherlink).
`puzzle.blood` checks the data and picks each family's rules, `web.blood` is the entry point.

After a change:

```sh
cd engine && blood test                 # Blood 0.0.21
python scripts/build_engine.py          # writes solver.wasm and solver.json; commit both
python -m pytest tests/test_engine.py   # every example, and random boards against the Python solver
```

`node engine/solve.mjs < puzzles.json` solves a JSON array of puzzles.

Known limits: a Latin square of 19 x 19 or more, a Slitherlink cut in two by a wall of zeros, or a 15 x 15 Numbrix with
only a few numbers can take long. The app then stops at its search limit, as it did with the Python solver.
