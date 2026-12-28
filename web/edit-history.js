import { clone, checkShape, fitPlay, fitBlackReadings } from "./model.js";
// Effects belong to a real undo of a particular snapshot on its owner, not
// to editable-data staging. A WeakMap keeps them out of drafts and backups.
const undoEffects = new WeakMap();
export function onEditUndo(state, snapshot, restore) {
  undoEffects.set(snapshot, { state, restore });
}
export function captureEdit(state) {
  return {
    board: state.board,
    puzzle: clone(state.puzzle),
    layout: state.layout ? clone(state.layout) : null,
    uncertain: [...state.uncertain],
    blackReadings: fitBlackReadings(state.puzzle, state.blackReadings),
    cageUncertain: [...(state.cageUncertain || [])],
    needsReview: state.needsReview,
    confirmed: state.confirmed ?? null,
    notes: [...state.notes],
    source: state.puzzleSource,
    play: Array.isArray(state.play) ? [...state.play] : [],
    hints: [...(state.hints || [])],
  };
}
export function restoreEdit(state, snapshot) {
  state.board = snapshot.board;
  state.puzzle = snapshot.puzzle;
  // The size controls say how the photograph in the crop editor is read: while
  // there is one they stay, and Undo changes the board alone.
  if (!state.photo) state.layout = snapshot.layout || null;
  state.blackReadings = fitBlackReadings(state.puzzle, snapshot.blackReadings);
  state.uncertain = new Set([...snapshot.uncertain, ...state.blackReadings.map((e) => e.cell)]);
  state.cageUncertain = new Set(snapshot.cageUncertain || []);
  state.needsReview = snapshot.needsReview;
  state.confirmed = snapshot.confirmed ?? null;
  state.notes = snapshot.notes;
  state.puzzleSource = snapshot.source ?? null;
  state.selected = [];
  state.play = fitPlay(state.puzzle, snapshot.play);
  state.hints = new Set(
    (snapshot.hints || []).filter((i) => Number.isInteger(state.play[i])),
  );
  state.playFeedback = null;
  const effect = undoEffects.get(snapshot);
  if (effect?.state === state) {
    undoEffects.delete(snapshot);
    effect.restore();
  }
}
export function rememberEdit(state, snapshot = captureEdit(state)) {
  state.history.push(snapshot);
  if (state.history.length > 30) state.history.shift();
}
// The step that Undo takes back, off the history. A version that another tab has
// brought into it (open-tabs.js) changes places with the board on the screen, so
// that a tap too many loses neither. Once that is back, the version waits below this
// tab's own steps, as it was left on the screen, and the tab need not tell of it
// any more.
export function undoEdit(state) {
  const previous = state.history.pop();
  if (previous?.said) rememberEdit(state, { ...captureEdit(state), waits: previous });
  if (previous?.waits) state.history.unshift(Object.assign(previous.waits, captureEdit(state), { looked: true }));
  return previous;
}

// Stage only editable data, not results, history, photo resources or tasks.
// A rejected edit must leave the accepted state (including object identity)
// untouched. Callers commit this draft only after all validation succeeds.
export function prepareEdit(state, edit) {
  const draft = {};
  restoreEdit(draft, captureEdit(state));
  draft.selected = [...state.selected];
  edit(draft);
  checkShape(draft.puzzle);
  // Indices recorded before the edit must still lie inside the edited board.
  const inside = (i) => Number.isInteger(i) && i >= 0 && i < draft.puzzle.cells.length;
  draft.uncertain = new Set([...draft.uncertain].filter(inside));
  draft.cageUncertain = new Set([...draft.cageUncertain].filter(inside));
  draft.selected = draft.selected.filter(inside);
  draft.blackReadings = fitBlackReadings(draft.puzzle, draft.blackReadings);
  draft.play = fitPlay(draft.puzzle, draft.play);
  draft.hints = new Set(
    [...draft.hints].filter((i) => Number.isInteger(draft.play[i])),
  );
  return draft;
}
