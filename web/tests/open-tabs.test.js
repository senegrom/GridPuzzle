// Two tabs of the app over one stored session (open-tabs.js), with the real
// session and Undo and stand-ins for the browser's two stores. The page around
// them has its tests in play-actions.test.js, two real tabs theirs in
// open_tabs_regressions.cjs.
import test from "node:test";
import assert from "node:assert/strict";
import { createTabs, TAB_NEWS } from "../open-tabs.js";
import { rememberEdit, prepareEdit, restoreEdit, undoEdit } from "../edit-history.js";
import { SESSION } from "../session.js";
import { demo, fitPlay, makePuzzle } from "../model.js";

function store() {
  const map = new Map();
  return { full: false, text(key) { return map.get(key) ?? null; }, get(key) { return JSON.parse(this.text(key)); },
    set(key, value) { if (this.full) return false; map.set(key, JSON.stringify(value)); return true; } };
}
// A tab over `shared`, as app.js drives it: every change looks first, and so does
// a tab that comes into view. `again` is the tab loaded anew.
function tab(shared, own = store()) {
  const state = { board: null, puzzle: makePuzzle(), layout: null, uncertain: new Set(), blackReadings: [], cageUncertain: new Set(), needsReview: false,
    confirmed: null, notes: [], photo: null, puzzleSource: null, selected: [], history: [], hints: new Set(), playFeedback: null };
  state.play = fitPlay(state.puzzle, []);
  const tabs = createTabs({ state, shared, own }), news = tabs.open();
  const change = (edit) => { const told = tabs.look(); rememberEdit(state); edit(state); tabs.save(); return told; };
  return { state, own, news, look: tabs.look, save: tabs.save, change, again: () => tab(shared, own),
    puzzle: (puzzle) => change(() => { state.board = null; state.puzzle = puzzle; state.play = fitPlay(puzzle, []); state.hints = new Set(); }),
    answer: (...cells) => cells.map((cell) => change(() => { state.play[cell] = 1; }))[0],
    clue: (cell, value) => change(() => { state.puzzle = structuredClone(state.puzzle); state.puzzle.cells[cell] = value; state.uncertain.delete(cell); }),
    undo() { const told = tabs.look(); if (told) return told; const previous = undoEdit(state); restoreEdit(state, previous); tabs.save(); return previous.said ?? null; },
    answers: () => state.play.flatMap((value, cell) => (value === null ? [] : [cell])) };
}
// A Latin square, empty but for its first clue.
const latin = (clue) => { const puzzle = makePuzzle("latinsquare", 4); puzzle.cells[0] = clue; return puzzle; };
function two() {
  const shared = store(), old = tab(shared);
  old.puzzle(latin(1)); old.answer(1, 2);
  return { shared, old, fresh: tab(shared) };
}

