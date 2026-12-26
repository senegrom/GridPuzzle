// The command line of corpus/benchmark.cjs: its options, and how its process ends. A typing error must not turn a short
// measurement into one of hours over the whole corpus, or measure another engine or other corners. The command is no
// input of the deployment, so its tests are here: in web/tests, a change of them would start the deployment gate.
// corpus-command.test.js there has the endings of the other command, corpus/detect_benchmark.cjs.
import test from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("..", import.meta.url)), COMMAND = "corpus/benchmark.cjs";
const require = createRequire(import.meta.url);
const { parseOptions } = require("../corpus/benchmark.cjs"), { CLOSE_LIMIT } = require("../scripts/watch.cjs");
const { INTERRUPTED_CLOSE_LIMIT, LATE_SIGNAL_CLOSE_LIMIT } = require("../corpus/benchmark-runner.cjs");

function folder(t) {
  const made = fs.mkdtempSync(path.join(os.tmpdir(), "gridpuzzle-benchmark-"));
  t.after(() => fs.rmSync(made, { recursive: true, force: true }));
  return made;
}

/* How Node ends with these arguments, and what it printed. One that has not ended after half a minute hangs, and has to be
   ended: its exit code is null. */
const node = (args, options) => new Promise((resolve) => {
  execFile(process.execPath, args, { timeout: 30000, ...options },
    (error, stdout, stderr) => resolve({ code: error ? error.code : 0, stdout, stderr }));
});

test("without options it is the whole corpus in Chromium, and an option takes its value either way", () => {
  const env = { PUZZLE_CORPUS: "corpus-root" };
  assert.deepEqual(parseOptions([], env), { corpus: "corpus-root", family: null, set: null, variant: null, list: null, limit: 0,
    engine: "chromium", trueCorners: false, site: "_site", out: "browser-artifacts/corpus-benchmark.json" });
  assert.deepEqual(parseOptions(["--family", "kenken", "--set=janko-kenken", "--variant", "photo", "--limit", "5", "--engine=webkit",
    "--true-corners", "--site", "../other/_site", "--out", "a.json", "--list", "names.txt", "--corpus", "elsewhere"], env),
  { corpus: "elsewhere", family: "kenken", set: "janko-kenken", variant: "photo", list: "names.txt", limit: 5,
    engine: "webkit", trueCorners: true, site: "../other/_site", out: "a.json" });
});

test("an unknown option is an error, and so is a value that is missing or cannot be one", () => {
  for (const [args, message] of [
    [["--familly", "sudoku"], "Unknown option: --familly"],
    [["--true-corner"], "Unknown option: --true-corner"],
    [["--trueCorners", "--family", "kakuro"], "Unknown option: --trueCorners"],
    [["--limit", "5", "--bogus"], "Unknown option: --bogus"],
    [["sudoku"], "Unknown option: sudoku"],
    [["--set"], "Missing value for --set"],
    [["--set", "--limit", "5"], "Missing value for --set"],
    [["--list="], "Missing value for --list"],
    [["--variant"], "Missing value for --variant"],
    [["--limit", "abc"], "Limit must be a nonnegative whole number"],
    [["--limit", "-5"], "Limit must be a nonnegative whole number"],
    [["--limit", "2.5"], "Limit must be a nonnegative whole number"],
    [["--engine", "firefox"], "Engine must be chromium or webkit"],
  ]) assert.throws(() => parseOptions(args), { message }, args.join(" "));
});

test("a wrong option, a missing list and a missing corpus end the command before it starts anything, with one line why", async (t) => {
  const cwd = folder(t);
  for (const [args, said] of [
    [["--familly", "sudoku", "--corpus", cwd], /^Unknown option: --familly\. See the header of corpus\/benchmark\.cjs for the options\.\n$/],
    [["--list", "absent.txt", "--corpus", cwd], /^Cannot select images: ENOENT: no such file or directory.*absent\.txt.*\n$/],
    [["--corpus", path.join(cwd, "absent")], /^Cannot select images: ENOENT: no such file or directory.*absent.*\n$/],
  ]) {
    const { code, stdout, stderr } = await node([path.join(ROOT, COMMAND), ...args], { cwd });
    assert.deepEqual([code, stdout], [2, ""], args.join(" "));
    assert.match(stderr, said);
  }
});

