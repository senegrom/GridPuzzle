/* Two tabs of the app in one browser, over its real stores: what somebody did with
   a puzzle in the one must not be lost by what he does in the other. Each course of
   events has a browser context of its own. A `deaf` tab hears of nothing, as one
   that an iPhone has put to sleep, until it comes into view again. */
const assert = require("node:assert/strict");
const { SMALL_PHONE, serve, engines, main } = require("./harness.cjs");

const TAKEN = "Your changes from another tab are shown.", KEPT = "This tab shows its own board.";
// Right answers to the example.
const ANSWERS = [[2, 4], [3, 6], [5, 8], [6, 9], [7, 1], [8, 2], [10, 7], [11, 2], [15, 3], [16, 4], [17, 8]];

async function ready(page) {
  await page.waitForSelector('body[data-ready="true"]');
  await page.evaluate(async () => { window.testState = (await import("./app.js")).getState; });
}
const now = (page) => page.evaluate(() => {
  const { puzzle, play } = testState();
  return `${puzzle.type}, ${puzzle.cells.filter(Number.isInteger).length} clues, ${play.filter(Number.isInteger).length} answers`;
});
const shows = (page, board) => page.waitForFunction((board) => {
  const { puzzle, play } = testState();
  return `${puzzle.type}, ${puzzle.cells.filter(Number.isInteger).length} clues, ${play.filter(Number.isInteger).length} answers` === board;
}, board);
const says = (page) => page.locator("#status-text").innerText();
const reload = async (page) => { await page.reload(); await ready(page); };
const arrive = (page) => page.evaluate(() => { document.dispatchEvent(new Event("visibilitychange")); });
async function enter(page, cell, value) {
  await page.click(`[data-cell="${cell}"]`);
  await page.fill("#cell-value", String(value));
  await page.click("#save-cell");
}
const answer = async (page, answers) => { for (const [cell, value] of answers) await enter(page, cell, value); };
const inSight = (page, id) => page.waitForFunction((id) => {
  const node = document.getElementById(id), { left, bottom } = node.getBoundingClientRect();
  return node.contains(document.elementFromPoint(left + 5, bottom - 5));
}, id);
async function correct(page, cell, value) {
  await page.selectOption("#edit-tool", "value");
  await enter(page, cell, value);
}

