# Grid detection

Detection has two stages in `web/geometry.js`, both run in the geometry
worker on a copy of the frame no larger than 640 pixels (the live camera; 960
for its closer look) or 1600 pixels (a loaded photograph).

1. **Outline.** The adaptive ink mask (window 25, bias 12, ceiling 215) is
   split into connected components; the largest one that is big enough and
   convex enough gives the four corners (its extreme points). This stage
   almost never fails on paper: measured on the corpus it produced a quad for
   every one of 202 newspaper photographs, with corners within 3% of the
   grid's diagonal in the great majority.
2. **Lines.** The quad is warped to 540 × 540 and the grid lines are read
   from the warp; the line count gives rows and columns and decides the
   confidence (0.94 with a lattice, 0.45 without, which the callers reject, and
   0.7 where only a smaller copy shows one: "Smaller copies").
   The photo flow asks for manual corners at 0.8 or below, and a Read on
   those corners before any handle is moved puts every cell under review
   (`web/photo-flow.js`), since the crop may hold wrong, invented or missing
   clues anywhere.

## The outline stage

A photograph of a page on a dark table makes the page's edge the largest
component of the ink mask: a thin ring around the grid, whose extreme points
are the page's corners, not the grid's. Measured on the rendered "photo"
variants of the corpus this was the whole loss in every family: in each case
the true grid was the second-largest candidate, inside the ring, with corners
within 0.2–0.8%. When a substantial candidate (at least a quarter of the
largest one's area) lies inside the largest one, it is taken as the grid if it
carries a lattice; otherwise the largest wins as before.

### Pieces cut off by white lines

A white line through a black region splits its ink component. A Kakuro clue
cell is cut by its diagonal, so a black corner cell leaves its corner triangle
as a piece of its own and the extreme point slides a whole cell along the
edge; and a diagonal that ends on a line intersection cuts the lines there,
so the border band, the corner triangles and the interior can all be
separate pieces. A candidate is therefore also read *widened*: its pixels are
dilated by about half a percent of the frame (a clue diagonal at any scale,
not a caption a few millimetres off), the ink that meets is added together
with whatever ink connects to it, and this is repeated up to three times.
The plain extreme points are settled first; the widened ones are settled too
when they differ by more than one percent, and win only when they carry the
clearly better lattice, or more cells of the same pitch about as well (a
quad short by one black band leaves a regular lattice one column short).
Widening alone was measured first and rejected: a toolbar or caption a few
pixels from a screenshot's grid pulled forty app screenshots off their
lattice.

### Light-on-dark screens

The ink mask marks only what is darker than its surroundings, so a grid on a
screen with a dark theme has no ink of its own: its light lines survive only
as the dark halos beside them, enough for the box lines and not always for
the cell lines. A frame or warp that is mostly dark, and whose pixels far
from the median are bright rather than dark, is a light-on-dark screen (a
dimly lit page is mostly dark too, but what stands out on it is ink) and is
read inverted: in the line stage always, in the outline stage as a second
attempt when the plain one finds no grid.

### More candidates, and the grid within a quad

The largest component may be an app's frame, a browser panel or a shadow
beside the grid. When it carries no lattice the next two largest are tried,
and a full reading from any of them beats a partial one. When a quad took in
a toolbar or a page beside the grid, no axis spans the warp: as a last
resort, after the continuous-run profile, one axis that does span it is
matched by a regular run of exactly its number of lines
anywhere along the other, and when neither spans it both are searched for
runs of at least five lines whose pitches agree with the quad's aspect. A
run must hold seven tenths of the axis's lines (a window of a fragmented
grid must not pass as a smaller grid), a contained candidate never wins with
a partial reading, and settling must confirm the tightened quad or the
reading is dropped.

### Dot lattices

Slitherlink draws no lines, only dots at the lattice points, so no component
is grid-sized. When nothing else finds a grid, small round blobs (nearly
square, mostly filled) whose nearest neighbours sit at one common distance
are taken as the dots; their extreme points are the quad, the dots re-found
in the padded warp give the lattice on each axis, and the outer dots are the
corners, mapped back through the homography. Small printed digits are such blobs
too and spoil the common distance. So the blobs of the commonest size are tried
first, since a page's dots are all of one, and all of them only where those show
no lattice, or one whose next row is there in dots of another size, as on a page
that lies half in the shade. And at least three quarters of the lattice's points
must hold a dot, within a fifth of a cell: on whole pages 97 % or more do, on turned
and tilted ones 89 %, while the pencil marks in some cells of another puzzle, which
line up as well, held 31 % of theirs, and ten lattices fitted with too few rows or
columns 15 to 72 %.

