import test from "node:test";
import assert from "node:assert/strict";
import { ignoreDoubleTaps } from "../double-tap.js";

// What a tap can meet, as far as the module asks: a control, or nothing.
const node = (id, { cell, control } = {}) => {
  const made = { id, dataset: cell === undefined ? {} : { cell }, control, closest: () => made };
  return made;
};
const NOTHING = { closest: () => null }, ADJUST = node("show-crop"), READ = node("read-photo");
function page(t) {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const clock = { ms: 1000 }, heard = {}, root = { addEventListener(type, run, capture) { assert.equal(capture, true, "before the control's own"); heard[type] = run; } };
  ignoreDoubleTaps(root, () => clock.ms);
  // Whether the control gets the click; `work`: how long its answer takes, and
  // `busy` that it still goes on.
  const click = (target, { x = 100, y = 100, detail = 1, work = 0, busy = false } = {}) => {
    let passed = true;
    heard.click({ target, clientX: x, clientY: y, detail, preventDefault() { passed = false; }, stopImmediatePropagation() { passed = false; } });
    clock.ms += work; if (!busy) t.mock.timers.tick(0);
    return passed;
  };
  const press = (target, { x = 100, y = 100 } = {}) => {
    let kept = false; heard.mousedown({ target, clientX: x, clientY: y, detail: 1, preventDefault() { kept = true; } }); return kept;
  };
  // Whether a control that listens to the pointer hears of it.
  const down = (target, { x = 100, y = 100 } = {}) => {
    let passed = true; heard.pointerdown({ target, clientX: x, clientY: y, detail: 0, stopImmediatePropagation() { passed = false; } }); return passed;
  };
  return { clock, click, press, down };
}
test("the second tap of a double tap does not press what the first one put under the finger", (t) => {
  const { clock, click, press } = page(t);
  assert.equal(click(ADJUST), true);
  clock.ms += 200; assert.equal(press(READ), true, "the focus stays"); assert.equal(click(READ, { x: 110, y: 92 }), false);
  clock.ms += 140; assert.equal(click(READ), false, "nor a third");
  clock.ms += 20; assert.equal(press(READ), false); assert.equal(click(READ), true, "a later tap counts");
});
test("nor does it take hold of the photograph", (t) => {
  const { clock, click, down } = page(t), picture = NOTHING;
  click(node("rotate-photo")); clock.ms += 200; assert.equal(down(picture), false); assert.equal(down(picture, { x: 150 }), true, "elsewhere");
  clock.ms += 160; assert.equal(down(picture), true, "a later one does");
});
test("the time runs from the end of the first tap's work, on a slow phone too", (t) => {
  const { clock, click } = page(t);
  click(ADJUST, { work: 900 }); clock.ms += 300; assert.equal(click(READ), false);
  clock.ms += 60; assert.equal(click(READ), true);
  // A tap made while the first one was still at work comes right after it.
  clock.ms += 1000; click(ADJUST, { work: 900, busy: true }); assert.equal(click(READ), false);
});
test("a click of the app's own between the two does not begin anew", (t) => {
  const { clock, click } = page(t);
  click(ADJUST); clock.ms += 10; assert.equal(click(READ, { x: 0, y: 0, detail: 0 }), true);
  clock.ms += 100; assert.equal(click(READ), false);
});
test("every other tap counts at once", (t) => {
  const { clock, click } = page(t), pairs = [
    ["the same control again, though drawn anew", node("undo"), node("undo"), {}],
    ["a control further away", ADJUST, READ, { x: 141 }],
    ["a key, or the app's own click", ADJUST, READ, { detail: 0 }],
    ["two cells of the board", node("", { cell: "3" }), node("", { cell: "4" }), {}],
    ["after a tap that met nothing", NOTHING, READ, {}],
    ["a label and its own box", node("", { control: node("freeze-wait") }), node("freeze-wait"), {}],
  ];
  for (const [what, one, two, where] of pairs) {
    clock.ms += 1000; assert.equal(click(one), true, what); clock.ms += 100; assert.equal(click(two, where), true, what);
  }
});
test("a cell of the board and a button of the window it opens are two things", (t) => {
  const { clock, click } = page(t);
  click(node("", { cell: "3" })); clock.ms += 100; assert.equal(click(node("save-next")), false);
  clock.ms += 1000; click(node("save-next")); clock.ms += 100; assert.equal(click(node("", { cell: "3" })), false);
});
