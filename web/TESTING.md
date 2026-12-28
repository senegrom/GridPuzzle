# Browser acceptance and recognition measurements

The deployment build tests the actual solver and OCR WebAssembly in both Chromium and mobile WebKit; it substitutes neither. Browser versions and raw scan measurements are recorded in the uploaded report artifact.

None of these suites is a physical-phone test: airplane mode on a real iPhone, autofocus, the installed camera, storage eviction, VoiceOver and device speed or memory need hardware. Generated fixtures are regression baselines, not claims about arbitrary photographs, handwriting or publisher styles.

## Recognition is measured before correction

For scans with at most 150 numeric crops, each narrow digit is read three times: in the sparse-text atlas, and on its own as a single character from its binary crop and from its grayscale crop. The readings vote; unanimity of at least two readers clears the review flag, any disagreement or a lone reading keeps it. Across eight fonts in Chromium and WebKit this raised clean correct readings from 364 to 453 of 480 digits and removed the only unflagged misread.

Generated acceptance fixtures record raw cells, confidence/review flags and discrepancies **before** manual correction. A wrong or missed clue without a review flag fails. The generated browser suite also requires exact transcription of a binary 4×4 Sudoku and a Numbrix grid with multi-digit clues. Unit regressions verify complete glyph grouping with speckle removal, threshold-boundary pixels in both polarities, and correction of invalid Str8ts/Kakuro readings and incompatible KenKen cages without weakening import or solve validation.

The deployment also runs two real user-provided newspaper crops from `Examples/BrowserScanner/Newspaper/` through the same production scanner and self-hosted Tesseract.js path. `newspaper-regressions.json` compares the raw transcription with hand-checked `ground-truth.json` and fails on any unsafe unflagged discrepancy or incorrect Str8ts black-cell geometry. An earlier baseline run of the 2026-09-07 fixtures in Chromium 153.0.8010.12 and WebKit 26.6 recorded:

- shaded Sudoku: **24/24** printed values correct, no structural black cells, no unsafe discrepancies;
- Str8ts: **19/20** printed values correct, exact 22-cell black layout, with the one missed white-cell clue flagged for review and no unsafe discrepancies.

That historical run's generated suite read all baseline, serif, shifted and 4×4 values exactly in both browsers. Chromium also reads the perspective/shadow case 30/30; WebKit reads it 29/30 and flags the miss. Current measurements are in the workflow reports, and production code never substitutes fixture answers.

Automatic classification is treated as a trust boundary: automatically identified puzzles remain `needsReview` until their rules are confirmed. Str8ts black cells are structural data and remain review-gated even when OCR is otherwise clean.

## How the browser suites run

Most suites in `scripts/` are built on `scripts/harness.cjs`: `serve()` starts
a static server for the built site on a port the system picks (under
`/GridPuzzle/` through the `_preview` link when a suite needs the Pages path),
`engines()` runs the suite in Chromium and WebKit on a fresh phone-sized
context with the service worker blocked, collects the uncaught errors of every
page the suite opens, asks for a screenshot of an engine whose suite fails or
whose pages throw or end, and writes one report per
engine under `browser-artifacts/`, `temporaryDirectory()` makes a folder of a
suite's own under the system temp, and `baselineSite()` builds in one the
two-root directory the paired suites use to compare the scanner with a pinned
earlier one. The harness stops its servers and removes those folders as the
process exits, on a signal too.

The server is a short Node program, the text of a function in
`scripts/watch.cjs`, which `serve()`, `detect_benchmark_regressions` and the
corpus benchmark runner start with `node -e` (`staticServer()`). Python's
`http.server`, which the suites had before, lets five connections wait: when it
lost the processor for a moment, Windows refused a browser's further
connections at once, the page lacked a module, and the suite stopped at a page
load that "did not become ready" (8 of 26 loads at 75 to 100% CPU). A Node
server lets 232 wait on Windows 11, and none of 80 such loads failed. A browser
also keeps its connections to it, where Python's server took a new one for each
file. `tests/static-server.test.mjs` runs the server: what it answers, and to
this machine alone, 64 connections at once while it cannot take them, and the
corpus runner's start of it.
`web/tests/static-server.test.js` runs `serve()` on it.

A report starts as `{ browser, version, errors, ended, cleanupErrors }`, the
suite adds what it measures, and `status` says `passed` or `failed`, with the
failure's stack in `failure`. `errors` and `ended` are kept by `watch()`
(`scripts/watch.cjs`, which the harness exports) for the browser and every
context and page the suite opens on it, and `cleanupErrors` by the close that
ends each engine, by each close of a context that a suite opens and closes
itself: those of `photo_read`'s offline-install, stale-build and lost-file checks,
`browser_smoke`'s startup-cancellation check, each of `ocr_latency`'s variants
and `harness_regressions`' WebKit "carried-on" case, and by the close of
`structural_capture`'s second tab (see below). `errors` holds the pages'
uncaught errors: the suite's own page's by their message, and any other page's
as `<message> (<url>)`, with
that page's URL (`structural_capture`'s second tab, the paired suites'
baseline pages, the pages `stale_build_checks`, `lost_file_checks` and
`import_safety_checks` open in contexts of their own); no suite listens for page errors itself, so
each is collected once. `ended` holds what ended a page without the suite
asking: `page crashed`, `page closed`, `context closed` or `browser
disconnected`, each with the `seconds` since the browser was launched and a
page's `url`; a close the suite or the harness asks for (`close()` on the
page, its context or the browser) is not recorded. Either of these two lists
fails the engine, also when the suite
carried on, and what ended leads the failure in the report, in the log and in
the error the run ends with, one line before Playwright's message:
`<event> <seconds> s after launch (<url>)`, joined by semicolons. Playwright
gives a crash no reason, and the call a crash interrupts fails with `Target
crashed` in Chromium, but in WebKit with the `Target page, context or browser
has been closed` of a lost browser's calls: all that `live_noise`'s WebKit
failure in run 39571397193 said. A lost browser's interrupted call can fail
before Playwright reports the closes behind it, so a failure that says its
target is gone (`Target page, context or browser has been closed`, `Target
crashed` or `Page crashed`) waits for that news, until the browser has
disconnected and for at most a second, before it is led; any other failure
is led at once, so that the screenshot shows the page as the failure left
it. `ended` is written with the report after the browser is closed, so it
can also hold what ended after the failure was led. The suites that launch
browsers of their own (`browser_smoke`, `solver_update` and `ocr_latency`,
which keep all three lists in their own reports and fail on each, with `ok:
false` for a `status` of `failed`, and
the detection check inside `scanner_settings`, which fails on its page's
errors and whose record leads its failure in `scanner-settings.json`) watch
them the same way. `ocr_latency` also runs as `engines()` does: every engine
`BROWSER_ENGINES` selects, also after one has failed, with its report
written after each and the first failure rethrown after the last.
`harness_regressions.cjs` checks all this in real browsers, except a call
interrupted by a lost browser (see its "lost" case below), and
`web/tests/harness-watch.test.js` checks the records and the wait with
stand-ins for Playwright's objects (`web/tests/playwright-stand-ins.js`),
and that every script that launches a browser watches it, fails on its
pages' errors, opens its contexts inside its `try`, closes it through
`watch()` and keeps all three lists in a report that names the browser's
version, written right after the close; `web/tests/ocr-latency.test.js` runs
`ocr_latency` on the stand-ins.

The close that ends an engine cannot hold a run up. `browser.close()` alone
can wait for ever: Playwright kills a browser that has not closed after 30
seconds, but sets no limit on what it waits for after that, and in one of 37
local runs of `harness_regressions`, with the host loaded, the WebKit "lost"
case left a process waiting for a close that never came, with no WebKit report
and no word of why, which had to be killed by hand; on CI only the job's
timeout would have ended it. So a suite closes a browser through the
`close(name)` of what `watch()` returns, which waits for 30 seconds
(`CLOSE_LIMIT` in `scripts/watch.cjs`). That limit covers this close and,
since November 2026, every close of a context that a suite awaits itself:
those of `photo_read`'s offline-install, stale-build and lost-file checks, which come
before a server's stop, `browser_smoke`'s startup-cancellation check, each of
`ocr_latency`'s variants and `harness_regressions`' WebKit "carried-on" case;
and the close of a page that a suite awaits itself, that of
`structural_capture`'s second tab (see below). It covers no other call: on a
browser that is up but stuck, Playwright sets no limit on `page.evaluate()`,
`page.setViewportSize()`, `page.close()` or `context.close()`, so a suite's own
call that Playwright gives no timeout, such as `page.evaluate()`, can still
wait there for ever, but for the reads that `live_camera` makes of its page for
its report, in its engine's `catch`, and those that `live_motion`,
`live_noise`, `live_recovery`, `external_replay`, `solver_update` and
`browser_smoke` make of theirs in a `catch` or a `finally`, a fixture's stop
among them, the one that `browser_regressions` makes of its page when its
camera-ownership check's wait for the solve fails, and the calls that put the
page back after some steps of `live_camera`, `browser_regressions` and
`scanner_repair`, which have had a limit of their own since November 2026
(`READ_LIMIT`, below). On a browser that has gone they end at once.
The hang below is the exception: with a WebKit child still holding the pipes,
a closed page's calls end at once, but `context.close()` and `page.close()`
wait as `browser.close()` does, and so does `page.evaluate()` on a page still
open. A close that rejects or runs out of time is printed on
stderr after the engine's name and kept in the report's `cleanupErrors`, the
list of strings the corpus reports have, as `browser: browser cleanup timed
out` or `browser: <its error>` (`context: …` for those contexts, `page: …`
for that tab); the list is empty after closes that worked.
Such a cleanup failure says that the browser, one of those contexts or that
tab did not close when asked. It says nothing against what the suite checked
before that, but a run that leaves a browser behind has not passed: an engine
that passed fails, with the cleanup failure in `failure`, and an engine that
failed keeps its own failure first. Every engine still runs, and its report is
still written. Just before that close, `engines()` also fails an engine that
passed whose suite's `finally` cut reads of its page short or saw them fail,
with no screenshot either (see the reads after a pass, below); that failure
then comes first. In `harness_regressions`, whose `attempt()` keeps what is
printed through `console.error` during a case for that case's own checks, the
line, the browser close's or the "carried-on" case's context's, stays there
and does not reach stderr; the case then fails, and stderr shows its failure,
`<case>: <engine> closes`, with the list, such as `browser: browser cleanup
timed out`. The detection check inside `scanner_settings` closes its browser
through the corpus runner, whose report must have no `cleanupErrors`.

The run must then still end, and a process that gave up on a close may not
end by itself. Probed on real browsers on Windows, with nothing sabotaged: the
hang above is WebKit's web process staying on after the browser's main process
has exited. It comes on a loaded host when a call is in flight to the page as
the close comes. WebKit's child processes inherit the
main process's four stdio pipes, and Node, and with it Playwright's close,
waits for those pipes, so it waits for as long as that child lives: past half
an hour here. Playwright's kill after 30 seconds goes to the main process,
which has gone; on Linux it goes to the main process's process group, which
takes the children too. With the browser still up, its pipes and its process
keep Node alive in the same way. Playwright has no public handle on any of
this, so the last step of a suite's run, in `main()` and at the end of the
suites with browsers of their own, is `exitIfUnclosed()`, which after a close
that failed, and only then, exits the process with its exit code, or with 1 if
the suite made nothing of the failure. By then the reports are written.
`process.exit()` still runs what listens for the process's exit: the harness's
clean-up, and Playwright's, which kills every browser it launched and has not
seen end. On Windows that does not reach a child whose main process has gone:
it stays behind after the run, with its empty temporary directories, until it
ends by itself or someone ends it. A browser still up at that exit can also
leave its temporary profile, if it has not let go of it in time. A runner that
requires a suite or calls its `run()` keeps its process, and ending it is then
up to that runner. `harness_regressions.cjs` checks all this on real browsers,
in a process of its own, `web/tests/harness-close.test.js` the close and the
process's end with stand-ins, `solver_update`'s and `browser_smoke`'s too.
`main()` runs a suite, and `exitIfUnclosed()` ends its process, only when the
suite's file is the program's entry point, which both read as they are called,
from the `require.main` of a require function made then
(`createRequire(__filename).main`). Node gives a require function, as its
`main`, the CommonJS module it runs as the program's entry point, whichever of
its loaders loads it, as it makes the function, and does not change it later:
a module's own `require`, made as the module loads, has an undefined `main` in
a module loaded before the entry point, while a require function made at the
call has the entry point. So with the harness, or `watch.cjs`, loaded before
the suite by a preload (`node -r`, `NODE_OPTIONS=--require` or an `--import`)
they still run the suite, and end its process, as they would without one. A
preload of the harness given through `NODE_OPTIONS`, with `--require` or
`--import`, also loads it into the Node processes the run starts, which inherit
the environment, and there its signal listeners come first: the real corpus
command of `scanner_settings`' detection check is then ended at once on its
signal, before its own listeners can save its report, and that check fails.
Such a run is not the run without the preload. A preload of `watch.cjs` alone,
which takes no signals, changes nothing there.
Until November 2026 both asked their own `require.main`. With the harness
preloaded, `main()` then never ran a suite, whose process exited with 0; and
with the harness or `watch.cjs` preloaded, the process of a suite that calls
`exitIfUnclosed()` itself, as `browser_smoke`, `solver_update`, `ocr_latency`
and the corpus benchmark commands do, was not ended after a browser that would
not close, which can hold it for ever. For a time they then read
`process.mainModule`, the same module, which Node's documentation deprecates in
favour of `require.main` (DEP0138), though Node prints no warning for it, even
under `--pending-deprecation`. A module's `id` would not do: it is `.` for the
entry point only when Node's CommonJS loader loads it, not when an `--import`
has the ESM loader do so.
`web/tests/harness-main.test.js` checks this with stand-in suites, started as
they are, through a link to their folder and with the harness or `watch.cjs`
loaded first in six ways, and required or imported by a runner. It also fails
if `mainModule` appears anywhere in the text of the harness or of `watch.cjs`,
in code, a string or a comment. It starts those suites and runners under
`--pending-deprecation` and `--throw-deprecation` as well, where a deprecation
warning from either read ends a process that neither function ends, such as
that of the ES module that imports the suites: Node gives such a warning only
once the code that raised it has run on, by which time `exitIfUnclosed()` may
have ended the process.
`corpus/benchmark-runner.cjs` shares the timed clean-up, with this limit, or a
shorter one once a signal has come ("Puzzle image corpus and benchmarks"), and
this end of the process: a browser its clean-up gives up on is marked with
`markUnclosed()`, and the two benchmark commands end with `exitIfUnclosed()`
too.

A signal ends a suite's process at once, through `process.exit()` as well, so
that both clean-ups run: the harness listens for SIGHUP, SIGINT, SIGTERM and
SIGBREAK, and the process exits with 128 and the signal's number (129, 130, 143
or 149). SIGHUP is a terminal that goes away, or on Windows a console window
that closes; SIGBREAK is Ctrl+Break, which only Windows raises (Node lets every
platform listen for it, and elsewhere nothing emits it). Windows ends a process
on a closing console about five seconds after the process hears the close,
whatever it is doing, so both clean-ups have that long. Until November 2026
the harness listened only for SIGINT and SIGTERM. While a browser was up, a
SIGHUP went to Playwright's own handler alone, which closes the browser under
the running suite, so that its engine failed and the next engine started; with
no browser up Playwright has no handler, and a SIGHUP, like a Ctrl+Break at any
time, ended the process at once (on Windows with 0xC000013A), with neither
clean-up run. Playwright's handlers are still on in every suite's launch and do
not act now: the harness's listeners come first, as a suite loads the harness,
and end the process in the same emit.

The process then ends without the suite's `finally`, so what a suite would
remove there is the harness's to remove. A folder a suite makes itself under
the system temp comes from the harness's `temporaryDirectory(prefix)`, which
registers it with the clean-up at the process's exit, and the suite's `finally`
removes it with that folder's `remove()`: the folder `harness_regressions`
serves, the corpus `detect_benchmark_regressions` writes and the
offline-install check's, as well as `baselineSite()`'s. The exit stops the
servers first and then removes the folders, so that a folder a server serves
goes after it: on Windows, while a file the server was serving is still open,
the removal tries again five times, each after a wait 100 ms longer than the
last, before it fails, and on Linux and macOS a folder in use goes all the
same: what keeps one there is something else, such as a folder inside it,
with files in it, that the process may not write to (unless it runs as root),
or an immutable file. A folder that will not go is named on stderr, with why,
and fails the run: an exit code of 0 becomes 1, and a suite's own code or a
signal's stays. The line goes to stderr itself, since a signal can come while
a suite has replaced `console.error`, as `harness_regressions` does while each
case runs. The exit then goes on to the other folders, and what listens for
the exit after the harness still runs: Playwright's listener, which kills the
browsers it launched, and inside `scanner_settings` the corpus runner's, which
stops the detection check's server. A removal that fails in a `finally`
leaves the folder to the exit, which tries again. A process killed outright
(SIGKILL, or `TerminateProcess` on Windows) runs no clean-up, and its folders
stay. Until November 2026 those three folders stayed after a signal, and a
folder that would not go at the exit ended the clean-up there, since Node
calls no listener of an event after one that throws: the folders after it
stayed, and neither Playwright's listener, which kills the browsers it
launched, nor the corpus runner's ran, so that on Linux and macOS the
detection check's server, and a browser still up when a signal or a close
that failed ended the run, could outlive it. A run that had set its exit code
to 0 even passed.
`web/tests/harness-close.test.js` raises each of the four in a suite's process,
with a server up that serves a folder the suite made itself, and a temporary
directory from `baselineSite()`, and checks the exit code, the server stopped
and each folder then removed once. It also checks each in two suites that
only load the harness, as `ocr_latency` and `solver_update` do, which call
neither `serve()` nor `main()`. Each adds a listener for the signal, as a
launch adds Playwright's, before it calls anything of the harness's. The first
then has the harness make it a temporary directory; the second, like
`ocr_latency` and `solver_update`, makes nothing of the harness's at all. Then
each calls what listens for the signal itself, at once, on every platform:
Node hears a real signal only once the running code has run on, which would
give a harness that listened a moment late, at a call into it or a tick after
its load, the time to come first. The test checks the exit code and that the
launch's listener never hears the signal, and in the first that the directory
is gone. The second passes only if the harness listens as soon as a suite
loads it. The test then raises each signal in the three places, on stand-ins
and each held where its folder is in use, so that the folder is there when
the signal is heard, on Linux too: `harness_regressions` as it starts its
server, the offline-install check as its page opens the check's site, and the
detection check, in a process that loads the harness first as
`scanner_settings` does, as it starts its server. It checks the exit code,
that the folder was made in the system temp, which the test sets apart from
the folder the process runs in, and that it is gone. A suite that ends by
itself shows that `remove()` takes a folder at once and only once,
`baselineSite()`'s too, and that the exit takes what is left, retrying as
above, a folder whose first removal failed too; one that passes with a folder
that will not go at the exit either exits with 1 and says why on stderr. With
a folder that goes after that one, a third that will not go either, and a
listener of the exit that the suite adds after the harness's, as a launch adds
Playwright's, the exit names on stderr the two folders that stay, in turn and
each with why on a line of its own, removes the one between them and lets
that listener run, however the suite ends: a run that passed, with its exit
code unset or set to 0, exits with 1, and one that failed with a code of its
own, or that one of the four signals ended, keeps its code. The lines also
reach stderr when the signal comes with `console.error` replaced.
`harness_regressions` without a browser, and the detection check with a
server that exits at once, fail by themselves, and the test checks that their
own `finally` removed their folder before the process exits. When the first
removal of the folder `harness_regressions` serves fails, the suite still ends
by itself, since its `finally` stops the server first, and the exit takes the
folder.