### A grid that may go on outside the picture

Held too close, a 9 × 9 grid with a column outside the picture is found as 9 × 8.
A find says whether that may be so (`cut`): a grid of lines where its ink runs to
the picture's edge, more than two places there have ink, and a further line would
have had no room before it (one and a half cells); a lattice of dots, whose ink
never runs there, where a further row would not have been in the picture on every
side (a whole cell), or is there and could not be made out. (The sharp edge of a
shadow, or a finger, that touches a whole grid joins it to the picture's edge in one
or two places. A line of the grid that lies on that edge hides those that run over
it, so it counts once for every cell it passes. Light grey lines inside a dark border
are none in the ink mask, so the places are looked for in the line stage's; and as
dashed lines have gaps and the picture has grain, a third of the outermost sixth of a
cell must be dark there.) What the callers make of it: before the live camera such a
grid counts only at 9 × 9 or at the size in the controls
([LIVE_CAMERA.md](LIVE_CAMERA.md)), and the photo page adds a sentence to the size
it found.

Measured on 2026-12-26 on views made of corpus pages, turned and tilted, that
reach over the picture's edge by 0.1 to 1.3 cells. Where a grid is found, but
smaller than it is, it says so in 44 of 45 views of photographed Sudokus, in all 99
of drawn pages of the other families, and in 117 of 118 of Slitherlinks. (With three
quarters of a cell for the dots it is 107.) Of 855 grids drawn with grey or dashed
lines inside a dark border, cut off, it says so in all; with the ink mask, looked at
one pixel from the edge, 75 passed for whole. Of the corpus's 1,099 whole pages of
another size than 9 × 9 none says so by its ink. Of 140 views of such grids, whole,
with a sharp shadow across them or a thumb over their edge 4 or 5 do, also in strong
grain, where the page's own edges run to the same side of the picture as the thumb;
with text to the picture's edges it is 16, since its letters are places too. (Counting
only the ink of the large components reads these, but in 4 of 264 finds it took a
cut-off grid on a photograph, whose lines are broken before the edge, for whole.) Of
83 whole Slitherlinks that filled 70 to 96 % of the view 24 do, and the camera asks to
move back a little.

## The line stage

Measured on September 14, 2026 against the corpus (`corpus/SOURCES.md`), the
line stage was where detection was lost: 84 of 202 newspaper photographs and
686 of 1398 book and app photographs returned a correct quad that the line
stage rejected, and 131 accepted grids reported the wrong size (a 9 × 9 read
as 3 × 3). In every inspected case the thin cell lines reached only 25–45% of
the warp's height in the ink mask against a fixed 47% cutoff, so one line
dropped out of the regularity test or only the thick box lines survived it.

The stage now works as follows.

- **A sensitive line mask.** Lines are read from a mask with bias 6 and no
  ceiling, in which the weakest true line of the rejected cases sits near
  50–75% while the darkest column of digits stays near 30–40%; the cutoff is
  42%. (The ink mask for the outline stage is unchanged.)
- **Cross-axis exclusion.** Every column crosses all the horizontal lines and
  vice versa, and that shared ink alone lifts a column of digits toward the
  cutoff. Each axis is measured again over the rows (columns) that are not
  lines of the other axis.
- **Clustering.** Lines closer than 3% of the length are one line: a cage wall
  drawn just inside a cell edge, a doubled border, a thick line split by the
  threshold. Without this the median gap of a KenKen collapses to the wall
  offset.
- **A tolerant lattice.** The median gap seeds the spacing, but pixel-rounded
  gaps must not be extrapolated unchanged across a large board. For each phase
  hypothesis, fit phase and spacing globally to the supported thin lines,
  iterating up to three times before rejecting strays. Wide black-cell bands
  still match by centre/edge but do not bias the fit. Refinement stays within
  ten percent of the initial pitch; the best hypothesis holds the most lines,
  with squared residual breaking ties. Strays remain limited to one in five;
  at least four in five positions and the outer-edge checks still apply.
