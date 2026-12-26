// Brings `node` onto the screen: to the top of it, or with "nearest" only as far
// as it takes to see it. The page glides there, and jumps for people who asked
// their system for less motion.
export function intoView(node, block = "start") {
  const still = globalThis.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
  node.scrollIntoView({ block, behavior: still ? "auto" : "smooth" });
}
