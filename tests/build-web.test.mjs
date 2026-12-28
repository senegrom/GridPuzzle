// The build of the phone app, scripts/build_web.cjs: what goes into the site, what its digest counts, which licences
// it brings, and which folders it leaves alone. No test needs the network or the packages of npm.
import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const require = createRequire(import.meta.url);
const read = (file, root = ROOT) => fs.readFileSync(path.join(root, file), "utf8").replaceAll("\r\n", "\n");
const { INPUTS } = require("../scripts/build_web.cjs");

// The packages as npm lays them out, as far as the build looks at them: the English model brings no licence text, and
// tesseract.js-core has more cores than the app takes.
const PACKAGES = {
  "tesseract.js": {
    license: "Apache-2.0",
    files: ["LICENSE.md", ...["tesseract", "worker"].flatMap((name) => [`dist/${name}.min.js`, `dist/${name}.min.js.LICENSE.txt`])],
  },
  "tesseract.js-core": {
    license: "Apache-2.0",
    files: ["LICENSE", ...["", "-simd", "-lstm", "-simd-lstm"].flatMap((kind) => ["js", "wasm", "wasm.js"].map((end) => `tesseract-core${kind}.${end}`))],
  },
  "@tesseract.js-data/eng": { license: "MIT", files: ["4.0.0/eng.traineddata.gz", "4.0.0_best_int/eng.traineddata.gz"] },
};

function folder(t) {
  const made = fs.mkdtempSync(path.join(os.tmpdir(), "gridpuzzle-build-"));
  t.after(() => fs.rmSync(made, { recursive: true, force: true }));
  return made;
}

function write(file, content) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
}

/* A repository that a test may change: the build script, the inputs that the script names, and stand-ins for the
   packages in node_modules. There is nothing else in it, so a build that reads anything else fails. */
function repository(t) {
  const root = path.join(folder(t), "repository");
  const taken = (file) => !path.relative(ROOT, file).startsWith(path.join("web", "tests"));
  for (const name of ["scripts/build_web.cjs", ...INPUTS])
    fs.cpSync(path.join(ROOT, name), path.join(root, name), { recursive: true, filter: taken });
  const locked = JSON.parse(read("package-lock.json")).packages;
  for (const [name, { license, files }] of Object.entries(PACKAGES)) {
    const { version } = locked[`node_modules/${name}`];
    write(path.join(root, "node_modules", name, "package.json"), JSON.stringify({ name, version, license }));
    for (const file of files) write(path.join(root, "node_modules", name, file), `${file} of ${name}`);
  }
  return root;
}
const script = (root) => require(path.join(root, "scripts/build_web.cjs"));

const COMMIT = "1".repeat(40), ID = "1".repeat(12);
/* The site that the repository in `root` makes of `commit`, built as the command builds it: its folder, its lists, and the
   paths of its assets. */
function site(root, commit = COMMIT) {
  const out = path.join(path.dirname(root), "sites", commit), { build, replaceSite } = script(root);
  replaceSite(out, (folder) => build(folder, commit));
  const [info, manifest] = ["build-info.json", "assets.json"].map((file) => JSON.parse(read(file, out)));
  return { out, info, manifest, paths: manifest.assets.map((asset) => asset.path) };
}
/* Every file under `folder`, by its path from there with slashes. */
const everyFile = (folder) => fs.readdirSync(folder, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile())
  .map((entry) => path.relative(folder, path.join(entry.parentPath, entry.name)).replaceAll(path.sep, "/")).sort();
const LICENCES = everyFile(path.join(ROOT, "third_party/licenses")).filter((file) => file !== "README.md");
// The one that is no file of its own in the site: it ends the notices.
const BUNDLED = "tesseract.js/bundled-packages.txt";