- **Digit columns.** When every other lattice position is markedly weaker
  than its neighbours, those are cell centres of a fully written grid and the
  true lattice is half as fine.
- **One-axis fallback.** When only one axis yields a lattice, the other is
  tested at that cell count, since the warp maps the quad to a square.
- **Black cells.** The adaptive mask never marks the inside of a black cell,
  only its edges, so a grid line running past black cells is visible only
  along white cells and its column read at half strength. Each column and row
  is measured over the pixels that are ink or not absolutely dark, so the line
  counts where it can be seen; a column or row that is mostly hidden cannot
  carry a line.
- **The continuous-run profile as second chance.** Cells full of pencil marks
  or handwriting lift columns of small digits over the cutoff and bury the
  lattice in strays. When neither the ink nor the edge profile yields a
  lattice, each column and row is measured by its longest continuous run of
  ink (in the sheared frame, tolerating one pixel sideways): a grid line on a
  screen runs the height of the warp, while marks break at every cell.
- **The lattice's phase and bands.** The phase is the one that holds the most
  lines, not the strongest line's: a black border column reads as a band as
  strong as any line, centred half a cell inside the border. A group at least
  half a cell wide is a run of black cells, so either of its edges may sit on
  the lattice, and the border is then the band's outer edge. Each lattice
  carries a quality, the share of positions held less the share of strays,
  so two readings of one grid can be compared.
- **Skew.** A quad a few percent off the grid slants every line in the warp
  and smears its column across several. Each axis is read in the frame that
  straightens it: a small search over shears (up to about 3% of the length,
  scored on a subsample by the energy of the profile) picks the sharpest one,
  and the lattice is read there.

## Settling the corners

The outline's extreme points can sit a few percent off the grid (a digit
touching the border, a black corner cell missing from the ink mask, a
shadow), and a warp cut exactly at the border leaves the border line without
a lighter neighbour on its outer side, so along black cells it is never
marked. The quad is therefore warped with a 4% outward margin; the lattice's
outer lines, read in the sheared frame, are the grid's border and are mapped
back through the homography; and the tighter quad is confirmed with a second
padded warp that must find the same lattice. Fitting lines to the component's
boundary was measured first and rejected: on tilted quads a slanted side
contaminates its neighbour's samples and pulls the fit by about 4%.

A still photograph also checks where that second warp puts the border. On a
newspaper page (wichtounet image1024) a band of grey halftone printed beside
the grid's left border lay at the first warp's very edge. Lines within 3% of
each other are clustered into one, which takes the position of its stronger
member, and there the band was the stronger (profile peaks 0.992 against
0.970). At the warp's very edge, with the warp's 3-pixel shear, the band's
strongest column is counted only on the lower two thirds of the warp, where it
is almost solid ink, while the border's best column lacks ink on 12 of its 401
rows, beyond the grid's corners and at gaps near its lower end; even over the
lattice's own rows the band reads stronger (0.992 against 0.985). The
quad then ran along the band, a fifth of a cell outside the grid, and every
reading through it had the border inside the cell windows of the first
columns. The second warp, centred on that quad, had the whole band in view,
where its halftone reads weaker than the border (0.948 against 0.963), and
found the border. So when the second warp's outer lines lie more than a tenth
of a cell from the tightened quad, its placement is read once more, on a third
padded warp centred on it. That warp must lie inside the image, margin and
all, and find the same whole lattice within a tenth of a cell; only then does
the placement replace the tightened quad. The placement may also move the
quad's edges only inward, give or take half a tenth of a cell: an outer line
that was not the border lay outside it, a neighbour merged into it or the
warp's own edge. With a band printed beside every side of a grid the first
warp takes the bands on two sides, and the second, centred on that quad, takes
the other two at its own edge; every warp then agrees on a placement that
moves those edges outward onto their bands, and only this rule refuses it. The
first warp's outer line sits off the border in other ways too, and they end
the same way: on image1004 a line at the warp's very edge merged with the
border, and on image1087 a missing end line was taken to be the warp's edge.
The live camera keeps the tightened quad.

