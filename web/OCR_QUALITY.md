# OCR quality

How printed clues are read once the grid is found, what each mechanism was
measured to do, and the suites that keep it. Grid detection is in
[GRID_DETECTION.md](GRID_DETECTION.md), the live camera in
[LIVE_CAMERA.md](LIVE_CAMERA.md), the suites' method in
[TESTING.md](TESTING.md).

Every recovery below is a proposal for review: it never draws replacement
strokes, substitutes numbers, or uses solver answers or fixture truth as OCR
evidence, and a recovered reading keeps its review flag even when the numeric
readers agree.

## Line mode for wide numbers, contrast normalization

Wide numeric crops are re-read as a single text line (PSM 7) rather than
excluded from re-reading; narrow crops keep character mode (PSM 10). Binary,
grayscale and atlas readings vote on the complete number, and disagreement
requires review. The 64-pixel sample height and white border stay: word mode
still shortened some `11` readings, and a 48-pixel sample regressed recognition.

Faded images with usable contrast receive black-level normalization before
ink and structural black-cell detection. The 0.1st percentile estimates the
black reference; the 99.5th percentile checks that at least 48 intensity
levels remain. Images with a black reference below 64 and nearly uniform
images are left untouched, and the white endpoint stays at 255 so shaded
Sudoku paper is not stretched. The photograph itself is not modified, and an
adjusted scan requires confirmation even with an explicit type.

The extra readings cost time on multi-digit boards. Grayscale rereads are
limited to scans with at most 150 numeric crops, under the cancellable workers
and deadlines every scan has.

Measured on the scanner before these two changes, in Chromium 153.0.8010.12
and WebKit 26.6 with the pinned runtimes. Counts are numeric clues; the common
34 scans combine two browsers, the two newspaper crops at original and half
resolution, blur and 35% contrast, and generated numbers in three font families
at original contrast, blur and 35% contrast.

| Measurement | Before | After |
| --- | ---: | ---: |
| Correct numeric clues, common cases | 866/892 | 885/892 |
| Correct generated numeric clues | 532/540 | 540/540 |
| Generated-clue review flags | 410 | 15 |
| Unflagged discrepant cells, common cases | 44 | 0 |
| Original newspaper clues, each engine | 44/44 | 44/44 |
| 35%-contrast Str8ts, Chromium | 14/20 | 20/20 |
| 35%-contrast Str8ts, WebKit | 14/20 | 19/20 |
| Black-cell positions at 35% contrast, each engine | 0/22 | 22/22 |

Half-resolution Str8ts still missed three numbered black clues in each engine,
all flagged. These are bounded regression measurements, not an accuracy
estimate for arbitrary photographs, handwriting or publisher layouts.

## Shaded cells and the automatic type

An explicitly selected Sudoku discards structural black metadata, so its final
puzzle alone could hide a shaded cell wrongly detected as black, which on the
faded newspaper crop could change an automatic proposal. Black-cell detection
therefore requires most interior pixels, as well as the cell mean, to fall
below the same adaptive darkness threshold: a dark printed digit cannot make
lighter shaded paper pass by lowering its mean. The quality suite observes the
unmodified geometry-worker black mask before classification, even for explicit
Sudoku, and scans the original and faded newspaper crops in automatic mode in
both engines. A reviewed `2`/`9` misreading in WebKit at 65% contrast is why
the degraded automatic cases allow one flagged numeric error, as the strong-fade
cases do; the normal-photo accuracy floor, exact black-cell geometry, correct
automatic family and zero unflagged discrepancies are still required.

Both thresholds follow the page, so plain paper in a deep shadow, a corner of
the page under the reader's hand, passed them too. With the type left to
Automatic, the page's default, one such cell made the page a Hidato: the
shadowed cells became `#`, their printed clues were lost without a flag, and
choosing Sudoku afterwards failed with "Cell 73 is outside the allowed range."
The corpus benchmark had not seen it, since it reads with the reference type,
and an explicit Sudoku ignores black cells. Two things more are asked now:

- A black cell is darker than 0.45 of the lightest ground (each cell's median)
  within two rows and columns, or stands beside a black cell and is about as
  dark (up to one and a half times and five levels), for the inside of a block.
  Paper where a shadow falls off softly has 0.48 or more, drawn black cells 0.14
  at most, the 22 of the repository's photographed Str8ts 0.28.
- With the type left to Automatic, or to one without black cells (whose page
  they speak against, below), nothing around a black cell is much darker than
  the cell. Paper in a hard shadow, whose edge can run along a grid line,
  still shows the lines printed around it: the darkest 4 % of the cell with its
  lines lie 26 levels or more under its ground, under a black cell's 18 at most.
  Where the user has set a family with black cells this is not asked, since it
  costs grey cells between black lines.

Clues that are read again by themselves (`Scanner.readCells`) are read on the
board's own black cells if either form of the rule finds just them. Before that,
every re-read of a shadowed Str8ts that Automatic had named was refused with
"Black-cell layout changed."

On 844 decoded corpus images (2026-12-22): of the 566 pages without black cells
whose grid is found (photographs, screenshots, drawn Sudokus and Hidato), 36 had
false black cells and 3 have, app screenshots with dark cells; of 8,260 black
cells on 183 drawn pages none is lost. All pages of the corpus with black cells
are drawn, also its "photo" variants (`corpus/SOURCES.md`).

A board with black cells that is changed to a family without them gets an error
that says so, names the first one and the way out.

### What names the family

One mark used to be enough. A stroke that the OCR read as `<` or `v` between two
cells proposed a Futoshiki, two labels a cage puzzle, and one number above the
board's size a path, all before the box lines were looked at. App screenshots of
Sudokus are full of such marks, since the player's notes stand close to the
lines and in the corners. `classify` (`model.js`) weighs them now:

- **Futoshiki:** no box lines, no cell edges much thicker than the others,
  hardly a mark between the cells without a sign's shape (`readChevron`; one is
  allowed, or one in ten), more than one sign to six digits, and no path's
  numbers (below). The OCR's text had only 7 of 111 printed signs. Specks of the
  paper beside a grid line are dropped first, pieces of ink under 1.5 % of the
  place looked at: of drawn boards laid over the paper of two newspaper
  photographs 2 of 80 were named before that, and 77 are now. A thick cage
  border with the next cage's clue beside it looks like a sign, but such a
  puzzle has thin lines too: without the second condition 30 of 40 KenKen pages
  with such borders could pass for a Futoshiki, with it none. Lines that are
  thick throughout do no harm.
- **Cage puzzles:** more clues in the corners than digits in the cells. The
  player's notes in a Sudoku's corners came to 0.55 of its digits at most.
- **Paths:** at least half of the numbers exceed the board's side. True ones
  have 0.54 or more, but for two misread pages of 80, which are named Sudoku; a
  misread Sudoku has 0.42 at most. Hidato and Numbrix are told apart by the
  numbers: without diagonal steps row + column + number has one parity at every
  clue. A path with three clues or more, and a quarter of all, on the other side
  is a Hidato. By their true clues 39 of the corpus's 40 Hidatos are named, and
  none of its 40 Numbrix is taken for one, nor in 8,000 trials with two of its
  clues misread at random (1.6 % with three).
- A grid that is not square is never proposed as Futoshiki, KenKen or Killer
  Sudoku, which are: one stray sign or two labels there failed the whole Read.

The same evidence doubts a type that was set by hand (`misfit`, what the app
then does: [README.md](README.md), "Recognition trust model"). It is asked only
where at least three digits were read in the cells, and never against digits in
fewer than a tenth of a cage puzzle's cells, three cages with a number, a
Slitherlink's digits up to four or a path without a number twice. Measured in
Chromium (2026-12-26): of 16 real Sudokus read under nine other types all are
doubted, but under a Latin square only where the thick lines of the boxes are
seen (424 of 545 stored readings); a Str8ts is under Hidato on 36 of 40 pages
and under Numbrix, which has no black cells, on all 40;
under their own type none of 32 real Sudokus is, and none of 169 pages
of the nine other families, half of them reduced to 1,000 pixels and softened by
one. (The two limits for cage puzzles come from two of these, KenKens with eight
and three stray digits.) A Futoshiki without a single sign, the corpus's no.
420, is doubted; one with three signs read is not, though more were missed, as on
the corpus's one newspaper page with separate boxes (14 read, 4 not). A
Futoshiki, KenKen or Killer Sudoku read as a Sudoku mostly is
not, since the reader looks for signs and cages only under their own type or
Automatic.

Every photograph below shows a Sudoku and was read in Automatic, by master and
with these rules (Chromium, 2026-12-22; all newspapers and originals, every
eighteenth lexski and every twelfth handwritten page). Unflagged errors count
the cells taken for black, 85 of the 198:

| set | pages | named Sudoku, before | now | unflagged errors |
|---|---:|---:|---:|---:|
| lexski-mixed | 78 | 26 | 78 | 1 → 1 |
| rozet-handwritten | 34 | 20 | 34 | 50 → 6 |
| wichtounet-newspaper | 203 | 151 | 202 | 126 → 17 |
| rozet-newspaper | 9 | 8 | 9 | 1 → 0 |
| wichtounet-originals | 46 | 44 | 46 | 20 → 0 |
| all | 370 | 249 | 369 | 198 → 24 |

Clues right rise from 10,324 to 10,468 of 12,399: more on 71 pages, one to three
fewer on 30, since the OCR gets another sheet. The page still misnamed is
image25, whose grid is not found. The limits were set on these pages, so 259
others, which had not been looked at for any of them, were read as well:

| set | pages | named Sudoku, before | now | unflagged errors |
|---|---:|---:|---:|---:|
| lexski-mixed | 153 | 61 | 135 | 5 → 5 |
| rozet-handwritten | 33 | 24 | 33 | 85 → 1 |
| kuleuven-assistant | 53 | 20 | 53 | 0 → 1 |
| wichtounet-solved | 20 | 16 | 20 | 2 → 1 |
| all | 259 | 121 | 241 | 92 → 8 |

No page that master named right is wrong now. Of the 18 still misnamed, 16 have
a grid that is not found; all but one are app screenshots, twelve of them in
dark colours.

Of the drawn photo pages, 39 of 40 Futoshiki are named (18 before), 39 of 40
Numbrix (37), 38 of 40 Str8ts (38) and 28 of 37 Slitherlink (25, with 8 failing
outright). A Latin square is proposed as Sudoku, which the grid alone does not
tell apart, for the user to confirm. No KenKen or Killer Sudoku page is named,
before or now: the automatic probes do not read their clues as labels, so the
rule above only keeps false ones out. Where such a page shows thick and thin
borders and not one mark in a cell, the app says that it looks like a cage
puzzle: so do 11 of 100 cage pages of the corpus and nine KenKens of two
publishers, and none of 223 other pages. The corpus's one photograph of a Futoshiki has separate boxes and its
grid is not found; through corners half a gap outside those boxes it is named,
with all 12 signs read right, and through the boxes' own corners it is not.

## Fragmented printed marks

A narrow print or glare gap can split a glyph into pieces below the component
height threshold. The recognizer joins nearby, substantially aligned vertical
fragments inside one numeric crop, smallest gaps first, and keeps the complete
bounding box, so a short cap or foot beside a taller body and a fragmented
trailing digit beside a connected leading digit survive. Grouping requires
substantial ink, horizontal overlap and a short member in each pair, bounds
the total height and the gap, and considers at most 24 candidate components;
speckles, remote marks and two intact neighbouring digits stay separate. A
joined crop is `recoveredMark` and reviewed. When several substantial glyphs
share one numeric line the crop uses line mode even when narrow, since two
slim glyphs can pass the aspect test for a single character.

