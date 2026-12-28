/* Builds the phone app, a static site that needs nothing from elsewhere, into
   _site or into a new folder outside the repository:

     npm ci --ignore-scripts
     node scripts/build_web.cjs [--output DIR]

   npm ci fetches the packages that package-lock.json names, checks each
   against its SHA-512 there and puts them into node_modules. */
const { execFileSync } = require("node:child_process");
const { createHash } = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { parseArgs } = require("node:util");

const ROOT = path.dirname(__dirname);

// The app's solver, built from the sources beside it, which also say with
// which version of Blood.
const SOLVER = "blood/solver.wasm", SOLVER_PACKAGE = "blood/package.blood";
const LICENCES = "third_party/licenses";

/* The files and folders of the repository that the site is made of, beside
   this script. The workflows that test and publish it start on a change of
   any of them, which a test checks. */
const INPUTS = ["package.json", "package-lock.json", "web", SOLVER, SOLVER_PACKAGE, "LICENSE", LICENCES];

// What of the site comes from npm, in the order of the notices file.
const PACKAGES = ["tesseract.js", "tesseract.js-core", "@tesseract.js-data/eng"];

/* What the notices need beyond that: the texts in third_party/licenses to add
   to those a package brings, and what to say beside its licence. The English
   model's package brings no text. The Tesseract cores contain C libraries and
   the Emscripten runtime with musl libc, and the solver contains the runtime
   and library code of Blood, the language it is written in. The README beside
   the texts tells where each comes from. */
const TEXTS = {
  "blood": ["blood/LICENSE", "blood/THIRD-PARTY-NOTICES", "blood/UNICODE-LICENSE.txt"],
  "tesseract.js-core": [
    "tesseract.js-core/leptonica-license.txt", "tesseract.js-core/libjpeg-README", "tesseract.js-core/libpng-LICENSE",
    "tesseract.js-core/libtiff-COPYRIGHT", "tesseract.js-core/giflib-COPYING", "tesseract.js-core/libwebp-COPYING",
    "tesseract.js-core/libwebp-PATENTS", "tesseract.js-core/openlibm-LICENSE", "tesseract.js-core/zlib-README",
    "emscripten/emscripten-LICENSE", "emscripten/musl-COPYRIGHT",
  ],
  "@tesseract.js-data/eng": ["tesseract.js-data-eng/LICENSE"],
};
const NOTES = {
  "blood": "the solver contains its runtime and standard library code",
  "tesseract.js": "its worker contains the code of nine more packages, whose licences are at the end of this file",
  "tesseract.js-core": "its WebAssembly core contains Tesseract, Leptonica, libjpeg, libpng, libtiff, giflib, libwebp, "
    + "zlib, openlibm and the Emscripten runtime with musl libc; "
    + "this software is based in part on the work of the Independent JPEG Group",
  "@tesseract.js-data/eng": "the model data it redistributes (naptha/tessdata, from tesseract-ocr/tessdata_best) is Apache-2.0",
};

/* Those nine. Their licences end the notices, which every update brings with it:
   as new files under licenses/ they would be missing from the offline download
   of everybody who has made one. */
const BUNDLED = `${LICENCES}/tesseract.js/bundled-packages.txt`;

// In every site: the mark that this script made the folder and may replace it.
const MARKER = ".gridpuzzle-output", MADE_HERE = "GridPuzzle static output v1\n";

const json = (file) => JSON.parse(fs.readFileSync(file, "utf8"));
// A text of the repository. Its lines end in LF whatever the checkout made of
// them, so that every system builds the same site. One that is not UTF-8 stops
// the build instead of losing letters.
const utf8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
const text = (file) => utf8.decode(fs.readFileSync(file)).replaceAll("\r\n", "\n");

function write(file, content) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
}

/* Every file under `folder` by its path with slashes, sorted by the names on
   the way to it, so that the files of a folder stand together. */
function filesOf(folder) {
  const names = (file) => file.replaceAll("/", "\0");
  return fs.readdirSync(folder, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile())
    .map((entry) => path.relative(folder, path.join(entry.parentPath, entry.name)).replaceAll(path.sep, "/"))
    .sort((a, b) => (names(a) < names(b) ? -1 : 1));
}

/* The app's own files. A file that changes with the build has the build's id
   in its name, so the id goes in wherever the app names one. */
function writeWebSources(out, id) {
  for (const name of fs.readdirSync(path.join(ROOT, "web"))) {
    if (!/\.(html|css|js|svg|webmanifest)$/.test(name)) continue;
    let source = text(path.join(ROOT, "web", name)).replaceAll("__BUILD_ID__", id).replaceAll("./vendor/", `./vendor/${id}/`);
    if (name.endsWith(".js")) source = source.replaceAll("./solver-worker.js", `./solver-worker.${id}.js`);
    // Under no other name, so that the app always starts its own build's worker.
    if (name === "solver-worker.js") write(path.join(out, `solver-worker.${id}.js`), source.replaceAll("solver.wasm", `solver.${id}.wasm`));
    else write(path.join(out, name), source);
  }
}