Measured on the whole corpus at the photo flow's preview (3,978 images through
`importPhoto`, Chromium, 2026-10-13): a second warp runs on 631 images and
confirms the settling on 584, and on 45 of those it puts an outer line more
than a tenth of a cell from the tightened quad. Twelve of the 45 take its
placement, moved by 12 to 30 pixels. They are six pictures: wichtounet
image1004, image1024 and image1087, each also in other sets, rozet
sudoku_0123 and two lexski screenshots. The five with target corners all come
closer to them (corner error from 1-1.9% of the diagonal to 0.5-1.2%). On the
other 33 the quad stays: on 21 the third warp would leave the image
(screenshots whose grid fills the frame, and image1000, whose grid runs off
the photograph's edge), on 10 the third warp puts the line elsewhere or finds
another lattice (image1020, image1036), and on 2 the placement is taken in a
reading that the comparison of candidates then sets aside. The inward-only
rule refuses none of the 125 placements taken over the corpus in its four
quarter turns, 249 of its previews in WebKit and noisy or rescaled variants:
their largest outward corner move is 0.037 of a cell. Detection at the live
scale (640 pixels, `thorough: false`) returns exactly the same results on the
45 and on 107 other photographs. The third warp is one more 540-pixel warp
and lattice where it runs; detection times are unchanged within measurement
noise.

When a substantial candidate lies inside the largest one it is tried first,
since a page on a dark table makes the page's edge the largest component.

### Smaller copies

Most photographs of paper that a smaller copy helps are blurred or faint. The
ink mask compares every pixel with the mean of the 25 x 25 around it, and a line
that is many pixels wide and hardly darker than the paper does not pass, or only
along one axis. On a smaller copy the same window takes in up to three times as
much of the page across, and every pixel is the mean of several, with less
noise. (Of the seven newspaper photographs below, six are found at full size
with a window of 51 pixels.) A page that bends gains too: its bowed lines are
thicker for their bend there. So a still photograph without a grid is looked at
again at half, 0.35 and three quarters of its size (`shrunk`).

A smaller copy also shows more grids that are none. Two rules keep them out:

- It counts only where it finds the size that the page's controls hold, or 9 x
  9. Without that rule 18 of 103 finds were of another size (3 x 3, 6 x 6, 8 x
  9), seven of them in pictures cropped inside the grid's border.
- What it finds is a proposal, with a confidence of 0.7: the app places the
  corners, asks to check them, and marks every digit of the reading for review,
  as it does on the outline it proposes when it finds no grid.

Measured on 2,455 images of nine sets (2026-12-22; the still photograph's path,
the controls at 9 x 9):

| set | images | no grid at full size | proposed | corners right | a corner off |
|---|---:|---:|---:|---:|---:|
| wichtounet-newspaper | 203 | 9 | 7 | 7 |  |
| wichtounet-originals | 46 | 3 | 3 | 3 |  |
| wichtounet-solved, solved-extra | 205 | 46 | 33 | 32 | 1 |
| rozet-newspaper, handwritten | 409 | 12 | 3 | 1 | 2 |
| kuleuven-assistant | 83 | 44 | 4 | 4 |  |
| lexski-mixed | 1,398 | 258 | 28 | 25 | 3 |
| janko-slitherlink (2026-12-26) | 111 | 8 | 0 |  |  |
| all | 2,455 | 380 | 78 | 72 | 6 |

Off is a corner by 5 % of the grid's side, half a cell, or more; most right ones
are within 3 %. The true corners are on record for the lexski and newspaper
pages, and the other 43 proposals were judged by eye. The worst is sudoku_0049,
a column off where a dark strip runs beside a strongly bent grid. With its size
in the controls, 7 of the 8 Slitherlink pages are proposed too.

Without a grid, the app has proposed the outline that full size shows, and still
does where no copy finds one. On 49 of the 78 pages that outline already sat on
the grid, and the reading is as good either way (2,064 and 2,066 of 3,361
clues): there only the size is new. On the other 29 it was off, and the clues
right rise from 405 to 803 of 1,113, with 11 boards perfect instead of none. Two
pages lose by a proposal that is off: sudoku_0049's 23 of 46 clues become none,
and image27's 45 of 81 become 34. Every digit has its mark, before and after.
(Read in Chromium, which scales pictures a little differently: it finds two of
the three originals at full size, and proposes nothing on one lexski page.)

A grid that full size finds is not looked for again, so no other page changes. A
photograph without one takes about three times as long: 0.14 s became 0.44 s in
the middle of them, 0.37 s became 1.02 s for the slowest tenth, and 0.84 s
became 2.5 s at the longest, on the machine used.

Two copies that agree on the corners are stronger evidence: 43 of the 78 pages
have such a pair, all with the right corners. Taking those as found would mark
only their doubtful digits; but these are poor photographs, and 12 wrong digits
would stay unmarked, five of them on five newspaper pages, where the 194 others
have 16. So they are proposals too. Pages that bend by more than about 0.3 of a
cell are rarely found.

## A live frame and a photograph

The readings above are tried in order and each costs only when the ones
before it find nothing, but the frames that reach the end are exactly the
ones the live camera sees most: a page in view, not yet framed, with a quad
and no grid. `findGrid(image, { thorough })` divides them. A live frame gets
the outline, the widening, the inverted line stage and the
partial lattice; a still photograph also gets the extra outline candidates,
the continuous-run profile, the inverted outline pass, the dot lattice, the
smaller copies and the check of where the second settling warp puts the border.
(Where that finds nothing, the live camera takes a closer look: below.)
Measured on the app photographs at the live scale, a frame with a quad and
no grid takes 68 ms in the middle and 218 at its worst the quick way,
against 53 and 192 before this change and 120 and 794 with everything on;
the live path still finds more grids than before (1008 of 1398 against 986),
and the photograph finds 1056. `node corpus/detect_benchmark.cjs --live`
measures both ways on the same 640-pixel drawing of each corpus image.

### A closer look

A page that the quick way misses at 640 pixels is usually missed again on the
next frames, however long the camera is held over it. So where the usual looks
have found no grid for a second and a half, closer ones come in between
(`web/live-camera.js` `locate()`): at most 960 pixels, and everything but the
smaller copies (`copies: false`). What they find by its lines counts only at the
size that the controls hold, or 9 x 9; a lattice of dots counts at any size, if it
is whole (above). How the two take turns is in [LIVE_CAMERA.md](LIVE_CAMERA.md).

Measured on 2,456 images of ten sets (2026-12-25, the Slitherlinks again on
2026-12-26 with their digits told from their dots; both looks as the camera takes
them, in Node, on pictures made smaller by Pillow, bilinear; found means a
confidence of 0.8, as the camera asks):

| set | images | the usual look finds | the closer look adds |
|---|---:|---:|---:|
| lexski-mixed | 1,398 | 1,017 | 115 |
| rozet-handwritten, newspaper | 409 | 361 | 33 |
| wichtounet-solved, solved-extra, originals | 251 | 193 | 12 |
| wichtounet-newspaper | 203 | 193 | 1 |
| kuleuven-assistant | 83 | 38 | 1 |
| janko-slitherlink | 111 | 0 | 106 |
| one Futoshiki from a newspaper | 1 | 0 | 0 |
| all | 2,456 | 1,802 | 268 |

All 268 have the right size. (The Slitherlink pictures end close to their lattice,
most within a cell. Were they camera frames, 66 of the 106 would have to be held a
little farther off.) Where the true corners are on record (204 of them),
the worst corner is off by 0.2 % of the grid's side in the middle, 1.1 % for the
worst tenth and 3.6 % at most. 14 finds by lines and of another size, such as 3 x 3
or 8 x 9, were all wrong, hence the rule. On 512 pages that the usual look finds, the closer
one finds the grid too, on every one, with the right size and place on 493 (the
usual look on 491). In 81 photographs of everyday scenes neither saw a grid.

Its processor time, on the machine used (the usual look takes 63 ms in the
middle on the everyday scenes):

| a closer look at | middle | slowest tenth | most |
|---|---:|---:|---:|
| 654 pages that the usual look misses | 109 ms | 265 ms | 610 ms |
| 81 everyday scenes | 156 ms | 360 ms | 719 ms |

Other second looks were tried on the 278 missed pages with originals of 960 pixels
or more, where this one finds 107. A wider ink window (51 or 75 pixels) at 640,
three quarters or half of the size, and the quick way at 960 or (on the 174 pages
that have as many) 1,280 pixels find 10 to 64 each, and all together 17 that this
one misses, two of them wrong. A closer look at 1,280 pixels does find more: 77 of
those 174, against 68, one of them with a corner 5.5 % off. It takes a ninth more
time, and 1.8 times the pixels are read back from the frame, so the camera stays
at 960.

Twenty of the added Sudokus were held in front of the whole pipeline (Chromium, a
canvas stream that sways by a pixel, real recognition). The grid of 17 was found, 1
to 5 s after the camera opened, and read, with 712 of 866 printed clues right. Of
the cells read wrong, 231 were marked for review and 5 were not, four of them on
one page; read as still photographs, the same twenty have 4 such. None went on to
its solution in the half minute after its first reading: on pages this poor some
clues stay marked. Of the first ten, the camera without closer looks read three
within two and a half minutes each, the one with them nine.

## Measured

Good detections (grid found, right size, corners within 3% of the diagonal)
per corpus set, before and after the change, at 640 pixels (the live camera's
size) through the still photograph's path, `findGrid`'s default
(`thorough`), which `corpus/detect_benchmark.cjs` runs. The live camera's usual
look has `thorough: false`, without the photograph's extra readings (see
"A live frame and a photograph"), so it finds fewer grids; with no dot lattice
it finds no Slitherlink render. The benchmark's `--live` measures both of the live
camera's looks as well. With their digits told from their dots (2026-12-26, not in
the table) the photograph's path finds 106 of the 111 Slitherlink renders at 640
pixels, where it found 85, and 103 at 1600, where it found 92; no other picture of
the corpus changes, at any of the three looks.