`web/tests/recognition-fragments.test.js` covers both ink polarities, unequal
and three-piece glyphs, trailing digits, intact narrow numbers, speckle and
remote-mark rejection, review flags and sample routing;
`web/tests/fragmented-clues.test.js` keeps a missed reading red in the live
preview rather than a blue answer slot. `scripts/recognition_fragments_regressions.cjs`
runs eight fixtures through the production scanner and real Tesseract in
Chromium and mobile WebKit, requiring complete crops, intact control clues,
the black-cell layout and zero unflagged errors: damaged clues must stay
complete, marked and reviewable, not become perfectly readable.

## Truncated multi-digit readings

Preparation keeps the absolute boxes of two or three separately located,
non-overlapping glyphs in a numeric crop, left to right. The count is a lower
bound on the number's length, since touching digits share a component, so a
longer reading is never shortened to match it. Whole-number recognition runs
first; only when no isolated whole-crop reading is at least the detected
length are the glyphs read one at a time, each from a grayscale crop padded to
the midpoint of the empty gap so a neighbour cannot leak in. At the voting
boundary a complete existing alternative is preferred to a truncated majority,
marked `lengthRecovered` with confidence zero; a proposal assembled from
per-glyph reads requires every glyph to return exactly one numeric character
and is marked `segmentedRead`, also at confidence zero. Even unanimous
whole-number readings stay uncertain when shorter than the glyph count.

The per-glyph reads share the 24-extra-read ceiling with the raw-line retries,
which run first in their original order. Preparation is capped at 72 glyph
crops per scan and disabled above the 150-clue grayscale limit; exact-image
caching and cancellation apply. `ocrStats.segmentReads` counts attempted
per-glyph reads including cache hits.

`web/tests/ocr-segments.test.js` and `ocr-length-floor.test.js` cover the
geometry, crop pixels in both polarities, malformed input, budgets, evidence
precedence, review, cache ownership and cancellation.

## Compressed numeric clues

A narrow `7` can read as `1`, and a compressed multi-digit clue can lose parts
even after the per-glyph fallback. Narrow value and black-value crops with
intact extraction geometry (not fragment-recovered crops, labels or signs) are
also read from two horizontal resamplings of the padded grayscale sample, at
1.5x and 2x, in single-line mode. A correction requires both scales to return
the same bounded numeric string with a score of at least 75 each, a heuristic
cutoff. The two readings are correlated, so they take no part in majority
voting and can never certify each other as confident; they change only an
already uncertain reading, cannot lengthen or shorten a full-length one, and
yield to a longer existing alternative. An accepted change is
`aspectRecovered` with confidence zero.

Width retries use what remains of the same 24-extra-read budget after the
raw-line and per-glyph retries, both reads of a pair must fit before it starts,
and cancellation or an error during either read emits nothing. Packing is
capped at 48 aspect variants (24 pairs) with bounded canvas sizes and PNG
lengths, and boards above the 150-clue limit pack none. `ocrStats.aspectReads`
counts attempts including cache hits, `calls` counts engine work.

`web/tests/ocr-aspect.test.js` and `ocr-aspect-host.test.js` cover eligibility,
unchanged source canvases, evidence precedence, scores, duplicate and malformed
results, packing limits, retry priority, cache ownership and cancellation.

## Acceptance suites

`scripts/ocr_quality_regressions.cjs`, run by the Scanner quality workflow on
pull requests and by the deployment gate on pushes, scans the newspaper crops
and generated one-, two- and three-digit clues at 35% and 65% contrast, half
resolution and blur, with two font, size and position cases held out from
candidate selection. It requires exact black-cell geometry, zero unflagged
discrepancies, minimum correct counts, bounded numeric review flags and the
confirmation warning when contrast is adjusted; raw measurements are kept in
`browser-artifacts/ocr-quality.json`.

`scripts/recognition_segments_regressions.cjs` compares the production scanner
with a pinned baseline scanner in the same browsers and fonts: 26 narrow-number
cases that must be transcribed exactly, twelve held-out FreeSans and FreeSerif
cases, and every cell of the 66 quality cases, rejecting any newly lost
correct cell or unflagged discrepancy even where the minimum-accuracy gate
would allow a flagged error. The fixtures share their variations with the
quality suite so they cannot drift apart.

These suites use known corners and mostly generated print. They are regression
controls, not an accuracy estimate for unseen photographs or handwriting, and
they do not measure grid detection. Tesseract's own guidance on segmentation
and preprocessing: https://tesseract-ocr.github.io/tessdoc/ImproveQuality.html

## KenKen and Killer cages

An explicit cage type is partitioned in the geometry worker
(`cagePartition`). Every interior cell edge is measured by thin strips
parallel to it. A Killer board, or a KenKen board printed in the Killer style,
splits where both neighbours show dashed-outline ink 6-12% inside the cell; a
KenKen board with thick lines splits at these instead. Killer's thick
3 x 3 box lines are never cage borders. Each cage's clue is read from its head
(top-left) cell: inside the dashed outline, or in the corner of a thick-bordered
cell, from a crop binarized at the Otsu threshold of its clue box, in the
atlas. Every cage
stays under structural review ("check cage"), and an operator impossible for
the cage's size still drops it with a note. A head cell's clue is not read as a
digit of the cell, and every digit read on a cage board goes to digit review
("Digits on cage boards", below).

How dark a thick line is, against the paper beside it, depends on its width and
on the photograph: the borders of one publisher's KenKen have 0.28 to 0.46 of the
paper's gray in three pictures of it, its thin lines 0.90 and more. So where a
page's cell edges fall into two clear groups, the darker one is its borders
(`thickCut`); a page without such groups has thick lines only if two or more
edges are at 0.35 or less. Other things darken lines too. A Killer's box, or a
thin line that the pixels of a small picture happen to meet squarely, is dark from
one side of the board to the other, where a cage's border turns: so more than half
of the grid's lines must hold edges of both kinds, or half of them on a page
without a dashed outline (a 3 x 3 board has only four). And a sharp shadow across
a dashed board darkens one edge on every line: so fewer edges may be outlined than
there are thick ones.

With the corpus's own corners the cages are exactly the printed ones on all 480
dashed boards and on 116 of 120 thick-bordered ones (111 by the 0.35 alone), on
119 of these when the picture is softened by 2% of a cell (76), and on all 20
pictures of three publishers' sample pages, which are not in the repository (17).
Small pictures of the 240 dashed KenKen boards (18 to 26 pixels a cell), and
pictures with a sharp shadow across the page, keep every cage that the 0.35 alone
finds.

The corpus gained a thick-bordered KenKen set for this (`janko-kenken-thick`).
Measured with `scoreVersion: 3` on the four cage sets (Chromium, 2026-09-28),
cages right before → after: dashed KenKen 0 → 1,108 of 2,508, thick KenKen 4 →
1,451 of 2,508 (its 13 boards that failed to read now read), janko Sumdoku
0 → 1,244 of 2,139, generated Killer 0 → 1,961 of 3,234; unflagged errors stay
0 and every cell of a cage board is highlighted, as before. (Those 0s, and the
later ones on these sets, counted the structural review as a flag on the
digits it covers; scored as the app reviews digits they were not 0: "Digits on
cage boards", below.) What is left is the clue reading, with the dashed set's ÷
mostly read as "+". Nothing is claimed for real photographs, which the corpus
does not have for these families.
Reading a board costs between 80 ms less and 40 ms more than before (median per
board, four sets), since one clue region per cage replaces one per cell.

The clue crop was at first thresholded with its white margin counted, which
turned a clue on grey paper to solid ink, paper and all. Thresholding the clue
box alone (2026-09-29) raised cages right on the perspective photo renders of
the four sets from 461 to 1,767 of 3,463 (13% → 51%) and on the print renders
from 2,461 to 2,594, left the clean renders level (2,842 → 2,840), and kept
unflagged errors at 0.

The OCR then still read a clean ÷ as "+" in 94 of 116 division clues and
dropped the hyphen in 61 of 148 clean subtraction clues, and a clue without an
operator counts as a sum. A KenKen clue's operator now comes from the shape of
its last glyph (`cage-operator.js`): two crossing strokes, two diagonals, one
short bar, a dot, a bar and a dot, or one long diagonal, read only close behind
a digit, with a blurred ÷ recognised where the ink's darker half parts its dots;
anything unclear leaves the OCR's operator. Operators right on the two KenKen
sets rose from 3,865 to 4,547 of 5,008 clues (683 fixed, 1 broken), cages right
from 3,118 to 3,539 of 5,016, while Sumdoku, all sums, lost one cage of 2,139
(two clues misread on photo renders) and Killer Sudoku, whose clues are never
shape-read, is unchanged. It costs a KenKen board about 2-5 ms.

## Digits on cage boards

A cage's clue is printed at the top of its head cell, in the box
`CAGE_LABEL_BOX` gives for the print style (down to 0.40 of the cell for the
thick style, 0.44 inside a dashed outline). Every cell also had a value region
from 0.16 of the cell down, cage boards included, so a head cell's value region
cut through the clue. Where the clue reached about a third of the cell down, as
the corpus's clues do, the region held the lower part of the clue's first
digit, and the three readers agreed on it as a given at confidence 90-99. That
digit carried only the cage's structural review: the guided digit review skips
"check cage", and saving the cage cleared the cell's last highlight, so Solve
answered "No solution to these clues" with nothing pointing at the digit. None
of the corpus's 600 KenKen and Killer targets has a given, so every digit read
on these boards is invented.

Since 2026-10-20 the cage partition comes first, and a head cell's value region
is read as any cell's only when a substantial piece of ink (one `numberBounds`
would take as a fragment) reaches below the cell's middle (`CAGE_CLUE_FLOOR`).
Without one, every piece of ink lying wholly above the middle is dropped. The
clue box ends above the middle, while a digit printed in the cell is centred
and reaches below it, so a clue alone is not read as a digit, and a given
printed under a clue is read as before, whole, as long as a substantial piece
of it reaches below the middle. Other cells are unchanged. A first version
(2026-10-19) started the head's value region at the bottom of the clue box
instead; that cut the top third off such a given (the givens measured below).
A board read as `auto` and then taken for KenKen or Killer has no partition
when its value regions are read, so this does not apply to it.

A cage puzzle rarely prints a digit in its cells, and part of a clue can still
reach below the middle (a larger clue, a crop placed off the grid), so every
digit read on a cage board goes to digit review (`cellUncertain`), with a note
saying why. Saving a cage settles its structural review only; a digit's flag
stays until the digit is checked.

The benchmark could not see these digits: up to `scoreVersion: 5` it counted
the structural review as a flag on the digits it covers. `scoreVersion: 6`
(`corpus/SOURCES.md`) flags a digit only where the photo flow's digit review
visits it. The cage sets, Futoshiki, the sum-only Killer set added for this
(`killersudoku/generated-render-sum-only`, `corpus/SOURCES.md`) and Sudoku's
generated renders as a control were read on master ce0ea11 (2026-10-19) and
with the change (2026-10-20), in both engines, all scored with version 6; the
version 5 column scores master's readings the old way. Clues right counts cages on the cage
sets, which have no other clues.