test("an answer in the older tab goes on top of the newer tab's, and Undo shows what this tab had and comes back", () => {
  const { old, fresh, shared } = two();
  assert.deepEqual([fresh.news, fresh.answers()], [null, [1, 2]], "a new tab starts with what is stored");
  fresh.answer(3, 5, 6);
  assert.deepEqual([old.look(), old.answers()], ["taken", [1, 2, 3, 5, 6]]);
  assert.equal(old.look(), null, "told once");
  assert.deepEqual([old.undo(), old.answers()], [["This is what this tab had.", "Undo again brings the other tab’s changes back."], [1, 2]]);
  assert.deepEqual([old.undo(), old.answers()], [null, [1, 2, 3, 5, 6]], "a tap too many throws nothing away");
  assert.equal(old.again().news, null, "and there is no other board to tell of");
  old.answer(7);
  assert.deepEqual([fresh.answer(9), fresh.answers()], ["taken", [1, 2, 3, 5, 6, 7, 9]], "a change looks first");
  assert.deepEqual([old.again().answers(), shared.get(SESSION).play.filter(Boolean).length], [[1, 2, 3, 5, 6, 7, 9], 7]);
  assert.equal(old.again().news, null, "the changes that were undone for a moment are no other board, also once somebody went on");
});
test("several changes in a row from the other tab are one Undo, as long as nothing was done here", () => {
  const { old, fresh } = two();
  for (const cell of [3, 5, 6]) { fresh.answer(cell); assert.equal(old.look(), "taken"); }
  assert.equal(old.undo()?.[0], "This is what this tab had."); assert.deepEqual(old.answers(), [1, 2]);
  old.undo(); old.answer(7); fresh.answer(9); old.look();
  old.undo(); assert.deepEqual(old.answers(), [1, 2, 3, 5, 6, 7], "then what it has since");
});
test("a change is told once, also where this tab would save the same board in other words", () => {
  // Doubts ask for a review as soon as they are restored (session.js).
  const { old, fresh } = two(); fresh.change((state) => { state.uncertain = new Set([4]); });
  assert.deepEqual([old.look(), old.state.needsReview, old.look()], ["taken", true, null]);
});
test("corrected and checked clues, hints and notes come over; the photograph's own things and a typed size stay", () => {
  const { old, fresh } = two(), result = { status: "unique" };
  old.change((state) => { state.uncertain = new Set([0, 4]); state.needsReview = true; state.notes = ["Check it."]; });
  old.state.photo = {}; old.state.puzzleSource = 7; old.state.layout = { rows: "5" }; old.state.result = result; old.state.confirmed = { needsReview: true };
  const { puzzle } = old.state;
  fresh.look(); fresh.change((state) => { state.uncertain.delete(4); state.hints = new Set([1]); });
  old.look();
  assert.deepEqual([[...old.state.uncertain], [...old.state.hints], old.state.notes, old.state.needsReview], [[0], [1], ["Check it."], true]);
  assert.equal(old.state.puzzle, puzzle, "the same clues are the same puzzle, and a solver's answer to it still holds");
  assert.deepEqual([old.state.puzzleSource, old.state.layout, old.state.confirmed], [7, { rows: "5" }, { needsReview: true }]);
  fresh.clue(0, 2); old.look();
  assert.deepEqual([old.state.puzzle.cells[0], old.state.uncertain.size, old.state.confirmed], [2, 0, null]);
  assert.notEqual(old.state.puzzle, puzzle);
  old.undo(); assert.equal(old.state.puzzle.cells[0], 1, "Undo has the clue from before");
});
test("a clue corrected in the newer tab stays when that is closed and the older one is loaded anew or goes on", () => {
  for (const goOn of [(old) => old.again(), (old) => { old.answer(9); return old; }]) {
    const { old, fresh } = two(); fresh.clue(0, 2);
    const now = goOn(old); assert.equal(now.state.puzzle.cells[0], 2); assert.deepEqual(now.answers().slice(0, 2), [1, 2]);
  }
});
test("what a tab has taken over is its own: it still has that when it is loaded anew under another puzzle", () => {
  const { old, fresh } = two(); fresh.answer(3, 5); old.look(); fresh.puzzle(latin(3));
  const now = old.again(); assert.deepEqual([now.news, now.answers()], ["kept", [1, 2, 3, 5]]);
});
test("so is what it was loaded anew with", () => {
  const { old, fresh } = two(); fresh.answer(3, 5);
  const now = old.again(); fresh.puzzle(latin(3));
  assert.deepEqual([now.answers(), now.again().answers()], [[1, 2, 3, 5], [1, 2, 3, 5]]);
});
test("a tab in which nothing was done keeps the board that it shows, also when it is dropped before it could be told of another", () => {
  for (const told of [true, false]) {
    const { old, fresh } = two(); old.answer(3); fresh.look(); old.puzzle(latin(3));
    if (told) assert.equal(fresh.look(), "kept");
    const now = fresh.again(); assert.deepEqual([now.news, now.state.puzzle.cells[0], now.answers()], ["kept", 1, [1, 2, 3]]);
    now.undo(); assert.equal(now.state.puzzle.cells[0], 3);
  }
});
test("another puzzle is not taken over: each tab keeps its own, loaded anew too, and Undo has the other one", () => {
  const { old, fresh, shared } = two();
  fresh.puzzle(latin(3)); fresh.answer(8);
  assert.deepEqual([old.look(), old.state.puzzle.cells[0], old.answers()], ["kept", 1, [1, 2]]);
  fresh.answer(9);
  assert.equal(old.look(), null, "told once, and what Undo has goes on with the other tab");
  // The other tab is closed; this one's next answer takes its place in the store.
  old.answer(5); assert.equal(shared.get(SESSION).puzzle.cells[0], 1);
  for (let now = old.again(), n = 0; n < 2; n++, now = now.again()) {
    assert.deepEqual([now.news, now.state.puzzle.cells[0], now.answers()], ["kept", 1, [1, 2, 5]]);
    assert.deepEqual([now.undo(), now.state.puzzle.cells[0], now.answers()], [["This is the other board.", "Undo again brings this tab’s own back."], 3, [8, 9]]);
    const looked = now.again(); assert.deepEqual([looked.news, looked.state.puzzle.cells[0]], ["kept", 3], "nor is the own one lost by a look at the other");
    looked.undo(); assert.equal(looked.state.puzzle.cells[0], 1); now = looked;
  }
});
test("thirty steps push the other puzzle out of Undo, but not out of the tab: loaded anew, Undo has it", () => {
  // No look at it; there and back; and there, with the thirty steps on that one.
  for (const [taps, news, own, others] of [[0, "kept", 1, [8]], [2, null, 1, [8]], [1, "kept", 3, [1, 2]]]) {
    const { old, fresh } = two(); fresh.puzzle(latin(3)); fresh.answer(8); old.look();
    for (let tap = 0; tap < taps; tap++) old.undo();
    for (let step = 0; step < 31; step++) old.change(() => {});
    assert.equal(old.state.history.some(({ said, waits }) => said || waits), false);
    const now = old.again(); assert.deepEqual([now.news, now.state.puzzle.cells[0]], [news, own], `${taps} taps`);
    assert.equal(now.undo()?.[0], "This is the other board."); assert.deepEqual(now.answers(), others);
  }
});
test("a tab tells of the other puzzle at every start until somebody has looked at it, and then only of a new one", () => {
  const { old, fresh, shared } = two(); fresh.puzzle(latin(3)); old.look(); old.answer(5);
  let now = old; for (const cell of [6, 7, 8]) { now = now.again(); assert.equal(now.news, "kept"); now.answer(cell); }
  now = now.again(); now.undo(); assert.equal(now.state.puzzle.cells[0], 3);
  assert.equal(now.again().news, "kept", "the tab's own board, while the other one is on the screen");
  now.undo(); assert.equal(now.state.puzzle.cells[0], 1);
  for (const cell of [9, 10]) { now = now.again(); assert.equal(now.news, null); now.answer(cell); }
  tab(shared).puzzle(latin(4)); assert.equal(now.again().news, "kept"); assert.equal(now.look(), "kept");
});
test("once its thirty steps have pushed the other puzzle out of Undo, a tab tells of it again", () => {
  const { old, fresh } = two(); fresh.puzzle(latin(3)); old.look();
  for (let step = 0; step < 30; step++) old.change(() => {});
  fresh.answer(8); assert.equal(old.look(), "kept"); assert.equal(old.undo()?.[0], "This is the other board."); assert.deepEqual(old.answers(), [8]);
});
test("back from the other puzzle, Undo goes on with this tab's own steps, and the other one is there at their end", () => {
  const { old, fresh } = two(); fresh.puzzle(latin(3)); old.look(); old.undo(); old.undo();
  assert.deepEqual(old.answers(), [1, 2]);
  old.undo(); assert.deepEqual(old.answers(), [1]); old.undo(); old.undo();
  assert.equal(old.state.puzzle.type, "sudoku", "the blank board it began with");
  assert.equal(old.undo()?.[0], "This is the other board."); assert.equal(old.state.puzzle.cells[0], 3);
});
test("back from the other puzzle, the tab keeps that as it was on the screen, with what was done with it here and in its own tab", () => {
  const { old, fresh } = two(); fresh.puzzle(latin(3)); fresh.answer(8); old.look(); old.undo();
  fresh.look(); fresh.answer(9, 10); assert.equal(old.look(), "taken"); // and that tab is closed
  // The three taps that the lines name: what this tab had, the other tab's changes, its own board.
  for (const answers of [[8], [8, 9, 10], [1, 2]]) { old.undo(); assert.deepEqual(old.answers(), answers); }
  const now = old.again(); now.undo(); assert.deepEqual(now.answers(), [8, 9, 10]);
  now.answer(11); assert.deepEqual([now.undo(), now.answers()], [null, [8, 9, 10]]);
  now.undo(); assert.deepEqual(now.answers(), [1, 2]); now.undo(); assert.deepEqual(now.answers(), [8, 9, 10]);
});
test("doubts that were confirmed here on the other puzzle do not come back once its own tab has corrected it", () => {
  const { old, fresh } = two(), doubts = { uncertain: new Set([4]) };
  fresh.puzzle(latin(3)); old.look(); old.undo();
  Object.assign(old.state, { confirmed: doubts, layout: { rows: "5" } }); old.undo(); // back, with no step of its own (app.js confirmTranscription)
  assert.equal(old.state.history[0].confirmed, doubts);
  fresh.look(); fresh.clue(4, 2); assert.equal(old.look(), null);
  for (let tap = 0; tap < 4; tap++) old.undo(); // its own three steps, and the other puzzle
  assert.deepEqual([old.state.puzzle.cells.slice(0, 5), old.state.confirmed, old.state.layout], [[3, null, null, null, 2], null, null]);
});
test("however many puzzles the other tab goes through, only the newest stands before this tab's own steps in Undo", () => {
  for (const between of [false, true]) {
    const { old, fresh } = two(), seen = [], shown = () => `${old.state.puzzle.cells[0]}: ${old.answers().join(" ")}`;
    for (const clue of [2, 3, 4]) { if (between) old.answer(clue + 3); fresh.puzzle(latin(clue)); assert.equal(old.look(), "kept"); }
    const own = shown(); for (let tap = 0; tap < 3; tap++) { old.undo(); seen.push(shown()); }
    assert.deepEqual(seen, ["4: ", own, between ? "1: 1 2 5 6" : "1: 1"]);
    // The others come after its own steps, the newer one first.
    while (old.state.puzzle.type !== "sudoku") old.undo();
    seen.length = 0; for (let tap = 0; tap < 4; tap++) { old.undo(); seen.push(old.state.puzzle.cells[0]); }
    assert.deepEqual(seen, [3, null, 2, null]);
  }
});
test("nor does one that its tab has put away again, once that goes on with this tab's board", () => {
  const { old, fresh } = two(); fresh.puzzle(latin(3)); old.look(); fresh.undo(); fresh.answer(5); assert.equal(old.look(), "taken");
  const seen = []; for (let tap = 0; tap < 3; tap++) { old.undo(); seen.push(old.answers()); } assert.deepEqual(seen, [[1, 2], [1, 2, 5], [1]]);
});
test("nor do they push this tab's own steps out of the thirty", () => {
  const { old, fresh } = two(); for (let step = 0; step < 24; step++) old.change(() => {}); // with the two answers and the puzzle: 27
  const own = [...old.state.history]; for (let n = 0; n < 9; n++) { fresh.puzzle(latin(2 + n % 3)); old.look(); }
  assert.deepEqual([own.length, old.state.history.length, own.every((step) => old.state.history.includes(step))], [27, 30, true]);
});
test("a puzzle that was loaded in the other tab and undone there leaves this one as it was", () => {
  const { old, fresh } = two(); fresh.puzzle(latin(3)); fresh.undo();
  assert.deepEqual([old.look(), old.answers()], [null, [1, 2]]);
  fresh.puzzle(latin(3)); assert.equal(old.look(), "kept"); fresh.undo();
  assert.deepEqual([old.look(), old.answers()], [null, [1, 2]]);
});
test("the same puzzle loaded anew in another tab is a game of its own: it does not empty this one", () => {
  const { old, fresh } = two(); fresh.puzzle(latin(1));
  assert.deepEqual([old.look(), old.answers()], ["kept", [1, 2]]);
});
test("another board that looks the same is told of only once it does not", () => {
  const shared = store(), old = tab(shared), fresh = tab(shared); old.puzzle(latin(1)); fresh.puzzle(latin(1));
  const steps = old.state.history.length; assert.deepEqual([old.look(), old.again().news, old.state.history.length], [null, null, steps]);
  fresh.answer(3); assert.deepEqual([old.look(), old.answers(), old.again().news], ["kept", [], "kept"]);
});
test("a tab in which nothing was done yet shows what another one has saved", () => {
  const shared = store(), empty = tab(shared), other = tab(shared); assert.equal(shared.text(SESSION), null, "a blank board is not saved unasked");
  other.puzzle(demo("kakuro")); const anew = empty.again(); assert.deepEqual([anew.news, anew.state.puzzle.type], [null, "kakuro"]);
  assert.deepEqual([empty.look(), empty.state.puzzle.type], ["taken", "kakuro"]);
});
test("what the browser refuses to save for all tabs is not replaced by the older version, and the tab still has it when it is loaded anew", () => {
  const { old, fresh, shared } = two();
  shared.full = true; old.answer(3, 5);
  assert.deepEqual([old.look(), old.answers()], [null, [1, 2, 3, 5]]);
  shared.full = false; fresh.answer(6);
  assert.deepEqual([old.look(), old.answers()], ["kept", [1, 2, 3, 5]], "nor by another tab's");
  assert.deepEqual(old.again().answers(), [1, 2, 3, 5]);
});
test("a store that is emptied, broken or refuses everything takes nothing away", () => {
  const { old, shared } = two(), own = store(), none = { text: () => null, get: () => null, set: () => false };
  for (const text of [null, "{", '{"puzzle":{"type":"__import__"}}']) {
    shared.text = () => text; shared.get = () => { try { return JSON.parse(text); } catch { return null; } };
    assert.deepEqual([old.look(), old.answers()], [null, [1, 2]], text ?? "emptied");
  }
  const alone = tab(none, own); alone.puzzle(latin(2)); alone.answer(4);
  assert.deepEqual([alone.look(), tab(none, own).answers(), tab(none, none).answers()], [null, [4], []]);
});
// The version online until December 2026 saves no number, and a tab may still run
// it beside this one: an update leaves the open tabs as they are.
const before = (...cells) => ({ puzzle: latin(1), play: latin(1).cells.map((_, cell) => (cells.includes(cell) ? 1 : null)), hints: [], notes: [], uncertain: [] });
test("a session without a number gets one for all tabs as the first of them starts with it", () => {
  const shared = store(); shared.set(SESSION, before(1));
  const old = tab(shared), fresh = tab(shared); assert.deepEqual([old.news, fresh.news, fresh.again().news], [null, null, null]);
  fresh.answer(3); fresh.clue(0, 2);
  assert.deepEqual([old.look(), old.state.puzzle.cells[0], old.answers()], ["taken", 2, [1, 3]], "one board, also once its clues are corrected");
  // The first morning after the update: yesterday's game is only looked at, and another puzzle comes in a second tab.
  const morning = store(); morning.set(SESSION, before(1)); const looked = tab(morning); tab(morning).puzzle(latin(3));
  assert.deepEqual([looked.look(), looked.answers(), looked.again().answers()], ["kept", [1], [1]]);
});
test("what a tab with the version before saves never replaces the answers of this one, alive or loaded anew", () => {
  const shared = store(); shared.set(SESSION, before(1));
  const old = tab(shared); old.answer(3, 5, 6); shared.set(SESSION, before(1, 2));
  assert.equal(old.again().news, "kept"); assert.deepEqual(old.again().answers(), [1, 3, 5, 6]);
  assert.deepEqual([old.look(), old.answers()], ["kept", [1, 3, 5, 6]]);
  shared.set(SESSION, before(1, 2, 7)); assert.equal(old.look(), null, "told once");
  assert.equal(old.undo()?.[0], "This is the other board."); assert.deepEqual(old.answers(), [1, 2, 7]);
  // (Solve and Check save the board as it is there.)
  shared.set(SESSION, before(1, 2, 7)); assert.deepEqual([old.look(), old.again().news], [null, "kept"], "this tab's own, behind Undo");
  // Gone on with here it is a board of this version, which that tab does not replace either.
  old.answer(8); shared.set(SESSION, before(1, 2, 7, 9)); assert.deepEqual([old.look(), old.answers()], ["kept", [1, 2, 7, 8]]);
});
test("a blank tab follows a tab with the version before", () => {
  const shared = store(), blank = tab(shared);
  for (const cells of [[1], [1, 2]]) { shared.set(SESSION, before(...cells)); assert.deepEqual([blank.look(), blank.answers()], ["taken", cells]); }
  assert.deepEqual([blank.again().news, blank.again().answers()], [null, [1, 2]]);
});
test("the page has short words for both news", () => {
  for (const [line, detail] of Object.values(TAB_NEWS)) assert.ok(line.length <= 40 && detail.length <= 48, `${line} ${detail}`);
});

