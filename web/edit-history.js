import { clone, checkShape, fitPlay, fitBlackReadings } from "./model.js";
// Effects belong to a real undo of a particular snapshot on its owner, not
// to editable-data staging. A WeakMap keeps them out of drafts and backups.
const undoEffects = new WeakMap();
export function onEditUndo(state, snapshot, restore) {
  undoEffects.set(snapshot, { state, restore });
}
export function captureEdit(state) {
  return {
    puzzle: clone(state.puzzle),
    layout: state.layout ? clone(state.layout) : null,
    uncertain: [...state.uncertain],
    blackReadings: fitBlackReadings(state.puzzle, state.blackReadings),
    cageUncertain: [...(state.cageUncertain || [])],
    needsReview: state.needsReview,
    notes: [...state.notes],
    source: state.puzzleSource,
    play: Array.isArray(state.play) ? [...state.play] : [],
    hints: [...(state.hints || [])],
  };
}
export function restoreEdit(state, snapshot) {
  state.puzzle = snapshot.puzzle;
  // A snapshot older than the photograph in the crop editor has none (see
  // releaseLayouts): the size controls are that photograph's and stay.
  if (snapshot.layout !== undefined) state.layout = snapshot.layout;
  state.blackReadings = fitBlackReadings(state.puzzle, snapshot.blackReadings);
  state.uncertain = new Set([...snapshot.uncertain, ...state.blackReadings.map((e) => e.cell)]);
  state.cageUncertain = new Set(snapshot.cageUncertain || []);
  state.needsReview = snapshot.needsReview;
  state.notes = snapshot.notes;
  state.puzzleSource = snapshot.source;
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
export function rememberEdit(state) {
  state.history.push(captureEdit(state));
  if (state.history.length > 30) state.history.shift();
}

// Another photograph came into the crop editor. The size controls describe it
// from now on, so no board from before it brings its own back with an Undo.
export function releaseLayouts(state) {
  for (const snapshot of state.history) delete snapshot.layout;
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
