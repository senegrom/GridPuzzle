/* Fetches the twelve external test pictures and writes them, each with its
   corners and digits, to live-fixtures/fixtures.json, which the suites
   external_replay and live_motion read:

     node scripts/fetch_live_fixtures.cjs

   They are other people's, so they stay out of the repository.
   ground-truth.json names the revision of the dataset they come from and the
   SHA-256 of each, and has its corners and digits. A picture with another
   SHA-256 is refused, so no change of the dataset can change what the suites
   see.
   live-fixtures/source/ keeps what was downloaded, and a later run takes a
   picture from there if it is still the right one. CI restores that folder
   from its cache, so a run needs the dataset's host only where the cache has
   none. */
const { createHash } = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.dirname(__dirname);
const TRUTH = path.join(ROOT, "Examples/BrowserScanner/External/ground-truth.json");
const OUT = path.join(ROOT, "live-fixtures");

const LARGEST = 6 * 1024 * 1024;
// A deployment without a cache downloads all twelve, so a short outage or a
// rate limit at the host must not fail it. Times are in seconds.
const TRIES = 4, FIRST_PAUSE = 2, LONGEST_PAUSE = 30, TIME_LIMIT = 45;

const rest = (seconds) => new Promise((resolve) => setTimeout(resolve, seconds * 1000));

/* One try to get the bytes at `url`. Its error is `final` where another try
   would end alike: a file that is missing or forbidden at a fixed revision
   stays so. `after` is how long the host asks to be left alone. */
async function get(url) {
  const late = new AbortController();
  const timer = setTimeout(() => late.abort(Error(`not done after ${TIME_LIMIT} s`)), TIME_LIMIT * 1000);
  try {
    const response = await fetch(url, { signal: late.signal, headers: { "user-agent": "GridPuzzle-regression-tests/1" } });
    const { status } = response;
    if (!response.ok) {
      await response.body?.cancel();
      const final = status !== 408 && status !== 429 && status < 500;
      throw Object.assign(Error(`HTTP ${status}`), { final, after: Number(response.headers.get("retry-after")) || 0 });
    }
    const parts = [];
    let size = 0;
    for await (const part of response.body) {
      size += part.length;
      if (size > LARGEST) throw Object.assign(Error(`more than ${LARGEST} bytes`), { final: true });
      parts.push(part);
    }
    return Buffer.concat(parts);
  } finally { clearTimeout(timer); }
}

/* The bytes at `url`, with more tries after pauses that double, or that last
   as long as the host asks. */
async function download(url, pause = rest) {
  for (let left = TRIES - 1, seconds = FIRST_PAUSE; ; left--, seconds *= 2) {
    try { return await get(url); } catch (error) {
      // fetch() itself says "fetch failed", and its cause says why.
      const why = `${url}: ${error.cause?.message || error.cause?.code || error.message}`;
      if (error.final || !left) throw Error(why, { cause: error });
      const wait = Math.min(Math.max(seconds, error.after ?? 0), LONGEST_PAUSE);
      console.error(`${why}; trying again in ${wait} s`);
      await pause(wait);
    }
  }
}

async function run() {
  const truth = JSON.parse(fs.readFileSync(TRUTH, "utf8"));
  const sha256 = (data) => createHash("sha256").update(data).digest("hex");
  let downloaded = 0;
  for (const fixture of truth.fixtures) {
    const stored = path.join(OUT, "source", fixture.name);
    let data = fs.existsSync(stored) ? fs.readFileSync(stored) : null;
    if (!data || sha256(data) !== fixture.sha256) {
      data = await download(`${truth.source}/resolve/${truth.revision}/data/test/${fixture.name}`);
      if (sha256(data) !== fixture.sha256) throw Error(`${fixture.name} has SHA-256 ${sha256(data)}, not ${fixture.sha256}`);
      fs.mkdirSync(path.dirname(stored), { recursive: true });
      fs.writeFileSync(stored, data);
      downloaded++;
    }
    fixture.data = `data:image/webp;base64,${data.toString("base64")}`;
  }
  fs.writeFileSync(path.join(OUT, "fixtures.json"), JSON.stringify(truth));
  console.log(`${truth.fixtures.length} external pictures from ${truth.source}, ${downloaded} of them downloaded now`);
}

if (require.main === module) run().catch((error) => { console.error(error); process.exitCode = 1; });

module.exports = { download, run };
