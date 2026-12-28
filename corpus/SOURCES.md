# Puzzle image corpus

A local corpus of grid-puzzle images with machine-readable targets, used to
measure the browser scanner. It is **not published**: several sets are under
licences that allow private use only, and the images stay on this machine.

The corpus directory (default `E:\OneDrive\Coding\PuzzleCorpus`, override with
`PUZZLE_CORPUS`) holds **only images and targets**. Everything else — the
fetchers, the renderer, the generated index and this note — lives here in the
repository.

    <family>/<set>/<name>.<jpg|jpeg|png|webp>
    <family>/<set>/<name>.json

Every image has a target. A target is:

```json
{"puzzle": {…},              // exactly what the phone app gives its solver
 "corners": [[x,y], …],      // grid outline in image pixels, clockwise from top-left
 "solution": [ … ]}          // complete grid, where the source gives one
```

Only `puzzle` is always present. Before an image or target is written,
`corpus/validate_target.py` checks it by the app's own files, in Node.js: the
app's solver (`blood/solver.wasm`) has to accept the puzzle, so a target can
never disagree with its input contract, and the solution of a rendered target
has to keep every rule of the original puzzle (`web/solution-check.js`). Shape
acceptance alone does not prove a solution; no uniqueness claim is made for
generated puzzles or witness-free targets.

## Contents

4098 images, 406 MiB, 10 families, 24 sets. 2345 are real photographs; 3253
carry grid-corner ground truth.

| Family | Set | Kind | Images | Corners | Solution |
| --- | --- | --- | ---: | ---: | ---: |
| futoshiki | janko-futoshiki | render | 120 | 120 | 120 |
| futoshiki | newspaper-photo | printed photo | 1 | – | 1 |
| hidato | janko-hidato | render | 120 | 120 | 120 |
| kakuro | janko-kakuro | render | 111 | 111 | 111 |
| kenken | janko-kenken | render | 120 | 120 | 120 |
| kenken | janko-kenken-thick | render | 120 | 120 | 120 |
| kenken | janko-killersudoku | render | 120 | 120 | 120 |
| killersudoku | generated-render | render | 120 | 120 | 120 |
| killersudoku | generated-render-sum-only | render | 120 | 120 | 120 |
| latinsquare | generated-render | render | 120 | 120 | 120 |
| numbrix | generated-render | render | 120 | 120 | 120 |
| slitherlink | janko-slitherlink | render | 111 | 111 | – |
| str8ts | janko-str8ts | render | 120 | 120 | 120 |
| sudoku | generated-render | render | 120 | 120 | 120 |
| sudoku | janko-sudoku | render | 111 | 111 | 111 |
| sudoku | kuleuven-assistant | printed photo | 83 | – | – |
| sudoku | lexski-mixed | printed photo | 1398 | 1398 | – |
| sudoku | rozet-handwritten | handwritten photo | 400 | – | – |
| sudoku | rozet-newspaper | printed photo | 9 | – | – |
| sudoku | rozet-render | render | 100 | – | – |
| sudoku | wichtounet-newspaper | printed photo | 203 | 202 | – |
| sudoku | wichtounet-originals | printed photo | 46 | – | – |
| sudoku | wichtounet-solved | solved photo | 200 | – | 200 |
| sudoku | wichtounet-solved-extra | solved photo | 5 | – | 4 |

`kind` says what the image is: `printed-photo` a photograph or screenshot of an
unsolved puzzle, `solved-photo` one with handwritten answers as well,
`handwritten-photo` a hand-drawn grid, `render` a clean drawing.

## Downloaded sets

**wichtounet/sudoku_dataset** — <https://github.com/wichtounet/sudoku_dataset>.
Newspaper Sudokus photographed with phone cameras. `images/` is 640×480 and
comes with `outlines_sorted.csv`, which is where the corner ground truth comes
from; `original/` holds the same photographs at up to 2448×3264 (only the 46
whose downscaled twin carries a grid are included); `mixed/` is the same
puzzles after being solved in pen. Licence, quoted from its README: *"The
dataset and the images are released under the CC-BY-4.0 License. The code (cpp
and bash) is released under the MIT License."*

**Lexski/sudoku-image-recognition** — Hugging Face,
<https://huggingface.co/datasets/Lexski/sudoku-image-recognition>. 1400 images:
photographs of newspaper and book grids, photographs of screens, app
screenshots and hand-drawn grids, many with pencil candidate marks. Per-cell
values *and* four corner keypoints per image. Pencil-mark cells are recorded as
empty and counted in the index. Licence: CC0 1.0. The single most useful set
here — it is the only downloaded source with corner ground truth on modern
photographs.

