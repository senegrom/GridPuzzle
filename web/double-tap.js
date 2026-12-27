// The second tap of a double tap is meant for what the first one met. Where the
// first put another control under the finger (a window that opened or closed,
// one bar in the place of another), the second must not press that one: "Read
// puzzle" stands where "Adjust scan" was, and a Read replaces a game, or the
// clues corrected by hand. Keys do not count, nor two cells of the board, which
// people do tap one right after the other.
const SOON = 350, NEAR = 40; // milliseconds from the end of the first tap's work; CSS pixels
// A control by its id, since a redrawn one is another node; a label stands for
// its own. Undefined where a tap meets none.
function met(target) {
  const node = target.closest("button, a, summary, label, input, select, textarea, [data-cell]"),
    control = node?.control ?? node ?? undefined;
  return control?.dataset.cell === undefined ? control?.id || control : "cell";
}
export function ignoreDoubleTaps(root, now = () => performance.now()) {
  let first = null;
  const second = (e) => first?.met !== undefined && now() - first.done < SOON &&
    Math.hypot(e.clientX - first.x, e.clientY - first.y) < NEAR && met(e.target) !== first.met;
  // The focus stays where the first tap put it, and with it an iPhone's keyboard.
  root.addEventListener("mousedown", (e) => { if (e.detail && second(e)) e.preventDefault(); }, true);
  // Nor does it take a corner of the photograph, which Rotate has put under it.
  root.addEventListener("pointerdown", (e) => { if (second(e)) e.stopImmediatePropagation(); }, true);
  root.addEventListener("click", (e) => {
    if (!e.detail) return;
    if (second(e)) {
      e.preventDefault();
      e.stopImmediatePropagation();
      return;
    }
    const tap = first = { met: met(e.target), x: e.clientX, y: e.clientY, done: Infinity };
    setTimeout(() => { tap.done = now(); });
  }, true);
}
