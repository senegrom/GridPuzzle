# What the solver is known to do

Questions to the solver in the folder above, with the answers that it gave. `blood test` asks them again
(`known_tests.blood`), so that a change of the solver shows here before anybody else meets it.

| File | What is in it |
|---|---|
| `puzzles.txt` | In each line a name, a puzzle in the web app's JSON, and the answer, with tabs between: the examples of up to 25 rows, the payloads of the app's own tests, small boards that each turn on one rule, boards made up at random (small ones, and larger ones for the logs), and damaged data, most of which is refused. `tests/app-solver.test.mjs` sends the same through `solver.wasm`. |
| `logs/` | Every deduction and trial on the way to the solutions: a file for each folder of `Examples/`, and `boards.txt` for kinds and outcomes that the examples lack. The checksum under a log stands for the same log with every grid, so a rule that says more or less than before shows too. Boards of more than 15 rows go without it. |
| `techniques.txt` | Positions, each a line of JSON, and below what every technique finds there. |
| `texts.txt` | In each line a text and how it is given, and after a tab the puzzle that is read from it, or why it is refused. |
| `commands.txt` | Command lines with what they print (errors after `2>`, and `␛` for the start of a colour) and their exit status. |

A test that fails here says that something has changed, not that it was right before: the other tests see to that. If the change
is meant, write the files anew and look at what has changed:

    cd blood
    blood run --release gridsolver.known.main
    git diff known

New puzzles in `Examples/` get their place that way too. To ask something else, add a question in the form of the others,
without an answer, before you run the program.

The puzzles of `Examples/`, and what is worked out from them here, keep the terms that `Examples/NOTICE.md` names.