const COURSES = {
  async "the same game goes on in both tabs, and Undo has what each had"({ old, open }) {
    const fresh = await open();
    assert.equal(await now(fresh), "sudoku, 30 clues, 3 answers");
    await old.focus('[data-cell][tabindex="0"]');
    await old.keyboard.press("ArrowLeft");
    await answer(fresh, ANSWERS.slice(3, 5));
    await shows(old, "sudoku, 30 clues, 5 answers");
    assert.equal(await says(old), TAKEN);
    assert.equal(await old.evaluate(() => document.activeElement.dataset.cell), "4", "the keyboard stays where it was");
    await answer(old, ANSWERS.slice(5, 6));
    await shows(fresh, "sudoku, 30 clues, 6 answers");
    for (const [board, line] of [["sudoku, 30 clues, 5 answers", "Last edit undone."], ["sudoku, 30 clues, 3 answers", "This is what this tab had."], ["sudoku, 30 clues, 5 answers", "Last edit undone."]]) {
      await old.click("#undo");
      assert.deepEqual([await now(old), await says(old)], [board, line]);
      await shows(fresh, board);
    }
  },
  async "the new tab is closed, and the old one, asleep meanwhile, goes on or comes into view"({ old, open, sleep }) {
    for (const [n, wake] of [[3, () => answer(old, [ANSWERS[10]])], [6, () => arrive(old)]]) {
      const fresh = await open();
      await sleep(old);
      await answer(fresh, ANSWERS.slice(n, n + 3));
      const board = await now(fresh);
      await fresh.close();
      assert.notEqual(await now(old), board);
      await wake();
      await shows(old, `sudoku, 30 clues, ${n === 3 ? 7 : 10} answers`);
    }
    assert.equal(await says(old), TAKEN);
    await inSight(old, "status-detail");
    await reload(old);
    assert.equal(await now(old), "sudoku, 30 clues, 10 answers");
  },
  async "on a phone on its side the line comes into view, after Undo too"({ old, open, sleep }) {
    const fresh = await open();
    await sleep(old);
    await answer(fresh, ANSWERS.slice(3, 5));
    await old.setViewportSize({ width: 852, height: 343 });
    await old.evaluate(() => document.querySelector('[data-cell="40"]').scrollIntoView({ block: "center" }));
    await arrive(old);
    await inSight(old, "status-detail");
    // The button at the foot of the screen, and the message under it.
    for (const [n, width, height] of [[5, 852, 343], [6, 667, 331], [7, 375, 547]]) {
      await old.setViewportSize({ width, height });
      await old.evaluate(() => document.getElementById("undo").scrollIntoView({ block: "end" }));
      await old.evaluate(() => document.getElementById("undo").click());
      await inSight(old, "status-detail");
      assert.equal(await says(old), "This is what this tab had.");
      await old.evaluate(() => document.getElementById("undo").click());
      await answer(fresh, [ANSWERS[n]]);
      await arrive(old);
    }
  },
  async "a clue corrected in the new tab stays, whether the old one goes on or is loaded anew"({ old, open, sleep }) {
    for (const [cell, wake, answers] of [[18, () => answer(old, [ANSWERS[3]]), 4], [22, () => reload(old), 4]]) {
      const fresh = await open();
      await sleep(old);
      await correct(fresh, cell, 1);
      await fresh.selectOption("#edit-tool", "play");
      await fresh.close();
      await wake();
      await shows(old, `sudoku, ${cell === 18 ? 31 : 32} clues, ${answers} answers`);
    }
  },
  async "another puzzle in the new tab: each keeps its own, and the other one is not lost with its tab"({ old, open, sleep }) {
    const fresh = await open();
    await sleep(old);
    await fresh.selectOption("#puzzle-type", "kenken");
    await fresh.click("#new-board");
    await reload(old);
    assert.deepEqual([await now(old), await says(old)], ["sudoku, 30 clues, 3 answers", KEPT]);
    await answer(old, [ANSWERS[3]]);
    await reload(fresh);
    assert.deepEqual([await now(fresh), await says(fresh)], ["kenken, 0 clues, 0 answers", KEPT]);
    await fresh.close();
    await reload(old);
    for (const [board, line] of [["kenken, 0 clues, 0 answers", "This is the other board."], ["sudoku, 30 clues, 4 answers", "Last edit undone."], ["kenken, 0 clues, 0 answers", "This is the other board."]]) {
      await old.click("#undo");
      assert.deepEqual([await now(old), await says(old)], [board, line]);
    }
  },
  async "a tab that was only looked at keeps its game, though it is dropped before it could be told"({ old, open, sleep }) {
    const looked = await open();
    await sleep(looked);
    await old.selectOption("#puzzle-type", "kenken");
    await old.click("#new-board");
    await old.close();
    await reload(looked);
    assert.deepEqual([await now(looked), await says(looked)], ["sudoku, 30 clues, 3 answers", KEPT]);
    await looked.click("#undo");
    assert.equal(await now(looked), "kenken, 0 clues, 0 answers");
  },
  async "a window that is open waits for its own end"({ old, open }) {
    const fresh = await open();
    await old.click('[data-cell="17"]');
    await answer(fresh, ANSWERS.slice(3, 5));
    assert.equal(await now(old), "sudoku, 30 clues, 3 answers");
    await old.click("#close-cell");
    await shows(old, "sudoku, 30 clues, 5 answers");
    await old.click('[data-cell="17"]');
    await answer(fresh, ANSWERS.slice(5, 6));
    await old.fill("#cell-value", "8");
    await old.click("#save-cell");
    await shows(old, "sudoku, 30 clues, 7 answers");
    await shows(fresh, "sudoku, 30 clues, 7 answers");
    // A window left as it was writes nothing over the clue that was corrected.
    await old.selectOption("#edit-tool", "value");
    await old.click('[data-cell="0"]');
    await correct(fresh, 0, 4);
    await old.click("#save-cell");
    assert.deepEqual([await old.evaluate(() => testState().puzzle.cells[0]), await says(old)], [4, TAKEN]);
  },
  async "a solver's answer to clues that were corrected meanwhile is dropped, and a solve that is stopped shows them too"({ old, open }) {
    const fresh = await open();
    await old.evaluate(() => {
      const post = Worker.prototype.postMessage;
      Worker.prototype.postMessage = function (data, ...rest) {
        if (!data.puzzle) return post.call(this, data, ...rest);
        window.answered = () => this.onmessage({ data: { type: "result", id: data.id, result: { status: "unique", complete: true, elapsed: 1, solutions: [{ cells: data.puzzle.cells.map(() => 1), edges: [] }] } } });
      };
    });
    await old.click("#solve");
    await old.waitForFunction(() => window.answered);
    await correct(fresh, 18, 1);
    // A round trip through both pages: the news has come, and waits for the task.
    await old.waitForFunction(() => JSON.parse(localStorage.getItem("gridpuzzle-session-v1")).puzzle.cells[18] === 1);
    assert.equal(await now(old), "sudoku, 30 clues, 3 answers");
    await old.evaluate(() => answered());
    assert.deepEqual([await now(old), await says(old), await old.evaluate(() => testState().result)], ["sudoku, 31 clues, 3 answers", TAKEN, null]);
    await old.click("#solve");
    await correct(fresh, 22, 2);
    await old.waitForFunction(() => JSON.parse(localStorage.getItem("gridpuzzle-session-v1")).puzzle.cells[22] === 2);
    assert.equal(await now(old), "sudoku, 31 clues, 3 answers");
    await old.click("#stop");
    assert.deepEqual([await now(old), await says(old)], ["sudoku, 32 clues, 3 answers", TAKEN]);
  },
  async "a store that refuses: nothing older comes back, and the tab has its own when it is loaded anew"({ old, open }) {
    await old.evaluate(() => {
      const set = Storage.prototype.setItem;
      Storage.prototype.setItem = function (...entry) {
        if (this === localStorage) throw new DOMException("", "QuotaExceededError");
        return set.apply(this, entry);
      };
    });
    await answer(old, ANSWERS.slice(3, 4));
    await old.waitForFunction(() => /not being saved/.test(document.getElementById("status-text").textContent));
    await answer(old, ANSWERS.slice(4, 5));
    await arrive(old);
    assert.equal(await now(old), "sudoku, 30 clues, 5 answers");
    const fresh = await open();
    await answer(fresh, ANSWERS.slice(8, 9));
    await old.waitForFunction((kept) => document.getElementById("status-text").textContent === kept, KEPT);
    assert.equal(await now(old), "sudoku, 30 clues, 5 answers");
    await reload(old);
    assert.equal(await now(old), "sudoku, 30 clues, 5 answers");
  },
};

async function run() {
  const server = await serve({ pages: true });
  try {
    await engines("open-tabs.json", async (_page, report, name, browser) => {
      report.courses = [];
      for (const [course, act] of Object.entries(COURSES)) {
        const context = await browser.newContext(SMALL_PHONE);
        context.setDefaultTimeout(10000);
        await context.addInitScript(() => addEventListener("storage", (event) => { if (window.asleep) event.stopImmediatePropagation(); }, true));
        const open = async () => { const page = await context.newPage(); await page.goto(server.base); await ready(page); return page; };
        try {
          const old = await open();
          await old.click("#example");
          await old.selectOption("#edit-tool", "play");
          await answer(old, ANSWERS.slice(0, 3));
          await act({ old, open, sleep: (page) => page.evaluate(() => { window.asleep = true; }) });
          report.courses.push(course);
        } catch (error) {
          throw new Error(`${name}, ${course}: ${error.message}`, { cause: error });
        } finally {
          await context.close();
        }
      }
      console.log(`${name}: open tabs regressions passed (${report.courses.length} courses of events)`);
    });
  } finally {
    await server.close();
  }
}
module.exports = { run };
main(module, run);
