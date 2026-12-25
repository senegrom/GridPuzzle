// The packages from npm that the phone app ships and that its browser suites run in.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const read = (file) => fs.readFileSync(new URL(`../${file}`, import.meta.url), "utf8").replaceAll("\r\n", "\n");

test("npm's packages are pinned to one version and one SHA-512 each, run no scripts, and Dependabot watches them", () => {
  const { dependencies, devDependencies } = JSON.parse(read("package.json"));
  for (const [name, version] of Object.entries({ ...dependencies, ...devDependencies })) assert.match(version, /^\d+\.\d+\.\d+$/, name);
  // npm ci installs an entry without a digest unchecked.
  const { "": own, ...locked } = JSON.parse(read("package-lock.json")).packages;
  assert.ok(Object.keys(locked).length > 4);
  for (const [name, { resolved, integrity }] of Object.entries(locked)) {
    assert.match(resolved, /^https:\/\/registry\.npmjs\.org\//, name);
    assert.match(integrity, /^sha512-[A-Za-z0-9+/]{86}==$/, name);
  }
  const commands = read(".github/actions/setup-scanner/action.yml").match(/^[^#\n]*\bnpm (?!packages).*$/gm).map((line) => line.trim());
  assert.deepEqual(commands, ["run: npm ci --ignore-scripts"]);
  const [entry, ...others] = read(".github/dependabot.yml").split(/^  - /m).filter((text) => text.startsWith("package-ecosystem: npm\n"));
  assert.match(entry, /^    directory: "\/"$/m);
  assert.equal(others.length, 0);
});
