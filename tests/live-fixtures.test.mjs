// The external test pictures: what is known of them, and scripts/fetch_live_fixtures.cjs, which fetches them. A server in
// this process stands in for the dataset's host, so no test needs the network.
import test from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const require = createRequire(import.meta.url);
const SCRIPT = fileURLToPath(new URL("../scripts/fetch_live_fixtures.cjs", import.meta.url));
const TRUTH = "Examples/BrowserScanner/External/ground-truth.json";
const sha256 = (data) => createHash("sha256").update(data).digest("hex");

/* A host that gives its answers in turn, the last one for ever, and what it was asked for. */
async function host(t, ...answers) {
  const asked = [];
  const server = http.createServer((request, response) => {
    asked.push(request.url);
    answers[Math.min(asked.length, answers.length) - 1](response, request);
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => { server.close(); server.closeAllConnections(); });
  return { url: `http://127.0.0.1:${server.address().port}`, asked };
}
const status = (code, headers) => (response) => response.writeHead(code, headers).end();
const body = (text) => (response) => response.end(text);

const names = ["images/a.webp", "images/b.webp", "images/c.webp"];
const picture = (name) => Buffer.from(`\x00\xff ${name}`, "latin1");

/* A repository with the script and a truth of its own: three pictures, which its host serves from `served`. */
async function repository(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "gridpuzzle-pictures-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const served = new Map(names.map((name) => [name, picture(name)]));
  const at = "/dataset/resolve/abc/data/test/";
  const { url, asked } = await host(t, (response, request) => response.end(served.get(request.url.slice(at.length))));
  const truth = { source: `${url}/dataset`, revision: "abc", license: "CC0-1.0",
    fixtures: names.map((name, i) => ({ name, sha256: sha256(picture(name)), corners: [[i, 0]], cells: [[[i]]] })) };
  for (const [file, content] of [["scripts/fetch.cjs", fs.readFileSync(SCRIPT)], [TRUTH, JSON.stringify(truth)]]) {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    fs.writeFileSync(path.join(root, file), content);
  }
  return {
    truth, served, command: path.join(root, "scripts/fetch.cjs"), asked: () => asked.splice(0).map((address) => address.slice(at.length)),
    written: path.join(root, "live-fixtures/fixtures.json"), stored: (name) => path.join(root, "live-fixtures/source", name),
    ...require(path.join(root, "scripts/fetch.cjs")),
  };
}

test("the truth names twelve pictures of one revision in the order of their choice, with a grid and 81 cells each", () => {
  const { revision, fixtures } = JSON.parse(fs.readFileSync(new URL(`../${TRUTH}`, import.meta.url), "utf8"));
  assert.match(revision, /^[0-9a-f]{40}$/);
  assert.equal(fixtures.length, 12);
  // The first twelve by the SHA-256 of the names as the dataset's list spells them, whatever a reader makes of them.
  const order = fixtures.map(({ name }) => sha256(name.replaceAll("/", "\\")));
  assert.deepEqual(order, [...order].sort());
  for (const { name, sha256: digest, corners, cells } of fixtures) {
    assert.match(name, /^images\/\w+\.webp$/);
    assert.match(digest, /^[0-9a-f]{64}$/, name);
    // Clockwise from the top left.
    assert.equal(corners.length, 4, name);
    corners.forEach(([x, y], i) => {
      const [next, after] = [corners[(i + 1) % 4], corners[(i + 2) % 4]];
      assert.ok((next[0] - x) * (after[1] - next[1]) > (next[1] - y) * (after[0] - next[0]), `${name}: corner ${i + 1}`);
      assert.ok(i === 0 || x + y > corners[0][0] + corners[0][1], `${name}: the first corner`);
    });
    // Ten flags a cell: whether it is solved, and which digits it shows. A solved cell shows one.
    assert.deepEqual(cells.map((row) => row.length), Array(9).fill(9), name);
    for (const [solved, ...digits] of cells.flat()) {
      assert.ok(digits.length === 9 && [solved, ...digits].every((flag) => flag === 0 || flag === 1), name);
      if (solved) assert.equal(digits.filter(Boolean).length, 1, name);
    }
  }
});

test("each picture comes from the fixed revision and is written beside what is known of it", async (t) => {
  const { truth, asked, written, run } = await repository(t);
  await run();
  assert.deepEqual(asked(), names);
  assert.deepEqual(JSON.parse(fs.readFileSync(written, "utf8")), { ...truth,
    fixtures: truth.fixtures.map((fixture) => ({ ...fixture, data: `data:image/webp;base64,${picture(fixture.name).toString("base64")}` })) });
});

test("a picture that has changed is refused, and neither kept nor written", async (t) => {
  const { served, command, written, stored, run } = await repository(t);
  served.set(names[1], Buffer.from("another"));
  await assert.rejects(run(), new RegExp(`^Error: ${names[1]} has SHA-256 ${sha256("another")}, not ${sha256(picture(names[1]))}$`));
  assert.ok(fs.existsSync(stored(names[0])) && !fs.existsSync(stored(names[1])) && !fs.existsSync(written));
  // The job goes by how the command ends: a suite that finds no pictures skips them and passes.
  assert.equal((await promisify(execFile)(process.execPath, [command]).catch((error) => error)).code, 1);
});

test("a stored picture is not downloaded again, but one that is damaged or gone is", async (t) => {
  const { asked, written, stored, run } = await repository(t);
  await run();
  const first = fs.readFileSync(written, "utf8");
  asked();
  fs.rmSync(written);
  await run();
  assert.deepEqual(asked(), []);
  assert.equal(fs.readFileSync(written, "utf8"), first);
  fs.writeFileSync(stored(names[0]), "damaged");
  fs.rmSync(stored(names[2]));
  await run();
  assert.deepEqual(asked(), [names[0], names[2]]);
  assert.equal(fs.readFileSync(written, "utf8"), first);
  assert.ok(fs.readFileSync(stored(names[0])).equals(picture(names[0])));
});

/* What download() makes of a host with these answers: the text or the error, how often it asked and how long it waited. */
async function downloaded(t, ...answers) {
  const { url, asked } = await host(t, ...answers), pauses = [];
  const result = await require(SCRIPT).download(url, async (seconds) => { pauses.push(seconds); }).then(String, (error) => error);
  return { result, asked: asked.length, pauses };
}

test("a host that fails for a moment is asked again, after pauses that double", async (t) => {
  const lost = (response) => response.destroy(), cut = (response) => {
    response.writeHead(200, { "content-length": 100 });
    response.write("half", () => response.destroy());
  };
  assert.deepEqual(await downloaded(t, status(503), lost, cut, body("data")), { result: "data", asked: 4, pauses: [2, 4, 8] });
});

test("a host that keeps failing is asked four times", async (t) => {
  const { result, asked, pauses } = await downloaded(t, status(500));
  assert.match(result.message, /^http:\S+: HTTP 500$/);
  assert.deepEqual([asked, pauses], [4, [2, 4, 8]]);
});

test("a missing or forbidden file, or one that is too large, is asked for once", async (t) => {
  const large = body(Buffer.alloc(6 * 1024 * 1024 + 1));
  for (const [answer, message] of [[status(404), /HTTP 404$/], [status(403), /HTTP 403$/], [large, /more than 6291456 bytes$/]]) {
    const { result, asked, pauses } = await downloaded(t, answer, body("data"));
    assert.match(result.message, message);
    assert.deepEqual([asked, pauses], [1, []]);
  }
});

test("a busy host is left alone as long as it asks, up to half a minute", async (t) => {
  const busy = (seconds) => status(429, { "retry-after": seconds });
  assert.deepEqual(await downloaded(t, busy("12"), busy("600"), status(408), body("data")), { result: "data", asked: 4, pauses: [12, 30, 8] });
});

test("the host may send the script to another address, as the dataset's does", async (t) => {
  assert.deepEqual(await downloaded(t, status(302, { location: "/elsewhere" }), body("data")), { result: "data", asked: 2, pauses: [] });
});

test("a host that does not answer is given up on", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const silent = () => t.mock.timers.tick(45000);
  assert.deepEqual(await downloaded(t, silent, body("data")), { result: "data", asked: 2, pauses: [2] });
});