test("the site is made of the inputs that the build names, and lists every file that the app keeps offline", (t) => {
  const root = repository(t), { out, info, manifest, paths } = site(root);
  assert.deepEqual([info.commit, info.build, manifest.build], [COMMIT, ID, ID]);
  // GitHub's upload leaves out the two files whose names begin with a dot. On the list, they would keep the app from ever
  // installing an update.
  assert.deepEqual(everyFile(out).filter((file) => !paths.includes(file)), [".gridpuzzle-output", ".nojekyll", "assets.json", "sw.js"]);
  for (const asset of manifest.assets) {
    const data = fs.readFileSync(path.join(out, asset.path));
    assert.deepEqual([data.length, createHash("sha256").update(data).digest("hex")], [asset.bytes, asset.sha256], asset.path);
  }
  const solver = INPUTS.find((file) => file.endsWith("/solver.wasm"));
  assert.ok(fs.readFileSync(path.join(out, `solver.${ID}.wasm`)).equals(fs.readFileSync(path.join(root, solver))));
  for (const file of ["index.html", `solver-worker.${ID}.js`]) assert.ok(paths.includes(file), file);
  // What of the packages goes where. The two cores are loaders with their WebAssembly inside, and no worker asks for those
  // with the older engine.
  const vendor = `vendor/${ID}/`, vendored = paths.filter((file) => file.startsWith(vendor));
  assert.deepEqual(vendored.map((file) => [file.slice(vendor.length), read(file, out)]), [
    ["tessdata/eng.traineddata.gz", "4.0.0_best_int/eng.traineddata.gz of @tesseract.js-data/eng"],
    ["tesseract/tesseract.min.js", "dist/tesseract.min.js of tesseract.js"],
    ["tesseract/tesseract.min.js.LICENSE.txt", "dist/tesseract.min.js.LICENSE.txt of tesseract.js"],
    ["tesseract/worker.min.js", "dist/worker.min.js of tesseract.js"],
    ["tesseract/worker.min.js.LICENSE.txt", "dist/worker.min.js.LICENSE.txt of tesseract.js"],
    ["tesseract-core/tesseract-core-lstm.wasm.js", "tesseract-core-lstm.wasm.js of tesseract.js-core"],
    ["tesseract-core/tesseract-core-simd-lstm.wasm.js", "tesseract-core-simd-lstm.wasm.js of tesseract.js-core"],
  ]);
});

test("whatever changes with a build is there and asked for under the build's own name alone", (t) => {
  const root = repository(t);
  for (const commit of [COMMIT, "2".repeat(40)]) {
    const id = commit.slice(0, 12), { out, paths } = site(root, commit);
    assert.ok(!paths.includes("solver-worker.js"));
    assert.ok(paths.filter((file) => file.startsWith("vendor/")).every((file) => file.startsWith(`vendor/${id}/`)));
    assert.ok(read(`solver-worker.${id}.js`, out).includes(`./solver.${id}.wasm`));
    for (const file of ["app.js", "live-solver.js"]) assert.ok(read(file, out).includes(`./solver-worker.${id}.js`), file);
    for (const name of ["tesseract", "tesseract-core", "tessdata"])
      assert.ok(read("ocr-host-worker.js", out).includes(`./vendor/${id}/${name}/`), name);
    for (const file of fs.readdirSync(out).filter((name) => name.endsWith(".js")))
      assert.doesNotMatch(read(file, out), /__BUILD_ID__|\.\/vendor\/tess|\.\/solver-worker\.js/, file);
  }
});

test("the icons that the page and the manifest name are there, in the sizes that they name", (t) => {
  const { out } = site(repository(t)), { icons } = JSON.parse(read("manifest.webmanifest", out));
  const [, src] = /<link rel="apple-touch-icon" href="([^"]+)"/.exec(read("index.html", out));
  assert.equal(icons.length, 3);
  for (const icon of [...icons, { src, sizes: "180x180" }]) {
    const data = fs.readFileSync(path.join(out, icon.src));
    assert.equal(data.toString("latin1", 1, 4), "PNG", icon.src);
    assert.equal(`${data.readUInt32BE(16)}x${data.readUInt32BE(20)}`, icon.sizes, icon.src);
  }
});