| Set | Original | Line stage | + outline stage | + black cells, skew, settling | + widening, edge map, phase | + polarity, candidates, runs, dots | + pitch refinement, three mechanisms removed |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| newspaper photographs (wichtounet) | 109 / 202 | 177 / 202 | 178 / 202 | 187 / 202 | 191 / 202 | 191 / 202 | 191 / 202 |
| book, app and screen photographs (Lexski) | 500 / 1398 | 912 / 1398 | 917 / 1398 | 957 / 1398 | 986 / 1398 | 1054 / 1398 | 1061 / 1398 |
| Kakuro renders (janko) | 0 / 111 | 0 / 111 | 0 / 111 | 0 / 111 | 106 / 111 | 107 / 111 | 105 / 111 |
| Slitherlink renders (janko) | 0 / 111 | 0 / 111 | 0 / 111 | 0 / 111 | 0 / 111 | 85 / 111 | 85 / 111 |
| KenKen renders (janko) | 1 / 120 | 87 / 120 | 120 / 120 | 120 / 120 | 120 / 120 | 120 / 120 | 120 / 120 |
| Killer renders (janko sum puzzles, generated) | 0 / 240 | 177 / 240 | 238 / 240 | 238 / 240 | 238 / 240 | 239 / 240 | 239 / 240 |
| Str8ts renders (janko) | 65 / 120 | 74 / 120 | 107 / 120 | 120 / 120 | 120 / 120 | 120 / 120 | 120 / 120 |
| Sudoku, Latin, Numbrix, Hidato, Futoshiki renders | ~88 / 120 each | ~88 / 120 each | 116–119 / 120 each | 116–119 / 120 each | 116–119 / 120 each | 119–120 / 120 each | 119–120 / 120 each |

