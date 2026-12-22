/* Real canvas-backed MediaStream, production camera/OCR/solver and IndexedDB.
   No physical camera is required. Additional failure cases control OCR replies. */
const assert = require("node:assert/strict");
const { serve, engines, keepPlaying, main, sleep } = require("./harness.cjs");
const { READ_LIMIT, readWithin } = require("./watch.cjs");

async function fixture(page) {
  await keepPlaying(page);
  await page.evaluate(() => {
    const paper = document.createElement("canvas"); paper.width = paper.height = 700;
    window.livePaper = paper;
    window.liveMode = "grid";
    // The page's turn in degrees clockwise: the grid looks the same, the
    // printed digits lie that way round.
    window.liveTurn = 0;
    const ctx = paper.getContext("2d");
    const cells = [1,2,3,4,3,null,1,2,2,1,null,3,4,3,2,1];
    let frames = 0;
    function paint() {
      window.livePaintCount = ++frames;
      ctx.fillStyle = "white"; ctx.fillRect(0,0,700,700);
      if (liveMode !== "grid") return;
      ctx.strokeStyle = "black";
      for (let n=0;n<=4;n++) {
        ctx.lineWidth = n%2 ? 3 : 7;
        ctx.beginPath();ctx.moveTo(50+n*150,50);ctx.lineTo(50+n*150,650);
        ctx.moveTo(50,50+n*150);ctx.lineTo(650,50+n*150);ctx.stroke();
      }
      ctx.fillStyle="black";ctx.font="58px Arial";ctx.textAlign="center";ctx.textBaseline="middle";
      ctx.save();ctx.translate(350,350);ctx.rotate(liveTurn*Math.PI/180);ctx.translate(-350,-350);
      cells.forEach((n,i)=>{if(n!==null)ctx.fillText(String(n),50+(i%4+.5)*150,50+(Math.floor(i/4)+.5)*150);});
      ctx.restore();
    }
    paint();
    // Request actual captured frames even when the test paper is static. This
    // exercises video delivery, not merely a live track with no image samples.
    window.livePaintTimer = setInterval(() => {
      paint();
      window.liveTestStream?.getVideoTracks().forEach(track => track.requestFrame?.());
      __keepPlaying(window.liveTestStream);
    }, 80);
    const devices = navigator.mediaDevices;
    window.liveGetUserMediaCalls = 0;
    Object.defineProperty(devices, "getUserMedia", {configurable:true, value: async () => {
      window.liveGetUserMediaCalls++;
      const stream = paper.captureStream(12); window.liveTestStream=stream; return stream;
    }});
    // Retain the overridden native wrapper across WebKit garbage collection.
    // The MediaStream, video playback, OCR and solver are still real.
    Object.defineProperty(navigator, "mediaDevices", {configurable:true, value:devices});
    document.getElementById("puzzle-type").value="auto";
    document.getElementById("auto-capture").checked=true;
  });
}
async function idlePage(page,base) {
  await page.goto(base);await page.waitForSelector('body[data-ready="true"]');
  await page.evaluate(async()=>{window.liveApp=await import("./app.js");});
}
async function startLive(page) {
  await page.click("#camera");
  await page.waitForFunction(() => {
    const start = document.getElementById("start-camera"), video = document.getElementById("video");
    return !start.hidden || video.videoWidth > 0 || /could not open/.test(document.getElementById("status-text").textContent);
  });
  if (await page.locator("#start-camera").isVisible()) await page.click("#start-camera");
  assert.equal(await page.locator("#camera-panel").isVisible(), true, await page.textContent("#status-detail"));
}
async function solveLive(page) {
  await startLive(page);
  await page.waitForFunction(()=>Number(document.getElementById("live-preview").dataset.solution)>0,null,{timeout:150000});
}
// Every drawImage onto #live-preview, with the canvas's data-view at the time:
// while live the video is the display and the canvas holds only an outline,
// so a camera frame reaches it once, at the freeze, or from the shutter.
async function recordPreviewDraws(page) {
  await page.evaluate(()=>{
    const draw=CanvasRenderingContext2D.prototype.drawImage;
    window.previewDraws=[];
    CanvasRenderingContext2D.prototype.drawImage=function(...args){
      if(this.canvas?.id==="live-preview")previewDraws.push({view:this.canvas.dataset.view,source:args[0]?.constructor?.name});
      return draw.apply(this,args);
    };
  });
}
// The live capture keeps its reading on a verified frame at most half a
// second old. Press the shutter just after a verification reply has been
// adopted, so that the frame is fresh whatever the engine's tick spacing.
async function shutterAfterVerification(page) {
  await page.evaluate(()=>new Promise(resolve=>{
    window.onTrackReply=()=>{window.onTrackReply=null;setTimeout(()=>{document.getElementById("take-photo").click();resolve();},0);};
  }));
}
async function watchTrackReplies(page) {
  await page.evaluate(()=>{
    const Native=window.Worker;
    window.Worker=class extends Native{constructor(url,options){super(url,options);
      if(/live-tracking-worker/.test(String(url)))this.addEventListener("message",({data})=>{if(data?.result?.proofs)window.onTrackReply?.();});}};
  });
}
// The solved view is frozen until Clear: a still of the verified frame with
// its solution, the video paused behind it (visible, covered) and still attached to
// its stream (`attached`),
// the camera still on (`tracks`: the latest stream getUserMedia gave out).
async function frozenState(page) {
  return page.evaluate(()=>{
    const preview=document.getElementById("live-preview"), video=document.getElementById("video"), visible=id=>{
      const node=document.getElementById(id);return !node.hidden&&node.getClientRects().length>0;};
    // WCAG contrast of the chip's computed text and background colours.
    const rgb=value=>value.match(/[\d.]+/g).slice(0,3).map(Number), luminance=([r,g,b])=>{
      const linear=c=>(c/=255)<=.04045?c/12.92:((c+.055)/1.055)**2.4;return .2126*linear(r)+.7152*linear(g)+.0722*linear(b);};
    const chipStyle=getComputedStyle(document.getElementById("view-state"));
    const [light,dark]=[luminance(rgb(chipStyle.color)),luminance(rgb(chipStyle.backgroundColor))].sort((a,b)=>b-a);
    return {view:preview.dataset.view, panel:document.getElementById("camera-panel").dataset.view,
      clear:visible("clear-freeze"), chip:visible("view-state"), restart:visible("restart-live"),
      chipContrast:Math.round((light+.05)/(dark+.05)*100)/100,
      paused:video.paused, visibility:getComputedStyle(video).visibility, attached:!!video.srcObject,
      tracks:window.liveTestStream?.getTracks().map(t=>({enabled:t.enabled,ready:t.readyState}))??null,
      help:document.getElementById("camera-help").textContent, solution:Number(preview.dataset.solution)};
  });
}
// The page as an app switch leaves it: document.hidden and a visibilitychange.
async function hidePage(page) {
  await page.evaluate(()=>{
    Object.defineProperty(document,"hidden",{configurable:true,get:()=>true});
    document.dispatchEvent(new Event("visibilitychange"));
    delete document.hidden;
  });
}
// Viewfinder and action-row geometry, with the help line pinned to one text
// for the measurement so that only the action row can change the viewfinder.
async function cameraLayout(page) {
  return page.evaluate(()=>{
    const help=document.getElementById("camera-help"), text=help.textContent;
    help.textContent="Hold the grid steady.";
    const box=selector=>document.querySelector(selector).getBoundingClientRect(), row=document.querySelector(".camera-actions");
    const result={viewfinder:box("#camera-panel .viewfinder").height,row:box(".camera-actions").height,
      rowOverflow:row.scrollWidth>row.clientWidth,shutter:box("#take-photo"),clear:box("#clear-freeze"),start:box("#start-camera"),panel:box("#camera-panel")};
    // The legend as shown (with the reading's counts when there is one) and
    // bare, with the generated content that shows the counts switched off
    // through a rule in the app's own style sheet (the CSP forbids a new one).
    const legend=document.querySelector(".live-legend"),sheet=[...document.styleSheets].find(s=>/style\.css/.test(s.href??""));
    result.counts=legend.querySelectorAll("[data-count]").length;result.legend=legend.getBoundingClientRect().height;
    const rule=sheet.insertRule(".live-legend *::after,.live-legend *::before{content:none!important;display:none!important}",sheet.cssRules.length);
    result.bareLegend=legend.getBoundingClientRect().height;sheet.deleteRule(rule);
    help.textContent=text;
    return JSON.parse(JSON.stringify(result));
  });
}
// The boxes of the video and of the canvas over it, which draws the outline in
// the frame's coordinates and letterboxes the frame like the video, and the
// element a touch in the viewfinder's centre reaches.
async function viewfinderLayers(page) {
  return page.evaluate(()=>{
    const box=id=>{const b=document.getElementById(id).getBoundingClientRect();return [b.x,b.y,b.width,b.height].map(v=>Math.round(v*10)/10);};
    const finder=document.querySelector("#camera-panel .viewfinder").getBoundingClientRect();
    return {video:box("video"),canvas:box("live-preview"),videoPointer:getComputedStyle(document.getElementById("video")).pointerEvents,
      touched:document.elementFromPoint(finder.x+finder.width/2,finder.y+finder.height/2)?.id??null};
  });
}
// Wall time per phase and engine, in the report and the log, so that a split
// of this long suite can be decided from measurements. A nested phase is part
// of its parent's time; entries keep the order in which the phases started.
function phaseTimer(report,name) {
  report.phases=[];
  return function time(phase,run) {
    const entry={phase,seconds:null},started=performance.now();
    report.phases.push(entry);
    return Promise.resolve().then(run).finally(()=>{
      entry.seconds=Math.round((performance.now()-started)/100)/10;
      console.log(`${name} ${phase}: ${entry.seconds} s`);
    });
  };
}
// What the camera's frames are doing, read off the camera's panel over one
// second after a failure (the owner's choice of November 2026, after a wait
// for a freeze ran out in WebKit on the hosted runner with the video playing
// and the help line waiting for a new camera frame; in December these reads
// showed why, and harness.cjs has the cure, installKeepPlaying()). Twice, a
// second apart: the scan's own report as its diagnostics panel prepares it
// (scan-diagnostics.js), which has where the scan stands,
// its last events with their times and the frame scheduler's numbers as of its
// last heartbeat (live-frame-scheduler.js); and the player's own state and
// counts of frames, which the scheduler's fallback goes by, with its camera
// tracks. Between the two, the frame callbacks the browser itself gives a
// listener of this read's own.
// How it reads, in the scheduler's mode `video-frame`, which both engines
// run in on the hosted runner: frames that stopped show no callback, and
// frames observed, duplicates and the player's counts that all stand still.
// Frames the scheduler takes for repeats show callbacks, and duplicates that
// go up with them while the frames observed stand still. Frames it scans
// show the frames observed going up. Callbacks with neither count moving
// show a scheduler whose own callback is no longer called, or whose guard
// drops the frames (a video not ready, paused, ended or without a size,
// which the player's state says, or a callback that brings neither a count
// nor a media time). Repeats and a lost callback last only on a player whose
// own counts stand still or are not given: where they go up, the scheduler
// falls back to them within a second or so and scans again (mode
// `fallback`, one more in `fallbacks`). Frames the guard drops stay dropped
// in either mode: a video that is not ready or has no size still falls back
// where the counts go up, and scans nothing, and one that is paused or ended
// never falls back.
// In mode `fallback` (a video without frame callbacks, or after a fall-back)
// the scheduler asks the player's count of frames every tenth of a second
// and counts a duplicate each time it has not gone up, so frames that
// stopped show duplicates going up by ten a second there. A player that
// gives no such count is asked its playing time instead, and a clock that
// runs on over stopped frames then counts as frames observed: the player's
// total, decoded count and time in the record say which. `callbackStalled`
// says only that no callback has brought a new frame for a second, in mode
// `video-frame` (so with repeats too), and never in `fallback`.
// web/TESTING.md has this as a table, and web/tests/camera-frames.test.js
// makes each case with the scheduler itself.
// What the panel says where it could not prepare its report is the scan's
// error (its preview then still holds what it held), and the rest is read
// all the same; a player that will not give its counts, or take the
// listener, gives nothing for them. It runs in the page, on the panel: the
// test runs its text on a stand-in for one.
async function cameraFrames(panel) {
  const video=panel.querySelector("#video"),node=key=>panel.querySelector(`#live-diagnostics [data-diagnostic="${key}"]`);
  const scan=()=>{
    try {
      node("prepare").click();
      const refused=node("error").textContent;
      if(refused)return {error:refused};
      const report=JSON.parse(node("preview").textContent);
      return {source:report.source,stage:report.stage,reason:report.reason,milliseconds:report.elapsedMilliseconds,scheduling:report.scheduling,
        events:report.events.slice(-12).map(event=>`${event.reason} ${event.milliseconds}`)};
    } catch(error){return {error:String(error?.message??error)};}
    finally{try{node("clear").click();}catch{/* No panel to clear. */}}
  };
  const player=()=>{
    let quality=null;
    try{quality=video.getVideoPlaybackQuality?.()??null;}catch{/* A player that will not say. */}
    return {paused:video.paused,ended:video.ended,ready:video.readyState,width:video.videoWidth,time:video.currentTime,
      total:quality?.totalVideoFrames??null,dropped:quality?.droppedVideoFrames??null,decoded:video.webkitDecodedFrameCount??null,
      tracks:video.srcObject?.getVideoTracks?.().map(track=>({ready:track.readyState,muted:track.muted,enabled:track.enabled}))??null};
  };
  const presented=[],started=performance.now();
  let handle=null,listens=typeof video.requestVideoFrameCallback==="function";
  const ask=()=>{
    try{handle=video.requestVideoFrameCallback((_time,metadata)=>{presented.push(metadata?.presentedFrames??null);ask();});}
    catch{handle=null;listens=presented.length>0;}
  };
  const before={scan:scan(),player:player()};
  if(listens)ask();
  await new Promise(resolve=>setTimeout(resolve,1000));
  if(handle!==null){try{video.cancelVideoFrameCallback?.(handle);}catch{/* Gone with its player. */}}
  return {view:panel.getAttribute("data-view"),before,
    callbacks:listens?{count:presented.length,first:presented[0]??null,last:presented.at(-1)??null}:null,
    milliseconds:Math.round(performance.now()-started),after:{scan:scan(),player:player()}};
}
// What the page shows after a failure, for the engine's report, each read
// with its fallback for when it fails. They share READ_LIMIT (watch.cjs), a
// tenth of a second under the page's default timeout, so that a page that
// will not answer, as in the WebKit hang (web/TESTING.md), cannot hold the
// run here: a read still waiting then keeps its fallback, and
// `readsCutShort` names it, after any step's clean-up cut short before it
// (stepThenPutBack()). The last of them, the camera's frames, takes a second
// on a page that answers; the reads all start at once. So the failure's
// screenshot, which the harness takes after them, comes that second later,
// and a page that reaches that read only in the limit's last second has it
// cut short.
async function readAfterFailure(page,report) {
  const {values,cutShort}=await readWithin({
    storageStatus:[()=>page.textContent("#capture-storage-status"),""],
    paintCount:[()=>page.evaluate(()=>window.livePaintCount),null],
    visibility:[()=>page.evaluate(()=>document.visibilityState),null],
    cameraCalls:[()=>page.evaluate(()=>window.liveGetUserMediaCalls),null],
    video:[()=>page.locator("#video").evaluate(v=>({muted:v.muted,paused:v.paused,width:v.videoWidth,ready:v.readyState,inline:v.playsInline,tracks:v.srcObject?.getTracks().map(t=>({kind:t.kind,ready:t.readyState}))})),null],
    statusDetail:[()=>page.textContent("#status-detail"),""],
    cameraHelp:[()=>page.textContent("#camera-help"),""],
    frames:[()=>page.locator("#camera-panel").evaluate(cameraFrames),null],
  },READ_LIMIT);
  Object.assign(report,values,{readsCutShort:[...(report.readsCutShort??[]),...cutShort]});
}
// Runs `step`, then `putBack`, the page call that puts the page back for the
// steps after it, as the step's finally did, with the step's own failure
// first. The call has READ_LIMIT (watch.cjs), as the reads after a failure
// have, since Playwright gives page.evaluate() and page.setViewportSize() no
// timeout: a page that will not answer, as in the WebKit hang or with its
// main thread kept busy (web/TESTING.md), cannot hold the run there. A call
// still waiting at the limit is named in the report's `readsCutShort`, as
// `<name>: no answer within 19.9 s`, and one that fails in its
// `stepCleanupErrors`, as `<name>: <its error>`; each list is made when it
// first gets one. After a step that failed, its own failure is what is
// thrown, whatever the call did. After a step that passed, a call cut short
// fails it, with that line as its failure, since the page was not put back
// for the steps after it, and a call that fails fails it with its own error,
// as it always did.
async function stepThenPutBack(report,name,step,putBack) {
  let failed=false,failure;
  try { await step(); } catch(error){failed=true;failure=error;}
  const {values:{[name]:rejected},cutShort}=await readWithin({
    [name]:[async()=>{try { await putBack(); } catch(error){return {error};}},undefined],
  },READ_LIMIT);
  if(cutShort.length)report.readsCutShort=[...(report.readsCutShort??[]),...cutShort];
  if(rejected)report.stepCleanupErrors=[...(report.stepCleanupErrors??[]),`${name}: ${rejected.error?.message||String(rejected.error)}`];
  if(failed)throw failure;
  if(cutShort.length)throw new Error(cutShort[0]);
  if(rejected)throw rejected.error;
}
// The steps after which a call puts the page back for the steps that follow,
// a call once made in each step's finally and now through stepThenPutBack().
// They are here, outside run(), so that a test can play each on a stand-in
// page (web/tests/step-cleanups.test.js).
// A phone and screens taller than the general viewfinder rule's 65vh cap on
// videos: the canvas and the video share one box at each. Then the viewport
// goes back to the page's own size.
async function layersAtEachScreen(page,report,base) {
  await idlePage(page,base);await fixture(page);
  const size=page.viewportSize();report.viewfinderLayers={};
  await stepThenPutBack(report,"viewport after viewfinder layers",async()=>{
    for (const [width,height] of [[430,932],[820,1180],[1920,1080]]) {
      await page.setViewportSize({width,height});
      await startLive(page);
      await page.waitForFunction(()=>document.getElementById("video").videoWidth>0);
      const layers=await viewfinderLayers(page);report.viewfinderLayers[`${width}x${height}`]=layers;
      assert.deepEqual(layers.canvas,layers.video,`at ${width} x ${height} the canvas has the video's box`);
      // The canvas takes touches, as when it showed snapshots: VoiceOver
      // finds its label there, and the video's native controls get none.
      assert.equal(layers.touched,"live-preview","a touch on the picture reaches the canvas, not the video");
      assert.equal(layers.videoPointer,"none","nor any touch the video's box alone has");
      await page.click("#close-camera");
    }
  },()=>page.setViewportSize(size));
  report.checks.push("the video and the canvas over it share one box on a phone, a tablet and a desktop screen, so the outline lands on the video; touches reach the canvas, not the video");
}
// The frozen action row and the legend on a 320 x 568 screen, then the
// viewport back to the page's own size.
async function narrowScreen(page,report) {
  const size=page.viewportSize();
  await page.setViewportSize({width:320,height:568});
  await stepThenPutBack(report,"viewport after 320 px",async()=>{
    await page.evaluate(()=>{window.liveMode="grid";});await startLive(page);
    // WebKit offers Start preview until its tap starts playback (startLive
    // taps it): measure the live row once the button has gone.
    await page.waitForFunction(()=>document.getElementById("start-camera").hidden&&document.getElementById("video").videoWidth>0);
    const live=await cameraLayout(page);
    await page.waitForFunction(()=>document.getElementById("live-preview").dataset.view==="frozen",null,{timeout:150000});
    const frozen=await cameraLayout(page);report.narrowLayout={live,frozen};
    assert.equal(frozen.viewfinder,live.viewfinder,"freezing does not shrink the viewfinder");
    assert.equal(frozen.row,live.row,"the frozen action row stays one line");assert.equal(frozen.rowOverflow,false);
    assert.equal(frozen.clear.top,frozen.shutter.top);assert.ok(frozen.clear.right<=frozen.panel.right);
    // The frozen reading's counts show in the legend, each in place of
    // its colour's name: they take no room of their own, so the legend
    // (and the viewfinder) is the size it is without them.
    assert.equal(frozen.counts,4,"the frozen legend counts the reading and its solution");
    assert.equal(frozen.legend,frozen.bareLegend,"the counts do not enlarge the legend");
    // A Clear whose playback was refused adds Start preview to the row:
    // it takes a line of its own, and Save picture and Clear keep size.
    await page.evaluate(()=>{document.getElementById("start-camera").hidden=false;});
    const retry=await cameraLayout(page);report.narrowLayout.retry=retry;
    await page.evaluate(()=>{document.getElementById("start-camera").hidden=true;});
    assert.equal(retry.rowOverflow,false);
    for (const key of ["shutter","clear"])
      assert.deepEqual([retry[key].width,retry[key].height],[frozen[key].width,frozen[key].height],`${key} is not squeezed beside Start preview`);
    assert.equal(retry.clear.top,retry.shutter.top);assert.ok(retry.start.bottom<=retry.shutter.top,"Start preview has a line of its own");
    await page.click("#close-camera");
  },()=>page.setViewportSize(size));
  report.checks.push("on a 320 x 568 screen the frozen row (Save picture, Clear) stays one line and the viewfinder keeps its size, and the legend's counts take no room of their own; Start preview after a refused Clear gets a line of its own");
}
// Nothing freezes without automatic solving: the playing video stays the
// display, with the outline over it and the counts in the legend, and the
// shutter keeps a fresh verified frame with its clues, which the panel then
// shows exactly as stored. Then automatic solving is ticked again.
async function captureWithoutAutoSolve(page,report) {
  await watchTrackReplies(page);
  const autoSolve=value=>page.evaluate(value=>{const box=document.getElementById("auto-solve");box.checked=value;box.dispatchEvent(new Event("change",{bubbles:true}));},value);
  await page.evaluate(()=>{window.liveMode="grid";});await autoSolve(false);
  await stepThenPutBack(report,"automatic solving after live capture",async()=>{
    await startLive(page);
    // The complete reading (the provisional atlas reading shows the
    // same 14 clues earlier, all flagged, while the help line says
    // "Checking printed clues…"). The help line names the complete
    // reading's counts as it completes; the canvas and the legend show
    // them with the next render, up to a heartbeat (100 ms) later.
    await page.waitForFunction(()=>{const d=document.getElementById("live-preview").dataset;
      const help=/^Clues read \((\d+) recognised, (\d+) uncertain\)\. Automatic solving is off/.exec(document.getElementById("camera-help").textContent);
      return !!help&&d.recognised===help[1]&&d.uncertain===help[2]&&Number(d.recognised)+Number(d.uncertain)===14;},null,{timeout:150000});
    const live=await page.evaluate(()=>{const preview=document.getElementById("live-preview");
      return {view:preview.dataset.view,overlay:preview.dataset.overlay,solution:Number(preview.dataset.solution),paused:document.getElementById("video").paused,
        legend:["recognised","uncertain","unknown","solution"].map(key=>document.getElementById(`legend-${key}`).getAttribute("data-count")),
        help:document.getElementById("camera-help").textContent};});
    report.liveCapture={live};
    assert.equal(live.view,"live");assert.equal(live.overlay,"outline");assert.equal(live.solution,0);assert.equal(live.paused,false);
    assert.equal(Number(live.legend[0])+Number(live.legend[1]),14,"the legend counts the reading");assert.equal(live.legend[3],null,"and no solution");
    assert.equal(live.help.match(/^Clues read \(\d+ recognised, \d+ uncertain\)\. Automatic solving is off/)?.[0],
      `Clues read (${live.legend[0]} recognised, ${live.legend[1]} uncertain). Automatic solving is off`,"the legend and the help line give the same counts");
    await shutterAfterVerification(page);
    await page.waitForFunction(()=>/Picture saved in this browser/.test(document.getElementById("camera-help").textContent));
    const shown=await page.locator("#live-preview").evaluate(c=>c.toDataURL());
    const stored=await page.evaluate(async()=>{
      const record=await (await import("./capture-store.js")).loadCapture();
      return await new Promise(resolve=>{const reader=new FileReader();reader.onload=()=>resolve(reader.result);reader.readAsDataURL(record.blob);});
    });
    assert.equal(stored,shown,"the panel shows exactly the stored picture");
    assert.equal(await page.locator("#live-preview").getAttribute("data-view"),"captured");
    assert.match(await page.textContent("#use-live-capture"),/Review captured clues/,"a fresh verified frame keeps its reading");
    report.liveCapture.offered=await page.textContent("#use-live-capture");
    await page.click("#close-camera");
  },()=>autoSolve(true));
  report.checks.push("without automatic solving the live video stays the display with the outline and legend counts; the shutter stores a fresh verified frame with its reading and shows exactly that picture");
}
// While Editing is set to Play the camera only reads, though automatic
// solving is ticked: a solution on screen would give away the puzzle the user
// means to solve. The playing video stays the display, with the outline over
// it and the counts in the legend; the help line says why nothing is solved,
// as the reading completes (read then: with a clue in doubt, the line that
// asks for a clearer frame takes its place later); nothing is solved (the
// camera starts no solver, counted from the tap that opens it) and nothing
// freezes, also three seconds on, the freeze's longest wait, when the help
// line is none of those a solve writes either (SOLVE_LINES: a camera handed
// an interpreter would start no solver of its own); and the export
// records Play beside automatic solving. The shutter saves the picture and
// keeps the reading, and Play is still on with the camera closed. The page's
// own interpreter, which the step has it start and waits for before the
// camera opens (a board that is loaded starts one), is the page's and warm
// while the camera reads, three seconds on, and once the camera has closed:
// the camera neither took it (the page would have none meanwhile) nor had it
// released, so Check and Hint after the camera do not wait for Python again
// (no solver was started from the tap on, so it is that one). Then Editing is
// set back to Clues, and Worker to what it was.
// SOLVE_LINES: the help lines of a solve begun, answered, failed or frozen
// (live-session.js, live-camera.js) and the aiming line that promises one. A
// reading that contradicts itself keeps "before a solution can be shown"
// under every setting, which is none of them.
const SOLVE_LINES=/Finding a solution|Solution preview|Solution found|More than one solution|No solution|Preview search|checking the current grid|solution appear here/;
async function readsOnlyInPlay(page,report) {
  await watchTrackReplies(page);
  await page.evaluate(()=>{
    window.liveMode="grid";
    const Made=window.playWorker=window.Worker;window.solversStarted=null;
    window.Worker=class extends Made{constructor(url,options){super(url,options);if(/solver-worker/.test(String(url)))window.solversStarted++;}};
    document.addEventListener("click",function opened(event){
      if(!event.target?.closest?.("#camera"))return;
      window.solversStarted=0;document.removeEventListener("click",opened,true);
    },true);
  });
  await page.selectOption("#edit-tool","play");
  await stepThenPutBack(report,"Editing after the camera in Play",async()=>{
    const before=await page.evaluate(()=>({editing:document.getElementById("edit-tool").value,autoSolve:document.getElementById("auto-solve").checked}));
    assert.deepEqual(before,{editing:"play",autoSolve:true},"the board on the page can be played, and automatic solving is ticked");
    // The page's own interpreter, warm before the camera opens: the board on
    // the page loaded again starts one, as any board that is loaded does.
    await page.evaluate(async()=>{window.liveApp=await import("./app.js");liveApp.loadPuzzle(liveApp.getState().puzzle);});
    await page.waitForFunction(()=>liveApp.getState().solverWarm===true,null,{timeout:150000});
    assert.equal(await page.inputValue("#edit-tool"),"play","and the board loaded again leaves Editing on Play");
    await startLive(page);
    const PLAY="Clues read \\((\\d+) recognised, (\\d+) uncertain\\)\\. Not solved automatically while Editing is set to Play; capture to review or play\\.";
    await page.waitForFunction(pattern=>{const d=document.getElementById("live-preview").dataset;
      const help=new RegExp(`^${pattern}$`).exec(document.getElementById("camera-help").textContent);
      return !!help&&d.recognised===help[1]&&d.uncertain===help[2]&&Number(d.recognised)+Number(d.uncertain)===14;},PLAY,{timeout:150000});
    const read=await page.evaluate(()=>({line:document.getElementById("camera-help").textContent,
      counts:["recognised","uncertain"].map(key=>document.getElementById(`legend-${key}`).getAttribute("data-count"))}));
    assert.equal(read.line.match(new RegExp(`^${PLAY}$`))?.[0],
      `Clues read (${read.counts[0]} recognised, ${read.counts[1]} uncertain). Not solved automatically while Editing is set to Play; capture to review or play.`,
      "the help line says why nothing is solved, with the legend's counts");
    await sleep(3000);
    const live=await page.evaluate(()=>{const preview=document.getElementById("live-preview");
      return {view:preview.dataset.view,overlay:preview.dataset.overlay,solution:Number(preview.dataset.solution),paused:document.getElementById("video").paused,
        legend:["recognised","uncertain","unknown","solution"].map(key=>document.getElementById(`legend-${key}`).getAttribute("data-count")),
        help:document.getElementById("camera-help").textContent,solvers:window.solversStarted,warm:liveApp.getState().solverWarm};});
    live.settings=await page.evaluate(()=>{
      const panel=document.getElementById("live-diagnostics"),node=key=>panel.querySelector(`[data-diagnostic="${key}"]`);
      node("prepare").click();try{return JSON.parse(node("preview").textContent).settings;}finally{node("clear").click();}
    });
    report.playCamera={read,live};
    assert.equal(live.view,"live","nothing freezes while Editing is set to Play");assert.equal(live.overlay,"outline");
    assert.equal(live.solution,0);assert.equal(live.paused,false);
    assert.equal(Number(live.legend[0])+Number(live.legend[1]),14,"the legend counts the reading");assert.equal(live.legend[3],null,"and no solution");
    assert.equal(live.solvers,0,"the camera started no solver");
    assert.equal(live.warm,true,"the page has its interpreter, warm, while the camera reads: it was not handed to the camera either");
    assert.doesNotMatch(live.help,SOLVE_LINES,"and the help line speaks of no solve, whichever line it is by then");
    assert.equal(live.settings.playing,true,"the export records Play");assert.equal(live.settings.autoSolve,true,"beside automatic solving, still ticked");
    await shutterAfterVerification(page);
    await page.waitForFunction(()=>/Picture saved in this browser/.test(document.getElementById("camera-help").textContent));
    assert.match(await page.textContent("#use-live-capture"),/Review captured clues/,"the shutter keeps the reading");
    report.playCamera.offered=await page.textContent("#use-live-capture");
    await page.click("#close-camera");
    assert.equal(await page.inputValue("#edit-tool"),"play","Play is still on with the camera closed");
    const interpreter=await page.evaluate(()=>({warm:liveApp.getState().solverWarm,started:window.solversStarted}));
    report.playCamera.interpreter=interpreter;
    assert.equal(interpreter.warm,true,"the page's interpreter is still warm with the camera closed: Check and Hint do not wait for Python again");
    assert.equal(interpreter.started,0,"and it is the one the page had before the camera: none was started from the tap on");
  },()=>page.evaluate(()=>{
    window.Worker=window.playWorker;
    const tool=document.getElementById("edit-tool");tool.value="value";tool.dispatchEvent(new Event("change",{bubbles:true}));
  }));
  report.checks.push("while Editing is set to Play the camera only reads, though automatic solving is ticked: the help line says why as the reading completes, the live video stays the display with the outline and legend counts, no solver starts and nothing freezes, and the export records Play; the shutter keeps the reading; the page's interpreter, warm before the camera opened, is the page's and warm while the camera reads and once it has closed");
}
// The live view never turns a reading (only a still photograph's is checked
// for a turn): aimed at the paper a quarter turn round, with real OCR, it
// neither solves nor freezes. The help line says the grid looks sideways, by
// the cue the still check reads its turns on, where it asked to move closer
// and then to wait for a clearer frame, which cannot help; the export says so
// too. Then the paper is upright again and the help line no longer watched.
async function pageLyingSideways(page,report) {
  await page.evaluate(()=>{
    window.liveMode="grid";window.liveTurn=90;
    const help=document.getElementById("camera-help"),log=window.turnLog=[];
    window.turnObserver?.disconnect();window.turnObserver=new MutationObserver(()=>log.push(help.textContent));
    turnObserver.observe(help,{childList:true,characterData:true,subtree:true});
  });
  await stepThenPutBack(report,"paper's turn after a page lying sideways",async()=>{
    await startLive(page);
    await page.waitForFunction(()=>/^The grid looks sideways\./.test(document.getElementById("camera-help").textContent),null,{timeout:150000});
    await sleep(3000);
    const sideways=await page.evaluate(()=>{const d=document.getElementById("live-preview").dataset;
      return {view:d.view,solution:Number(d.solution),counts:[d.recognised,d.uncertain,d.unknown],
        help:document.getElementById("camera-help").textContent,texts:[...new Set(turnLog)]};});
    sideways.events=await page.evaluate(()=>{
      const panel=document.getElementById("live-diagnostics"),node=key=>panel.querySelector(`[data-diagnostic="${key}"]`);
      node("prepare").click();try{return [...new Set(JSON.parse(node("preview").textContent).events.map(e=>e.reason))];}finally{node("clear").click();}
    });
    report.sideways=sideways;
    assert.equal(sideways.view,"live","a page lying sideways does not freeze");assert.equal(sideways.solution,0);
    assert.match(sideways.help,/^The grid looks sideways\. Turn the page or the phone a quarter turn/,"the help line still names the turn");
    assert.ok(!sideways.texts.some(text=>/^Waiting for a clearer frame|^Some printed marks could not be read|^No printed clues were read yet/.test(text)),
      `nor asked to move closer or wait for a clearer frame (${JSON.stringify(sideways.texts)})`);
    assert.ok(sideways.events.includes("grid-sideways"),`the export records the turn (${JSON.stringify(sideways.events)})`);
    await page.click("#close-camera");
  },()=>page.evaluate(()=>{window.liveTurn=0;window.turnObserver?.disconnect();}));
  report.checks.push("aimed at the paper a quarter turn round, the live view reads it as it lies and does not freeze; the help line and the export say the grid looks sideways, not to move closer or wait for a clearer frame");
}
// The camera panel's help line when the camera is opened again: the text the
// panel starts with (photo-flow.js CAMERA_START_HELP), not the last line of
// the session before, which a closed panel still holds. Until November 2026
// nothing set the line back, and a panel opened again showed that line until
// the camera wrote its first, once the video played: "Solution preview —
// frozen. …" after a session that froze, "The grid looks sideways. …" after
// the phase before this one. That phase's line is the old line here; on a
// page whose camera has not been opened yet, the phase opens it once first,
// up to the camera's aiming line, and closes it, for one (not at the first
// line that is not the starting text: in WebKit that can be the page's offer
// of Start preview, which the next opening may well write again). It does
// the same where the last session was closed with its canvas still named as
// the page names it, and closes its own session only once the canvas is
// named after what it shows (an outline, or more), in the page and in the
// run that sees that name (closeOnceNamed()), for the canvas's check below.
// The line
// is read as the tap is heard on the document, which is after the button's
// own handler and, with the suite's camera, which answers at once, after the
// panel is shown; and from the tap on the line is kept as it stands each time
// the page has written it, up to the camera's own first line, its aiming line
// (in WebKit the page's offer of Start preview can come before it). An
// observer is told once for a run of the page's script, so two writes in one
// run would be kept as one line, the second; each write of an opening ends a
// run of its own. The starting text is the first of the lines and the old
// line is none of them. Nothing here is timed. The listener hears one tap and
// the observer stops at the aiming line.
// The preview canvas is read with the line, since the owner's next choice of
// that month: what it says of itself, its accessible name and its marks (its
// data attributes), as the closed panel holds it and as the tap is heard. A
// session leaves its marks on it, and its picture's name. From the tap on it
// is the page's own again: named "Live camera preview" (live-camera.js
// PREVIEW_NAME), with no mark. Before that it kept both until the camera
// started, beside the new starting text. The closed panel's canvas must hold
// both, and a name that is not the page's own: a live view without an
// outline is named as the page names it, and after a session closed in that
// state a page whose tap never set the name would pass (the review's run,
// with a tap that took the marks and left the name: the phase's own session
// was closed at the aiming line then, before any outline).
// The page is then loaded afresh with its camera fixture, as since the phase
// came. Its session may have read and frozen by the time it is closed, and
// the canvas then kept that session's "frozen" mark and counts until the next
// session drew: the wait for a freeze in the phase after this one passed on
// such a mark at once, in WebKit on the hosted runner. The next opening's tap
// takes the marks away now, so no wait passes on an old one any more; the
// page is loaded afresh all the same, and the phases after this one start on
// a page that has had no camera session.
const CAMERA_START_HELP="Hold the whole grid steady. Recognition appears here.";
const CAMERA_PREVIEW_NAME="Live camera preview";
// What the phase leaves in the page to hear the tap and keep the lines, and
// what the canvas says of itself then and as this is left there.
// `aiming` is the source of a pattern for the camera's own first line. It
// runs in the page: web/tests/camera-opened-again.test.js runs it on a
// stand-in for one.
function watchOpening(aiming) {
  const help=document.getElementById("camera-help"),preview=document.getElementById("live-preview");
  const says=()=>({name:preview.getAttribute("aria-label"),marks:preview.getAttributeNames().filter(name=>name.startsWith("data-")).sort()});
  const seen=window.openedAgain={tap:null,canvas:{closed:says(),tap:null},lines:[],aimed:false};
  const watch=new MutationObserver(()=>{
    seen.lines.push(help.textContent);
    if(new RegExp(aiming).test(help.textContent)){seen.aimed=true;watch.disconnect();}
  });
  watch.observe(help,{childList:true,characterData:true,subtree:true});
  document.addEventListener("click",function heard(event){
    if(!event.target?.closest?.("#camera"))return;
    seen.tap=help.textContent;seen.canvas.tap=says();document.removeEventListener("click",heard);
  });
}
// The camera's aiming line, whichever of its three (live-camera.js aiming()).
const AIMING_LINE="^Hold the grid steady\\. Recognition (and solution )?appears? here automatically\\.$|^Automatic reading is switched off\\.";
// Closes the camera once its preview canvas is named after what it shows,
// and says whether it has: the phase waits on it for the session of its own.
// `own` is the page's own name for the canvas. The close is in the page, in
// the run that sees the name, because a live view goes back to the page's own
// name whenever its outline is no longer current (no frame for half a second,
// or a sample two seconds old): a close one call later could fall on that,
// and leave the canvas the very name this session is there to replace (the
// review's reading; in fifteen closes it measured, none did). It runs in the
// page: web/tests/camera-opened-again.test.js runs it on a stand-in for one.
function closeOnceNamed(own) {
  if(document.getElementById("live-preview").getAttribute("aria-label")===own)return false;
  document.getElementById("close-camera").click();
  return true;
}
async function openedAgain(page,report,base) {
  await page.evaluate(()=>{window.liveMode="grid";});
  if(await page.textContent("#camera-help")===CAMERA_START_HELP||await page.getAttribute("#live-preview","aria-label")===CAMERA_PREVIEW_NAME){
    await page.evaluate(watchOpening,AIMING_LINE);
    await startLive(page);
    await page.waitForFunction(()=>openedAgain.aimed===true,null,{timeout:150000});
    await page.waitForFunction(closeOnceNamed,CAMERA_PREVIEW_NAME,{timeout:150000});
  }
  const old=await page.textContent("#camera-help");
  assert.ok(old&&old!==CAMERA_START_HELP,`the closed panel holds the last line of the session before (${JSON.stringify(old)})`);
  await page.evaluate(watchOpening,AIMING_LINE);
  await startLive(page);
  await page.waitForFunction(()=>openedAgain.aimed===true,null,{timeout:150000});
  const opened=await page.evaluate(()=>window.openedAgain);
  report.openedAgain={old,...opened};
  assert.equal(opened.tap,CAMERA_START_HELP,"the tap that opens the camera again sets the panel's starting text");
  assert.equal(opened.lines[0],CAMERA_START_HELP,"and it is the first line written from that tap on");
  // The last line kept is the camera's aiming line, which is the old line too where the session before left no other.
  assert.ok(!opened.lines.slice(0,-1).includes(old),`the old line is not written again before the camera's own first line (${JSON.stringify(opened.lines)})`);
  assert.ok(opened.canvas.closed.marks.length>0&&opened.canvas.closed.name!==CAMERA_PREVIEW_NAME,`the closed panel's canvas holds the marks of the session before, and a name that is not the page's own (${JSON.stringify(opened.canvas.closed)})`);
  assert.deepEqual(opened.canvas.tap,{name:CAMERA_PREVIEW_NAME,marks:[]},"the tap sets the preview canvas back: the page's own name, and none of the marks of the session before");
  await page.click("#close-camera");
  await idlePage(page,base);await fixture(page);
  report.checks.push("a camera opened again starts with the panel's starting text: the tap sets it, it is the first line written from the tap on, and the line of the session before is not written again before the camera's own first line; and the tap sets the preview canvas back, to the page's own name and no mark of the session before");
}
async function run() {
  const server=await serve();
  try {
    await engines("live-camera.json",async(page,report,name)=>{
      report.checks=[];
      const time=phaseTimer(report,name);
      try {
        await time("viewfinder layers",()=>layersAtEachScreen(page,report,server.base));
        await time("live solve",async()=>{
        await idlePage(page,server.base);const accepted=await page.evaluate(()=>liveApp.getState());await fixture(page);
        await recordPreviewDraws(page);await solveLive(page);
        // The video was the display while aiming and reading: the one camera
        // frame on the canvas is the frozen one, drawn by the render that froze.
        const draws=await page.evaluate(()=>previewDraws);report.previewDraws=draws;
        assert.deepEqual(draws,[{view:"live",source:"HTMLCanvasElement"}],"no camera-frame paint before the freeze, exactly one at it");
        assert.equal(await page.locator("#live-preview").getAttribute("data-overlay"),"composition");
        assert.equal(await page.locator("#camera-panel").isVisible(),true);
        assert.equal(await page.evaluate(()=>liveTestStream.getTracks()[0].readyState),"live");
        assert.deepEqual(await page.evaluate(()=>liveApp.getState().puzzle),accepted.puzzle);
        assert.equal(await page.evaluate(()=>liveApp.getState().result),null,"live solving must not accept or reveal the editor puzzle");
        const counts=await page.locator("#live-preview").evaluate(c=>({...c.dataset}));
        assert.equal(Number(counts.recognised)+Number(counts.uncertain),14);assert.equal(Number(counts.solution),2);assert.equal(Number(counts.unknown),0);
        assert.match(await page.textContent("#camera-help"),/preview/i);
        const panel=await page.locator("#camera-panel").boundingBox();assert.ok(panel.height<=934&&panel.width<=432);
        report.checks.push("real streamed 4x4 Sudoku is detected, recognised and solved over the live view without accepting the editor state");
        const frozen=await frozenState(page);report.frozen=frozen;
        assert.equal(frozen.view,"frozen");assert.equal(frozen.panel,"frozen");
        assert.equal(frozen.clear,true,"Clear is offered");assert.equal(frozen.chip,true,"the Frozen chip is shown");assert.equal(frozen.restart,false);
        assert.ok(frozen.chipContrast>=4.5,`the chip's text has AA contrast (${frozen.chipContrast}:1)`);
        assert.equal(frozen.paused,true);assert.equal(frozen.visibility,"visible","the paused video stays visible behind the opaque still: WebKit gives a new player on an invisible video no frame");
        assert.equal(frozen.attached,true,"and still attached to its stream, ready to play again");
        assert.deepEqual(frozen.tracks,[{enabled:true,ready:"live"}],"the camera stays on while frozen");
        assert.match(frozen.help,/frozen/);
        const still=await page.locator("#live-preview").evaluate(c=>c.toDataURL());
        await sleep(1000);
        assert.equal(await page.locator("#live-preview").evaluate(c=>c.toDataURL()),still,"the frozen picture does not change");
        report.checks.push("the solved view freezes until Clear: video paused behind the still and still attached, camera track kept on and enabled");
        await page.screenshot({path:`browser-artifacts/${name}-live-camera.png`});
        });
        await time("capture and diagnostics",async()=>{
        // The visible composition is frozen, stored and restorable, not redrawn
        // using a later video frame or by OCR of the already-painted numbers.
        await page.evaluate(() => {
          const panel = document.getElementById("live-diagnostics"), node = key => panel.querySelector(`[data-diagnostic="${key}"]`);
          node("prepare").click(); node("image-toggle").checked = true; node("image-toggle").dispatchEvent(new Event("change"));
          if (node("download").disabled) throw Error("Live diagnostic image should be available before capture");
        });
        const shown=await page.locator("#live-preview").evaluate(c=>c.toDataURL());await page.click("#take-photo");
        await page.waitForFunction(()=>/Picture saved in this browser/.test(document.getElementById("camera-help").textContent));
        assert.equal(await page.evaluate(()=>liveTestStream.getTracks().every(t=>t.readyState==="ended")),true);
        assert.equal(await page.locator("#live-preview").evaluate(c=>c.toDataURL()),shown);
        assert.equal(await page.evaluate(()=>previewDraws.length),1,"a frozen capture paints nothing: the canvas is the stored picture");
        assert.equal(await page.locator("#camera-panel").getAttribute("data-view"),"captured");
        assert.equal(await page.locator("#clear-freeze").isVisible(),false);
        const stored=await page.evaluate(async()=>{
          const record=await (await import("./capture-store.js")).loadCapture();
          return await new Promise(resolve=>{const reader=new FileReader();reader.onload=()=>resolve(reader.result);reader.readAsDataURL(record.blob);});
        });assert.equal(stored,shown);
        assert.equal(await page.locator("#camera-panel").isVisible(),true,"saving stays on this screen");
        await page.click("#use-live-capture");
        assert.equal((await page.evaluate(()=>liveApp.getState())).needsReview,true);assert.equal((await page.evaluate(()=>liveApp.getState())).result,null);
        report.captureDiagnostic = await page.evaluate(async () => {
          const panel = document.getElementById("scan-diagnostics"), node = key => panel.querySelector(`[data-diagnostic="${key}"]`);
          for (const id of ["scan-diagnostics", "live-diagnostics"]) {
            const p = document.getElementById(id);
            if (p.querySelector('[data-diagnostic="image-toggle"]').checked ||
                p.querySelector('[data-diagnostic="image"]').hasAttribute("src")) throw Error("Capture handoff retained old image consent");
          }
          node("prepare").click(); const metadata = JSON.parse(node("preview").textContent);
          if (metadata.source !== "photo" || !metadata.readingVerifiedForImage || metadata.privacy.includesImage || metadata.image)
            throw Error("Capture diagnostic provenance or default privacy is wrong");
          node("image-toggle").checked = true; node("image-toggle").dispatchEvent(new Event("change"));
          if (node("download").disabled) throw Error(node("error").textContent);
          const img = new Image(); img.src = node("image").src; await img.decode();
          const c = document.createElement("canvas"); c.width = img.naturalWidth; c.height = img.naturalHeight;
          const ctx = c.getContext("2d"); ctx.drawImage(img, 0, 0); const pixels = ctx.getImageData(0, 0, c.width, c.height).data;
          let coloured = 0; for (let i = 0; i < pixels.length; i += 4)
            if (Math.max(pixels[i], pixels[i+1], pixels[i+2]) - Math.min(pixels[i], pixels[i+1], pixels[i+2]) > 25) coloured++;
          c.width = c.height = 0;
          if (coloured) throw Error("Diagnostic image contains coloured annotations, not the raw capture");
          const result = { source: metadata.source, verified: metadata.readingVerifiedForImage,
            defaultImage: metadata.privacy.includesImage, freshOptIn: JSON.parse(node("preview").textContent).privacy.includesImage,
            annotatedPixels: coloured };
          node("clear").click(); return result;
        });
        report.checks.push("captured-photo diagnostic handoff resets image consent; fresh opt-in exports raw pixels without solution annotations");
        await page.click("#solve");assert.equal(await page.locator("#confirm-dialog").isVisible(),true);await page.click("#confirm-back");
        report.checks.push("shutter preserves exact visible pixels in IndexedDB; importing its raw readings still requires review");
        });
        await time("saved picture reload and deletion",async()=>{
        await page.reload();await page.waitForSelector('body[data-ready="true"]');
        await page.waitForSelector("#saved-capture-image");assert.equal(await page.locator("#saved-capture").isVisible(),true);
        await page.click("#delete-capture");await page.waitForFunction(()=>document.getElementById("saved-capture").hidden);
        await page.reload();await page.waitForSelector('body[data-ready="true"]');
        assert.equal(await page.evaluate(async()=>(await (await import("./capture-store.js")).loadCapture())??null),null);
        report.checks.push("saved PNG survives reload; explicit deletion persists");
        });
        await time("moving away, Clear and closing",async()=>{
        await page.evaluate(async()=>{window.liveApp=await import("./app.js");});await fixture(page);await solveLive(page);
        const calls=await page.evaluate(()=>liveGetUserMediaCalls);
        await page.evaluate(()=>{window.liveMode="blank";});
        await sleep(1500);
        assert.ok(Number(await page.locator("#live-preview").getAttribute("data-solution"))>0,"moving away keeps the frozen solution");
        await page.click("#clear-freeze");
        await page.waitForFunction(()=>document.getElementById("live-preview").dataset.view==="live");
        await page.waitForFunction(()=>Number(document.getElementById("live-preview").dataset.solution)===0);
        const live=await frozenState(page);
        assert.equal(live.panel,"live");assert.equal(live.clear,false);assert.equal(live.chip,false);
        assert.equal(live.paused,false);assert.equal(live.visibility,"visible");
        assert.equal(live.attached,true,"Clear plays the stream that stayed attached");
        assert.deepEqual(live.tracks,[{enabled:true,ready:"live"}]);
        assert.equal(await page.evaluate(()=>liveGetUserMediaCalls),calls,"Clear plays the camera that stayed on");
        assert.equal(await page.evaluate(()=>document.activeElement.id),"take-photo");
        await sleep(1500);
        assert.equal(Number(await page.locator("#live-preview").getAttribute("data-solution")),0,"the old solution does not return");
        await page.click("#close-camera");assert.equal(await page.evaluate(()=>liveTestStream.getTracks().every(t=>t.readyState==="ended")),true);
        report.checks.push("moving away keeps the frozen solution; Clear returns to the live camera without a new permission request; closing stops the stream");
        });
        await time("frozen, camera off",async()=>{
        await page.evaluate(()=>{window.liveMode="grid";});await solveLive(page);
        const shown=await page.locator("#live-preview").evaluate(c=>c.toDataURL()), calls=await page.evaluate(()=>liveGetUserMediaCalls);
        await hidePage(page);
        assert.equal(await page.evaluate(()=>liveTestStream.getTracks().every(t=>t.readyState==="ended")),true,"hiding the app turns the camera off");
        const off=await frozenState(page);
        assert.equal(off.view,"frozen");assert.equal(off.clear,true);assert.equal(off.attached,false);
        assert.deepEqual(off.tracks,[{enabled:true,ready:"ended"}]);
        assert.match(off.help,/turned off while the app was in the background/);
        assert.equal(await page.locator("#camera-panel").isVisible(),true);
        assert.equal(await page.locator("#live-preview").evaluate(c=>c.toDataURL()),shown,"the frozen picture stays");
        await page.click("#clear-freeze");
        await page.waitForFunction(()=>document.getElementById("live-preview").dataset.view==="live");
        assert.equal(await page.evaluate(()=>liveGetUserMediaCalls),calls+1,"Clear asks for the camera again");
        assert.deepEqual((await frozenState(page)).tracks,[{enabled:true,ready:"live"}]);
        // The same grid is read and frozen again; Save picture keeps that
        // frozen picture although the camera was turned off meanwhile.
        await page.waitForFunction(()=>document.getElementById("live-preview").dataset.view==="frozen",null,{timeout:150000});
        await hidePage(page);
        const frozen=await page.locator("#live-preview").evaluate(c=>c.toDataURL());
        await page.click("#take-photo");
        await page.waitForFunction(()=>/Picture saved in this browser/.test(document.getElementById("camera-help").textContent));
        const stored=await page.evaluate(async()=>{
          const record=await (await import("./capture-store.js")).loadCapture();
          return await new Promise(resolve=>{const reader=new FileReader();reader.onload=()=>resolve(reader.result);reader.readAsDataURL(record.blob);});
        });assert.equal(stored,frozen,"the stored PNG is the frozen picture");
        await page.click("#close-camera");
        report.checks.push("hiding the app while frozen turns the camera off but keeps the solution; Clear asks for the camera again; Save picture keeps a frozen picture without a camera");
        });
        await time("320 px",()=>narrowScreen(page,report));
        await time("live capture with automatic solving off",()=>captureWithoutAutoSolve(page,report));
        await time("the camera in Play",()=>readsOnlyInPlay(page,report));
        await time("a page lying sideways",()=>pageLyingSideways(page,report));
        await time("a camera opened again",()=>openedAgain(page,report,server.base));
        await time("the freeze's wait, off by default and on through its checkbox",async()=>{
          // "Wait up to 3 s for clearer clues before freezing" is off by
          // default: a solved reading with a yellow clue a retry could still
          // read freezes at once, as on master. Ticked through the real
          // checkbox the setting is saved and restored after a reload, and the
          // same reading then holds the freeze for three seconds with the
          // wait's text. The reading is stubbed with such a clue and every
          // retry finds no new evidence, so the wait runs its full time.
          const settingsOpen=async()=>{if(!await page.locator("#layout-settings").evaluate(d=>d.open))await page.click("#layout-settings > summary");};
          // A live scan of the stubbed reading up to its freeze: the help
          // line's texts and the freeze with their times, the frozen counts,
          // and the scan's diagnostic report, whose events time the solver's
          // answer and the freeze on the page's own clock.
          const scanToFreeze=async()=>{
            await page.evaluate(async()=>{
              const {Scanner}=await import("./scanner.js"),{makePuzzle}=await import("./model.js");
              Scanner.prototype.read=async()=>{const puzzle=makePuzzle("sudoku",4);puzzle.cells=[1,2,3,4,3,null,1,2,2,1,null,3,4,3,2,1];
                return {puzzle,cellUncertain:[0],cageUncertain:[],markedCells:[0,1,2,3,4,6,7,8,9,11,12,13,14,15],needsReview:true,notes:[],rectified:livePaper};};
              Scanner.prototype.readCells=async()=>({identicalCrops:true,ocrStats:{calls:0}});
              const help=document.getElementById("camera-help"),preview=document.getElementById("live-preview"),log=window.freezeWaitLog=[];
              for (const observer of window.freezeWaitObservers??[]) observer.disconnect();
              window.freezeWaitObservers=[new MutationObserver(()=>log.push({at:performance.now(),help:help.textContent})),
                new MutationObserver(()=>{if(preview.dataset.view==="frozen")log.push({at:performance.now(),frozen:true});})];
              freezeWaitObservers[0].observe(help,{childList:true,characterData:true,subtree:true});
              freezeWaitObservers[1].observe(preview,{attributes:true,attributeFilter:["data-view"]});
            });
            await startLive(page);
            await page.waitForFunction(()=>document.getElementById("live-preview").dataset.view==="frozen",null,{timeout:150000});
            const log=await page.evaluate(()=>freezeWaitLog),counts=await page.locator("#live-preview").evaluate(c=>({...c.dataset}));
            const diagnostic=await page.evaluate(()=>{
              const panel=document.getElementById("live-diagnostics"),node=key=>panel.querySelector(`[data-diagnostic="${key}"]`);
              node("prepare").click();try{return JSON.parse(node("preview").textContent);}finally{node("clear").click();}
            });
            await page.click("#close-camera");
            assert.equal(Number(counts.uncertain),1,"the yellow clue stays flagged in the frozen picture");assert.equal(Number(counts.solution),2);
            const frozenAt=diagnostic.events.findIndex(e=>e.reason==="frozen"),solved=diagnostic.events.slice(0,Math.max(0,frozenAt)).findLast(e=>e.reason==="unique");
            const waiting=log.find(e=>/^Solution found — hold the grid steady/.test(e.help??"")),frozen=log.find(e=>e.frozen);
            return {settings:diagnostic.settings,events:diagnostic.events.map(e=>e.reason),transport:diagnostic.tracking?.transport??null,
              solvedToFrozenMs:frozenAt>=0&&solved?Math.round(diagnostic.events[frozenAt].milliseconds-solved.milliseconds):null,
              heldMs:waiting?Math.round(frozen.at-waiting.at):null,texts:[...new Set(log.map(e=>e.help).filter(Boolean))]};
          };
          assert.equal(await page.locator("#freeze-wait").isChecked(),false,"off by default");
          const off=await scanToFreeze();report.freezeWait={off};
          assert.equal(off.settings.freezeWait,false,"the scan's diagnostics record the default");
          // The report names the pixel transport tracking used, also after the
          // freeze reset the tracker: a bitmap read back in the worker in
          // Chromium, whichever its handshake decided in another engine.
          assert.ok(["bitmap","imagedata"].includes(off.transport),`the scan's diagnostics name its tracking transport after the freeze (${off.transport})`);
          if(name==="chromium")assert.equal(off.transport,"bitmap","Chromium tracks on bitmaps read back in the worker");
          // Ticked, the freeze waits three seconds from the solved reading's
          // first render, a heartbeat after the answer at most. Off, it does
          // not wait for the retries; the wait for a frame at most half a
          // second old applies either way, so the bound leaves room for it.
          assert.ok(off.solvedToFrozenMs!==null,`the diagnostics time the solver's answer and the freeze (${JSON.stringify(off.events)})`);
          assert.ok(off.solvedToFrozenMs<2000,`by default the view froze ${off.solvedToFrozenMs} ms after the solver's answer, without waiting for the yellow clue's retries (${JSON.stringify(off.texts)})`);
          await settingsOpen();await page.check("#freeze-wait");
          assert.equal(await page.evaluate(()=>JSON.parse(localStorage.getItem("gridpuzzle-settings-v2"))["freeze-wait"]),true,"ticking it saves it");
          await idlePage(page,server.base);await fixture(page);
          assert.equal(await page.locator("#freeze-wait").isChecked(),true,"a reload restores it");
          const on=await scanToFreeze();report.freezeWait.on=on;
          assert.ok(on.heldMs!==null,`the wait's text is shown (${JSON.stringify(on.texts)})`);
          assert.ok(on.heldMs>=2500,`the freeze waited ${on.heldMs} ms for the yellow clue's retries`);
          assert.equal(on.settings.freezeWait,true,"the scan's diagnostics record the setting");
          // Off again through the checkbox, with the reader restored, as the
          // phases after this one expect.
          await settingsOpen();await page.uncheck("#freeze-wait");
          assert.equal(await page.evaluate(()=>JSON.parse(localStorage.getItem("gridpuzzle-settings-v2"))["freeze-wait"]),false);
          await idlePage(page,server.base);await fixture(page);
          report.checks.push("the freeze's wait for clearer clues is off by default, and a solved reading with a retryable yellow clue then freezes without waiting for its retries; ticked through its checkbox it is saved, restored after a reload and recorded in the diagnostics, and holds the same reading for three seconds with the wait's text");
        });
        await time("a captured reading's review in the editor",async()=>{
          // Review captured clues copies the capture's own review into the
          // editor: the frozen picture's yellow clue is the board's highlighted
          // cell, and the reading's note comes with it. The reading is stubbed
          // with one flagged clue, as for the freeze's wait above, since the
          // fixture's own reading may flag none.
          await page.evaluate(async()=>{
            const {Scanner}=await import("./scanner.js"),{makePuzzle}=await import("./model.js");
            Scanner.prototype.read=async()=>{const puzzle=makePuzzle("sudoku",4);puzzle.cells=[1,2,3,4,3,null,1,2,2,1,null,3,4,3,2,1];
              return {puzzle,cellUncertain:[0],cageUncertain:[],markedCells:[0,1,2,3,4,6,7,8,9,11,12,13,14,15],needsReview:true,
                notes:["The stubbed reading's own note."],rectified:livePaper};};
            Scanner.prototype.readCells=async()=>({identicalCrops:true,ocrStats:{calls:0}});
          });
          await startLive(page);
          await page.waitForFunction(()=>document.getElementById("live-preview").dataset.view==="frozen",null,{timeout:150000});
          const yellow=Number(await page.locator("#live-preview").getAttribute("data-uncertain"));
          await page.click("#take-photo");
          await page.waitForFunction(()=>!document.getElementById("use-live-capture").hidden);
          assert.match(await page.textContent("#use-live-capture"),/Review captured clues/);
          await page.click("#use-live-capture");
          const editor=await page.evaluate(()=>{const s=liveApp.getState();return {cellUncertain:s.cellUncertain,needsReview:s.needsReview,
            highlighted:[...document.querySelectorAll("#board g.board-cell.uncertain")].length,note:document.getElementById("review-note").textContent};});
          report.capturedReview={yellow,...editor};
          assert.equal(yellow,1,"the frozen picture shows the stubbed reading's yellow clue");
          assert.equal(editor.highlighted,yellow,"the editor highlights as many cells as the captured picture shows yellow");
          assert.deepEqual(editor.cellUncertain,[0]);assert.equal(editor.needsReview,true);
          assert.match(editor.note,/The stubbed reading's own note\./);
          await idlePage(page,server.base);await fixture(page);
          report.checks.push("Review captured clues highlights in the editor the clue the captured picture shows yellow, with the reading's note, under review");
        });
        for(const outcome of ["turned","as it lies"])await time(`a captured reading that looks upside down, read again ${outcome}`,async()=>{
          // A live reading that shows the half-turn cue (upright-shaped glyphs,
          // confident digits but fewer than half of them, none a 2 or a 3)
          // reaches the editor with every digit highlighted under the note that
          // the page may be upside down, while the editor reads the captured
          // still again as a photograph. That reading is held until released
          // here: taken turned, it replaces the board under review; read the way
          // it lies, the capture keeps only its own flags and note, after a
          // first note that the page may still be turned (Rotate). Either way
          // the check's task ends.
          await page.evaluate(async(outcome)=>{
            const {Scanner}=await import("./scanner.js"),{makePuzzle}=await import("./model.js");
            const cells=[1,2,3,4,3,null,1,2,2,1,null,3,4,3,2,1],flagged=cells.flatMap((n,i)=>n===2||n===3?[i]:[]);
            let release;const held=new Promise(resolve=>{release=resolve;});
            window.checkReads=[];window.releaseCheck=()=>release();
            Scanner.prototype.read=async function(image,corners,type,rows,cols,onProgress,options={}){
              const puzzle=makePuzzle("sudoku",4);
              if(options.orient===false){
                puzzle.cells=[...cells];
                return {puzzle,cellUncertain:flagged,uncertain:flagged,cageUncertain:[],markedCells:cells.flatMap((n,i)=>n===null?[]:[i]),
                  entries:cells.flatMap((n,cell)=>n===null?[]:[{kind:"value",cell,text:String(n),confidence:flagged.includes(cell)?40:95,h:30,w:20}]),
                  needsReview:true,notes:["The stubbed live reading's note."],rectified:livePaper};
              }
              checkReads.push(options.orient);await held;
              puzzle.cells=outcome==="turned"?[2,null,4,3,4,3,null,1,1,4,3,null,3,2,1,4]:[...cells];
              return {puzzle,turns:outcome==="turned"?2:0,cellUncertain:[],uncertain:[],cageUncertain:[],needsReview:false,rectified:livePaper,
                notes:outcome==="turned"?["The photograph was upside down: its digits read clearly better turned half a turn, so the crop corners were turned with it. Check the clues against the photograph."]:[]};
            };
            Scanner.prototype.readCells=async()=>({identicalCrops:true,ocrStats:{calls:0}});
          },outcome);
          await startLive(page);
          await page.waitForFunction(()=>document.getElementById("live-preview").dataset.view==="frozen",null,{timeout:150000});
          await page.click("#take-photo");
          await page.waitForFunction(()=>!document.getElementById("use-live-capture").hidden);
          await page.click("#use-live-capture");
          await page.waitForFunction(()=>checkReads.length===1);
          const editor=()=>page.evaluate(()=>{const s=liveApp.getState();return {cells:s.puzzle.cells,cellUncertain:s.cellUncertain.sort((a,b)=>a-b),
            needsReview:s.needsReview,busy:s.busy,highlighted:document.querySelectorAll("#board g.board-cell.uncertain").length,
            note:document.getElementById("review-note").textContent,status:document.getElementById("status-text").textContent,
            stop:!document.getElementById("stop").hidden,solve:!document.getElementById("solve").disabled};});
          const checking=await editor(),digits=[0,1,2,3,4,6,7,8,9,11,12,13,14,15];
          assert.notEqual(await page.evaluate(()=>checkReads[0]),false,"the still is read with orientation on");
          assert.deepEqual(checking.cellUncertain,digits,"every digit is highlighted while the check runs");
          assert.equal(checking.highlighted,digits.length);
          assert.match(checking.note,/The page may be upside down in the captured picture, so every digit read is highlighted\. Adjust scan → Read puzzle checks which way up it is\./);
          assert.match(checking.note,/The stubbed live reading's note\./);
          assert.equal(checking.status,"Checking which way up the captured picture is…");
          assert.deepEqual([checking.busy,checking.stop,checking.solve],[true,true,false],"the check is a running task");
          await page.evaluate(()=>releaseCheck());
          await page.waitForFunction(()=>!liveApp.getState().busy);
          const after=await editor();
          report.capturedTurnCheck={...report.capturedTurnCheck,[outcome]:{checking,after}};
          assert.deepEqual([after.busy,after.stop,after.solve],[false,false,true],"the check's task ended");
          assert.equal(after.needsReview,true);
          if(outcome==="turned"){
            assert.deepEqual(after.cells,[2,null,4,3,4,3,null,1,1,4,3,null,3,2,1,4]);
            assert.deepEqual(after.cellUncertain,[]);assert.equal(after.highlighted,0);
            assert.match(after.note,/The photograph was upside down/);assert.doesNotMatch(after.note,/The page may be/);
            assert.equal(after.status,"Captured clues read again, turned the right way up.");
          }else{
            assert.deepEqual(after.cells,[1,2,3,4,3,null,1,2,2,1,null,3,4,3,2,1]);
            assert.deepEqual(after.cellUncertain,[1,2,4,7,8,11,13,14]);assert.equal(after.highlighted,8);
            assert.match(after.note,/The stubbed live reading's note\./);assert.doesNotMatch(after.note,/The page may be/);
            assert.match(after.note,/The live reading suggested that the page may be upside down, but the check kept the captured picture the way it lies\. If its numbers do not stand upright, Adjust scan → Rotate until they do, then Read puzzle\.\n(.|\n)*The stubbed live reading's note\./,
              "first a note that the page may still be turned, pointing to Rotate");
            assert.equal(after.status,"Captured clues ready for review.");
          }
          await idlePage(page,server.base);await fixture(page);
          report.checks.push(`a captured reading that looks upside down reaches the editor with every digit highlighted under the turn note while its still is read again; read ${outcome}, ${outcome==="turned"?"the turned reading replaces it under review":"it keeps its own flags and note, after a note that the page may still be turned"}, and the check's task ends`);
        });
        await time("unread evidence",async()=>{
        // Controlled unread evidence must remain red and block blue guesses.
        await page.evaluate(async()=>{
          window.liveMode="grid";
          const { Scanner }=await import("./scanner.js"),{makePuzzle}=await import("./model.js");
          Scanner.prototype.read=async()=>{const puzzle=makePuzzle("sudoku",4);puzzle.cells=[1,2,3,4,3,null,1,2,2,1,null,3,4,3,2,1];
            return {puzzle,cellUncertain:[0,5],cageUncertain:[],markedCells:[0,5],needsReview:true,notes:[],rectified:livePaper};};
        });
        // Read the counts inside the wait: a fallback frame between the wait and
        // a second read would clear them on a loaded machine.
        await startLive(page);
        const unclear=await (await page.waitForFunction(()=>{const d=document.getElementById("live-preview").dataset;
          return Number(d.uncertain)>0 ? {...d} : false;})).jsonValue();
        assert.ok(Number(unclear.recognised)>0&&Number(unclear.uncertain)>0&&Number(unclear.unknown)>0);
        assert.equal(Number(unclear.solution),0);await page.click("#close-camera");
        report.checks.push("green/yellow/red readings remain distinct and an unread printed clue is never replaced by a blue guess");
        });
        await time("capture without a live reading",async()=>{
        // With automatic reading paused there is no live transcription, but the
        // shutter must still lead somewhere: the exact frame enters the crop editor.
        await page.evaluate(()=>{document.getElementById("auto-capture").checked=false;});
        await startLive(page);
        await page.waitForFunction(()=>/Automatic reading is paused/.test(document.getElementById("camera-help").textContent));
        await page.click("#take-photo");
        await page.waitForFunction(()=>!document.getElementById("use-live-capture").hidden);
        assert.match(await page.textContent("#use-live-capture"),/Crop and read/);
        await page.click("#use-live-capture");
        await page.waitForFunction(()=>document.getElementById("status-text").textContent==="Grid found.");
        assert.equal(await page.locator("#camera-panel").isHidden(),true);
        assert.equal(await page.locator("#photo-panel").isVisible(),true);
        assert.equal(await page.locator("#crop-canvas").isVisible(),true);assert.match(await page.textContent("#status-detail"),/Detected 4/);
        await page.evaluate(()=>{document.getElementById("auto-capture").checked=true;});
        report.checks.push("a capture without a live reading opens the crop editor with the detected grid");
        });
        // Keep the real canvas MediaStream and real grid detector. Delay one
        // detector call to exercise settings cancellation and bounded recovery.
        for (const recovery of ["settings", "deadline"]) await time(`detector recovery: ${recovery}`,async()=>{
          await page.evaluate(async () => {
            const { Scanner } = await import("./scanner.js");
            window.originalLiveDetect ??= Scanner.prototype.detect;
            window.recoveryDetectCalls = 0;
            window.delayedDetect = null;
            Scanner.prototype.detect = function (...args) {
              if (++window.recoveryDetectCalls === 1)
                return new Promise((resolve, reject) => { window.delayedDetect = { resolve, reject }; });
              return originalLiveDetect.apply(this, args);
            };
          });
          await startLive(page);
          await page.waitForFunction(() => Boolean(window.delayedDetect));
          if (recovery === "settings")
            await page.evaluate(() => { document.getElementById("puzzle-type").value = "sudoku"; });
          await page.waitForFunction(() => Number(document.getElementById("live-preview").dataset.uncertain) > 0, null, { timeout: 20000 });
          assert.ok(await page.evaluate(() => recoveryDetectCalls >= 2));
          // The recovery UI may legitimately progress from "unread clue" to
          // "waiting for a clearer frame" while this obsolete promise settles.
          // Observe every mutation, including removed/transient text, rather
          // than freezing a status sampled on a different video frame.
          const observed = await page.evaluate(async () => {
            const help = document.getElementById("camera-help"), seen = [help.textContent];
            const collect = records => {
              for (const record of records) {
                if (record.oldValue !== null) seen.push(record.oldValue);
                for (const node of [...record.addedNodes, ...record.removedNodes]) seen.push(node.textContent);
              }
              seen.push(help.textContent);
            };
            const observer = new MutationObserver(collect);
            observer.observe(help, { childList: true, characterData: true, characterDataOldValue: true, subtree: true });
            try {
              delayedDetect.reject(Error("Obsolete detector failure"));
              await new Promise(resolve => setTimeout(resolve, 350));
              collect(observer.takeRecords());
              return [...new Set(seen)].filter(Boolean);
            } finally { observer.disconnect(); }
          });
          assert.ok(observed.length > 0, "camera status remains available after detector recovery");
          assert.ok(observed.every(message => !message.includes("Obsolete detector failure")),
            "a retired detector error must never reach the UI, even transiently");
          (report.detectorRecoveryStatuses ??= []).push({ recovery, observed });
          assert.equal(await page.locator("#camera-panel").isVisible(), true);
          assert.equal(await page.evaluate(() => liveTestStream.getTracks()[0].readyState), "live");
          await page.click("#close-camera");
        });
        report.checks.push("settings changes and detection deadlines recover from a stalled detector without stopping video or accepting its late error");
        report.reviewSafety=await time("review safety",()=>
          require("./review_safety_regressions.cjs")(page,(phase,run)=>time(`review safety / ${phase}`,run),report));
        report.checks.push("single-clue changes retire pending and solved overlays; faint clues retain ink evidence; deleted PNGs stay deleted after reload");
        console.log(`${name}: live camera and capture regressions passed`);
      } catch(error){
        await readAfterFailure(page,report);
        throw error;
      }
    });
  } finally{server.close();}
}
module.exports = { run, readAfterFailure, stepThenPutBack, layersAtEachScreen, narrowScreen, captureWithoutAutoSolve, readsOnlyInPlay,
  pageLyingSideways, openedAgain, watchOpening, closeOnceNamed, CAMERA_START_HELP, CAMERA_PREVIEW_NAME, AIMING_LINE };
main(module,run);
