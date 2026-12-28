// Brings `node` onto the screen: to the top of it, or with "nearest" only as far
// as it takes to see it. The page glides there, and jumps for people who asked
// their system for less motion; without `glide` it always jumps.
export function intoView(node, block = "start", glide = true) {
  const still = !glide || globalThis.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
  node.scrollIntoView({ block, behavior: still ? "auto" : "smooth" });
  sent++;
}
let sent = 0; // how often the page was sent somewhere, for the next one
// Keeps `node` where it is on the screen while the lines above it change, for a
// finger that is about to tap it again: not every Safari does so by itself. To be
// called before the change, and what it returns after it. Where the page was sent
// somewhere meanwhile, it goes there. (Safari scrolls by whole pixels only: with
// the fractions of a line it would creep.)
export function holdStill(node) {
  const place = () => Math.round(node.getBoundingClientRect().top), from = place(), before = sent;
  return () => {
    const moved = place() - from;
    if (moved && sent === before) scrollBy(0, moved);
  };
}