test("the content digest is the app's and not the commit's", (t) => {
  const root = repository(t), first = site(root), { content } = first.info;
  assert.match(content, /^[0-9a-f]{64}$/);
  assert.equal(site(root, "fedcba9876".repeat(4)).info.content, content);
  // As the deployment reads it off the site (browser-pages.yml).
  assert.ok(read("build-info.json", first.out).split("\n").includes(`  "content": "${content}",`));
});

test("a checkout with other line ends builds the same site", (t) => {
  const [unix, windows] = ["\n", "\r\n"].map((end) => {
    const root = repository(t);
    for (const file of everyFile(root).filter((name) => !/\.(png|wasm)$|^node_modules/.test(name)))
      fs.writeFileSync(path.join(root, file), read(file, root).replaceAll("\n", end));
    const { out } = site(root);
    return ["assets.json", "build-info.json"].map((file) => fs.readFileSync(path.join(out, file), "utf8"));
  });
  assert.deepEqual(windows, unix);
});

test("a text that is not UTF-8 stops the build", (t) => {
  const root = repository(t);
  fs.appendFileSync(path.join(root, "web/style.css"), Buffer.from([0xe9]));
  assert.throws(() => site(root), /not valid for encoding utf-8/);
});

test("the content digest is that of every file but the two that are written after it", (t) => {
  const root = repository(t), { out, info } = site(root);
  for (const name of ["build-info.json", "assets.json"]) fs.rmSync(path.join(out, name));
  assert.equal(script(root).contentDigest(out, ID), info.content);
});

test("every file counts in the content digest, by its path and by each of its bytes", (t) => {
  const { contentDigest } = script(repository(t)), out = folder(t), digest = () => contentDigest(out, ID);
  // One of each kind there is in a site, none of them text: read as text, FE and FF would be the same unknown letter.
  const bytes = (text) => Buffer.from(text, "latin1");
  const names = [".nojekyll", "LICENSE.txt", "app.js", "favicon.svg", "icons/icon.png", "index.html", "licenses/blood-LICENSE",
    "manifest.webmanifest", `solver.${ID}.wasm`, "style.css", "sw.js", `vendor/${ID}/tessdata/eng.traineddata.gz`];
  for (const name of names) write(path.join(out, name), bytes("\x00\xff"));
  const first = digest();
  for (const name of names) {
    const file = path.join(out, name), data = fs.readFileSync(file);
    const changes = {
      longer: () => fs.appendFileSync(file, "x"),
      changed: () => fs.writeFileSync(file, bytes("\x00\xfe")),
      gone: () => fs.rmSync(file),
      renamed: () => fs.renameSync(file, `${file}x`),
    };
    for (const [what, change] of Object.entries(changes)) {
      change();
      assert.notEqual(digest(), first, `${name} ${what}`);
      fs.rmSync(`${file}x`, { force: true });
      fs.writeFileSync(file, data);
    }
  }
  // A letter that goes from the end of a name to the start of its file is a change too.
  fs.rmSync(path.join(out, "app.js"));
  write(path.join(out, "app.j"), bytes("s\x00\xff"));
  assert.notEqual(digest(), first);
});

test("a change of the build script changes the content digest", (t) => {
  // It alone decides what assets.json, written after the digest, tells the app to keep offline: a repaired list must be
  // published.
  const [before, after] = ["", "// changed\n"].map((change) => {
    const root = repository(t);
    fs.appendFileSync(path.join(root, "scripts/build_web.cjs"), change);
    return site(root).info.content;
  });
  assert.notEqual(before, after);
});

