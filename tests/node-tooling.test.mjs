// Two rules for the scripts of the browser suites and the corpus benchmarks. What they prevent does not happen on
// GitHub's runners, so only these tests notice a new offender there.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const SOURCES = ["scripts", "corpus"].flatMap((folder) => {
  const at = new URL(`../${folder}/`, import.meta.url), names = fs.readdirSync(at).filter((name) => name.endsWith(".cjs"));
  return names.map((name) => ({ file: `${folder}/${name}`, text: fs.readFileSync(new URL(name, at), "utf8") }));
});

test("a fetch with a deadline asks for no body", () => {
  // Node 24 ends the process when the deadline comes and nobody has read the answer's body: every suite died within
  // seconds, until the harness asked its server with HEAD whether it is ready. Node 22, which they have on the runners,
  // lets it pass.
  const offenders = SOURCES.flatMap(({ file, text }) => (text.match(/fetch\([^;]*?AbortSignal\.timeout/g) ?? [])
    .filter((call) => !call.includes('method: "HEAD"')).map((call) => `${file}: ${call}`));
  assert.deepEqual(offenders, []);
});

test("the suites hand the page a file as bytes, not by its path", () => {
  // Given a path, Playwright lets WebKit open the file itself. WebKit on Windows (27.2) now and then dates a file a second
  // early that was last modified on a whole second, as `git archive | tar -x` leaves every file, and refuses the read: "The
  // object can not be found here." The stale-build check stalled at that in every run from an export; a fresh checkout
  // never meets it (web/TESTING.md, "Running the suites from an export").
  // This reads the text of the calls. A selector or a file in a variable is an offender here too, as is the [] that
  // clears the input.
  const offenders = SOURCES.flatMap(({ file, text }) => [...text.matchAll(/\.(?:setInputFiles|setFiles)\(\s*(?:(["'`])[^"'`]*\1\s*,\s*)?/g)]
    .filter((call) => !/^\[?\s*\{/.test(text.slice(call.index + call[0].length)))
    .map((call) => `${file}:${text.slice(0, call.index).split("\n").length}: ${text.slice(call.index).split("\n")[0]}`));
  assert.deepEqual(offenders, []);
});