The line stage lost fourteen images the original accepted, all with one axis
found and the other not; the outline stage lost one more; the last step lost
ten book and app photographs against fifty gained. The first two changes cost
no time; the settling step raised the median from about 20 to 25–40 ms per
frame at 640 pixels, since a quad whose corners move by more than one percent
is confirmed on a second warp. The last step costs nothing on a grid whose
plain extreme points already carry a lattice; a grid that needs the second
reading (every Kakuro, a quad pulled off by a blob) takes about twice as
long, 80 ms per frame at 640 pixels for Kakuro against 26-41 ms for the other sets, one to nine milliseconds more than before for the widening walk and the second settle where it applies.
The polarity pass, the extra candidates, the continuous-run profile and the
dot lattice all run only when the readings before them find nothing, so a
frame that carries a grid costs the same as before; a grid that reaches the last of them costs about twice what it did, and one that never resolves about three times, all of it inside the one-shot photograph path.

### Measured and removed

Three mechanisms were taken out after a tagged run of the corpus showed
which of them decided each result, and a run with each disabled showed what
it was worth. The whole totals are 3013 images; "wrong" counts grids
reported with confidence but at the wrong size or place.

| Detector | Good | Wrong |
| --- | ---: | ---: |
| with all three | 2627 | 61 |
| without the whole-grid-over-inner ring rule | 2627 | 61 |
| without the fragment fallback | 2629 | 57 |
| without the edge map | 2628 | 47 |
| without all three | 2630 | 43 |