/* What the site is, whichever commit it was built from: SHA-256 over this
   script and every file's path and bytes, with the build's id taken out of
   both. The deployment publishes only a site whose digest is not that of the
   published one (browser-pages.yml), so every file counts, sw.js too, which
   the list of assets leaves out. This script counts because it alone decides
   what the two files written later say: assets.json lists what the app keeps
   offline. */
function contentDigest(out, id) {
  const files = new Map(filesOf(out).filter((file) => file !== MARKER).map((file) => [file.replaceAll(id, "BUILD"), file]));
  const digest = createHash("sha256").update(text(__filename));
  for (const name of [...files.keys()].sort()) {
    // Latin-1 has a character for every byte: the id goes, all else stays.
    const content = fs.readFileSync(path.join(out, files.get(name)), "latin1").replaceAll(id, "BUILD");
    for (const part of [Buffer.from(name), Buffer.from(content, "latin1")]) {
      const length = Buffer.alloc(8);
      length.writeBigUInt64BE(BigInt(part.length));
      digest.update(length).update(part);
    }
  }
  return digest.digest("hex");
}

/* Builds the site of `commit` in the folder `out`. Returns the list of what
   the app keeps offline. */
function build(out, commit) {
  const id = commit.slice(0, 12), vendor = `vendor/${id}`;
  const inSite = (file) => path.join(out, file), inPackage = (name, file = "") => path.join(ROOT, "node_modules", name, file);
  const copy = (from, file) => write(inSite(file), fs.readFileSync(from));

  const locked = json(path.join(ROOT, "package-lock.json")).packages;
  const packages = PACKAGES.map((name) => {
    const { version, integrity } = locked[`node_modules/${name}`];
    const manifest = inPackage(name, "package.json"), found = fs.existsSync(manifest) ? json(manifest).version : "missing";
    if (found !== version) throw Error(`${name} in node_modules is ${found}, not ${version}: run npm ci --ignore-scripts`);
    return { package: name, version, integrity };
  });

  writeWebSources(out, id);
  write(inSite(".nojekyll"), "");
  for (const icon of fs.readdirSync(path.join(ROOT, "web/icons"))) copy(path.join(ROOT, "web/icons", icon), `icons/${icon}`);
  copy(path.join(ROOT, SOLVER), `solver.${id}.wasm`);
  // Each bundle's header names the notice beside it, which names some of the
  // code in the bundle, without the texts of its licences (BUNDLED has those).
  const bundles = ["tesseract.min.js", "worker.min.js"], bundleNotices = bundles.map((file) => `${file}.LICENSE.txt`);
  for (const file of [...bundles, ...bundleNotices]) copy(inPackage("tesseract.js", `dist/${file}`), `${vendor}/tesseract/${file}`);
  // The app reads with the neural network alone, so its worker asks for one of
  // these two and never for the cores that have the older engine as well. Each
  // has its WebAssembly inside; the .wasm files beside them would only make the
  // offline download 5.5 MiB larger. web/sw.js keeps the one of the two that
  // this version's worker takes on the device: look there too when the version
  // changes.
  const cores = fs.readdirSync(inPackage("tesseract.js-core")).filter((file) => file.endsWith("lstm.wasm.js"));
  if (cores.length !== 2) throw Error(`Expected the plain and the SIMD core in tesseract.js-core: ${cores}`);
  for (const file of cores) copy(inPackage("tesseract.js-core", file), `${vendor}/tesseract-core/${file}`);
  copy(inPackage("@tesseract.js-data/eng", "4.0.0_best_int/eng.traineddata.gz"), `${vendor}/tessdata/eng.traineddata.gz`);

  write(inSite("LICENSE.txt"), text(path.join(ROOT, "LICENSE")));
  const lines = [
    "GridPuzzle is AGPL-3.0-only. Source: https://github.com/senegrom/GridPuzzle",
    "Its browser dependencies are self-hosted and version-pinned, and keep their own licences.",
    "",
  ];
  const published = new Set();
  // Publishes the licence texts of `name` and names them in the notices. `own`
  // are those that its package brings.
  const addNotice = (name, { version, license }, own = []) => {
    const texts = [
      ...own.map((file) => [file, fs.readFileSync(inPackage(name, file))]),
      ...(TEXTS[name] ?? []).map((file) => [path.basename(file), text(path.join(ROOT, LICENCES, file))]),
    ];
    if (!texts.length) throw Error(`${name} brings no licence text, and ${LICENCES} has none for it`);
    lines.push(`${name} ${version}: ${license}${NOTES[name] ? `; ${NOTES[name]}` : ""}`);
    for (const [file, content] of texts) {
      const target = `licenses/${name.replaceAll("@", "").replaceAll("/", "_")}-${file}`;
      if (published.has(target)) throw Error(`Two licence texts would both be published as ${target}`);
      published.add(target);
      write(inSite(target), content);
      lines.push(`  ${target}`);
    }
  };
  addNotice("blood", { version: /toolchain: "(.+)"/.exec(text(path.join(ROOT, SOLVER_PACKAGE)))[1], license: "MIT" });
  for (const name of PACKAGES) {
    const own = fs.readdirSync(inPackage(name)).filter((file) => file.includes("LICENSE")).sort();
    addNotice(name, json(inPackage(name, "package.json")), own);
    if (name === "tesseract.js") lines.push(...bundleNotices.map((file) => `  ${vendor}/tesseract/${file}`));
  }
  write(inSite("THIRD_PARTY_NOTICES.txt"), `${lines.join("\n")}\n\n${JSON.stringify(packages, null, 2)}\n\n${text(path.join(ROOT, BUNDLED))}`);

  // Of every file above; the two below name the commit or list the files.
  const content = contentDigest(out, id);
  write(inSite("build-info.json"), `${JSON.stringify({ commit, build: id, content, packages }, null, 2)}\n`);
  const assets = filesOf(out).filter((file) => !["sw.js", ".nojekyll", MARKER].includes(file)).map((file) => {
    const data = fs.readFileSync(inSite(file));
    return { path: file, bytes: data.length, sha256: createHash("sha256").update(data).digest("hex") };
  });
  write(inSite("assets.json"), `${JSON.stringify({ build: id, assets })}\n`);
  return assets;
}

