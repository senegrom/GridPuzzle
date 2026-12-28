// One owner for task generations, deadlines, progress and cancellation UI.
// Deadlines run on `deadlines`, which app.js gives visible-time.js's: they
// stop while the page is hidden, so that an app switch cannot run them out.
// A deadline set with `wallClock` runs on setTimeout's clock instead.
// While a task runs, its elapsed time replaces the status's second line
// every half second, unless the task keeps that line (keep).
// The second line of the status that Undo leaves where it stopped a task (app.js).
export const TASK_STOPPED = "The task that was running was stopped.";
export function createTaskController({ $, scanner, status, onStop,
  deadlines = { setTimer: (fn, ms) => setTimeout(fn, ms), clearTimer: (handle) => clearTimeout(handle) } }) {
  let id = 0,
    busy = false,
    timer = null,
    deadline = null,
    started = 0,
    // What the running task leaves undone if it is stopped, for the second line
    // of the status then.
    undone = "",
    // The second line the running task keeps, and the line the elapsed time
    // last wrote after it.
    kept = null,
    ticked = null;
  const clearDeadline = () => {
    deadline?.();
    deadline = null;
  };
  const finish = () => {
    busy = false;
    clearInterval(timer);
    timer = null;
    kept = ticked = null;
    undone = "";
    clearDeadline();
    $("stop").hidden = true;
    $("solve").disabled = false;
    $("check-play").disabled = $("hint-play").disabled = false;
    $("progress").hidden = true;
    $("status").setAttribute("aria-busy", "false");
  };
  const stop = (message = null) => {
    // The line on screen: its words, and the text node each status makes anew
    // (Chromium keeps the node for the same words unless the page watches for
    // changes, as diagnostics-ui.js watches this very line).
    const line = () => [$("status-text").textContent, $("status-text").firstChild],
      shown = busy ? line() : null, left = undone;
    id++;
    // A task that is stopped while it runs takes the scanner's workers with it.
    scanner.cancel({ keepIdle: !busy });
    onStop(busy);
    finish();
    if (message) status(message, left, "warning");
    // A stop without a message (a crop corner touched, another editing tool, a
    // Play cell opened) leaves the line to whatever stopped the task, or to the
    // flow it stopped, which may answer a few microtasks later (photo-flow.js).
    // Where neither has replaced it by then, it is the stopped task's own, over
    // "… seconds elapsed · Stop cancels this task.", and no longer true.
    else if (shown) setTimeout(() => {
      if (!busy && line().every((part, i) => part === shown[i])) status("Stopped.", left, "warning");
    }, 0);
  };
  return {
    get id() {
      return id;
    },
    get busy() {
      return busy;
    },
    stop,
    finish,
    clearDeadline,
    setDeadline(callback, ms, { wallClock = false } = {}) {
      clearDeadline();
      if (wallClock) {
        const handle = setTimeout(callback, ms);
        deadline = () => clearTimeout(handle);
      } else {
        const handle = deadlines.setTimer(callback, ms);
        deadline = () => deadlines.clearTimer(handle);
      }
    },
    // The running task keeps `detail`, the second line of the status it has
    // just set: the elapsed time then follows that line instead of replacing
    // it, until the task ends or another status replaces the line. (The next
    // task starts with nothing kept: begin stops, and finish forgets.)
    keep(detail) {
      kept = detail;
      ticked = null;
    },
    begin(ifStopped = "") {
      stop();
      busy = true;
      undone = ifStopped;
      started = performance.now();
      $("stop").hidden = false;
      // Check and Hint start private solves too; a second tap must not cancel
      // a nearly finished one and throw the warm solver away.
      $("solve").disabled = true;
      $("check-play").disabled = $("hint-play").disabled = true;
      $("status").setAttribute("aria-busy", "true");
      timer = setInterval(() => {
        const line = $("status-detail"),
          elapsed = `${((performance.now() - started) / 1000).toFixed(1)} seconds elapsed · Stop cancels this task.`;
        if (kept !== null && line.textContent !== kept && line.textContent !== ticked) kept = null;
        line.textContent = ticked = kept === null ? elapsed : `${kept} ${elapsed}`;
      }, 500);
      return id;
    },
  };
}