The edge map (a lattice read from black/white boundaries when the ink
profile found none) decided 42 results and was wrong in 19 of them; once
bands met the lattice with their edges and the pitch was refined, the ink
profile read Kakuro on its own, and the edge map was left inventing sizes on
app photographs. Two Kakuro renders are lost with it. The fragment fallback
(widening the largest pieces when no component is a grid-sized quad) fired
six times and was wrong four. The ring rule (the whole grid winning over a
contained sub-grid when the ring between them is inky) decided one image,
which reads the same without it. A frame with a quad and no grid, the case
the live camera sees most, costs about half of what it did, since the edge
map was a second full line stage on every failed estimate.

## Known gaps

- **Kakuro** (black cells everywhere) was not found until the widening and
  the lattice's phase and bands, and **Slitherlink** (dots, no lines) not
  until the dot lattice: the adaptive ink mask marks only pixels darker than their
  surroundings, so the inside of a black cell is never ink, and a white clue
  diagonal cuts a black corner cell off its own outline. Adding absolute
  black to the outline mask was tried first and rejected: it gained three
  Kakuro images and lost five elsewhere, because dark regions of real
  photographs pull the corners. Kakuro now reads 105 of 111 renders; the six
  left are photo variants where a shadow or the paper's edge wins the outline
  or a black column is read one cell short.
- A rendered photograph whose paper margin equals the cell pitch reads as a
  grid one cell larger all round when the page's edge is dark: the extra
  lattice positions are held by the edge, the ring between is empty paper,
  and nothing distinguishes it from an empty border row. One Numbrix render
  in 120 is lost to it.
- Screens with a light-on-dark theme are read inverted now; the app
  photographs still lost are boards whose grid touches a UI row at exactly
  one cell's distance (read one row too tall), photographs at a steep angle
  or with glare, and grids drawn on lined or squared paper whose ruling
  merges with the grid.
- A band or a line printed beside the border still frames a still photograph's
  quad on it when the second settling warp scores it stronger than the border
  too, or does not run: the settling check acts only when the second warp sees
  the border where the first did not. On 1,056 synthetic boards with a
  halftone band, a solid rule or a double rule 3 to 18 pixels beside one side
  of the border, with or without a blot at a corner, the check moves 54 quads
  onto the border (48 beside bands, 6 beside double rules, none beside a solid
  rule) and leaves 424 on the neighbour (460 before it). On 280 of these both
  warps merge the neighbour into the border alike; on the other 144 the first
  warp moves the outline's quad by no more than 1% of the diagonal, so no
  second warp runs, and the quad stays a tenth to a sixth of a cell outside
  the border. image1024 itself is near that edge: of 25 sub-pixel shifts and small
  rescales of its preview, 6 still frame the band (16 before the check), and
  on its old 960-pixel preview the band is the stronger line in both warps
  (0.992 against 0.977, then 0.943 against 0.911). Taking the cluster member
  that best fits the lattice rather than the strongest would reach these too;
  prototyped, it changed 55 detections (15 closer to the target corners, 6
  farther), and it reaches the live camera and `prepareScan`'s lattice, so it
  is left for a change of its own.
- `corpus/detect_benchmark.cjs` reproduces the measurement over every corpus
  image with corner ground truth, at 640 and 1600 pixels through the still
  photograph's path, in a few minutes; it is a measurement, not a gate, and
  with `--live` it also measures the live camera's two looks: `thorough: false`
  at 640 pixels, and `copies: false` at 960.
  `web/tests/grid-lines.test.js` pins each rule above
  on synthetic warps, and `web/tests/grid-size-range.test.js` checks the
  lattice stage and complete detection for every size from 3 to 25 at three
  stroke widths, plus rectangular grids both ways, because pixel-rounded gaps
  once lost rows from 24- and 25-cell warps. Sizes 1 and 2 stay outside
  automatic lattice inference.