// `folder` without a link on the way to it, also where it does not exist yet.
function real(folder) {
  const parent = path.dirname(folder);
  return fs.existsSync(folder) || parent === folder ? fs.realpathSync(folder) : path.join(real(parent), path.basename(folder));
}

/* The folder for `output`, a path from the repository's root: never one with
   sources in it, a link, or a folder that this script has not made. */
function destination(output) {
  const wanted = path.resolve(ROOT, output), root = real(ROOT), out = real(wanted);
  const holds = (folder, inner) => {
    const way = path.relative(folder, inner);
    return way.split(path.sep)[0] !== ".." && !path.isAbsolute(way);
  };
  if (fs.lstatSync(wanted, { throwIfNoEntry: false })?.isSymbolicLink()) throw Error("The site's folder must not be a link");
  if (holds(out, root)) throw Error("The site's folder must not contain the repository");
  if (holds(root, out) && out !== path.join(root, "_site"))
    throw Error("In the repository only _site may hold the site; choose a new folder outside it");
  const marker = path.join(out, MARKER);
  if (fs.existsSync(out) && !(fs.lstatSync(marker, { throwIfNoEntry: false })?.isFile() && text(marker) === MADE_HERE))
    throw Error(`This script has not made ${out}; move it aside and try again`);
  return out;
}

/* Has `make` build in a new folder beside `output` and swaps the two at the
   end: a build that fails leaves the last good site as it is. */
function replaceSite(output, make) {
  const out = destination(output), beside = path.join(path.dirname(out), `.${path.basename(out)}-`);
  fs.mkdirSync(path.dirname(out), { recursive: true });
  // mkdtemp ends the name with six characters of its own, and the last site waits under the same six.
  const stage = fs.mkdtempSync(`${beside}stage-`), previous = `${beside}backup-${stage.slice(-6)}`;
  try {
    write(path.join(stage, MARKER), MADE_HERE);
    make(stage);
    // Again: another folder may have come there in the meantime.
    destination(output);
    if (fs.existsSync(out)) fs.renameSync(out, previous);
    try { fs.renameSync(stage, out); } catch (error) {
      if (fs.existsSync(previous)) fs.renameSync(previous, out);
      throw error;
    }
    fs.rmSync(previous, { recursive: true, force: true });
  } finally { fs.rmSync(stage, { recursive: true, force: true }); }
}

if (require.main === module) {
  const { output } = parseArgs({ options: { output: { type: "string", default: "_site" } } }).values;
  const commit = execFileSync("git", ["rev-parse", "HEAD"], { cwd: ROOT, encoding: "utf8" }).trim();
  replaceSite(output, (out) => {
    const assets = build(out, commit), bytes = assets.reduce((sum, asset) => sum + asset.bytes, 0);
    console.log(`Built ${commit.slice(0, 12)}: ${assets.length} offline assets, ${(bytes / 2 ** 20).toFixed(1)} MiB`);
  });
}

module.exports = { INPUTS, build, contentDigest, replaceSite };
