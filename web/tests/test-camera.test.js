/* The test camera's care for WebKit's player (scripts/harness.cjs,
   installKeepPlaying()) on a stand-in for the page. The stall itself needs WebKit
   on Linux: web/TESTING.md, "The test camera's stall", has the measurements.
   harness-engines.test.js has what engines() makes of its count. */
import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { runInNewContext } from "node:vm";
const { installKeepPlaying, PLAYER_REVIVED } = createRequire(import.meta.url)("../../scripts/harness.cjs");

function page({ frames = 1, ...video } = {}) {
  const stream = {}, done = [], told = [];
  let source = stream;
  const player = { paused: false, readyState: 4, frames, ...video, play: async () => done.push("play"),
    getVideoPlaybackQuality: () => ({ totalVideoFrames: player.frames }),
    get srcObject() { return source; }, set srcObject(value) { done.push(value === null ? "detach" : value === stream ? "attach" : "other"); source = value; } };
  const window = {};
  // As Playwright runs it: the function's own text, in the page.
  runInNewContext(`(${installKeepPlaying})(revived)`, { window, revived: PLAYER_REVIVED, console: { info: (text) => told.push(text) },
    document: { getElementById: (id) => id === "video" ? player : null } });
  return { player, stream, done, told, paint(times, ...given) { for (let i = 0; i < times; i++) window.__keepPlaying(given.length ? given[0] : stream); } };
}
const AGAIN = ["detach", "attach", "play"];

for (const frames of [0, 1]) test(`a player that stands at ${frames} frames while the camera paints gets its stream again`, () => {
  const h = page({ frames });
  h.paint(1); // The first call for a stream only takes note of it.
  h.paint(7); assert.deepEqual(h.done, [], "it may only be slow to start");
  h.paint(1); assert.deepEqual(h.done, AGAIN); assert.deepEqual(h.told, [PLAYER_REVIVED]);
  h.paint(7); assert.equal(h.told.length, 1, "the new player has its time too");
  h.paint(1); assert.deepEqual(h.done, [...AGAIN, ...AGAIN], "and is started again where it stands as well");
  h.player.frames = 2; h.paint(100); assert.equal(h.told.length, 2, "one that shows a second frame runs on");
});

test("a restart cut short as its player starts, by a camera closed then, is no error of the page's", async () => {
  const h = page({ readyState: 3 }); h.player.play = () => Promise.reject(new DOMException("closed", "AbortError"));
  h.paint(9); assert.deepEqual(h.told, [PLAYER_REVIVED]);
  await new Promise((resolve) => setTimeout(resolve, 0)); // A rejection nothing handles fails the test here.
});

test("no player is touched that runs, or that the page itself holds still", () => {
  for (const video of [{ frames: 2 }, { paused: true }, { readyState: 1 }]) {
    const h = page(video); h.paint(50); assert.deepEqual([h.done, h.told], [[], []], JSON.stringify(video));
  }
  const other = page(); other.paint(50, {}); other.paint(50, undefined); other.paint(50, null);
  assert.deepEqual(other.done, [], "a player on another stream, or a camera that is not open");
});

test("the frames are counted from when the player stands: a pause and a new stream start the count again", () => {
  const h = page(); h.paint(8); h.player.paused = true; h.paint(1); h.player.paused = false;
  h.paint(7); assert.deepEqual(h.done, []); h.paint(1); assert.deepEqual(h.done, AGAIN);
  const next = page(); next.paint(8); next.paint(1, {}); next.paint(8); assert.deepEqual(next.done, []);
  next.paint(1); assert.deepEqual(next.done, AGAIN);
});
