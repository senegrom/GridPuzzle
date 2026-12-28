# GridPuzzle phone scanner

The `master` branch provides an installable, camera-first static web app at:

https://senegrom.github.io/GridPuzzle/

Recognition and the solver ([blood/](../blood/README.md)) run on-device. Photographs are not uploaded to a recognition service or remote solver. The scanner is integrated into `master`; only `master` publishes the tested Pages app.

## Build and deploy

Requirements: Node.js 22+, and network access while `npm ci` fetches the pinned browser packages. The last line serves the site at http://localhost:8000, with the web server of the browser suites.

```sh
node --test --test-timeout=60000 web/tests/*.test.js tests/*.test.mjs
npm ci --ignore-scripts
node scripts/build_web.cjs
node -e 'require("child_process").spawn("node", require("./scripts/watch.cjs").staticServer(8000, "_site"), { stdio: "inherit" })'
```

Camera permissions require localhost or HTTPS. The existing `Build and deploy phone scanner` workflow is the single expensive deployment gate: it builds `_site`, runs the browser unit tests (on pushes and manual runs; on pull requests `Browser branch tests` runs them), packs that build as the Pages artifact, executes the real Chromium/mobile-WebKit solver and OCR acceptance suites on it (including the real-newspaper fixtures), and, on master, deploys the packed artifact once every suite has passed, through the repository's `github-pages` environment. It publishes only a changed app, since every publication asks each installed app to update: a build whose content digest is the one online is tested and not published, unless the run was started by hand. And it never publishes an older commit: re-running an old run stops there once a newer commit has reached master. The solver's own tests run in the separate `CI` workflow, which the deployment does not wait for.

The app is a multi-file static site, not a server. The solver, OCR, English training data and icons are self-hosted. The build ships `blood/solver.wasm` as it is in the repository; `blood/web.blood` says how that file is built, and CI builds it again on Linux and compares. The npm packages come from `npm ci`, which checks each against its SHA-512 in `package-lock.json`, and the build ships only the LSTM Tesseract cores the bundled model uses. `build-info.json` records the exact source commit, the content digest (of the build script and every shipped file but this one and `assets.json`, which that script writes last, with the build id taken out) and package integrity metadata; `assets.json` records SHA-256 digests.

## Features