/* How the command ends in a tree of its own, with three images to read and a `plan` for what stands in for Playwright and
   the server (corpus-command-stand-in.cjs says what a plan can have): what node() says, the report on disk, the options of
   the browser's launch, and what happened to the browser and the server after it. */
async function ending(t, plan) {
  const cwd = folder(t), at = (file) => path.join(cwd, file), standIn = at("node_modules/playwright/index.js");
  for (const file of [COMMAND, "corpus/benchmark-runner.cjs", "corpus/score.cjs", "scripts/watch.cjs"]) fs.cpSync(path.join(ROOT, file), at(file));
  fs.cpSync(path.join(ROOT, "web/tests/corpus-command-stand-in.cjs"), standIn);
  fs.mkdirSync(at("images/latinsquare/fixture"), { recursive: true });
  const target = { puzzle: { type: "latinsquare", rows: 2, cols: 2, cells: [1, 2, 2, 1] }, corners: [[0, 0], [9, 0], [9, 9], [0, 9]] };
  for (const n of [0, 1, 2]) {
    fs.writeFileSync(at(`images/latinsquare/fixture/${n}.png`), "image bytes");
    fs.writeFileSync(at(`images/latinsquare/fixture/${n}.json`), JSON.stringify(target));
  }
  const ended = await node(["--require", standIn, COMMAND, "--corpus", "images", "--out", "report.json"],
    { cwd, env: { ...process.env, COMMAND_PLAN: JSON.stringify(plan) } });
  const [launched, ...events] = fs.readFileSync(at("events.txt"), "utf8").trim().split("\n");
  return { ...ended, saved: JSON.parse(fs.readFileSync(at("report.json"), "utf8")), launched, events };
}
const NOT_RUN = [{ family: "latinsquare", set: "fixture", name: "2.png" }];

test("a run ends by itself with exit code 0, and leaves the signals to the command", async (t) => {
  const { code, stdout, stderr, saved, launched } = await ending(t, { left: true });
  assert.equal(code, 0, stderr);
  assert.deepEqual([saved.status, saved.completedImages], ["complete", 3]);
  assert.match(stdout, /what was left to do/, "a browser that closed cuts nothing short");
  assert.equal(launched, 'launched {"headless":true,"handleSIGINT":false,"handleSIGTERM":false,"handleSIGHUP":false}');
});

// SIGBREAK is Ctrl+Break, which only Windows raises: elsewhere the stand-in calls what listens for it, as it does on
// Windows for every signal.
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP", "SIGBREAK"])
  test(`${signal} stops the benchmark, with its report saved and exit code 1`, async (t) => {
    const { code, stderr, saved } = await ending(t, { interrupt: signal }), failure = `Benchmark interrupted by ${signal}`;
    assert.deepEqual([code, stderr], [1, `${failure}\n`]);
    assert.deepEqual([saved.status, saved.failure, saved.cleanupErrors, saved.notRun], ["interrupted", failure, [], NOT_RUN]);
    assert.deepEqual(saved.results.map((row) => row.error), [undefined, failure]);
  });

test("a signal before the first image stops the benchmark too", async (t) => {
  const { code, stderr, saved } = await ending(t, { unanswered: "SIGINT" });
  assert.equal(code, 1, stderr);
  assert.deepEqual([saved.status, saved.completedImages, saved.notRun.length], ["interrupted", 0, 3]);
});

for (const [first, second, expected] of [["SIGINT", "SIGTERM", 143], ["SIGBREAK", "SIGBREAK", 149]])
  test(`${second} after ${first} ends the process at once and the server with it, and leaves what ended the run`, async (t) => {
    const { code, stdout, stderr, saved, events } = await ending(t, { interrupt: first, second });
    assert.equal(code, expected, stderr);
    assert.match(stdout, new RegExp(`^exit handlers ran with ${expected}$`, "m"));
    assert.deepEqual([saved.status, saved.failure], ["interrupted", `Benchmark interrupted by ${first}`]);
    assert.deepEqual([saved.completedImages, saved.notRun], [2, NOT_RUN]);
    assert.deepEqual(events, ["context closed", "server killed"]);
  });