| set | engine | clues right, master → change | unflagged: master v5 / master v6 / change | invented | perfect |
|---|---|---:|---:|---:|---:|
| kenken/janko-kenken | Chromium | 1,571 → 1,640 / 2,508 | 0 / 210 / 0 | 528 → 0 | 1 → 13 |
| | WebKit | 1,588 → 1,652 | 0 / 202 / 0 | 519 → 0 | 1 → 13 |
| kenken/janko-kenken-thick | Chromium | 1,968 → 2,086 / 2,508 | 0 / 148 / 0 | 527 → 6 | 7 → 33 |
| | WebKit | 1,974 → 2,103 | 0 / 147 / 0 | 516 → 6 | 8 → 30 |
| kenken/janko-killersudoku | Chromium | 1,572 → 1,576 / 2,139 | 0 / 2 / 0 | 121 → 0 | 21 → 26 |
| | WebKit | 1,593 → 1,605 | 0 / 3 / 0 | 120 → 0 | 19 → 26 |
| killersudoku/generated-render | Chromium | 2,510 → 2,525 / 3,234 | 0 / 3 / 0 | 247 → 24 | 29 → 36 |
| | WebKit | 2,533 → 2,548 | 0 / 3 / 0 | 251 → 27 | 31 → 36 |
| killersudoku/generated-render-sum-only | Chromium | 1,260 → 1,844 / 2,799 | 0 / 463 / 0 | 916 → 38 | 0 → 10 |
| | WebKit | 1,270 → 1,860 | 0 / 457 / 0 | 917 → 37 | 0 → 10 |
| futoshiki/janko-futoshiki | Chromium | 1,988 / 1,989, unchanged | 0 / 0 / 0 | 0 | 119 |
| | WebKit | 1,989 / 1,989, unchanged | 0 / 0 / 0 | 0 | 120 |
| futoshiki/newspaper-photo | Chromium | 4 / 15, unchanged | 0 / 0 / 0 | 24 | 0 |
| | WebKit | 4 / 15, unchanged | 0 / 0 / 0 | 25 | 0 |
| sudoku/generated-render | Chromium | 2,704 / 2,706, unchanged | 0 / 0 / 0 | 0 | 118 |
| | WebKit | 2,705 / 2,706, unchanged | 0 / 0 / 0 | 0 | 119 |

- Master's Chromium rows under version 5 are the version 5 baseline's rows
  ("Readings at another size than the detector found"), so these readings are
  the benchmark's. On master the cage boards held 826 confident invented digits
  under structural review alone in Chromium, on 230 of the 600 boards (812 in
  WebKit), every one in a cage's head cell and 822 of them (807) the first
  digit of its clue. 228 (226) contradict the solution, and since the digit
  review never visited them, Solve found no solution on those boards even after
  it. Futoshiki scores the same under both versions: its one digit error was
  already under digit review.
- With the change no board has an unflagged error in either engine, and no
  image's count rose. The digits still read on cage boards, 59 in Chromium and
  61 in WebKit, all on photo renders, are all under digit review.
- Futoshiki and the Sudoku control read the same, image for image. No board is
  turned, before or after: every cell of a cage board is under structural
  review, so none of its digits counts as confident for the orientation checks.
- The value tiles that cut through clues also shared the OCR atlas with the
  clue tiles, and without them more clues read: Chromium gains 1,013 cages and
  loses 223, WebKit gains 1,016 and loses 206. The losses are spread thin: 61
  of the 600 cage boards end with fewer cages right in Chromium, by 1 to 10,
  and 65 in WebKit, by 1 to 5. Of the cages lost, 194 (181 in WebKit) now read
  with no target, a visible blank, 28 (23) with another clue, and 1 (2) not as
  that cage at all. A cage stays under structural review, so none of them is
  unflagged, and they were judged worth the gain.
- On the sum-only set, Killer printed the usual way, master read the first
  digit of 463 sums (457 in WebKit) as a confident given, on 83 (82) of its
  120 boards, and read 45% of its cages right against 78% on the `+` set. With
  the change it reads 66% (Chromium 1,844, WebKit 1,860 of 2,799), and the `+`
  set 78% and 79% (2,525 and 2,548 of 3,234).

No corpus cage target has a given, so givens printed on cage boards were
measured apart (2026-10-20). 48 of the corpus's cage puzzles, 12 each of thick
KenKen, dashed KenKen, `+` Killer and sum-only Killer, were drawn with the
renderer's own `draw_puzzle`, with every cage head and every fifth other cell
printed with its solution digit, in the three variants: 144 images, with 2,937
givens in head cells and 648 in other cells. Givens read right:

| givens | engine | master | first version (clue box cut) | this change | no value regions |
|---|---|---:|---:|---:|---:|
| in head cells, of 2,937 | Chromium | 2,762 | 1,644 | 2,762 | 0 |
| | WebKit | 2,764 | 1,661 | 2,764 | 0 |
| in other cells, of 648 | Chromium | 644 | 644 | 644 | 0 |
| | WebKit | 643 | 643 | 643 | 0 |

The change reads every one of these images as master does, cells and cages
alike, in both engines, and adds only the digit flag: master's one given error
without a digit flag (WebKit, a 4 read as 3 at confidence 98) is flagged. The
first version's cut took the top third off a centred given, whose ink spans
about 0.24 to 0.72 of the cell, so most 5s, 6s and 7s read wrong or as
nothing, though always flagged.

Skipping value regions on cage boards altogether, which the review measured
best, reads almost the same on the corpus. On the same sets it reads one cage
more in each engine (on the thick set), loses none, and reads no digit at all
on a cage board, where this change reads 59 in Chromium and 61 in WebKit, all
flagged. Its perfect boards and the Futoshiki and Sudoku controls are the
same. But it never reads a digit printed in a cage's cell: none of the 3,585
givens above, of which 2,414 in Chromium and 2,427 in WebKit are lost without
a digit flag (the others sit in cells flagged for a cage conflict). It was not
taken; that is for the owner to decide.

## Kakuro sums

A Kakuro's black cell prints up to two sums, the run across above a diagonal
line and the run down below it. Until December 2026 each had one fixed window
in the cell and one reading, the atlas's, and 3,378 of 5,544 clues of the
corpus read right (a clue is a black cell with all its sums). Three things
failed:

- **One reading.** The atlas pass also knows signs and letters, and a digit in
  a white cell is read twice more on its own. On eight clean drawings with 676
  sums master read 526 right, the new regions alone 527, and with the two
  single readings 671.
- **A fixed level for white print**, over 135. On the photo variants, where it
  is grey, 1,029 of 2,103 sums had no region (on the 33 of 37 pages found at
  their size), and five pages none at all, so that their Read failed ("No
  printed clues found").
- **Fixed windows.** On the photo variants a cell can be off by a tenth, and
  its numbers stand partly outside them. On the 35 clean drawings found at
  their size 262 of 1,661 two-digit sums reached a window's edge.

No acceptance suite read a Kakuro, so nothing said so.

`corner-targets.js` finds the printed diagonal first, up to a fifth of a cell
off the cell's own and light over most of its length, and searches each side up
to it for pieces of print by that side's own contrast. What comes in over the
edge of the search is a neighbour's. The number is the tallest piece and those
beside it on its line. The OCR gets it alone, black on white, and like a digit
it gets two single readings besides the atlas's, and the three vote. With the
type left to Automatic a cell without a light diagonal has sums only if the
diagonal's place is clear of print, so that a Str8ts numeral, which stands
there, is not taken for one; and a black cell with sums is not asked for a
numeral, which made a square Kakuro of up to 9 x 9 a Str8ts. A diagonal drawn
in long dashes still gives no sums in Automatic. Sums stand last in the atlas:
a stray one moves no other region, and an atlas reading depends on its
neighbours.

On the 103 pages of janko-kakuro that are found at their size, all 6,605 sums
have a region, and five regions stand where none is printed. Read (Chromium,
2026-12-22; the pages that failed count):

| variant | clues right, before | now | perfect pages | failed to read |
|---|---:|---:|---:|---:|
| clean | 1,460 / 1,848 | 1,788 | 9 → 30 | 0 |
| print | 1,420 / 1,848 | 1,775 | 9 → 30 | 0 |
| photo | 498 / 1,848 | 1,498 | 1 → 14 | 5 → 0 |

The photo variant is simulated (`corpus/SOURCES.md`): no public photographs of
Kakuros were found, so how well a real one reads is not known. On it 196 clues
are misread and 154 missed, on clean drawings 60 are left, 53 of them on two
pages whose grid is found at another size: 0506 (5 x 11 for 12 x 12) and 0152
(a column short). No page reads fewer clues than before. Every black cell with a
sum, with a mark that was not read or with a sum missing is highlighted for
review, so nothing wrong is unflagged. A plain one is not (since 2026-12-26): of
the 506 on the 33 photo pages found at their size none prints a sum, and of the
604 black cells read as empty on the 40 photo pages of Str8ts three print a
digit, all three with a mark that puts them on the list. No white cell was taken
for a black one on these pages, or the other way round. The note below the board
asks to compare the pattern.

The two single readings cost time: 114 OCR calls in place of one on a page with
the median of 56 sums, 293 on the largest. Read in turn on four pages, master
took 0.5 to 1.1 s and this 0.9 to 2.6 s. `web/tests/corner-targets.test.js`
covers the finder and the crops, and `scripts/ocr_quality_regressions.cjs`
reads a board of 22 sums in two fonts, clean and small and grey, where master
read 9 and 10 of the 22, and the same board in light grey.

### Light grey clue cells

Some publishers print the clue cells light grey, with a dark diagonal and dark
numbers, and the blank blocked cells in the same grey or nearly black. Their level
tells no such cell from paper: the lightest has 0.9 of its brightness, less of a
step than a shadow makes. But every clue cell has its diagonal, a narrow line
from corner to corner, and `greyCells` goes by that. A page has such cells if at
least four, and 6 % of all, hold a line away from the grid's own diagonal and a
number well off it: of 26,920 cells on 369 pages of other puzzles twelve hold a
line, and none such a number.

Digits written beside struck out ones do look like that, and so do notes on a
Sudoku with many marked diagonals. So `clueCells` asks for what every Kakuro has:
after each number room for its run, two cells or more without a line, and none
along the first row or column; and sums of both kinds. Otherwise only the cells
count that are darker than the cell after their number, as a clue cell is and a
struck out one is not. Of 1,580 Sudokus with strokes, diagonals and notes, drawn
for this, 5 are still taken for a Kakuro, all with four or five strokes and one
clean digit beside each. 60 drawn black Kakuros with six to sixteen digits struck
out read as without them, and of 80 light grey ones with one to twelve 73 have all
their cells and sums; on the others a few blank cells can be wrong without a mark.

The sums are found as in a black cell, on the inverted picture. The line's
contrast is the measure there: printer's dots have less than half of it, and a
column or row that has it throughout is the grid's own line. White numbers on a
grey that is not black, as on a dim photograph, are found in the same way.

A blank cell has only its shade. `addBlank` compares every cell with its
neighbours on both sides of the line between them, where light and shadow hardly
differ, starting from the two cells after each number, which are white. The first
row and column are blocked in any case, since a run that began there would have no
cell for its number. There the blank cells stand beside clue cells and show how
dark they are printed: alike, lighter, darker, or grey beside white ones. The
other cells are asked twice: with every answer rounded to white or grey, so that
errors do not add up, and without, so that a doubt goes on to the cells behind it.
A cell whose shade lies between the two either time is highlighted, and so is one
of the first row or column that looks white: it may be paper outside the outline,
or the grid is found a little off.

The geometry, without the text recognition (December 2026). The sample pages are
two publishers' and an encyclopedia's, not in the repository, and photographed by
a program: sharp, soft, dim, from far away, turned, under a lamp, in soft
shadows, printed in dots as fine as a magazine's and as coarse as a newspaper's,
and half filled in.

| pages | blocked cells found | too many | sums with a region |
|---|---:|---:|---:|
| 11 sample pages, 195 pictures | 7,583 / 7,583 | 0 | 5,922 / 5,922 |
| the same, 19 pictures with a razor-sharp shadow | 735 / 735 | 2 | 560 / 578 |
| `janko-kakuro-light-grey`, 111 drawings | 7,356 / 7,356 | 0 | 7,320 / 7,323 |
| drawings with blank cells in a grey of their own, 72 pictures | 2,914 / 2,940 | 12 | 1,409 / 1,436 |

On the sample pages' pictures 30 cells are highlighted for their shade, the two
wrong ones among them. In the last row the clue cells are white or in a darker grey
than the blank ones, as on no publisher's page that is known, and three of four
pictures have shadows; of the 38 wrong cells two are not highlighted.

Read in the app with Automatic detection (WebKit), all 11 sample pages in a sharp
photograph were solved as read, and 11 of 15 scans and dim, soft, far, shaded or
dotted pictures; the eight sums misread on the other four are each an 11 taken
for a 1.
Two pages held before the live camera froze on their solution after about three
seconds.
Of the drawn set's 1,848 clues each, 1,782 are read right on the clean variant,
1,727 on print and 1,313 on photo (Chromium), where the same puzzles in white on
black have 1,788, 1,775 and 1,498. No error on any of these pages is unmarked.

The 111 pages of janko-kakuro, as Kakuro and with Automatic detection, and 3,884
pictures of the nine other families with Automatic detection give the same cells
and regions as without this. It takes 10 to 50 ms of processor time a page on a PC.

Numbers in white circles or tags on black cells, as one syndicate prints them,
are not read, nor is a grid that is no rectangle.

## Unread Futoshiki signs

Tesseract reads few inequality signs: on the corpus's 121 Futoshiki images
only 85 of 1,305 printed signs read as `<`, `>`, `^` or `v`; the rest reach the
reader as a region that reads as nothing, a digit or an operator. Such a region
used to be dropped, so the puzzle lost a constraint without a flag (1,187
unflagged errors). Now both cells of every sign region that did not read as a
sign go to structural review (`cageUncertain`), with a note giving the count;
Futoshiki readings already need review before solving. Structural review is
drawn like digit review, blocks Solve behind the same confirmation, and is
kept by sessions and backups, but it does not call the digits doubtful: the
guided digit review skips it and the cell reads "check sign". The highlights
stay until the transcription is confirmed, even after a sign is saved with
Inequalities under Editing (a cell can border another unread sign), and they
survive re-applying Futoshiki; changing to another family clears them.

Measured with `scoreVersion: 3` on all 121 images (Chromium, 2026-09-28):
unflagged errors 1,187 → 0, flagged empty cells 96 → 1,924 of 3,823, flagged
correct clues 130 → 264; the median board goes from 0-4% to 48% of its cells
highlighted (at most 72%), 14-16 of them for signs. Almost all of that marks a
printed sign that really was not read: only 29 sign regions sit where no sign
is printed.

Each sign region now also gets a geometric reading (`readChevron`, in the
geometry worker): along the sign's axis the ink's cross-extent grows from the
apex to the open end, so a least-squares slope gives the apex side, which
points at the smaller cell. Only clear shapes count (ink at 8 or more
positions, the open end at least 1.6 times the apex end, a slope of at least
0.15); a clear chevron reads the sign, otherwise a sign-shaped OCR reading
does, otherwise the region stays unread. Every sign, read or not, stays a
proposal in structural review on both of its cells ("check sign"), so no
reading of a sign is ever unflagged; the note counts the signs read for
checking and the ones that could not be read. The automatic type counts signs
by this shape. On the 120 rendered boards (clean, print and perspective
photo variants) all 1,293 printed signs are proposed right (the OCR proposed
82), none wrong or invented; correct clues go from 777 to 1,988 of 1,989
(the last is a flagged digit misread) and 119 of 120 boards read perfectly,
while the highlighted share stays at 48% since every sign is still for the
user to confirm. The corpus's only real Futoshiki photograph has no detected
grid, so its misplaced regions give 2 right, 2 wrong and 6 invented signs, all
flagged: nothing is claimed for real photographs yet. 144 `readChevron` calls
(a 9 x 9 board) take 1-2 ms.

## Pencil candidate notes

Screenshots and photographs of puzzles in progress carry pencil candidate
notes, and the reader proposed them as givens: on the real-photo corpus they
were the largest source of unflagged errors after detection failures. A value
glyph under 0.4 of the grid's own clue height (the 75th percentile of its value
glyphs) is a note: its cell gets no digit and stays under review as an unread
cell, so a clue in an unusually small hand or font is lost to review, never
silently. Grids with fewer than four value glyphs have no norm.