/* Every course of up to five events with two tabs. The first one has a puzzle, or
   shows yesterday's game and nothing was done in it (`morning`). Lost is a version
   of a board that somebody made and did not give up himself, once neither the store
   nor a tab has it, on the screen, in its own copy or behind Undo. He gives it up by
   Undo, and in the only tab that shows it by another puzzle over it, or by closing
   that tab though the browser has another board, as its line says. (Six events lose
   one: Undo in one tab, and that tab closed.) `deaf`: a tab out of sight hears
   nothing, as on an iPhone. */
function world(deaf, morning) {
  const shared = store(), tabs = [], made = new Map(), key = ({ puzzle, play }) => JSON.stringify([puzzle.cells, play]);
  if (morning) { const yesterday = tab(shared); yesterday.puzzle(latin(1)); yesterday.answer(1); }
  let front = tab(shared), puzzles = 0;
  tabs.push(front); if (morning) made.set(key(front.state), {}); else front.puzzle(latin(1));
  const heard = (one) => { if (one.gone) tabs[tabs.indexOf(one)] = one.again(); else if (!one.busy) one.look(); };
  function act(edit, another = false) {
    const before = shared.text(SESSION); front.busy = false; front.look();
    const was = key(front.state); if (edit(front) === false) return false;
    if (key(front.state) !== was) { if (made.has(was) && !another) made.get(was).next = true; made.set(key(front.state), {}); }
    if (!deaf && shared.text(SESSION) !== before) for (const one of tabs) if (one !== front && !one.gone && !one.busy) one.look();
  }
  const giveUp = () => { const was = key(front.state), v = made.get(was); if (v && !tabs.some((one) => one !== front && key(one.state) === was)) v.given = true; };
  const show = (one) => { const at = tabs.indexOf(one); heard(one); front = tabs[at]; }, other = () => tabs.find((one) => one !== front);
  const events = {
    answer: () => act((one) => { const cell = one.state.puzzle.cells.findIndex((v, i) => v === null && one.state.play[i] === null); one.answer(cell); }),
    correct: () => act((one) => { const cell = one.state.puzzle.cells.findLastIndex((v) => v === null); Object.assign(one.state, prepareEdit(one.state, () => {})); one.clue(cell, 2); }),
    puzzle: () => puzzles < 2 && act((one) => { giveUp(); one.puzzle(latin(2 + puzzles++)); }, true),
    Undo: () => { const { state } = front, v = made.get(key(state)), { said, waits } = state.history.at(-1) ?? {}, before = shared.text(SESSION);
      if (!state.history.length) return false; front.busy = false; const told = front.undo(); if (v && !said && !waits && (told === null || Array.isArray(told))) v.given = true;
      if (!deaf && shared.text(SESSION) !== before) for (const one of tabs) if (one !== front && !one.gone && !one.busy) one.look(); },
    task: () => { if (front.busy) return false; front.busy = true; },
    done: () => front.busy === true && act((one) => { one.save(); }),
    anew: () => { tabs[tabs.indexOf(front)] = front = front.again(); },
    open: () => { if (tabs.length > 1) return false; tabs.push(front = tab(shared)); },
    turn: () => { if (!other()) return false; show(other()); },
    close: () => { const next = other(); if (!next) return false; if (shared.get(SESSION).board !== front.state.board) giveUp(); tabs.splice(tabs.indexOf(front), 1); show(next); },
    drop: () => { if (!other() || other().gone) return false; other().gone = true; },
  };
  function lost() {
    const held = new Set(), hold = (session) => { if (session?.puzzle) held.add(key(session)); };
    hold(shared.get(SESSION));
    for (const one of tabs) { hold(one.own.get(SESSION)); hold(one.own.get("gridpuzzle-other-v1")); if (!one.gone) { hold(one.state); one.state.history.forEach(hold); } }
    return [...made].filter(([version, { next, given }]) => !next && !given && !held.has(version)).length > 0;
  }
  return { events, lost, place: () => JSON.stringify([shared.text(SESSION), tabs.indexOf(front), puzzles, tabs.map((one) => [one.gone, one.busy, one.own.text(SESSION), one.own.text("gridpuzzle-other-v1"),
    key(one.state), one.gone || one.state.history.map(key)]), [...made]]).replace(/\\?"board\\?":[\d.e-]+/g, "") };
}
for (const deaf of [true, false]) for (const morning of [false, true])
  test(`no course of up to five events with two tabs loses anything, ${deaf ? "where a tab out of sight hears nothing" : "where every tab hears of a change"}${morning ? ", from yesterday's game" : ""}`, () => {
    const names = Object.keys(world(deaf).events), seen = new Set(); let courses = [[]], tried = 0;
    for (let length = 1; length <= 5; length++)
      courses = courses.flatMap((course) => names.flatMap((name) => {
        const w = world(deaf, morning); for (const event of course) w.events[event](); if (w.events[name]() === false) return [];
        const now = [...course, name]; tried++; assert.equal(w.lost(), false, now.join(", "));
        const place = w.place(); if (seen.has(place)) return []; seen.add(place); return [now];
      }));
    assert.ok(tried > 5000, `${tried} courses`);
  });