test("two signals during the clean-up of a benchmark that failed by itself leave what ended it", async (t) => {
  const { code, stdout, stderr, saved } = await ending(t, { crash: true, second: "SIGINT", closing: "SIGTERM", close: "never",
    limits: { [LATE_SIGNAL_CLOSE_LIMIT]: 100 } });
  assert.equal(code, 143, stderr);
  assert.match(stdout, /^exit handlers ran with 143$/m);
  assert.deepEqual([saved.status, saved.completedImages, saved.notRun], ["failed", 2, NOT_RUN]);
  assert.match(saved.failure, /^page crashed [\d.]+ s after launch \(http:\/\/127\.0\.0\.1\/\)\npage\.evaluate: Target crashed$/);
});

// Such a browser would keep the process alive. An interrupted run waits five seconds for it, as here; no test can wait as
// long as a run that nothing interrupted does.
for (const [close, limits, failed] of [
  ["never", { [CLOSE_LIMIT]: 200 }, "browser: browser cleanup timed out"],
  ["reject", {}, "browser: the pipe broke"],
]) {
  test(`an interrupted benchmark ends by itself when its browser will not close (${close})`, async (t) => {
    const { code, stdout, stderr, saved } = await ending(t, { interrupt: "SIGINT", close });
    assert.equal(code, 1, stderr);
    assert.deepEqual([saved.status, saved.cleanupErrors, saved.notRun], ["interrupted", [failed], NOT_RUN]);
    assert.ok(stderr.split("\n").includes(failed), stderr);
    assert.match(stdout, /^exit handlers ran with 1$/m);
  });
  test(`a benchmark that nothing interrupted ends by itself too when its browser will not close, and has failed (${close})`, async (t) => {
    const { code, stdout, stderr, saved } = await ending(t, { close, limits });
    assert.equal(code, 1, stderr);
    assert.deepEqual([saved.status, saved.cleanupErrors, saved.completedImages], ["failed", [failed], 3]);
    assert.match(stdout, /^exit handlers ran with 1$/m);
  });
}

test("a browser that is only slow to close costs a benchmark nothing that nothing interrupted", async (t) => {
  const { code, stdout, stderr, saved } = await ending(t, { close: 300, left: true, limits: { [INTERRUPTED_CLOSE_LIMIT]: 100 } });
  assert.equal(code, 0, stderr);
  assert.deepEqual([saved.status, saved.cleanupErrors], ["complete", []]);
  assert.match(stdout, /what was left to do/);
});

test("a signal during the stuck close of a benchmark that nothing interrupted cuts the wait short", async (t) => {
  const { code, stderr, saved } = await ending(t, { closing: "SIGINT", close: "never",
    limits: { [CLOSE_LIMIT]: 300000, [LATE_SIGNAL_CLOSE_LIMIT]: 100 } });
  assert.equal(code, 1, stderr);
  assert.deepEqual([saved.status, saved.failure, saved.completedImages], ["failed", null, 3]);
  assert.deepEqual(saved.cleanupErrors, ["browser: browser cleanup timed out"]);
});

test("a last save that fails is printed, also when the process has to be ended for its browser", async (t) => {
  const { code, stderr, saved } = await ending(t, { close: "reject", fullDisk: true });
  assert.equal(code, 1, stderr);
  assert.match(stderr, /Could not save benchmark report: no space left on the disk/);
  assert.equal(saved.status, "running");
});

test("after an interrupt, such a save leaves the report that was saved before the clean-up", async (t) => {
  const { code, stderr, saved } = await ending(t, { interrupt: "SIGINT", close: "reject", fullDisk: true });
  assert.equal(code, 1, stderr);
  assert.match(stderr, /Could not save benchmark report after: Benchmark interrupted by SIGINT/);
  assert.deepEqual([saved.status, saved.notRun], ["interrupted", NOT_RUN]);
});
