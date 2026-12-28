# Live camera

The live camera reads a printed puzzle held in front of the phone and draws the
recognised clues onto the same view, with a solution preview when the
transcription has exactly one solution. This document covers what it shows and
saves, how a handheld grid keeps its identity, what tracking costs, how changed
print is noticed, how the camera recovers, and how all of it is tested.

Every test named here uses simulated camera streams, controlled completions or
retained photographs. None is a physical-phone test: autofocus, exposure,
motion, installed-app behaviour, speed, memory and battery on real hardware
remain separate validation work, and no timing here is a measured phone
speed-up.

## What the camera shows

Open **Scan with camera** and hold the whole grid steady. While the camera aims
and reads, the screen shows the camera's own live video, which the browser
presents at the camera's rate whatever the page's scripts are doing. Over it
the camera's canvas is transparent and holds only the white outline of the
grid where the latest verified frame placed it, so during motion the outline
can trail the video by a verification. The outline is 2.5 CSS pixels wide with
a thin dark edge, so it shows on white paper whatever the frame's size (at the
frame's own scale it was under a CSS pixel on a phone). The clue numbers are
not drawn over the moving video, and a solution never is: the legend below the viewfinder counts
the reading instead (recognised, uncertain and unread clues, the clues of a
KenKen's or Killer Sudoku's cages among them), each count in
place of its colour's name ("14 · recognised"), so the legend and the
viewfinder above it keep their size whether counts show or not; the help line
says what the camera is doing, naming unread or uncertain clues by their
legend entry ("unread clue ?", "uncertain ?") rather than by a colour that is
not on screen, and the canvas's accessible label names the
outline and the counts, and says when the outline is catching up with the
camera. Before, the canvas covered the video with snapshots of it, 3 to 8 new
pictures a second, which looked like a slideshow. The camera stays open while
recognition and the local solver work in the background; the preview
needs no second board or confirmation dialog. **Read stable camera frames
automatically** can pause recognition; it never presses the shutter. A camera
that gives no frame within eight seconds of its opening, as during a call, gets
**Start preview**; a first frame that comes later starts the scan by itself.

On a phone held on its side the picture takes the whole height on the left, and
the lines and buttons stand beside it. Where the lines, or an open "Why isn't
this working?", need more room than there is, they scroll, and the panel's
answer is brought into view as it opens. The buttons keep their place in every
state of the panel, and so does the picture on its side; upright it gives way,
down to 160 pixels.

In the frozen and captured pictures, green numbers are recognised printed
values, yellow numbers with a question mark are uncertain readings, and a red
`?` is an unresolved cell, including a printed mark OCR could not read. Blue
numbers, and blue Slitherlink edges, are entries from a completed, unique
solution to the current transcription; only a frozen picture carries them.
Blank black cells are not answer slots, and a retained unread printed mark is
never painted over in blue. Red question marks are reserved for observed marks
that are unreadable, and solver output cannot hide them. Recognition can still
fail when the photograph holds too little visible evidence; the colours do not
guarantee a correct transcription.

