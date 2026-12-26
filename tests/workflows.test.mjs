// The GitHub workflows: what every pull request reports, which changes start which jobs, what is published, and what is
// pinned to which version. They are read as text, since the project has no YAML parser: the functions below rely on the
// two spaces by which these files indent. What the deployment waits for, and which suite runs where, is in
// web/tests/deployment-gates.test.js.
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const { INPUTS } = createRequire(import.meta.url)("../scripts/build_web.cjs");
const ROOT = fileURLToPath(new URL("..", import.meta.url));
// A checkout may have CRLF line ends; the tests expect LF.
const read = (file) => fs.readFileSync(path.join(ROOT, file), "utf8").replaceAll("\r\n", "\n");
/* The file `start`, or every file under it, by its path from the root with slashes. */
function filesOf(start) {
  const at = path.join(ROOT, start);
  if (fs.statSync(at).isFile()) return [start];
  return fs.readdirSync(at, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile())
    .map((entry) => path.relative(ROOT, path.join(entry.parentPath, entry.name)).replaceAll(path.sep, "/"));
}

// The workflows that every pull request runs. The first job of those in GATED decides whether the others are needed.
const GATED = ["ci.yml", "browser-pages.yml", "scan-input.yml"];
const ON_EVERY_PULL_REQUEST = [...GATED, "browser-tests.yml"];
const isYaml = (name) => /\.ya?ml$/.test(name);
const WORKFLOWS = fs.readdirSync(path.join(ROOT, ".github/workflows")).filter(isYaml);
const workflow = (name) => read(`.github/workflows/${name}`);

/* The settings of an event that starts a workflow, one a line and without comments: none if the event stands alone, and
   undefined if it does not start the workflow. */
