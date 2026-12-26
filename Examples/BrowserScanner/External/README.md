# Corners and digits of twelve external pictures

`ground-truth.json` has what the dataset [Lexski/sudoku-image-recognition](https://huggingface.co/datasets/Lexski/sudoku-image-recognition) says about twelve pictures of Sudokus from its test split, at one fixed revision: the name of each and its SHA-256, the four corners of its grid (clockwise from the top left, in pixels) and its 81 cells. A cell has ten flags: whether it is solved, and whether it shows a 1, a 2 and so on up to 9. An unsolved cell may show pencil marks.

The twelve come first when the names in the dataset's list, written there with a backslash, are sorted by their SHA-256. So nobody picked them by hand, and none was left out for being hard to read. `metadata_sha256` is the digest of that list.

The pictures are not here. `node scripts/fetch_live_fixtures.cjs` fetches them into `live-fixtures/`, which git ignores, checks each against its SHA-256 and writes this file there again with the pictures in it. `scripts/external_replay_regressions.cjs` holds three of them before the live camera, and `scripts/live_motion_regressions.cjs` follows all twelve through small movements.

## Rights

The dataset is CC0 1.0. Its pictures are other people's, which is why they are fetched for the tests and not kept here.
