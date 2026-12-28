// Several tabs can have the app open, and each saves its board, whole and at every
// change, to the one session that the browser keeps for them all. So what is
// stored of a board is never older than what a tab shows of it. (With three tabs it
// can be, where another board had its place meanwhile. Undo has the newer one then.)
// A tab takes the stored version over before it changes that board itself: its own
// save would throw the other tab's changes away. Another board is not taken over.
// The tab keeps its own, also when it is loaded anew. Undo has what the tab does not
// show: the two then change places, so that neither is lost (edit-history.js
// undoEdit).
import { captureEdit, rememberEdit, restoreEdit } from "./edit-history.js";
import { SESSION, restoreSession, saveSession } from "./session.js";

const OTHER = "gridpuzzle-other-v1";
// What the page says of the board that it shows, and what Undo says once it has
// brought the other version.
export const TAB_NEWS = {
  taken: ["Your changes from another tab are shown.", "Undo brings back what this tab had."],
  kept: ["This tab shows its own board.", "The browser has another one: Undo shows it."],
};
const UNDONE = {
  taken: ["This is what this tab had.", "Undo again brings the other tab’s changes back."],
  kept: ["This is the other board.", "Undo again brings this tab’s own back."],
};

// `shared` is what all tabs store, `own` what goes with this one (localStorage and
// sessionStorage, app.js).
export function createTabs({ state, shared, own }) {
  let seen = null, // the stored session as this tab last read or wrote it
    other = null; // the version that the last news put into the history
  // What can be seen of a version: all that is saved of it but its number.
  const content = (version) => {
    let text = null;
    saveSession({ set: (_key, { board, ...session }) => { text = JSON.stringify(session); } }, version);
    return text;
  };
  function setAside(news, version) {
    // Other boards from before go below this tab's own steps, so that not each of
    // them has to be undone first.
    state.history.sort((a, b) => (b.said === UNDONE.kept) - (a.said === UNDONE.kept));
    other = { ...version, said: UNDONE[news] };
    rememberEdit(state, other);
    return news;
  }
  // A tab has a copy of the board that it shows, also when nothing was done in it
  // yet: a phone may drop it before it could be told of another one.
  const keepCopy = () => { if (state.board !== null) saveSession(own, state); };
  function save() {
    state.board ??= Math.random();
    // What cannot be stored for all tabs is a board of this tab's alone from here
    // on: the stored version is older.
    if (!saveSession(shared, state)) state.board = Math.random();
    saveSession(own, state);
    // What another tab has saved may just have lost its place. This tab keeps it,
    // also once thirty steps have pushed it out of Undo, until another one takes
    // its place, or it is the board on the screen.
    const left = state.history.findLast((version) => version.said === UNDONE.kept || version.waits);
    if (left || own.get(OTHER)?.board === state.board) own.set(OTHER, left ?? null);
    seen = shared.text(SESSION);
  }
  return {
    // The board that the tab starts with: its own from before it was loaded anew,
    // unless the stored one is a later version of that.
    open() {
      seen = shared.text(SESSION);
      const mine = restoreSession(own), stored = restoreSession(shared), keep = mine && mine.board !== stored?.board, last = own.get(OTHER);
      if (mine || stored) restoreEdit(state, keep ? mine : stored);
      // A session without a number was saved by the version until December 2026. It
      // gets one for all tabs: what a tab with that version, left open over the
      // update, saves after this is another board, not a later one of this.
      if (stored && state.board === null) save();
      else keepCopy();
      const left = [keep && stored, restoreSession({ get: () => last })].find((version) => version && content(version) !== content(state));
      if (!left) return null;
      setAside("kept", left);
      // What only this tab still has it tells of at every start, until somebody has
      // looked at it and come back (edit-history.js undoEdit). Undo has it then too.
      other.looked = left !== stored && last.looked;
      return other.looked ? null : "kept";
    },
    save,
    // Whether another tab has saved something since, and which news that is.
    look() {
      const text = shared.text(SESSION);
      if (text === seen) return null;
      seen = text;
      const stored = restoreSession(shared);
      // (What this tab shows already is no news: Undo in the other one brought it back.)
      if (!stored || content(stored) === content(state)) return null;
      // (A blank tab in which nothing was done yet has no board of its own.)
      if (state.board !== null && stored.board !== state.board) {
        // Told once: then the version in the history is kept up to date. (What was
        // typed here, or confirmed, was about the one before.)
        if (other?.said !== UNDONE.kept || other.board !== stored.board || !state.history.includes(other)) return setAside("kept", stored);
        Object.assign(other, stored, { layout: null, confirmed: null });
        return null;
      }
      const mine = captureEdit(state), { puzzle } = state, same = JSON.stringify(stored.puzzle) === JSON.stringify(puzzle);
      restoreEdit(state, { ...stored, puzzle: same ? puzzle : stored.puzzle, layout: mine.layout, source: mine.source, confirmed: same ? mine.confirmed : null });
      keepCopy();
      // Where nothing was done here since the last changes that were taken over,
      // what this tab had is what it had before those.
      return other?.said === UNDONE.taken && state.history.at(-1) === other ? "taken" : setAside("taken", mine);
    },
  };
}