Real runs here, on Node 22 with the host at 96 to 100% CPU where it was
recorded, sent a real Ctrl+Break (`GenerateConsoleCtrlEvent` with
`CTRL_BREAK_EVENT`) to a console of their own, or closed its window
(`WM_CLOSE`), during `harness_regressions` (3 runs of each, before the change
and after it) and during a short suite on the harness that has a temporary
directory from `baselineSite()` and waits on a live page (4 of each). Either
event reaches every process on that console, the server and the browsers too,
and no process of any run stayed after it. Before the change, all 7 Ctrl+Break
runs ended at once with 0xC000013A, each leaving Playwright's folders in the
temporary folder (Chromium's profile in 6), and the short suite's 4 its
temporary directory too. A closing console reaches Chromium's processes first
and the suite's only once they have gone. In 5 of the 7 closes the suite then
went on to the next engine, with its server gone, and WebKit's page failed: 4
of those runs ended by themselves with exit code 1, and Windows ended the
fifth, as it ended one more before it got that far (0xC000013A); in the seventh
no browser was up, and the process ended at once. With the change, the 7
Ctrl+Break runs ended with 149, 0.3 to 1.6 s after it was sent, and the 7
closes with 129, each by itself before Windows could end it, 0.05 to 8.6 s
after the window closed: 5.4 s or more in each of the 4 with a Chromium page
open and waiting, since Chromium's processes hear the close first. Nothing of
the harness's or of Playwright's stayed, but in one close the profile of a
Chromium that was closing as the window closed: Playwright removes a profile
once its browser has exited, and the process's exit came first. A close while
a Chromium is starting can leave Playwright's folders too: in 1 of 5 later
closes here, at 95 to 100% CPU, it came during Chromium's launch, and its
folders stayed.

The same events, sent on Node 22 with the host at 18 to 100% CPU where it was
recorded, measured the folders that suites make themselves, 3 times in each
case before the change and after it. They were sent in `harness_regressions`,
whose folder is there for the whole run, 0.1 to 0.6 s after its first page had
loaded; in the detection check inside `scanner_settings`, 1.6 to 2.9 s after
the check's browser had launched; and in `photo_read`'s offline-install check,
0.4 to 2.9 s after the check's page had opened, with each `page.evaluate()` a
second late so that the check, which took 0.6 to 1.2 s from that page to its
context's close in 4 runs without that delay, was still running. In these 36
runs the suite heard each Ctrl+Break within 0.01 s of it and each close within
0.2 s. The Ctrl+Breaks ran with both engines, and 15 of the 18 came in
Chromium's. Each close during one of the two checks came in WebKit's
(`BROWSER_ENGINES=webkit`), since Chromium's processes hear a close before the
suite's (above): in 8 closes in Chromium's engine during the two checks, 4
before the change and 4 after it, the check failed as its browser went, and its
own `finally` removed its folder 0.08 to 0.36 s before the suite heard the
close. Every run ended with 149 or 129, and no process of any run stayed.
Before the change the suite's folder was there at the event in all 18 runs and
stayed in 17. In the 18th, a close during the detection check reached the
corpus command that the check runs in a process of its own before it reached
the suite: the command ended, the check failed on the report the command had
not written, and the check's own `finally` removed the corpus. After the change
the folder was there at the event in 17 of the 18 runs and stayed in none; in
the 18th, Chromium's suite page had waited out its 20 s limit under load, and
the Ctrl+Break came in WebKit's suite page, before the offline-install check
had made its folder. In 18 more runs after the change that timed the exit, at
27 to 100% CPU, the exit removed the suite's folder in 17, 0 to 13 ms after it
began; in the 18th the close reached the corpus command first, as above. 26
more runs, with the events at other points of the same three places and the
host at 13 to 100% CPU, agreed: before the change all 12 left the folder; after
it, in 13 of the 14 the folder was there at the event and the exit had removed
it 1 to 17 ms after it began, and in the 14th the detection check had failed
by itself, its page past its 180 s limit under load, and removed its corpus
first. The harness's clean-up is the first listener of a suite's exit, ahead of
Playwright's, whose `taskkill` took 0.12 to 3.2 s of exits of 0.15 to 3.8 s in
the 18 timed runs. Windows ends a process on a closing console about five
seconds after it hears the close, so a slower `taskkill` would be cut short
there, after the folders had gone. After the change Playwright's folders
stayed in 3 of the 18 runs that measured the folders and in 1 of those 14, and
in no other: the empty ones of a WebKit that was starting as a Ctrl+Break
came, and three times a Chromium's profile.

The "lost" case of `harness_regressions` found this hang, and until October
2026 it brought the hang on itself: it closed the browser past the harness
with `page.waitForFunction()` in flight. A close that hung failed the run with
`lost: webkit closes` after 30 seconds and left a WebKit process behind on
Windows. Beside busy processes 26 of 193 such closes hung in one loop, and a
settle before the close was no cure (after three seconds, 3 of 110 still
hung). So the case now waits on `page.waitForEvent("crash")`, which stays
inside Playwright and sends nothing to the page: none of 193 hung in that loop,
and in a later loop of the case itself 8 of 230 closes failed it with the old
wait and none of 230 with the new one. It checks what it always did of a
browser that goes away while a suite waits: every engine runs, `ended` holds
the page's close, the context's close and the disconnection, the failure's
first line holds all three, and there is no screenshot. Such a wait fails as
the page closes, with the rest of the news still to come, so the harness's wait
for that news is still checked in real browsers. A call the close interrupts
is not: in WebKit it fails before any of that news, an order only
`web/tests/harness-watch.test.js` checks now, with its stand-ins, since a real
case with a call in flight at the close would bring the hang back. What is
left on a saturated host is a slow close, which needs no call in flight: 2 of
98 closes with nothing in flight took over a second. When the disconnection
comes more than a second after the page's close, the harness's wait runs out,
its own close hides the rest of the news, and the case fails on `ended`, which
holds `page closed` alone; nothing hangs and nothing stays behind. Beside busy
processes that happened in none of 279 closes as the case makes them, and in 3
of 254 with a second's settle added; in the one of those that was timed, the
main process took 3 seconds to exit and no child held the pipes.

A browser that is up but refuses a suite its context or page fails that engine
like any other failure: every suite makes its report first and opens
both inside the `try` that fails an engine, so the failure is led, the browser
closes, the report is written and the next engine runs. Until October 2026
`browser_smoke` and `solver_update` opened them before that `try`:
the browser stayed up, its pipes held Node and the run never ended, with no
report for that engine and no next one. With no page there is nothing to read,
so such a report has no screenshot and none of the page's `status` and `state`
in `browser_smoke`, and no `results` or `workerDebug` in `solver_update`, and
neither has `readsCutShort` (below). The
stale-build check inside `photo_read` has a Node server of its own, which holds
a run just as a browser does. It too opened its context and page before the
`try` that stops that server, so that the engine failed and its browser closed
and the run still never ended. It now opens them inside that `try`, and stops
the server when closing the context fails too, since that close rejects when
it is the first call to meet a lost browser. A browser that does not launch at
all ends the run there, with exit code 1 and no report for that engine:
nothing is up to hold it.
`web/tests/harness-close.test.js` runs both scripts as they are with each call
refused, on a stand-in Playwright, since the job that runs the unit tests sets
up none, and, for `browser_smoke`, a stand-in for the server on a port the
system picks, since the suite's own is fixed, and the stale-build check on a
stand-in browser.

A server holds a run as a browser does: with nothing left to stop it, the
failure is printed and the process never ends, on CI until the job's limit. So
a suite starts its server last and stops it first. What can fail comes before
the start: `harness_regressions` and `ocr_latency` read `BROWSER_ENGINES`,
`ocr_quality` and `external_replay` read their fixtures, and `ocr_latency` makes
its report's folder, before they start one. Writing a report comes after the
stop: `ocr_latency`, `live_recovery` and `external_replay` stop their server
before they write the report that ends their run, so that a report that cannot
be written fails the run and does not hold it; since November 2026
`live_recovery` and `external_replay` print that failure and still end with the
first engine's, when an engine failed (below). `solver_update` saves first, in
the last step of its run, where a failure is an unhandled rejection, which ends
the process. The stale-build check and the offline-install check inside
`photo_read` close their context before they stop their server, through
`cleanUp()`, which never throws, so that the stop follows however that close
ends: it rejects when it is the first call to meet a lost browser, and that still
fails the check (see below). The offline-install check stops its server before
it removes its folder, which can fail too. Until
October 2026 a run could be held by a name `harness_regressions` did not know,
a fixture `ocr_quality` could not read, `ocr_latency`'s folder, any of those
three reports or, in either check, a close that rejected. A real `photo_read`
run with the browser killed as the offline-install check's close started had
its report on disk at 10 s and was still alive at a 90 s bound, and
`BROWSER_ENGINES=safari` printed its error and never ended.
`web/tests/harness-close.test.js` runs every failure named here on the script as
it is, in a process of its own with nothing else to hold it, on a stand-in for
the server where `serve()` starts it; one that does not end fails at the test's
bound.

No order helps a close that never settles. With a WebKit child still holding the
pipes, either check's `context.close()` waits for as long as that child lives,
so until November 2026 the stop behind it never came: the run stayed there with
no report for that engine, its server up and the offline-install check's folder
left, until the job's limit ended it. A real `photo_read` run in that state,
with WebKit's main process killed as the check's close started and its children
kept alive, was still waiting at a 170 s bound. So each check now gives that
close `CLOSE_LIMIT`, through `cleanUp()`, as the harness gives the browser's,
and then stops its server (and the offline-install check removes its folder). A
close that rejects or runs out of time is a cleanup failure, as the browser's
is: it is printed after the engine's name and goes in the report's
`cleanupErrors`, as `context: context cleanup timed out` or `context: <its
error>`, and it fails a check that passed, while a check that failed keeps its
own failure first. Until November 2026 a close that rejected was thrown from the
check's `finally`, and so replaced the check's own failure. In the state above,
the browser's close then waits on the same child, for its own `CLOSE_LIMIT`, and
`exitIfUnclosed()` ends the run after its report is written: by design such a
run calls `process.exit()` within about 80 seconds of the check's close
starting (30 for that close, up to 20 for the failure's screenshot, which waits
for the page's default timeout, 20 seconds in `photo_read`, and 30 for the
browser's close), and Playwright's handler for that exit then runs, which on
Windows waits for a `taskkill` of the browser's processes. Measured on Windows,
one run of each check in that state, on a host at 63 to 97% CPU in samples
taken during the runs, with times on the process's own clock from that close's
start: the run ended by itself, its process's `exit` event coming 80.5 s
(offline-install) and 80.1 s (stale-build) after the check's close started,
with exit code 1, its report written with `context: context cleanup timed out`
and then `browser: browser cleanup timed out` in `cleanupErrors`, the
offline-install check's folder gone and no process Node started left running.
The same runs without the limit were still waiting when they were stopped, as
last sampled 108.3 s and 243.8 s after that close started. In Chromium that
state makes the close reject at once; a close made never to settle there ended
the run, its `exit` event 30.3 s and 30.1 s after that close started, and
without the limit the run was still waiting when stopped, as last sampled
136.5 s and 181.6 s after it.
`web/tests/harness-close.test.js` runs each check as it is, in a process of its
own, with its context's close rejecting and never settling after a pass and
after the check's own failure at its first step, and rejecting after a failure
at its last; there a timer of `CLOSE_LIMIT`'s length lasts a tenth of a second,
as the corpus command tests shorten theirs, and such timers are counted, so that
a close given any other limit fails the test.

The three other contexts that a suite closes itself had no limit until November
2026 either: the one `browser_smoke`'s startup-cancellation check closes in its
`finally`, each of `ocr_latency`'s variants, closed after its reads, and the
one `harness_regressions`' "carried-on" case opens and closes in WebKit. Each
close comes inside its engine's `try`, so in the state above the engine never
reached its `finally`: no browser close and no report for that engine, and the
run held until the job's limit. Each is now given `CLOSE_LIMIT` through
`cleanUp()` too, and a close that rejects or runs out of time is a cleanup
failure as above: it goes in that engine's `cleanupErrors`, it fails a check or
engine that passed, and its line after the engine's name goes to stderr in
`browser_smoke` and `ocr_latency`, and in `harness_regressions` to what
`attempt()` keeps, as the browser close's line does, while stderr shows the
case's failure, `carried-on: webkit closes`, with the list. The
startup-cancellation check keeps its own failure first, which a rejecting close
used to replace. `ocr_latency` and the "carried-on" case reach their close only
once the variant's or the case's own checks have passed, so there such a close
ends the engine at once. The engine's checks of its pages' errors and of what
ended come after that close, so an engine whose pages also threw fails on the
close, with those errors still in its report. `ocr_latency` asks that browser
for no further variant's context, since `newContext()` has no limit. In the
state above the browser's own close then fails as well and
`exitIfUnclosed()` ends the run after its report is written: by design such a
run calls `process.exit()` within about 80 seconds of that close starting in
`browser_smoke` (30 for that close, up to 20 for the failure's screenshot,
which waits for the page's default timeout, and 30 for the browser's close),
about 60 in `ocr_latency`, which takes no screenshot, and about 90 in
`harness_regressions`, whose cases give the page 30 seconds, and Playwright's
handler for that exit then runs, which on Windows waits for a `taskkill` of
the browser's processes. Measured on Windows, one run of each in that state,
with WebKit's main process killed as the close started and its children kept
alive, on a host at 43 to 100% CPU in samples taken during the runs, with
times on the process's own clock from that close's start: the run ended by
itself, its process's `exit` event coming 80.1 s (`browser_smoke`), 60.0 s
(`ocr_latency`) and 90.5 s (`harness_regressions`) after that close started,
with exit code 1, that engine's report written with `context: context cleanup
timed out` and then `browser: browser cleanup timed out` in `cleanupErrors`
and no process Node started left running. The same runs without the limit
were still waiting when they were stopped, over 117 s after that close
started, with no report for that engine.
`web/tests/harness-close.test.js` runs each of the three suites as it is, in a
process of its own, on a stand-in for Playwright whose browsers keep that
process alive until they close, as a live browser's pipes do: for
`browser_smoke` a page that plays the app through every step up to and through
the check, for `ocr_latency` its five reads, and for `harness_regressions` its
first three cases in WebKit. Each process counts its timers of `CLOSE_LIMIT`'s
length, which last a tenth of a second there, so that a close given any other
limit fails. The rows are a close that never settles and one that rejects
after a pass, and in the startup-cancellation check both after its own failure
at its first step, and one that rejects after its failure at its last; one that
never settles with a browser that will not close either; one that never settles
in `ocr_latency`'s baseline variant; and one that closes. For
`harness_regressions` the stand-in also passes on to stderr, marked, what
`attempt()` keeps, so that the rows can tell that the line after the engine's
name goes there and not to stderr itself, and that the case's failure on
stderr has the list. `web/tests/ocr-latency.test.js` checks where
`ocr_latency`'s close comes among its checks, on a context whose close
rejects: an engine whose page threw fails on the close, with that error in its
report; one whose page crashed fails on it, led by the crash; and a variant
that fails its own last check keeps that failure, its context never asked to
close.

The close of the second tab that `structural_capture`'s storage probe opens in
the suite's context, to check that pictures are owned across tabs, had no limit
until November 2026 either. The probe runs inside `review_safety`, which
`live_camera` runs, and closes the tab in its `finally`, inside its engine's
`try`, so in the state above that engine too never reached its `finally`: no
browser close and no report for it, and the run held until the job's limit.
That close is now given `CLOSE_LIMIT` through `cleanUp()` as well, and a close
that rejects or runs out of time is a cleanup failure as above, `page: page
cleanup timed out` or `page: <its error>` in that engine's `cleanupErrors` and
on stderr after the engine's name. It fails the probe, and so the engine, if
the probe passed, while a probe that failed keeps its own failure first, which
a rejecting close used to replace. The probe has no report of its own, so
`live_camera` hands its engine's report to `review_safety`, which hands it to
`structural_capture`. Where the failure then goes straight to the harness, the
browser's own close fails as well in the state above and `exitIfUnclosed()`
ends the run after its report is written: by design it calls `process.exit()`
within about 80 seconds of the tab's close starting (30 for that close, up to
20 for the failure's screenshot and 30 for the browser's close), and
Playwright's handler for that exit then runs, which on Windows waits for a
`taskkill` of the browser's processes. In `live_camera` it goes there through
the suite's own `catch`, which reads the page for its report after any failure,
since November 2026 for at most 19.9 seconds (below). Until then the first of
its three `page.evaluate()` calls, which have no limit, waited for ever in that
state, so such a run was still held there, though stderr said why 30 seconds
after the tab's close started. WebKit on Windows has no
`navigator.mediaDevices`, so there `live_camera` fails at its first step, long
before the probe, and what follows was measured with `live_camera`'s own engine
code around the probe alone, its camera steps left out, and WebKit's main
process killed as the tab's close started and its children kept alive, on a
host at 66 to 100% CPU in samples taken during the runs, with times on the
process's own clock from that close's start. Without the limit the run was
still waiting when it was stopped, over 148 s after that close started, with no
report. With it, `webkit: page: page cleanup timed out` came on stderr 30.0 s
after that close started; `live_camera`'s `catch`, as it was then, waited 20 s
for `page.textContent()`, the page's default timeout, and was still waiting in
`page.evaluate()` when it was stopped, over 239 s after that close started,
with no report. With that `catch` left out, the run ended by itself, its
process's `exit` event coming 80.1 s after that close started, with exit code 1
and its report written with `page: page cleanup timed out` and then `browser:
browser cleanup timed out`. In Chromium that state ends the tab's close without
an error, since Playwright's `page.close()` returns when it finds its target
closed: in one run on master and one here, at 19 to 93% CPU, the probe passed
and the engine failed only on the disconnection that `watch()` records, with
nothing in `cleanupErrors`. So there the tab's close was made never to settle
instead, in `live_camera` as it is, at 62 to 100% CPU: the run ended by itself,
its `exit` event 30.8 s after that close started, with exit code 1 and its
report written with `page: page cleanup timed out`, where without the limit it
was still waiting when it was stopped, over 147 s after that close started,
with no report.
`web/tests/harness-close.test.js` runs `review_safety` and `structural_capture`
as they are, in a process of its own, inside the harness's `engines()` and
`main()`, on a stand-in for Playwright whose pages answer every probe as when
it passes and whose browsers keep that process alive until they close.
`live_camera` has far too much before them for a stand-in to play, so a runner
calls `review_safety` as `live_camera` does, with the engine's report, and a
test reads that call in `live_camera`'s source; the runner has no `catch` of
`live_camera`'s, whose reads of the page `web/tests/harness-reads.test.js`
tests on `live_camera` itself (below). The rows are a tab whose close never
settles and one whose close rejects, as one can for a reason other than a lost
browser, after the probe passed and after its own failure at its first step and
at its last, which then stays first; one that never settles with a browser that
will not close either; and one that closes.
Each counts the timers of `CLOSE_LIMIT`'s length as above and checks both
engines' reports, the line on stderr and that each tab closed once, after the
probe's last step when it got that far.

Until November 2026 the reads of the page in `live_camera`'s `catch` had no
limit together, and some none at all. After any failure the suite reads things
off its page for its report, seven of them then (an eighth came later that
month, below), each with a fallback for a read that fails
(`""` for a text, `null` otherwise): three `page.textContent()` calls, which
wait at most the page's default timeout, three `page.evaluate()` calls, which
Playwright gives none, and a locator's `evaluate()`, whose timeout covers only
finding the element. They were read in turn, so on a page that never answers,
as in the state above, the first `page.evaluate()` waited for ever, with no
report for that engine and the run held until the job's limit. They now go
through `readWithin()` in `scripts/watch.cjs`, which starts them all at once,
so that one that waits holds up no other, and gives them one limit together,
`READ_LIMIT`: 19.9 seconds, a tenth of a second under the page's default
timeout, the 20 seconds that `engines()` gives each call on the page that waits
for something. A page that answers such calls in time answers these too, but
for that last tenth of a second (and but for the eighth read, below, which
takes a second by itself: a page that reaches it only in the limit's last
second has it cut short), and the reads add less to a failed run than
one such call can. A read that has neither answered nor failed by then keeps
its fallback, and the report's `readsCutShort` lists each such read as
`<name>: no answer within 19.9 s`, in the order the `catch` asks for them,
after the call of a step that was cut short before them (below); the list is
empty when nothing was still waiting. Reads that answer in time give
the report what they gave it before, under the same names and in the same
order, and what a read does after the limit changes nothing. The tenth of a
second is for the reads that have the page's default timeout of their own, the
three `page.textContent()` calls and the locator's read (two locators' reads
since the eighth, each with that timeout for finding its element). The limit starts
before any read is asked, but Playwright starts a read's timeout only when the
read reaches it, and sets its timer for the deadline it has just computed,
slightly short of the timeout, which Node's timers round down to a whole
millisecond: with a limit of the same 20 seconds, such a read could run out
of its own time a millisecond before the limit, whenever the event loop woke
in that millisecond, and then keep its fallback without being named. With
the tenth of a second the limit ends first: such a read still waiting then is
cut short and named, and its own timeout, a tenth of a second later, changes
nothing. Nothing is printed for a read cut short: the engine has failed
already, and its failure is printed as before.
An eighth read came later that month, `frames`: what the camera's frames are
doing, read off the camera's panel over one second, by a second locator's
`evaluate()`. It came after a wait for a freeze ran out in WebKit on the
hosted runner (run 44076104435, "the freeze's wait", on master, once; the
same tree had passed minutes before as a pull request's). The seven reads
said that the video was playing, its track live, and the help line "Waiting
for a new camera frame. Old readings are hidden; capture to review.". The
camera writes that line while its frame scheduler has had no new frame for
half a second (`fresh` false), once the camera has scanned a frame since it
started or was cleared; the camera's flag for that outlives a scheduler that
is started over (for a new player after Start preview, or when live scanning
restarts), so the line can stand over a scheduler that has observed nothing
yet. The reads could not
say whether the browser had stopped giving frames or the scheduler was taking
the frames it got for repeats, and the owner chose to have the suite record
that at the next failure rather than chase this one. The read has, twice and
a second apart, the scan's own report as the camera's diagnostics panel
prepares it (the scan's stage and reason, its last twelve events with their
times, and the frame scheduler's numbers as of its last heartbeat) and the
player's own state and counts (frames in all and dropped, WebKit's decoded
count where there is one, the playing time, and each camera track's state);
and between the two, how many frame callbacks the browser gave a listener of
the read's own in that second, with the first and the last count of frames
presented. `view` is the panel's own word for its state. In December 2026 the
record named the cause of this stall ("The test camera's stall", below).

How the record reads depends on the scheduler's `mode`. In `video-frame`,
which both engines run in on the hosted runner in this suite (the probe
below; the live-recovery and live-noise reports of run 44076104435 say the
same of theirs, with no fall-back and no duplicate), the scheduler counts the
frames that the browser's frame callbacks bring it:

| In the second | Callbacks | `observed` | `duplicates` | The player's counts |
| --- | --- | --- | --- | --- |
| frames are scanned | come | goes up | stands still | go up |
| frames stopped | none | stands still | stands still | stand still |
| frames are taken for repeats | come | stands still | goes up with the callbacks | stand still, or are not given |
| the scheduler's own callback is lost | come | stands still | stands still | stand still, or are not given |
| the scheduler's guard drops the frames | come | stands still | stands still | stand still or go up |

Repeats and a lost callback last only on a player whose own counts stand
still or are not given: where they go up, the scheduler falls back to them
within a second or so and scans again, and the record then has the mode
`fallback` and one more in `fallbacks`. The guard drops the frames of a video
that is not ready, paused, ended or without a size, which the player's state
in the record says, and a callback that brings neither a count nor a media
time. Frames it drops stay dropped in either mode: a video that is not ready
or has no size still falls back where the counts go up, and scans nothing,
and one that is paused or ended never falls back. In `fallback` (a video
without frame callbacks, where `callbacks` is `null`, or after a fall-back)
the scheduler asks the player's count of frames every tenth of a second and
counts a duplicate each time it has not gone up, so frames that stopped show
`duplicates` going up by ten a second there, with `observed` and the player's
counts standing still. A player that gives no such count is asked its playing
time instead, and a clock that runs on over stopped frames then counts as
frames observed (`total`, `decoded` and `time` in the record say which); on
the hosted runner both engines' players give the count. `callbackStalled`
says only that no callback has brought a new frame for a second, in
`video-frame`: it is true while frames are taken for repeats, though
callbacks come, and never true in `fallback`. The scan's events say what
became of the frames that were scanned.

What the panel says where it could not prepare its report is the scan's
`error` (its preview, which then still holds what it held, is not read), and
so is a preview that is no report or a panel without its diagnostics; the
rest is read all the same, and the preview the read prepares is cleared again
each time. A player that will not give its counts, or take the listener,
gives `null` for them. On a page that answers, the read takes that second,
and the reads together with it, where they took none; the failure's
screenshot, which the harness takes after the reads, comes that second later.
A page that does not answer cuts the read short with the others, and so does
one that reaches it only in the limit's last second.
`web/tests/camera-frames.test.js` takes what the read asks the page from the
`catch` itself and runs its text in two ways: on a stand-in for the panel
whose report `scan-diagnostics.js` makes, for what the read keeps and what it
does where a part fails (a report that cannot be prepared, a video that gives
no frame callbacks, a player that throws, one without playback quality or a
stream); and with the frame scheduler itself behind the panel
(`live-frame-scheduler.js`), one clock for the three, for each row of the
table, for the fall-back, for frames the guard drops on a player whose counts
go up (not ready, and paused), and for frames that stopped in `fallback`: on
both ways into it, and on a player that gives no count, with its clock
running on and standing still.
A passing run never makes the read, so it was made once on the hosted runner,
on a camera aiming at blank paper (a probe in run 44754099583, taken out
again): Chromium 159 and WebKit 27.2 each gave the read's own listener 12
callbacks in the second, in the mode `video-frame`, with the frames observed
going up by 13 and the player's count of frames by 12; WebKit's player gives
that count, and no decoded count (`null`). The read took 1.0 s in both.
The measurements below were taken with the seven reads the `catch` then had.
The `catch` then throws the
suite's own failure again, so in the state above the browser's close fails as
well, and `exitIfUnclosed()` ends the run after its report is written: by
design `live_camera` calls `process.exit()` within about 100 seconds of the
tab's close starting (30 for that close, 19.9 for the reads, up to 20 for the
failure's screenshot and 30 for the browser's close), and Playwright's handler
for that exit then runs. Measured as above, `live_camera`'s engine code around
the probe with its `catch` as it was or as it is now, with times on the
process's own clock from the tab's close starting and the host's load in
samples taken during the runs: as it was, in one run at 30 to 85% CPU, the
`catch` was still waiting in its first `page.evaluate()` when the run was
stopped, over 237 s after that close started, with no report. As it is now, in
two runs at 44 to 100% CPU, its seven reads started 30.0 s after that close
started, as stderr said why, and were cut short together 19.9 s later, the
three `page.textContent()` calls and the locator's read failing by their own
timeouts about a tenth of a second after that; the failure's screenshot ran out
of time at 69.9 s, and the run ended by itself, its `exit` event coming 99.9 s
after that close started, with exit code 1 and its report written with all
seven reads in `readsCutShort` and with `page: page cleanup timed out` and then
`browser: browser cleanup timed out` in `cleanupErrors`. In Chromium a page
whose main thread is kept busy for good holds such reads the same way. With
`live_camera` as it is, made to fail its first step that way, on the process's
own clock from that failure: as it was, in two runs at 30 to 96% CPU, the
`catch` waited 20 s for its first `page.textContent()` and was still waiting in
its first `page.evaluate()` when the run was stopped, over 149 s after the
failure, with no report. As it is now, in five runs at 51 to 100% CPU, two of
them with the event loop kept turning from 19.5 to 20.4 s after the failure, so
that each timer ran as soon as it was due, the seven reads were cut short
together 19.9 s after the failure, the three `page.textContent()` calls and the
locator's read failing by their own timeouts about a tenth of a second later,
and the screenshot ran out of time 20 s after the reads ended; the browser then
closed, which failed the three `page.evaluate()` calls still waiting, and the
run ended by itself, its `exit` event 40.0 s after the failure each time, with
exit code 1 and its report written with nothing in `cleanupErrors` and all
seven reads in `readsCutShort`. With nothing sabotaged, in one run at master at
80 to 98% CPU and one here at 61 to 90% CPU, `live_camera` passed in Chromium,
all 19 checks, and failed in WebKit at its first step, as it does on Windows
(above): WebKit's report had the same seven values in both, and here an empty
`readsCutShort`.
`readWithin()` also names, in a list of its own, each read that failed before
the limit, rejecting or throwing as it was asked, as `<name>: <its error>` (the
error's message, or the error itself as a string when it has no message), the
form of `cleanupErrors`, in the order asked; a read that fails after the limit
was cut short, and is never named so. `live_camera`'s `catch` keeps no such
list, since its engine has failed already and a failed read's fallback says as
much as it always did; the four suites whose `finally` reads keep one,
`readsFailed` (below).
`web/tests/harness-reads.test.js` tests `readWithin()` on its own: answers kept
as they came, `undefined` and `null` included, in the order asked; failures
that keep their fallbacks, are named with their errors, in the order asked and
not the order they failed in, by the error itself when it has no message, and
are not cut short; reads that never answer, which end together at the limit,
each named; one that waits, which holds up no other; an answer or a failure
just before the limit, which counts, and one after it, which changes nothing,
a failure after it being cut short and never named as failed; no timer left
behind; a limit that starts
before any read is asked, so that a read that sets a timer as long as the limit
as it is asked is still waiting when the wait ends; and a limit whose timer
keeps a process with nothing else alive running until the wait ends. It also
times reads out as Playwright times out one with the page's default timeout,
with that timeout and `READ_LIMIT` shortened by the same time and the event
loop kept turning, so that each timer runs as soon as it is due: each of five
such reads is still waiting when the limit ends, and cut short, where with a
limit as long as the timeout one that reached Playwright in the millisecond the
limit started in would fail by its own timeout first. It checks that
`READ_LIMIT` is 19.9 seconds, a tenth of a second under `engines()`'s default
timeout for the page, and runs `live_camera`'s `readAfterFailure()` on a
stand-in page that answers every read, fails every read, never answers, or
answers some and never others. Then it runs `live_camera` as it is, in a
process of its own, on a stand-in for Playwright whose page fails the suite's
first step, as WebKit's does on Windows: each engine's report has the suite's
own failure, the reads or their fallbacks and `readsCutShort`; each read is
asked for once, before the failure's screenshot and the browser's close; the
run ends by itself; and its timers of `READ_LIMIT`'s length, which last a tenth
of a second there, are counted, one for each engine's reads. The rows are a
page that answers every read, one that fails every read and one that never
answers; one as in the state above, whose reads with the page's default
timeout, timed out as Playwright times them out and shortened as the limit is,
run out of it after the limit while `page.evaluate()` never answers, with a
browser that will not close either, so that all eight are cut short; and one
where one read never answers and another answers after the limit, while the
screenshot is taken, before the report is written.

Until November 2026 the calls that put the page back after ten steps had no
limit either. Each was made in the `finally` of its step, so that the steps
after it find the page as they expect: in `live_camera`, the viewport after
"viewfinder layers" and after "320 px" (`page.setViewportSize()`), automatic
solving after "live capture with automatic solving off" and the paper's turn
after "a page lying sideways"; in `browser_regressions`, `createImageBitmap`
after the fallback scan, the page's file reading after a superseded JSON import
and the controlled camera after the camera-ownership and confirmation checks;
in `scanner_repair`, the page's file reading after the held imports and its
image decoding after the oversized WebP; each but the viewport's a
`page.evaluate()`. Playwright gives neither `page.setViewportSize()` nor
`page.evaluate()` a timeout, and on a busy page the first waits as the second
does: in probes here, in the context `engines()` opens, with the page's main
thread kept busy for good and shown to be busy first (a `page.evaluate()`
unanswered for a second), neither Chromium nor Windows WebKit had answered
`page.setViewportSize()` 15 seconds later (two runs each, at 31 to 96% CPU). So
after a step failed on a page that would not answer, as in the WebKit hang or
with its main thread kept busy, the run waited in that `finally` for ever,
before `live_camera`'s bounded reads and the engine's close, with no report for
that engine, until the job's limit ended it; and a call there that failed, as
every call does on a lost browser, replaced the step's own failure. Each such
step now runs through `stepThenPutBack()`, a small function of each suite's own
(one helper in `watch.cjs` for the three was not chosen), which runs the step
and then its call through `readWithin()` with `READ_LIMIT`, the step's own
failure first. After a step that failed the call is still made, and the step's
own failure is what is thrown, whatever the call does. A call that has neither
answered nor failed by the limit is named in the engine's report's
`readsCutShort`, as `<name>: no answer within 19.9 s`, and one that fails in
its `stepCleanupErrors`, as `<name>: <its error>`, the form of `cleanupErrors`,
which keeps the closes that failed. After a step that passed, a call cut short
fails the step, with that line as its failure, since the page was not put back
for the steps after it, as the owner chose; and a call that fails fails the
step with its own error, as it always did, and is in `stepCleanupErrors` as
well. The names say what goes back after which step: `viewport after viewfinder
layers`, `viewport after 320 px`, `automatic solving after live capture`,
`paper's turn after a page lying sideways`, `createImageBitmap after
transparent-fallback`, `file reading after a superseded import`, `camera after
camera ownership`, `camera after confirmation`, `file reading after held
imports` and `image decoding after an oversized WebP`. An eleventh step came
later and runs the same way: `live_camera`'s "the camera in Play", after which
`Editing after the camera in Play` sets Editing back to Clues (and `Worker`
back to what it was before the step counted the solvers started). Nothing is
printed for a
call cut short or failed after a step's own failure, which is printed as
before. `live_camera`'s report has `readsCutShort` after any failure, as
before, since its `catch` reads the page after any failure: a call cut short
heads the list, and the `catch` adds its reads' names after it, where it used
to replace the list. `scanner_repair` reads nothing else of its page after a
failure, and `browser_regressions` only when its camera-ownership check's wait
for the solve fails (below), so their reports have `readsCutShort` only once
such a call or that read was cut short, and the three have `stepCleanupErrors`
only once such a call failed: the report of a run in which none was keeps the
fields it always had. By design, after a step fails on a page that never
answers, the engine's browser now begins to close about 60 seconds after the
failure in `live_camera` (19.9 for the call, 19.9 for the `catch`'s reads and
up to 20 for the failure's screenshot) and about 40 in the other two (19.9 for
the call and up to 20 for the screenshot), or about 60 when the
camera-ownership check's wait for the solve fails (19.9 for its read as well),
and that close has `CLOSE_LIMIT`. Measured on Windows in Chromium,
with the step made to fail at a call inside it and its page's main thread then
kept busy for good, one run of each as it was and as it is now, on the
process's own clock from that failure and with the host's load in samples taken
during the runs: `live_camera`'s "viewfinder layers" at its second screen size,
once the viewport was 820 × 1180 (a call that puts back the size the page
already has returns at once in Chromium, with nothing to change), and
`scanner_repair`'s oversized WebP at its `page.setInputFiles()`. As it was, at
63 to 100% CPU, each was still waiting in the call its step's `finally` made
when it was stopped, as last sampled 149.4 and 149.7 s after the failure, with
no report. As it is now, at 56 to 100% CPU, each ended by itself with exit code
1, its report written with the step's own failure and nothing in
`cleanupErrors`. In `live_camera` the call was cut short 19.9 s after the
failure and the `catch`'s reads, seven then, 19.9 s after that, the failure's
screenshot ran out of time 20 s later, the browser then closed, which failed
the calls still waiting, the viewport's among them, and the `exit` event came
60.1 s after the failure, the viewport's name ahead of the seven reads in
`readsCutShort`. In `scanner_repair` the call was cut short 19.9 s after the
failure, the screenshot ran out of time 20 s later and the `exit` event came
40.0 s after the failure, with the call alone in `readsCutShort`. With nothing
sabotaged, in one run at master at 83 to 100% CPU and one here at 74 to 99%
CPU, `scanner_repair` and `browser_regressions` (14 checks) passed in both
engines, their reports with the same fields at master and here, and
`live_camera` passed in Chromium, all 19 checks, and failed in WebKit at its
first step, as it does on Windows, WebKit's report with the same seven reads at
master and here and an empty `readsCutShort`. `web/tests/step-cleanups.test.js`
runs each suite's `stepThenPutBack()` on its own and plays each of the ten
steps, and the eleventh since ("the camera in Play"), which the suites export
for it (the four steps of `live_camera`, the
superseded import and the oversized WebP are functions of their own now, their
steps unchanged), on a stand-in page that lets the step pass or fails it at a
call inside it and then answers the call that puts the page back, fails it,
throws as it is called or never answers, with `setTimeout` mocked and the
timers of `READ_LIMIT`'s length counted: the step's own failure first; after a
pass, a call cut short failing the step with its name, one that fails failing
it with its own error, and one that answers letting the suite go on as before;
the names in `readsCutShort` and `stepCleanupErrors`, no list with nothing in
it, and the empty `cleanupErrors` that each report starts with, as `engines()`
gives it, left empty; the call that puts the page back asked once, after the
step's last call; one limit for it, waited out to the millisecond; and nothing
printed, whatever the call does, with `console` and stderr mocked, since
`engines()` prints the failure. It reads that each suite hands those steps its
engine's report, and checks that a scan without the fallback sets no limit and
that `live_camera`'s `catch` keeps a name already in the list. And it runs
`live_camera` as it is, in a process of its own, on a stand-in for Playwright
whose page plays the suite's first step, passing it or failing it at its first
screen size, and fails the second step as it starts, with the timers of
`READ_LIMIT`'s and `CLOSE_LIMIT`'s lengths lasting a tenth of a second and
counted: the step passing and its call answering or never answering; the step
failing and its call never answering or rejecting; and, as in the WebKit hang,
the step failing, nothing answering after it and the browser never closing.
Each run ends by itself, each engine's report with the failure it should have:
the second step's own when the call answered after a pass, the call's name when
it never answered after a pass, and otherwise the first step's own. A call cut
short is named ahead of the reads in `readsCutShort` and a call that fails is
in `stepCleanupErrors`; `cleanupErrors` has nothing but the close of the
browser that never closes; and nothing on stderr names the call or shows its
error unless the call is the failure.

Until November 2026 the read that `browser_regressions`' camera-ownership check
makes of its page when its 180-second wait for the solve fails had no limit
either. The wait's `catch` reads the status text and detail, the result's
status and the controlled camera's count of new solver workers with
`page.evaluate()`, to say after the wait's own message what the page showed,
and Playwright gives that call no timeout, so that on a page that never
answered the step waited there for ever, before its call that puts the camera
back and the engine's close, with no report for that engine; and a read that
failed replaced the wait's message with its own error. The read now goes
through `readWithin()` with `READ_LIMIT` too, as the owner chose, in
`shownAfterSolveWait()`, which catches the read's own failure, as
`stepThenPutBack()` catches its call's, so that it can say why. The step's
failure still starts with the wait's message, followed by `the page showed
{…}`, as before, by `the page did not answer within 19.9 s` for a read cut
short, or by `the page could not be read: <its error>` for one that fails,
which leaves the page unread. A read cut short is also named in the engine's
report's `readsCutShort`, as `page after camera ownership's solve wait: no
answer within 19.9 s`, the list made when it first gets a name and kept with
any names already in it. The step's call that puts the camera back comes once
the read has ended, as before, and is named after it when it is cut short too.
Nothing is printed for the read: `engines()` prints the step's failure, which
says what the read gave. The step's other calls, made before any failure, have
no limit, as before. By design, after that wait fails on a page that never
answers, the engine's browser now begins to close about 60 seconds after the
failure (19.9 for the read, 19.9 for the call and up to 20 for the failure's
screenshot). Measured on Windows in Chromium, with that wait made to fail and
the page's main thread then kept busy for good, as above, on the process's own
clock from that failure and with the host's load in samples taken during the
runs: as it was, in one run at 48 to 100% CPU, the read was asked at once and
was still waiting when the run was stopped, as last sampled 120.0 s after the
failure, with no report. As it is now, in two runs at 40 to 95% CPU, the read
was cut short 19.9 s after the failure and the call that puts the camera back
19.9 s after that, the failure's screenshot ran out of time 20 s later, and the
browser then closed, which failed the read and the call still waiting; each run
ended by itself, its `exit` event 59.9 s after the failure, with exit code 1
and its report written with the step's own failure, ending `the page did not
answer within 19.9 s`, the read and then the call in `readsCutShort`, and
nothing in `cleanupErrors`. With nothing sabotaged, in one run at master and
one here, at 72 to 100% CPU, `browser_regressions` passed in both engines, all
14 checks, its reports with the same fields at master and here.
`web/tests/step-cleanups.test.js` plays the check on its stand-in page with the
wait failing as Playwright fails a timeout, the read answering, failing,
throwing as it is called or never answering, and the call that puts the camera
back each of those four ways; and with the wait failing as it does on a page
that has gone and on one that has crashed in Chromium, after which the `catch`
reads the page all the same, as after any failure of the wait. Each play has
`setTimeout` mocked and the timers of `READ_LIMIT`'s length counted, and checks
the wait's message first and then what the read gave; the read asked once,
right after the wait failed, and each limit waited out to the millisecond; the
camera put back once, after the read and last; the names added to
`readsCutShort` after any already there; two limits, the read's and the call's;
and nothing printed. And it runs the check inside the harness's
`engines()` and `main()`, as `browser_regressions` runs it, in a process of its
own on a stand-in for Playwright, with the timers of `READ_LIMIT`'s and
`CLOSE_LIMIT`'s lengths lasting a tenth of a second and counted, for a read that
answers, fails or never answers and, as in the WebKit hang, for one that never
answers with a call that never answers either and a browser that will not
close: each run ends by itself with exit code 1, both engines' reports written
with that failure and the names in `readsCutShort`, the page read once and the
camera put back after it, before the failure's screenshot and the browser's
close, and the read's name printed nowhere.

Until November 2026 the reads that six other suites make of their page in a
`catch` or a `finally`, for their report, had no limit either. `live_motion`'s
`catch` reads its fixture's state (`state`), `solver_update`'s the page's
`results` and `workerDebug`, and `browser_smoke`'s, after the failure's
screenshot, the text of `#status` (`status`) and the app's state (`state`). The
`finally` of `live_motion`, `live_noise`, `live_recovery` and
`external_replay`, which runs after a pass too, stops the suite's fixture, in
`live_noise` and `live_recovery` after a last snapshot of it (`final`), and
`external_replay`'s stop says what the replay left (`closed`), which the
`finally` then checks. Each is a `page.evaluate()`, which Playwright gives no
timeout, but for `browser_smoke`'s `#status` read, which has the page's, so
that such a read on a page that never answers it held the run there until the
job's limit, with no report for that engine. They now go through `readWithin()`
with `READ_LIMIT`, as `live_camera`'s do: the reads of one `catch` or `finally`
start at once and share one limit, and `live_motion`'s `catch` and `finally`
have one each. A read that has neither answered nor failed by then keeps the
fallback that a read that fails keeps there, `null` for a value
(`browser_smoke`'s reads have none, so that its report then has no such field)
and nothing for a stop, and `readsCutShort` names it, in the engine's report
and, in `live_recovery`, in the scene's record (`cases`) as well, which had it
alone until the rule for reads after a pass moved into `engines()` (below); the
list is empty when nothing was cut short. The four whose `finally` reads also
keep beside it `readsFailed`, which names each read of that `finally` that
failed, with its error, as `readWithin()` names it, and is empty when none did;
a read that fails in the `catch` of any of the six is named nowhere, as
before. A report has the lists only once its suite has reached
those reads: in `live_noise`, `live_recovery` and `external_replay` once the
page is ready (`body[data-ready]`), since their `try` starts after that, so
that a scene of `live_recovery` whose page never gets ready has no record; in
`live_motion` whenever it has a page; and in `browser_smoke` and
`solver_update` only after a failure on a page, in `browser_smoke` once the
failure's screenshot has been taken. Reads that answer give what they gave
before, and `external_replay`'s `finally` checks what its stop says as before,
though a check that fails there after a step's own failure no longer replaces
that failure (below).
`live_noise` and `live_recovery` still ask for the stop only once their
snapshot has answered or failed, as they always did, and within the same limit,
so that a fixture is never stopped before its last snapshot. `browser_smoke`
still takes its screenshot first, with the page's timeout, and a screenshot
that fails still leaves the page unread; its two reads now start at once, so
that a `#status` read that fails no longer leaves the state unread. What the
limit means differs by suite. `browser_smoke` gives its page 20 seconds itself,
so there `READ_LIMIT` is a tenth of a second under the `#status` read's own
timeout, as in `live_camera`. `live_motion`, `live_noise`, `live_recovery` and
`external_replay` ask `engines()` for 60 seconds and `solver_update` keeps
Playwright's own 30, so there a read that would have answered later than 19.9
seconds is cut short all the same, as the owner chose; `READ_LIMIT` is the only
limit those reads have. After a failure a read cut short changes the run's
outcome no more than one that failed: the engine fails with the suite's own
failure, and nothing is printed for the read. After a pass, in a `finally`,
either fails an engine that would otherwise pass (below).
Measured on Windows in Chromium, with each suite's first step in its `try` made
to fail and its page's main thread then kept busy for good, as for
`live_camera` above, one run of each as it was and as it is now, on the
process's own clock from that failure and with the host's load in samples taken
during the runs: as it was, at 38 to 100% CPU, `solver_update`, `live_motion`,
`live_noise`, `live_recovery` and `external_replay` were each still waiting in
their first read, a `page.evaluate()`, when they were stopped, as last sampled
145.2 to 149.7 s after the failure, with no report. As it is now, at 37 to 100%
CPU, each ended by itself with exit code 1, its reports written with the
suite's own failure, nothing in `cleanupErrors` and each of its reads in
`readsCutShort`. `solver_update`'s two reads were cut short together 19.9 s
after the failure; its browser then closed at once, and its `exit` event came
19.9 s after the failure as well. `live_noise`'s snapshot was cut short 19.9 s
after the failure, with the stop, which it had not asked for yet, and the
failure's screenshot then ran out of the 60 seconds the suite gives its page,
its `exit` event coming 80.0 s after the failure; the stop was asked as the
browser's close ended the snapshot, and failed at once. `live_motion`'s `catch`
read and then its `finally`'s stop were each cut short 19.9 s after they were
asked, and after the screenshot's 60 seconds its `exit` event came 99.9 s after
the failure. `external_replay`'s stop was cut short 19.9 s after each of its
three fixtures' engines failed, and after each screenshot's 60 seconds the next
fixture's engine started, its own failure coming 80.2 s and 160.6 s after the
first, and the `exit` event 240.6 s after it. `live_recovery` did as
`live_noise` did in each of its two scenes, on a browser each, the second
scene's failure coming 80.3 s after the first and the `exit` event 160.3 s
after it. `browser_smoke` was not measured so, since there such a page fails
the screenshot, which has the page's 20 seconds, or then the `#status` read, by
its own 20 seconds, and either leaves the page unread, as it always did: only a
page that answers both and then never answers the state can hold that run. So
its first step was made to fail with the page's main thread left free and its
`window.__gridpuzzleTestState()` made never to settle, one run of each: as it
was, at 33 to 75% CPU, the screenshot and the `#status` read answered within a
tenth of a second of the failure and the run was still waiting in the state
read when it was stopped, as last sampled 89.2 s after the failure, with no
report (in a second run, the first having failed earlier, at its first
`body[data-ready]` wait, by its 20 seconds); as it is now, at 8 to 15%
CPU, it ended by itself with exit code 1, its `exit` event 20.0 s after the
failure, its report written with the text of `#status`, no `state`, and the
state read alone in `readsCutShort`. And with `external_replay`'s steps left to
pass and its stop made never to answer, one run of each: as it was, at 16 to
78% CPU, the run was still waiting in the first fixture's stop when it was
stopped, as last sampled 86.5 s after the stop was asked, with no report; with
the limit, at 33 to 98% CPU, all three fixtures passed, each with `closed`
null, its three checks of it skipped and the stop in `readsCutShort`, and the
run ended by itself with exit code 0, its `exit` event 65.6 s after the first
fixture's stop was asked (such a stop now fails its engine: below). With
nothing sabotaged, in one run each as it was and with the limit, at 43 to 100%
CPU, each of the six passed in Chromium both times, `external_replay` as it was
in a second run, its first having timed out at `body[data-ready]` in Chromium
on its third fixture; `browser_smoke` and `solver_update` passed in WebKit too,
and the four live suites failed in WebKit at their first step, as on Windows
(above), with the same reads in WebKit's reports both times and an empty
`readsCutShort` with the limit.
`web/tests/suite-reads.test.js` checks the page timeouts the limit is measured
against above: `browser_smoke`'s 20 seconds, a tenth of a second over
`READ_LIMIT`, the 60 that four suites ask `engines()` for, and no timeout of
its own in `solver_update`. It runs the reads that `live_motion`, `live_noise`,
`live_recovery` and `external_replay` export for it (`readAfterFailure()` and
`stopMotion()`, `finalAndStop()` and `stopReplay()`) on a stand-in page that
answers, fails at once or as the call is made, or never answers, with the
timers mocked: the answers kept as they came and the fallbacks as before; each
wait ending `READ_LIMIT` after it began, not a millisecond before; the reads
cut short named, `live_motion`'s stop after its state; the reads of a
`finally` that fail named with their errors in `readsFailed`, and
`live_motion`'s state, read in its `catch`, named nowhere when it fails; and
the stop asked only once the snapshot has settled, never when it does not, with
one limit for both even when the snapshot answers late or fails. Then it runs
each of the six suites as it is, in a process of its own, on a stand-in for
Playwright whose page fails the suite's first step in its `try`: each engine's
report has the suite's own failure, the reads' answers or fallbacks,
`readsCutShort` and, in the four whose `finally` reads, `readsFailed`, which
`live_recovery`'s report has as its scene's record does; each read is
asked for once, in the suite's order, before the harness's failure screenshot
or after `browser_smoke`'s own, and the browser's close comes last; the run
ends by itself; and its timers of `READ_LIMIT`'s length, which last a tenth of
a second there, are counted, one for each `catch` or `finally` that reads, in
each engine. The rows are reads that all answer, all fail or none answer, the
last also with a browser that will not close, and in each suite with two reads
one that answers or fails while the other never does; the rows that check what
`external_replay`'s stop says it left are described with the account of its
checks, which follows that of reads after a pass (below). The four suites
whose `finally` reads also play their steps through to a pass, with nothing
read in a `catch` (below). Last come engines that never reach the reads, whose
reports have none of their fields and neither list: one whose `newPage()`
rejects, in `solver_update` and `browser_smoke`, whose next engine still reads
its page; one in `browser_smoke` whose failure's screenshot fails, which leaves
the page unread as it always did; and a page that never gets ready, which
`live_noise`, `live_recovery`, with no record for its scene, and
`external_replay` wait for before their `try`, while `live_motion`, which waits
for it inside its `try`, still reads it.

Since November 2026 a read that the `finally` of `live_motion`, `live_noise`,
`live_recovery` or `external_replay` cuts short, or sees fail, after the
suite's steps have passed fails the engine, as the owner chose, as a browser
that would not close fails an engine that passed (above). The rule is
`engines()`'s. The suite keeps the reads of its `finally` that were cut short
in `readsCutShort` and those that failed in `readsFailed`, each as
`readWithin()` names it, in the engine's report, which `live_recovery` gives
the two lists of its scene's record, there being one scene to each `engines()`
call; and `engines()` looks at them in its `finally`, just before the browser's
close. An engine that `engines()` would pass, its suite having returned with no
uncaught page error and nothing ended, fails when its report names such a read,
with an error that names every one of them after the engine's name, those cut
short first and then those that failed, each list in the order the reads were
asked: `chromium: closed: no answer within 19.9 s` in `external_replay`, say,
`chromium: final: no answer within 19.9 s; stop: no answer within 19.9 s` in
`live_noise` or `live_recovery` when the snapshot never answers, or `chromium:
stop: page.evaluate: Error: …` when `live_motion`'s stop throws, Playwright's
message then going on with the page's stack. Its report says `failed`, with
that error's stack in `failure`, and keeps the reads' fallbacks and both lists;
the error is printed after the engine's name, as any engine's failure is; and
no failure screenshot is taken, since the steps passed on a page that was there
for them. The browser then closes, the report is written and the next engine
runs, and once every engine has run the first failure is thrown again, so that
the run ends with exit code 1, all as after a close that fails. When the close
fails as well, the report keeps the reads' failure, which came first, and the
close's goes in `cleanupErrors` and is printed after it. A read on a browser
that has gone can fail before Playwright reports what ended (above); the checks
in the `try` of `engines()` then find nothing yet, and the reads' failure waits
for that news, for at most a second, as a failure that says its target is gone
waits in the `catch`, and is led by what ended, with no screenshot; news that
comes after that second leads nothing. A failure of the suite's steps, an
uncaught page error, a page lost, or the browser lost when its news comes
before the reads fail, fails the engine in that `try`, as it always has, asking
for the failure's screenshot (a page or browser that has gone gives none), and
the two lists, which still name the reads, add nothing to it; reads in a
`catch` keep their outcome too, the engine having failed already.
`live_recovery` runs each
of its two scenes, and `external_replay` each of its three fixtures, in an
`engines()` call of its own, one after the other, and such an engine fails its
scene or fixture as a failing step does: the other engine and the next scenes
or fixtures still run, every engine's report reaches `live-recovery.json` or
`external-replay.json`, unless its file cannot be read back, which is printed
and never lets the run pass (below), and the run ends with the first failure.
`live_recovery`'s record of the scene keeps `ok`, since its checks passed,
beside the lists that name the reads, and has no `failure` of its own, which a
failing step gives it. A stop of `external_replay`'s that fails after a pass,
which leaves `closed` null and so the `finally`'s three checks of what the
replay left undone, now fails its engine too. The rule came in two steps, both
in November 2026; before them the pass stood, each read keeping its fallback, a
read cut short named in `readsCutShort` and one that failed nowhere. First each
of the four suites checked for reads cut short right after the `try` whose
`finally` reads, and threw, so that `engines()` failed the engine through its
`catch`, which asked for the failure's screenshot, while a read that failed
after a pass kept its fallback and the pass. Then the owner chose that such a
read fails the engine too, named with its error, and that the rule move into
`engines()`, beside the close, so that it takes no screenshot. By design, on a
page that no longer answers anything,
such an engine now ends within about 50 seconds of its reads being asked: 19.9
for the reads and 30 for the browser's close. With the rule in the suites the
failure's screenshot came in between, for up to the 60 seconds these four
suites give their page, about 110 seconds in all. Measured on Windows in
Chromium, with a preload making the page's function behind one such read return
a promise that never settles once the steps had passed, so that the read never
answered while the page's main thread stayed free, on the process's own clock
from the moment that read was asked and with the host's load in samples taken
during the runs: before the rule, at 55 to 100% CPU, each such engine passed
with the reads cut short in `readsCutShort`, and each run ended by itself, with
exit code 0 but for one that load spoiled: `external_replay` with every
fixture's stop never answering, each fixture with `closed` null, its `exit`
event 66.8 s after the first stop was asked (a first run lost its second
fixture to a 60-s `body[data-ready]` wait, which is load, and ended with exit
code 1); `live_noise` with its snapshot never answering, and so its stop too,
20.1 s after the snapshot was asked; `live_motion` with its stop never
answering, 19.9 s after it; and `live_recovery` with its first scene's stop
never answering, the first scene's record naming it, 26.4 and 25.9 s after it
in two runs. With the rule in the suites, at 38 to 100% CPU, each such engine
failed with the reads' names, its report written as before with nothing in
`cleanupErrors`, its failure's screenshot taken in 0.05 to 0.72 s, and each run
ended by itself with exit code 1: `external_replay`'s three fixtures each with
`chromium: closed: no answer within 19.9 s`, the next fixture's page starting
to load 0.3 and 0.5 s after the failure's screenshot began, the `exit` event
73.8 s after the first stop was asked; `live_noise` with `chromium: final: no
answer within 19.9 s; stop: no answer within 19.9 s` and `live_motion` with
`chromium: stop: no answer within 19.9 s`, their `exit` event 20.0 s after the
read was asked; and `live_recovery`'s first scene with `chromium: stop: no
answer within 19.9 s`, its record keeping `ok` with no `failure`, while its
second scene ran and passed, the `exit` event 28.7 s after the stop was asked.
In an earlier run of that check, at 96 to 100% CPU, `live_recovery`'s first
scene failed a step, its check that a paused video drops the overlay, before
its stop, which was then cut short: that engine failed with the step's own
failure, and the second scene passed. With the page also made to throw an
uncaught error just before such a read was asked, `live_motion` and each of
`external_replay`'s three fixtures failed with `chromium: uncaught page
errors`, the page's error printed and nothing of the reads, which
`readsCutShort` named, before the rule, at 38 to 98% CPU, and with it in the
suites, at 41 to 100% CPU: `live_motion`'s `exit` event 20.3 and 20.0 s after
its stop was asked, and `external_replay`'s 65.8 and 67.1 s after its first
stop was asked. Measured again the same way, one run each with the rule in the
suites and with it in `engines()`, `external_replay` with its stops left
unanswered, at 41 to 100% CPU: with the rule in the suites its first two
fixtures failed with the names, each failure's screenshot taken 19.9 s after
the stop was asked and done 0.29 and 0.19 s later, and the browser's close
began 20.20 and 20.12 s after the stop was asked; with the rule in `engines()`
all three failed with `chromium: closed: no answer within 19.9 s` and no
screenshot, the browser's close beginning 19.91 to 19.95 s after the stop was
asked and the next fixture's page starting to load 20.1 and 21.0 s after it,
and the run ended by itself with exit code 1, its reports written with `closed`
null and nothing in `cleanupErrors` or `readsFailed`. (With the rule in the
suites the third fixture's page timed out at `body[data-ready]`, which is load,
and with it in `engines()` the third fixture's close took 26.0 s.) With the
page's main thread kept busy for good from the first fixture's stop on instead,
so that the page answered nothing more, one run of each: with the rule in the
suites, at 78 to 100% CPU, that fixture's failure's screenshot began 21.3 s
after the stop was asked and ran out of the page's 60 s, failing 60.3 s later,
the browser's close began 81.6 s after the stop was asked, the next fixture's
page started to load 81.8 s after it and the `exit` event came 90.8 s after it;
with the rule in `engines()`, at 67 to 100% CPU, there was no screenshot, the
close began 19.9 s after the stop was asked, the next fixture's page started to
load 21.0 s after it and the `exit` event came 33.3 s after it. The other two
fixtures passed in both. With the page's function made to throw instead, so
that the read failed at once after the steps had passed, one run of each, at 49
to 100% CPU: `external_replay`'s three fixtures passed with the rule in the
suites, each with `closed` null and its three checks skipped, the run ending
with exit code 0 6.1 s after the first stop was asked; with the rule in
`engines()` each failed with `chromium: closed: page.evaluate: Error:
stall.cjs: the stop threw`, that read in `readsFailed`, with no screenshot, the
run ending with exit code 1 6.5 s after it. `live_motion` passed with the rule
in the suites, its `exit` event 0.07 s after its stop was asked, and with the
rule in `engines()` failed with `chromium: stop: page.evaluate: Error:
stall.cjs: the stop threw`, with no screenshot, its `exit` event 0.19 s after
it. A first pair of runs of each agreed. With nothing sabotaged, in one run
each before the rule and with it in the suites, at 42 to 100% CPU, each of the
four passed in Chromium and failed in WebKit at its first step, as on Windows
(above), with an empty `readsCutShort` in every report or scene's record;
`external_replay` before the rule passed in Chromium in a second run, the first
having timed out at `body[data-ready]` on its second fixture, as the first run
with its stops left unanswered had. With the rule in `engines()`, at 51 to 100%
CPU, each of the four passed in Chromium, both of `live_recovery`'s scenes and
all three of `external_replay`'s fixtures, and failed in WebKit at its first
step, with an empty `readsCutShort`; WebKit's reports then name in
`readsFailed` the reads their `finally` made after that failure,
`window.noiseState?.snapshot is not a function` and the like, since the
fixture's functions were never made, while `live_motion`'s stop,
`window.motionState?.stop?.()`, does not fail so. Run beside them on the same
host with the rule in the suites, at 36 to 100% CPU, each passed in Chromium as
well, `live_motion` and `external_replay` only in later runs, the earlier ones
having failed a step or lost a fixture to load (`live_motion`'s check that the
board was read once, at 96 to 100% CPU, the 1-s wait for a paused video to drop
its overlay, or a 60-s wait for `body[data-ready]` or for a page to load).
`web/tests/suite-reads.test.js` plays the four suites through to a pass on its
stand-in for Playwright: reads that answer in their `finally` keep the pass,
and reads that never answer or fail there fail every engine in `engines()`,
with their names after the engine's, those cut short first, printed on stderr,
with no failure screenshot and every report written as before; in `live_noise`
and `live_recovery` a snapshot that answers or fails beside a stop that never
answers or fails names each in its list; and a page that throws an uncaught
error, or crashes, as the first of those reads is asked fails every engine with
`uncaught page errors`, printed with the page's error, or, after a line that
names the crash, `a page crashed or closed, or the browser disconnected`,
asking for its screenshot, with nothing printed of the reads, which
`readsCutShort` names.
With a plan for each browser it launches, it fails only the Chromium of
`live_recovery`'s first scene and of `external_replay`'s first fixture, by its
first step, by reads cut short or by reads that fail after its steps passed,
while every other engine passes: each way every other engine, scene and fixture
still runs and passes, every report is written, the run ends with that first
failure, only the failing step's engine asks for a screenshot, and
`live_recovery`'s record keeps `ok` after its checks passed, with no `failure`
of its own.
`web/tests/harness-engines.test.js` runs `engines()` itself, through `main()`
and on a stand-in for Playwright, with a stand-in suite whose steps pass and
whose report names reads cut short, reads that failed or both: the engine fails
with them, in that order, printed after its name, with no screenshot taken or
written; its browser closes, with one `CLOSE_LIMIT` timer for each close; the
next engine runs and passes with lists that name nothing; the run ends with the
first engine's failure, also when both fail so; with a close that never settles
or rejects as well, the report keeps the reads' failure, the close's is in
`cleanupErrors` and printed after it, and the run still ends; and a read that
failed as the browser went away fails the engine once the disconnection has
come, led by it, or, when the disconnection comes 1.5 s later, past the
harness's second of waiting, with the read's own error alone. With the suite's
own failure, an uncaught page error, a crash or the browser's disconnection
before the reads failed as well, the engine fails with that, asking for its
screenshot, which the stand-in takes, with nothing printed of the reads; those
rows pass on the harness as it was too.

Until November 2026 a check in `external_replay`'s `finally` that failed after
one of the fixture's steps had failed replaced that step's failure. The
`finally` stops the replay and then checks what the stop says it left
(`closed`): the replay inactive, with no retained sources and no scratch
pixels. The three checks were `assert.equal()` calls with no message, and an
error thrown in a `finally` replaces the one its `try` threw, so that after a
step failed on a replay that its stop then said was still running, say, the
engine failed with `AssertionError [ERR_ASSERTION]: Expected values to be
strictly equal:` and `true !== false`, which did not say which check failed
(`true !== false` gives a value with no field, and `2 !== 0` could be either
count), and the step's own error was printed nowhere, kept in no report and not
what the run ended with. As the owner chose, the step's own failure now comes
first there too, as it does in `stepThenPutBack()` and, for reads after a
failure, in `engines()` (above). The checks are `checkClosed()`'s, which the
`finally` calls once the stop has settled. It makes all three, comparing as
`assert.equal()` did, and names each that fails in the engine's report's
`stepCleanupErrors`, the list in which `stepThenPutBack()` names a call that
fails to put the page back, as `closed: <its message>`, the message saying
which check failed and what the stop gave: `closed: the stop must leave the
replay inactive (active: true)`, `closed: the stop must leave no retained
sources (retainedSources: 2)` or `closed: the stop must leave no scratch pixels
(scratchPixels: 4096)`, with a string the stop gave in quotes. The list is made
when it first gets an entry, so that the report of a fixture whose stop left
nothing amiss, or left nothing to check, has none, as before. After a step's
own failure nothing is thrown, so that the engine fails with that failure: it
is printed, kept in the report's `failure` and, when it comes first, what the
run ends with, as any engine's own failure is, and nothing is printed for the
checks. After steps that passed, the first check that failed fails the engine,
as it always did, through the `catch` of `engines()`, which asks for the
failure's screenshot, and each check that failed is named in
`stepCleanupErrors` as well, as a call of `stepThenPutBack()` that fails after
a pass is. That failure now reads `AssertionError [ERR_ASSERTION]: the stop
must leave the replay inactive (active: true)`, say, where it read
`AssertionError [ERR_ASSERTION]: Expected values to be strictly equal:` and
`true !== false`: the message is thrown through `assert.fail()`, which keeps it
as it is, since `assert.equal()`, in the Node 22 and 24 here, adds its own diff
to a message it is given. Nothing else changes: the stop comes before the
checks and has `READ_LIMIT`; a stop cut short or failed leaves `closed` null,
nothing to check and its name in `readsCutShort` or `readsFailed`, which fails
an engine that passed in `engines()` (above); a stop that answers nothing
leaves no `closed` in the report and nothing to check; the report's other
fields are as they were; and the other engine and the next fixtures run as
after any failure, the run ending with the first failure. What the page's stop
does after a failed step depends on where the step failed: before `begin()` set
`window.externalReplay` (on image data that will not decode, say), the stop
answers nothing; after that, but before `begin()` made the stop, as in WebKit
on Windows, whose canvas has no `captureStream()`, the stop itself fails, so
that `closed` is null and `readsFailed` names it; and once `begin()` has made
the stop, it says what the replay left, which is checked, even when the
replay never started. Measured on Windows, in both engines, with a preload
making the first fixture's Chromium fail in the page at its step that reads
`externalReplay.error`, with `sabotage.cjs: the step failed`, and making its
stop, which still stopped the replay, answer `active: true`, one run of
each at 62 to 71% CPU: as it was, that engine failed with `AssertionError
[ERR_ASSERTION]: Expected values to be strictly equal:`, which the run ended
with, and the step's error was in no report and printed nowhere; as it is now,
it failed with `page.evaluate: Error: sabotage.cjs: the step failed`, which
the run ended with, its report keeping `closed` as the stop said it and
naming `closed: the stop must leave the replay inactive (active: true)` in
`stepCleanupErrors`, and nothing printed an `AssertionError`. Both times the
other two fixtures passed in Chromium, and WebKit failed at its first step in
all three, as on Windows (above). With nothing sabotaged, in one run of
each at 47 to 88% CPU, all three fixtures passed in Chromium and failed
in WebKit at their first step, as it was and as it is now, every report
with the same fields in the same order; a first pair of runs, at 39 to
87% CPU, lost the second fixture in Chromium, as it was and as it is now,
to a 60-s wait for `body[data-ready]`, the others as in the second pair.
`web/tests/suite-reads.test.js` runs `checkClosed()` on its own, after a failed
step and after a passed one, with a stop that says it left the replay running,
a source retained, scratch pixels or all three, one that answers with none of
the three or with values of another kind (`0` is not `false`, `"0"` not `0` and
`null` not `0`), a clean, inactive replay, no answer (null) and a stop that
answered nothing (undefined): each check that fails named, in the order
checked, and nothing else; after a failure nothing thrown, after a pass the
first that failed thrown, as an assertion with its own message; and what the
list has already kept. And it runs `external_replay` as it is on its stand-in
for Playwright: with each fixture's stop saying it left the replay running, a
source retained, scratch pixels or all three after steps that fail, every
engine of every fixture fails with the step's own error, printed after the
engine's name and what the run ends with, its report keeping `closed` as the
stop said it and naming each check that failed, with nothing printed of the
checks, the stop asked once, with one `READ_LIMIT`, before the failure's
screenshot and the close; with a clean, inactive replay after steps that fail
nothing is named; with a stop that answers nothing after steps that fail, as
when a step fails before the page has `window.externalReplay`, every engine
keeps the step's own error, its report with no `closed` and nothing named;
after steps that pass with the stop saying the replay still runs, every engine
fails with that check's own error, printed and what the run ends with, asking
for its screenshot, and names it; with every reading empty, so that the last
step, the check that a required photograph was read, fails in the two fixtures
that require one, their engines keep that error and name the check, while the
third's steps pass and its engines fail on the check; with only the first
fixture's Chromium failing at its first step so, the other engine and the next
fixtures pass and the run ends with that step's error; with WebKit failing so
in the first two fixtures, after Chromium passed in each, each of those engines
keeps its own error and names the check, since each engine has its own word on
whether its steps passed; and so do the first fixture's WebKit, after that
fixture's Chromium passed its steps and then failed on the check, and the third
fixture's Chromium, after the same browser's steps passed in the first two, the
run then ending with that check's failure, the first, which is all that is
printed of the checks.

Until November 2026 a report file that `live_recovery` or `external_replay`
could not read back or write took the place of the run's first failure.
Each scene of `live_recovery`, and each fixture of `external_replay`, runs
in an `engines()` call of its own, which writes the scene's or fixture's
report file (`live-recovery-clear.json` and `live-recovery-race.json`,
or `external-replay-0.json` to `external-replay-2.json`); the suite reads
it back, in the `finally` of that call's `try`, into the run's own report
(`live-recovery.json` or `external-replay.json`), which it writes once its
server has stopped. A read-back that threw there, on a file that antivirus, an
indexer or OneDrive held, on a disk that failed or on text that was not JSON,
left the loop: the later scenes or fixtures never ran, and the run ended with
that error. A write that threw, in the `finally` that stops the server,
replaced what the `try` had thrown in `live_recovery`, and in `external_replay`
came before the line that throws the first failure, so that the run ended with
the write's error and not with the first engine's failure, which `engines()`
had printed and kept in the scene's or fixture's report. As the owner chose,
the first failure is what these two runs end with now. A report file that
cannot be read back or written is printed at once, on a line of its own, `Could
not read back <file>: <its error>` or `Could not write <file>: <its error>`
(the error's message, or the error itself as a string when it has none), and
its error is kept. After a read-back that fails, the next scene or fixture
runs, as after any engine's failure, and the run's report has the records of
every report read back and none for the one that was not; a report file
that is not there is skipped, as before. The server still stops before
the run's report is written, so that a report that cannot be written does
not hold the run. The run then ends with the first engine's failure, also
when that came after the file's, and only when no engine failed with the
first of the files' errors, a read-back's before the write's, so that a
report file that could not be read back or written never lets a run pass.
Nothing else changes: with every file read back and written, the reports
and the run's end are as they were, and so are the other suites and the
write of an engine's report in `engines()`. Measured on Windows, in both
engines, where WebKit fails every scene and fixture at its first step (above),
one run of each at 98 to 100% CPU: with a preload making the read-back
of the first scene's or fixture's report throw `EBUSY`, each suite as it
was ran that scene or fixture alone, wrote an empty run report and ended
with `Error: EBUSY: resource busy or locked`, and as it is now ran them
all, printed `Could not read back browser-artifacts/live-recovery-clear.json:
EBUSY: …` (or `…/external-replay-0.json: …`), wrote the later ones' records
to the run's report and ended with WebKit's failure in the first; with
a folder where the run's report goes, each as it was ended with `Error: EISDIR:
illegal operation on a directory`, and as it is now printed `Could not write
browser-artifacts/live-recovery.json: EISDIR: …` (or `…/external-replay.json:
…`) and ended with that failure of WebKit's, the server having exited before
the write in all four. With nothing in the way, in one run of each at 97 to
100% CPU, each suite's reports had the same fields in the same order as it was
and as it is now; three other runs of `external_replay` as it was lost the
third fixture in Chromium to a 60-s wait for `body[data-ready]`, which comes
before its steps. `web/tests/suite-reads.test.js` runs both suites as they are
on its stand-in for Playwright, with a second preload that makes the read of a
report file throw `EBUSY`, throw a string or null, which have no message, or
return text that is not JSON, and that says when the stand-in for the server
has stopped and when the run's report is written. With the first scene's or
fixture's report unreadable and its Chromium failing, every scene or fixture
runs, each engine writing its report, the line is printed once, the run's
report has the others' records, and the run ends with that engine's failure; so
it does when the engine that fails is a later scene's or fixture's, the
line printed before that engine fails; when two engines fail, each in a
scene or fixture of its own and with its own error, the run ends with the
first's; a report that reads back as text that is not JSON is printed with
`JSON.parse()`'s own message; and with every engine passing the run ends with
the read-back's error and exit code 1. So it does with the last scene's or
fixture's report unreadable, the run's report keeping the records read back
before it; with the first one's not JSON and the last one's unreadable, each is
printed in turn, every scene or fixture having run, and the run ends with the
first of the two errors; and what a read-back throws with no message, a
string or null, is printed as a string, and the run ends with it, with
exit code 1. With a folder where the run's report goes, the server stops
before the write, the write's failure is printed, and the run ends with
the first engine's failure, or with the write's error when every engine passed;
and with both a report that cannot be read back and that folder, both are
printed in turn and the run ends with the read-back's error. The two rows of
`web/tests/harness-close.test.js` that put a file where `browser-artifacts`
goes, so that no engine starts, check that the write's failure is the one line
printed of the report files and that the run ends with the error `engines()`
threw.

The offline smoke suite asks `serve()` for a fixed port (8765), since it
stops and restarts its origin and the service worker's cache must still belong
to it. Three suites serve the site themselves: `ocr_latency` from its own Node
server on port 8777, which can serve a second build beside it; `solver_update`
from a Node server on a port the system picks, to control what each request
returns; and `detect_benchmark_regressions` through the corpus benchmark
runner, for which it starts the same server as `serve()` does on port 8782.
The stale-build check inside
`photo_read` serves the built site from a Node server on a port the system
picks too, as built and then as later deploys would serve it, and the check of
lost files as built, but for the one whose connection it breaks. `review_safety` and
`structural_capture` do not run alone: `live_camera` and `review_safety` call
them with their page. The service-worker unit tests share
`web/tests/service-worker-fixture.js`, an in-memory CacheStorage with the
install, activate and fetch events driven by hand.

The `Build and deploy phone scanner` workflow is the full Chromium/WebKit deployment gate. A push to master runs it only when it changes what the site or the gate reads: `web/`, the solver (`blood/solver.wasm`), `LICENSE`, the vendored licence texts, the npm packages (`package.json` and its lock file), the build and fixture scripts, the suites, the three corpus modules the scanner-settings suite loads, `Examples/BrowserScanner/`, the workflow and the setup-scanner action, documents excluded. A pull request that changes any of these meets the whole gate before merge. Master publishes only where the app came out changed ([README.md](README.md), "Build and deploy"). Every master deployment waits for `live-acceptance` on a separate runner, which downloads `scanner-static-build` from that run, checks its build identifier and runs the moving-feed and cross-feature suites on that exact artifact before Pages can publish, and for `live-camera`, which does the same for the live-camera suite beside it. `Scanner quality` runs the recognition suites, and the external-picture replay with the harness's own check, in two parallel jobs on pull requests that touch the scanner, and weekly on master, since no push runs them. `Browser branch tests` runs the unit tests and parse checks on every pull request, and the repository's own tests (`tests/*.test.mjs`): some of them test the jobs that decide what runs, and must not sit behind those jobs. Normal Linux/Windows CI, which tests the solver, remains independent. All four start on every pull request, so that their checks always report; in all but `Browser branch tests` a first job decides whether the rest needs to run.

The five jobs that run suites (`build`, `live-acceptance`, both `live-camera` legs, `recognition` and `live`) run in the Playwright image of the version `package.json` names, `mcr.microsoft.com/playwright:v1.66.1-noble` pinned by digest, on `ubuntu-24.04` runners. The image brings Chromium, WebKit and their system packages, so no job installs packages with apt or downloads browsers; before, `npx playwright install --with-deps` waited on the runner's Ubuntu mirror in every job, once for 19 minutes of a 20-minute job. The jobs run as the runner's user and mount the runner's DejaVu and Lato fonts read-only, because the image lacks them: the suites draw DejaVu, and WebKit's serif, sans-serif and monospace are DejaVu (without them it drew those in WenQuanYi Zen Hei). setup-scanner stops without DejaVu; Lato is mounted only to keep the runner's font set, since nothing draws it, so a runner image without it stops nothing. With these fonts both engines drew, in the image of Playwright 1.63, what they had drawn under the old setup, pixel for pixel: a probe compared the eleven families the suites write their test pictures in, at every size the suites use, the fonts the app draws on its canvases, at their weights, and the page's own CSS fonts, with and without Lato. A Playwright update changes the version in `package.json` and its lock file and the image tag and digest in the five jobs together: `tests/workflows.test.mjs` checks that they agree, and setup-scanner stops in an image of another version. Its new engines can draw differently. From 1.63 to 1.64, a probe of the suites' text, the app's canvas text, the fixture photos' decoding and the canvas resampling found Chromium (153 to 156) unchanged pixel for pixel, and WebKit (26.6 to 27.2) unchanged except that canvas text set with `textBaseline = "middle"` now sits higher, with the same glyphs: the suites' text, which most suites set that way, by up to 7 px (FreeSans and FreeSerif up to 1 px either way), and the app's own by up to 2 px, since `app.js`, `photo-flow.js` and `live-overlay.js` draw the solution over the photo, the corner numbers and the live overlay's digits and legend the same way. The suites pass with that, but if Safari ships this WebKit change, those labels sit higher there too. The recognition suites still read every clue they read before (only some review flags moved). `live_recovery_regressions.cjs` failed in WebKit because its scene turned on its digits' exact pixel position: its blur reached into a structural strip of the content comparison, and the OCR read or flagged the blurred clue depending on where its strokes fell. It now draws its digits by their ink, blurs only the part of the retried clue's cell that no strip samples, with a Gaussian it computes itself, and keeps each decision it tests well inside its limit at any digit offset of up to 3 px, in both engines. WebKit 27.2 also reports a `style-src` violation for its own inline style on every `<select>`, once per page load, which `browser_smoke.cjs` ignores in WebKit only, up to that count on each select's line, so an inline style on such a line still fails in both engines. Playwright 1.64.1 kept 1.64.0's browser builds (Chromium 156.0.8078.4, WebKit 27.2), and its image is built from the same Dockerfile on the same Ubuntu base; it fixes two driver bugs, Electron's first window and Chromium 155+ aborting a preflighted cross-origin redirect while a route is registered. Playwright 1.65.0 moves Chromium to 158.0.8127.18 and keeps WebKit 27.2 in a newer build, in which the false `style-src` report for a `<select>`'s own inline style is fixed (microsoft/playwright#43416); `browser_smoke.cjs` keeps its allowance, which only tolerates such reports. Its image brings Node.js 26 instead of 24, which no suite runs on, since setup-scanner puts Node 22 first. No drawing probe compared its engines with 1.64.1's: the update rests on the suites passing in its image. Playwright 1.65.1 moves Chromium to 159.0.8154.6 and keeps 1.65.0's WebKit build. It fixes two driver bugs, a decorated class with a static field that failed to load under `useDefineForClassFields: false` and test locations one column off under Bun 1.4.4 and later, and its image now runs `apt-get upgrade` over its Ubuntu base for security fixes the base lacks. No drawing probe compared its engines with 1.65.0's either. Playwright 1.66.0 moves Chromium to 160.0.8195.19 and keeps WebKit 27.2 in a newer build. Of its breaking changes, only `locator.waitForFunction()`'s, which now waits for a promise its predicate returns, is near the suites, and they call only `page.waitForFunction()`, with plain predicates; they take no aria snapshots and set no cookies. Its image installs Node.js from nodejs.org rather than NodeSource, which no suite runs on either. No drawing probe compared its engines with 1.65.1's. Playwright 1.66.1 moves Chromium to 161.0.8219.4 and keeps WebKit 27.2 in a newer build, with bug fixes only. No drawing probe compared its engines with 1.66.0's either, but the `recognition` job read its pages exactly as before, flags included. The jobs name one Ubuntu release and not `ubuntu-latest`, since the fonts come from the runner.

### The test camera's stall

A suite's camera is a canvas captured as a stream. On 22 December 2026 five of
the deployment gate's first 31 WebKit camera jobs failed because the page's
player showed that stream's first frame and no more, with its clock and the
stream running on. Two measurements on the hosted runner, 7,110 openings of the
app's camera, showed what stops and what starts it again:

| WebKit on Linux, the app's camera | Openings | Stalled |
| --- | ---: | ---: |
| opened first on a page just loaded | 2,273 | 28 (1.2%) |
| opened again right after a close | 855 | 78 (9.1%) |
| and a third time | 638 | 13 (2.0%) |
| any of the three, with the stream attached again (`installKeepPlaying()` in `harness.cjs`) | 1,926 | 0; 85 were started again |

It is the player that stops, not the stream: in all of 187 stalls looked at,
another player on the same stream ran, and the page's own ran once the stream
was attached to it again. These did not cure it: a canvas of its own for each
stream (6% of 176), a second between the close and the opening (6% of 214), a
stream handed out only once another player had shown two of its frames, or
after three seconds (2% of 211; that player itself stood at one frame in 9 of
them), and three other ways to pace the frames (13% to 21%). With the stream
attached again the app read the board in all of the 1,926 openings. Chromium has
not shown the stall. A report counts what was started again (`playersRevived`),
and an engine with more than five fails: chance gives most runs none and few
more than one. A fault of the app's that stops its player at one opening only
passes, and shows in that count.

### Suite inventory

The 30 suites under `scripts/` (`harness.cjs` is the shared runner,
`watch.cjs` the watch it keeps on its browsers and their timed close, which
the suites with browsers of their own and the corpus benchmark runner share, and
`import_safety_checks.cjs`, `webp_import_checks.cjs`,
`stale_build_checks.cjs` and `lost_file_checks.cjs` are parts of `photo_read_regressions.cjs`; none is a
suite) and the workflow jobs that run
them. `build` is the deployment gate's
main job in `browser-pages.yml`; `live-acceptance` and the per-engine
`live-camera (chromium)` and `live-camera (webkit)` are its three fresh-runner
jobs on the built artifact; `recognition` and `live` are the two parallel jobs of
`scan-input.yml` ("Scanner quality"). The camera suites are described in more
detail in [LIVE_CAMERA.md](LIVE_CAMERA.md).

| Suite | Proves | Runs in |
| --- | --- | --- |
| `app_review_regressions.cjs` | file download/import, camera-preference races, the frozen solution's Clear (tab order, a setting changed while frozen) and modal behaviour in the real UI; the shutter named by the words it shows, and keyboard focus visible on a selected board cell, in another colour, in the Cages and Inequalities tools; the look of a black cell in doubt, in a clash and checked, and focus on the first two; on an iPhone's screens, upright and on its side, every button of the camera's panel in reach in each state, and no field under 16 px | `live-acceptance` |
| `browser_regressions.cjs` | generated OCR, perspective and review regressions on the production scanner; a page read under a type it does not fit says so and is read again in one tap | `build` |
| `browser_smoke.cjs` | all twelve families through the real solver, offline reload with the origin stopped | `build` |
| `cell_editor_regressions.cjs` | the window for one cell with a controlled reader: the piece of the photograph, the field and the dark button in sight at phone sizes, upright and on the side, also above the keyboard by Safari's rule, for every kind of cell; the round through the doubtful clues goes on after **Save & next** and **Clear**, one clue for a double tap; a value is refused by the app, never by the browser's own check of the form, and a clue saved as it is leaves the solution | `live-acceptance` |
| `detect_benchmark_regressions.cjs` | one corrupt image cannot discard the detection results around it; `--live` measures the live camera's two looks (a lattice of dots, a grid to the photograph's path and to the closer look, is none to the usual one); the real `detect_benchmark` command, in a process of its own, interrupted during a read (SIGINT, and SIGHUP on a browser whose close never settles; on Windows its handlers are called directly): it ends by itself with exit code 1, its report final (`interrupted`, the true `cleanupErrors`, `notRun` right) and no process Node started for it left running; SIGTERM twice on such a browser, the second during the clean-up: it ends with 143, its report as the run saved it before the clean-up (`interrupted`, `notRun` right), again with nothing left running (the server outlives a process that just exits only on Linux and macOS, so CI is what shows that) | inside `scanner_settings` |
| `external_replay_regressions.cjs` | three external pictures through automatic detection, tracking and real OCR: no wrong, missed or invented clue unflagged; the two clean pinned photographs must complete an 81-cell reading in each engine within 25 seconds, while the third may be declined and is recorded | `live` |
| `harness_regressions.cjs` | the harness itself: a page that crashes while its suite waits (Chromium, through a CDP session's `Page.crash`), a page in a context the suite opened that crashes while the suite carries on, and a browser that goes away each fail the engine and lead its failure (in the report, the log and the error thrown), with the event, its time and the page's URL in `ended`; a page that is gone gets no screenshot, the suite's own page still there one; a suite's own failure on a page that is still there is led by nothing and gets its screenshot at once; a context the suite closes itself is no news; every engine runs after the first failure; uncaught errors thrown in the suite's page, in a tab it opens beside it and in a page in a context it opens each fail the engine though the suite carries on, all in `errors`, the other pages' with their URL; a close that never settles, with the browser left running or after it was closed past the harness, ends the run by itself all the same, in a process of its own: exit code 1, the timed-out close in `cleanupErrors` and on stderr, the next engine run and none of the processes Node started for the run left running | `live` |
| `live_camera_regressions.cjs` | real canvas MediaStream, production OCR, solver and IndexedDB: the live video as the display (no camera frame on the canvas before the freeze, one at it; the canvas in the video's box on phone, tablet and desktop screens, and taking the touches), live solutions frozen until Clear (camera kept on, video paused but attached; turned off by an app switch), the frozen row at 320 px with and without Start preview and a legend whose counts take no room of their own, a live capture without automatic solving (a fresh verified frame with its reading, shown as stored), the camera with Editing set to Play and automatic solving ticked (it only reads: no solver started, no freeze, the help line and the export say why, the shutter keeps the reading), the paper a quarter turn round (no freeze; the help line and the export say the grid looks sideways), the camera opened again (its help line starts with the panel's starting text, and the last line of the session before is not shown again; its preview canvas has the page's own name and none of the session's marks from the tap on), the freeze's wait for clearer clues, off by default (frozen without waiting for a yellow clue's retries) and ticked through its checkbox (saved, restored, three seconds held with its text), a captured reading's review in the editor (as many cells highlighted as the frozen picture shows yellow, with the reading's note), a captured reading that looks upside down (every digit highlighted under the turn note while its still is read again; read turned, the turned reading replaces it under review, read as it lies, it keeps its own flags and note, after a first note that the page may still be turned, pointing to Rotate; the check's task ends either way), exact shutter pixels, reload and delete | `live-camera`, one job per engine |
| `live_features_regressions.cjs` | the real tracking worker in both pixel transports (a bitmap read back in the worker, which Chromium must decide for, and the page's own readback) with the same verdicts and corners, on a frame tracked at its own size and on a 1600 × 1600 one scaled to 1280 × 1280, and, wherever bitmaps are decided, the same pixels (within 2) and each transport's anchor verified on the other's pixels at its corners; transfer and queue behaviour, selected-cell OCR and diagnostic download privacy | `live-acceptance` |
| `live_motion_regressions.cjs` | a moving 22-clue scene is read in one pass without motion cancellation, with pixel witnesses in the frame the camera adopted; external-picture tracking when `live-fixtures/` is there | `live-acceptance` |
| `live_noise_regressions.cjs` | a board re-noised in every frame is read once through automatic detection, the real tracking worker and OCR; covering it keeps the reading and a changed digit replaces it with a reading of the new digit, every blank cell blank and no wrong clue unflagged (on some noisy frames the OCR misreads another clue, a 5 or a 1 as a 3, and flags it); where bitmaps are decided, a frame whose bitmap reads back transparent and one whose bitmap is 1 × 1 are each lost alone (the reading stays, read once, on bitmaps), also right after the change | `live-acceptance` |
| `live_recovery_regressions.cjs` | degraded-to-clear automatic recovery of one printed cell with nothing injected | `live-acceptance` |
| `live_soak_regressions.cjs` | twenty camera sessions leave no workers, timers, buffers or open ImageBitmaps behind (every bitmap transferred to a tracking worker or closed) | `live-acceptance` |
| `newspaper_regressions.cjs` | the two real newspaper crops: no wrong, missed or invented clue unflagged | `build` |
| `ocr_latency_regressions.cjs` | one warm OCR engine is reused across reads; times are reported, not enforced | `build` |
| `ocr_quality_regressions.cjs` | contrast, resolution, blur and generated-clue quality floors with zero unflagged discrepancies | `recognition`; `build` on pushes and manual runs |
| `open_tabs_regressions.cjs` | two tabs in one browser over its real stores: the same game played in both, also by one that slept meanwhile, a clue corrected in the one, another puzzle in the one, also where nothing was done in the other yet, a window or a solve open in the other, a tab closed or loaded anew, a store that refuses; nothing is lost, Undo has the other version, and the line that says so is in sight where the board is | `build` |
| `photo_read_regressions.cjs` | a failed, malformed or cancelled photo read preserves the solved board, overlay and session; Undo of a game's move over a newer photograph, which keeps its own size; through the real codecs, JPEG imports with EXIF orientations 1-8 get bounded, correctly turned previews and original-detail crops, also where `createImageBitmap` refuses `imageOrientation: "from-image"` as Safari before 17.2 does, and a HEIC the browser cannot decode is refused by name without a full decode (`import_safety_checks.cjs`), WebP imports with EXIF 1-8, with or without ImageBitmap, are turned once, in the preview and in the original-detail crop after 0-3 user turns (`webp_import_checks.cjs`), a real failed service-worker install is retried by its Reload button without losing the saved puzzle, and a page left on the previous build after a deploy, under its own service worker and with the real OCR, kept open (the deploy waits up to 20 s for the browser's own update check after its last navigation): **Download for offline use**, which starts no worker, brings the update banner through the worker's own check at its first missing file; when the deploy changed the OCR runtime, the read and the next download then name **Update app & reload**; after a deploy with the same runtime the page reads the newspaper photo and prepares offline use from that build's identical files while its worker gets that build installed, and reads it again after the update; the next update, chosen while a file of the offline download does not come, starts at once, and the updated page goes on with the download, in sight (`stale_build_checks.cjs`); and on a first visit one file after the other does not come (a module of the page, the solver's and the image worker, the solver, each part of the OCR runtime): the page says so in a line of its own, in sight on an iPhone SE's screen, and with the connection back the same tap, or that line's link, is enough (`lost_file_checks.cjs`) | `build` |
| `phone_screen_regressions.cjs` | what a person sees and does on the screens of an iPhone SE and an iPhone 15, upright and on their side: after each tap (an example, a photograph with and without a grid, a Read that fails, a refused file, import, layout and camera, Solve without a solution, Check answers and others) every line of the message is asked for with `elementFromPoint`, and one outside the window or under a bar fails; Read puzzle in reach and the board's Solve away while the crop editor is open, Stop beside it; a cell of the board in sight after a Read though a picture is saved; a finger that scrolls the photograph and one that moves a corner (Chromium, whose DevTools send real touches), a mouse; where the keyboard's focus is and goes; the jump for less motion; the seven buttons that save a file, as downloads and, with stand-ins for the app on the Home Screen and its share sheet, through that alone; the logo | `build` |
| `play_regressions.cjs` | Play mode against the real solver: answers, clashes, checking, hints, completion, reload | `build` |
| `play_safety_regressions.cjs` | scan confirmation for Check and Hint, the clues confirmed in doubt highlighted again on a board without a solution or with several, uniqueness, cancellation and late callbacks | `build` |
| `recognition_fragments_regressions.cjs` | damaged glyphs stay complete, marked and reviewable | `recognition` |
| `recognition_segments_regressions.cjs` | paired narrow-number and quality cases against a pinned baseline scanner; no previously correct cell lost | `recognition` |
| `review_safety_regressions.cjs` | single-clue changes retire overlays (a frozen solution keeps its frame until Clear reads the change); faint clues keep ink evidence; deleted pictures stay deleted | inside `live_camera` |
| `scan_input_regressions.cjs` | original-detail decoding, EXIF orientation, local cell alignment and end-to-end photo scans against a pinned baseline | `recognition` |
| `scanner_repair_regressions.cjs` | retained black clues, reload and undo, failed re-detection, import limits, cage-operator validation, the largest cage target through the page's own field | `build` |
| `scanner_settings_regressions.cjs` | dimension and type corrections, undo and the solver with deterministic scanner results; a clear reading left unsolved while Editing is set to Play; a type left in the list from the last time (the line, nothing solved, the tap that sets the list back), a photograph read again as another type and a rename where it loses nothing | `build` |
| `solver_update_regressions.cjs` | a two-tab service-worker update while an old solver worker is still initializing; a worker that the old tab starts after it gets its own build's modules | `build` |
| `structural_capture_regressions.cjs` | changed cage labels, walls and signs invalidate the live view (a frozen solution after Clear); pictures are owned across tabs | inside `review_safety` |
| `twelve_boards_regressions.cjs` | a small board of every family, the whole way: printed, chosen as a photograph, found, read with the real OCR (one mark of a board may be misread, or two of a cage puzzle's, if they are highlighted, but no sign beside a number that is read right), solved, and what the app then draws read back against the print: on the board the numbers, sums, signs, cages, box lines, black cells and the loop, over the photograph the answers in their cells or the loop on its dots, there to be seen, and nothing else; one board more has two solutions, for **Other solution**. Each photograph has two workers of its own, which its Read finds and leaves running; an app switch ends them, but not during a Read, and so does leaving the page | `build` |

Three suites depend on an earlier step in the same job: `recognition_segments`
and `scan_input` compare against `browser-artifacts/ocr-quality.json`, which
`ocr_quality` writes (run alone, they stop with a message saying so), and
`external_replay` needs `live-fixtures/` from `scripts/fetch_live_fixtures.cjs`.
`live_motion` tracks those pictures too, but only when `live-fixtures/` is
there: without it, it skips that part, says so in its log and in its report
(`corpus: { skipped: "no live-fixtures/fixtures.json" }` in
`live-motion.json`) and passes on the rest. `web/tests/live-motion-pictures.test.js`
covers both cases without a browser.

### Running the suites from an export

The suites run from an export of a commit too (`git archive <commit> | tar -x
-C <dir>`), as when testing a commit without checking it out. Extract it
outside every checkout: inside one, the build takes that checkout's `HEAD` for
its build id without a word.
Three things differ from a checkout:

- **The build id.** An export has no `.git`, and `scripts/build_web.cjs` takes
  the build id from `git rev-parse HEAD`, so there it stops with "not a git
  repository". Give it the git directory of a checkout whose `HEAD` is the
  exported commit, which `git -C <checkout> rev-parse --absolute-git-dir`
  prints (for a worktree, its directory under the repository's
  `.git/worktrees/`): `GIT_DIR=<that directory> node scripts/build_web.cjs`.
  Nothing is written there, and the site carries the commit's own build id,
  as a checkout's build does (`build-info.json` names the commit). Without
  such a checkout, run `git init` in the export and commit once (`git -c
  user.name=export -c user.email=export@localhost commit --allow-empty -m
  export`, which needs no git identity): the site then carries that commit's
  id, which serves the suites as well. `scan_input` and
  `recognition_segments` need a `GIT_DIR` that holds their pinned commit,
  which such a repository does not, since `baselineSite()` takes their
  pinned files from `git show`.
- **`node_modules`.** Install the packages as in a checkout, with `npm ci
  --ignore-scripts`, then `npx playwright install chromium webkit` where that
  version's browsers are not installed yet. Or link a checkout's
  `node_modules` into the export (on Windows a junction, which needs no
  privilege).
- **File times.** `tar -x` dates every file at the commit's time, on a whole
  second. WebKit on Windows (27.2) dates a file it opens itself in whole
  seconds, and a file modified on a whole second now and then a second early;
  a read of a `File` whose date has changed since the `File` was made fails:
  with `NotFoundError`, "The object can not be found here.", or, in
  `createImageBitmap`, with `InvalidStateError`. Given a path,
  Playwright's `setInputFiles` lets WebKit open the file, so in an export on
  Windows the app refuses a photo chosen that way now and then: in a probe
  that chose such a file 40 times, 87 of 160 reads failed, and none failed for a
  file dated half a second later, in Chromium, or for the same bytes handed
  over as `{ name, mimeType, buffer }`. Every suite therefore hands the page
  its files as bytes, which `tests/node-tooling.test.mjs` checks. The
  stale-build check chose its photo by path until October 2026: from an
  export, its WebKit run stopped at its 120-second wait for "Grid found."
  after the app had refused the photo, before or after the update.
  `web/tests/stale-build-photo.test.js` checks without a browser that it
  hands the photo over as bytes, waits through the app's progress, and stops
  at once, with the app's words, when the app refuses it. `tar -x -m` dates the files at the extraction instead.
  A checkout dates its files when it writes them, which is almost never on a
  whole second, so CI's runners do not meet this.

### Live-camera suite timing

`live_camera_regressions.cjs` records the wall time of every phase per engine
in `live-camera.json` (`phases`, in start order; a nested phase is part of its
parent) and prints one line per phase. On the hosted runner (run 36181850845,
2026-09-25), in seconds:

| Phase | Chromium | WebKit |
| --- | ---: | ---: |
| live solve | 3.4 | 14.0 |
| capture and diagnostics | 0.3 | 1.9 |
| saved picture reload and deletion | 0.2 | 0.4 |
| moving away and closing | 3.8 | 12.4 |
| unread evidence | 1.1 | 9.2 |
| capture without a live reading | 0.8 | 9.4 |
| detector recovery: settings | 2.5 | 9.9 |
| detector recovery: deadline | 9.4 | 17.6 |
| review safety | 50.8 | 65.6 |
| · changed content | 6.9 | 9.2 |
| · capture ordering | 0.1 | 0.2 |
| · faint clues | 2.9 | 3.1 |
| · structural capture | 40.9 | 53.1 |
| · · structural changes | 4.4 | 6.2 |
| · · twelve faint structural variants | 34.7 | 44.2 |
| · · real photographs | 1.2 | 1.2 |
| · · picture ownership across tabs | 0.6 | 1.4 |
| total | 72.3 | 140.4 |

Since the solved view freezes until Clear, "moving away and closing" is
"moving away, Clear and closing", which holds the frozen view for 1.5 s and
watches the live view for 1.5 s after Clear, and two phases follow it:
"frozen, camera off" (an app switch while frozen, Clear asking for the camera
again, a second live solve and a frozen shutter) and "320 px" (a third live
solve on a 320 × 568 screen). The table predates them; two local Chromium
runs on a shared Windows host took 5.5 to 8.9, 2.0 to 5.9 and 1.3 to 2.9 s for
the three, where "live solve" took 5.2 to 5.6 s; the second run took 84 s in
all. "The freeze's wait, off by default and on through its checkbox" came
later still: a solve with the box as installed (on a page just loaded too,
since the phase before it ends with a page load), two page loads, a solve on a
cold solver and the three-second wait. Without its first solve it took
5.3 to 9.5 s in three local Chromium runs (2026-10-08), where the whole suite
took 65 to 99 s; with it, 7.2 to 10.8 s in three runs whose whole suite took
68 to 86 s. Two phases came with it: "viewfinder layers", the first, which
starts the camera on a phone, a tablet and a desktop screen to check that the
canvas and the video share one box, and "live capture with automatic
solving off", after "320 px", a live capture that does not freeze. In run
39142492063 (2026-10-18) they took 0.7 and 1.6 s in Chromium and 20.9 and
10.2 s in WebKit, of 69.6 and 205.0 s in all. "A page lying sideways", after
"live capture with automatic solving off", came with the live view's turn
guidance: a page a quarter turn round, read with real OCR, does not freeze,
and the help line names the turn. It took 4.4 and 5.8 s in two local
Chromium runs (2026-10-20). Two phases after "the freeze's wait" follow a
capture into the editor: "a captured reading's review in the editor" (the
cells and note the frozen picture showed) and "a captured reading that looks
upside down, read again", turned and as it lies (the still read again for
its turn). They took 2.3 to 2.9 s and 2.1 to 2.6 s each in local Chromium runs
(2026-10-20 and 21). "The camera in Play", after "live capture with automatic
solving off", came with the owner's choice of November 2026 that the camera
only reads while Editing is set to Play: with automatic solving ticked, the
real page's camera reads the paper, starts no solver and does not freeze,
also three seconds on, which the step waits out; the help line says why as
the reading completes, and three seconds on it is none of the lines a solve
writes (`web/tests/step-cleanups.test.js` plays the step on its stand-in page
with each such line, which fails it, and with lines of a camera that only
reads, which pass); the export records Play, and the shutter keeps the
reading. It took 5.1 and 6.0 s in two local Chromium runs (2026-11-13), and
4.4 s in Chromium and 12.7 s in WebKit on the hosted runner (run
43335500472). Since the owner's next choice of that month, that the page
keeps its solver while the camera reads in Play, the step first
has the page start one (the board on the page, loaded again) and waits for
it. Three seconds into the reading it checks that the page has it, warm: a
camera that took it over and handed it back as it closed, which the checks
after the close cannot tell from one that left it alone, would leave the page
without one meanwhile (the review of the change built such a page, and the
step passed on it until it had this check). Once the camera has closed it
checks that the solver is still warm and that no solver was started from
the tap on, so that it is the same one (`web/tests/step-cleanups.test.js`
plays the step with a solver that is not the page's while the camera
reads, that is gone afterwards, or another, each of which fails it, and holds
what the step asks the page to the letter, since its stand-in page answers
whatever it is asked). Loading the board again also clears the board's review
marks; no later phase reads them. With that start of what was then Python the step
took 6.9, 7.6 and 7.5 s in three local Chromium runs (2026-11-15, on a
machine that other work had at 80 to 100% CPU), and 6.9 s in Chromium and
14.5 s in WebKit on the hosted runner (run 44067502487).
`web/tests/suite-docs.test.js` fails when this section
does not name a phase the suite times.

"A camera opened again", after "a page lying sideways", came with the owner's
choice of November 2026 that the camera's panel starts every session with its
starting text. The closed panel still holds the last line of the phase before
("The grid looks sideways. …"); the camera is opened again, and the help line
is the starting text as the tap is heard on the document, it is the first
line written from the tap on, and the old line is not written again before
the camera's own first line, its aiming line (in WebKit the page's offer of
Start preview can come in between, after eight seconds without a frame: on
the hosted runner it came at this phase's opening and not at the one of the
phase before, in run 43676136613). Until then a panel opened again showed the
old line for that stretch. Nothing in the phase is timed: an observer keeps
the line as it stands each time the page has written it. On a page whose
camera has not been opened the phase opens it once first, up to the camera's
aiming line (and on until its canvas is named after what it shows, below),
and closes it, for a line to be the old one; closed at the first
line that is not the starting text, as at first, that session left WebKit's
offer of Start preview as the old line, which the reopening writes again, and
the phase then failed on a page that was right (the review's run with a camera
that gives no frame until Start preview; the hosted runs never take this way
in).
With the line the phase reads what the preview canvas says of itself, its
accessible name and its marks (its data attributes: the view, the overlay and
the counts, which the suites wait on, and whether the overlay is delayed,
which only unit tests read), as the
closed panel holds it and as the tap is heard: since the owner's next choice
of that month the tap gives the canvas the page's own name again, "Live camera
preview", and takes its marks away, which was not part of that choice and came
with it, where the canvas kept the last session's name and marks until the
camera started. The session before must have left both there, its marks and a
name that is not the page's own, or the phase would check nothing: a live view
without an outline is named as the page names it, and after a session closed
in that state a tap that never set the name passed the phase (the review's run
of the phase alone, with a tap that took the marks and left the name: the
session the phase opens for itself was closed at the aiming line then). So
that session is closed only once its canvas is named after what it shows (an
outline, or more), the phase opens it also where the last session left the
canvas the page's own name, and the phase fails where the closed panel's
canvas has that name all the same. The close is made in the page, in the run
that sees the name (`closeOnceNamed()`, which the phase's wait asks until it
says yes): a live view goes back to the page's own name whenever its outline
is no longer current, without a frame for half a second or with a sample two
seconds old, and a close one call after the wait could fall on that (the
review's reading; of fifteen such closes it measured in Chromium, 43 to 85 ms
after the first outline, none did). In Chromium on the hosted runner the
phase before closed with an outline shown (run 44748493194: "Live camera.
Grid outline shown; reading: …").
The phase ends by loading the page afresh with its camera fixture. Its
session may have read and frozen by the time it is closed, and until the tap
set the canvas back, the canvas kept a session's "frozen" mark and counts
until the next session drew; the phase after it, "the freeze's wait", waits
for a freeze and passed at once on such a mark, in WebKit on the hosted
runner, with an earlier form of this phase that froze a session of its own and
closed a second one before it had drawn: "the freeze's wait" then failed on
the old counts (run 43672141576). No wait passes on an old mark any more,
since the next opening's tap takes it away; the page is loaded afresh all the
same, and the phases after this one start on a page that has had no camera
session. Nothing in the app reads those marks.
`web/tests/camera-opened-again.test.js` plays the phase on a stand-in page
that answers as the page does now, and as it did before either choice, which
fails it, and runs what the phase leaves in the page (its listener for the
tap, its observer of the help line and its reading of the canvas) on a
stand-in for a page's document. In local
Chromium the phase took 0.8 s run by itself on a new page (2026-11-15).

The twelve faint structural variants are over a third of the suite. It used
to be the first step of `build`, which every later job waits for; in its own
`live-camera` job beside `live-acceptance`, a pull request's gate went from
732 s (build 520 s, then live-acceptance 201 s) to 590 s (build 308 s, then
live-camera 271 s alongside live-acceptance 199 s), at about two more billed
runner minutes per run. Since then each engine has its own job
(`BROWSER_ENGINES` selects the harness's engine): on the pull request that
split it (run 36188868585) the stage after `build` took 203 s instead of
263-307 s, with Chromium's camera job at 112 s, WebKit's at 192 s and
`live-acceptance` at 203 s. The longest of the three varies between WebKit's
camera job and `live-acceptance`; splitting `live-acceptance` by engine too
would save only about ten seconds, so it stays one job.

## Unit tests by area

`node --test --test-timeout=60000 web/tests/*.test.js` runs every browser
unit test; those of the solver are in `blood/`. With the timeout, a
regression that leaves a test waiting for ever (a decode queue that is never
released, say) fails after a minute instead of hanging the run until CI's job
limit. In Node 22, CI's version, the limit covers each test file as a whole as
well as each test: a file still running at a minute fails by its file's name,
with the test it was waiting on unnamed and its later tests not run, and the
other files go on. Node 24 limits each test alone: it names the test and goes
on with the file, but what that test left running, a timer say, can keep the
run from ending. A loop that polls does that, since it keeps its file's process
alive past the timeout, so it has to end: a test has its stand-in raise what it
would wait for, as the corpus runners' stalled reads raise their interrupt, or
bounds the loop with `t.signal.aborted`.

- **Camera and live tracking:** listed under "Tests" in [LIVE_CAMERA.md](LIVE_CAMERA.md). `live-sampling.test.js` counts what the live camera samples and reads back while it aims at nothing and while it tracks a grid (snapshots, readbacks and the scratch canvases' sizes); no browser suite measures that. `live-transport.test.js` covers the bitmap transport on the camera (no tracking readback on the main thread, bitmaps transferred or closed whatever retires their frame, a frame lost to its bitmap, or to a readback of its own with no picture, costing that frame alone, the restart once bitmap frames keep being lost for half a second, and a video that keeps having no picture read back at the sampling interval rather than its frame rate; its simulation can drive the frame scheduler's `requestVideoFrameCallback` clock at a camera's frame rate), `live-tracker.test.js` its handshake and `live-tracking-pixels.test.js` the worker's readback. `camera-lifecycle.test.js` also covers cancellation while permission, video playback or grid detection is pending, and editing and solving stopping capture.
- **Recognition:** [OCR_QUALITY.md](OCR_QUALITY.md) names each mechanism's tests. `fragmented-clues.test.js` covers complete fragmented crops in both ink polarities and trailing digits, rejected speckles, unchanged connected glyphs, and review or red unknown status before any solver-backed blue entry. `cage-partition.test.js` covers the cage partition in both print styles (on grey paper, with outlines dashed 6 to 12% inside the cells, beside one stray heavy stroke, past Killer's box lines), the clue regions in pixels on two boards and the operator read from the crop `cageLabelCrop` makes; `corner-targets.test.js` finding a Kakuro cell's two sums beside its printed diagonal, the crops they are read from, the blocked cells of a page that prints them light grey, in any light, and the marked or corrected Sudokus that are no such page; `cage-operator.test.js` each operator's shape, and each rule whose loss turned more right operators wrong than wrong ones right on the KenKen clues recorded from the corpus; `unread-signs.test.js` the review of Futoshiki signs, `readChevron`'s rules and `prepareScan` reading each sign region's chevron.
- **The puzzle type:** `classification.test.js` names a page's family, tells a Hidato from a Numbrix by its numbers and doubts a type set by hand only on good evidence; `scan-diagnostics.test.js` checks what a reading says of its type and of marks it could not read; `photo-flow.test.js` has the line and the way out of a reading that is no use, and boxes suggested only where a size allows several; `play-actions.test.js` when the button under the type list reads the photograph again and when it renames the board; and `type-change.test.js` the rename itself and its refusals.
- **Play:** `play-actions.test.js` runs the production action and worker handlers with controlled browser I/O: cached-result races, superseded requests, construction and postMessage failures, worker errors and deadlines. `app.test.js` covers Play hiding full-solution photo overlays, Save overlay saying so when the browser makes no picture of one, and what the board draws and names: doubt, clashes, missing Kakuro sums and the size of cage numbers.
- **Several open tabs:** `open-tabs.test.js` tries every course of up to five events with two tabs (an answer, a corrected clue, another puzzle, Undo, a task, a tab opened, closed, dropped or loaded anew), from a puzzle just loaded and from yesterday's game, and finds every version of a board that somebody made and did not give up himself; `play-actions.test.js` runs two pages of app.js's own handlers over one store.
- **Imports and editing:** `import-lifecycle.test.js` and `photo-read-transactions.test.js` deliver late successes, failures and progress after cancellation or replacement; `photo-read-waits.test.js` holds a new photograph's grid detection open, with the app's own task controller: Read puzzle tapped meanwhile is answered and waits without stopping it (Stop shown, Solve, Check and Hint disabled), then is the same Read as one tapped once the detection ended, whichever way the detection ends (a grid, suggested boxes, an unconfident lattice, no grid, a failure, a timeout, a job the scanner gave up); Stop, a new photograph, a capture, Rotate, a corner moved by pointer or keyboard, Hide photo, an edit and Find grid each drop it, also when the stopped detection answers late, while a Read tapped during the detection that Rotate or Find grid then starts waits for that one (also when the first detection answers after it began), a tap after Hide photo and Adjust scan waits again, and a Read after Stop reads at once though the stopped detection has not answered; a double and a triple tap read once; and Find grid makes a Read wait only on the untouched fallback crop (also after a corner handle was touched but not moved); a Read of a picture taken while the help line named a turn has the same board and notes, the turn's note first, whether it waited or was tapped once the detection ended (solved automatically through the corners found, every cell under review through the crop as it is); and, on screen, with the two status lines recorded as the page sets them (a pair set together is one line, as a paint shows it, and a line is seen as it was set also when the elapsed time rewrites it in the same turn of the event loop, as on a busy host, which one test brings about by holding the loop, and is read as it was set once the elapsed time has replaced its second line, which three tests wait for), the answer's promise stays through the elapsed time's ticks and a second tap, the elapsed time after it, while the Read's own lines carry none; each stop without a status of its own (a corner moved by pointer or keyboard, or only touched; a Play cell opened and a change of editing tool, through `app.js`'s own handlers; any other task stop without a message), before and after the elapsed time showed, leaves "Stopped." over "Read puzzle reads the crop as it is." at once, and a Read then reads at once; Stop, an edit, Find grid, Rotate, the camera and a cell selected with the Cages or Inequalities tool (`app.js`'s own handler, which then says how many cells are selected) keep their own lines, also when the stopped detection answers late; Hide photo puts back the line the detection started with, a capture's turn included, then its elapsed time; a status set while the Read waits without stopping it (`app.js`'s answer to a Play tap on a clue cell) replaces the answer, its second line then taken by the elapsed time as any status's, the Read still follows (its clear reading left unsolved, Editing being set to Play for that tap), a later Hide photo leaves that status and a later stop says "Stopped." over it, as over a running Read's own line, unless another line has come; a stopped detection that answers late replaces only the answer still on screen; and `app.js` hands the flow the task controller's `keep`, whose kept line `controllers.test.js` checks on a mock clock. Its tests of the crop editor have Hide photo's line, the size named where no grid is found, the corners that a finger and a mouse take, and where the page goes after each tap (`into-view.test.js`: how it goes there). It also holds open the decode of a photograph chosen while another is in the crop editor: chosen from the photo library or with the phone's camera app while a Read waits, it shows "Opening the photo…", then the elapsed time, as a task (Stop shown, Solve, Check and Hint disabled), never "Stopped.", and opens on its fallback crop with its grid searched, as before, without stopping a running task (while the stop of the detection it replaces ends the page's warm solver, as before), and with no word of a photograph not opened once it has; a Read tapped meanwhile is answered, its promise kept with the elapsed time after it, reads and changes nothing of the photograph before it, and is the same Read, board, notes and saved session as one tapped as soon as the photograph opened, waiting for its grid; Find grid, Rotate and a corner moved by pointer or keyboard are answered, the answer kept with the elapsed time after it, stop nothing and leave that photograph, its crop and the layout as they are, and with a Read waiting are answered with the Read's promise, the Read then following the new photograph's grid; Hide photo drops a waiting Read and puts back the opening's line; each stop says at once that the photograph was not opened, with or without a Read waiting, through `app.js`'s own handlers where it has them: Stop, a cell opened to edit its clue and Undo with "The new photo was not opened." as their second line, an edit and a cell selected with the Cages or Inequalities tool with it after their own second line, and a Play cell, a change of editing tool or any other task stop without a message with "Stopped." over it, also in place of a line set while the photograph opened (`app.js`'s answer to a Play tap on a clue cell, the elapsed time under it), as Stop does then; each leaves the page's warm solver, after which a Read reads the photograph before it at once; the camera (also while it asks for permission), a new board (`app.js`'s `loadPuzzle`) and another photograph (its decode waiting for the first's) drop it under their own lines alone; a photograph that cannot be decoded ends the opening with its error and reads nothing; a picture handed from the camera to the crop editor and the photograph Rotate makes have their grid searched from the tap itself; Stop during a detection or a Read with no photograph opening ends the page's warm solver, as before; and `app.js` tells the flow when a task stops, its `onStop`, run as it is, ending the page's warm solver on a stop of a running task unless that task was a photograph being opened; `input-safety.test.js` and `tests/app-solver.test.mjs` check the shared `web/tests/fixtures/payloads.json` against both the browser's editability and solve-readiness and the app's solver, and `blood/answer_tests.blood` covers the rest of the data contract. `play-actions.test.js` also keeps a single rule-change note when the rules change between cage families, and `app.test.js` checks the page shell: every button's accessible name begins with the words it shows (not with a symbol), and a focused board cell keeps a mark of another colour when it is also selected.
- **Photo import and orientation:** `photo-import.test.js`, `photo-orientation-entries.test.js`, `photo-orientation-agreement.test.js` and `webp-import.test.js` import synthetic JPEG, PNG and WebP containers through stub decoders: the bounded metadata walk, the decode request in either orientation, Orientation entries the browsers ignore and entries Safari's ImageIO may read its own way, damaged or engine-dependent EXIF imported without a squeeze, the files the walk refuses or leaves to the decoder, and the WebP neutralize-and-turn path through original-detail reads and user turns. `photo-orientation-option.test.js` imports and reads through a stub that refuses `imageOrientation: "from-image"` with a TypeError, as Safari before 17.2 does: the import and the original-detail decode ask again without the option (a quarter turn by the turned photo's short side alone, so that a photo stored portrait keeps its full landscape preview), and a bitmap that comes back unturned goes to the full decode, or to the preview for a read. `image-dimensions.test.js` reads crafted HEIC headers (`tests/heif-fixture.js`: the primary item's size, never a tile's or the thumbnail's, its `irot`, box versions, AVIF left out, truncated and damaged headers), and `heic-import.test.js` imports them where the browser decodes HEIC, turns it otherwise than its `irot`, refuses "from-image" or cannot decode HEIC at all. `photo-import-queue.test.js` and `photo-detail-queue.test.js` cover the decode queue that imports and reads share. `photo-orientation.test.js` and `photo-half-turn.test.js` cover the still photograph's quarter- and half-turn checks on synthetic and recorded readings (the half turn's failures and cancellation too), `photo-cage-turn.test.js` a cage puzzle's check by its sums (`cageSum`'s rules for Killer and KenKen and the grid size they go by, the bar, ties, a failed or cancelled turned reading, a check superseded during its first or last turned reading or cancelled from its progress message, its time budget (the first reading's time counted, the reading in progress stopped and the first reading kept, a superseded check's budget stopping nothing of the newer read), the types and reads it leaves alone, and recorded Sumdoku and Killer readings from every side), `scanner-orientation-recovery.test.js` the quarter-turn trials' failures and cancellation, and `photo-orientation-transactions.test.js` the photo flow taking a turned reading (`photo-flow.test.js` checks that such a reading waits for review instead of solving automatically, and that each term of the automatic solve after a Read holds it back alone: a flagged clue, flagged structure, a reading without a given, the box unticked, Editing set to Play, where alone the status says that Play held the solve back). `photo-box-frames.test.js` models a sideways page geometrically (Rotate's transform moves its printed corners, the detector reports them in the image's frame, the reader turns by them) and checks that its printed boxes survive turned Reads, Find grid, Rotate, Undo, the next photograph and a live capture of the page, and that a suggested layout still waits for confirmation after a half-turned Read. `photo-capture-orientation.test.js` covers the orientation check of a capture handed to the editor, with the app's own task controller: the cue (`turnCue`) on upside-down, sideways and upright readings, and not on readings with too few glyphs to measure; every digit highlighted under a first note naming the possible turn, in the editor and the saved session, while the still is read again as a photograph; a turned reading replacing the capture's under review (Undo bringing back the highlighted capture); the capture's own warnings given back when the still reads the way it lies, under a first note that the page may still be turned, pointing to Rotate (no highlight, no automatic solve); the highlight and the note kept when the check fails, is stopped by an edit or Stop, or runs out of time; the check's task ended (Stop hidden, Solve, Check and Hint available) in each case; the handoff's own status; no check for an upright or too poor reading or a grid that is not square; a grid that is not square whose reading shows either cue (upside down, by the help line's cue or the still check's alone, or sideways) kept with its own warnings under a first note that points to Rotate, without being read again; a capture without a reading taking the turn its help line named to the crop editor's status as each detection starts and ends (as it ends, Read puzzle on a square grid, Rotate first on any other, for the size detected or, with no grid found, the controls', square or not; as a detection starts on the untouched crop, the turn alone, before a grid found square or not and before a detection that fails; as Find grid starts on a crop a detection set, with a grid found or without one, the check for the controls' size, square or not, which a Read tapped then reads at; again after Find grid, not after Rotate; nothing without a turn) and to the first note of each Read that leaves its picture the way it lies, for the size it reads at, square or not: a Read that waited for the grid (its answer, "Still finding the grid…", and the line that leads into it name no turn) at the size found, controls square or not and grids found square or not, or through the crop as it is at the controls' size when no grid is found or the detection fails, before that crop's note; a Read tapped later; a later Read of the same picture, once; none from a Read that turns the picture, which keeps the turned reading's notes, nor from a later Read through the corners it turned, also once a corner of them was moved by keyboard or pointer, an Undo of that Read left a crop whose corner had moved, an Undo of a later Read through them (one that read the page upright, also after a corner moved, or turned it again) brought them back with their turn, or a Find grid or a Read failed or was stopped, and the note again once Undo, Find grid or a second turned Read brings back corners in the picture's own frame, and on the next capture's picture; none after Rotate or without a turn; no flag moved (a clean reading solved automatically); the note before the reading's own notes and a suggested box layout's; a sideways Killer or KenKen capture read again as a photograph of its type and, read as it lies, kept under the note that points to Rotate, and for one without a reading the crop editor's turn and the first note of a Read that keeps it as it lies, or with no grid found under 6 × 7 controls the Rotate hint and a Read refused at that size; and, on 20,000 random readings, the help line's cue (`turnedPage`) implying the still check's (`turnCue`) for the same turn. `photo-flow.test.js` also checks that Review captured clues copies the capture's flagged clues, flagged structure, black-cell readings and notes into the editor and the saved session, and highlights a digit read twice inside the boxes the capture was read with, as the captured picture shows it yellow.
- **Grid detection and layout:** `grid-lines.test.js` pins each rule of the line stage on synthetic warps (thin and light-grey lines, digit columns, a dropped line, a stray line, cage walls, the one-axis fallback), those of a lattice of dots, and when a grid may go on outside the picture; `grid-size-range.test.js` checks rounded large-grid pitches and rectangular counts through `estimateGrid` and `findGrid`; `scan-layout.test.js` and `live-camera-recovery.test.js` keep irrelevant hidden box values from blocking non-boxed families while invalid Sudoku and Killer boxes still block recognition; `scan-layout.test.js` also covers boxes suggested from the grid size, found or typed (only where the size leaves a choice, retired once a reading with them is confirmed or other boxes are set; `photo-flow.test.js` checks that a live capture keeps a confirmed one retired, that one a capture was read with is named in the capture's notes, also through its orientation check, retires once the capture is confirmed and stands until then, and that confirming a capture of a type without boxes leaves it standing) and flags for a digit repeated inside the chosen boxes.
- **Service worker and updates:** `runtime-update.test.js` changes the solver's and the OCR runtime's bytes across builds and checks online and offline routing, the solver's installation, activation races, three builds of which one takes over while the next is being installed, cache cleanup, workers that an old tab starts after an update and a tab that still runs a build with the Python solver; `offline-retry.test.js` drives the production service worker with controlled network failures and its own deadline clock: a download has its time again with every piece, is shared by those who ask for it and ends for an update; `install-deadline.test.js` bounds every installation phase and re-hashes a damaged stored shell entry before publishing; `stale-build.test.js` drives the worker of a page left on the previous build after a deploy (files it never stored come from a newer build's identical copies, never from bytes of another digest, and a file the deploy changed is reported gone; when the origin's list names another build, the worker asks the browser for that build's worker before it fetches a copy, once per build, also for files missed at the same time, never when nothing is missing, when a stored list names the copy, or when the origin's list names its own build or cannot be read, and a check that fails, throws or never answers changes nothing) and the OCR runtime's advice to update when OCR fails to load online (not offline, and not when a deadline expires); `offline-lifecycle.test.js`, `offline-update.test.js` and `offline-core-choice.test.js` cover preparation (its limit stands still while the page is hidden), updates (one found while the page is open reaches the banner through `updatefound`, and one found while a download or a read runs leaves it to finish, the advice naming it only once it is installed; the button ends the download, which the updated page goes on with in sight, and tells a still newer version too) and which Tesseract core is stored; `tests/build-web.test.mjs` verifies stamped URLs and complete manifest coverage without downloading dependencies.
- **Workers and robustness:** `worker-lifecycle.test.js` covers OCR and scan cancellation and worker cleanup; `ocr-engine-reuse.test.js` which workers a new task, a new frame and a full stop leave running, and `photo-read-waits.test.js` when the page ends them or starts the OCR engine ahead of a Read; `visible-deadlines.test.js` hides and shows a fake page on a mock clock: a Read's, an OCR job's, OCR loading's and image processing's deadlines and a cancelled OCR job's 2-second bound stop while the page is hidden and still stop a task stuck while it is visible, a deadline that fired never fires again, and the search limit keeps to the clock; `not-loaded.test.js` has what is said, and what is not tried, where a worker does not come or WebAssembly is switched off; `solver-worker.test.js` solves with the shipped solver, starts a fresh one after a fault, refuses a solution that breaks a rule and shares one load between a warm-up and the solve that follows; each module's own test file pins its individual fixes from the code reviews (for example `photo-flow.test.js` a captured still surviving page hide, Escape restoring focus and a clear reading left unsolved while Editing is set to Play, `capture-store.test.js` the saved-picture download reusing its object URL, and `controllers.test.js` a running task disabling Check and Hint).
- **Corpus tooling:** `corpus-score.test.js`, `corpus-runner.test.js` and `corpus-detect-runner.test.js` cover semantic scoring (reversed, missing, invented and duplicate inequalities, singleton cages, member ordering, blocked and numbered-black topology, perfect-result gating, digit review apart from structural review) and the benchmark runners' checkpoints and failure handling (a report held open on Windows, the save before the clean-up of a run that ended early, interrupted or failed, the limit of each close, a page that crashes as Chromium or as WebKit reports it, or between two reads, and a page that throws, which `pageErrors` records however the run ends and which changes nothing else, included) and the detection report, with and without `--live`; `corpus-command.test.js` how the process of the real `detect_benchmark` command ends, on a stand-in for Playwright and the HTTP server (`corpus-command-stand-in.cjs`): the options of its launch, each signal during a read, an interrupt while the server starts, a second signal, also in the clean-up of a run that read every image or failed by itself, a browser that will not close, one that is only slow, a signal during its close, a final save that fails, a run with nothing left to end and a runner that calls `main()`; `corpus-benchmark.test.js` covers the photo-flow harness, `tests/corpus-benchmark-cli.test.mjs` the benchmark's option checks and how its process ends, on the same stand-in (there, since the command line stays out of the deployment's inputs), and `photo-flow.test.js` runs the benchmark's page reader and the photo flow on the same readings, which must flag the same digits; in `corpus/tests`, `test_corpus_targets.py` validates stored witnesses against the rules, `test_corpus_source_layout.py` the collectors and `test_corpus_rendering.py` the renderer (the sum-only Killer set included). None downloads images.
- **The repository itself:** `tests/*.test.mjs`, where a change does not start the deployment gate as one in `web/tests/` does. `Browser branch tests` runs them on every pull request, whatever it changes, and `CI` on Linux and Windows. `workflows.test.mjs` reads the GitHub workflows: which change starts which jobs, what a result job lets pass, when the app is published, and that actions and images are pinned; it runs their shell scripts too, on Windows with Git's bash. `static-server.test.mjs` has the suites' web server ("How the browser suites run"), `corpus-benchmark-cli.test.mjs` the options of `corpus/benchmark.cjs` and how its process ends, and `node-tooling.test.mjs` two rules for the suites' scripts. `build-web.test.mjs` and `live-fixtures.test.mjs` have the build of the site and the external test pictures, and `app-solver.test.mjs` holds the app's solver to the answers in `blood/known/puzzles.txt`, and the boards of `twelve_boards_regressions.cjs` to theirs, each by the rule of its own family.

## Offline test method

The preview is served under `/GridPuzzle/`, matching Pages. After hash-verified offline preparation, the test stops the HTTP server and verifies that the origin is unreachable. The page then reloads, starts a fresh solver worker, solves, imports a photo and performs fresh OCR while the origin remains unavailable.

Unit tests verify that `/GridPuzzle/?query=...` navigation maps to cached `index.html`, while real subpaths are not silently rewritten. Explicit offline preparation re-hashes the complete asset set; startup status is only a presence check. Assets are content-addressed, so updates reuse unchanged verified bytes.

## Puzzle image corpus and benchmarks

A local corpus of puzzle images with targets lives outside the repository (by
default `E:\OneDrive\Coding\PuzzleCorpus`, override with `PUZZLE_CORPUS`); it holds
only images and one `<name>.json` target each. `corpus/SOURCES.md` lists where
every set comes from and under which licence, `corpus/build_corpus.py` fetches
and normalises the downloaded sets, and `corpus/render_puzzles.py` draws the
families that no public photograph corpus covers.

`node corpus/benchmark.cjs --family sudoku --set wichtounet-newspaper --limit 50`
runs the production detector, OCR and voting over a selection and scores it
against the targets: correct, wrong, missed and invented clues, unflagged
errors, whether the grid was found, the corner error as a percentage of the
grid diagonal, and per-image timings. It reads each photograph as the photo
flow does: at most 1600 px on its long side (a larger original is read from its
detail, as `photoDetail` does), through the corners the detector
proposes at any confidence, with every cell flagged when those corners would
still need confirming: at a confidence of 0.8 or less, or when the detector
found a lattice of another size than the one read. A cell's digit counts as
flagged only where the flow's digit review would visit it, not for a cage's
or a sign's structural highlight. See `scoreVersion: 6` in
`corpus/SOURCES.md`. `--true-corners` feeds the target outline instead of the
detector's, which separates recognition from detection; `--engine webkit`
switches browser. Results go to `browser-artifacts/corpus-benchmark.json`. It
is a measurement, not a gate. An unknown option, a missing value, a limit
that is not a nonnegative whole number or an engine other than chromium or
webkit stops it before it starts, with a message, as does a missing `--list`
file or corpus directory; `--name=value` works as well as `--name value`.

`node corpus/detect_benchmark.cjs [--set names] [--limit N] [--live]` runs the
detector alone over every corpus image with corner ground truth, at the live
camera's and the photo flow's sizes (640 and 1600 pixels), both through the
still photograph's path (`findGrid`'s default), and prints per set how many
grids were found with the right size and corners within 3% of the diagonal,
how many were proposed from a smaller copy and how many of those as well, how
many quads the line stage rejected, and the time per frame
(`--engine webkit` switches browser). `--live` adds the live camera's own detection,
the sizes and paths `web/live-camera.js` looks at a frame with, as two more
measurements per image and two more lines per set:
`findGrid(image, { thorough: false })` on the same 640-pixel drawing ("live at
640"), and the closer look, `findGrid(image, { copies: false })` at 960 pixels
("live closer at 960"); `web/GRID_DETECTION.md` explains the stages and records
the measurements.

Both benchmarks share one checkpointing runner. The report is saved before
start-up, after each image, before the clean-up of a run that ended early,
interrupted or failed, and after clean-up, so browser loss, SIGINT, SIGTERM,
SIGHUP or SIGBREAK leave a partial report with every resource closed; bad JSON,
undecodable images and recoverable scan errors become individual error rows
and later images continue. A page that crashes or
closes, a lost browser, or a read that fails because its page is gone ends the
run instead: the runner watches its browser with the suites' `watch()`, since a
crashed page is neither closed to Playwright nor in a disconnected browser, and
reads no further image once it has heard one. The image being read keeps its
error, and a crash heard between two reads fails no image. Whenever a run ends
early, the images it did not read are listed in `notRun` (each `family`,
`set` and `name`): not run, rather than failed one by one. Reports carry
`status`, `failure`, `ended`, `pageErrors`, `cleanupErrors`, `totalImages`,
`completedImages` and `notRun`; `failure` says once why a run ended, led by
what ended as a browser suite's failure is
(`page crashed 812.4 s after launch (http://127.0.0.1:8780/)` on the line
before Playwright's message, or before the runner's
`The benchmark's page or browser is gone` when no read failed), and `ended`
records it. `pageErrors` lists the uncaught errors of the run's pages as
`watch()` collects them (the benchmark's own page's by their message, any
other page's as `<message> (<url>)`). It is in every report however the run
ended: empty until the browser has started, in a checkpoint what was thrown by
then, and in the final save what was thrown until the browser was asked to
close. It is a record and nothing more: the benchmarks measure and are not a
gate, so a page error changes no `status`, `failure`, `notRun`, `summary` or
exit code. Context, browser and HTTP-server clean-up is attempted
independently and never replaces the primary failure. On Windows a
process holding the report open (someone checking progress, an editor) makes
the replacing rename fail; the runner retries it for about five seconds, and a
checkpoint that still cannot be saved is skipped with a warning, for the next
checkpoint or the final save to write. A save still held after that keeps the
new report beside the old one (`<report>.<pid>.tmp`) until a later save gets
through, and names it in its warning, or in the error of a final save. Any
other write failure ends the run. The command
exits nonzero for an incomplete run, any failed image or a failed clean-up, and
a hard kill or lost disk access keeps only the last checkpoint; for a run that
ended early, whatever ends the process during its clean-up keeps the
checkpoint that says how it ended (below), beside the report if that was held
open through it.

A signal is the command's alone: the runner launches the browser with
Playwright's `handleSIGINT`, `handleSIGTERM` and `handleSIGHUP` off. Left on,
they closed the browser under the run and, on SIGINT, ended the process with
130 as it saved: of 18 interrupted runs of `benchmark.cjs`, 5 left a report
that still said `running`, and the other 13 a false `context:
browserContext.close` entry in `cleanupErrors`. Now the first SIGINT, SIGTERM,
SIGHUP or SIGBREAK stops the run: `status` says `interrupted` and `failure`
names the signal, whatever failed with it, the read in flight keeps that as its
error and the images after it are in `notRun`. The run saves all that at once,
before its clean-up starts, so that it survives whatever ends the process
there, and so does a run that failed by itself, with `failed`, its `failure`
and `notRun`. A run that read every image has nothing to save there, since its
clean-up decides whether it is complete, so its checkpoints are as they were.
That save is one more checkpoint: however it fails it stops no clean-up, a
warning is printed, and the final save is what reports a write failure. What
the run opened is then closed and the report saved again, with what the
clean-up found (`cleanupErrors`, the last of `pageErrors`), and the command
exits with 1, as for any incomplete run; nothing reads another code. A signal
during the clean-up of a run that read every image leaves it `complete`, with
exit code 0, if its browser still closes in time (below). An interrupt ends the
wait for a read, the page, a new context or the server, but not a launch, which
Playwright gives three minutes: a browser left to come up afterwards would hold
a process that nothing closes, so the run waits for it, asks it for nothing and
closes it.

SIGBREAK is Ctrl+Break, which only Windows raises, and Playwright has no
handler for it. Until November 2026 the commands did not listen for it either,
so its default action ended the process at once, with 0xC000013A: the report
stayed at its last checkpoint, `running` with `notRun` empty, and neither the
run's exit listener nor Playwright's ran, which left Playwright's folders in the
temporary folder.

Times measured here come from a shared Windows host, at 36 to 100% CPU where
the load was recorded, and a busier host can take longer. What holds by design
is said as such: the runner's limits, and the five seconds Windows gives a
process on a closing console.

A second signal, of any of the four, ends the process without waiting for that
clean-up, with 128 and the signal's number (130, 143, 129 or 149). The report
stays as the run saved it before the clean-up: `interrupted`, or `failed` for a
run that had failed by itself, with `failure` and `notRun`, but without what
the clean-up would have found. Where nothing has saved that yet it stays at the
last checkpoint, `status` still `running` and `notRun` empty: during a launch,
which the run waits for before it stops; in the wait of up to a second after a
read that says its target is gone, for what Playwright reports after it; and
during the clean-up of a run that had read every image, whose last checkpoint
has them all. A report held open through the save before the clean-up stays at
the last checkpoint that got through, with what that save wrote beside it
(below). The exit waits for Playwright's exit listener, which kills the
browser and removes its folders as far as it can: the process ended 0.01 to
6.24 s after the second signal in 166 runs here, and a double Ctrl+C left part
of Chromium's profile or all of it in 5 of the 76 such runs in Chromium, all of
it in 2. It goes through `process.exit()` for that listener, and for the run's
own, which stops the HTTP server: on Linux and macOS that would otherwise
outlive the process and keep its fixed port. Once the report is saved the
command no longer listens, so a signal while it waits for the browser to end
has its default action, which runs neither listener. The report is final by
then, but on Windows the exit code is 0xC000013A and Chromium's profile can
stay in the temporary folder.

SIGHUP is a terminal that goes away, or on Windows a console window that
closes. Windows then ends the process about five seconds after it hears that,
whatever it is doing (a watcher at Idle priority saw it end 4.98 to 8.63 s
after in 90 runs here, 80 of them by 5.2 s). A browser that takes that long to
close costs an interrupted run its final save: the report stays as the run
saved it before its clean-up, `interrupted`, with `failure` and `notRun` (a
failed run's too, should the kill still come first: below), and Playwright's
temporary folders stay. With WebKit closing in time the run ended
`interrupted`, its report final 0.03 to 0.14 s after the close in 13 runs here.
Chromium's processes hear the close first, and the command only once they have
ended: 6.0 to 22.8 s after the close in 107 runs here, the latest with the host
at 96 to 100% CPU, and 5.0 to 20.4 s in 32 with those processes suspended. So
its page goes down under a run still reading, which fails by itself: `page
crashed`, `notRun` right, and when the browser closes, its report is final as
the command hears the close (0.01 to 0.97 s after it in 19 runs here). A run
that has read every image by then closes the browser itself, and the command
hears the console's close as the browser goes (0.97 to 7.9 s after the close in
4 runs here, as long as the run still had images to read).

A run nothing interrupted has saved nothing of what its clean-up finds, nor,
when it read every image, how it ended, and `CLOSE_LIMIT` (below) would hold a
stuck close past that kill. So a signal during its clean-up leaves each close
at most 2 seconds, the one in progress counted, as the kill is, from when the
command hears the signal: both closes and the final save fit in before the
kill. With closes that never settled, the final save came 2.0 to 2.6 s after
the command heard the close with one of them stuck and 4.0 to 4.2 s with both,
in 79 runs here: a run that had read every image ended `failed`, with `browser
cleanup timed out`, in both engines, Chromium's run still reading the same with
`page crashed` and `notRun` right, and a run that had failed by itself kept its
own failure. Of those, 77 then exited with code 1, nothing left in the
temporary folder; in the other 2 the kill came during the exit, after that save
(0xC000013A), and one left Playwright's empty folders. Were the kill to come
before that save, a run that had failed by itself would keep the `failed`
report it saved before its clean-up, and a run that had read every image its
last checkpoint (`running`, every row, `notRun` empty). A Chromium whose
processes are really stuck usually goes down with the console, which ends the
close, and its run ends `complete` (17 of 18 runs here). In the other, with the
host at 96 to 100% CPU, its main process was still up when the 2 seconds ran
out, 1.7 s late: that run ended `failed` with `browser cleanup timed out`, the
kill came during its exit, and Chromium's profile stayed in the temporary
folder.

On a Windows console a real Ctrl+C reaches everything on that console, the HTTP
server and the browser too, since Playwright detaches a browser only on other
systems. WebKit carries on. Chromium goes down by itself, under the run's close
of the context, so `ended` usually says `browser disconnected`, and a context
that fails to close after or during an interrupt is not listed in
`cleanupErrors`: the browser's close, which still follows, says whether
anything stayed. Of real Ctrl+C events sent to such a console
(`GenerateConsoleCtrlEvent`, Chromium and WebKit, `detect_benchmark`, during a
read), 26 runs with Playwright's handlers on all exited with 130, 19 with that
false entry and 7 with a report that still said `running`; 50 runs now all
ended `interrupted`, with exit code 1 and no `cleanupErrors`. A real
Ctrl+Break (`CTRL_BREAK_EVENT`) reaches the same processes. Sent during the
second image's read of each command in each engine, on Node 22 with the host at
52 to 100% CPU, it ended 8 runs before November 2026 at once, with 0xC000013A,
each report still `running` with one image read and Playwright's folders left
in the temporary folder. Now 12 runs ended `interrupted`, with exit code 1,
`notRun` right, no `cleanupErrors` and nothing left running or in the temporary
folder, the report final 0.03 to 1.22 s after the event (in 11 of them by
0.65 s). Their processes ended 0.9 to 2.7 s after it: these runs delayed each
read by 1.5 s, so that the event came during one, and each process ended once
that read had failed (10 runs) or Chromium's process had ended (2). In 12 more
a second Ctrl+Break 2.1 to 2.9 s after the first, during a clean-up held up by
a browser whose close never settled, ended the process with 149, 0.3 to 0.9 s
after it, with the report the run saved before its clean-up, `interrupted` and
`notRun` right, and again nothing left. A terminal on Linux or macOS reaches
the command and the server, not the browser.

Left to itself a process cannot end while a browser that would not close holds
its pipes ("How the browser suites run"), and an interrupt during a read is
the very close, with a call in flight, that provokes WebKit's hang. So each
close has a limit, and the runner marks a browser that would not close
(`markUnclosed()`). The last step of both commands, `exitIfUnclosed()`, then
ends the process with its exit code, after the save and in any run, interrupted
or not. A run whose browser closed ends by itself.

A run nothing interrupted gives each close `CLOSE_LIMIT`, the suites' 30
seconds, also when it failed by itself, since a browser that is only slow is no
failure: on a loaded host Chromium's process took 0.03 to 11.64 s to end in 42
runs here, its connection gone within 0.06 s. With a limit of 5 seconds such a
run failed on the limit alone (9 of 30 Chromium runs here, none of 54 in
WebKit), and the process ended with the browser still closing, which left
Chromium's profile in the temporary folder in 3 of 9.

An interrupted run gives each close `INTERRUPTED_CLOSE_LIMIT`, 5 seconds from
its start, so that a stuck close does not hold up a Ctrl+C: once a launch in
flight has returned, the report is final about 5 seconds after an interrupt
with one close stuck, plus what the other close takes, and about 10 with both
(4.99 to 7.0 s in 62 runs here with one stuck, 10.0 to 10.93 s in 19 with
both). A report held open adds about five seconds to each save, and a further
signal waits for those retries, which stop the process's event loop: an
interrupt during a read is followed by two saves in a row, the image's
checkpoint and the save before the clean-up, and a second Ctrl+C 5.2 s after
the first ended the process 5.28 to 10.3 s after it in 6 runs here. In all 6
the save before the clean-up gave up as well, so each report stayed at the last
checkpoint that got through, `running` with `notRun` empty, and how the run
ended was only in `<report>.<pid>.tmp`. A signal
during the clean-up of a run nothing had interrupted cuts what is left of the
wait for the close in progress to at most `LATE_SIGNAL_CLOSE_LIMIT`, 2 seconds,
and the next close has no longer: that does not hold up a Ctrl+C either, and it
brings the final save in before a closing console's kill (above). The price is
a browser that is only slow, which is then given up on as a stuck one is: it is
listed in `cleanupErrors`, which fails a run that had read every image, and the
process ends with the browser still closing, which can leave Chromium's
profile.

A runner that calls `runBenchmark()` or a command's `main()` keeps its process
and its own signal listeners, and ending it is up to that runner, but for a
second signal during `main()`, which ends the process all the same.
`runBenchmark()` called with the runner's own signal listens for nothing.
`detect_benchmark_regressions.cjs` runs the real command in a process of its
own on real browsers, interrupted during a read and with a second signal in its
clean-up, and `corpus-command.test.js` and
`tests/corpus-benchmark-cli.test.mjs` run the commands on a stand-in.

The detection benchmark writes a `formatVersion` 2 object rather than a bare
array: per-image measurements sit in `results` (`at640` and `at1600`), with a
per-set, per-scale `summary`. With `--live` each result also has `live` and
`closer`, the summary has two more rows per set, which say `thorough: false` and
`copies: false`, and the report's fields of these names record what the columns
measured (`{ "scale": 640, "thorough": false }` and
`{ "scale": 960, "copies": false }`); without it the report is as it was,
its `options` saying `"live": false`. The numeric `error` inside each
measurement is corner error; a top-level row
`error` is an input or execution failure, excluded from the success metrics
and counted as `failed` in every row of its set. Malformed targets and
undecodable images count toward the per-set `--limit`; images without corner
truth are excluded. The `scanner_settings` gate calls
`detect_benchmark_regressions.cjs` for real browser PNG decoding and
HTTP-server clean-up in both engines, with `--live`, on a lattice of dots that
the photograph's path reads and the live camera's does not.