Live solutions are **previews**, not confirmation that the photograph or the
inferred rules are right. Conflicting readings, incomplete structural data,
unread printed digits and nonunique results produce no blue answers; readings
flagged for review can take part in a labelled preview but stay yellow.
**Review captured clues** carries the inferred family and box settings and
every OCR warning into the editor, where Solve, Check and Hint still need the
usual confirmation; it also highlights any digit the board's rules see twice
under the boxes the camera read with, as the captured picture shows it yellow.
When those boxes are ones the editor suggested from the grid size and nobody
has confirmed yet, a note says so, as after a photograph's Read, and
confirming the capture's reading confirms them. The live camera reads each
frame the way it lies, but a capture is a still photograph: when its reading
shows what makes a photograph's Read try a turn (`turnCue`: a poor reading of
glyphs wider than tall, or of upright-shaped glyphs with confident digits but
none with a 2, 3 or 5, as an upside-down page reads its 6s and 9s as each
other and its 2s as 4s; it covers the help line's own cue, below, so every
capture with a reading whose help line named a turn shows it), a capture of a
square grid reaches the editor with every digit highlighted under a first
note that the page may be upside down or sideways, and the editor reads the
captured still again as Read puzzle reads a photograph ("Checking which way
up the captured picture is…"). A reading taken turned replaces the live one,
with the turn named in its first note, and waits for review like every
capture, a quarter turn too; Undo brings the live reading back as the board
showed it. Read the way it lies, the live reading gets only its own warnings
back, as Read puzzle leaves a photograph read the way it lies, but its page
may still be turned (the still's half-turn rule does not turn every
upside-down page), so a first note says so and how to turn it, since Read
puzzle has just declined to (it tried no turn, or none read clearly better):
"The live reading suggested that the page may be upside down, but the check
kept the captured picture the way it lies. If its numbers do not stand
upright, Adjust scan → Rotate until they do, then Read puzzle." A check that
fails, or that an edit, Stop or another task stops
(Solve, Check and Hint wait while it runs; Undo takes the capture back off the
board), leaves every digit highlighted under the note, which names Adjust scan
→ Read puzzle as the way to check the turn. No reading turns a grid that is
not square, so a capture of one whose reading shows the cue is not read
again: it keeps its own warnings under a first note that the page may be
turned and that Read puzzle turns only square grids, with the same pointer to
Adjust scan → Rotate, then Read puzzle. A capture without a reading goes to
the editor's crop and read (see "Shutter and saved pictures"); when the help
line named a turn as it was taken, the status of each detection on that
picture repeats it as the detection starts and as it ends (a detection that
fails replaces the second), with the check that fits the grid size a Read
then reads at: "The grid looked sideways in the live view; Read puzzle
checks which way up it is.", or on a grid that is not square, "…, and Read
puzzle turns only square grids: Rotate until its numbers stand upright, then
Read puzzle." As a detection ends, that is the size the controls then hold
(the size found, or the controls' own when none is), and as Find grid starts
on a crop that a detection or the user set, the controls' size, which a Read
tapped then reads at. On the untouched crop a new picture starts on (until a
detection answers or a corner moves, [README.md](README.md)), a Read tapped
while the grid is found waits for the detection and reads at the size it
leaves, which is not known yet: the status that starts that detection names
the turn alone ("The grid looked sideways in the live view."), and the
Read's answer, "Still finding the grid…", names none, nor does "Stopped.",
which takes its place when a stop without a status of its own drops the
Read (Hide photo, which drops it too, puts back the status that started the
detection). On screen, these statuses keep the check only where a detection
ends with no Read waiting: while a detection or a Read runs, its elapsed time
replaces their second line within half a second. So every Read of such a
picture that leaves it the way it lies, one that waited for the grid or one
tapped later, says the turn in a first note, which stays with its reading: on
a square grid, "The live view suggested that the page may be sideways, but
Read puzzle's check kept the captured picture the way it lies. If its
numbers do not stand upright, Adjust scan → Rotate until they do, then Read
puzzle."; on any other, the note of a capture of a grid that is not square
(above). The line that leads into a Read that waited ("Grid found." or "The
grid was not found automatically.") names no turn: the Read's first progress
replaces it at once, since a capture has no original to decode first. A Read
that turns the picture keeps the turned reading's own notes, which name the
turn it took, and turns the crop with it, so a later Read through that crop,
also with a corner of it moved, reads the page upright and adds no note; once
a detection or Undo brings back a crop in the picture's own frame, a Read that
leaves it the way it lies adds it again.
These are notes only: they change no highlight, flag or reading, so a Read
whose reading has nothing to review still solves automatically (unless
Editing is set to Play: [README.md](README.md)), and like
every note they show only while the board waits for review ("Live captures"
in [OCR_QUALITY.md](OCR_QUALITY.md) has the measurements). If the
detected grid contradicts the selected rules (a 9 × 6 board while Sudoku is
selected, a 12 × 12 Str8ts), the help line gives the reason and asks to keep
the whole grid in view or to change the puzzle type or the grid settings; such
a grid is neither outlined nor read.

Nor is a grid that may go on outside the picture ([GRID_DETECTION.md](GRID_DETECTION.md)),
unless it is 9 × 9 or has the size in the grid settings: a part of a puzzle would
be read as another, and can have a solution of its own. The help line names what is
in view, and the way out for a whole grid that fills the picture: "Only 9 × 8 cells
are in view. Move back to show the whole grid. If there are no more, close the
camera and set 9 × 8 in Grid size & settings." 9 × 9 always counts, since the
settings hold the size of the last puzzle; for a lattice of dots it does not, which
shows 9 × 9 where a corner of a 10 × 10 Slitherlink is out of view. A grid that is
outlined counts as whole when it is found again at its size, however near to the
edge it has come. A part whose picture was read in the editor counts too from then
on: the editor puts the size it found into the settings.

The list of puzzle types is behind the panel, so its small line names the one
that is set. A reading of a page that does not fit a type set by hand (what
counts as that: [README.md](README.md)) is not solved, and the help line says
so and to close the camera and choose Automatic detection, before anything that
speaks of the picture. Only the line about a turned page (below) goes first,
since such a page's marks are read poorly too. Under Automatic detection the
type is itself a guess, and a reading without a solution names it: "No solution
as a Numbrix. Close the camera to set the puzzle type, or move closer." A
KenKen or Killer Sudoku is told how many of its cages' clues could not be read,
and to move closer or to save the picture and fill them in. Where a grid was
read without a single clue, the line says that and to check the puzzle type,
not to move closer, since only a sharp enough picture is read; thick and thin
borders without one mark in a cell are called a cage puzzle's.

A Sudoku whose size the grid settings are not for (they are 9 × 9 by default)
gets its boxes from its size: 3 × 3 for 9 × 9, 2 rows × 3 columns for 6 × 6,
3 × 4 for 12 × 12. A square guess is the usual layout, and a size like 7 has no
boxes but its rows, which is no guess. One that is not square can be
the wrong one, since a 6 × 6 Sudoku's boxes are 2 × 3 or 3 × 2 alike, and the
solver is given the guess: with tall boxes the reading mostly has no solution
or conflicts in the guessed boxes, and now and then a wrong unique solution
(about 2 to 4 % of random 6 × 6 Sudokus with 3 × 2 boxes in the review's
probe). Such a reading says so wherever it shows a result. When it has no
solution or several, or its readings conflict, the help line names the guessed
layout and the settings that replace it ("If the printed boxes differ, close
the camera and set Rows, Columns, Box height and Box width in Grid size &
settings.") instead of asking to move closer; the frozen help says the
solution was found with the guessed boxes; and the reading carries the photo
flow's note for a box layout suggested from the grid size into the editor
after **Review captured clues**. Before, the help line said "No solution to
these readings — move closer or review the clues." on every re-read, and the
freeze said nothing of the boxes. The live view does not try the transposed
layout. Boxes from the settings (the grid's size set, and Sudoku, Killer
Sudoku or automatic detection chosen) are used as they are, and named as a guess
where the page put them there by itself, with a typed or a found size.

The live camera never turns a reading: only a still photograph is checked for
a quarter or a half turn, by reading it again turned ([SCAN_INPUT.md](SCAN_INPUT.md),
"Half turns" in [OCR_QUALITY.md](OCR_QUALITY.md)). Aimed at a page lying
sideways or upside down it reads the page as it lies, poorly, and neither
moving closer nor a clearer frame can help. The help line then says the grid
looks sideways or upside down and to turn the page or the phone so the numbers
stand upright, or to move closer if they already do. It goes by the cue the
still check reads its turns on, from the reading's own glyphs: a poor reading
(fewer than half its value regions read as confident digits) of glyphs wider
than tall lies a quarter turn off; one of upright-shaped glyphs that reads at
least five confident digits (`HALF_TURN_BAR`) but not one number with a 2, 3
or 5, half a turn. That line takes the place of "Move closer for a clearer
read", a conflict or no-solution message, the clue counts with solving off,
"Waiting for a clearer frame of the unclear clues…", a retry that found
nothing new and the retries' end, and the export records `grid-sideways` or
`grid-upside-down` (in place of `clearer-frame-needed` while it waits). The
still check takes the half-turn cue from one confident digit, since its
reading turned decides; here the cue stands alone, and a few digits often
miss a 2, 3 or 5 by chance: a third of a Sudoku's digits are one, so an
upright page read poorly with k confident digits shows none in about (2/3)^k
of its readings (two in three at one digit, 13% at five, 4% at eight), while
a page upside down reads its 0s, 1s, 6s, 8s and 9s with confidence (a 9 × 9
page in the live view read 12). Below five the line stays as it was. The cue
is still no proof: read as still photographs, 84 of the 3,952 upright corpus
photographs show the half-turn cue in Chromium, most of them handwritten or
mixed pages, and a live view's poorer readings of a distant or blurred page
show it more often; hence the second half of the line. How often a live
reading of an upright page is that poor has not been measured. The reading
itself is shown as it was read, and one that solves
anyway still freezes. Before, such a page got "Move closer" or "Conflicting
readings…", then "Waiting for a clearer frame…" for as long as it stayed in
view.

A cage puzzle (Killer or KenKen) is the exception: its still photograph's
check goes by its cage sums ("Turned cage puzzles" in
[OCR_QUALITY.md](OCR_QUALITY.md)), while the help line's cue, and a capture's
(`turnCue`), go by confident digits and value glyphs. A cage reading has no
confident digit (every digit on a cage board is under review), and the pieces
of a turned page's sums that fall in value regions mostly read taller than
wide, so the help line seldom names a turned cage page, never as upside down,
and a capture of one usually reaches the editor without its still being read
again. Adjust scan → Read puzzle checks it by its sums. When a capture does
show the quarter-turn cue (glyphs wider than tall: 6 of 1,146 turned readings
in Chromium and 8 of 1,161 in WebKit), its still is read again and takes the
cage check, under the notes of any capture (above): kept the way it lies, it
gets the note that points to Adjust scan → Rotate. A cage grid is always
square, so a cage capture with a reading never gets the note for a grid that
is not square, and the crop editor of one without a reading whose help line
named the turn says that Read puzzle checks it; a Read that keeps that
picture the way it lies by its sums says the turn in a first note, as on any
square grid. Only a grid detected at, or left by the controls at, a size
that is not square, which a cage type cannot be read at ("A KenKen needs a
square grid, not 6 × 7."), gets the Rotate hint there, and Read puzzle refuses
that size without a note.

The camera waits for stable detections and reads the sharper sampled frame.
One recognition job and one preview solve run at a time, and a sampled frame is
released as soon as recognition has used it. Recognition has a 90-second
deadline, after which the camera can retry; the preview solver has a 90-second
loading deadline and an 8-second search budget, while the full editor
keeps its longer configurable budgets. Detection, recognition, tracking and
solving run in workers. Closing the camera, backgrounding the page, changing
settings or losing the stream cancels the matching work, and frames that are
never explicitly captured are never stored.

### The frozen solution and Clear

When a reading has a complete, unique solution on a verified frame, the camera
freezes the view: that frame stays on screen with its clues, the blue
solution, the outline and the PREVIEW bar, and the heading shows a **Frozen**
chip. Nothing moves or blinks any more, and **Save picture** stores exactly
that picture. The freeze paints the one camera frame the canvas shows while
the camera runs, on the frame the solution was verified on, never on a later
one; a solution that arrives while the grid does not verify freezes only once
a newer frame verifies it. It waits for a verified frame at most half a second
old, so the still does not jump back to a framing the user has left (a slow
phone spends much of its time on older frames), for at most three seconds from
the first render that shows the reading solved.

**Wait up to 3 s for clearer clues before freezing** (in Grid size &
settings, after automatic solving; off by default) adds a second wait within
the same three seconds: until no automatic retry of a yellow clue may still
change the reading. A retry needs a clearer frame of that clue, so with the
phone held still on one view, a reading with a retryable yellow clue then
freezes only after the full three seconds; with the setting off it freezes on
the first fresh verified frame, as before this wait existed, its yellow clue
flagged in the picture. In every measured run the wait only delayed the freeze,
so it is off until the comparison on the iPhone decides. The camera reads the
setting at every freeze decision and keeps it out of the reading's identity,
as it does automatic solving, so changing it while the camera runs applies to
the reading on screen and resets nothing. Without automatic solving nothing
freezes and the setting has no effect; it stays enabled, so it can be set
beforehand.

**While Editing is set to Play** the previews solve nothing, though automatic
solving is ticked: the user means to solve the puzzle, and a solution on
screen would give it away (the owner's choice of November 2026; a still
photograph's clear reading is left unsolved there too, see
[README.md](README.md)). The camera then only reads, as without automatic
solving. Nothing is solved and nothing freezes, and the help line of a
complete reading says "Clues read (30 recognised, 1 uncertain). Not solved
automatically while Editing is set to Play; capture to review or play.",
where without automatic solving it says "Automatic solving is off" in that
place. A reading that looks turned, has unread marks or contradicts itself
keeps the line it has under every setting, the last of them with its words
"before a solution can be shown". The shutter saves the picture and keeps the
reading; Review captured clues then takes it to the board under review, where
nothing is solved and Editing is still set to Play (but for a Slitherlink,
which cannot be played: the board sets Editing back to Clues for one, however
it arrives). In one thing Play is not as without automatic solving: the page
keeps its solver while the camera is open, so that Check and Hint after the
camera do not wait for it again ([Warm workers](#warm-workers)).
The camera reads Play with its settings at each call, as it does automatic
solving, and keeps it out of the reading's identity; the camera's panel is
modal, so Editing does not change while it is open. The camera's aiming line
promises a solution only where the previews solve: it is "Hold the grid
steady. Recognition and solution appear here automatically." there, and "Hold
the grid steady. Recognition appears here automatically." in Play and without
automatic solving (where, until November 2026, it promised a solution as
well). The text the panel starts every session with, until the camera's first
line, promises none either ("Hold the whole grid steady. Recognition appears
here."). The page sets it in the tap that opens the camera, at every opening
and while the panel is still hidden, and the camera writes its first line
once the video plays (the owner's choice of November 2026; until then nothing
set the line back, and a panel opened again showed the last line of the
session before meanwhile: "Solution preview — frozen. …" after a freeze, also
with Editing set to Play since, or the shutter's line after Retake). The same
tap sets the preview canvas back, whose picture it clears: its accessible
name is the page's own again, "Live camera preview" (the owner's next choice
of that month; until then the empty canvas kept the last picture's name beside
the starting text until the camera started: "Frozen picture of the solved
puzzle: …" after a freeze, "Saved picture …" after Retake), and the marks the
session before left on it are gone, which was not part of that choice and
came with it. The marks are the canvas's data attributes, its view, its
overlay and whether that is delayed, and its counts: tests read them (the
browser suites wait on all but the delay) and nothing in the app does; the
page gives the canvas none of its own, and the tap takes away whatever is
there. The
diagnostics record Play beside automatic solving, as `settings.playing`.

While the freeze waits, no solution is shown and the help line says "Solution
found — hold the grid steady for a moment…", from the moment the solved
reading is published, also when it returns after a blink. A reading that
freezes at the next render, a tenth of a second later at most, leaves the help
line as it stands until the frozen help replaces it. Save picture ends any
wait, freezing the view at once on the solution's own frame, whatever its age,
and saving that picture: no retry can run after the shutter. The three seconds
belong to the reading's own frame: a blink of the grid, a merged retry or a
new solve keep them running, and only a new full reading starts them again.
A retry is a proposal, as a full re-read is: the reading keeps its solution
while the retry runs, so the three seconds or the shutter freeze it as it
stands, ending the retry, and the help line keeps the wait's text. Only a
merge that changes a clue withdraws the solution, which belonged to the old
clues: the reading is solved again and, once the three seconds have passed,
freezes as soon as it is. Before, every retry withdrew the solution while it
ran: the freeze waited for the retry to end (in the fake-clock simulation a
retry from 1.5 s to 5.5 s froze the view at 5.5 s, and one that never
answered kept it live until the retry's 90-second deadline), the help line
said "Re-reading 1 unclear clues from a clearer frame…" meanwhile, and the
shutter saved a live picture without the solution.

Freezing ends all frame work: no frame is sampled, and no detection,
tracking, OCR, retry or solve runs, while replies already in flight are fenced
and dropped. Before, a solved view kept sampling about four frames a second;
every measured blink of the solution, and both measured captures that missed
one (2 of 22 solved runs), happened in that phase.

The camera stays on while frozen, as the user chose: no timer turns it off, so
the camera indicator stays on and the phone does not lock itself while frozen
(WebKit keeps the display awake while a page captures). The video element is
paused behind the opaque still, which covers it exactly, and stays visible and
attached to its stream (WebKit gives a new player on an invisible video no
first frame, which would stall Clear after an app switch), and the
camera track stays live and enabled; Clear plays it again inside the tap, with
no new getUserMedia and no permission prompt. The page always plays the video
itself; the element has no `autoplay` attribute, for which WebKit shows its
native playback controls over the video while Low Power Mode is on. A paused
WebKit MediaStream
player keeps the frame it paused on for drawing while its count of presented
frames runs on, so the first video-frame callback after Clear could hand the
camera the picture of the freeze: the scheduler discards that first frame and
scans from the next. Detaching the stream at the freeze and attaching it
again on Clear would avoid that too, but WebKit (WebKitGTK in CI) left the new
player without a frame, so Clear timed out. Only
when the app is hidden (an app switch, the lock screen) or the system ends the
camera track is the camera turned off; the frozen picture, its reading and Save
picture stay, the help line says why and that the phone may ask for camera
access again, the action row holds just Save picture and Clear, and Clear asks
for the camera again inside its tap. A track the system only muted (another app
or a call holding the camera, Split View, system pressure) is kept, since a new
one would be muted as well: Clear says that another app or the system is using
the camera and finishes once the track unmutes.

**Clear** sits beside Save picture while the view is frozen. It plays the
video again inside the tap and only then discards the frozen picture and its
reading, so the still stays on screen until live frames can replace it. The
camera then scans from nothing: the same puzzle still in view is detected,
read and frozen again after about the usual time to a solution. The reading is
not kept, because a kept reading would freeze again on the next verified
frame; the warm OCR engine, the geometry worker and an idle solver
are. If playback is refused, interrupted (WebKit rejects play() while a call
holds the media session) or stays silent for eight seconds, the frozen view
stays and **Start preview** retries; it takes a line of its own above Save
picture and Clear. A stream that plays but delivers no frame
for three seconds offers Start preview too, frames that arrive later take it
back (also after a failed retry), and the camera says when no picture has
arrived a second after Clear.
Start preview offered while the view is live never clears a solution that
freezes during its playback. Start preview makes the video a new player
(pause, `srcObject` and `load()`), whose count of presented frames starts from
zero, so on the live view the camera's frame scheduler starts over at the tap
(`replay()`, as for a stream attached again) and scans that player's frames
at once, also when its play() times out or is interrupted and the frames come
later. Before, the scheduler
took them for repeats of the old player's frames until their count passed
the old one (on WebKit that includes the frames counted while paused at the
freeze, so minutes of frames): nothing was scanned, and the frame check
offered Start preview again while the video visibly played. If the camera cannot be turned back on, the frozen
view stays with the reason (a refused permission in plain words), and Save
picture still works. In the app on an iPhone's Home Screen a refusal has words of
its own, here and where the camera is opened: iOS can refuse there without asking
until the app is closed, so the line says to close it completely and open it
again.

Freezing has a price. A solution is not improved after the freeze: the
targeted retries of yellow clues end with it, and only with the freeze's wait
on do they get up to three seconds before it. A change on the paper is not
noticed until Clear, and a setting changed while frozen takes effect after
Clear. A unique solution built on a misread yellow clue freezes too: the
yellow flag stays in the picture and in review, and Clear reads the view again
from scratch.

### Warm workers

The page runs one solver worker. With automatic solving on, opening the camera
hands the page's idle or warming worker to the previews (otherwise the previews
start their own when the camera opens), and closing the camera hands it back
unless a preview search is running, which only termination can stop. Without
automatic solving the camera takes no solver and warms none, and the page's is
released while the camera is open. While Editing is set to Play the camera
takes none and warms none either, but the page keeps its own, alive, whatever
the automatic-solving box says (the owner's choice of November 2026; until then
it was released there too): Check and Hint are what a player asks for next. One
case is not kept: opening the camera stops a task that is running, as any Stop
does, and a stop ends the worker with the task, whether it was the worker's own
search or a Read or a grid detection beside an idle worker (only a photograph
still being opened leaves it). The page then has none until it is asked again.
Until December 2026 the worker ran the Python solver, whose start took 2 to 3
seconds and whose memory was some 150 MB, which is what this care was for; the
WebAssembly solver starts within some 20 ms (Chromium on a desktop). The preview
runtime is warmed once per camera session and reloaded in the background after
a search budget had to terminate it. Realignment cancels an active search but
keeps an idle or warming worker; the first frame and settings changes do not
discard it. Warm-up failures and timeouts are retired, so later requests retry
without inheriting a broken worker.

Starting a Tesseract worker and loading its language data costs more than a
whole read on a phone, and the camera reads a scene several times, so each
Scanner keeps one OCR host and one geometry worker alive across reads. The
camera warms the OCR engine together with the preview solver when it opens.
Realignment cancels a pending read cooperatively, between recognition calls,
and keeps the engine (a stuck atomic call is replaced after two seconds);
closing the camera releases everything. Fresh pixel buffers are transferred
between workers rather than copied. The atlas pass finishes long before the
independent per-digit checks, so its readings are offered as a provisional,
fully review-flagged (yellow) preview that never starts a solve; only the
checked transcription does. A small in-memory cache reuses isolated readings
only for byte-identical crops read in the identical segmentation mode, never
for approximate matches, cell indices or solver answers; it holds at most 256
entries or two megabytes of keys and is cleared with the engine.

### Faint and dim printed marks

A low-resolution white digit on a black cell can be too dim for the fixed
white-pixel threshold: when that first mark detector finds no glyph, a bounded
local-contrast fallback looks for a substantial connected central mark.
Likewise, when the normal foreground threshold misses a white-cell digit, a
bounded local-contrast pass can keep it despite dark grid lines elsewhere in the
image. Flat black cells, empty cells, shallow texture, noise, gradients and
shading are excluded, with negative regression controls. Recovered glyphs stay
flagged even when the readers agree; plausible central ink without a usable
numeric component is carried as unread evidence rather than as a blank answer
slot; preprocessing never infers a numeric value.

The atlas, binary and grayscale readers are unchanged. When the two individual
readers disagree or miss a numeric crop, up to 24 crops per scan get one
raw-line (Tesseract PSM 13) retry; agreement already obtained on clean crops is
not disturbed, and large boards keep the existing grayscale budget. Retry
evidence votes only on the complete observed number, and rescued or changed
proposals stay flagged. No solved values, fixture answers or guessed
substitutions enter recognition. This is a bounded fallback, not a guarantee
for arbitrary photographs or handwriting.

## Shutter and saved pictures

**Save picture**, which is off until the live camera runs, stores an annotated
camera frame, with the colour legend and the PREVIEW label, and the panel then
shows exactly the stored picture, whose accessible label and counts then describe
it ("Saved picture: 14 recognised, …", or "Saved picture without a reading"). The
help line then names the button that goes on: **Review captured clues** puts the
reading on the board, and closing the panel loses it. While
the solution is frozen it stores exactly the frozen picture, its frame and its
reading, also after the camera was turned off. A capture whose own
revalidation shows a solved reading freezes the view and stores the frozen
picture, also while the freeze waits for a fresher frame or a retry: the
help line has said that a solution was found, and the shutter stops the
camera, so no retry could follow. While live, the screen shows the video, so
the shutter chooses the frame. The reading's
corners and clues were proven on the latest verified frame only, so that frame
is kept, with its reading, outline and bar but without a solution (none was
shown), while it is at most half a second old and so matches what the user
saw; this gives **Review captured clues**. Otherwise the frame on screen at
the press is kept without a reading and goes to the editor's crop and read,
with the turn the help line named at the press, if it named one (the
session's `turn`), for the crop's status and the notes of its Reads to
repeat (see the capture paragraph above); while no new frame has been
presented for half a second ("Waiting for a new camera frame"), the video
may show nothing useful (iOS paints an interrupted camera black), so the
newest frame the camera scanned is kept instead. That
is the last adopted frame, unless a newer one was scanned since: while
nothing is verified (aiming, or once a found grid is lost) no frame is
adopted, and the frame each detection got for itself is kept once detection
is done with it; after a tracking failure, during whose back-off nothing is
sampled, the frame the worker failed on (for an anchor, the detection's
frame). The adoption of a frame at least as new releases it (a late reply
for an older frame leaves it).
Right after Clear the shutter instead says "Wait for a camera frame before
capturing." until a frame the video reported after Clear has been scanned:
the paused player can still draw the picture of the freeze (see Clear above),
which is why scanning discards that first frame too. Capture revalidates first, the coloured overlay is never fed back into OCR, and
capture never accepts the clues or rules for the user. The camera stops and
the picture stays on the same screen, also when the page is hidden meanwhile
(an app switch, the lock screen, Safari's download prompt): only a live camera is
released on hide, and a captured still holds no camera. The page's status
says what the hide did: where it closes the camera (the live view, or one
whose preview has not started yet), "Camera closed." with "It was turned off
while the app was in the background."; where it comes while the browser is
still asking for the camera, "Camera not opened." with what to tap to try
again. A frozen view stays on screen instead and says it in its help line
("The frozen solution and Clear" above). Until November 2026 the status went
on saying "Camera ready." or "Opening camera…". Escape
closes the camera panel like a dialog, also from the frozen view, and returns
focus to the Scan button.

The latest captured PNG is saved as exact bytes in this browser's IndexedDB,
also on WebKit backends that cannot store Blob objects, and appears under
**Last saved picture** after reload. **Download PNG** exports a separate copy, in
the app on an iPhone's Home Screen through the share sheet, as every button there
that saves a file (`download.js`): iOS answers a download there with a page of its
own in place of the app, often without a way back;
**Delete saved picture** removes the browser copy. Web apps do not silently add
pictures to the system Photos library. Private mode, storage quotas and browser
eviction may prevent persistence; failures are shown and the in-memory picture
stays downloadable, so download important pictures separately. The shutter is
the only exception to the photo policy: imported photographs and uncaptured
live frames are neither persisted nor uploaded, and only one captured PNG is
kept, with no hidden camera history.

Saves and deletes take ownership when requested, before byte conversion or
database opening finishes, and a new capture replaces the previous one only
after its transaction succeeds. Every save or delete first requests an
origin-wide Web Lock. Under that short lock an IndexedDB transaction writes a
fresh ownership token, and a delete also removes the picture atomically; PNG
encoding and conversion run outside the lock and outside transactions, and a
save's final readwrite transaction checks the durable token before writing.
Older work, in this tab or another, therefore cannot resurrect a deleted
picture or overwrite a newer one, even when its conversion or database opening
finishes late, and ownership does not depend on timestamps or synchronized
clocks. The gallery reserves ownership at the shutter call, before
`canvas.toBlob`. Queue and database waits are bounded. Without cross-context
coordination, persistent mutations fail explicitly; scanning and PNG download
stay available, and an earlier saved picture is not silently removed. Messages
stay tied to their request, and a failed write keeps the existing saved image.

Database version 2 keeps the existing store and both old picture formats, and
stops still-open version-1 app code from reopening the database and writing
without the ownership checks; such an old app must reload before it can save
or delete again.

## Tracking a handheld grid

### Identity through motion

The camera registers bounded local image patches across the detected grid: at
most 25 patch features, an 8-pixel local search around where the anchor last
matched, and bounded deterministic robust fitting of a projective transform for
small translations, rotation and scale. Only then are the content checks below
applied. Registration is not identity: a fitted rectangle alone never
authorizes an overlay or captured metadata. Content sampling uses up to 1280
pixels; detection keeps its 640-pixel budget, but for its closer looks.

### A closer look at a faint page

Detection looks at a copy of the frame of at most 640 pixels, the quick way. A
faint or blurred page often shows no grid there, on any frame. So where these
usual looks have found none for a second and a half, closer ones come in between:
960 pixels, and the readings a photograph gets, but for the smaller copies
([GRID_DETECTION.md](GRID_DETECTION.md), "A closer look", has the measurements).

- A page held in full view is mostly found sooner than that, without any closer
  look; one that comes later waits at most for the end of a closer look under
  way. A usual look that finds the grid ends the closer ones, until the grid has
  been lost for as long again.
- After a closer look the next one waits three times as long as it took: they
  take a quarter of the time at most, however slow the device, and the usual
  looks fill the rest.
- A closer look is an extra. One that fails, or has no answer after four seconds,
  is as if it had not been: nothing is hidden, the help line says nothing of it,
  and a usual look is next.
- The reading starts with the second find, which on a slow device comes seconds
  after the first. Once the page is outlined, the help line asks to hold the grid
  steady and no longer asks for the grid.
- While the view follows a grid that only the closer look found, a usual look
  that misses it changes nothing. The closer look's own miss counts.
- What a closer look finds by its lines counts only at the size in the controls, or
  9 × 9. A lattice of dots, which no usual look sees, counts at any size for the
  types Automatic and Slitherlink, where a further row would have been in the
  picture on every side. Where it would not, the usual looks between two closer
  ones leave the line that says so as it is.
- It comes with the usual copy, and the frame's sharpness and the size of its
  numbers are judged on that one: both depend on the scale, and the advice to
  hold still or to move closer is set for 640 pixels.

What this costs and brings, in a simulation like the tests' (usual looks of 50, 150
and 250 ms; the page comes into view at 40 moments of the looks' turn; times until
its reading starts, middle / slowest tenth; without closer looks the faint page is
never read):

| a closer look takes | clear page, without them | clear page, with them | faint page |
| --- | --- | --- | --- |
| 80 ms | 0.6 / 0.7 s | 0.6 / 0.7 s | 1.2 / 1.4 s |
| 0.5 s | 0.7 / 0.8 s | 0.7 / 1.0 s | 4.0 / 4.6 s |
| 1 s | 0.9 / 1.0 s | 0.9 / 1.6 s | 7.1 / 9.0 s |

Each read stays anchored to its captured pixels, and verification compares with
that anchor, never with a chain of drifting successor frames; background pixels
and timers are not the authority for identifying the puzzle. No verification
result is cached across camera ticks: each worker operation computes the
frame's grayscale and integral image once for all the anchors it checks. The
fitted corners must
stay within 16 pixels of where the anchor last matched, so a grid that jumps
further cannot be found by verification alone. The next detection finds it:
when an anchor operation matches a retained anchor at the new detection, it
records where, and the following verifications search there, so the reading
re-locks instead of being lost after five seconds and read again.

OCR ownership is separate from display permission. Brief tracking loss hides
every entry and captured clue metadata without cancelling the read: its result
can finish off-screen and is queued, solving starts only after the exact sample
verifies again, and a late solver result stays hidden until reverified too.
Two mutually matching fresh detections of changed content retire the old job;
settings changes and Stop do so at once. A smaller grid counts as changed
content like any other, unless it may go on outside the picture: a 9 × 9 grid
whose outer column is out of view for a moment is found as 9 × 8, which only hides
the view, and says nothing at all while the followed grid still verifies, all of its
cells in view. A larger grid than the one followed takes its place at once, since over
the picture's edge a grid only loses rows and columns. A size that the chosen type
cannot take only hides the view, and so does no grid at all; the help line keeps
saying which, in place of "Aligning the grid" and "Grid lost", until a grid is
followed again or the detector finds another. Five seconds of unverified loss retire
retained work, and the 90-second OCR timeout still applies. A grid that was
never found is never lost: aimed at nothing, the session runs no loss clock,
so the help line carries only the detector's guidance. Before, the session
counted that as a loss: from two seconds on it wrote "Aligning the grid" and
every five seconds "Grid lost" to the help line, each replaced at once by the
detector's guidance in the same task, and recorded a grid-lost reset in the
diagnostics every five seconds. Time while the worker builds an anchor does
not count towards those five seconds, since no verification can arrive
meanwhile; before, an anchor of about seven seconds or more reset the
reference each time, so reading never started and the help line repeated
"Grid lost". Temporary captured-frame canvases are released on success,
failure, outdated detection, replacement and Stop.

### Background tracking and its cost

The live camera sends transferable pixels to `live-tracking-worker.js`, so
feature extraction, registration and content verification do not run on the
interface thread. There is one active operation, one replaceable latest video
frame and one pending detector-anchor request. Up to eight worker-owned anchors
are retained, with the current reading and reference anchors protected from
eviction, and the worker keeps grayscale evidence, not extra RGBA source copies.
Stop, settings changes and errors terminate the worker and fence its replies.
Each operation fails closed after its own deadline: twenty seconds for an
anchor, and for a verification two seconds for up to three 9 × 9 anchors' cells
(243), longer in proportion for more (about five seconds for one 25 × 25
anchor, fifteen for three), up to the anchor's twenty. With one shared
two-second deadline, every anchor on a device whose verifications approach two
seconds failed and ended in Restart. With two seconds for every verification,
a 25 × 25 grid on a phone four times slower than the desktop below (about two
seconds for one anchor) failed the worker at every verification: its anchors
were dropped, tracking backed off, and the third failure paused it. A reply
that comes more than two seconds after its frame is still too late to adopt
(see "Live and delayed views"), but it is no failure.

Verification cost grows with the anchors it checks, since each one is a
registration and a full content comparison. An anchor operation re-matches
every retained anchor, so the reference, the best frame and a challenger are
compared with each new detection there. A verification checks only the anchors
whose proofs are read: the reading's own anchor, the frame being read, a
pending candidate, and the guide while no preview is shown. A settled reading
therefore verifies one anchor per frame where it used to verify three or four.
Each operation computes the frame's grayscale and integral image once for all
its anchors. On six noisy real photographs in desktop Chromium at 960 and 1280
pixels (2026-09-24), a verification of one anchor takes 51-66 ms (63-79 ms
before these changes), and of three anchors 140-177 ms (194-244 ms). Its work
grows with the grid's cells, since every cell, label region and boundary strip
is compared: on synthetic blurred, noisy 960 × 1280 frames with every anchor
verified (the tracking core in Node, CPU time on a Zen 4 desktop, 2026-10-19),
one anchor took 63 ms at 9 × 9, 217 ms at 16 × 16 and 484 ms at 25 × 25, and
three 202, 625 and 1468 ms. An anchor
with three retained anchors costs 1.1 to 1.2 times a verification of the same
three, and 19-27 ms to build alone. Earlier ratios of ten times (a synthetic
9x9 board) and 67-131 times (photographs) compared against verifying an
unchanged frame, which returns before registration and the content comparison.
Verifications wait while an anchor is built, and grid detection's own
eight-second deadline no longer covers anchoring. Manual capture remains
available without a synchronous registration fallback.

### How the frames reach the worker

The tracking pixels are the snapshot scaled to at most 1280 pixels on the
long side (960 × 1280 from a phone's 1200 × 1600 snapshot). Where the browser
can, the worker makes them itself: the camera hands over
`createImageBitmap(snapshot)`, a copy of the snapshot transferred with the
job, and the worker draws it at the tracking size into one `OffscreenCanvas`
and reads it back there (`live-tracking-pixels.js`). The main thread then
neither scales the frame nor reads its 4.9 MB back; it still takes the
snapshot, which is the frame that is adopted, frozen, captured and read. In
desktop Chromium the main thread's part of making the bitmap measured 0–0.3
ms. Safari before 26.2 (WebKit's release branches up to safari-7622) copies
the snapshot's pixels out of its GPU process for the bitmap while the main
thread waits, the copy the scaled draw of the camera's own readback also
needs, so on such an iPhone the bitmap saves the scaled draw and the readback
but not that copy.
Otherwise the camera does the readback itself, as before. Each worker uses one
of the two, decided by a handshake when it starts, so every anchor is verified
on pixels resampled the way it was built: the tracker transfers a bitmap of a
2 × 2 canvas of four known colours, which the worker draws and reads back. The
bitmap transport needs all sixteen values within 2, read back from a probe the
worker would not refuse as a frame (see below: an alpha below 255 anywhere is
refused, though within 2). A wrong value, a probe the worker refuses so, a
worker without a 2D `OffscreenCanvas` (iOS before 16.4, and Playwright's
WebKit on Windows), a probe that cannot be made or transferred, or a reply
that cannot be received mean the camera's own readback. So does a worker that has not
answered when its second 300-ms wait ends on time, 600 ms after its start (its
first message: loading its modules is no part of the transport): it may be
stuck on the probe, with every job queued behind it, so it is replaced at once
by one on the camera's own readback, with no failure counted. A wait whose
timer fires more than 50 ms late ran behind a long task on the main thread,
which the answer may have waited for. In Chromium a new worker's first
`OffscreenCanvas` use waits for the page's task to end. On an iPhone a
worker's first bitmap or canvas does too: WebKit sets up the worker's
connection to its GPU process on the main thread and blocks the worker until
that is done (`callOnMainRunLoopAndWait` in `RemoteRenderingBackendProxy`, in
every release branch from safari-7615, iOS 16.4, to main). And WebKit
delivers a reply that reached the page during a long task only after a timer
that came due during it. A busy main thread alone would time the handshake
out in each. So such a wait is renewed, until the anchor deadline after the
worker's start: a worker held back by a task that ends more than 50 ms after
the wait's end is kept, and one that never answers is still replaced on a
page that stays busy. A task that ends within those 50 ms holds the answer
back just the same while its timer counts as on time: with one wait, a task
ending 300-340 ms after the worker's start timed the handshake out in every
Chromium trial and in WebKit at 310-330 ms. So the first wait that ends on
time is renewed too, once per worker, and an answer that comes during the
renewed wait decides (in Chromium it came a median of under a millisecond
after the task's end, at most 139 ms on a loaded host; on an iPhone the GPU
process's set-up for the worker comes after it). The renewal costs a stuck
worker, which has never been seen, 300 ms more: it is replaced 600 ms after
its start instead of 300. A worker is still replaced when its answer is not
in by the end of its first wait and a task then ends within 50 ms after the
end of its second: two such tasks in a row, or an answer slower than 300 ms
and one such task. With one wait that worker was replaced at its first. A
worker replaced so costs bitmaps only itself: the worker after the next reset
(the freeze, Clear, Restart) probes again, and only a second worker replaced
so in the camera session gives bitmaps up for the rest of it. A worker that
never starts fails as its first anchor would have. Jobs wait for the decision.
On seven corpus photographs, at their own size and scaled to a phone's
snapshot, and on the live suites' scenes, the two give the same pixels in
Chromium, bit for bit, and the same proofs and verdicts through shifts,
noise, light and changed print. On every engine whose handshake decides for
bitmaps, `live_features` compares both, on a frame at the tracking size and
on one scaled to it: the verdicts and corners of tracking, the worker's
reader against the page's own readback (within 2 per channel), and an anchor
built on either transport's pixels verified on the other's pixels of the
same frame, at its own corners. The verdicts alone cannot show a frame drawn
otherwise: a verified copy of an anchor's frame verifies at the anchor's
corners, whatever both were drawn as.

Every bitmap is transferred or closed: the worker closes each one it reads
back, the tracker each one it does not transfer (a replaced queued frame, a
reset, a failed post, a job prepared for a worker of the other transport), and
the camera one whose frame or detection was retired while it was made.

A frame whose bitmap fails is lost alone. The worker refuses a bitmap it
cannot read back: no 2D context there, a bitmap that arrived null, 0 × 0 or
smaller than the tracking pixels, or a readback with a transparent pixel at
one of 9 × 9 points, which a snapshot of the camera's picture never has: a
bitmap that drew nothing there, or a snapshot of a video that had no picture
to draw (a video draws nothing while it has no current frame, and the
snapshot's canvas starts transparent). The camera loses a frame whose bitmap
it cannot make, or that is not its snapshot's size (WebKit's answer when it
cannot allocate the copy is a blank 1 × 1 bitmap). Tracked, a bitmap that is
no picture of its snapshot would give an anchor with nothing in it, which
every later such frame would match at the detection's corners, so no pixel of
one reaches the tracking core. The lost frame's job fails as a retired one:
the camera drops the frame and keeps the reading, its proofs, the adopted
frame and its outline, with no failure, no restart and no new worker; a lost
anchor is a candidate that is not offered, and detection tries again. After a
lost verification the next presented frame is sampled at once rather than an
interval later: at a settled reading's 250 ms the adopted frame would pass the
live tier's 500 ms before the next one was adopted, which marks the view as
catching up for two seconds (in the fake-clock simulation it did after any one
lost frame, and no longer does). Every lost bitmap frame hurries the next one;
on the camera's own readback only the first two in a row do (below).

The camera's own readback, where bitmaps are not used, loses a frame with no
picture at all the same way: transparent at every one of the worker's 9 × 9
points, it is a snapshot of a video that had no picture to draw, or a
readback that failed into zeros. It is counted and gives nothing up. Before,
such a readback reached the tracking core: no anchor verified on it, the frame
was adopted without a proof, and the outline and the reading's counts blinked
for a frame (300 ms in the simulation), as they did for any such snapshot
before the worker read bitmaps back. That check is looser than the worker's
on purpose: the camera's own readback is where every bitmap failure falls
back to, and an engine that leaves a scaled snapshot's edge partly
transparent, or the fingerprinting noise below, must not cost it every frame.
Only the first two such frames in a row since the last verification hurry
the next sample, as many as the tracker rides out on bitmaps whenever they
come: a video that keeps having no picture (on an iPhone, the GPU process
failing to convert the camera's frames) would otherwise be read back in full
on the main thread at its frame rate, 25-33 times a second at 30 frames a
second in the simulation, against 3-6 at the sampling interval. Two in a row
keep the live tier; with only the first hurried, the view was marked as
catching up in 8-10 of 10 phases. A third in a row, sampled an interval
later, marks it in 1 of 10 phases at 30 frames a second (in none while every
one hurried); on the fallback clock three in a row mark it in all 10 either
way. The run counts the camera's own readbacks only: the bitmap frames lost
before bitmaps were given up are not in it.

One lost frame says little about the browser: on CI, WebKit refused one
frame's bitmap in live_noise's changed-content scene (2026-10-14) after
reading the scan's other bitmaps back right, and giving bitmaps up there
restarted acquisition and retired the reading before the scene saw its
content change. So bitmaps are given up only when frames keep being lost: at
a frame lost that is at least the third in a row, refused or unmade, with no
bitmap job completed in between, and comes half a second or more of tracking
time after the first of them (`REFUSAL_SPAN`), in the camera session: the
freeze, Clear and Restart do not end the run, since they say nothing about
bitmaps (a broken browser must not get three fresh tries after each), a
completed bitmap job does. Tracking time stops at the tracker's reset (the
freeze, Restart, a settings change, a tracking failure, closing the camera;
a second reset before it runs again keeps its start) and runs again once the
next worker's handshake has decided its transport, since no bitmap frame can
be tracked before, so the time a frozen view is looked at, a back-off, a
re-acquisition after Restart or Clear before a grid is found, and the next
worker's start and handshake are no part of the half second; the time before
the reset and after the decision is. Before, wall-clock time counted: two
frames lost as the view froze and one lost after Clear half a minute later
gave bitmaps up for the rest of the camera session (in the fake-clock
simulation the scan after Clear then read all 11 of its tracking frames back
on the main thread), and so did two frames lost before a Restart and one lost
anchor after a re-acquisition of more than half a second. With the clock
running again at the camera's first ask after the reset, they still did
whenever the worker after Clear took 460 ms or more to start and answer its
probe, which an iPhone's first canvas in a worker can take (it waits for the
GPU process's set-up, see the handshake above). The count alone
followed the sampling: with the frame after each lost one sampled at once,
and two bitmaps made of one snapshot when a tick both detects and verifies,
three frames in a row were lost within 70-100 ms at 30 frames a second, and
in the simulation's sweep (ten phases of a settled reading) bursts of bitmap
failures of 100-250 ms gave bitmaps up in 2-7 of 10 phases, where none had
before the sampling was hurried. Half a second is what three verification
frames of a settled reading, 250 ms apart, spanned before: no burst of up to
500 ms gives bitmaps up now, one of 650 ms does in 4-6 of 10 phases and one
of 800 ms in all 10. A frame made before such a reset can lose its bitmap
after it; when that loss gives bitmaps up and the worker after the reset has
decided for the camera's own readback, that worker has no bitmap to lose and
is kept, and bitmaps are given up for the workers after it. A browser that
can read no frame back that way loses the anchors of its detections, at
least 300 ms apart, so it still loses two frames, a fraction of a second,
before its tracking moves to the camera's own readback. A failure that starts
during a tracked reading gives bitmaps up 0.54-0.8 s later, after 11-18 lost
frames at 30 frames a second in the simulation (each hurrying the next) or 7
on the fallback clock. One that loses up to two frames of every three keeps
bitmaps, since each completed job ends the run; with each lost frame replaced
at once by the next, a third of its frames still kept the simulation's view
on the live tier with its reading and outline, also at 30 frames a second,
where a detection's anchor takes one of the bitmaps now and then and more
than two verification frames in a row are lost. So does one that loses more,
as long as its runs of lost frames end within half a second: three of every
four lost kept bitmaps, the reading and the live tier at 30 frames a second,
but on the fallback clock, which samples at most every 100 ms (a browser
without `requestVideoFrameCallback`), the view was marked as catching up for
5.5 of 6 seconds, where the count alone gave bitmaps up at the first three in
a row and read the board again (no such browser has been seen; the counts
below would show one). The diagnostic report counts the lost frames of each
cause (`tracking.refusedFrames`, `tracking.unmadeFrames`); its transport and
reason stay the worker's until bitmaps are given up.

On an iPhone the two causes sort the failures differently from what their
names suggest (WebKit's release branches safari-7615 to safari-7623, iOS 16.4
to 26). From iOS 17.4 (safari-7618), a bitmap whose memory the GPU process
cannot allocate reaches the worker as null, 0 × 0, or a transparent bitmap of
its full size, and a failed readback in the worker is filled with zeros (in
the report: `refusedIncomplete` or `refusedBlank`), so a refused frame
there mostly means memory or transfer trouble, not a browser that cannot read
bitmaps back. An unmade frame is mostly a snapshot canvas without a buffer
(iOS 16 caps all canvases' memory) or WebKit's blank 1 × 1. On iOS 17.0 and
17.1, fingerprinting protection (on in Private Browsing) adds noise to every
2D draw, the probe's and each frame's, and can lower an opaque pixel's alpha:
the handshake then mostly decides `mismatch`, or every frame is refused and
bitmaps are given up at the third. The rule's one limit: losses in a row for
half a second from a passing condition (memory pressure that lasts, a GPU
process restarted while the capture survives, iOS 16's canvas memory cap
before a collection) still give bitmaps up for the rest of the camera
session; closing and reopening the camera probes for them again. CI's
WebKit, on Linux, moves bitmaps between threads and plays its synthetic
camera through other code than an iPhone's, so its lost frames say little
about phones; an iPhone's export is the evidence for them.

Bitmaps given up are no tracking failure: they are given up for the rest of
the camera session, the worker is reset with its anchors, and the camera
starts acquisition again at once on its own readback, with no back-off and no
Restart (a `tracking-transport` event; the diagnostic report gives the cause,
for lost frames that of the frame that made the losses persist). A bitmap
that cannot be transferred gives them up whenever it happens. These give
bitmaps up only before any bitmap job of the worker has completed, and count
as tracking failures, as before, once one has: a reply that cannot be
received, a job's deadline, and the worker dying with a bitmap job in it; a
frame the worker refused completes no job. A bitmap that cannot be made for a
frame the freeze has retired is lost and counted, with no event while the
view is frozen. The worker reports the tracking core's time apart from the
transport's draw and readback, and only the core's paces the frames, so
moving the readback into the worker does not slow them.

### Live and delayed views

Over the live video the camera draws only what a verification proved: the
outline of the grid in the latest adopted snapshot, in that snapshot's
coordinates. A snapshot is adopted only when a verification of it returns, so
while nothing is verified (the camera aiming at nothing, or once a found grid
is lost) no frame is adopted, and one adopted before is dropped once it is
past the two-second stale limit (`adoptedFrame()` is then null). The
canvas has the snapshot's size and letterboxes it in the
video's box like the video (both fill the viewfinder: the general 65vh cap on
videos, which made the video's box shorter than the canvas's on tablets and
desktop screens, does not apply), so those coordinates land on the video. The
canvas takes the touches, as it did when it showed snapshots: VoiceOver's touch
exploration finds its label there, and no touch reaches the video. The
outline is drawn only while the snapshot has the video's shape within half a
percent, so not between a rotation or a change of stream resolution and the
settings reset that follows, nor while the video has no size. The view
freezes only on such a snapshot too, since the paused video stays visible
behind the frozen still. A verification
result is never projected onto a newer frame: during motion the outline
trails the video by up to one verification. Verified evidence comes in two
tiers. It is live while the adopted snapshot is at most 500 milliseconds old.
Once one is older, the outline still follows it, marked as catching up in the
canvas's `data-delayed` attribute and its accessible label, so a device whose
tracking takes a second per frame gets a trailing outline rather than none.
`data-delayed` marks the tier of whatever verified evidence is shown, the
outline or the reading the legend counts, so also while a frame of another
shape leaves no outline to draw; with neither shown it marks nothing. It
returns to live only after snapshots have stayed within 500 milliseconds for
two seconds: with replies of 300-400 ms, or pauses while an anchor is built,
the age crosses 500 ms on every reply and the mark would otherwise flip with
it. The DELAYED label the snapshot display painted into its bar is gone: live
video is never delayed. A reply is adopted while its own snapshot is at most
two seconds old and newer than the last adopted one, also after an older
snapshot was dropped. A new detection waits until the pending candidate has
been verified or rejected, so with slow replies each candidate is verified
before the next replaces it, and reads and solves run on the delayed tier. A
snapshot older than two seconds is dropped with its proofs, which hides the
outline and the counts; the unverified copy of a newer frame that used to
replace it every two seconds is gone, since the video is the display. The
help line announces "Aligning the grid" only once the view has stayed
unverified for two seconds, because verified replies can arrive that far
apart; announcing every gap alternated it with the status six to eight times
every five seconds. A worker that never answers reaches the failure, backoff
and Restart path (see Recovery). One that answers, but too late to adopt each
time, as a 25 × 25 grid's verifications can on a slow phone, fails nothing:
from the third such reply in a row the help line says "This grid takes too
long to track live on this device. Save a picture to read it in the editor."
until a reply is adopted, and the export records a `tracking-late` event.
Before, such a verification failed the worker at two seconds; with a longer
deadline and nothing more, the camera would have waited on its candidate in
silence. Neither tier promises that image copying and
rendering are off-thread. A frozen solution is never marked as catching up: it
is the frame the solution was verified on, which the freeze takes at most half
a second old, or after its three-second wait at most two.

### Detection pacing

Grid detection starts every 300 ms, counted from the start of the previous
detection, while the grid is being acquired or re-found. Once a reading is
shown, or is running or finished while its own frame still verifies (the last
reply covering it, within four seconds, verified it rather than rejecting it),
a new detection only offers a sharper frame, clues to retry or a changed grid,
which the verification's content check notices as well. It then waits at least
a second after the previous candidate's verdict, and, when the last anchor took
more than 250 ms, three times that anchor's time plus the two-second settle:
the worker verifies nothing while it builds an anchor, and such an anchor ages
the view onto the delayed tier. Re-detecting every second from its start kept
the view DELAYED whenever anchors took half a second or more: with 30 ms
verifications and anchors of 0.5-2 s, the fake-clock simulation of the real
camera, tracker and tracking core showed the preview live 0% of the time, and
now 73-80%.

### Frame scheduling and painting

`live-frame-scheduler.js` follows newly presented video through one-shot
`requestVideoFrameCallback` calls where the browser has them; presentation
counts tell a genuinely new frame from a repeated one, including live streams
whose media timestamp is zero. Without native callbacks it falls back to
decoded-frame counts, then to an advancing media clock. A native callback that
has gone silent is abandoned only after a second without one and two
independent advances of the playback counters, with dropped frames subtracted;
a timer or the media clock alone cannot authorize the switch, and callbacks
from before the switch are fenced. Repeated starts and shutdown fence every old
callback. No frame is processed while the video has no current frame
(`readyState` below `HAVE_CURRENT_DATA`): drawing such a video draws nothing,
so its snapshot would be transparent. Before, only `HAVE_NOTHING` was skipped.

Frames are processed at most every 100 ms, back off to 250 ms once a reading
is settled and up to 300 ms when recent worker timing calls for it; the
latest-frame queue stays bounded. The frame after a lost verification is
processed at once, whatever the interval (see "How the frames reach the
worker"). Since the video is the display, a processed frame is sampled
(drawn from the video into a snapshot of at most 1600 pixels)
only for the pipeline's own work: to verify a pending candidate, the guide or
a reading, and once per detection. While the camera aims at no grid that is
one snapshot per detection, every 300 ms, which detection gets itself; no
tracking pixels are read back and no frame is adopted. Detection gets a copy
only of a frame that is verified too, since tracking adopts that snapshot.
Before, every processed frame was sampled, its 960 × 1280 tracking pixels
were read back and it was adopted after an empty verification, and each
detection drew one more copy: about eight snapshots and readbacks a second
while aiming with a 30-fps camera, which only the snapshot display had
needed. The tracking and detection canvases are sized only when the frames
change size: assigning a canvas its size again resets it (WebKit and
Chromium keep a bitmap of the same size, so that saves the reset, not an
allocation; the saving above comes from sampling less). Each draw clears its
bitmap first, as the reset did, so a frame that draws nothing (a video
without a picture) leaves no earlier frame's pixels to verify or detect.
Where the worker reads the tracking pixels back (see "How the frames reach the
worker"), the main thread only takes the snapshot and its bitmap, and the
worker's canvas is cleared before each draw in the same way.

A separate 100 ms heartbeat expires the overlay when presentation is over
500 ms old, or the accepted tracking evidence is older than the two-second
limit above, even if no video callback arrives, so a detector reply can never
sample a stalled video into fresh evidence; with nothing verified (no proofs,
reading or guide) it has nothing to expire, and a stalled feed is still
reported. Every heartbeat still validates freshness and the current solver
preferences, and decides the freeze, but the canvas is repainted only when
what it shows changes: whether an outline is drawn, the outline itself rounded
to half a pixel (so sub-pixel jitter of the proofs does not repaint), the
reading the counts describe, or the tier. A live paint clears the canvas and
strokes the outline, vector work only; no camera frame is drawn until the
freeze. These are processing intervals, not sensor frame rates: the browser
presents the video itself. While the view is frozen the scheduler is stopped:
no video-frame callback, heartbeat, snapshot or readback runs, and Clear
starts it again with new tokens, taking the first frame the video reports only
as a baseline (`discardFirst`), so the first frame scanned was presented after
the tap. Start preview on the live view starts it again too, since the new
player it makes counts its frames from zero (see Clear above).

## Noticing changed print

No whole-frame thumbnail or motion fingerprint certifies clues; the camera
keeps none. The content comparison works on observed pixels from a
bounded-resolution copy of the frame, never on OCR output or solver answers.
Each cell has an area-sampled 24-by-24 signature of raw averages, including
white-on-black marks, and overlapping small label regions and full strips along
shared cell boundaries cover cage labels, walls and Futoshiki signs. Every
region must match independently. Structural strips keep their measured ink
contrast instead of stretching thin grid lines to black, and a smaller change
budget preserves small constraints without turning registration jitter into
constant rereading. Labels, inequality signs, cage edges and both ink
polarities all take part; an unchanged settled reading keeps the 250 ms
backoff (see "Frame scheduling and painting"), and a solved one freezes, after
which nothing is sampled until Clear.

When two signatures are compared, the polarity and the contrast stretch come
from the reference region and apply to both, so they cannot flip between two
views of the same print; only the paper (or black) level follows each frame,
from the mean of a histogram band rather than a single percentile, which
absorbs a uniform illumination change. Light ink on a dark ground is assumed
only when the bright band clearly dominates. This anchoring replaced per-frame
normalisation after the comparison was first measured on real photographs, on
14 September 2026, and failed: each frame had chosen its own polarity and paper
level, so a blank strip of grey paper could flip between dark and light ink,
and a quarter-pixel shift, sensor-like noise or a six percent brightness change
read as changed print on five of six corpus photographs; a jittered newspaper
stream reset the live view twelve times in twenty-five seconds. Synthetic
boards alone cannot stand in for halftone paper.

Each region passes two tests. The high-contrast test counts samples that differ
by more than 64 levels at the best of the small shifts; when every shift fails,
the best raw registration alone is forgiven a tenth of the local contrast,
because a grid line thinner than the sample spacing cannot be interpolated to a
fractional shift, while a shift chosen merely to hide a change gets no
allowance, which keeps a small changed cage label visible. The low-contrast
residual test runs unblurred at the best raw registration only, so it cannot
pick another shift to hide weak ink behind a strong grid line; it allows sensor
noise, a bounded relative illumination change and a fraction of the local edge
contrast for sub-sample jitter, then requires even weak residual strokes to
agree. Identical and near-noise regions skip that work. It catches an 8
becoming a 3, or a 3 becoming an 8, down to print contrast 15 on a clean print,
and light strokes on a dark ground from about 45.

The residual test's noise floor is measured: 1.5 times the frame-to-frame noise
of the two regions compared (their median absolute difference at the chosen
registration, as a standard deviation), in the region's own units and never
below four levels, for the stretched cell interiors and the unstretched
structural strips alike. A clean print keeps the four-level floor; a grainy one
gets a floor that grows with its grain, so grain is not taken for a changed
clue, label, sign or wall. A fixed four-level floor in stretched units had
turned ordinary paper grain into changed content and blocked acquisition before
OCR started, and scaling it by the stretch (#73) raised it for every faint clean
print, missing an 8 becoming a 3 up to print contrast 80 and a 3 becoming an 8
up to 130. On synthetic 40-pixel cells, grain of ±4 to ±10 levels now produces
no false changes (#73: 7-17% at ±8 and ±10), a whole 9x9 board with ±8 grain at
30 pixels per cell stays unchanged (#73: 81% of pairs changed), and averaged
over that review's noisy sweep the 8/3 stroke is caught more often than under
#73. Heavy grain can still hide a faint stroke; detection falls as grain rises.

A mismatch takes the live session's invalidation path: pending recognition and
search are cancelled, provisional answers, delayed callbacks and captured
metadata are retired, and the new scene is read. Measured on paper photographs,
the comparison is robust to shifts of half a pixel at the 720-pixel working
size with noise and illumination change; at a full pixel one region in five can
still trip, and the whole-frame motion check retires the answer for larger
movement anyway. Photographs of screens (moiré) are not covered, and very small
or sub-noise marks remain heuristic.

## Recovery

### Reading again

Once a complete unique solution is shown, the view is frozen and nothing is
read again until Clear; before that, while the freeze waits (at most three
seconds, for a fresh frame or, with the setting for clearer clues on, for a
retry), targeted retries and a re-read of a much sharper frame can still run. A
complete reading that is not solved (without automatic solving, or while
Editing is set to Play) is not read again until the picture or the settings
change, or autofocus yields a substantially sharper frame. An unresolved scene
retries with a doubling interval (3, 6, 12, then 24 seconds), so an unreadable
page does not keep OCR busy; where the OCR runtime did not come, the interval
counts from that failure, whose line can then be read. Where a solution is
looked for, that holds with
yellow clues in the reading too: their targeted retries (below) look at those
clues alone, and until December 2026 they took the place of the full re-reads,
so a clue misread with confidence, or missed, stayed as it was for as long as
the page was held. A re-read that gives the same clues is not searched for a
solution again; a search that ran out of its eight seconds gets one more try,
and one that failed (the solver did not load, its worker crashed) found out nothing
and is made again. A sharpness gain, over the sharpest frame read so far, of
both 30 percent and 40 points may retry after one second instead, since
improved focus is new recognition evidence; small focus fluctuations do not
restart OCR. A solved reading without yellow clues may be read again so too;
one with them has only its targeted retries. Each retry takes fresh pixels: a
released frame is never eligible merely because it was sharper, and frames
observed while OCR was pending do not outrank the next fresh capture.

A full re-read of a completed reading is a proposal until it finishes. The
completed reading stays in place, with its tracking anchor still verified, and
partial output from the re-read never replaces it. A re-read that completes
replaces it only once its own frame verifies, before it is shown or solved. One
that fails, is cancelled or reaches the 90-second deadline leaves the previous
reading and its solution in place and says "Keeping the previous reading";
callbacks it delivers afterwards are ignored. Changed content, prolonged loss,
settings changes and Stop still reset the reading as before.

### Targeted retries of uncertain clues

After a complete numeric reading, a substantially clearer cell interior can
trigger a targeted retry through `Scanner.readCells`. At most 12 uncertain,
marked numeric cells are sent to OCR, twice per cell at most, with a 1.5-second
minimum interval. Identical quality does not retrigger work; identical encoded
crops can skip OCR, and repeated evidence cannot vote. Warp and preparation
still run for the complete grid so the crop geometry is consistent, but the
atlas and independent numeric samples contain only the selected cells.
Structural cage and Kakuro targets keep the full-read and manual-review path.

The original reading anchor is never replaced by a chain of retries. A retry
must match the same rules and original content, and both original and retry
samples must be reverified before its results can apply. Confident or
explicitly confirmed clues are not replaced; absent marks cannot delete earlier
clues. A finished retry waits for both frames to verify for at most five
seconds; after that it is dropped (`retry-expired`), and the reading keeps its
clues and its result, so that a retry whose own frame stopped verifying, while
the reading's still does, cannot keep the reading unsettled. Changed proposals remain uncertain and require review, and solver
answers do not participate. While a retry runs the reading keeps its result,
so a solved reading stays solved (see the freeze's wait above); a merge that
changes a clue withdraws it, and the reading is solved again. The help line
names the retry ("Re-reading 1 unclear clues from a clearer frame…") while
it runs; the reader's progress lines stay off it. Before, each of them
("Straightening the photograph…", then one per OCR step) was written over the
status and over whatever the camera held there (the freeze's wait, a stalled
feed), and the next heartbeat wrote the held line back, every line announced
in the polite live region. A failed or timed-out targeted read retires only
its own request: the preceding full reading and its source stay available, but
only current identity verification can authorize their display, and a late
reply cannot restore a retired scene or replace a newer retry. Each cell has two
automatic attempts; a request reserves an attempt before it starts, an explicit
identical-crop skip or a zero-OCR result refunds it, and an error or timeout
consumes it. Once every remaining cell is exhausted, the diagnostics ask for
manual review instead of promising another retry, and so does the status line
of a reading that has its solution or is not to be solved; any other is still
read again in full, and its line waits for a clearer frame.

### Tracking failures and Restart

A stalled grid detection has an eight-second deadline and retries while the
video stays active; a settings change cancels pending geometry work at once. A
tracking failure backs off for two seconds, then four; the third consecutive
failure stops automatic tracking and the camera offers **Restart live scanning**
(`tracking-recovery.js`), never while the solution is frozen. One successful
message does not clear the streak; two seconds of sustained verified work does.
Restart retires the prior work, fences its replies and starts the callbacks and
the worker again. Where the system has paused the camera's video, the tap first
plays it, or asks for a camera that has ended; if that fails, nothing restarts
and the help line keeps saying why. Until then the shutter still captures the current frame by
hand, and readings the camera can no longer verify stay hidden rather than being
shown on the wrong frame. Start/Stop cycles reset the pipeline, a repeated Start
is idempotent, and retired detector clean-up or solver errors cannot cancel a
newer request. Stop releases the scratch canvases, the newest scanned frame
and any pending read samples as well as the timers and workers. A bitmap
transport failure is none of these failures: a frame whose bitmap fails is
lost alone, and bitmaps given up switch to the camera's own readback and start
acquisition again (see "How the frames reach the worker"). Nor is a
verification that answers within its deadline, which grows with the grid, but
too late to adopt: the help line says that the grid takes too long to track
live and to save a picture (see "Live and delayed views").

The tracking worker returns bounded rejection reasons (cell, structural region,
geometry or missing anchor), with numeric region indices only, never image
bytes. Three rejected candidates in a row surface an explicit alignment message
and Restart until a candidate verifies, or until detection reports no grid, a
timeout, an error or a grid that does not fit the rules and says so instead;
Save picture keeps the independent single-photo crop and read route. These
reasons help tell acquisition failures before OCR from OCR, rendering or worker
delay.

## Diagnostic timings

`scan-metrics.js` keeps bounded numeric windows of the latest 128 samples per
measurement: painting, the main-thread time of each sampled camera frame
(`performance.tick`, including the work it starts for detection and tracking:
detection's readback, and tracking's readback or its bitmap's copy of the
snapshot; a tick that samples nothing is not counted), frame age, tracking
latency, queue work and the time to the first completed reading.
`tracking.transport` names the transport of the worker that answered the
scan's latest verification (`bitmap` or `imagedata`; none before the first
answer, and kept across the reset at the freeze, Clear or a close until a
later worker answers one). `tracking.transportReason` says why, from a fixed
list, so an `imagedata` from a phone tells an iOS without a 2D
`OffscreenCanvas` in workers from a slow or failed handshake: from the
worker's handshake `probe` (bitmaps work), `mismatch` (a value read back was
off, also an alpha below 255, for which the worker refuses the probe as it
would every frame; `tracking.probePixels` then holds the values the 2 × 2
probe read back), `no-pixels` (the worker cannot draw at all: it has no 2D
`OffscreenCanvas`), `unreadable` (its answer could not be received),
`no-bitmaps` (the page makes none) or `probe-failed` (the probe could not be
made or transferred, arrived in the worker null or 0 × 0, or failed to draw or
read back there); before, the worker answered every probe it could not read
back as one without pixels, so the report said `no-pixels`, and blamed a
missing `OffscreenCanvas`, for fingerprinting noise or a probe lost on its way
too. Without a handshake it is `timeout` (the worker
replacing one with no answer when the handshake's second wait ended on time;
after a second such worker in the camera session, bitmaps are given up and
every later worker says `timeout` too); once bitmaps were given up in the camera session
for another cause, that cause: `refused` (the worker could not read a bitmap
back) or `unmade` (the camera could not make a bitmap of its snapshot, or got
one of another size), each for the frame that made the losses persist (the
third or a later one in a row, half a second or more after the first),
`untransferable`, or `unanswered` (a worker's first bitmap job reached its
deadline, got an unreadable reply or the worker died in it).
`tracking.refusedFrames` and `tracking.unmadeFrames` count the camera
session's frames lost to a bitmap the worker could not read back, or the
camera could not make or got of another size; each cost that frame alone, so
an export with `bitmap` and `probe` and a count above 0 had frames lost
without giving bitmaps up. `tracking.refusedIncomplete`,
`tracking.refusedBlank` and `tracking.refusedFailed` split the refused ones
by the worker's reason: the bitmap did not arrive whole (null, 0 × 0 or
smaller than the tracking pixels), it read back with a transparent pixel, or
drawing or reading it back failed. `tracking.blankReadbacks` counts the
frames lost on the camera's own readback because it had no picture. These
counts reach the export when a frame is lost and when bitmaps are given up,
not only with the next verification, so a scan that freezes, aims or closes
right after a loss still reports it; the fields of the latest verification's
frame stay as they were.
`tracking.handshakeMilliseconds` is the time from the worker's start to its
handshake's decision (none without a handshake). `performance.trackingWorker`
is the tracking core's time and `performance.trackingTransport` the worker's
draw and readback of a bitmap (0 for the camera's own readback). Frame age
and tracking latency count the frames sent for verification; while the camera
aims at nothing none is. Before, every aiming frame counted too, through its
empty verification: only as old as its own readback, with the tracker's last
time repeated, so those medians were lower the longer the camera aimed at
nothing.
`performance.overlay` shares the live time while a grid is found and tracked
(a reading or the guide is kept) between its modes: the outline drawn, or
nothing over the video (a proof rejected or stalled meanwhile, or a frame of
another shape, for at most a heartbeat until the settings start over on the
new shape). Aiming at nothing does not count, nor do the frozen view, a
closed camera or a tracking failure, which retires the reading and the
guide as a reset does. The freeze, Clear
and a camera turned off while frozen are recorded as `frozen`, `cleared` and
`camera-released` events. P50 and P95
describe the window; means, maxima and counts describe the session. Render
requests are counted separately from actual paints, and repeated updates of one
frame do not double-count its tracking measurement. The export carries numbers
only, never images or free text. They are app timings, not sensor frame rates or
battery estimates.

## External pictures

`node scripts/fetch_live_fixtures.cjs` fetches 12 pictures from the **test**
split of Lexski/sudoku-image-recognition at revision 733559b.
`Examples/BrowserScanner/External/ground-truth.json` names them, with the
corners, the digits and the SHA-256 of each; the script refuses a picture with
another one, and fails on missing and oversized files. The 12 were chosen by
the SHA-256 of their names, before running the scanner, not by keeping only
pictures it can read.
The images stay untracked; reports keep the source revision, selection, file
hashes and every success and failure. The downloaded files stay in
`live-fixtures/source/`, and a later run uses each one that still matches its
pinned SHA-256 instead of downloading it again. The two CI jobs that fetch the
pictures restore that directory from the Actions cache, keyed by the script and
`ground-truth.json`, and save it after a miss, so they need huggingface.co only
when the cache is cold or one of the two changed.

Source and attribution: Lexski (CC0),
https://huggingface.co/datasets/Lexski/sudoku-image-recognition

## Tests

Unit tests (`node --test web/tests/*.test.js`):

- `live-scanning.test.js`, `capture-store.test.js`, `ocr-retry.test.js`: colours,
  unread evidence, generation ownership, deadlines, transaction completion,
  unavailable storage and retry budgets; `capture-store` also covers transaction
  rollback, byte-storage round trips, same-context ordering and coordination
  failures.
- `live-latency.test.js`: retry ownership and scheduling. `live-content.test.js`:
  content-change boundaries; `capture-store.test.js`: deletion ordering.
- `live-registration.test.js`: small translations and rotation, background
  changes, and rejection of changed digits, erasure, fingers, weak labels and
  boundary marks. `live-interior-change.test.js`: small stroke changes in both
  polarities. `anchored-content.test.js`: the anchored polarity and the raw
  signature format.
- `live-retention.test.js`: pending and completed OCR, provisional results,
  changed-board ownership, bounded loss and shutdown.
- `live-delayed-tier.test.js`: the two tiers, detection pacing and slow anchors;
  `live-relock.test.js`: re-locking after a jump and one verified anchor per
  settled frame.
- `live-freeze.test.js`: the frozen solution on the production camera, tracker
  and tracking core with a fake clock: it freezes on its own verified frame
  (also inside a tick, which then samples no frame), and only on a
  verified unique solution, never on a provisional, multiple or unsolvable
  reading, without automatic solving or while Editing is set to Play (no
  solve, no line that speaks of a solution, the help line naming Play, also
  with automatic solving unticked as well; the reading on screen is solved,
  and freezes, once Play is left; the aiming line promises a solution only
  where the previews solve); nothing is sampled, detected, tracked,
  read or painted while frozen: held replies and an abandoned detection are
  fenced without cancelling the geometry worker (its frame released, also
  when its reply comes after Clear), and the reading is retired
  (neither a frame it kept nor a re-read it began outlives the freeze), and
  the frozen time counts in no overlay mode;
  Restart is hidden, also when offered just before the freeze; the heartbeat
  that follows a freeze in the same pulse leaves the frozen help line alone;
  capture keeps the frozen frame and reading; Clear starts from nothing (a clean
  tracking circuit and fresh detection and lag clocks included), a camera
  started again is labelled live and counts nothing, and thirty Clear cycles
  leave no timer or canvas behind.
  `photo-flow.test.js` covers the page: the video paused but still attached and
  the camera kept on while frozen, with no timer to turn it off, Clear playing
  the same player inside its tap (loading nothing) before scanning resumes, and, on a
  video modelled on WebKit's player with the real frame scheduler, the first
  frame scanned after Clear presented after the tap; refused, interrupted,
  stalled and silent playback, Start preview's live retry when a solution
  freezes meanwhile, and its offer taken back when frames come, also after the
  retry itself failed; on the WebKit model, Start preview on the live view
  scanning the new player's frames at once, also when its play() times out
  and the frames come later (`live-camera-recovery.test.js`:
  the camera's `replay()` starting its scheduler over); an app switch or an ended track turning the camera off
  without closing the panel (also while Clear waits for playback, whose
  interrupted play() then blames nothing), reported to the diagnostics, with a
  later app switch keeping the line that says why; getUserMedia again on Clear,
  called inside its tap, with a grant or failure that arrives after a close, a
  reopen or an app switch fenced; a muted track kept until it unmutes, the
  failure texts, and Escape and the shutter from the frozen view; and what a
  hide outside the frozen view leaves in the status: "Camera closed." for a
  camera it closes (also one that only offers Start preview), "Camera not
  opened." for the opening the browser still asks for (said once, and not for
  an opening already retired), and nothing new for a captured still or a
  camera already closed. `app.test.js`
  checks the Frozen chip's contrast and that the camera's video has no
  `autoplay` attribute.
- `live-overlay-view.test.js`: the live view on the production camera, tracker
  and tracking core with a fake clock, every canvas recording what is drawn
  into it, square frames and a phone's portrait 3:4 ones. While live the
  camera's canvas gets no camera frame, digit or solution, only a cleared
  layer with the outline: closed, white, 2.5 CSS pixels wide through the
  canvas's contain scale with a dark halo (a canvas not laid out, and the
  frozen picture, keep a 500th of the frame, at least two pixels), on the
  verified corners, following the candidate's
  current proof before a reading; a move along either axis or a zoom about a
  corner repaints it, sub-pixel jitter of the proofs does not. The freeze is
  the one camera-frame paint, timed like the others, and the frozen and
  captured pictures carry the clues, the solution (frozen only), the outline
  and the bar on its dark backing, on portrait frames too. `data-overlay`,
  the legend counts (the solution's only frozen) and the labels follow; no
  outline is drawn, and no solution frozen, on a frame of another shape (1 %
  off; 0.4 % is rounding), nor an outline over a video without one; the
  canvas takes the adopted frame's size (after a change of stream resolution
  with the first frame adopted on the new shape, which verifies the grid
  there), and is not resized while that size holds; the first frame adopted
  is the one that verified the candidate; past the stale limit the snapshot
  and its proofs are dropped and no copy takes their place; `data-delayed`
  follows the
  tier of the verified evidence shown, the outline or the reading the legend
  counts (also when a frame of another shape leaves no outline to draw), and
  marks nothing while neither is; a stalled feed
  with no adopted frame still offers Restart. The freeze
  waits for a fresh frame whatever the setting, and with the setting for
  clearer clues on for the retries of a marked yellow clue, for at most three
  seconds counted from the first solved render across a blink; a yellow clue
  no retry can read does not hold it, nor by default (the setting off) does a
  retryable one, which then freezes on the next render with nothing written to
  the help line. Turning the setting off during the wait freezes at the next
  render, and on during a wait for a fresh frame keeps the reading waiting for
  the retries, either way on the same reading, with nothing started over.
  While the freeze waits the help line holds only the wait's text, also across
  a blink, with the setting off as on (a reading that blinks while it waits
  for a fresh frame freezes on its return without the session's text for a
  solution on screen), and with the setting on a reading with nothing to retry
  is not held. A live capture keeps a
  fresh verified frame with its reading, outline and bar but no solution, and
  otherwise the frame on screen without a reading, or the last frame scanned
  while no frame is presented, with the turn the help line names (a sideways
  page's frame held past half a second old; none once the line names none);
  while a solution waits to
  freeze, the shutter freezes it on its own frame, also one older than half a
  second, and saves it with the solution; right after Clear it waits until a
  frame reported after Clear was scanned, in that camera session only. A frame
  exactly half a second old is fresh, for the capture, the freeze and the help
  line, which then says nothing about a wait, and the freeze's wait ends at
  exactly three seconds. A retry that outlasts the three seconds neither holds
  the freeze nor takes the wait's text off the help line, and its late reply
  changes nothing; the shutter during a retry freezes the solution and saves
  it; a retry that changes a clue withdraws the solution, and the reading is
  solved again and frozen with the new clue; with a solver that solves the
  grid, a changed clue whose solve outlasts the wait keeps the view live until
  it answers and freezes with the new solution, and one that leaves no
  solution never freezes the old one. A reading retired before it froze leaves
  the next one its own three seconds, on old frames and with the setting on. A
  verification answered after a newer snapshot's (the production tracker's
  answers held and handed over newest first) leaves the newer one adopted. A
  retry's progress stays off
  the help line, which names the retry once, or keeps the wait's text. From its first frame the camera records the setting
  with the scan's settings in the diagnostics.
  `live-session.test.js` covers `refining`, `keep` (the line held as it
  stands), the counted status without automatic solving, the one that names
  Play where Play is why nothing is solved, and hiding with
  nothing ever found (no loss clock, nothing written), a merged retry that
  changes a clue (the solution withdrawn, the changed puzzle solved, and no
  solution kept when it has none; a clue read as before keeps the solution), a
  finished retry that waits for its own frame and is dropped five seconds
  after it finished, the messages for boxes guessed from the grid's size, a
  page that does not fit the type set by hand (not solved, and its line before
  a conflict's, an unread mark's, the counts' and the wait's, after a turned
  page's), the type named where Automatic detection's reading has no solution,
  the missing clues of cages, and the turn cue (`turnedPage`: sideways and upside down in place of "Move
  closer" and the wait for a clearer frame, and after a retry that found
  nothing new, a merged retry and the last one, for no solution or several,
  and with solving off, also switched off with the answer on screen; nothing
  for a reading with a 2, fewer than five confident digits upside down,
  square glyph boxes, half its regions confident or fewer than six glyphs;
  the reading left as read; `diagnostic-report.test.js`: its two reasons,
  labelled, Read puzzle named for a square grid and Rotate for any other),
  the session's `turn`, the turn its help line names (kept as the
  line is kept, also once the reading is retired; none once a hold, a note or
  a new read takes the line's place), and a guessed layout named only for
  readings in conflict (an unread mark asks to move closer);
  `live-guessed-boxes.test.js` runs the production camera on a 6 × 6 grid
  under the 9 × 9 settings (the solver given 2 × 3 boxes, the frozen help, the
  no- and multiple-solution lines and the editor's note) and checks that boxes
  from the settings, a square guess and a 7 × 7 grid's are not flagged; and
  `photo-flow.test.js` the shutter drawing a live capture's stored picture on
  the panel, with that picture's label and counts, and the camera reading the
  freeze's wait from its checkbox at every call, which the diagnostics record
  with the scan's settings, each box from itself (`diagnostic-report.test.js`:
  as a boolean only), and Play from the Editing tool at every call, recorded
  beside them and told from automatic solving, which keeps its own box.
  `app.test.js` pins the checkbox's place after automatic solving, unticked,
  and runs app.js's own code to save and restore it with its neighbours.
- `live-sampling.test.js`: what the camera samples, on the production camera,
  tracker and tracking core with a fake clock, every canvas recording its
  draws, readbacks and size assignments. Aimed at no grid on a phone's
  1440 × 1920 stream, it takes one 1600-px snapshot per detection, every
  300 ms, reads back no tracking pixels, sends nothing to the tracker, adopts
  nothing and counts only those ticks in `performance.tick`, which also
  counts the ticks that only verify a tracked reading; detection gets the
  snapshot itself, and a copy only of a frame tracking verifies, whose copy
  a detection finding no grid releases at once. Closer looks: they start where the
  usual ones have found nothing for a second and a half, take a quarter of the
  time at most, count for two sizes only but for a lattice of dots, and end where a
  usual one finds the grid; one that fails or runs out of time changes nothing, and
  neither does a usual one that misses a grid only they find. A grid that may go on
  outside the picture is not read, but for those sizes, and the line names it. Once nothing is left to
  verify (a guide's grid aimed away, a failing detection, a lost reading
  retired) it is back to one snapshot per detection, and the back-off and
  the pause after tracking failures sample nothing. The scratch canvases
  are sized once while the frames keep their size (again on a new shape),
  cleared before each full-size draw, the tracking canvas asking for a
  CPU-backed context and reading a 4:3 frame back at its own shape.
  Without an adopted frame the diagnostics get the
  video's current frame, transient. On a stalled feed a capture and the
  diagnostics keep the newest frame scanned: aimed at nothing, the frame
  detection last got for itself, also beside an older adopted frame once a
  found grid is lost; after a failed anchor or verification, with nothing
  adopted, at once or late in the back-off, the frame the worker failed on;
  a late reply for an earlier frame, adopted or failed, leaves the newer
  one. An adoption and closing release it, and a detection ending after the
  camera closed, or closed and opened again, never becomes it. Aimed at
  nothing for ten
  seconds the help line carries only the detector's guidance, with no
  grid-lost reset; a stalled feed is still reported and held, a camera with
  no frame yet reports none, a stall drops the guide's proof (with reading
  paused the outline returns only with a newly verified frame), a reading
  out of view through a long stall is retired as a lost grid, and a settings
  change on a stalled feed retires the reading at the next heartbeat.
  `performance.overlay` counts a found grid's outline and nothing, also a
  guide without a reading, never aiming at nothing, also once a lost
  reading is retired, nor a closed camera (`diagnostic-report.test.js`: its
  window and allowlist).
- `live-camera-recovery.test.js`: settings changes (a change of automatic
  solving, of Play or of the freeze's wait leaves a pending detection alone;
  the previews' solver is warmed neither without automatic solving nor in
  Play, and once when either ends), the
  detection deadline, Start/Stop cycles and retired completions, with a
  controlled detector, clock and canvas, a detected grid that does not fit
  the rules (the reason held on the help line, no outline), and the diagnostics' picture while
  tracking is paused (the video's current frame, unverified;
  `diagnostic-retirement.test.js` checks that the report releases such a frame
  once encoded).
  `solver-handoff.test.js`: the solver's handoff, none without automatic
  solving or with Editing set to Play, and the page's solver released
  without automatic solving and kept in Play, whatever the box says;
  `photo-flow.test.js`: in Play nothing later in a camera session asks for
  it either (the shutter, Retake, a hidden page, Close, Escape, a capture
  taken to the board), where under Clues each opening asks once.
- `live-tracker.test.js` and `clue-recovery.test.js`: stopped workers, late
  results, failures, changed sources and manually protected cells in the
  tracking worker and targeted retries. `live-tracker.test.js` also covers
  a verification's
  deadline growing with its anchors' cells (two seconds up to three 9 × 9
  anchors, about five for one 25 × 25 anchor, at most the anchor deadline;
  only anchors the worker was asked to keep count, and none of a worker
  before a reset; a 25 × 25 grid's answer after two seconds is no failure,
  one that never comes fails at its own deadline, a 9 × 9 grid's at two
  seconds), and the pixel transport:
  the default probe (a 2 × 2 page canvas holding the four colours), the
  handshake's decision (every way to the camera's own readback, none of them a
  failure, each with its reason and time for the diagnostic report, a worker
  that has not answered the probe when its second wait ends on time replaced
  at once, its first wait that ended on time, or one that ended late, renewed
  so that the answer after it decides, each worker with a renewal of its own
  (also the one probing after a worker was replaced for missing the wait),
  the renewals bounded by the anchor deadline on a page whose timers all fire
  late, the worker after the next reset probing again and a second worker
  replaced so giving bitmaps up, and a worker that never starts failing as
  its first anchor would have), jobs waiting for it, a reset rejecting its
  waiters, every bitmap transferred or closed, the next job posted only after
  the continuation of a reply or of a lost frame (so a reset there, such as
  the freeze's, closes its bitmap rather than posting it to the ended worker),
  a frame whose bitmap the worker refuses or the camera cannot make lost alone
  (its job failing as a retired one, the worker, its transport and the queued
  job going on, the frame counted, a refused one by the worker's reason as
  well), bitmaps given up at the third such frame in a row once half a second
  has passed since the first of them (frames within it lost alone however
  many, two lost alone however far apart; every completed bitmap job ends the
  run and its span, not only a worker's first, a reset does not; the cause
  that of the last; the time from a reset until the next worker's handshake
  decides no part of the span, also for a run begun by frames made before the
  reset, for a worker that takes 600 ms to start, and with a second reset
  before the decision), a refused frame proving nothing to a later bitmap
  job's deadline, a bitmap failure after the give-up only counted (also
  before the next worker starts, however long after the first), the third in
  a row of a frame made before a reset keeping the worker after it that
  decided for the camera's own readback and giving bitmaps up after it
  (within half a second of the first it gives nothing up, and the worker
  after the next reset probes again), and giving them up at once, ending
  the worker, while that worker's handshake still runs, the other bitmap
  failures that give bitmaps up without a failure, with their causes, and the
  later ones that count (a worker that dies once a bitmap job of it
  completed, idle or on the camera's own readback: its queued bitmap closed,
  and bitmaps kept for the next worker), the core's time apart from the
  transport's, and the real worker module drawing a bitmap through a
  stand-in `OffscreenCanvas`, timed on a clock only its draw moves, and
  answering a bitmap that arrived null or drew nothing as one it cannot read
  back, with why; its answers to the probe, each decided by the real tracker
  (`no-pixels` only without a 2D context or `OffscreenCanvas`, an alpha of 254
  or a probe that drew nothing a `mismatch` with the values read back, a probe
  that arrived null or 0 × 0 or failed to draw `probe-failed`). `live-tracking-pixels.test.js`: the worker's readback (one
  canvas, sized on change, cleared, the whole bitmap drawn, closed on every
  path, and refused, with its reason, for a bitmap that did not arrive whole
  or a readback with a transparent pixel, also one only in its last column,
  its last row or a corner), and the looser check of the camera's own
  readback (lost only when transparent at every point: a partly transparent
  one, at an edge, a corner or a half, is kept). `live-frame-scheduler.test.js`
  also covers the next frame processed at once after a lost one, and no frame
  before the video has a current one.
- `live-transport.test.js`: the camera with the bitmap transport on the
  production camera, tracker and tracking core with a fake clock: no tracking
  readback on the main thread, every job carrying a transferred bitmap of a
  snapshot, the same proofs as the camera's own readback, a phone's 1200 × 1600
  snapshot tracked at 960 × 1280 in both transports (the anchor's corners
  scaled into the tracking pixels and the proofs back to the snapshot), the
  handshake's wait, a verification's readback or bitmap made inside the tick
  that sampled its frame, bitmaps closed for frames retired by closing the
  camera, the freeze, a settings change, Restart or a worker failure and for
  retired detections, a worker that dies with a verification in it and a
  frame queued (a counted failure, the queued bitmap closed, bitmaps used
  again after the back-off), verification replies too late to adopt (their
  frames released, the ones in time adopted, and at every moment only the
  queued jobs' bitmaps not handed over), a 25 × 25 grid whose every
  verification takes 2.5 s (no failure, the worker kept, from the third late
  reply in a row the help line saying that the grid takes too long to track
  live, one `tracking-late` event, the grid read once replies come in time;
  two late replies and one in time never bringing the line, the third
  bringing it at the next heartbeat, and a tracking failure's own line not
  written over by it) and a 9 × 9 grid's verification of 2.1 s still failing
  the worker at two seconds, verifications that reject every
  anchor, one frame lost to its bitmap during a tracked reading (refused,
  drawing nothing, of another size or not made: no restart, no new worker,
  the reading not read again and its outline never gone, the view never off
  the live tier, the export still saying `probe` and counting the frame, a
  refused one by the worker's reason; `diagnostic-report.test.js`: those
  counts, numbers only, kept across a reset, and taken between verifications
  without touching the latest one's frame or the metrics), two of every three
  frames lost (bitmaps, the reading, its outline and the live tier kept, also
  at 30 frames a second), a burst of bitmap failures shorter than half a
  second at 30 frames a second (bitmaps and the reading kept, though it lost
  three frames in a row) and a failure that lasts (bitmaps given up once half
  a second has passed since the first loss), a queued frame replaced by a
  newer one not hurrying the next sample, a frame lost after the camera
  closed adding nothing to the next scan's diagnostics, a readback of the
  camera's own with no picture lost alone during a tracked reading, one or
  two in a row, and again a verification later (no blink of the outline or
  the counts, the live tier kept, counted), and while aiming (no anchor built
  on one, the export counting it before any verification), a video that
  keeps having no picture read back at the sampling interval after two
  hurried samples, not at its 30 frames a second, the first two such frames
  after bitmaps were given up hurrying their samples as well (the bitmap
  frames lost before the give-up are not counted with them), and the
  restart once frames are lost in every frame (at the third,
  once, at once, without a failure, back-off or Restart, the export counting
  the third at the give-up, the detection in flight abandoned rather than
  cancelled, a waiting candidate discarded and the outline gone before the
  next frame, no anchor of the old worker asked for, the frame the bitmaps
  were given up on kept as the newest picture scanned, the grid read again,
  and the cause in the export). Bitmaps that are
  not their snapshot's size, or draw nothing in the worker's reader, are lost
  until bitmaps are given up at the third in a row: no anchor or proof is
  built on one, and a grid that moved after its reading freezes where it is.
  A worker stuck on its probe, or dying on its first bitmap job, leaves the
  grid read on the camera's own readback (after a Restart a new worker probes
  again, and a second stuck one gives bitmaps up); a bitmap that cannot be
  made for a frame the freeze retired is lost alone, leaving the frozen view,
  counted at once in the frozen scan's export, and the scan after Clear
  probes for bitmaps again; two lost as the view freezes and one after Clear
  half a minute later are lost alone too, the scan going on with bitmaps,
  also when the worker after Clear takes 600 ms to start and when the video's
  frame size changed while frozen (a second reset at Clear's first tick).
- `ocr-engine-reuse.test.js`: one OCR host across warm-up and reads, prompt
  rejection of superseded reads, the two-second replacement of a stuck call,
  disposal, the exact-image cache, cooperative cancellation, geometry-worker
  reuse and provisional readings that never start a solve.

Browser suites, in Chromium and WebKit (where each runs is in `TESTING.md`):

- `live_camera_regressions.cjs` gives a real canvas-backed MediaStream to the
  production camera with Tesseract, the solver and real IndexedDB: the video and
  the canvas over it sharing one box on a phone, a tablet and a desktop
  screen, with touches reaching the canvas, not the video; automatic
  solving without closing the camera, with no camera frame drawn on the canvas
  before the freeze and exactly one at it, the frozen solution (video paused
  behind the still and attached, the camera track still on, the picture
  unchanged, the chip's contrast), a live capture without automatic solving
  (the playing video, the outline and the legend counts; a fresh verified frame
  stored with its reading and shown exactly as stored), the camera with
  Editing set to Play and automatic solving ticked (it only reads: no solver
  started from the tap that opens it, nothing frozen three seconds on, the
  help line and the export saying why, the reading kept by the shutter, Play
  still on with the camera closed, and the page's own solver the page's
  and warm while the camera reads and once it has closed), the freeze's wait for
  clearer clues, off by default (a solved reading with a retryable yellow clue
  freezes without waiting for its retries) and ticked through its checkbox
  (saved, restored after a reload, recorded in the diagnostics, and holding
  the same reading for three seconds with the wait's text), the scan's
  diagnostics naming its tracking transport after the freeze (`bitmap` in
  Chromium), Clear without a new
  getUserMedia, an app switch while frozen
  (camera off, picture kept, Clear asking for the camera again, Save picture
  without a camera), the frozen action row on a 320-pixel screen with and
  without Start preview and a legend no larger for its counts, exact shutter
  pixels, review gating, reload and
  delete, motion and uncertain readings. It also runs
  `review_safety_regressions.cjs`, which changes and erases clues after solving
  (the frozen view keeps its frame and reading until Clear, which reads the
  change afresh) and during delayed reads and searches in both ink polarities,
  keeps the jitter and brightness controls, checks faint mixed-contrast clues
  and verifies a deletion again after reloading, with camera completion
  callbacks controlled so races reproduce. That suite in turn runs
  `structural_capture_regressions.cjs`: horizontal and vertical inequality flips
  and erasures, cage labels and walls, lighting and jitter controls, pending and
  solved (frozen until Clear) overlays, capture metadata, delayed encoding,
  conversion and database opening, reload after deletion, newer captures with
  identical timestamps, and two real tabs sharing IndexedDB and Web Locks. It
  includes 36 grey-sign cases per engine (RGB levels 150, 205 and 210, both
  orientations, flips and erasures, during reading, solving and solved display),
  and feeds the two newspaper crops in `Examples/BrowserScanner/Newspaper` as
  camera frames: a quarter- and half-pixel shift, four levels of noise, both
  together and a six percent brightness change must read as the same print,
  while an erased clue, a changed grey sign (also under shift and noise) and an
  added cage wall must read as changed.
- `live_motion_regressions.cjs` drives a real canvas stream through production
  detection, camera and session logic and Tesseract, with continual jitter and
  an animated background. It uses the 22-clue pattern from a reported screen
  failure, rendered independently (the user's photograph is not committed),
  delays real OCR to expose cancellation starvation, waits for completed rather
  than provisional readings, covers and uncovers the grid and changes one clue,
  and checks captured metadata; out-of-grid pixel witnesses in the frame the
  camera adopted (`adoptedFrame()`) prove that scene changes reached the
  verified frame, and a pending cancellable solver stub
  isolates retention from repeated-search backoff. It also measures
  static/self and translated-anchor tracking on the twelve Lexski images, which
  is tracking coverage, not detection or digit accuracy. Those come from
  `live-fixtures/` (see "External pictures"); without it the suite says in its
  log that it skips them, records `corpus: { skipped: ... }` in
  `live-motion.json` and passes on the rest.
- `live_recovery_regressions.cjs` blurs one printed clue to simulate lost focus
  (a Gaussian of 2.5 px, only where no structural strip of the content
  comparison samples) and makes it clearer (1 px) in the next phase, through the
  production camera, detector, tracking worker and Tesseract. The scene keeps
  the reading's flag and the same-print decision well inside their limits at
  any digit offset of up to 3 px, in both engines. No OCR values,
  confidence, uncertainty, quality scores, corners or identity proofs enter the
  pipeline; reference values only score the output. A real targeted reply can be
  delayed to test a changed puzzle, and paused playback tests the freshness
  heartbeat; raw values, flags, calls and scheduling statistics are kept in
  `live-recovery.json`.
- `live_features_regressions.cjs`: the real worker in both transports (the
  one its handshake decides, a bitmap in Chromium, and the page's own
  readback): transfer and queue behaviour, the same verdicts and corners within
  0.05 px, on a 500 × 500 frame tracked at its own size and on a 1600 × 1600
  copy scaled to 1280 × 1280 (in the worker from its bitmap, or on the page);
  where the handshake decides for bitmaps, the same pixels (the worker's reader
  against the page's readback, within 2 per channel) and, in one real worker,
  an anchor built on a bitmap verified on the page's readback of the same
  frame, and the reverse, each at its anchor's corners within 0.05 px (a
  worker that drew scaled bitmaps 4 px off fails both, which the verdicts
  alone passed); selected-cell Tesseract calls, identical-crop skipping and
  diagnostic download privacy.
- `live_noise_regressions.cjs` runs automatic type and grid detection, the real
  tracking worker and Tesseract on a continually re-noised grey and blue
  synthetic board, then covers it and changes a digit; labels score output only,
  and no user photograph is committed. The first reading must match the board;
  the one after the change must read the new digit, leave every blank cell blank
  and flag any other clue it gets wrong: it reads one new noisy frame, and on
  some frames the OCR misreads a clue and flags it (CI's Chromium took the 5 in
  cell 75 for a 3 in 3 of 33 runs), while the suite's reader makes no targeted
  re-reads. Where the handshake decided for bitmaps it also loses frames on
  purpose (the page's `createImageBitmap` turns the next frames into a bitmap
  that reads back transparent, which the worker refuses, or a 1 × 1 one, which
  the camera refuses): one of each during the tracked reading, which stays, read
  once, on bitmaps, and one right after the change, which must still retire the
  reading as changed content (as CI's WebKit once lost a frame there).
  Diagnostics without imagery cannot establish an exact visual cause.
- `live_soak_regressions.cjs` runs twenty camera sessions per browser with
  resolution changes and delayed replies from the real tracking worker, with
  controlled video clocks and OCR, so only resource ownership is measured:
  worker counts, owned timers and source and scratch buffers must return to zero
  after each Stop, and every ImageBitmap the page made must have gone to a
  tracking worker in a message it accepted or been closed, none left with
  pixels. It is not a heap benchmark.
- `external_replay_regressions.cjs` replays the first three hash-selected Lexski
  test entries through automatic detection, tracking and real OCR; reference
  corners and values never reach the recognition path. Its report keeps no-read
  and quality rejections, errors, natural uncertainty and cell-level scores, and
  treats ambiguous pencil marks separately from printed givens. It records
  coverage, and it is also a gate for acquisition: the two clean pinned
  photographs (`mqec6cb3dm0d1` and `zhudyie50d0d1`, by hash and dataset
  revision) must complete an 81-cell reading in each engine within the
  25-second window, while the third, harder picture may be declined. On the
  hosted runners they read in 2.6-7.4 seconds.
- `ocr_latency_regressions.cjs` reads the two newspaper crops five times on one
  Scanner and records cold and warm read times, the time to the first
  provisional reading, worker counts and cache hits; it asserts engine reuse and
  zero unflagged discrepancies, fails on its pages' uncaught errors and on a
  page or browser that ends without its asking (`web/TESTING.md`), and reports
  rather than enforces wall-clock times. It runs every engine `BROWSER_ENGINES`
  selects, also after one has failed. `OCR_BASELINE_SITE=<other _site>` times
  a second build in the same browser session for an A/B comparison. The OCR
  quality suite records retries and keeps its accuracy and
  zero-unflagged-discrepancy requirements.

These fixed cases are regression controls, not a representative corpus or an
accuracy gain.

## Limits

Tracking and content checks can conservatively reject a blurred or aliased
frame, which hides overlays rather than inventing confidence. Large motion is
handled by redetection, not unbounded registration. A large grid on a slow
phone may take longer to verify than the two seconds a verified frame stays
current: the camera then says so and asks for a saved picture rather than
showing an older frame (no live suite covers grids larger than 9 × 9; the
unit tests' simulation does). No neural network or
solver-derived recognition is used, and the higher-detail checks are not a
speed-up. Report registration coverage, retention, time to first reading,
cancellations and false stale displays separately from static digit accuracy.
Arbitrarily tiny, blurred or occluded marks may be indistinguishable; results
stay provisional, and the user reviews recognised clues and rules.