Measured on the corpus with `scoreVersion: 3` (Chromium, 2026-09-28):

| | Before | After |
| --- | ---: | ---: |
| Unflagged errors | 8,397 | 7,701 |
| Invented clues | 19,932 | 13,657 |
| Correct clues | 107,539 | 107,548 |
| Perfect readings | 1,357 | 1,416 |
| Flagged empty cells | 28,137 | 34,412 |

The removed inventions become flagged empty cells. Half the clue height, or an
extra small-and-off-centre test, also took handwritten answers and clues in
misaligned cells (up to 267 correct clues in one set, replayed on the per-cell
records of the run before) and were rejected; in the run above, 0.4 loses at
most 26 in any set (wichtounet-solved). Removing note regions changes the OCR atlas, so
other cells' votes can change as well; the totals include that. The rule is
covered by `web/tests/candidate-notes.test.js`.

## Note-sized digits that were read

Candidate notes just above that cut are read, confidently, as clues: on app
screenshots they were the largest class of unflagged errors left under
`scoreVersion: 4`. After the OCR, the reader now highlights a value digit
shorter than 0.54 of the grid's clue height and keeps the digit, and a review
note says such digits may be pencil or app notes. The clue height here is the
75th percentile of the digits read (the value regions whose cell holds a digit
after the range check, at least six of them). Taken over every value region
before the OCR, regions that read nothing and note-heavy grids skew it: the same
cut flags 49 correct clues instead of 39 and catches 260 errors instead of 266.
A digit highlighted only for its size still counts as read clearly when
`Scanner.orient` weighs a quarter or a half turn.

Measured on the whole corpus with `scoreVersion: 4` (Chromium, 2026-10-02),
against master 7f6269a: the baseline above with #118's re-reads of
val-mmabi8yfe8yc1, val-yv5yemlk4ncc1 and image1000.original. 3,965 of the 3,978
images read exactly as before. On them, the flags change exactly as predicted
from the per-cell records, except for val-yv5yemlk4ncc1, which failed to read
when the records were taken. The other 13 images are of two kinds:

- Eleven EXIF-rotated photographs have baseline rows from before the benchmark
  decoded photographs as the photo flow does. They read the same with and
  without the flag.
- Two are Hidato 266 renders, whose known transient OCR failure moved from one
  variant to another. Re-read three times on each build, every variant reads all
  27 clues.

Unflagged errors fall from 1,169 to 901. Like for like, it is 1,167 to 901: two
of the 1,169 are in the eleven stale rows.

The flag catches 266 unflagged errors: 257 note-sized inventions, 8 wrong
digits and 1 digit read from a neighbouring clue. 263 of them are in
lexski-mixed, that is, app screenshots and photographs of app screens. It flags
40 correct clues:

| Image class | Unflagged errors caught | Correct clues flagged | Share of correct unflagged clues |
| --- | ---: | ---: | ---: |
| Light screenshots | 208 | 16 | 0.05% |
| Dark screenshots | 15 | 0 | 0% |
| Photographs, lexski-mixed | 40 | 1 | 0.03% |
| Photographs, other sets | 3 | 20 | 0.18% |
| Renders | 0 | 3 | 0.01% |

Most false flags fall where the detected corners are off. In the per-cell
records, boards within 0.1 cell of the target outline have 2 false flags in
55,985 correct clues, boards 0.1-0.2 cell off have 11 in 3,066, and boards
further off have 17 in 431. The exception is 9 false flags on boards without
target corners: 8 are on wichtounet-solved, handwritten answers or faint print
on aligned grids, and 1 is on rozet-handwritten. val-yv5yemlk4ncc1, 0.6 cell
off, adds the 40th. 26 of the 40 were viewed by eye: 18 sit on misaligned grids
and 8 on broken glyphs. No perfect Sudoku or Latin square reading without a
flag gains one, so no automatic solve is lost.

0.54 is the cut chosen on held-out halves of the corpus: over 1,000 random
splits in each direction, a 0.01 grid picks 0.53 or 0.54 in 1,761 of 2,000. A
cut of 0.55 catches 3 more for 10 more false flags. A cut of 0.6 catches 15 more
for 59 more, mostly on photographs.

The rule misses two kinds of error:

- **23 unflagged inventions drawn at clue size.**
  - 7 are whole-cell regions on Kakuro and Hidato renders.
  - 4 sit on two rozet-handwritten photographs whose targets are swapped.
  - The other 12 are mostly player entries. No colour, weight or size rule
    separated them cheaply.
- **554 unflagged missed clues**, which have no region to judge.

The rule is covered by `web/tests/candidate-notes.test.js`, and its effect on
the turn by `web/tests/photo-orientation.test.js`.

## Faint and coloured digits on dim photographs

A printed digit that the page-wide ink mask misses gets a second look in its
own cell, with a local threshold and shape tests, and a mark found there is
always reviewed (`recoveredMark`). That look used to require the cell's paper
to be at least 150, which a dim photograph's paper never is, so faint print,
red or pink print and digits on shaded boxes there fell through as empty cells
without a flag. The gate now follows the page: three quarters of its
80th-percentile gray, never above 150, so bright pages (and shaded panels on
them) keep the old behaviour, with one exception since December 2026: on paper
darker than that gate a mark counts if it is darker than its paper by a quarter
of the paper's own level. A shaded panel's texture is far shallower, but a digit
in a shadowed corner is not, and it was dropped without a flag. When the
luminance look finds nothing and the
cell's darkest pixels are strongly coloured, the same look runs on the darkest
channel, in which coloured print is dark.

Measured on the whole corpus with `scoreVersion: 3` (Chromium, 2026-09-28, 3,853
read images): unflagged errors 7,597 → 7,536, missed clues 25,200 → 25,139,
correct clues 108,003 → 108,018; flagged empty cells 34,335 → 34,343 (23.05% →
23.06% of empty cells), invented clues and perfect readings unchanged. The new
atlas regions also change three other cells' votes to agreement on a wrong
digit. `web/tests/ink-recovery.test.js` covers the dim page, the bright page,
a shaded panel on a bright page, a clear digit on shadowed paper, pale coloured
print, and grainy or coloured empty cells.

The exception for clear marks was measured by comparing the regions of 573
photographs, screenshots and drawn pages (all 258 of newspapers and their
originals, 155 of lexski, 67 handwritten, 45 solved, 28 of the assistant's, 20
drawn) and reading the pages that differ, in Sudoku mode: 9 newspaper pages and 3 solved ones. On the newspaper pages 164 of
257 clues were right and are 184 now, and unflagged errors fall from 18 to 3; on
the solved ones 126 → 131 of 243, and 5 → 3. No blank cell of these pages is
newly flagged.

## Benchmark readings as the photo flow takes them

The corpus benchmark used to read each image at full size and, when detection
was below 0.5, through the whole frame. The app does neither. The photo flow
decodes a photograph to a preview of at most 1600 px on its long side, detects
the grid there, pre-places the detector's corners whatever its confidence, and
at 0.8 or less asks for the corners to be set; read through them unchanged, it
highlights every cell. It reads a larger original from its grid region at up to
1800 px (`photoDetail`). `corpus/benchmark.cjs` now reads the same way, through
the production `retainPhotoSource` and `photoDetail` (`scoreVersion: 4` in
`corpus/SOURCES.md`), so its unflagged errors are ones a user can meet, and a
detection miss shows its real cost: a reading with every cell to check.