test("the site brings the licence texts of every part, and its notices name each", (t) => {
  const { out, paths } = site(repository(t)), notices = read("THIRD_PARTY_NOTICES.txt", out);
  const published = paths.filter((file) => file.startsWith("licenses/"));
  // Those in third_party/licenses, every one but the one at the end of the notices, and those that the packages bring.
  assert.deepEqual(published.map((file) => read(file, out)).sort(),
    [...LICENCES.filter((file) => file !== BUNDLED).map((file) => read(`third_party/licenses/${file}`)), "LICENSE.md of tesseract.js", "LICENSE of tesseract.js-core"].sort());
  for (const name of ["blood-LICENSE", "tesseract.js-LICENSE.md", "tesseract.js-core-LICENSE", "tesseract.js-core-musl-COPYRIGHT",
    "tesseract.js-data_eng-LICENSE"]) assert.ok(published.includes(`licenses/${name}`), name);
  for (const file of [...published, ...["tesseract", "worker"].map((name) => `vendor/${ID}/tesseract/${name}.min.js.LICENSE.txt`)])
    assert.ok(paths.includes(file) && notices.includes(`\n  ${file}\n`), file);
  for (const [name, { license }] of Object.entries(PACKAGES)) assert.match(notices, new RegExp(`^${name} \\d+\\.\\d+\\.\\d+: ${license}(;|$)`, "m"));
  const [, blood] = /toolchain: "(.+)"/.exec(read("blood/package.blood"));
  assert.ok(notices.includes(`\nblood ${blood}: MIT; `), blood);
  assert.equal(read("LICENSE.txt", out), read("LICENSE"));
  // What tesseract.js bundles into its worker, each package with the words of its licence.
  const bundled = read(`third_party/licenses/${BUNDLED}`), parts = bundled.split(`${"-".repeat(72)}\n`).slice(1);
  assert.ok(notices.endsWith(`\n\n${bundled}`));
  assert.deepEqual(parts.map((part) => /^(\S+) \d+\.\d+\.\d+: (\S+)\n/.exec(part).slice(1).join(" ")), ["base64-js MIT", "bmp-js MIT", "buffer MIT", "idb-keyval Apache-2.0",
    "ieee754 BSD-3-Clause", "is-url MIT", "regenerator-runtime MIT", "wasm-feature-detect Apache-2.0", "zlibjs MIT"]);
  const words = { MIT: "Permission is hereby granted, free of charge", "Apache-2.0": "Apache License, Version 2.0", "BSD-3-Clause": "Redistributions in binary form must reproduce" };
  for (const part of parts) assert.ok(part.includes(words[/: (\S+)/.exec(part)[1]]), part);
  // libjpeg's licence wants this sentence wherever only the compiled code is given on.
  assert.ok(notices.includes("this software is based in part on the work of the Independent JPEG Group"));
});

test("the texts in third_party/licenses are the licences they say they are", () => {
  const words = {
    "blood/LICENSE": "MIT License",
    "blood/THIRD-PARTY-NOTICES": "Copyright © 2005-2020 Rich Felker",
    "blood/UNICODE-LICENSE.txt": "UNICODE LICENSE V3",
    "emscripten/emscripten-LICENSE": "Emscripten",
    "emscripten/musl-COPYRIGHT": "musl",
    "tesseract.js-core/giflib-COPYING": "Eric S. Raymond",
    "tesseract.js-core/leptonica-license.txt": "Leptonica",
    "tesseract.js-core/libjpeg-README": "based in part on the work of",
    "tesseract.js-core/libpng-LICENSE": "PNG Reference Library License",
    "tesseract.js-core/libtiff-COPYRIGHT": "Sam Leffler",
    "tesseract.js-core/libwebp-COPYING": "Google Inc",
    "tesseract.js-core/libwebp-PATENTS": "patent",
    "tesseract.js-core/openlibm-LICENSE": "OpenLibm",
    "tesseract.js-core/zlib-README": "Jean-loup Gailly",
    "tesseract.js-data-eng/LICENSE": "Apache License",
    [BUNDLED]: "Feross Aboukhadijeh",
  };
  // None is named .md: the workflows skip a change of documents alone, and would skip a change of that licence too.
  assert.deepEqual(LICENCES, Object.keys(words));
  for (const [file, word] of Object.entries(words)) {
    const text = new TextDecoder("utf-8", { fatal: true }).decode(fs.readFileSync(path.join(ROOT, "third_party/licenses", file)));
    assert.ok(text.includes(word), file);
  }
});

