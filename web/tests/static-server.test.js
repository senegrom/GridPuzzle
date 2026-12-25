import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// The harness's serve() on the server it starts for the suites, staticServer()
// in scripts/watch.cjs, whose answers tests/static-server.test.mjs has. It runs
// in a process of its own, since the harness takes over its process's exit.
const harness = fileURLToPath(new URL('../../scripts/harness.cjs', import.meta.url));
const SUITE = `const { baselineSite, serve } = require(${JSON.stringify(harness)});
const page = async (address) => (await fetch(address)).text();
(async () => {
  const seen = {};
  const first = await serve({ directory: "own" });
  seen.own = await page(first.base);
  await first.close();
  seen.stopped = await page(first.base).catch(() => "nothing answers");
  const again = await serve({ directory: "own", port: new URL(first.origin).port });
  seen.again = [again.origin === first.origin, await page(again.base)];
  await again.close();
  const built = await serve();
  seen.built = [built.base.slice(built.origin.length), await page(built.base)];
  await built.close();
  const pages = await serve({ pages: true });
  seen.pages = [pages.base.slice(pages.origin.length), await page(pages.base)];
  await pages.close();
  const site = baselineSite("HEAD", []), paired = await serve({ directory: site.directory });
  seen.paired = [await page(paired.origin + "/baseline/"), await page(paired.origin + "/candidate/")];
  await paired.close();
  site.remove();
  console.log(JSON.stringify(seen));
})();
`;

test('serve() has a suite\'s folder or the built site served, again on the same port after a stop, and the two sites of a paired suite', async (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'gridpuzzle-static-server-test-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const files = { 'own/index.html': 'its own page', '_site/index.html': 'the app', '_site/build-info.json': '{ "build": "x" }', 'suite.cjs': SUITE };
  for (const [name, text] of Object.entries(files)) {
    fs.mkdirSync(path.join(directory, path.dirname(name)), { recursive: true });
    fs.writeFileSync(path.join(directory, name), text);
  }
  const stdout = await new Promise((resolve, reject) => execFile(process.execPath, ['suite.cjs'], { cwd: directory, timeout: 50000 },
    (error, out, err) => (error ? reject(new Error(`${error.message}\n${out}\n${err}`)) : resolve(out))));
  assert.deepEqual(JSON.parse(stdout), { own: 'its own page', stopped: 'nothing answers', again: [true, 'its own page'],
    built: ['/', 'the app'], pages: ['/GridPuzzle/', 'the app'], paired: ['the app', 'the app'] });
});
