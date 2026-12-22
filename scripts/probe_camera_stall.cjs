/* TEMPORARY, never merged: does the test camera's care for the page's player
   cure the stall? The pair of openings in which it came most often, over and
   over, with the live-camera suite's own fixture; in every other pair the care
   is switched off (control). After the second opening the app must have read
   the board. */
const fs = require("node:fs");
const { PLAYER_REVIVED, serve, engines, main } = require("./harness.cjs");
const { fixture, idlePage, startLive } = require("./live_camera_regressions.cjs");
const MINUTES = Number(process.env.MINUTES ?? 10);

async function run() {
  const server = await serve(), rows = [];
  try {
    await engines("probe.json", async (page, report) => {
      let revived = 0;
      page.on("console", (message) => { if (message.text() === PLAYER_REVIVED) revived++; });
      const until = Date.now() + MINUTES * 60000;
      for (let n = 0; Date.now() < until; n++) {
        const care = n % 2 === 0;
        await idlePage(page, server.base); await fixture(page);
        await page.evaluate(async (care) => {
          if (!care) window.__keepPlaying = () => {};
          const { Scanner } = await import("./scanner.js"), { makePuzzle } = await import("./model.js");
          Scanner.prototype.read = async () => { const puzzle = makePuzzle("sudoku",4); puzzle.cells = [1,2,3,4,3,null,1,2,2,1,null,3,4,3,2,1];
            return {puzzle,cellUncertain:[0,5],cageUncertain:[],markedCells:[0,5],needsReview:true,notes:[],rectified:livePaper}; };
        }, care);
        for (const opening of ["first", "second", "third"]) {
          const before = revived;
          await startLive(page);
          const row = { opening, care, ...(await page.evaluate(async () => {
            const video = document.getElementById("video"), preview = document.getElementById("live-preview"), started = performance.now();
            const total = () => video.getVideoPlaybackQuality().totalVideoFrames, wait = () => new Promise(resolve => setTimeout(resolve, 20));
            while (performance.now() - started < 6000 && !(Number(preview.dataset.uncertain) > 0 && total() >= 6)) {
              // Without the care a stall is final: two seconds tell.
              if (performance.now() - started > 2000 && total() <= 1 && String(window.__keepPlaying) === "() => {}") break;
              await wait();
            }
            return { frames: total(), read: Number(preview.dataset.uncertain) > 0, ms: Math.round(performance.now() - started), help: document.getElementById("camera-help").textContent };
          })) };
          row.revived = revived - before; rows.push(row);
          if (row.revived || row.frames < 6 || !row.read) console.log(JSON.stringify(row));
          await page.click("#close-camera");
        }
        await page.evaluate(() => { clearInterval(window.livePaintTimer); });
      }
      const table = {};
      for (const r of rows) {
        const t = table[`${r.opening} ${r.care ? "with" : "without"} the care`] ??= { openings: 0, revived: 0, stalled: 0, unread: 0 };
        t.openings++; t.revived += r.revived; t.stalled += r.frames < 6; t.unread += !r.read;
      }
      report.table = table; console.log(`TABLE ${JSON.stringify(table)}`);
    });
  } finally {
    fs.mkdirSync("browser-artifacts", { recursive: true });
    fs.writeFileSync("browser-artifacts/probe-rows.json", JSON.stringify(rows));
    await server.close();
  }
}
main(module, run);
