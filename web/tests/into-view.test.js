import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { intoView } from "../into-view.js";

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

test("no other module scrolls the page, so that less motion holds everywhere", () => {
  const web = new URL("../", import.meta.url);
  const modules = readdirSync(web).filter((name) => name.endsWith(".js") && name !== "into-view.js");
  assert.ok(modules.includes("app.js") && modules.includes("photo-flow.js"));
  assert.deepEqual(modules.filter((name) => /scrollIntoView|scrollTo\(|scrollBy\(/.test(readFileSync(new URL(name, web), "utf8"))), []);
});