**KU Leuven, Sudoku Assistant photographs** — RDR
[10.48804/3SUHHR](https://rdr.kuleuven.be/citation?persistentId=doi:10.48804/3SUHHR),
file `data_assistant.tar.gz`. 103 photographs taken through the Sudoku
Assistant app, already perspective-corrected to the grid, 300×300, as numpy
arrays; 20 are byte-identical duplicates and are dropped. Targets hold every
visible digit and the index counts the handwritten ones. Licence: CC BY 4.0.
The archive is not fetched automatically; download it into the cache as
`kuleuven/data_assistant.tar.gz` (it is a plain tar despite the name).

**francois-rozet/sudoku** — <https://github.com/francois-rozet/sudoku>. Its
`blurry/` and most of `empty/` are byte-identical to wichtounet's photographs
and are skipped by the duplicate check; what remains is nine modern newspaper
photographs (several with neighbouring puzzles in frame, which makes grid
detection hard), 400 hand-drawn grids and 100 clean renders. No licence is
stated in the repository. Two of the hand-drawn grids are labelled with each
other's digits: `handwritten/sudoku_0270.dat` describes `sudoku_0271.jpg` and
`sudoku_0271.dat` describes `sudoku_0270.jpg`, in every cell. The collector
pairs those two crosswise (`ROZET_ANNOTATIONS` in `corpus/build_corpus.py`).

**sam-watts/futoshiki-solver** — a single webcam photograph of a newspaper
Futoshiki, `screens/input_puzzle.jpg`. The only photograph of a printed
non-Sudoku grid found anywhere public. Its clues and inequality signs were read
off the image by hand; the transcription is confirmed by the solver returning
exactly one solution. No licence is stated in the repository.

## Rendered sets

No public photograph corpus exists for Kakuro, Str8ts, KenKen, Futoshiki,
Hidato, Numbrix or Slitherlink — across Wikimedia Commons, GitHub, Hugging
Face, Zenodo, the Internet Archive and the puzzle publishers, the one exception
is the Futoshiki photograph above. Those families are therefore drawn here, and
the targets, including the corners, are exact by construction.

**janko.at** — <https://www.janko.at/Raetsel/>. Around 6000 published puzzles
across our families, each page carrying a plain-text block with the printed
clues and the solution; the site renders its grids in the browser and serves no
images. `corpus/fetch_janko.py` caches 40 pages per family (`--count`),
spaced across each collection, one request every three seconds with an
identifying user agent; the `janko-kenken` puzzles come from 80 Kendoku
pages, a second run (see Rebuilding). `corpus/parse_janko.py` converts them: it keeps the
first copy of a block a page prints twice, drops the Kendoku pages whose
multi-cell cages print no operator (the operation is left to be deduced, which
the app cannot model), and keeps a reading only if the published solution keeps
its rules (`corpus/validate_target.py`). Licence, quoted from every puzzle page:
*"Creative Commons 3.0 BY-NC-SA — Namensnennung, Keine kommerzielle Nutzung,
Weitergabe unter gleichen Bedingungen"*. Non-commercial: private measurement
only, and the corpus is not republished.

Janko's *Sumdoku* is a sum puzzle over a Latin square rather than a boxed
Killer Sudoku, so those 40 pages are filed as KenKen, which is what they are
under this app's rules. Killer Sudoku, Numbrix and plain Latin squares are
generated instead by `corpus/generate_puzzles.py`, which carves puzzles out of
a solved grid so the printed clues are consistent by construction.

`corpus/render_puzzles.py` draws each puzzle three ways: `clean` (the drawing,
PNG), `print` (newsprint tint, ink bleed, grain, JPEG) and `photo` (the print
variant seen at an angle on a surface, with a lighting gradient). Cell size,
margin and font vary per puzzle. Only the `photo` variant has non-trivial
corner ground truth, which is tracked through the perspective transform.

Cages are drawn as dashed outlines inset in their cells, the Killer Sudoku
convention, in `janko-kenken`, `janko-killersudoku` and the generated Killer
set. `janko-kenken-thick` (2026-09-28) draws the same janko KenKen puzzles the
way KenKen is usually printed: thick lines on the cell edges between cages, and
the clue in the head cell's top-left corner. It is rendered last, from its own
random stream, so adding it left every earlier set byte-identical (a full
re-render compared file by file); `render_puzzles.py --set janko-kenken-thick`
draws it alone, identically.

The two KenKen sets also print their operators differently. The
`janko-kenken` images on disk were drawn before cage labels switched to ASCII
(see Rebuilding), so their clues carry the mathematical signs −, × and ÷;
`janko-kenken-thick`, drawn by today's renderer, prints `-`, `x` and `/`.
Printed puzzles use both conventions, so the pair covers both, but the OCR
reads them differently (a clean ÷ mostly as `+`, a clean `/` as `/`), and a
fresh render of `janko-kenken` would switch that set to ASCII.

Every cage set prints a cage's operator after its target, `15+` in a Killer
cage too, while Killer Sudoku is usually printed with the sum alone (`15`).
`killersudoku/generated-render-sum-only` (2026-10-19) prints it that way: 40
more generated Killer puzzles (16 of 4 x 4, 9 of 6 x 6, 15 of 9 x 9) in the
three variants, carved and drawn from the set's own random stream, so like
the thick set it renders the same alone as in a full run and left every
earlier set byte-identical; `render_puzzles.py --set generated-render-sum-only`
draws it. The generated `+` set and janko's Sumdoku are its control. Drawing
a puzzle with `sum_only` changes no random draw, only the clue text.

`janko-kakuro-light-grey` (2026-12-27) draws the janko Kakuros as some publishers
print them: dark numbers and a dark diagonal on light grey clue cells, in one of
two greys, and the blank blocked cells in the same grey or nearly black. It is
drawn like the two sets above, last and from its own random stream, by
`render_puzzles.py --set janko-kakuro-light-grey`; the contents above do not count
it. The sample pages that show this print are the publishers' and in no set.

## Rebuilding

```bash
python -m pip install -r corpus/requirements.txt  # Python 3.14 or newer; Node.js as well
python corpus/build_corpus.py          # fetch and normalise the downloaded sets
python corpus/fetch_janko.py           # cache puzzle data, ~15 minutes, polite
python corpus/fetch_janko.py --only kenken --count 80  # janko-kenken's 80 pages
python corpus/render_puzzles.py        # draw the rendered sets
node corpus/benchmark.cjs --family sudoku --set wichtounet-newspaper --limit 50
```

Downloads are cached under `E:\tmp-claude\corpus-cache` (`PUZZLE_CORPUS_CACHE`),
so a rebuild re-fetches nothing. `corpus/index.json` is generated and lists
every image with its source, size, clue count, whether it has corners, and its
md5; it is not committed. Duplicate images are detected by md5 across the whole
corpus, which is what removes the overlap between the Sudoku repositories.

## Sources checked and not used

Kaggle (needs credentials), Roboflow (needs an API key), Zenodo (its API timed
out on every query), `jingyibo123/sudoku_dataset` and
`jeffreywolberg/sudoku_dataset` (both re-publish wichtounet's photographs; the
first adds digit bounding boxes that could be worth taking later),
`pk5ls20/SudokuDetect` (a 245 MB 7-Zip whose contents could not be verified),
several small unlabelled photo folders, and about 12000 synthetic digit crops
from `dharm1k987/sudoku-solver-opencv`.

For the other families: Wikimedia Commons has roughly 200 clean renders across
Kakuro, Str8ts, KenKen, Futoshiki, Hidato and Slitherlink, but the puzzle is
only in the picture — the file descriptions carry no transcription, so they
have no targets. KrazyDad publishes large printable PDF books with answer pages
whose text is extractable, but the cage and compartment geometry is vector art
that would have to be recovered path by path; its Kakuro books have no answers
at all. Internet Archive scans of puzzle books are lending-library only.
mathinenglish.com has about 62 puzzles as four-per-sheet GIFs with answer PDFs
and no stated licence.

## Target correctness and scoring

The contents table above records the September 14, 2026 rebuild, in which every
rendered target passed `corpus/validate_target.py`, and `janko-kenken-thick`,
rendered and validated the same way on September 28; pairing the two rozet
labels crosswise on October 4 (see above) changed no count. Killer cages now grow only
through cells with distinct solution digits (the September 13 build had 17
cages with a repeated digit across 14 puzzles), and the renderer rejects invalid
stored solutions (including changed givens, sums, inequalities and blocked
cells) by the puzzle's rules alone, without searching for a different
solution that could conceal bad ground truth. The same check caught two
parsing defects in the janko sets, both fixed: a page that prints its solution
block twice had been stored with a doubled grid, and eight Kendoku pages whose
multi-cell cages print no operator had been read as sums. Every target on disk,
downloaded sets included, has been re-validated since, last on December 26, 2026,
when the app's files took this check over from the Python solver: each of the two
accepted all 4098.

Benchmark JSON carried `scoreVersion: 2` from 2026-09-14. Do not compare its percentages
or perfect counts directly with older reports. Every Futoshiki sign is keyed
by its boundary and checked for direction; duplicate observations are counted
as extra readings. Cage membership is unordered, operator aliases are normalized,
and single-cell `=` and `+` targets are equivalent. Multi-cell operators and
numeric targets must still agree.

`topologyWrong` counts black/white or blocked/active cell disagreements, including
numbered Str8ts cells; `topologyUnsafe` is its unflagged subset. These are separate
from the printed-clue denominator. Invented numbers on blocked cells also count
as invented clues. `unsafe` counts unflagged errors, not distinct affected cells,
so a cell can contribute a topology error and a clue error. A perfect reading
requires no topology, shape, missing, wrong or invented-item errors as well as
all printed clues correct. Review flags never turn an erroneous reading perfect.

`scoreVersion: 3` (2026-09-27) adds what review flags cost, so that fewer
unflagged errors cannot be bought by flagging everything unnoticed.
`flaggedCorrect` counts correctly read clues (cells, Kakuro sums, cages,
inequality signs) that carry a review flag; `flaggedEmpty` counts flagged cells
that are empty in both the target and the reading, out of `emptyCells`. Blocked
cells are not empty cells, and a flagged error is a useful flag, counted by
neither. The accuracy and unflagged counts are unchanged from version 2.
`corpus/benchmark.cjs --site <dir> --out <file>` benchmarks another build (for
example a branch's `_site`) with this scorer.

`scoreVersion: 4` (2026-09-29) scores as version 3 did, but over readings taken
the way the photo flow takes them, so do not compare its reports with older
ones. `corpus/benchmark.cjs` decodes each photograph as the flow does, straight
to a preview on white with its long side at most 1600 px (it used the full size,
and 249 corpus images are larger), detects on that preview, and reads through
the corners the detector proposes at any confidence (it used the whole frame
below 0.5, which the app never does). Like the flow it keeps the original file
and reads through `photoDetail` (web/photo-detail.js): a photograph larger than
the preview, and at most 16 MP, is read from the original's grid region at up to
1800 px; each result records whether it was (`detail`). Where the detector's
confidence is 0.8 or less the photo flow asks for the corners to be set and,
read through them unchanged, highlights every cell, so every cell of such a
reading counts as flagged: these images no longer contribute unflagged errors,
and their cost shows as flags instead. `--true-corners` pulls a target outline
that lies on or past the frame's edge onto it, as a user dragging the handles
there would; such readings used to fail. Reports record the settings under
`harness`, and each result says whether its corners were `unconfirmed`.

`scoreVersion: 5` (2026-10-04) scores as version 4 did, with one more rule
from the photo flow. A confident detection proposes the lattice size it found.
A reading at another size, through the detector's corners left as they were,
now has every cell highlighted, as for unconfirmed corners. The benchmark always
reads at the target's size, so such an image counts as `unconfirmed` whenever
the detector's lattice, with both axes, has another size. Each result records
that size (`detectedRows`, `detectedCols`), and the report's `harness` says
`otherSize: "unconfirmed"`. A `--true-corners` run leaves it out: the target's
outline stands for corners the user set, confirmed at any size. An image without
an outline is still read through the detector's corners, under the rule.

Since PR #121 the benchmark decodes each photograph through the app's own
import (`importPhoto` in `web/photo-import.js`) rather than its own copy of the
flow's loader. That changes some previews (`web/OCR_QUALITY.md` counts them)
but not the scoring, so the report's `harness` records `load: "importPhoto"`;
a version 5 report without it was read through the copy.

`scoreVersion: 6` (2026-10-19) scores as version 5 did, except for the flags
that count on a cell's digit. The app reviews a reading in two channels: digit
review (`cellUncertain`, "check reading"), which the guided review walks, and
structural review (`cageUncertain`, "check cage" or "check sign"), which that
review skips and which saving a cage clears while the cell's digit stays.
Versions 3 to 5 were handed the union of both as the digit flags, so a
confident wrong or invented digit in a cage's cell or beside a Futoshiki sign
never counted as unflagged. The benchmark now hands the scorer the photo
flow's own digit review (its `state.uncertain`: the digit channel, and every
cell of a reading through unconfirmed corners) as `uncertain`, and structural
review as `cageUncertain`. A cell's digit is flagged only through the first;
cages, signs, Kakuro sums and topology through either; and the flag costs
(`flaggedCorrect`, `flaggedEmpty`) count both, since either highlight asks the
user for a check. A unit test runs the benchmark's page reader and the photo
flow on the same scanner results and requires the same digit flags. Only
boards under structural review can score differently: KenKen, Killer Sudoku
and Futoshiki (`web/OCR_QUALITY.md`, "Digits on cage boards").

This recognition benchmark supplies the **reference puzzle type and row/column
counts** to the Scanner. It does not test fully automatic family/size inference.
By default the crop is the detector's proposal, at any confidence as described
above. With `--true-corners`, available reference corners replace that crop;
a target without corners still uses the detector's proposal. Reference clue
values stay in the scorer and are not sent to the recognition page. JSON reports
record this contract in `recognition`, and each reading records `geometrySource`
(`reference` or `detector-proposal`). Keep these configured scores separate from
the detection-only and automatic live-camera gates.

The pure scorer runs in the normal Node gate through
`web/tests/corpus-score.test.js`. `corpus/tests/test_corpus_targets.py` has 150
seeded Killer witnesses at sizes 4, 6 and 9, and solutions that must be refused.
The external image collection is not needed for these regressions and is not
vendored.


## Reliable partial rebuilds and portable tooling

All three Python entry points use `corpus/config.py`, and the variables must be
set before a command starts. `PUZZLE_CORPUS_CACHE` controls the downloaded
datasets and the Janko fetcher, parser and renderer (Janko data lives under
`<cache>/janko`); `PUZZLE_CORPUS_INDEX` relocates the inventory JSON, which
otherwise stays `corpus/index.json` in the checkout.

A rebuild collects and validates the selected sources before touching their
outputs, and collector errors abort before any output changes. A missing cache
or a missing required asset (an image folder, including both folders of a
combined source and the originals' annotation folder, or metadata: the newspaper
corner CSV headers, each Lexski split's metadata and referenced images, KU
Leuven's data and label arrays, the standalone Futoshiki photograph) makes that
source **unavailable**, not empty: what was collected for it is discarded, its
existing images, targets and inventory are kept, the run exits nonzero, and
other sources still rebuild. Optional handwritten labels and per-image
annotations stay optional. An existing, readable, intentionally empty image
directory is a completed empty rebuild whose old managed images and targets are
removed. Do not run several builders on one corpus or index at once.

Deduplication compares the bytes of retained, indexed images, including skipped
sources, with the selected candidates. The first source in the registry owns a
duplicate, with the filename as a stable tie-breaker and unknown sets sorted
after registered ones by relative path; a higher-priority source can reclaim an
indexed duplicate, removing only that image/target pair after writing the
canonical copy. Full, partial and reordered rebuilds therefore agree on
ownership. Index and target JSON replacements are atomic; reconcile older
unindexed or orphaned files with a full rebuild before scoring.

The renderer checks every font resource before changing outputs, uses only
available fonts and otherwise Pillow's scalable bundled Aileron fallback, and
never downloads or copies fonts into the repository. Explicit configuration is
strict, with errors reported before rendering; both options may be repeated:

```bash
python corpus/render_puzzles.py --font /path/to/font.ttf --only sudoku --per-family 1
python corpus/render_puzzles.py --font-dir /path/to/fonts --only kenken
```

`corpus/requirements.txt` has Pillow with FreeType and NumPy. Cage labels use ASCII
`-`, `x` and `/`, so missing mathematical-symbol glyphs cannot turn operators
into replacement boxes (since September 14, 2026; `janko-kenken` on disk
predates this and prints −, × and ÷). Fonts change regenerated pixels, and a fixed seed alone
does not make outputs portable: supply the same font files when comparing
renderer output between machines.

The benchmarks' checkpointing and report format are described in
`web/TESTING.md`. The tests of these tools are in `corpus/tests`, and
`python -X dev -m pytest -q corpus` runs them, as the job "Corpus tools" of CI
does on Linux and Windows. They work on temporary fixtures, without fetching
public datasets or touching the external corpus: full, partial and skipped
rebuilds, a check that fails, cache overrides, a real three-variant render with
the bundled font, bad-font preflight, and (`test_corpus_source_layout.py`) the
registered collectors with byte-for-byte output and index preservation, late
failures in combined sources and the valid-empty control.
