import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import fs from "node:fs";
import http from "node:http";
import { createRequire } from "node:module";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

// The static server that the browser suites and the corpus benchmarks start for
// the built site, staticServer() in scripts/watch.cjs. A suite that meets a
// fault of it only says that a page did not become ready. How the suites'
// harness starts it: web/tests/static-server.test.js.
const require = createRequire(import.meta.url);
const { runBenchmark } = require("../corpus/benchmark-runner.cjs"), { staticServer } = require("../scripts/watch.cjs");

const FILES = { "site/index.html": "<!doctype html><title>Site</title>\n", "site/web/index.html": "<!doctype html><title>App</title>\n",
  "site/web/app.js": "export const ready = true;\n", "site/web/a b.css": "p {}\n", "site/web/runtime.wasm": "\0asm",
  "site/LICENSE": "Copy it.\n", "site.txt": "not the site's\n" };

// A small site, `site` in a folder of the test's own, with a file beside it.
function site(t) {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "gridpuzzle-static-server-"));
  t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
  fs.mkdirSync(path.join(folder, "site", "web"), { recursive: true });
  for (const [name, text] of Object.entries(FILES)) fs.writeFileSync(path.join(folder, name), text);
  return folder;
}

// The server on such a site, with the port its first line names. `first` is
// what its process does before the program.
async function serving(t, first = "") {
  let server;
  t.after(() => server?.kill()); // ahead of the folder's removal
  const folder = site(t), [option, program, ...rest] = staticServer(0, path.join(folder, "site"));
  server = spawn(process.execPath, [option, first + program, ...rest], { stdio: ["pipe", "pipe", "inherit"] });
  const said = String(await Promise.race([once(server.stdout, "data"), once(server, "exit")]));
  const [, port] = /port (\d+)/.exec(said) ?? assert.fail(`the server names no port: ${said}`);
  return { folder, server, port: Number(port) };
}

// Its answer to an address as it stands: fetch() would put it in order first.
const ask = (port, address, options) => new Promise((resolve, reject) => {
  http.get({ host: "127.0.0.1", port, path: address, ...options }, async (answer) => {
    const { "content-type": type, "content-length": length, "last-modified": modified } = answer.headers;
    resolve({ status: answer.statusCode, type, length: Number(length), modified, body: String(Buffer.concat(await answer.toArray())) });
  }).on("error", reject);
});

test("it answers with the files of its folder, each with its type, and says of anything else that it is not there", async (t) => {
  const { port } = await serving(t);
  for (const [address, name, type] of [["/", "index.html", "text/html"], ["/index.html", "index.html", "text/html"], ["/web/?share=1", "web/index.html", "text/html"],
    ["/web/app.js?build=1", "web/app.js", "text/javascript"], ["//web/app.js", "web/app.js", "text/javascript"], ["/web/a%20b.css", "web/a b.css", "text/css"],
    ["/web/runtime.wasm", "web/runtime.wasm", "application/wasm"], ["/LICENSE", "LICENSE", "application/octet-stream"]]) {
    const { modified, ...answer } = await ask(port, address), body = FILES[`site/${name}`];
    assert.deepEqual(answer, { status: 200, type, length: body.length, body }, address);
  }
  // A page asked for without its slash would look for its files in the wrong
  // folder, and an address that cannot be read is no reason to end.
  for (const address of ["/missing.js", "/web", "/%", "/../site.txt", "/..%2fsite.txt", "/..%5csite.txt"])
    assert.equal((await ask(port, address)).status, 404, address);
  assert.equal((await ask(port, "/")).status, 200);
});

test("it answers HEAD without the file, and sends a file that the browser has only after a change", async (t) => {
  const { folder, port } = await serving(t), first = await ask(port, "/web/app.js");
  assert.deepEqual(await ask(port, "/web/app.js", { method: "HEAD" }), { ...first, body: "" });
  const headers = { "If-Modified-Since": first.modified }, unchanged = await ask(port, "/web/app.js", { headers });
  assert.deepEqual([unchanged.status, unchanged.body], [304, ""]);
  const file = path.join(folder, "site", "web", "app.js"), body = "export const ready = null;\n", later = new Date(Date.now() + 2000);
  fs.writeFileSync(file, body);
  fs.utimesSync(file, later, later);
  assert.deepEqual(await ask(port, "/web/app.js", { headers }), { ...first, modified: later.toUTCString(), body });
});

test("it answers this machine alone", async (t) => {
  const { port } = await serving(t);
  // Another address of this machine, as its address in the network is one.
  await assert.rejects(ask(port, "/", { host: "127.0.0.2" }), { code: "ECONNREFUSED" });
});

// Stops the server at a line on its input, as a loaded machine does that gives
// it no processor, until the file `go` is there.
const STOPPABLE = `process.stdin.once("data", () => {
  const { existsSync, writeSync } = require("node:fs"), still = new Int32Array(new SharedArrayBuffer(4));
  writeSync(1, "stopped\\n");
  while (!existsSync(process.argv[2] + "/../go")) Atomics.wait(still, 0, 0, 20);
});
`;

// Python's server, which the suites had before, lets five wait: Windows
// refused the next, and on a loaded machine a page then lacked files.
test("64 connections at once wait for it while it cannot take them, and it answers one while the others say nothing", async (t) => {
  const { folder, server, port } = await serving(t, STOPPABLE);
  server.stdin.write("stop\n");
  assert.equal(String((await once(server.stdout, "data"))[0]), "stopped\n");
  let connected = 0;
  const silent = Array.from({ length: 64 }, () => net.connect(port, "127.0.0.1", () => { connected++; }).on("error", () => {}));
  t.after(() => { for (const socket of silent) socket.destroy(); });
  for (const end = Date.now() + 5000; connected < silent.length && Date.now() < end;) await sleep(20);
  const waiting = connected;
  fs.writeFileSync(path.join(folder, "go"), "");
  assert.equal(waiting, silent.length);
  assert.equal((await ask(port, "/")).status, 200);
});

test("a corpus benchmark has it serve the site it is given, on the port of the page it opens", async (t) => {
  const folder = site(t), free = net.createServer().listen(0, "127.0.0.1");
  await once(free, "listening");
  const base = `http://127.0.0.1:${free.address().port}/`;
  await new Promise((resolve) => { free.close(resolve); });
  let page;
  const report = await runBenchmark({ items: [], options: { site: path.join(folder, "site") }, base, output: path.join(folder, "report.json") },
    { async launch() { page = await (await fetch(base)).text(); throw Error("no browser here"); }, log() {} });
  assert.deepEqual([page, report.failure, report.cleanupErrors], [FILES["site/index.html"], "no browser here", []]);
});
