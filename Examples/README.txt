Example corpora for GridPuzzle.

Corpora for ten of the twelve families: Sudoku, Killer Sudoku, Futoshiki, KenKen, Latin squares (plain and pandiagonal), Hidato, Kakuro, Numbrix and Slitherlink. Diagonal Latin squares and Str8ts have no corpus here; BrowserScanner/Newspaper holds one Str8ts and one Sudoku newspaper photograph for the scanner's regression suite.

The Hidato, Kakuro, Numbrix and Slitherlink files are CSP-Rules forms and load through the normal file route (gridpuzzle --file Examples/Hidato/...); extended CI solves each of those corpora weekly and on every push to master that changes them, each file in a process of its own.

The Sudokus in 16x16, 25x25+ and CLIPS-puzzles-big have spaces between their numbers: load them with --space-separated.

Each puzzle file holds the puzzle and the header it came with (reference, ASCII
rendering, difficulty rating). Most of the CSP-Rules solving transcripts these
files were distributed with -- the derivation step by step and its timing, which
the loaders do not read -- were removed; they remain in this repository's
history. The Sudokus in Subsets, five of those in 16x16 and one pandiagonal
Latin square still have theirs.

Where applicable, source websites or authors are identified by the nested folder names and local README files.