test("a part without its licence, two texts under one name and another set of cores stop the build", (t) => {
  const gone = (file) => fs.rmSync(file), added = (file) => fs.writeFileSync(file, "its own");
  for (const [change, file, message] of [
    [gone, "tesseract.js/LICENSE.md", /tesseract\.js brings no licence text/],
    [gone, "tesseract.js/dist/worker.min.js.LICENSE.txt", /worker\.min\.js\.LICENSE\.txt/],
    [added, "tesseract.js-core/emscripten-LICENSE", /both be published as licenses\/tesseract\.js-core-emscripten-LICENSE/],
    // The app asks for two cores of this version. Another number of them says that another version chooses otherwise.
    [gone, "tesseract.js-core/tesseract-core-simd-lstm.wasm.js", /Expected the plain and the SIMD core/],
    [added, "tesseract.js-core/tesseract-core-relaxedsimd-lstm.wasm.js", /Expected the plain and the SIMD core/],
  ]) {
    const root = repository(t);
    change(path.join(root, "node_modules", file));
    assert.throws(() => site(root), message);
  }
});

test("node_modules must hold the versions of the lock file, which the site names", (t) => {
  const root = repository(t), manifest = path.join(root, "node_modules/tesseract.js/package.json");
  const locked = JSON.parse(read("package-lock.json")).packages, { packages } = site(root).info;
  assert.deepEqual(packages.map((entry) => entry.package), Object.keys(PACKAGES));
  for (const { package: name, version, integrity } of packages)
    assert.deepEqual([version, integrity], [locked[`node_modules/${name}`].version, locked[`node_modules/${name}`].integrity], name);
  fs.writeFileSync(manifest, JSON.stringify({ version: "5.0.0", license: "Apache-2.0" }));
  assert.throws(() => site(root), /tesseract\.js in node_modules is 5\.0\.0, not \d+\.\d+\.\d+: run npm ci --ignore-scripts/);
  fs.rmSync(path.join(root, "node_modules"), { recursive: true });
  assert.throws(() => site(root), /tesseract\.js in node_modules is missing, not .*: run npm ci --ignore-scripts/);
});