Since PR #121 the runner also decodes each photograph through the app's own
import (`importPhoto` in `web/photo-import.js`, with its EXIF sizing) instead of
its own loader. That changes 84 previews from the baseline below: the 19
EXIF-rotated JPEGs are read at 4/3 of their earlier preview size (11 of them no
longer from the original's detail), and 65 images shift by one pixel. The
scorer and `scoreVersion` are unchanged by it; a report's `harness` records the
loader as `load: "importPhoto"`. Their effect on the version 5 baseline is
measured further down.

The master baseline under this harness (Chromium, 2026-09-29, 1bf5e21, all 3,978
images; the 249 images larger than the preview all read through the original's
detail):

| set | images | clues right | unflagged | perfect | grid found | read through unconfirmed corners | failed to read |
|---|---:|---:|---:|---:|---:|---:|---:|
| futoshiki/janko-futoshiki | 120 | 1,988 / 1,989 | 0 | 119 | 120 | 0 |  |
| futoshiki/newspaper-photo | 1 | 4 / 15 | 0 | 0 | 0 | 1 |  |
| hidato/janko-hidato | 120 | 3,090 / 3,162 | 14 | 106 | 120 | 0 |  |
| kakuro/janko-kakuro | 111 | 3,381 / 5,315 | 123 | 19 | 106 | 0 | 5 |
| kenken/janko-kenken | 120 | 1,571 / 2,508 | 0 | 1 | 120 | 0 |  |
| kenken/janko-kenken-thick | 120 | 1,968 / 2,508 | 0 | 7 | 120 | 0 |  |
| kenken/janko-killersudoku | 120 | 1,572 / 2,139 | 0 | 21 | 120 | 0 |  |
| killersudoku/generated-render | 120 | 2,510 / 3,234 | 0 | 29 | 120 | 0 |  |
| latinsquare/generated-render | 120 | 1,815 / 1,818 | 0 | 117 | 120 | 0 |  |
| numbrix/generated-render | 120 | 1,429 / 1,449 | 9 | 117 | 120 | 0 |  |
| slitherlink/janko-slitherlink | 111 | 6,940 / 8,691 | 0 | 85 | 91 | 20 |  |
| str8ts/janko-str8ts | 120 | 1,578 / 1,587 | 0 | 111 | 120 | 0 |  |
| sudoku/generated-render | 120 | 2,704 / 2,706 | 0 | 118 | 120 | 0 |  |
| sudoku/janko-sudoku | 111 | 4,507 / 4,509 | 0 | 109 | 111 | 0 |  |
| sudoku/kuleuven-assistant | 83 | 2,061 / 3,851 | 120 | 9 | 39 | 44 |  |
| sudoku/lexski-mixed | 1398 | 49,225 / 59,731 | 565 | 398 | 1139 | 257 | 2 |
| sudoku/rozet-handwritten | 400 | 15,435 / 17,821 | 141 | 89 | 388 | 12 |  |
| sudoku/rozet-newspaper | 9 | 246 / 250 | 0 | 5 | 9 | 0 |  |
| sudoku/rozet-render | 100 | 2,285 / 2,498 | 12 | 57 | 100 | 0 |  |
| sudoku/wichtounet-newspaper | 203 | 4,577 / 5,902 | 64 | 44 | 194 | 9 |  |
| sudoku/wichtounet-originals | 46 | 1,260 / 1,302 | 7 | 32 | 45 | 0 | 1 |
| sudoku/wichtounet-solved | 200 | 9,122 / 16,200 | 108 | 0 | 155 | 45 |  |
| sudoku/wichtounet-solved-extra | 5 | 253 / 361 | 2 | 0 | 4 | 1 |  |
| all | 3,978 | 119,521 / 149,546 | 1,165 | 1,593 | 3,581 | 389 | 8 |

Eight readings failed there. Five Kakuro photo renders read no clues. Three
photographs larger than the preview (two lexski, one of wichtounet's originals)
stopped with "Keep the four crop corners clockwise without crossing": their
detected corner lies on the frame's edge, and `photoDetail` mapped it up to half
a pixel outside the scaled-down detail image, so the app failed on them the same
way. `detailPlan` now keeps the corners inside the detail, and the three read:
lexski val-mmabi8yfe8yc1 2 of 58 clues through unconfirmed corners (every cell
highlighted), lexski val-yv5yemlk4ncc1 14 of 42 with 4 unflagged errors (found
at 0.94 with its corners off by 5% of the grid's diagonal), and wichtounet's
image1000 all 26, perfectly. The other 246 larger photographs read exactly as
before, so the totals become 119,563 of 149,672 clues right, 1,169 unflagged
errors, 1,594 perfect readings and five failures.

On the 587 images the change can affect (a long side over 1600 px, or detection
at 0.8 or less), the old and new harness read the same build: clues right 13,544
→ 16,238 and perfect 96 → 92, while unflagged errors fell 5,259 → 75 and flags
on correct clues rose 4,372 → 9,278. That fall is the harness now counting the
photo flow's all-cell review (#104) of a read through unconfirmed corners, not a
better reader. The unflagged errors left are on lexski photographs above 1600 px
whose grid is found (68) and wichtounet's originals (7). Reading through the
original's detail instead of the preview changes the 249 larger images from
9,309 to 9,319 correct clues and 85 to 75 unflagged errors, three of them
failing as above. On 100 other images, chosen at random, the two harnesses agree
image for image except one Hidato render whose OCR returned 2 of its 27 clues in
the first run; it reads all 27, perfectly, in every further read under each
harness, so that was a transient OCR failure, not the harness.

## Readings at another size than the detector found

A confident detection proposes the size of the lattice it found, and the photo
flow adopts it. Sometimes the user corrects the size, or the puzzle type cannot
take the size found, and the grid is then read at another size through the same
corners. When the detector's frame is off, as with a 10 x 9 or 8 x 8 lattice
found on a 9 x 9 grid, the cell windows miss their digits and come back as
confident blanks. Under `scoreVersion: 4`, with the corrected rozet-handwritten
targets of #123, such boards held 403 of the 518 unflagged missed clues. The
photo flow now highlights every cell of a reading at another size through
corners nobody moved, as for unconfirmed corners. A note names both sizes and
says that moving any corner confirms the crop. A live capture reviewed on the
board counts as found at the size the live camera read it. `scoreVersion: 5`
models this (`corpus/SOURCES.md`).

Measured on the whole corpus with `scoreVersion: 5` (Chromium, 2026-10-04,
master 6bcdcc8 with this change). The comparison is with the same readings under
version 4: #122's full-corpus run, with the two rozet photographs re-scored.
- Every reading is the same, except one known transient OCR failure: Hidato 266
  read 2 of its clues on the version 4 side and all 27 here.
- Flags change only on the 64 boards where the detector's lattice has another
  size than the target's.
- Those boards held 617 of the 846 unflagged errors. 63 of them have per-cell
  records, and their 613 errors split into 403 missed clues, 93 wrong or
  invented digits and 117 Kakuro clue errors.
- Unflagged errors fall from 846 to 229.

The cost is 216 correct clues and 1,438 empty cells newly flagged:

| Image class | Boards | Unflagged errors caught | Correct clues newly flagged | Share of correct unflagged clues | Empty cells newly flagged |
| --- | ---: | ---: | ---: | ---: | ---: |
| Light screenshots | 13 | 124 | 75 | 0.23% | 220 |
| Dark screenshots | 8 | 81 | 29 | 3.68% | 84 |
| Photographs, lexski-mixed | 6 | 29 | 68 | 2.00% | 69 |
| Photographs, other sets | 26 | 239 | 44 | 0.40% | 419 |
| Renders | 11 | 144 | 0 | 0% | 646 |

50 of the 64 boards held unflagged errors before. Of the other 14, 11 carry cost
and no gain: 115 correct clues and 589 empty cells newly flagged. On four of
them the frame is right and only the count is wrong:
- The clean, photo and print renders of janko-kakuro-0152: 14 x 23 found for
  14 x 24, with 515 empty cells newly flagged.
- lexski val-gcini43qtm8c1: 3 x 3 found on a 9 x 9, with 60 correct clues and 19
  empty cells newly flagged.

No perfect Sudoku or Latin square reading without a flag gains one, so no
automatic solve is lost.

The `scoreVersion: 5` master baseline is below (Chromium, all 3,978 images). It
includes the note-sized flag and the corrected rozet-handwritten targets of
sudoku_0270 and sudoku_0271 (#123). "Grid found" counts confident detections.
The 64 boards read at another size are also counted as read through unconfirmed
corners. The whole corpus was read on 2026-10-04 through the runner's own
loader. The 84 images whose previews PR #121's `importPhoto` changes were then
read again through the import, on master d0222a4 (2026-10-06), and the table has
their new rows. The same run read a control of 108 unchanged images, up to five
from each set, and every one read exactly as before. The twelve images whose
still-photo detection the settling check changes (`web/GRID_DETECTION.md`,
"Settling the corners") were read again with it on 2026-10-13, and the table has
their new rows too; see the end of this section. The two photographs stored
upside down, wichtounet image1083 and its original, were read again with the
half-turn check on 2026-10-16 (and again, identically, with its final rule on
2026-10-17), and the table has their new rows as well; see "Half turns". The
Kakuro pages were read again on 2026-12-22 with their sums found beside the
diagonal ("Kakuro sums"), and so were the nine newspaper pages that shadowed
paper changes ("Faint and coloured digits on dim photographs"); the table has
both rows. The solved set, of which 45 pages were compared, keeps its old one.
The 78 pages for which a smaller copy proposes a grid that full size does not
show (`web/GRID_DETECTION.md`, "Smaller copies") were read before and after that
on the same day, and the difference is in the rows of their seven sets.

| set | images | clues right | unflagged | perfect | grid found | read through unconfirmed corners | failed to read |
|---|---:|---:|---:|---:|---:|---:|---:|
| futoshiki/janko-futoshiki | 120 | 1,988 / 1,989 | 0 | 119 | 120 | 0 |  |
| futoshiki/newspaper-photo | 1 | 4 / 15 | 0 | 0 | 0 | 1 |  |
| hidato/janko-hidato | 120 | 3,115 / 3,162 | 0 | 107 | 120 | 1 |  |
| kakuro/janko-kakuro | 111 | 5,061 / 5,544 | 0 | 74 | 111 | 8 |  |
| kenken/janko-kenken | 120 | 1,571 / 2,508 | 0 | 1 | 120 | 0 |  |
| kenken/janko-kenken-thick | 120 | 1,968 / 2,508 | 0 | 7 | 120 | 0 |  |
| kenken/janko-killersudoku | 120 | 1,572 / 2,139 | 0 | 21 | 120 | 0 |  |
| killersudoku/generated-render | 120 | 2,510 / 3,234 | 0 | 29 | 120 | 1 |  |
| latinsquare/generated-render | 120 | 1,815 / 1,818 | 0 | 117 | 120 | 0 |  |
| numbrix/generated-render | 120 | 1,429 / 1,449 | 2 | 117 | 120 | 1 |  |
| slitherlink/janko-slitherlink | 111 | 6,938 / 8,691 | 0 | 85 | 91 | 20 |  |
| str8ts/janko-str8ts | 120 | 1,578 / 1,587 | 0 | 111 | 120 | 0 |  |
| sudoku/generated-render | 120 | 2,704 / 2,706 | 0 | 118 | 120 | 0 |  |
| sudoku/janko-sudoku | 111 | 4,507 / 4,509 | 0 | 109 | 111 | 0 |  |
| sudoku/kuleuven-assistant | 83 | 2,065 / 3,851 | 1 | 9 | 39 | 56 |  |
| sudoku/lexski-mixed | 1398 | 49,500 / 59,831 | 72 | 412 | 1140 | 285 |  |
| sudoku/rozet-handwritten | 400 | 15,537 / 17,821 | 20 | 89 | 388 | 22 |  |
| sudoku/rozet-newspaper | 9 | 247 / 250 | 0 | 6 | 9 | 0 |  |
| sudoku/rozet-render | 100 | 2,285 / 2,498 | 12 | 57 | 100 | 0 |  |
| sudoku/wichtounet-newspaper | 203 | 4,730 / 5,902 | 16 | 47 | 194 | 10 |  |
| sudoku/wichtounet-originals | 46 | 1,289 / 1,328 | 0 | 35 | 45 | 1 |  |
| sudoku/wichtounet-solved | 200 | 9,218 / 16,200 | 74 | 0 | 155 | 48 |  |
| sudoku/wichtounet-solved-extra | 5 | 254 / 361 | 2 | 0 | 4 | 1 |  |
| all | 3,978 | 121,885 / 149,901 | 199 | 1,670 | 3,587 | 455 |  |

Before the Kakuro row's change five pages of that set's photo variant failed,
reading no clues at all.
`scoreVersion: 6` re-scores the four cage rows and Futoshiki's, with readings
before and after the change to cage heads' value regions (2026-10-19/20):
"Digits on cage boards". Scored that way, master's four cage rows held 210, 148, 2 and 3
unflagged errors in Chromium.

Read through the import, the 84 changed images have 33 fewer clues right and 2
more unflagged errors than through the runner's loader (119,693 and 229 before):
- The 65 one-pixel shifts change 47 readings: 12 more clues right, no change in
  unflagged errors, and one more perfect board.
- The 11 rotated JPEGs no longer read through the original's detail lose 21
  clues right and gain 2 unflagged errors net. wichtounet-newspaper image1024
  shows its page sideways even after the EXIF turn. Read straight from its
  1,280 px preview, it yielded 39 value regions instead of 24, 18 of them thin
  slivers like gridline pieces, and the sideways reading stayed: 0 of 24 clues
  right, with 2 unflagged errors. The cause was the detector's quad, not the
  reading. A band of halftone grey printed beside the grid's left border put
  the quad's left side a fifth of a cell outside the grid, at 960 px as at
  1,280 (a 1% corner error in both rows; `web/GRID_DETECTION.md`, "Settling
  the corners"). Through that quad the border and the next three lines crossed
  the cell windows of the first four columns as the slivers, and at their full
  height they made the pencil guard (#105) drop two of the sideways clues.
  Turned a quarter, the page read 23 of its 24 clues right (its bottom row was
  cut short, and a 6 read as 0), yet only 7 counted as confident where the
  check needs 8: 15 were read through cell bounds refined around the shifted
  lines, which are always flagged, and one had a split vote. Through the old
  960 px detail 9 were confident (23 right, 14 of them flagged), just enough.
  Dropping the slivers before the check would not have helped: the upright
  reading's 2 confident digits set the bar at its floor of 8 either way. With
  the settling check the quad sits on the border, the page is turned, and all
  24 clues read right, one of them flagged.
- The 8 rotated wichtounet originals, now with a 1,600 px preview instead of a
  1,200 px one, lose 24 clues right. At the larger size the detector no longer
  finds the grid of image1036, so its 26 correct clues become a reading with
  every cell highlighted.

The settling check can change only the 45 images on which some settling's
second warp puts an outer line more than a tenth of a cell from the tightened
quad (the whole corpus, detection only); every other detection is unchanged by
construction. Those 45 and a control of 107 others (the control above, less
one of the 45) were read through the import on master 7e4420a, where all 152
rows match the table's rows exactly, and again with the check (Chromium,
2026-10-13, and on 2026-10-14 with its inward-only rule, which changes none of
them). The control reads the same. Twelve of the 45 change. No image reads
fewer clues right or gains an unflagged error, but counted cell by cell 87
clues become right and 18 that master read right no longer are:

| | clues right | unflagged | perfect | turned |
|---|---:|---:|---:|---:|
| the 45, master | 1,261 / 1,848 | 13 | 4 | 2 |
| the 45, with the check | 1,330 / 1,848 | 11 | 9 | 3 |

- image1024 reads all 24 clues, turned; its original reads 24 of 24 instead of
  23 and is turned as before; the same photograph stored upright (rozet
  empty_0020) reads 24 of 24 instead of 23. The one new turn is the right one,
  and no turn is lost.
- Three more pictures: image1004 reads 25 of 25 (23 before) and its original
  25 of 25 (24); image1087 reads 25 of 26 (22) with 2 invented digits instead
  of 20, and its original 24 of 26 with 3 instead of 19; rozet-handwritten
  sudoku_0123 reads 42 of 46 (18).
- Two lexski screenshots: val-gka96q36bvec1, a 3 x 3 detection read with every
  cell flagged, reads 38 of 51 (32), and val-n392q2ui6jxc1 39 of 39 (35). In
  the aligned cells of the second, 11 more of the app's candidate notes read
  as digits, all highlighted by the note-size flag (#122), and 26 fewer empty
  cells are highlighted.
- The wichtounet-solved pictures of image1024 and image1087, whose targets are
  whole handwritten solutions: image1024 reads 52 of 81 as before, with 6
  digits gained and 6 lost (3 more read wrong, 3 fewer missed), and image1087
  52 instead of 49, with 6 gained and 3 lost, all flagged.

The 18 clues lost lie on 5 of the 12 images, and each of the 5 gains at least
as many as it loses. All 18 are flagged with the check (11 now missed, 7 read
wrong), and 17 of them were flagged on master too:
- val-gka96q36bvec1: 6 of the app's printed clues (r1c6 4, r1c8 7, r2c6 1,
  r5c2 1, r7c7 4, r8c5 1), against 12 gained. Three of them are 1s: no glyph
  rule changed, but through the moved quad these thin glyphs go unread.
- image1087 and its original: the printed 3 at r4c8 on both and the 7 at r4c0
  on the original, now missed, against 4 and 2 gained.
- The two solved pictures: 9 handwritten digits, one of them a 1, against 12
  gained. The 5 at r4c4 of image1087 is the one lost clue master read
  confidently; it is now a flagged 1.

Against 87 clues gained, 2 fewer unflagged errors and 5 more perfect boards,
these 18 flagged losses were judged worth it.

The whole corpus was also detected in the other three quarter turns the Rotate
button gives, with the check before its inward-only rule (9b77125, which takes
the same placements there), and every image whose detection the check changes
was read. Turned a quarter either way, 22 readings change: 402 to 641 clues
right and 20 to 3 unflagged errors, with no false turn. Upside down, 14
readings change: 127 to 147 right, but 36 to 40 unflagged errors, every new
one a 6 read as 9 or a 9 as 6. Neither build checks for a half turn: the
orientation check runs only when glyphs are wider than tall, so both read
these pages upside down, and the better-placed quad reads their 6s and 9s with
more confidence. The half-turn check ("Half turns", below) now turns six of
the twelve of them that are upside down, and the 14 hold 13 unflagged errors
instead of 40. In WebKit, 249 previews detected in all four turns take 7
placements, none farther from the target corners, and wichtounet-originals
image1024 reads 24 of 24 instead of 3 turned the wrong way. No Kakuro, Killer,
Str8ts, Slitherlink, Futoshiki or other non-Sudoku image changes in any of
these runs.

The 45 and lexski test-k26kolm0b01d1, which takes a placement only when
decoded with Pillow, were also read in WebKit through the import, on master
and with the check (2026-10-14). 11 detections change: Chromium's 12 less
wichtounet-originals image1087.original, which takes no placement in WebKit,
as with Pillow; k26kolm0b01d1 takes none either. Clues right go from 1,304 to
1,378 of 1,895, unflagged errors from 20 to 11 and perfect boards from 5 to
10. Cell by cell 89 clues become right and 15 that master read right no
longer are, all flagged with the check (11 missed, 4 read wrong); master read
2 of them confidently, the handwritten 3 at r2c6 and 5 at r4c4 of
wichtounet-solved image1087. No cell gains an unflagged error. In WebKit
master already turns wichtounet-newspaper image1024 (23 of 24 right, 24 with
the check), and turns its original the wrong way (1 of 24 right, 8 unflagged
errors), which the check turns the right way (24 of 24).

## Half turns

A page photographed upside down keeps upright-shaped glyphs, so the
quarter-turn check, which runs only when glyphs read wider than tall, never ran
on it, and such a page was read upside down. Two corpus photographs are stored
that way, wichtounet-newspaper image1083 and its original. Every corpus image
was also read turned half a turn, as two presses of Rotate leave it (Chromium,
master 889181c, through the import as the benchmark reads it, 2026-10-16), and
3,956 of the 3,977 readings were upside down: 24,230 of 144,357 clues right and
14,432 unflagged errors, scored against the target turned with the page,
against 116,350 and 229 for the same images as stored (Kakuro, whose clues have
no turned form, left out).

What an upside-down page reads. In 4,629 upside-down readings of the families
whose clues are cell values (Sudoku, Latin square, Str8ts, Slitherlink, Hidato,
Numbrix; the half-turned copies' own readings and the upright images read again
half a turn round), printed digits read with confidence as follows:

| printed | read upside down, with confidence |
|---|---|
| 0, 1, 8 | as themselves (464, 1,074 and 5,970 times; an 8 also as a 3, 293 times) |
| 6, 9 | as each other (6,782 and 7,361 times) |
| 2 | as a 4 (3,324 times), hardly ever as a 2 (53) |
| 4 | as a 7 (620) or a 4 (434) |
| 3, 5, 7 | seldom at all (258, 232 and 20 times as themselves) |

The 4,253 poor readings of upright-shaped glyphs below, from upright and from
upside-down copies, were each read both ways. Their confident numbers with a 2,
3 or 5 came to 27,267 the right way up and 1,005 upside down, a 27th. Numbers
with a 4 or 7 came to 17,205 and 4,008, a quarter, since upside-down 2s and 4s
read as 4s and 7s; numbers of 0s, 1s, 6s, 8s and 9s alone to 33,648 and 21,063.

**The check** (`Scanner.halfTurn` in `web/scanner.js`). A poor reading (fewer
than half its value regions read as confident digits) of upright-shaped glyphs
(median height/width above 1, from at least six glyphs) that has at least one
confident digit and not one number with a 2, 3 or 5 is read once more through
the crop turned half a turn. That reading is kept only when both hold:
- at least 5 of its confident numbers have a 2, 3 or 5 (`HALF_TURN_BAR`); a
  number counts when any of its digits does;
- it reads clearly better: more confident digits than the first reading, and
  at least 12 of them (`HALF_TURN_FLOOR`), or half its value regions on a page
  with fewer.

The kept reading carries `turns: 2` and a first note saying the photograph was
upside down. The photo flow turns the crop corners with it and, unlike a
quarter-turned reading, shows the note and waits for review instead of solving
automatically. 6s and 9s count on neither side, nor do 0s, 1s, 8s,
4s and 7s. A reading without a confident digit is not read again: it shows
nothing of the way up. Nor is one whose glyphs measure exactly as tall as wide
at the median, as whole-cell value boxes do (Kakuro entries, cell-filling
blobs): that says nothing of the glyphs, and master returns it unchanged too.
As for quarter turns, only still photographs of square grids are checked,
among them a live capture handed to the editor ("Live captures" below); the
live camera's own reading, targeted re-reads and non-square grids are not.

**What keeps upright pages upright.** Three things, and the bar alone is not
enough.
- The cue. An upright page read poorly usually still reads a 2, 3 or 5 with
  confidence, and is not read again. As stored, 84 of the 3,952 upright corpus
  photographs take the check in Chromium (lexski-mixed 46, rozet-handwritten
  30, wichtounet-newspaper 4, 4 others), and 63 of the 445 upright ones in the
  WebKit sample below. The pages the cue holds can read many such numbers half
  a turn round: lexski train-0tp6fatzfsoc1 reads 8 as stored and up to 9
  re-captured, train-hh3v4hvzxync1 5 or 6, wichtounet-solved image1080 and
  image210 scaled to 60% 5.
- The bar. Half a turn round, 74 and 56 of the upright pages that take the
  check read no confident number with a 2, 3 or 5 and the rest one, four
  short. Sideways readings that take it (20 at one or three presses of Rotate
  in Chromium, 14 in WebKit) read at most one too.
- Reading clearly better. Some fonts read an upright page's 8s, 3s or 5s as
  confident 3s and 5s upside down while its upright 2s, 3s and 5s read
  flagged, so neither the cue nor the bar holds. The bar alone turned six such
  pages upside down, in both engines, and Rotate could not undo them, since
  the turned page read again showed the same numbers: synthetic upright Sudoku
  pages printed in Bradley Hand ITC (only 1s, 4s, 6s, 7s, 8s and 9s, or nine
  8s among 27 givens), and rozet-render sudoku_0009 with its printed 3 pasted
  into the six empty cells whose solution is a 3. Their half-turned readings
  had 6 to 9 confident digits of 27 to 30 value regions; three of them are
  kept as recorded tests. The lexski pages above read 13 to 21 half a turn
  round against 24 to 36 upright. Of every upright or sideways reading
  measured whose half-turned reading clears the bar (54, with synthetic,
  edited and re-captured pages), none reads clearly better, the closest by 3
  confident digits (that Bradley Hand page in Chromium and one edited rozet
  page, 9 against 12).

Reading clearly better costs few rescues. At two presses in Chromium the bar
alone turns 1,541 upside-down copies and the check keeps 1,494; the other 47
read as on master (46 with 6 to 11 confident digits, and lexski
val-ptd1u655hbcc1, whose value boxes are whole cells). In WebKit it keeps 267
of 273. On the same Chromium data, for upside-down copies turned, clues right
and unflagged errors at two presses, and the margin to the closest upright or
sideways reading:

| rule | turned | clues right | unflagged | margin |
|---|---:|---:|---:|---:|
| bar 5 alone | 1,541 | 70,886 | 4,566 | six turned wrongly |
| bar 5, floor 10 | 1,516 | 70,260 | 4,594 | 1 |
| bar 5, floor 11 | 1,503 | 69,875 | 4,612 | 2 |
| **bar 5, floor 12** (the check) | 1,494 | 69,651 | 4,624 | 3 |
| bar 5, floor 13 | 1,474 | 69,067 | 4,656 | 4 |
| bar 5, floor 14 | 1,461 | 68,731 | 4,674 | 4 |
| bar 4, floor 12 | 1,596 | 71,721 | 4,321 | 3 |

Every row also requires more confident digits than the first reading. A bar
of 4 with the same floor would turn 102 more copies, and the upright and
sideways pages that take the check would still fall three short of it.
Counting 4s and 7s as well, as the draft this replaced did ({2, 3, 4, 5, 7},
read again when at most one shows), reads 191 upright photographs again, and
one of them, lexski train-jlyi8eny0iwc1, reads four confident 4s upside down.
Two upright lexski screenshots that take the check read five confident 4s half
a turn round (train-aa1tenu7iohc1 and train-e7u07n8vxc8c1, the second kept as a
test).

**Cost.** The check is one more full reading of the photograph, through the
same crop. On the 84 upright photographs that take it in Chromium, that reading
took 1.1 s at the median, 2.46 s at the 90th percentile and 4.97 s at most on
this loaded desktop, about as long as their first reading (also 1.1 s at the
median), and 119 s in all against the corpus's 6,988 s of reading (1.7%). In
WebKit the 63 took 1.62 s at the median and 3.01 s at most. Kakuro pages, whose
value boxes are whole cells, do not pay for it. Nothing else is read again.

**Measured** (master 889181c against a build of the check, b635433, through the
import as the benchmark reads them, 2026-10-17; the later commits change no
reading). "As stored" is scored as the v5 table above scores it; turned copies
are scored with each reading in its own frame, a reading left upside down
against the target turned with it (Kakuro only upright). Presses count presses
of Rotate:

| engine, presses | photographs | read again | turned upright | turned wrongly | clues right | unflagged | perfect |
|---|---:|---:|---:|---:|---|---|---|
| Chromium, as stored | 3,978 | 86 | 2 | 0 | 119,728 → 119,781 of 149,672 | 229 → 214 | 1,602 → 1,603 |
| Chromium, one | 617 | 30 | 13 | 0 | 296 → 593 of 17,668 | 94 → 34 | 0 → 8 |
| Chromium, two | 3,978 | 2,160 | 1,494 | 0 | 24,230 → 69,651 of 144,357 | 14,432 → 4,624 | 21 → 799 |
| Chromium, three | 656 | 7 | 0 | 0 | 775 of 17,875 either way | 27 | 9 |
| WebKit, as stored | 456 | 65 | 2 | 0 | 14,654 → 14,709 of 20,460 | 47 → 32 | 125 → 127 |
| WebKit, one | 60 | 25 | 12 | 0 | 119 → 395 of 1,857 | 63 → 13 | 0 → 8 |
| WebKit, two | 447 | 359 | 267 | 0 | 3,599 → 12,014 of 19,494 | 2,378 → 411 | 7 → 140 |
| WebKit, three | 29 | 5 | 0 | 0 | 57 of 846 either way | 0 | 0 |

Grid found, unconfirmed corners and failures are the same on both sides in
every row. No upright or sideways page is turned and no turn is lost in any of
them. Every reading of the check's build is exactly the one predicted from
master's own half-turned reading of the same image (2,484 readings, both
engines).
- As stored, only image1083 and its original change: turned, 28 and 27 of 28
  clues right instead of 1, unflagged errors 8 and 7 to none. Fresh master
  reads 119,728 clues right, one fewer than the table's two stale WebP rows;
  the table above keeps those rows and adds this change's two. The check's
  build read the 106 photographs the bar alone read again (its 86 among them)
  and 60 others; every reading but those two is master's. The rest cannot
  reach the extra reading: they read well, their glyphs are wider than tall,
  exactly as tall as wide or too few to measure, their grid is not square, or
  they show a 2, 3 or 5.
- One press: the 30 read again are 13 sideways readings and 17 upside-down
  ones, from the 19 photographs stored a quarter turn off (wichtounet-newspaper
  image1024, 1031, 1036, 1038, 1039, 1040, 1041 and 1043 and their originals,
  and wichtounet-solved-extra image2002, 2004 and 2005), which one press leaves
  upside down. 13 turn (image1024 reads 24 of 24 instead of 3); the image1036 pair and
  solved-extra 2004 and 2005 read three and two numbers with a 2, 3 or 5 and
  fall short. Cell by cell 298 clues become right and one is lost, flagged (the
  4 at r6c0 of image1038's original); no cell gains an unflagged error.
- Two presses: the check's build read 1,700 photographs, every one the bar
  alone turned among them; the check keeps a subset of those, so no other can
  change. Cell by cell 45,771 clues become right and 350 that master read
  upside down are lost, all of them flagged, 287 missed by the upright reading
  too. 31 cells gain an unflagged error: on 17 the upright reading makes the
  same error, on 9 it reads the same digit flagged, and 5 are errors of the
  turned reading's own. No image's unflagged errors rise (1,415 of the 1,494
  turned fall, 79 stay), and clues right fall on one image only,
  janko-slitherlink-1139-photo (4 to 3 of 73), read through unconfirmed
  corners so every cell is flagged, as its upright reading (3 of 73) is. On the
  measured images 1s read right go from 3,356 to 6,572 (6,778 upright), and in
  no family fewer.
- Three presses: 7 sideways readings are read again and none turns.
- WebKit: as stored, the bar alone's 80 and 30 others; two presses, its 273
  turns, 37 more it read again and 20 others; one and three presses,
  Chromium's 60 and 29. At two presses 8 cells gain an unflagged error (4 the
  same as Chromium's upright reading, 1 the same digit flagged there, 3 the
  turned reading's own) and 35 clues are lost, all flagged; no image's
  unflagged errors rise and no image reads fewer clues right.

**Not caught.** Of the 3,956 upside-down readings in Chromium, 1,494 are
turned. In the check's own order the rest are: 128 of non-square Kakuro and
Slitherlink grids, never checked; 121 read well enough upside down; 716 have
fewer than six measurable value glyphs (KenKen and Killer clues are cage
labels, Hidato and Numbrix numbers several glyphs, and sparse Futoshiki pages
have few clues); 64 read as glyphs wider than tall and take the quarter-turn
check instead; 103 have whole-cell value boxes; 260 have no confident digit;
404 read a 2, 3 or 5 with confidence upside down (287 of them one: upside-down
3s and 5s read as themselves, 8s as 3s); 620 are read again but short of the
bar (147 of them with four numbers with a 2, 3 or 5, 170 with three); and 46
clear the bar but do not read clearly better. A cage puzzle can never take
this check or the quarter-turn one, since every digit on a cage board is under
review; it takes a check of its own, by its sums ("Turned cage puzzles",
below).

**Live captures.** The live camera reads each frame the way it lies, so a
capture of an upside-down page reached the editor with confident 6/9 and 2-to-4
swaps, unflagged and with no word of the turn, although Read puzzle turned the
same picture. Review captured clues now runs the check's cue on the live
reading (`turnCue` in `web/turn-cues.js`, which `Scanner.orient` itself uses; on
200,000 random readings it decides exactly as the inline code it replaced).
When the cue asks for a turn on a square grid, the capture reaches the editor
with every digit highlighted under a first note that the page may be upside
down or sideways, and the captured still is read again as Read puzzle reads a
photograph, through the live tracker's corners. Only a reading taken turned
replaces the live one; it names the turn in its first note and waits for
review, a quarter turn too. Any turn is therefore one the still photograph's
rule takes on that picture, and the live reading itself does not change.
Measured with Chromium 156's file-backed fake camera playing
a corpus page lying on a table, turned (Y4M clips of six frames with Gaussian
noise of σ 2, looped), the app at 047276b with its default settings (type
auto, automatic capture and solving on), 2026-10-20; each scene was watched
until it froze or settled, then Save picture and Review captured clues; clues
scored cell by cell in the page's frame, the live reading in the camera's:

| janko-sudoku page | turned | live view | handed over: right, flagged, wrong unflagged | check | after the check |
|---|---|---|---|---|---|
| 0001-clean | 180° | not frozen | 4 of 33, 22, 8 (four 2→4, four 9→6) | half, 2.8 s | turned: 33 of 33, 2, 0 |
| 0033-print | 180° | not frozen | 8 of 32, 24, 8 (seven 6↔9, one 2→4) | half, 2.1 s | turned: 32 of 32, 1, 0 |
| 0001-clean | 90° | not frozen | 0 of 33, 32, 1 (5→1) | quarter, 9.2 s | turned: 33 of 33, 2, 0 |
| 0065-photo | 180° | not frozen | 8 of 26, 26, 0 | no cue (no confident digit) | unchanged |
| 0033-print | 270° | no fresh reading | (to the crop editor; Read turns it, 32 of 32) | not run | unchanged |
| 0001-clean, 0033-print, 0065-photo | 0° | frozen in 3.1, 2.9, 2.5 s | all right, 2, 2 and 1, 0 | no cue | unchanged |

The 17 confident wrong clues the turned captures used to hand over are gone,
no upright capture took the check, and no cell gained an unflagged error.
Highlighting every value cell alone, the review's other suggestion, would
also have left none unflagged, but the board would have stayed upside down or
sideways with 4, 8 and 0 clues right and every clue to check by hand; the
check takes 2 to 9 seconds here and longer on a phone, so the highlight and
the note cover that time instead, and stay when the check is stopped (an edit
or Stop) or fails. A check that does not turn the still gives the live reading
back its own warnings, as Read puzzle leaves a photograph's reading, so an
upside-down capture the still photograph's rule cannot turn (above) keeps its
swaps; since 2026-10-21 a first note says that the page may still be turned
and points to Adjust scan → Rotate, then Read puzzle, as does the note on a
capture of a grid that is not square whose reading shows the cue (no reading
turns such a grid, so it is not read again). A capture without a reading, as
on the 270° row, goes to the crop editor, whose status repeats a turn the help
line named as it was taken, and a Read of it that leaves the picture the way
it lies says the turn in a first note, with the same pointer to Rotate. These
notes change no flag. The check costs one
more reading of the capture, only when its live reading shows the cue (a
quarter turn reads both quarter turns).

## Turned cage puzzles

Neither check above can turn a Killer or KenKen page. Both count confident
digits, and every digit read on a cage board is under review ("Digits on cage
boards"), so a cage board has none, however it lies. A cage page photographed
sideways or upside down was therefore read as it lay. Each cage's sum is looked
for in the top-left corner of the cage's top-left cell, which on a turned page
holds no sum, so its sums went unread: nothing wrong was solved, since a cage
without a target blocks Solve, but only Rotate and Read again mended it.

**What a turned cage page reads.** Every image of the five cage sets (dashed
and thick KenKen, janko Sumdoku, generated Killer and sum-only Killer, each in
clean, print and photo renders: 600 images) was read through its crop turned
none to three times, as the check's re-reads take it, with the check off
(b6bf933 in Chromium and WebKit, through the import, the detector's corners and
`photoDetail`, as the benchmark reads them; 2026-10-21). A photograph lying
turned first reads as one of the turned readings, and its re-reads are the
others, so the four readings show what the check does with the page lying any
way. All four were read for every image of the Sumdoku and sum-only sets in
WebKit and of the thick set in Chromium, and elsewhere for every fourth puzzle
(all three renders) and every image whose upright reading has a sum that can
stand in fewer than three quarters of its cages; the rest were read upright
only. Upright, 525 of the 600 readings in Chromium and 533 in WebKit have a sum
their cage can hold in at least half their cages (10,236 and 10,315 of 13,095
cages). Turned, 888 of 1,146 readings in Chromium and 846 of 1,161 in WebKit
have none, and the most any has is a third of its cages (1 of 3, on a generated
Killer photo render whose partition merged its 45 cages into 3). The pieces of
a turned page's sums that fall in value regions mostly read taller than wide,
since a sum of two digits turned a quarter stands as a column: of those turned
readings, 6 (Chromium) and 8 (WebKit) have glyphs wider than tall at the
median, against 656 and 621 taller, so the quarter-turn check's glyph cue says
nothing of a turned cage page.

**The check** (`Scanner.cageTurn` in `web/scanner.js`; `cageSum`, `cageSums`
and `CAGE_TURN_FLOOR` in `web/turn-cues.js`). With Killer or KenKen chosen as
the type, a still photograph's reading of a square grid is read again in the
other three quarter turns when fewer than half its cages have a sum their cage
can hold: k distinct digits of a Killer cage sum to k(k+1)/2 to k(2n+1−k)/2,
and a KenKen cage's target must fit its operator and size ("−" and "÷" on two
cells only, a product only of digits up to n). The turned reading with the most
such sums is kept only when it reads clearly better: at least 3 of them
(`CAGE_TURN_FLOOR`), sums in at least half its cages, and more than twice as
many as the first reading. A tie between two turns keeps the first reading, as
does a turn whose reading fails; a cancellation stops the check. The kept
reading carries `turns`, its first note names the turn ("…its cage sums read
clearly better that way…"), the photo flow turns the crop corners with it, and
like every cage reading it waits for review. A page that does not fit the type
(`misfit`), such as a plain Sudoku under yesterday's Killer Sudoku, has no sums
to find: with five clearly read digits that hold a 2, 3 or 5 it stands upright
and is not read again (0.6 to 1.1 seconds instead of 5 to 6 on a PC in WebKit).
The live camera, targeted
re-reads, non-square grids and Automatic detection (whose cage readings come
from per-cell clue strips, and were not measured turned) are not checked, and
every other type's checks are as they were.

**What keeps an upright page upright.** The half of its cages. The reading of
a wrong turn that comes closest to the bar falls 2 sums short of it in Chromium
and 1.5 in WebKit (a 4 × 4 KenKen photo render whose half-turned reading has 2
sums of 7 against a bar of 3.5). Counting every target read instead of those a
cage can hold, it falls half a sum short in WebKit (3 of 7 on the same page).
Without the half of the cages the bar is too low: a half-turned Sumdoku photo
render (janko-killersudoku-026-photo) has 6 sums of 19 against a bar of 3, and
in WebKit janko-killersudoku-067-photo, lying a quarter turn anticlockwise, is
turned to the other quarter turn, whose reading has 3 sums of 15 that can stand
against the upright reading's 2.

**Measured** (scored in each reading's own frame, against the target turned
with it; "lying" names the reading a photograph lying that way gives first, R1
a page turned a quarter turn anticlockwise; the turned rows count the images
with all four readings):

| Chromium, lying | photographs | read again | turned upright | turned wrongly | cages right | unflagged | perfect |
|---|---:|---:|---:|---:|---|---|---|
| as stored | 600 | 75 | 0 | 0 | 9,671 → 9,671 of 13,188 | 0 → 0 | 118 → 118 |
| a quarter anticlockwise (R1) | 382 | 382 | 307 | 0 | 10 → 5,211 of 8,421 | 0 → 0 | 0 → 56 |
| half a turn (R2) | 382 | 382 | 307 | 0 | 6 → 5,209 of 8,421 | 0 → 0 | 0 → 56 |
| a quarter clockwise (R3) | 382 | 382 | 307 | 0 | 5 → 5,208 of 8,421 | 0 → 0 | 0 → 56 |

| WebKit, lying | photographs | read again | turned upright | turned wrongly | cages right | unflagged | perfect |
|---|---:|---:|---:|---:|---|---|---|
| as stored | 600 | 67 | 0 | 0 | 9,768 → 9,768 of 13,188 | 0 → 0 | 115 → 115 |
| a quarter anticlockwise (R1) | 387 | 387 | 320 | 0 | 18 → 5,276 of 8,381 | 0 → 0 | 0 → 56 |
| half a turn (R2) | 387 | 387 | 320 | 0 | 11 → 5,276 of 8,381 | 0 → 0 | 0 → 56 |
| a quarter clockwise (R3) | 387 | 387 | 319 | 0 | 7 → 5,271 of 8,381 | 0 → 0 | 0 → 56 |

The turned rows hold every image whose upright reading takes the check, and
those are the pages the check cannot turn (below). On the sample alone (every
fourth puzzle, and the sets read whole), the check turns 223 of 240 pages
upright from each side in Chromium and 285 or 286 of 330 in WebKit.
No upright image is turned, no image's unflagged errors rise (a cage board's
cages and digits are all under review, so there are none either way) and no
image reads fewer cages right. Cage by cage, 15,611 (Chromium) and 15,793
(WebKit) cages become right and 4 and 6 that a turned reading read right by
chance are lost, all of them single cells or pairs, each on an image that gains
4 to 29; like every cage, all were under review. The first three images of
every other set (55), read on master and on a build of the check (4aa5aa0) as
the benchmark reads them in Chromium, read identically: other types' readings
never reach the check.

**End to end.** 10 puzzles, two of each set, in all three renders, were turned
with Pillow (the turned JPEGs saved again at quality 95) and read as Read
puzzle reads a photograph, one `Scanner.read` with the check, on a build of it
(4aa5aa0). In both engines the 30 upright copies stay upright and 28, 28 and 27
of the 30 copies at each turn are turned upright, none wrongly, every reading
waiting for review. Against the four readings of the same images above, 91 of
96 decisions agree in WebKit and 63 of 72 in Chromium; the others are photo
renders whose upright reading has sums in close to half its cages (3 to 8 of 8
to 16), turned in one measurement and left in the other, never the wrong way.
Two more samples of 10 other puzzles each, read the same way in review (90 and
120 copies per engine), turned 25, 25 and 27 and 27, 25 and 25 of 30 upright in
Chromium and 25, 27 and 27 and 26, 26 and 25 in WebKit, none wrongly. The
misses are photo renders: in the first sample every clean and print copy was
turned upright, and 17 (Chromium) and 19 (WebKit) of the 30 photo-render
copies; all but one of the others are pages whose upright reading has sums in
fewer than half its cages ("Not caught").

**Cost.** The check reads a page three more times whenever its first reading
has sums in fewer than half its cages: every turned page, and of the upright
ones 75 in Chromium (56 photo, 11 print and 8 clean renders) and 67 in WebKit.
A turned reading takes 2.6 (Chromium) and 2.7 (WebKit) times as long as the
upright one at the median, so an upright page that takes the check spends 7.9
and 8.1 times its first reading's time in all (up to 33 and 28.5 times). Over
the corpus, those pages' three readings took as long as all 600 first readings
together in Chromium (323 s against 299 s) and two thirds as long in WebKit
(536 s against 811 s); per page, 2.7 s and 3.6 s at the median on this loaded
desktop, with three browsers reading at once, and up to 59 s and 106 s. On a
phone they take longer. The pages that read well pay nothing.

**Time budget.** The check's readings count against the 120 s the photo flow
gives a whole Read, and a Read that runs out of it ("Recognition timed out")
keeps nothing, not even the first reading a Read without the check returned:
one upright WebKit page above (generated-render-sum-only
killersudoku-030-photo) took 135.8 s for its four readings, 29.9 s for the
first. So the check stops 90 s after the first reading began
(`CAGE_TURN_BUDGET` in `web/scanner.js`, the rest left for decoding the
photograph and stopping): it cancels the turned reading in progress and keeps
the first reading. Decoding the photograph's detail runs before the first
reading within the same 120 s and has no deadline of its own, so a Read the
check takes can still run out where a Read without it would not when that
decoding alone takes about 30 s or more. Stop during the check ends the Read without a reading, as
it ends any task. Replayed through `Scanner.read` on the readings above with
their recorded times (on a clock that runs each reading for its time, and at
two and four times those times, four being how much slower
[LIVE_CAMERA.md](LIVE_CAMERA.md) takes a phone to be), no Read with the budget
runs past 120 s unless its first reading alone does, and the budget costs the
turns whose four readings take longer than 90 s. The Reads counted are those
that take the check, the turns those of the pages lying turned (three per
image):

| times | engine | Reads past 120 s without it | turns lost (past 120 s anyway) | lost at 60 s |
|---|---|---:|---:|---:|
| recorded | Chromium | 0 | 0 of 921 | 0 |
| recorded | WebKit | 4 | 9 of 959 (0) | 21 |
| twice | Chromium | 4 | 0 of 921 | 3 |
| twice | WebKit | 29 | 36 of 959 (21) | 54 |
| four times | Chromium | 7 | 18 of 921 (3) | 30 |
| four times | WebKit | 70 | 90 of 959 (54) | 159 |

A Read the budget stops ends 90 s after its first reading began; one whose
first reading alone took longer is not read again and ends with it, as before
the check.

**Not caught.** A page whose upright reading has sums in fewer than half its
cages is read again but stays as it lies, as on master, with its sums unread: 75
of the 600 in Chromium and 67 in WebKit, mostly photo renders and sum-only
Killer pages. So does a page whose check runs out of time. Rotate and Read
again then keeps the upright reading, with the sums it reads. Grids smaller than
4 × 4 (a 3 × 3 KenKen) were not measured: the corpus's smallest cage grids are
4 × 4, where the bar is lowest and the closest wrong turn above was measured.
Nothing is claimed for real photographs of cage puzzles, which the corpus does
not have.

## Alternatives tried

A 26,731-parameter printed-digit network (two 3x3 convolutions and two dense
layers, trained on 24,200 synthetic crops in three font families) was measured
as a possible single-digit reader. It read 3,863 of 4,000 held-out generated
digits in unseen font families and rejected 380 of 400 non-digits, but 11 of
its 3,233 answers scored at least 0.99 were still wrong, so a high score was
no permission to accept a clue. On crops from the two repository photographs
in five variations it read 216 of 220 printed clues, with one false digit. The
app never used it: neither phone performance nor an improvement over the
Tesseract readers above was established. The prototype was removed on
2026-09-25; its code, training script and full measurements remain in git
history under `experiments/tiny-digit-cnn/` (last present at commit e7eced2).