- Rear-facing live camera with automatic stable-frame recognition and a solution preview on the same screen. Green values are recognised, yellow values are uncertain, red question marks are unknown, and blue values are solved entries. The shutter saves the exact annotated picture; it is never pressed automatically.
- Photo-library import and a native camera-file fallback for denied/unavailable live camera access.
- Four draggable crop corners, rotation, projective straightening, automatic continuous-grid size detection, explicit dimensions and puzzle-type selection.
- Local printed-clue OCR with confidence/review flags and guided **Review highlighted clues → Save & next** (or **Clear**). It needs iOS 16.4 or newer (Safari 16.4 on a Mac); before that the page says so, and puzzles can still be typed in and solved.
- **Restart live scanning** when grid tracking has failed three times in a row; the shutter keeps working meanwhile.
- All twelve solver families: Sudoku, Killer Sudoku, Futoshiki, KenKen, Latin square, diagonal Latin square, pandiagonal Latin square, Hidato, Numbrix, Kakuro, Slitherlink and Str8ts.
- Str8ts support includes solid black street separators and numbered black cells. Numbered black cells constrain row/column uniqueness but do not join a street.
- Editors for values/blocked or black cells, cages, inequalities and Kakuro directional clues, plus undo and validated JSON import/export.
- **Play mode** (Editing → Play): enter your own answers in blank cells, see clashes with rows, columns, boxes and printed clues, check answers privately, and take one-cell hints. Check, Hint and automatic completion checking require confirmation of unreviewed scans; confirming resumes only the action that asked, Back and Escape leave warnings and answers untouched, and replacing the board cancels a pending confirmation. Per-cell verdicts and hints require a completed unique solution, which only a finished search supplies; ambiguous puzzles keep your answers unchanged instead of comparing them with an arbitrary completion, and Reveal stays available to inspect multiple solutions. Play hides photo overlays that show the full solution and disables photo view, photo export and alternative-solution controls until you leave it. A still photograph that reads clearly while Editing is set to Play is not solved automatically: the status says so, and **Reveal solution** shows the solution and ends Play. The live camera shows no solution there either: it only reads, its shutter keeps the reading with the picture, and **Review captured clues** takes it to the board, still in Play (unless it is a Slitherlink, which cannot be played). Answers persist with the puzzle; the checking solution is never stored.
- The solver loads in the background whenever a puzzle comes onto the board (an example, a new blank or resized grid, an imported file or applied puzzle data, or a reading from a photograph or the camera), so Solve, Check and Hint then respond without a first-load wait. The board the page opens with (the one saved from last time, or the blank one of a first visit) does not start it. There it loads at the first Solve, Check or Hint, at the automatic check when the last blank cell is filled in Play, or when the live camera opens with automatic solving ticked and Editing not set to Play: the camera's previews load it, and closing the camera hands it to the page. It stays loaded while the camera is open with Editing set to Play, so the first Check or Hint after the camera does not wait for it again.
- Two workers for each photograph: one finds and straightens the grid, the other recognizes the text. The second starts once the search for the grid has ended, so that a Read does not wait for it, and both stay for every further Read. A new photograph starts new ones: kept, they would find its grid 0.1 seconds sooner, but with photographs of 48 megapixels the page then needed 110 MB more at its highest (Safari's engine on a PC, December 2026). They end with a task that is stopped while it runs, with a new board, when the live camera opens, which has workers of its own, on an app switch while nothing runs, and when the page is left.
- A strict data boundary and a solver for all twelve families in a cancellable worker: one WebAssembly file of 880 KB that imports nothing and needs neither SIMD nor threads. It stops at two solutions, which is enough to tell no, one and several apart. The worker checks every solution against the puzzle's rules (`solution-check.js`, which shares nothing with the solver) before the page shows it.
- Clean-board and captured-photo overlays, including Slitherlink edges, plus PNG overlay export.
- Local puzzle/settings persistence, safe with several tabs open (see "Several open tabs"). Recognition uncertainty is persisted atomically. Only an explicit live-camera shutter press saves a photograph: one annotated PNG is retained locally, with download and delete controls. Imported photos, uncaptured frames and editor solver results are not stored.
- Installable PWA icons, hash-verified offline preparation and a request for persistent browser storage. A banner at the top of the page announces a ready update; nothing reloads until the user chooses to.
- The app on an iPhone's Home Screen has files and a puzzle of its own, apart from Safari's, so it needs its own **Download for offline use**. What it saves (pictures, backups, diagnostic reports) goes to the share sheet, where a download would put a page of iOS's in place of the app.

## Camera preferences and accessibility

**Solve clear, unambiguous scans automatically** applies to both still-photo
recognition and live previews. Switching it off preserves OCR but cancels any
pending live solve, so the live view does not freeze; a view already frozen
keeps its solution until Clear. Switching it on can use the same
verified reading; a late response from an earlier solve cannot reappear. A
still photograph the scanner read upside down (turned half a turn, see
[SCAN_INPUT.md](SCAN_INPUT.md)) is never clear: its reading waits for review
with a note asking to check the clues against the photograph. Nor is a still
photograph solved automatically while Editing is set to Play, since the solve
would show the solution and end Play: a clear reading waits on the board, and
the status says why and names **Reveal solution**. The live camera's previews
solve nothing while Editing is set to Play either, though the box is ticked:
the camera only reads, as with the box unticked, so its view does not freeze,
and its help line says "Not solved automatically while Editing is set to Play;
capture to review or play." Setting Editing to Clues brings the previews back.

**Wait up to 3 s for clearer clues before freezing**, below it and off by
default, applies to the live camera's frozen solution. Off, a solved reading
freezes on the first fresh verified frame, yellow clues and all; on, a yellow
clue that an automatic retry could still read keeps the view live for up to
three seconds while the help line asks to hold the grid steady. Either way the
freeze waits for a frame at most half a second old, for at most three
seconds, with the same request to hold the grid steady. Like the other
scanner settings, it is saved in this browser. The camera reads it at every
freeze decision, so a change applies to the reading on screen and starts
nothing over ([LIVE_CAMERA.md](LIVE_CAMERA.md)).

The full-screen camera is modal: background controls are inert, Tab and
Shift+Tab remain inside it, and closing it restores the background state and
gives the focus back to what had it, or to **Scan with camera** where nothing
had, as after a tap in Safari.

A cell of the board is a button whose name says what is drawn there: its value,
a cage's size and number on the cage's first cell, the signs to its neighbours,
the lines of a solved Slitherlink around it, and whether it is to be checked or
clashes.

Kakuro Play feedback checks run duplicates and reachable sum bounds. Killer
cages enforce distinct values and sum bounds; KenKen checks sum/product bounds
and two-cell subtraction/division compatibility. These are necessary local
conditions, not proof of correctness. The solver remains responsible
for full checking and unique solutions.

## Recognition trust model

Automatic recognition is a proposal, not proof. A faint or cropped clue can look like an intentionally blank cell, so an **automatically identified puzzle type always requires one rules confirmation**, including boxed Sudoku. Structural families such as Str8ts remain review-gated. An explicitly selected type represents a separate user decision, but uncertainty flags still block silent trust of suspect readings.

A reading holds only what its type looks for: a Sudoku's has no cages, signs or sums, and no number above its size. So while the photograph that the board was read from is still there, the button under the type list reads it again as the type chosen there ("Read the photo again as KenKen", or "… with Automatic detection"), and Undo brings the board before back. "Use … for the current board", which only renames it, stays where that loses nothing: between Sudoku and the Latin squares, between Hidato and Numbrix, from Automatic detection's Hidato to Str8ts, whose black digits it kept, where there is no such photograph, and for clues typed after a reading that found none. A rename that is refused names the way out.

A type set by hand is doubted when the page speaks for another one (`misfit` in `model.js`): a plain Sudoku photographed with yesterday's Killer Sudoku still in the list, or a Sudoku's boxes under a Latin square. The status then says "This does not look like a Killer Sudoku, the puzzle type that is set.", with one button that sets the list back and reads the photograph again with Automatic detection. Such a reading waits for review and is never solved by itself, before the camera neither. It takes at least three digits read in the cells, and under a cage type one in ten cells with a digit and fewer than three cages with a number: a KenKen or Killer Sudoku has hardly a digit in a cell, and Automatic detection seldom names these two, so nothing is said of one whose clues were too small to read. The same button stands beside a refusal because the type cannot have the grid's size, and where no clue was found under a type set by hand (but for a cage type, whose numbers were then too small to read). A board without a single clue is not called read: the status says that the grid was found and no clue could be read, and names a cage puzzle where the page shows thick and thin borders and not one mark in a cell.

A unique solution verifies only the transcribed rules and clues. It does not prove the photograph was read correctly. The live camera shows a solution only on a frozen view: the frame the solution was verified on, labelled PREVIEW, stays until Clear. Unread printed marks, inconsistent clues and nonunique results block blue entries. Captured readings transferred to the editor retain their uncertainty and still require the normal rules confirmation.

Newsprint handling now uses solid-cell statistics to distinguish true black separators from gray Sudoku shading, connected-component cleanup to suppress paper/halftone specks, and local per-digit Otsu binarization before the bounded Tesseract atlas call. When a scan has at most 150 numeric crops, every single-glyph digit is then re-read on its own, once from its binary crop and once from its grayscale crop, and the three readings vote: unanimity clears the review flag even at low individual scores, any disagreement keeps it. The two user-provided newspaper crops are retained under `Examples/BrowserScanner/Newspaper/` and are not shipped in the PWA bundle.

The measured results on those crops and on the generated fixtures are in [TESTING.md](TESTING.md); current measurements are retained in the workflow reports.

Cage boundaries/targets, inequalities, Kakuro directions and path-puzzle identification remain experimental and require review. A digit read in a cell of a KenKen or Killer Sudoku puzzle is always highlighted for digit review, however clearly it was read: such puzzles rarely print digits in their cells, and part of a cage's clue can read as one. Handwriting, alphabetic large-grid clues, arbitrary publisher layouts and invisible variant rules are not promised: a Kakuro is read with white numbers on black cells or dark ones on light grey, but not with its numbers in white circles or tags. Digits filled in by hand, where they are read, count as printed clues: the note says so where a reading fills more than 45 % of the cells, as few printed puzzles do, and so does the line after a photographed puzzle turned out to have no solution.

On the board a cell in doubt is yellow and a cell in a clash pink; a black cell is gold or red instead, and black again once it is checked and its sum fits. A plain black cell, with nothing read or missing in it, is not on the list; a note asks to compare the pattern. On a page with light grey cells a plain one is, where its shade is not clear, and its window shows it between its neighbours. The note below the board names the first three sums or cage numbers that do not fit their cells, and counts those that are missing. A Kakuro typed by hand shows no clash before every run has its sum. Empty cells beside a sum that does not fit show the clash, but it does not put them on the list of clues to check: nothing is printed in them.

No automated suite is a physical-device test. VoiceOver and physical usability, autofocus and exposure, installed-mode camera behaviour, storage eviction, airplane-mode use, decoder memory and phone speed still require hardware testing, and generated fixtures are regression baselines, not substitutes for it.

Digit cleanup retains neighbouring glyphs in multi-digit numbers and preserves ink in pure black-and-white scans. Invalid Str8ts values become highlighted blanks for correction, and an unread or invalid Kakuro sum shows `?` in its corner. An incompatible cage reading leaves its cells uncovered; missing or ambiguous targets remain unset and show `?` too. These incomplete structures are editable, and Solve requires their correction rather than accepting an invented operator or target.

The documents beside this one:

- [LIVE_CAMERA.md](LIVE_CAMERA.md): the live camera: colours, saved pictures, identity through motion, tracking tiers and costs, changed-print checks, recovery and its tests.
- [GRID_DETECTION.md](GRID_DETECTION.md): how the grid is found in a frame, measured on the puzzle corpus.
- [OCR_QUALITY.md](OCR_QUALITY.md): how printed clues are read and recovered, with the measured improvements and acceptance suites.
- [SCAN_INPUT.md](SCAN_INPUT.md): original-detail crops of still photographs, the clue-focused frame quality score and local cell-boundary refinement.
- [TESTING.md](TESTING.md): the test method, every suite and the corpus benchmarks.

## On a phone's screen

Every tap is answered where the user can read it. The message stays at the top
of a screen up to 760 px wide while its card is there (not in a window lower or
narrower than 300 px, such as a page zoomed in a lot, nor under the Cages tool on
a screen up to 600 px high, where the tool says itself what saving does); on a
wider one, such as a newer phone on its side, the page goes to it. A chosen or a turned photograph,
the end of a Read, a reviewed capture, Hide photo and Adjust scan bring the
message to the top; a new board (an example, a blank one, an import, a new
layout) and **Use … for the current board** bring "Your puzzle", with Undo
beside it, or on a screen up to 480 px high the message, so that the board can be
seen below it. An error, a refused camera, the beginning of a Read, the end of Find
grid, Solve, Check and Stop move the page only as far as the message needs, and so
does another open tab's change to a board that is in view; an
answer entered in Play, a hint and the progress of a task move nothing. With the
Cages and Inequalities tools the board keeps its place on the screen from tap to
tap, though the lines above it become more or fewer. The
page glides, and jumps where the system asks for less motion: `into-view.js` is
the only module that scrolls. What the keyboard reaches comes out from under the
message. On a screen up to 480 px high the message runs on in one paragraph,
which saves lines.

A tap on the logo goes to the top of the page and loads nothing anew, so that the
photograph, the solution and Undo stay.

The second tap of a double tap does not press what the first one has put under
the finger (`double-tap.js`): Read puzzle stands where Adjust scan was, and a
Read replaces the clues corrected by hand.

The crop editor is at least as tall as a phone's screen, and its own bar keeps **Read
puzzle**, the one dark button, at the foot of it under a photograph of any
height. The board's buttons act on the puzzle from before the photograph, so
they are away while the crop editor is open; only Stop stands beside Read puzzle
while a task runs. A finger on the photograph scrolls the page, and two zoom it;
a single one that starts on a corner's handle, within 28 CSS pixels of its
middle, moves that corner by its own way. A mouse takes the nearest corner
within 15% of the photograph's
width, which comes to it; the keys 1 to 4 choose a corner for the arrow keys.
Where no grid is found the editor names the size that the puzzle will be read
with, and follows what is typed into Rows and Columns; **Apply layout to board**
then leads back to the photograph instead of closing it.

## Photo imports and retained readings

JPEG, PNG, WebP and HEIC dimensions are checked before decoding. WebP lossy,
lossless and extended headers are supported. Unrecognized or incomplete
headers are rejected with an export-to-JPEG/PNG/WebP message rather than
using compressed byte count as a decoded-pixel budget. A HEIC, the iPhone's
own format, reaches the app on an iPhone when it is picked through Choose
File (the Files app); picked from the Photo Library it arrives as a JPEG. A
desktop browser can be handed one too. Safari 17 and later decode it, on a
Mac as on an iPhone; elsewhere it is refused with a message that names HEIC
and points to the Photo Library or an export as JPEG, PNG or WebP. The app
requests resized bitmaps when available (from Safari before 17.2, which
refuses the `from-image` orientation option, without that option; see
[SCAN_INPUT.md](SCAN_INPUT.md)), refuses images over 120 megapixels, and
refuses full-image fallback over 24 megapixels. Decoder-internal memory
use is browser-dependent.

A numbered black-cell reading that cannot be represented by a proposed
Hidato/Kakuro type remains highlighted and is retained in editor/session
metadata, separately from puzzle JSON. Choosing Str8ts restores compatible
numbered clues. Saving that cell explicitly or confirming the transcription
clears the pending evidence; Undo restores it with the prior edit. Where a
transcription that was confirmed has no solution, or more than one, everything
the confirmation cleared comes back, the highlighted clues and the notes: one
of those clues is probably wrong or missing.
Find grid preserves puzzle edit history and does not discard the old crop
or mapping on failure or cancellation. A new photograph and Rotate preserve that
history too. While a photograph is in the crop editor, or a capture, Undo changes
the board alone: the crop and the size controls stay as they are (undoing a Read
that turned the crop turns it back). Like any edit it
stops a grid search or a Read that is running, and says so. A new or rotated photograph is shown at
once on the crop the detector proposes when it finds no grid (8% in from each
edge), unconfirmed, until detection answers; if detection fails or is stopped,
that crop stays, its handles can be moved, and a Read through it highlights
every cell. Read puzzle tapped while the grid is still being found on that
crop therefore waits for the detection instead of stopping it: the status says
"Still finding the grid…" over "The puzzle is read as soon as the grid is
found.", which stays while the Read waits, with the elapsed time after it
(while a task runs, its elapsed time replaces every other status's second
line), Stop stays available, and the Read starts when the detection ends,
exactly as a Read tapped then would: through the corners found (every cell
highlighted if the detection was unsure of them), or through that crop, every
cell highlighted, if it found no grid or failed. Stop, a new photograph or
capture, Rotate, a moved corner, an edit or another task, or Hide photo (which
lets the detection go on) drops the waiting Read, and the status stops
promising it: a stop or task with a status of its own shows that one; one
without (a corner moved or touched, a Play cell, a change of editing tool, or
a puzzle file chosen, while it is read) leaves "Stopped." over "Read puzzle
reads the crop as it is.", since a Read then reads the crop as it stands, at
once; and Hide photo puts back the detection's own "Finding the grid…". Where
nothing runs, Hide photo on a photograph that nobody has read says that the
board is the one from before and that Adjust scan brings the photo back. A
second tap on Read puzzle adds nothing. Find grid makes a Read wait the same way while the
crop is still that untouched crop (no detection has answered for it and no
corner has moved); on a crop that a detection, a capture or the user set, a
Read during Find grid stops it and reads that crop.
A photograph chosen from a file, from the photo library or with the phone's
camera app, is first opened (read, checked and decoded) as a task of its own:
the status says "Opening the photo…", then the elapsed time, Stop stops it,
and Solve, Check and Hint are unavailable meanwhile. Until it has opened, the
crop editor still shows the photograph before it, and nothing tapped acts on
that one: Read puzzle is answered with "Still opening the photo…" over "The
puzzle is read as soon as the grid is found.", kept like the answer above, and
is the Read tapped as soon as the new photograph has opened, so it then waits
for its grid; Find grid, Rotate and the corner handles are answered with
"Still opening the photo…" over "The crop editor switches to it as soon as it
is open." (or with the Read's answer while a Read waits), kept the same way,
and change nothing; Hide photo drops a waiting Read, and the photograph still
opens in the crop editor. Whatever stops the opening drops the photograph,
and the status says so: a stop without a status of its own (a Play cell, a
change of editing tool, or a puzzle file chosen, while it is read) leaves
"Stopped." over "The new photo was not opened.", also in place of a line set
meanwhile, such as the answer to a Play tap on a clue cell; one with its own
(Stop, an edit, Undo, a cell opened for editing or selected for a cage or an
inequality) keeps its first line, with "The new photo was not opened." under it
or after its own second line. A newer choice of picture or board (the camera,
another photograph, a new board or puzzle file once read) shows its own status
alone. A photograph that cannot be opened says why. A capture handed to the crop editor and the photograph
Rotate makes need no decoding, so their grid is searched from the tap itself.
Read puzzle also
stages its candidate: failed/cancelled reads of an unchanged crop preserve the
accepted solution, photo mapping, Play cache and undo history. Any other new
Read click cancels earlier work even when the new dimensions, boxes or crop
fail validation. A task that is stopped says what that leaves undone ("The photo
was not read.", "The puzzle was not solved."), also where nothing with a status
of its own stopped it (a corner touched, a Play cell, a change of editing tool):
"Stopped." then takes the place of its last line. Actual crop or photograph
changes still invalidate incompatible mappings.

Box height and Box width describe the printed Sudoku as it stands upright,
whichever way the photograph lies (see [SCAN_INPUT.md](SCAN_INPUT.md)). When
they do not fit the grid detection finds, or the number of rows typed, they take
the size's usual boxes (boxes typed after the rows stay); where the size allows
other boxes too (6, 8, 12 or 16, say, but not 4, 9 and 25, nor a prime like 7,
which has no boxes but its rows), readings with these suggested boxes, a live
capture's included, say so in a note and wait for review until the user confirms
one (Solve, Check or Hint) or sets other boxes. A digit read twice inside one of
the chosen boxes is always highlighted for review.

## Several open tabs

All tabs of the app share the one saved session. Each writes it whole at every
change, and a phone drops and reloads a tab out of sight when it likes. So a tab
looks at it (`open-tabs.js`) before it changes its board, when another tab has
saved something, when it comes into view, when a task of its own ends and after
every tap, but not by itself under a running task, an open window or the camera.

- The same board: the stored version is the newer one, and the tab shows it, with
  its answers, hints, marks and corrected clues. A board has a number in the session
  that it keeps while its clues are corrected; the same puzzle loaded or read once
  more is another board.
- Another board: the tab keeps its own, also when it is loaded anew, from a copy in
  `sessionStorage`.

The status says so, and Undo has the other version: the two change places, so that
a tap too many loses neither. Back in place, Undo goes on with the tab's own steps;
only the newest of several other boards comes before them. That one stays with the
tab, also once thirty steps have pushed it out of Undo: loaded anew, the tab has it
behind Undo again, and says so until somebody has looked at it and come back.

A solver's answer to clues that another tab has corrected meanwhile is dropped. What
the browser refuses to save for all tabs stays this tab's own.

What can still be lost is what one tab alone had when that is closed, and what stands
only behind Undo when a tab is loaded anew, except for the last other board. With
three tabs and two boards, a tab that was behind can also save its older version of a
board over the newer one of another tab, which then has that behind Undo.

## Session backups and imported definitions

**Export session backup** writes a versioned `gridpuzzle-backup` envelope around
our strict puzzle definition and saved review/Play state. It includes separate
cell and cage warnings, pending black-cell evidence, notes, answers, hint marks
and the editing mode. Photographs, computed solutions and undo history are not
included. The importer validates the complete envelope before replacing the
current session; an unsupported version or invalid metadata changes nothing.

**Export puzzle definition only** is for interchange, not an unfinished-session
backup. It is unavailable while scan review is outstanding. Older puzzle-only
files remain importable, but explicitly require clue/rule confirmation because
they carry no record of review or Play progress. The underlying solver schema
is unchanged.

A selected JSON file or an applied JSON draft supersedes older pending reads,
also when the newer input then fails size, syntax or shape validation;
cancelling the file picker supersedes nothing.

## Data contract

```json
{
  "version": 1,
  "type": "str8ts",
  "rows": 4,
  "cols": 4,
  "cells": [2, null, "#", 1, 3, 4, 1, 2, 4, 1, 2, 3, 1, 2, 3, 4],
  "black": [2],
  "cages": [],
  "inequalities": [],
  "clues": []
}
```

Cells are zero-based row-major. `null` is blank; `"#"` is a blocked/blank-black cell where the family supports it; Slitherlink `0` is a real face clue. Str8ts uses `black` as a distinct list of black-cell indices; an index in `black` may contain either `"#"` or an integer printed on that black cell. Cages use `{ "cells": [0,1], "target": 3, "op": "+" }`; inequalities use `{ "less": 0, "greater": 1 }`; a Kakuro clue on a blocked cell can use `{ "cell": 0, "across": 16, "down": 23 }`.

Omitting a cage operator defaults to `+`; explicit `null` is invalid in the app and in the solver.

The browser rejects malformed dimensions, boxes, Str8ts black metadata (explicitly malformed metadata is rejected, not normalized to an empty list), overlapping/disconnected cages, invalid cage arity/operators, nonadjacent inequalities and empty Kakuro clue objects before they can become solve requests. Incomplete cage coverage, missing OCR targets, fully blocked Str8ts and Hidato drafts and duplicate Hidato and Numbrix clues remain editable states, but **Solve** performs a solve-ready check before the solver starts; numbered black cells do not count as Str8ts white cells. Browser editability and solve-readiness are separate contracts, checked against the solver on shared fixtures (`web/tests/fixtures/payloads.json`). The solver checks every puzzle once more and has the last word.

The limit of 25×25 belongs to this data and is a phone resource policy, not a limit of the solver. Str8ts itself is limited to square 2×2 through 9×9 boards. A deadline/cancellation means unfinished, never unsatisfiable or unique.

The deadlines that stop a stuck task (a Read's 120 seconds, an OCR job's and OCR loading's 90, image processing's and the solver's load's 180, an offline download's five minutes without progress) count only the time the page is visible (`visible-time.js`). iOS suspends a hidden page, its workers included, while the clock those deadlines ran on goes on, so a Read left running through an app switch or the lock screen used to fail on return with a message that blamed the photo or the connection; now they stop while the page is hidden and go on with the time they had left. A desktop browser keeps working in a hidden tab, where a stuck task is now stopped only once the page is visible again. The **Search limit** is the user's budget on the clock and keeps running while the page is hidden.

## Offline behaviour

Offline requests are scoped to `/GridPuzzle/`. Root navigation maps to cached `index.html` even when a bookmark/share URL includes query parameters. Runtime assets live in one content-addressed cache keyed by SHA-256, and each build's asset list is stored separately, so an update reuses unchanged verified bytes instead of downloading the whole Tesseract bundle again. Every downloaded asset is digest-verified before it is stored. One copy is outside of this: Tesseract.js keeps the unpacked language model in IndexedDB (`./eng.traineddata` in `keyval-store`) and takes it from there before it asks for the file. No update replaces that copy, so a build with another model has to give it another name (`cachePath` in `ocr-host-worker.js`).

OCR dependencies use build-specific `vendor/<build>/` URLs, and each app starts
a build-specific solver worker, which loads that build's solver. Service-worker
installation prepares the **complete solver** before activation, even before an
explicit offline download. Identical bytes are reused from the shared digest
cache, so later application-only updates do not download the solver again. The
offline button still prepares and verifies the remaining assets, including OCR
data.

Activation retains the complete manifests and cached dependency sets of live
outgoing tabs/workers, not just their solvers. That includes tabs of a build
before the WebAssembly solver, which ran Python (`solver.<build>.zip` and
`vendor/<build>/pyodide/`). Runtime URLs carry their build; an old tab's
unversioned requests (its lazy module imports, and those of a worker it starts
later, which joins the tab's owners) are routed through its retained
manifest, and missing bytes can be fetched from a new URL only when the
recorded digest is identical. Retention owners survive service-worker restarts
and later updates; newer tabs do not prolong obsolete clients' retention.
Unowned old builds are pruned on a subsequent activation, but nothing is
deleted while a still newer build is being installed or waits, and a build
looks for all of its files once more before its installation ends. Reused module
responses resolve relative imports against the requested versioned URL, not a
previous download's URL.

A deploy replaces the whole site, so the previous build's versioned URLs stop
existing while one of its pages is still open: its own worker keeps serving it
until the user chooses **Update app & reload**. When a file that page never
stored is missing under its own URL (the OCR runtime, until a first scan or
**Download for offline use**), the worker looks for the same SHA-256 in the
other asset lists it has stored, newest first (after a deploy, the waiting
update's), then in the origin's current `assets.json`, read past the browser's
HTTP cache, and fetches that URL instead; bytes whose digest differs are never
served. When that list names another build, the worker also asks the browser
to look for the update at once, before fetching any copy
(`registration.update()`, once per build each time the browser starts the
worker, never awaited; a failed check changes nothing). A browser looks when a
page navigates, and may when a page starts a worker, so without this a page
kept open across a deploy that, say, only downloads for offline use would
offer the update only after a reload. Now the page shows the update banner as
soon as the browser has installed the update, whether or not an identical copy
was found: usually within seconds of the first missing file. While no file is
missing, nothing is asked. Installation still stores only the app shell and the
solver, not the OCR runtime. If the deploy
changed the file, so that nothing identical exists (a new OCR runtime),
retrying cannot bring the old file back and only the update helps. While one
is offered, a read whose OCR fails to load online says that recognition could
not load, and **Download for offline use** that this version's files are no
longer on the server, and both name the update's button instead of showing the
browser's error or "Stay online and retry". A read that fails offline, or
whose OCR is still loading after 90 seconds, asks for the connection instead
([below](#when-a-part-does-not-come)). So does the read
or download that first misses the file if it fails before the browser has
installed the update: the banner follows once it has, and a retry then names
it.

The startup status is a cheap presence check, which leaves out the licence texts. **Download for offline use** performs full sequential digest verification, evicts/refetches anything that fails, and asks the browser for persistent storage. Of the two Tesseract core loaders it stores only the one this device will load, chosen with the same WebAssembly SIMD test Tesseract.js uses (both where WebAssembly cannot be probed); both stay on the server. Ordinary requests trust bytes already verified before write, so large WASM files are not re-hashed on every fetch. If the browser evicts the asset list, in-scope requests fall back to the network and restore it online. Cache quota failure does not break a verified online response.

Offline preparation is one shared job per service-worker build, with a bounded
listener set. Retrying reconnects to a healthy job rather than duplicating or
cancelling another tab's download. Each manifest, asset verification and
storage phase has a worker-owned four-minute deadline, which starts again with
every piece of a file that arrives, and after the phone has slept. It is shorter
than the page's five-minute inactivity timeout, and the page hears every ten
seconds that a file goes on coming; a stalled phase aborts its network request,
releases job ownership and reports an error, and a later retry can start a new
job. Late retired work cannot publish success for a newer job, and only
read-back, hash-verified stored assets authorize offline readiness.

What the pages themselves ask for shares a download that is still running, so
that a second Read on a slow line joins the first one's. It fails for all that
wait, also after a minute without a byte, and is then forgotten. **Update app &
reload** ends every download, since the new version can start only once the
running one has nothing left to do; the updated page goes on with an offline
download that this has ended, and stands where that was started, so that its end
can be seen. Should a still newer version take the place of the one that was told
to start, it is told too.

### When a part does not come

The page then says so in a short line of its own that ends with what to do
(`not-loaded.js`); in the editor the browser's words follow in brackets.

- **A module of the page:** nothing runs, however finished the page looks. After
  three seconds a line over its head says that the app is still loading, and the
  status says "Starting…" until `app.js` has run to its end. The line ends with
  a link that loads the page again: it covers the logo, and the app on the Home
  Screen has no button for that.
- **The solver or the image worker:** a worker that has never answered was not
  loaded. Memory is suspected only of a solver that had begun to search.
- **The OCR runtime,** one download of about 5 MB at the first scan. It is not on
  the device of someone who has never scanned online, or only in the first
  seconds of the first visit, before the service worker is in control. The live
  camera says the same line, and tries again by itself.
- **WebAssembly,** which an iPhone's Lockdown Mode switches off: the page says
  under its scan buttons that this browser can neither read nor solve, and
  neither Read, Solve nor the live camera loads or tries anything.

## Testing

Every browser suite, what it proves and which workflow job runs it, and the
unit tests by area, are in [TESTING.md](TESTING.md). `tests/app-solver.test.mjs`
holds the app's solver to the answers and messages in
`blood/known/puzzles.txt`, among them those to the payloads of the app's own
tests and to the newspaper's Str8ts. The tests in `blood/` hold the solver's
sources to the data contract and to the rules of every family. The newspaper
images and hand-checked ground truth live in
`Examples/BrowserScanner/Newspaper/`, outside `web/`, so they do not inflate the
deployed or offline bundle.

## Input, build and lifecycle hardening

The page declares a same-origin Content Security Policy, which does not allow WebAssembly, since only the workers run it, and a no-referrer policy, and every runtime asset is self-hosted. Builds are staged before publication, and a failed build keeps the previous good output: inside the repository only `_site` is accepted as output, custom external outputs must be new or builder-owned, and source directories, Git metadata, repository ancestors and symbolic output links are refused. Task and deadline ownership, edit snapshots, the camera and photo flow and the offline controls are separate modules, and stale task generations cannot replace a newer puzzle. Grayscale, threshold and region preparation runs off the UI thread, and the text recognizer in a host that can terminate raw Tesseract workers even while language initialization is pending. Step-by-step deduction explanations are not included.


## Scan diagnostics

The expandable **Why isn’t this working?** panel appears in the editor and live
camera. It distinguishes finding/alignment, image quality, clue preparation,
reading, checking and solving, with specific reasons where the pipeline knows
them, and says of a step that is over how it ended (found, stopped, the camera
off). It is a bounded in-memory trace, not telemetry.

**Preview diagnostic report** freezes a JSON report containing the build,
settings, timings, grid geometry, last recognized cells/review flags (and the
quarter turns a still photograph's reading was turned by itself) and bounded
tracking/cancellation counters. It excludes photographs, filenames, URLs,
stack traces, user notes, Play answers and solver solutions by default. Download
is a separate user action and no report is automatically uploaded or persisted.

The optional source-picture checkbox shows the exact image that will be
attached before downloading. That attachment is a re-encoded source preview,
limited to 1600 pixels, not the original file or its EXIF metadata. It can still
show surroundings: review it before sharing. Closing or clearing the preview
removes the attachment. A report identifies whether its readings were verified
for the shown image; stale/hidden live readings are not labelled current. In
the live camera the picture is the frame the latest verification adopted (the
frozen frame while frozen); without one, as while tracking is paused after
failures, it is the video's current frame, marked unverified.
