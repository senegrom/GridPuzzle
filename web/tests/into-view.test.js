import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { intoView, holdStill } from "../into-view.js";

test("the page glides to an answer, and jumps for people who asked for less motion", (t) => {
  const before = Object.getOwnPropertyDescriptor(globalThis, "matchMedia"), asked = [];
  t.after(() => { if (before) Object.defineProperty(globalThis, "matchMedia", before); else delete globalThis.matchMedia; });
  const node = { scrollIntoView(options) { asked.push(options); } };
  for (const less of [false, true]) {
    globalThis.matchMedia = (query) => ({ matches: query === "(prefers-reduced-motion: reduce)" && less });
    intoView(node); intoView(node, "nearest"); intoView(node, "start", false);
  }
  assert.deepEqual(asked, [{ block: "start", behavior: "smooth" }, { block: "nearest", behavior: "smooth" }, { block: "start", behavior: "auto" },
    { block: "start", behavior: "auto" }, { block: "nearest", behavior: "auto" }, { block: "start", behavior: "auto" }]);
});

// A Safari without scroll anchoring moves what stands below a message that grows.
test("a node stays where it is on the screen while the lines above it change, unless the page is sent somewhere meanwhile", (t) => {
  const before = Object.getOwnPropertyDescriptor(globalThis, "scrollBy"), asked = [];
  t.after(() => { if (before) Object.defineProperty(globalThis, "scrollBy", before); else delete globalThis.scrollBy; });
  let top = 300;
  globalThis.scrollBy = (x, y) => { asked.push([x, y]); top -= Math.trunc(y); }; // Safari's
  const node = { getBoundingClientRect: () => ({ top }), scrollIntoView() {} };
  const after = (lines) => { const letGo = holdStill(node); top += lines; letGo(); return top; };
  assert.deepEqual([after(18), after(-37)], [300, 300]);
  after(0); assert.deepEqual(asked, [[0, 18], [0, -37]], "nothing moved: no scroll, which would end one under way");
  // Lines of 18.48 px: one more, two more, three fewer, for as many cages as a puzzle has.
  for (let cage = 0; cage < 30; cage++) for (const lines of [18.48, 36.96, -55.44]) assert.ok(Math.abs(after(lines) - 300) <= 0.5, `cage ${cage}: ${top}`);
  const n = asked.length, letGo = holdStill(node); top += 18; intoView(node); letGo(); assert.equal(asked.length, n, "the message of an error comes into view");
});

test("no other module scrolls the page, so that less motion holds everywhere", () => {
  const web = new URL("../", import.meta.url);
  const modules = readdirSync(web).filter((name) => name.endsWith(".js") && name !== "into-view.js");
  assert.ok(modules.includes("app.js") && modules.includes("photo-flow.js"));
  assert.deepEqual(modules.filter((name) => /scrollIntoView|scrollTo\(|scrollBy\(/.test(readFileSync(new URL(name, web), "utf8"))), []);
});
