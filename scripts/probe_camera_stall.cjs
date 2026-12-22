/* TEMPORARY, never merged: how often the WebKit test camera stops after one
   frame, under which conditions, and which part has stopped. The pair of
   openings in which it stopped most often (live_camera_regressions.cjs,
   "unread evidence" and then "capture without a live reading"), over and over,
   the second opening under one of several variants picked at random. */
const fs = require("node:fs");
const { serve, engines, main, sleep } = require("./harness.cjs");
const SHARD = Number(process.env.SHARD ?? 0), MINUTES = Number(process.env.MINUTES ?? 10);
const VARIANTS = (process.env.VARIANTS ?? "control,own,gate,hold,gap,auto,norequest,norate").split(",");

let seed = 1000 + SHARD * 7919;
const random = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };

async function fixture(page) {
  await page.evaluate(() => {
    const cells = [1,2,3,4,3,null,1,2,2,1,null,3,4,3,2,1];
    window.makePaper = () => { const c = document.createElement("canvas"); c.width = c.height = 700; return c; };
    window.drawPaper = (paper) => {
      const ctx = paper.getContext("2d");
      ctx.fillStyle = "white"; ctx.fillRect(0,0,700,700); ctx.strokeStyle = "black";
      for (let n=0;n<=4;n++) {
        ctx.lineWidth = n%2 ? 3 : 7;
        ctx.beginPath();ctx.moveTo(50+n*150,50);ctx.lineTo(50+n*150,650);
        ctx.moveTo(50,50+n*150);ctx.lineTo(650,50+n*150);ctx.stroke();
      }
      ctx.fillStyle="black";ctx.font="58px Arial";ctx.textAlign="center";ctx.textBaseline="middle";
      cells.forEach((n,i)=>{if(n!==null)ctx.fillText(String(n),50+(i%4+.5)*150,50+(Math.floor(i/4)+.5)*150);});
    };
    window.shared = window.livePaper = makePaper(); window.papers = [shared]; window.streams = [];
    window.variant = "control"; window.holding = false; window.heldPaint = 0; window.paints = 0;
    drawPaper(shared);
    const video = document.getElementById("video");
    window.total = (v = video) => v.getVideoPlaybackQuality?.().totalVideoFrames ?? null;
    window.livePaintTimer = setInterval(() => {
      if (holding) {
        if (total() >= 1 && video.currentTime > 0) { if (++window.heldPaint > 2) holding = false; }
        else if (++window.heldPaint % 5) return;
      }
      window.paints++;
      const paper = papers.at(-1); drawPaper(paper);
      if (variant !== "norequest") streams.at(-1)?.getVideoTracks().forEach(track => track.requestFrame?.());
    }, 80);
    const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
    window.player = async (stream, limit = 1000, want = 4) => {
      const v = document.createElement("video"); v.muted = true; v.playsInline = true;
      Object.assign(v.style, { position: "fixed", left: "0", top: "0", width: "120px", height: "120px", zIndex: "99999" });
      document.getElementById("camera-panel").append(v); v.srcObject = stream;
      const started = performance.now(); void v.play().catch(() => {});
      while (performance.now() - started < limit && !(total(v) >= want)) await wait(20);
      const frames = total(v), ms = Math.round(performance.now() - started); v.srcObject = null; v.remove(); return { frames, ms };
    };
    const devices = navigator.mediaDevices;
    Object.defineProperty(devices, "getUserMedia", {configurable:true, value: async () => {
      if (variant === "own") papers.push(drawPaper(papers.at(-1)) ?? makePaper()), drawPaper(papers.at(-1));
      const paper = papers.at(-1), stream = variant === "norate" ? paper.captureStream() : paper.captureStream(12);
      streams.push(stream); window.liveTestStream = stream;
      if (variant === "gate") window.gated = await player(stream, 3000, 2);
      if (variant === "hold") { holding = true; window.heldPaint = 0; }
      return stream;
    }});
    Object.defineProperty(navigator, "mediaDevices", {configurable:true, value:devices});
    document.getElementById("puzzle-type").value = "auto";
    document.getElementById("auto-capture").checked = true;
    // How the app's own player starts: when each frame count is reached.
    window.outcome = async (limit = 2000) => {
      const started = performance.now(), at = {}; let frames = 0;
      while (performance.now() - started < limit) {
        frames = total(); for (const n of [1,2,3,6]) if (frames >= n) at[n] ??= Math.round(performance.now() - started);
        if (frames >= 6) break;
        await wait(15);
      }
      return { frames, at };
    };
    // Which part has stopped: the canvas's stream, or the page's player.
    window.examine = async () => {
      const stream = streams.at(-1), track = stream.getVideoTracks()[0], paper = papers.at(-1), out = {};
      const state = () => ({ total: total(), time: video.currentTime, ready: video.readyState, paused: video.paused, track: track.readyState, muted: track.muted, paints });
      out.first = state();
      out.sameStream = await player(stream);
      out.afterSame = state();
      out.clonedTrack = await player(new MediaStream([track.clone()]));
      out.newStreamSameCanvas = await (async () => { const s = paper.captureStream(12); const r = await player(s); s.getTracks().forEach(t => t.stop()); return r; })();
      out.afterNew = state();
      video.pause(); video.play().catch(() => {}); await wait(700); out.pausedAndPlayed = state();
      video.srcObject = null; video.srcObject = stream; void video.play().catch(() => {}); await wait(1000); out.reattached = state();
      return out;
    };
  });
}
async function idlePage(page, base) {
  await page.goto(base); await page.waitForSelector('body[data-ready="true"]');
  await page.evaluate(async () => { window.liveApp = await import("./app.js"); });
}
async function startLive(page) {
  await page.click("#camera");
  await page.waitForFunction(() => {
    const start = document.getElementById("start-camera"), video = document.getElementById("video");
    return !start.hidden || video.videoWidth > 0 || /could not open/.test(document.getElementById("status-text").textContent);
  });
  if (await page.locator("#start-camera").isVisible()) await page.click("#start-camera");
}
async function run() {
  const server = await serve(), rows = [];
  try {
    await engines("probe.json", async (page, report) => {
      const until = Date.now() + MINUTES * 60000;
      while (Date.now() < until) {
        const variant = VARIANTS[Math.floor(random() * VARIANTS.length)];
        await idlePage(page, server.base); await fixture(page);
        await page.evaluate(async () => {
          const { Scanner } = await import("./scanner.js"), { makePuzzle } = await import("./model.js");
          Scanner.prototype.read = async () => { const puzzle = makePuzzle("sudoku",4); puzzle.cells = [1,2,3,4,3,null,1,2,2,1,null,3,4,3,2,1];
            return {puzzle,cellUncertain:[0,5],cageUncertain:[],markedCells:[0,5],needsReview:true,notes:[],rectified:livePaper}; };
        });
        for (const opening of ["first", "second"]) {
          const used = opening === "first" ? "control" : variant;
          await page.evaluate(([value, off]) => { window.variant = value; if (off) document.getElementById("auto-capture").checked = false; },
            [used, opening === "second" && variant !== "auto"]);
          if (used === "gap") await sleep(1000);
          await startLive(page);
          const row = { opening, variant: used, ...(await page.evaluate(() => outcome())) };
          if (row.frames < 6) { row.examined = await page.evaluate(() => examine()); console.log("STALL", JSON.stringify(row)); }
          else if (opening === "first") await page.waitForFunction(() => Number(document.getElementById("live-preview").dataset.uncertain) > 0, null, { timeout: 5000 }).catch(() => { row.unread = true; });
          if (used === "gate") row.gated = await page.evaluate(() => window.gated);
          rows.push(row);
          await page.click("#close-camera");
        }
        await page.evaluate(() => { clearInterval(window.livePaintTimer); });
      }
      const table = {};
      for (const r of rows) { const t = table[`${r.opening} ${r.variant}`] ??= { openings: 0, stalled: 0 }; t.openings++; if (r.frames < 6) t.stalled++; }
      report.table = table; report.rows = rows; report.errors.length = 0;
      console.log(`TABLE ${JSON.stringify(table)}`);
    });
  } finally {
    fs.mkdirSync("browser-artifacts", { recursive: true });
    fs.writeFileSync("browser-artifacts/probe-rows.json", JSON.stringify(rows));
    await server.close();
  }
}
main(module, run);