function settingsOf(name, event) {
  const [, events] = /^on:\n((?: .*\n|\n)+)/m.exec(workflow(name));
  const found = new RegExp(`^  ${event}:(.*\\n(?:    .*\\n| *#.*\\n|\\n)*)`, "m").exec(events);
  return found?.[1].split("\n").map((line) => line.replace(/(^|\s)#.*/, "").trim()).filter(Boolean);
}
/* The patterns in an event's `paths`, with or without quotes. */
function pathsOf(name, event) {
  const [, list] = /^paths:\n((?:- .*\n)+)/m.exec(`${settingsOf(name, event).join("\n")}\n`);
  return list.trim().split("\n").map((line) => line.replace(/^- (["']?)(.*)\1$/, "$2"));
}

/* A workflow's jobs by their ids, each as the text of its definition. */
function jobsOf(name) {
  const [, ...parts] = workflow(name).split(/^jobs:$/m)[1].split(/^  ([\w-]+): *(?:#.*)?$/m), jobs = {};
  for (let i = 0; i < parts.length; i += 2) jobs[parts[i]] = parts[i + 1];
  return jobs;
}
const EVERY_JOB = WORKFLOWS.flatMap((name) => Object.entries(jobsOf(name)).map(([id, job]) => ({ name: `${name} ${id}`, job })));
const needsOf = (job) => /^    needs: \[?([\w, -]+)\]?$/m.exec(job)?.[1].split(/, */) ?? [];
// What can keep a job, or one of its steps, from running.
const CONDITION = /^ *(- )?(needs|if):/m;
/* The jobs that a changes job gates: all but it, the result job and those that run on master alone. */
const gatedOf = (jobs) => Object.keys(jobs)
  .filter((id) => !["changes", "result"].includes(id) && !jobs[id].includes("\n    if: github.ref == 'refs/heads/master'\n"));
const stepsOf = (job) => job.split(/^      - /m).slice(1);
/* The one step of a job with this text. */
function stepOf(job, text) {
  const steps = stepsOf(job).filter((step) => step.includes(text));
  assert.equal(steps.length, 1, `steps with ${text}`);
  return steps[0];
}

const CHANGED_PATHS = "uses: ./.github/actions/changed-paths\n";
/* The patterns that a workflow's changes job hands to the changed-paths action, which takes each line for one. */
function changesPaths(name) {
  const [, patterns] = /^          paths: \|\n((?:            .*\n|\n)+)/m.exec(stepOf(jobsOf(name).changes, CHANGED_PATHS));
  return patterns.trim().split(/\s*\n\s*/);
}
/* Whether a `paths` with these patterns selects a file, by GitHub's rules: `*` stops at a slash and `**` does not, and
   the last pattern that matches decides, one with a `!` against the file. */
function selects(patterns, file) {
  const parts = { "**/": "(?:.*/)?", "**": ".*", "*": "[^/]*", ".": "\\." };
  const last = patterns.findLast((pattern) => {
    // Other signs mean something else to Git, which the changed-paths action asks.
    assert.match(pattern, /^!?[\w./*-]+$/);
    return new RegExp(`^${pattern.replace("!", "").replace(/\*\*\/|\*\*|[*.]/g, (part) => parts[part])}$`).test(file);
  });
  return last !== undefined && !last.startsWith("!");
}

// What GitHub runs these scripts with. On Windows it is Git's, since the bash.exe of System32 starts WSL.
const BASH = process.platform === "win32"
  ? path.join(execFileSync("git", ["--exec-path"], { encoding: "utf8" }).trim(), "../../../bin/bash.exe") : "bash";
const bash = (options, script, { cwd, env }) =>
  spawnSync(BASH, [...options, "-c", script], { cwd, env: { ...process.env, ...env }, encoding: "utf8", timeout: 30000 });
/* The script of a step, or of an action's only one, as the runner gets it. */
function scriptOf(step) {
  const [, indent, script] = /^( *)run: \|\n((?:\1  .*\n|\n)+)/m.exec(step);
  return script.replaceAll(new RegExp(`^${indent}  `, "gm"), "");
}
function folder(t) {
  const made = fs.mkdtempSync(path.join(os.tmpdir(), "gridpuzzle-workflows-"));
  t.after(() => fs.rmSync(made, { recursive: true, force: true }));
  return made;
}

test("every pull request runs the workflows whose checks may be required", () => {
  // A workflow that filters its pull requests never reports on the others, and a required check then stays pending for
  // ever. A changes job decides what runs instead, and a job that it skips reports.
  for (const name of ON_EVERY_PULL_REQUEST) assert.deepEqual(settingsOf(name, "pull_request"), [], name);
});

test("a changes job decides whether the other jobs run, and a result job checks each of them", () => {
  for (const name of GATED) {
    const jobs = jobsOf(name), gated = gatedOf(jobs), { changes, result } = jobs;
    assert.ok(gated.length, name);
    for (const [i, id] of gated.entries()) {
      // Either it asks the changes job, or it is skipped along with the gated jobs that it needs.
      const needs = needsOf(jobs[id]);
      const asks = needs.includes("changes") && jobs[id].includes("\n    if: needs.changes.outputs.relevant == 'true'\n");
      assert.ok(asks || (needs.length && needs.every((other) => gated.slice(0, i).includes(other))), `${name} ${id}`);
    }
    assert.ok(changes.includes("      relevant: ${{ github.event_name != 'pull_request' || steps.diff.outputs.relevant == 'true' }}\n"), name);
    // Without an answer from the step of this id, a pull request would skip every suite and pass.
    const asking = stepOf(changes, CHANGED_PATHS);
    assert.match(asking, /^ *id: diff$/m, name);
    assert.match(asking, /^ *if: github\.event_name == 'pull_request'$/m, name);
    assert.ok(stepOf(changes, "uses: actions/checkout@").includes("\n          fetch-depth: 2\n"), name);
    assert.match(result, /^    if: always\(\)$/m, name);
    assert.deepEqual(needsOf(result), ["changes", ...gated], name);
    for (const line of ["CHANGES: ${{ needs.changes.result }}", "RELEVANT: ${{ needs.changes.outputs.relevant }}",
      `RESULTS: ${gated.map((id) => `\${{ needs.${id}.result }}`).join(" ")}`])
      assert.ok(result.includes(`          ${line}\n`), `${name}: ${line}`);
  }
});

test("the result jobs hold one policy: they pass only when every job that the changes call for has succeeded", () => {
  const [steps, ...others] = new Set(GATED.map((name) => stepsOf(jobsOf(name).result).join("- ").replace(/RESULTS: .*/, "RESULTS:")));
  assert.deepEqual(others, []);
  assert.doesNotMatch(steps, CONDITION);
  const ran = Array(3).fill("success"), skipped = Array(3).fill("skipped");
  for (const [changes, relevant, results, passes] of [
    ["success", "true", ran, true],
    ["success", "true", ran.with(0, "failure"), false],
    ["success", "true", ran.with(-1, "cancelled"), false],
    // The changes asked for the jobs, and none ran.
    ["success", "true", skipped, false],
    ["success", "false", skipped, true],
    ["success", "false", skipped.with(-1, "success"), false],
    // A changes job that fails or is cancelled skips everything after it.
    ["failure", "", skipped, false],
    ["cancelled", "", skipped, false],
    ["skipped", "", skipped, false],
  ]) {
    const env = { CHANGES: changes, RELEVANT: relevant, RESULTS: results.join(" ") }, run = bash(["-e"], scriptOf(steps), { env });
    assert.equal(run.status, passes ? 0 : 1, JSON.stringify(env) + run.stderr);
  }
});

test("no job and no step may fail unnoticed", () => {
  // With continue-on-error a suite could fail and its job pass, and a changes job that got no answer would say that
  // nothing needs to run.
  for (const file of filesOf(".github").filter(isYaml)) assert.doesNotMatch(read(file), /^ *(- )?continue-on-error:/m, file);
});

test("these tests run on every pull request, whatever it changes, and in CI on Linux and Windows", () => {
  const command = "run: node --test --test-timeout=60000 tests/*.test.mjs\n";
  // Behind a changes job, a pull request that breaks one, changed-paths or a result job would skip the very tests that
  // notice, as one of documents alone would skip those that read them.
  const { repository } = jobsOf("browser-tests.yml");
  assert.doesNotMatch(repository, CONDITION);
  assert.ok(stepsOf(repository).some((step) => step.startsWith(command)));
  const { blood } = jobsOf("ci.yml"), step = stepOf(blood, command);
  assert.deepEqual([...blood.matchAll(/^            os: (\w+)-/gm)].map(([, system]) => system).sort(), ["ubuntu", "windows"]);
  assert.doesNotMatch(step, CONDITION);
  assert.ok(step.includes("\n        working-directory: .\n"));
  // A change of them alone needs no browser.
  assert.deepEqual(GATED.filter((name) => selects(changesPaths(name), "tests/workflows.test.mjs")), ["ci.yml"]);
});

test("CI checks, lints and tests the whole solver on Linux and Windows, and builds the app's file again on Linux", () => {
  const { blood } = jobsOf("ci.yml"), steps = stepsOf(blood);
  // Each a step of its own: nothing leaves a test out, and nothing keeps one of them from running.
  for (const command of ["check", "lint", "test"]) assert.ok(steps.includes(`run: blood ${command}\n`), command);
  // blood test passes over the largest example (examples_tests.blood), so the finished program has to solve it.
  const tried = stepOf(blood, "blood build gridsolver.main.main ");
  assert.doesNotMatch(tried, CONDITION);
  assert.match(tried, /^ +board="\$GITHUB_WORKSPACE\/Examples\/Sudoku\/25x25\+\/Metcalf-49x49-W3\.clp"\n +\[ .+ --file "\$board" .+ = 1 \]$/m);
  const again = stepOf(blood, "cmp out/solver.wasm solver.wasm\n");
  assert.ok(again.includes("\n        if: matrix.platform == 'Linux'\n"));
  // With the command by which web.blood says that the file is made.
  const [, command] = /^\/\/\/ {5}BLOOD_CPU=-mno-simd128 (blood build .+) -o solver\.wasm$/m.exec(read("blood/web.blood"));
  assert.ok(again.includes("\n          BLOOD_CPU: -mno-simd128\n") && again.includes(`\n          ${command} -o out/solver.wasm\n`));
});

// Paths on both sides of what the patterns select: documents at any depth, a nested LICENSE, suites beside other
// scripts, the corpus modules that the scanner-settings suite loads and one that it does not, and the shared actions.
const DOCUMENTS = ["README.md", "web/README.md", "benchmarks/record.md"];
const SAMPLES = [...DOCUMENTS,
  "LICENSE", "Examples/LatinSquares/LICENSE", "Examples/README.txt", "Examples/Sudoku/a.clp", "Examples/BrowserScanner/Newspaper/README.md",
  "Examples/BrowserScanner/Newspaper/ground-truth.json", "Examples/BrowserScanner/External/ground-truth.json",
  "web/app.js", "web/tests/model.test.js", "scripts/harness.cjs", "scripts/live_camera_regressions.cjs", "scripts/nested/deep.cjs",
  "scripts/build_web.cjs", "scripts/fetch_live_fixtures.cjs", "package.json", "package-lock.json",
  "corpus/score.cjs", "corpus/benchmark-runner.cjs", "corpus/detect_benchmark.cjs", "corpus/benchmark.cjs", "corpus/build_corpus.py",
  "blood/sums.blood", "blood/solver.wasm", "blood/known/puzzles.txt", "tests/static-server.test.mjs", "benchmarks/record.json",
  ".github/workflows/ci.yml", ".github/workflows/browser-pages.yml", ".github/workflows/scan-input.yml",
  ".github/actions/setup-scanner/action.yml", ".github/actions/setup-blood/action.yml",
];

test("the changed-paths action selects what a paths filter would", (t) => {
  const action = read(".github/actions/changed-paths/action.yml"), temporary = folder(t);
  for (const line of ["  relevant:", "    value: ${{ steps.compare.outputs.relevant }}", "    - id: compare",
    "        PATHS: ${{ inputs.paths }}", '        GIT_GLOB_PATHSPECS: "1"']) assert.ok(action.includes(`\n${line}\n`), line);
  for (const [name, changed] of Object.entries({ everything: SAMPLES, documents: DOCUMENTS })) {
    const cwd = path.join(temporary, name), output = path.join(temporary, "output"), selected = path.join(temporary, "selected");
    fs.mkdirSync(cwd);
    const git = (...args) => execFileSync("git", ["-c", "user.name=test", "-c", "user.email=test@example.com", ...args], { cwd, stdio: "pipe" });
    git("init", "-q");
    git("commit", "-q", "--allow-empty", "-m", "base");
    for (const file of changed) {
      fs.mkdirSync(path.dirname(path.join(cwd, file)), { recursive: true });
      fs.writeFileSync(path.join(cwd, file), "changed\n");
    }
    git("add", "-A");
    git("commit", "-q", "-m", "change");
    for (const gate of GATED) {
      const patterns = changesPaths(gate), excluded = (pattern) => pattern.startsWith("!");
      // Git excludes what a `!` names wherever that stands, a paths filter only what was selected before it. So they
      // agree as long as those come last.
      assert.deepEqual(patterns, [...patterns.filter((pattern) => !excluded(pattern)), ...patterns.filter(excluded)], gate);
      fs.rmSync(output, { force: true });
      const env = { PATHS: patterns.join("\n"), GIT_GLOB_PATHSPECS: "1", GITHUB_OUTPUT: output, RUNNER_TEMP: temporary };
      const run = bash(["-eo", "pipefail"], scriptOf(action), { cwd, env }), expected = changed.filter((file) => selects(patterns, file));
      assert.equal(run.status, 0, run.stderr);
      assert.deepEqual(fs.readFileSync(selected, "utf8").split("\n").filter(Boolean).sort(), expected.sort(), `${gate}, ${name}`);
      assert.equal(fs.readFileSync(output, "utf8"), `relevant=${expected.length > 0}\n`, `${gate}, ${name}`);
    }
  }
});

test("a pull request of documents alone runs no suites", () => {
  for (const name of GATED) assert.deepEqual(DOCUMENTS.filter((file) => selects(changesPaths(name), file)), [], name);
});

test("CI leaves out on a pull request what it leaves out on a push", () => {
  const ignored = /^paths-ignore: \[(.*)\]$/m.exec(settingsOf("ci.yml", "push").join("\n"))[1].split(", ");
  assert.deepEqual(changesPaths("ci.yml"), ["**", ...ignored.map((pattern) => `!${JSON.parse(pattern)}`)]);
});

test("every event runs the browser unit tests once", () => {
  // "Browser branch tests" runs them on a pull request, whatever it changes: they say what the deployment waits for. The
  // build of the deployment runs them on every other event.
  const command = "run: node --test --test-timeout=60000 web/tests/*.test.js\n", { unit } = jobsOf("browser-tests.yml");
  assert.equal(settingsOf("browser-tests.yml", "push"), undefined);
  assert.ok(stepOf(unit, command));
  assert.doesNotMatch(unit, CONDITION);
  assert.ok(stepOf(jobsOf("browser-pages.yml").build, command).includes("\n        if: github.event_name != 'pull_request'\n"));
});

test("the check that every module parses fails when node or find fails", () => {
  // `find -exec node` ends with 0 whatever node says, and xargs does not. But GitHub runs a step with `bash -e` alone:
  // without pipefail, a find that fails, as after a renamed folder, would hand xargs nothing and pass.
  const checks = WORKFLOWS.flatMap((name) => workflow(name).match(/^.*node --check.*$/gm) ?? []);
  assert.equal(checks.length, 1);
  assert.match(checks[0], /^ +run: set -o pipefail; find .* -print0 \| xargs -0 -n1 node --check$/);
});

test("CI and Scanner quality run once a week as well, at different times", () => {
  // CI because GitHub changes its images. Of Scanner quality no push runs the suites, and two pull requests that each passed
  // can be merged into something that neither ran.
  const weekly = WORKFLOWS.filter((name) => settingsOf(name, "schedule")).sort();
  assert.deepEqual(weekly, ["ci.yml", "scan-input.yml"]);
  const [ci, quality] = weekly.map((name) => settingsOf(name, "schedule").join("\n"));
  for (const cron of [ci, quality]) assert.match(cron, /^- cron: "\d+ \d+ \* \* \d"$/);
  assert.notEqual(ci, quality);
});

const SCANNER_ACTION = ".github/actions/setup-scanner";
/* The files of the repository, documents apart, that the scanner jobs of a workflow read: the workflow and setup-scanner,
   what the site is made of (they build it, or download one that was built), the scripts that they run, these `modules`,
   every module that one of those loads, and the pictures in the folders that they name. A module is found where require()
   or createRequire(import.meta.url)() names it by a literal relative path, so scripts load their modules by such paths. */
function inputsOf(name, modules = []) {
  const inputs = [`.github/workflows/${name}`, SCANNER_ACTION, ...INPUTS].flatMap(filesOf);
  const started = (workflow(name) + read(`${SCANNER_ACTION}/action.yml`)).matchAll(/node (scripts\/[\w.-]+)/g);
  // The loop comes to those too that it adds.
  const scripts = new Set([...modules, ...[...started].map(([, script]) => script)]);
  for (const script of scripts) {
    const source = read(script);
    // What Node loads, not what a page imports.
    for (const [, module] of source.matchAll(/(?:\brequire|createRequire\(import\.meta\.url\))\(["'](\.\.?\/[^"']+)["']\)/g))
      scripts.add(path.posix.join(path.posix.dirname(script), module));
    for (const [, pictures] of source.matchAll(/["'](Examples\/BrowserScanner\/[^"']*)["']/g)) inputs.push(...filesOf(pictures));
  }
  return [...new Set([...inputs, ...scripts])].filter((file) => !file.endsWith(".md"));
}
// What both workflows are known to read, a file of each kind: inputsOf() has to find them.
const READ_BY_BOTH = [`${SCANNER_ACTION}/action.yml`, "Examples/BrowserScanner/External/ground-truth.json",
  "Examples/BrowserScanner/Newspaper/ground-truth.json", "package-lock.json", "package.json", "scripts/build_web.cjs",
  "scripts/fetch_live_fixtures.cjs", "scripts/harness.cjs"];
const missing = (all, wanted) => wanted.filter((file) => !all.includes(file));

test("the deployment gate starts on what it reads and on nothing else, on a pull request as on a push", () => {
  const paths = pathsOf("browser-pages.yml", "push");
  assert.deepEqual(changesPaths("browser-pages.yml"), paths);
  // On a push it runs the browser unit tests too.
  const inputs = inputsOf("browser-pages.yml", filesOf("web/tests").filter((file) => file.endsWith(".test.js")));
  const scoring = ["corpus/benchmark-runner.cjs", "corpus/detect_benchmark.cjs", "corpus/score.cjs"];
  assert.deepEqual(missing(inputs, [...READ_BY_BOTH, "LICENSE", ...scoring]), []);
  assert.deepEqual(inputs.filter((file) => !selects(paths, file)), []);
  // Run 35640528376 published the app again, so that every installed one asked for an update, after a push of documents
  // and two README.txt files in Examples.
  const others = ["Examples/README.txt", "Examples/LatinSquares/README.txt", "Examples/BrowserScanner/Newspaper/README.md", "README.md",
    "web/TESTING.md", "blood/sums.blood", "tests/workflows.test.mjs", "corpus/build_corpus.py", "corpus/benchmark.cjs"];
  assert.deepEqual(others.filter((file) => selects(paths, file)), []);
});

test("Scanner quality runs on what its suites read, and the deployment gate on every change that runs it", () => {
  const paths = changesPaths("scan-input.yml"), gate = changesPaths("browser-pages.yml"), inputs = inputsOf("scan-input.yml");
  // Most of its suites run in no other workflow, so nothing else would notice a change of what only they read.
  assert.deepEqual(missing(inputs, [...READ_BY_BOTH, "scripts/external_replay_regressions.cjs", "scripts/ocr_quality_regressions.cjs",
    "scripts/recognition_fragments_regressions.cjs"]), []);
  // The site has the solver and the licences too, but these suites read clues and solve nothing. The gate starts on both.
  const others = inputs.filter((file) => !selects(paths, file));
  assert.ok(others.length, "nothing needs this exemption any more");
  assert.deepEqual(others.filter((file) => !selects(["blood/solver.wasm", "blood/package.blood", "LICENSE", "third_party/licenses/**"], file)), []);
  assert.deepEqual(others.filter((file) => !selects(gate, file)), []);
  const files = [...SAMPLES, ...["web", "scripts", "Examples/BrowserScanner"].flatMap(filesOf)].filter((file) => selects(paths, file));
  assert.deepEqual(files.filter((file) => !selects(gate, file)), [".github/workflows/scan-input.yml"]);
});

test("each leg of a matrix uploads under a name of its own", () => {
  // A second upload of a name that the run has already fails.
  for (const { name, job } of EVERY_JOB.filter((entry) => /^      matrix:$/m.test(entry.job)))
    for (const step of stepsOf(job).filter((text) => text.includes("actions/upload-artifact@")))
      assert.match(step, /^          name: .*\$\{\{ matrix\./m, name);
});

test("the scanner jobs run in the Playwright image of the version in package.json", () => {
  // The browsers and their system packages come with it, so setup-scanner installs neither, and it stops in another image.
  const action = read(`${SCANNER_ACTION}/action.yml`), { playwright } = JSON.parse(read("package.json")).devDependencies;
  assert.doesNotMatch(action, /--with-deps|apt-get|install-deps/);
  assert.ok(action.includes("/ms-playwright/.docker-info"));
  const jobs = EVERY_JOB.filter(({ job }) => job.includes(`uses: ./${SCANNER_ACTION}`));
  assert.deepEqual(jobs.map(({ name }) => name).sort(), ["browser-pages.yml build", "browser-pages.yml live-acceptance",
    "browser-pages.yml live-camera", "scan-input.yml live", "scan-input.yml recognition"]);
  const container = /^    container:\n      image: (.+)\n      options: (.+)\n      volumes:\n((?:        - .+\n)+)/m;
  const pinned = new RegExp(`^mcr\\.microsoft\\.com/playwright:v${playwright.replaceAll(".", "\\.")}-[a-z]+@sha256:[0-9a-f]{64}$`);
  const fonts = ["dejavu", "lato"].map((font) => `        - /usr/share/fonts/truetype/${font}:/usr/share/fonts/truetype/${font}:ro\n`);
  const machines = new Set();
  for (const { name, job } of jobs) {
    const [, image, options, volumes] = container.exec(job) ?? assert.fail(name);
    assert.match(image, pinned, name);
    // The host's /dev/shm for the browsers, an init that ends orphans, and the runner's user, who owns the checkout.
    assert.equal(options, "--ipc=host --init --user 1001", name);
    // The runner's fonts, which the image lacks. For their sake all jobs name one Ubuntu, and not ubuntu-latest, which
    // moves by itself.
    assert.equal(volumes, fonts.join(""), name);
    const [, runner] = /^    runs-on: (ubuntu-\d\d\.\d\d)$/m.exec(job) ?? assert.fail(name);
    machines.add(`${image} on ${runner}`);
  }
  assert.equal(machines.size, 1, [...machines].join("\n"));
  // It stops without the fonts that the suites draw. Lato only keeps the runner's set complete, so its absence must not
  // stop every deployment.
  const [, families] = /^ +for family in (.+); do$/m.exec(action);
  assert.equal(families, '"DejaVu Sans" "DejaVu Serif" "DejaVu Sans Mono"');
});

test("the testing guide installs the npm packages as setup-scanner does", () => {
  // npm ci installs the versions of the lock file and changes nothing, and none of the packages' own scripts runs.
  const installs = [...read(`${SCANNER_ACTION}/action.yml`).matchAll(/^ +run: (npm .*)$/gm)].map(([, command]) => command);
  assert.deepEqual(installs, ["npm ci --ignore-scripts"]);
  const commands = [...read("web/TESTING.md").matchAll(/`(npm [^`]*)`/g)].map(([, command]) => command.replaceAll(/\s+/g, " "));
  assert.deepEqual(commands, installs);
});

test("the external pictures come from the cache when it holds them", () => {
  // So a deployment needs huggingface.co only when the cache is cold or a pin has changed. The script checks every file
  // that it finds against its pin, so a damaged cache costs a download and never gives another picture.
  const command = "run: node scripts/fetch_live_fixtures.cjs\n", jobs = EVERY_JOB.filter(({ job }) => job.includes(command));
  assert.deepEqual(jobs.map(({ name }) => name).sort(), ["browser-pages.yml live-acceptance", "scan-input.yml live"]);
  for (const { name, job } of jobs) {
    const steps = stepsOf(job), at = (text) => steps.indexOf(stepOf(job, text));
    const [restore, fetch, save] = ["uses: actions/cache/restore@", command, "uses: actions/cache/save@"].map(at);
    assert.ok(restore < fetch && fetch < save, name);
    const [, id] = /^        id: (\S+)$/m.exec(steps[restore]);
    for (const step of [restore, save]) assert.ok(steps[step].includes("\n          path: live-fixtures/source\n"), name);
    assert.ok(steps[restore].includes("\n          key: live-fixtures-${{ hashFiles('scripts/fetch_live_fixtures.cjs', "
      + "'Examples/BrowserScanner/External/ground-truth.json') }}\n"), name);
    assert.ok(steps[save].includes(`\n        if: steps.${id}.outputs.cache-hit != 'true'\n`), name);
    assert.ok(steps[save].includes(`\n          key: \${{ steps.${id}.outputs.cache-primary-key }}\n`), name);
  }
});

/* The folders where Dependabot looks for packages of a kind. */
function watched(kind) {
  const entries = read(".github/dependabot.yml").split(/^  - /m).filter((text) => text.startsWith(`package-ecosystem: ${kind}\n`));
  assert.equal(entries.length, 1, kind);
  return [...entries[0].matchAll(/^      - "([^"]+)"$/gm)].map(([, folder]) => folder);
}

test("every action is pinned by its commit, with its version, and in a folder where Dependabot looks", () => {
  const looksIn = watched("github-actions");
  // "/" is .github/workflows to it.
  const sources = [...WORKFLOWS.map((name) => ["/", workflow(name)]),
    ...filesOf(".github/actions").filter(isYaml).map((file) => [`/${path.posix.dirname(file)}`, read(file)])];
  const pinning = new Set();
  for (const [where, text] of sources)
    for (const [, action] of text.matchAll(/^ *(?:- )?uses: (?!\.\/)(.*)$/gm)) {
      assert.match(action, /^[\w./-]+@[0-9a-f]{40} # v\d+(\.\d+)*$/, where);
      pinning.add(where);
    }
  assert.ok(pinning.has("/") && pinning.size > 1);
  assert.deepEqual([...pinning].filter((where) => !selects(looksIn, where)), []);
});

test("CI tests the corpus tools with the exact versions in their folder, which Dependabot raises", () => {
  const { corpus } = jobsOf("ci.yml"), commands = [...corpus.matchAll(/^      - run: (.*)$/gm)].map(([, command]) => command);
  assert.deepEqual(commands, ["python -m pip install --no-deps -r corpus/requirements.txt", "python -m pip check", "python -m ruff check corpus",
    "python -X dev -m pytest -q corpus"]);
  assert.ok(stepOf(corpus, "uses: actions/setup-python@").includes("\n          python-version-file: corpus/.python-version\n"));
  const pins = read("corpus/requirements.txt").split("\n").filter((line) => line && !line.startsWith("#"));
  assert.ok(pins.length);
  for (const pin of pins) assert.match(pin, /^[\w.-]+==\d+(\.\d+)*(; .+)?$/);
  assert.deepEqual(watched("pip"), ["/corpus"]);
});

test("setup-blood installs the version of Blood that the solver's package names", () => {
  const [, installed] = /^ +version=(.+)$/m.exec(read(".github/actions/setup-blood/action.yml"));
  const [, named] = /^ +toolchain: "(.+)"$/m.exec(read("blood/package.blood"));
  assert.equal(installed, named);
});

const COMMIT = "a".repeat(40), LATER = "b".repeat(40), APP = "1".repeat(64), OTHER_APP = "2".repeat(64);
/* A site's build-info.json, as scripts/build_web.cjs writes it. */
const info = (content) => `${JSON.stringify({ commit: COMMIT, build: COMMIT.slice(0, 12), content, packages: [] }, null, 2)}\n`;

/* What the deploy job decides in run 573 of COMMIT: how its step ends, the output that the publication goes by, and what
   it asked. GitHub answers with `newest`, the newest run, and the site with `online`, its build-info.json; null for
   either is no answer. */
function decision(t, { event = "push", newest = `573 ${COMMIT}`, content = APP, online = null }) {
  const cwd = folder(t), at = (file) => path.join(cwd, file);
  const written = (file) => (fs.existsSync(at(file)) ? fs.readFileSync(at(file), "utf8") : "");
  // Functions, which come before any program: Git's bash on Windows puts its own curl first in PATH.
  const program = (name, answer) => `${name}() { ${answer === null ? "return 1" : `echo "$*" >> asked; ${answer}`}; }\n`;
  const script = program("gh", newest && `echo "${newest}"`) + program("curl", online && "cat online.json")
    + scriptOf(stepOf(jobsOf("browser-pages.yml").deploy, "id: decide\n"));
  fs.writeFileSync(at("online.json"), online ?? "");
  const { status, stdout, stderr } = bash(["-e"], script, { cwd, env: { GITHUB_OUTPUT: "output", GITHUB_EVENT_NAME: event,
    GITHUB_REPOSITORY: "owner/app", GITHUB_RUN_NUMBER: "573", GITHUB_SHA: COMMIT, CONTENT: content, SITE: "https://owner.example/app" } });
  return { status, stdout, stderr, output: written("output"), asked: written("asked").split("\n") };
}

test("a run publishes only an app that has changed", (t) => {
  for (const [what, given, publish] of [
    ["the same app", { online: info(APP) }, false],
    ["another app", { online: info(OTHER_APP) }, true],
    // In doubt it publishes.
    ["a site from before the digest", { online: info() }, true],
    ["a site that does not answer", {}, true],
    ["something else than the site", { online: "<html>Not found</html>" }, true],
    ["a build without a digest", { online: info(), content: "" }, true],
    // Who starts a run by hand wants the site put online again.
    ["by hand", { online: info(APP), event: "workflow_dispatch" }, true],
    // The newest push is then an older run than this one.
    ["by hand after a push", { online: info(OTHER_APP), event: "workflow_dispatch", newest: `570 ${LATER}` }, true],
    // A commit that is pushed twice has two runs, as 103 and 104 were.
    ["the same commit again", { online: info(OTHER_APP), newest: `574 ${COMMIT}` }, true],
  ]) {
    const { status, stdout, stderr, output, asked: [runs, site] } = decision(t, given);
    assert.deepEqual([status, output], [0, `publish=${publish}\n`], what + stderr);
    assert.equal(stdout.includes("::notice::Not published"), !publish, what);
    // Nothing here runs jq, so the whole question is compared.
    assert.equal(runs, "api repos/owner/app/actions/workflows/browser-pages.yml/runs?branch=master&per_page=100 --jq "
      + '[.workflow_runs[] | select(.event == "push" or .event == "workflow_dispatch")] '
      + '| max_by(.run_number) | "\\(.run_number) \\(.head_sha)"', what);
    if (given.online) assert.ok(site.endsWith(" https://owner.example/app/build-info.json"), what);
  }
});

test("a run never publishes once a newer commit is on master, nor where GitHub cannot say which is the newest", (t) => {
  for (const event of ["push", "workflow_dispatch"]) {
    const { status, stdout, output } = decision(t, { event, newest: `574 ${LATER}`, online: info(OTHER_APP) });
    assert.deepEqual([status, output], [1, ""], event);
    assert.ok(stdout.includes(`::error::Not published: commit ${LATER} came to master after`), event);
  }
  for (const newest of [null, "null null", `${COMMIT} 573`]) {
    const { status, output } = decision(t, { newest, online: info(OTHER_APP) });
    assert.deepEqual([status, output], [1, ""], `${newest}`);
  }
});

test("only the deployment publishes, and it decides in the same job, before it does", () => {
  const publishing = EVERY_JOB.filter(({ job }) => /^    environment:|actions\/deploy-pages@/m.test(job));
  assert.deepEqual(publishing.map(({ name }) => name), ["browser-pages.yml deploy"]);
  // Who runs failed jobs again keeps the outputs of those that passed. A decision in another job would be an old one.
  const { build, configure, deploy } = jobsOf("browser-pages.yml"), steps = stepsOf(deploy);
  const [decide, publish] = ["id: decide\n", "uses: actions/deploy-pages@"].map((text) => stepOf(deploy, text));
  assert.ok(steps.indexOf(decide) < steps.indexOf(publish));
  assert.ok(publish.includes("\n        if: steps.decide.outputs.publish == 'true'\n"));
  for (const line of ["CONTENT: ${{ needs.build.outputs.content }}", "SITE: ${{ needs.configure.outputs.site }}", "GH_TOKEN: ${{ github.token }}"])
    assert.ok(decide.includes(`\n          ${line}\n`), line);
  assert.ok(build.includes("\n      content: ${{ steps.site.outputs.content }}\n"));
  assert.ok(stepOf(build, "id: site\n").includes('readFileSync("_site/build-info.json", "utf8")).content'));
  assert.ok(configure.includes("\n      site: ${{ steps.pages.outputs.base_url }}\n"));
  assert.ok(deploy.includes("\n      actions: read\n"), "to ask for the newest run");
  assert.ok(deploy.includes("\n    environment:\n      name: github-pages\n"), "it accepts deployments from master alone");
});