test("npm's packages are pinned to one version and one SHA-512 each, run no scripts, and Dependabot watches them", () => {
  const { dependencies, devDependencies } = JSON.parse(read("package.json"));
  assert.deepEqual(Object.keys(dependencies).sort(), Object.keys(PACKAGES).sort());
  for (const [name, version] of Object.entries({ ...dependencies, ...devDependencies })) assert.match(version, /^\d+\.\d+\.\d+$/, name);
  // npm ci installs an entry without a digest unchecked.
  const { "": own, ...locked } = JSON.parse(read("package-lock.json")).packages;
  assert.ok(Object.keys(locked).length > Object.keys(PACKAGES).length);
  for (const [name, { resolved, integrity }] of Object.entries(locked)) {
    assert.match(resolved, /^https:\/\/registry\.npmjs\.org\//, name);
    assert.match(integrity, /^sha512-[A-Za-z0-9+/]{86}==$/, name);
  }
  const commands = read(".github/actions/setup-scanner/action.yml").split("\n").map((line) => line.trim())
    .filter((line) => !line.startsWith("#") && /\bnpm (ci|i|install|pack)\b/.test(line));
  assert.deepEqual(commands, ["run: npm ci --ignore-scripts"]);
  const [entry, ...others] = read(".github/dependabot.yml").split(/^  - /m).filter((text) => text.startsWith("package-ecosystem: npm\n"));
  assert.match(entry, /^    directory: "\/"$/m);
  assert.equal(others.length, 0);
});

test("no folder with sources is ever the site's, and none loses anything", (t) => {
  const root = repository(t), { replaceSite } = script(root), before = everyFile(root);
  for (const name of ["web", "third_party", ".git", "tests", "scripts", ".", "..", "web/generated"])
    assert.throws(() => replaceSite(name, () => assert.fail("built")), /In the repository only _site|must not contain the repository/, name);
  assert.deepEqual(everyFile(root), before);
});

test("a folder that the build has not made is left alone", (t) => {
  const root = repository(t), mine = path.join(root, "_site/mine.txt"), { replaceSite } = script(root);
  write(mine, "keep");
  assert.throws(() => replaceSite("_site", () => assert.fail("built")), /has not made/);
  // Nor one that comes there while it builds.
  assert.throws(() => replaceSite("../elsewhere", () => write(path.join(root, "../elsewhere/mine.txt"), "keep")), /has not made/);
  for (const file of [mine, path.join(root, "../elsewhere/mine.txt")]) assert.equal(fs.readFileSync(file, "utf8"), "keep");
});

test("a build that fails leaves the last good site, a good one replaces it, and neither leaves a folder behind", (t) => {
  const root = repository(t), { replaceSite } = script(root), page = path.join(root, "_site/index.html"), before = fs.readdirSync(root);
  const make = (text) => (out) => fs.writeFileSync(path.join(out, "index.html"), text);
  replaceSite("_site", make("old"));
  assert.throws(() => replaceSite("_site", (out) => { make("half")(out); throw Error("the build failed"); }), /the build failed/);
  assert.equal(fs.readFileSync(page, "utf8"), "old");
  // The Python script that built the site before left its mark with this line end on Windows.
  fs.writeFileSync(path.join(root, "_site/.gridpuzzle-output"), "GridPuzzle static output v1\r\n");
  replaceSite("_site", make("new"));
  assert.equal(fs.readFileSync(page, "utf8"), "new");
  // Nor does a site that cannot be put in its place, as when Windows holds a file in it open.
  const rename = fs.renameSync;
  t.mock.method(fs, "renameSync", (from, to) => { if (from.includes("-stage-")) throw Error("in use"); rename(from, to); });
  assert.throws(() => replaceSite("_site", make("newer")), /in use/);
  assert.equal(fs.readFileSync(page, "utf8"), "new");
  assert.deepEqual(fs.readdirSync(root).sort(), [...before, "_site"].sort());
});

test("a new folder outside the repository may hold the site, whatever its name", (t) => {
  // To String.replace, $& and $$ in a path are more than letters.
  const root = repository(t), { replaceSite } = script(root), out = path.join(root, "../new/$&$$/site");
  for (const text of ["old", "new"]) replaceSite(out, (stage) => fs.writeFileSync(path.join(stage, "index.html"), text));
  assert.equal(fs.readFileSync(path.join(out, "index.html"), "utf8"), "new");
  assert.deepEqual(fs.readdirSync(path.dirname(out)), ["site"]);
});

test("a link is no place for the site, and a link on the way to it does not hide where it leads", (t) => {
  const root = repository(t), { replaceSite } = script(root), beside = path.dirname(root), elsewhere = path.join(beside, "elsewhere");
  fs.mkdirSync(elsewhere);
  // On Windows a junction, which needs no privilege.
  fs.symlinkSync(elsewhere, path.join(root, "_site"), "junction");
  fs.symlinkSync(root, path.join(beside, "way"), "junction");
  assert.throws(() => replaceSite("_site", () => assert.fail("built")), /must not be a link/);
  assert.throws(() => replaceSite("../way/web/generated", () => assert.fail("built")), /In the repository only _site/);
  assert.deepEqual(fs.readdirSync(elsewhere), []);
});
