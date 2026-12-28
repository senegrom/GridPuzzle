import test from "node:test";
import assert from "node:assert/strict";
import { makePuzzle } from "../model.js";
import { overlayCells, previewBlocker, SCAN_COLOURS, drawLiveOverlay, drawPreviewBar } from "../live-overlay.js";
import { createLiveSession } from "../live-session.js";
import { createLiveSolver } from "../live-solver.js";
import { recognitionLoading } from "../not-loaded.js";
import { signatureIdentity } from "./frame-identity.js";

const tick = () => new Promise((resolve) => setImmediate(resolve));
function deferred() { let resolve, reject; const promise = new Promise((a,b)=>{resolve=a;reject=b;}); return {promise,resolve,reject}; }
function found() { const puzzle=makePuzzle("latinsquare",2);puzzle.cells=[1,null,null,1];return {puzzle,cellUncertain:[],cageUncertain:[],markedCells:[0,3],needsReview:true,notes:[]}; }
const unique = {status:"unique",complete:true,solutions:[{cells:[1,2,2,1]}]};

test("live colours distinguish readings, uncertainty, unresolved cells and solution entries",()=>{
 const f=found();f.cellUncertain=[3];
 assert.deepEqual(overlayCells(f).map(c=>c.kind),["recognised","uncertain"]);
 assert.deepEqual(overlayCells(f,unique).map(c=>c.kind),["recognised","solution","solution","uncertain"]);
 assert.equal(SCAN_COLOURS.recognised,"#22c55e");assert.equal(SCAN_COLOURS.uncertain,"#facc15");
 assert.equal(SCAN_COLOURS.unknown,"#ef4444");assert.equal(SCAN_COLOURS.solution,"#3b82f6");
});
test("unknown printed clues cannot be hidden by a computed value",()=>{
 const f=found();f.markedCells.push(1);
 assert.equal(overlayCells(f,unique)[1].kind,"unknown");assert.notEqual(previewBlocker(f),null);
 delete f.markedCells;f.cellUncertain=[1];assert.notEqual(previewBlocker(f),null);
});
test("missed numbered black cells remain red and prevent speculative solving",()=>{
 const f=found();f.puzzle.type="str8ts";f.puzzle.black=[1];f.puzzle.cells[1]="#";f.markedCells.push(1);
 assert.equal(overlayCells(f,unique).find(c=>c.cell===1).kind,"unknown");assert.notEqual(previewBlocker(f),null);
});
for(const result of [{...unique,status:"multiple"},{...unique,complete:false},{...unique,status:"error"},{...unique,solutions:[{cells:[1]}]}])
 test(`no blue entries for ${result.status}/${result.complete}/${result.solutions[0].cells.length}`,()=>{
 assert.equal(overlayCells(found(),result).some(c=>c.kind==="solution"),false);
});
test("conflicting clues are yellow and never justify a live solve",()=>{
 const f=found();f.puzzle.cells[1]=1;
 assert.notEqual(previewBlocker(f),null);assert.equal(overlayCells(f)[0].kind,"uncertain");
});
test("live preview accepts inferred rules without confirming the saved puzzle",()=>{
 const f=found();assert.equal(previewBlocker(f),null);assert.equal(f.needsReview,true);
 const empty=found();empty.puzzle.cells.fill(null);assert.notEqual(previewBlocker(empty),null);
});
test("drawing keeps source clues and uses perspective positions and readable question marks",()=>{
 const text=[],transforms=[],fills=[];
 const ctx={save(){},restore(){},translate(x,y){transforms.push([x,y]);},rotate(){},fillRect(){},fillText(t){text.push(t);fills.push(this.fillStyle);}};
 const f=found();f.cellUncertain=[3];
 drawLiveOverlay(ctx,200,200,[{x:0,y:0},{x:199,y:0},{x:199,y:199},{x:0,y:199}],f,unique);
 assert.deepEqual(text,["1","2","2","1?"]);assert.equal(fills[0],SCAN_COLOURS.recognised);
 assert.equal(fills[3],SCAN_COLOURS.uncertain);assert.ok(transforms.every(([x,y])=>x>=0&&y>=0&&x<200&&y<200));
});
function session(t, timers = {}){
 const reads=[],solves=[],statuses=[],changes=[];let time=0,readCancels=0,solveCancels=0;
 const identity=signatureIdentity();
 const s=identity.track(createLiveSession({read(frame,progress){const d=deferred();reads.push({...d,frame,progress});return d.promise;},
 solve(puzzle){const d=deferred();solves.push({...d,puzzle});return d.promise;},cancelRead(){readCancels++;},cancelSolve(){solveCancels++;},
 onStatus:m=>statuses.push(m),onChange:v=>changes.push(v),now:()=>time,isCurrent:identity.isCurrent,sameScene:identity.sameScene,...timers}));
 const frame=()=>({key:"latin:2",width:200,corners:[{x:0,y:0},{x:199,y:0},{x:199,y:199},{x:0,y:199}],signature:new Uint8Array(4096).fill(180),sharpness:200});
 s.start();t.after(()=>s.stop());return {s,frame,reads,solves,statuses,changes,advance(n=4000){time+=n;},get readCancels(){return readCancels;},get solveCancels(){return solveCancels;}};
}
test("two stable frames choose the sharper photo and run one OCR at a time",async t=>{
 const h=session(t);const a=h.frame(),b={...h.frame(),sharpness:500};h.s.observe(a);assert.equal(h.reads.length,0);
 h.s.observe(b);assert.equal(h.reads.length,1);assert.equal(h.reads[0].frame,b);
 for(let i=0;i<8;i++)h.s.observe(h.frame());assert.equal(h.reads.length,1);
 h.reads[0].resolve(found());await tick();assert.equal(h.solves.length,1);assert.equal(h.s.preview.found.needsReview,true);
 h.solves[0].resolve(unique);await tick();assert.equal(h.s.preview.result,unique);assert.equal(h.s.busy,false);
 assert.match(h.statuses.at(-1),/Solution preview/);
});
for(const end of ["success","error","progress"])test(`motion ignores stale OCR ${end} and removes overlays`,async t=>{
 const h=session(t);h.s.observe(h.frame());h.s.observe(h.frame());
 h.s.motion(new Uint8Array(4096));const status=h.statuses.at(-1);
 if(end==="success")h.reads[0].resolve(found());else if(end==="error")h.reads[0].reject(Error("obsolete"));else h.reads[0].progress("obsolete");
 await tick();assert.equal(h.s.preview,null);assert.equal(h.solves.length,0);assert.doesNotMatch(h.statuses.at(-1),/obsolete/);
 // The loss is announced once the view has stayed unverified for two seconds.
 h.advance(1999);h.s.motion(new Uint8Array(4096));assert.doesNotMatch(h.statuses.at(-1),/Aligning the grid/);
 h.advance(1);h.s.motion(new Uint8Array(4096));assert.match(h.statuses.at(-1),/Aligning the grid/);
});
test("camera close cancels both pipelines and ignores a delayed solution",async t=>{
 const h=session(t);h.s.observe(h.frame());h.s.observe(h.frame());h.reads[0].resolve(found());await tick();
 h.s.stop();h.solves[0].resolve(unique);await tick();assert.equal(h.s.preview,null);assert.ok(h.readCancels>=2);assert.ok(h.solveCancels>=2);
 h.s.observe(h.frame());assert.equal(h.reads.length,1);
});
test("one detection of another size hides the preview and keeps the read; two in a row retire it",async t=>{
 // A 9 x 9 grid whose outer column leaves the picture for a moment is found as 9 x 8.
 const h=session(t),other=()=>({...h.frame(),key:"latin:2x1"});
 h.s.observe(h.frame());h.s.observe(h.frame());const cancels=h.readCancels;
 h.s.observe(other());assert.equal(h.readCancels,cancels,"the read in progress goes on");assert.equal(h.s.preview,null);
 h.reads[0].resolve(found());await tick();h.s.observe(h.frame());
 assert.deepEqual(h.s.preview.found.puzzle.cells,[1,null,null,1]);assert.equal(h.reads.length,1,"nothing is read again");assert.equal(h.solves.length,1);
 h.s.observe(other());h.s.observe(other());assert.equal(h.s.preview,null);assert.equal(h.readCancels,cancels+1);
 h.solves[0].resolve(unique);await tick();assert.equal(h.s.preview,null,"the old grid's solution shows on no other");
 h.s.observe(other());assert.equal(h.reads.length,2);assert.equal(h.reads[1].frame.key,"latin:2x1");
});
test("a larger grid than the one followed takes its place at once: that one was cut by the picture's edge",async t=>{
 const h=session(t),sized=(rows,cols)=>({...h.frame(),rows,cols,key:`grid:${rows}:${cols}`});
 h.s.observe(sized(9,8));h.s.observe(sized(9,8));assert.equal(h.reads[0].frame.cols,8);
 h.s.observe(sized(9,9));h.s.observe(sized(9,9));assert.equal(h.reads.length,2,"two detections, and it is read");assert.equal(h.reads[1].frame.cols,9);
 const cancels=h.readCancels;
 for(const [rows,cols] of [[9,8],[8,9],[8,10]]){h.s.observe(sized(rows,cols));assert.equal(h.readCancels,cancels,`${rows} x ${cols} for a moment`);h.s.observe(sized(9,9));}
 h.reads[1].resolve(found());await tick();assert.ok(h.s.preview);assert.equal(h.reads.length,2);
});
test("the same clues read again are not searched again",async t=>{
 const h=session(t),multiple={...unique,status:"multiple"};
 const readAgain=async(n,answer)=>{h.advance(24000);h.s.observe(h.frame());h.reads[n].resolve(answer);await tick();};
 h.s.observe(h.frame());h.s.observe(h.frame());h.reads[0].resolve(found());await tick();h.solves[0].resolve(multiple);await tick();
 for(const n of [1,2]){await readAgain(n,found());assert.equal(h.solves.length,1);assert.match(h.statuses.at(-1),/^More than one solution/);assert.equal(h.s.busy,false);}
 const other=found();other.puzzle.cells[3]=null;other.markedCells=[0];await readAgain(3,other);assert.equal(h.solves.length,2,"other clues are");
 h.solves[1].resolve(unique);await tick();assert.equal(h.s.preview.result.status,"unique");
});
test("a search that ran out of its budget is tried once more for the same clues, and afresh by a new start",async t=>{
 const h=session(t);
 const readAgain=async n=>{h.advance(24000);h.s.observe(h.frame());h.reads[n].resolve(found());await tick();};
 const over={status:"out-of-time"};
 h.s.observe(h.frame());h.s.observe(h.frame());h.reads[0].resolve(found());await tick();h.solves[0].resolve(over);await tick();
 assert.match(h.statuses.at(-1),/^Preview search paused\. Keep the grid in view to retry/);
 await readAgain(1);assert.equal(h.solves.length,2);h.solves[1].resolve(over);await tick();
 assert.match(h.statuses.at(-1),/^No answer in the time the live view has/,"no further retry is promised");
 for(const n of [2,3]){await readAgain(n);assert.equal(h.solves.length,2);assert.match(h.statuses.at(-1),/^No answer in the time the live view has/);assert.equal(h.s.busy,false);}
 h.s.stop();h.s.start();h.s.observe(h.frame());h.s.observe(h.frame());h.reads[4].resolve(found());await tick();assert.equal(h.solves.length,3);
});
for(const [what,answer] of [["whose interpreter failed",null],["that Python could not run",{status:"error",complete:false,solutions:[]}]])
 test(`a search ${what} found out nothing: the next reading of the same clues is searched again, however often`,async t=>{
 const h=session(t);h.s.observe(h.frame());h.s.observe(h.frame());
 for(const n of [0,1,2,3]){
  if(n){h.advance(24000);h.s.observe(h.frame());}
  h.reads[n].resolve(found());await tick();assert.equal(h.solves.length,n+1);
  h.solves[n].resolve(n<3?answer:unique);await tick();
  if(n<3)assert.match(h.statuses.at(-1),/^Preview search paused\. Keep the grid in view to retry/);
 }
 assert.equal(h.s.preview.result.status,"unique");
});
test("unread clues display without a solve; a later clear frame can recover",async t=>{
 const h=session(t);h.s.observe(h.frame());h.s.observe(h.frame());const f=found();f.markedCells.push(1);
 h.reads[0].resolve(f);await tick();assert.equal(h.solves.length,0);assert.equal(h.s.busy,false);
 h.advance();h.s.observe(h.frame());h.reads[1].resolve(found());await tick();h.solves[0].resolve(unique);await tick();assert.equal(h.s.preview.result.status,"unique");
});
test("ambiguous or failed solving leaves readings but no blue solution",async t=>{
 const h=session(t);h.s.observe(h.frame());h.s.observe(h.frame());h.reads[0].resolve(found());await tick();h.solves[0].resolve({...unique,status:"multiple"});await tick();
 assert.equal(h.s.preview.result,null);assert.match(h.statuses.at(-1),/More than one/);
});
function workerHarness(){const workers=[],timers=new Map();let count=0;
 const solver=createLiveSolver({makeWorker(){const w={messages:[],terminated:false,postMessage(m){this.messages.push(m);},terminate(){this.terminated=true;}};workers.push(w);return w;},
 setTimer(fn,ms){timers.set(++count,{fn,ms});return count;},clearTimer(id){timers.delete(id);}});
 return {solver,workers,timers,result(w,result){w.onmessage({data:{id:w.messages.at(-1).id,type:"result",result}});}};
}
test("preview solver limits runtime initialization and search independently",async()=>{
 const h=workerHarness(),pending=h.solver.solve(found().puzzle),w=h.workers[0];
 assert.equal([...h.timers.values()][0].ms,90000);w.onmessage({data:{id:1,type:"status",message:"Solving and checking uniqueness…"}});
 assert.equal([...h.timers.values()][0].ms,8000);[...h.timers.values()][0].fn();assert.deepEqual(await pending,{status:"out-of-time"});assert.equal(w.terminated,true);
});
test("a search ended by anything but its budget has no answer to give",async()=>{
 for(const end of [h=>h.workers[0].onerror(),h=>h.solver.invalidate(),h=>h.solver.cancel(),h=>h.solver.release(),h=>[...h.timers.values()][0].fn()]){
  const h=workerHarness(),pending=h.solver.solve(found().puzzle);end(h);assert.equal(await pending,null,String(end));
 }
});
test("preview solver reuses its runtime and settles cancelled requests",async()=>{
 const h=workerHarness(),one=h.solver.solve(found().puzzle),w=h.workers[0];h.result(w,unique);assert.equal(await one,unique);
 const two=h.solver.solve(found().puzzle);assert.equal(h.workers.length,1);h.solver.cancel();assert.equal(await two,null);
 h.result(w,unique);assert.equal(h.timers.size,0);
});
for(const failure of ["construction","post"])test(`preview worker ${failure} failure never leaves an unresolved request`,async()=>{
 const s=createLiveSolver({makeWorker(){if(failure==="construction")throw Error("no worker");return{postMessage(){throw Error("post failed");},terminate(){}};}});
 assert.equal(await s.solve(found().puzzle),null);
});

test("cage-only puzzles can show blue answers without accepting structural review",()=>{
 const f=found();f.puzzle=makePuzzle("kenken",2);f.puzzle.cages=[1,2,2,1].map((target,cell)=>({cells:[cell],target,op:"="}));
 f.markedCells=[];f.cageUncertain=[0,1,2,3];
 assert.equal(previewBlocker(f),null);assert.equal(overlayCells(f,unique).filter(c=>c.kind==="solution").length,4);
 assert.equal(f.needsReview,true);
});


test("stalled live OCR times out without stopping the camera and ignores late replies", async t => {
 const timers=new Map();let serial=0;
 const h=session(t,{setTimer(fn,ms){timers.set(++serial,{fn,ms});return serial;},clearTimer(id){timers.delete(id);}});
 h.s.observe(h.frame());h.s.observe(h.frame());
 assert.equal([...timers.values()][0].ms,90000);[...timers.values()][0].fn();
 assert.equal(h.s.busy,false);assert.equal(timers.size,0);assert.match(h.statuses.at(-1),/timed out/);
 h.reads[0].resolve(found());await tick();assert.equal(h.s.preview,null);assert.equal(h.solves.length,0);
 h.s.observe(h.frame());h.s.observe(h.frame());assert.equal(h.reads.length,2);
 h.reads[1].resolve(found());await tick();assert.equal(timers.size,0,"OCR deadline must not terminate the later solver");
 h.solves[0].resolve(unique);await tick();assert.equal(h.s.preview.result,unique);
});

async function playbackHarness(t) {
 const {setupPhotoFlow}=await import("../photo-flow.js"),nodes=new Map(),statuses=[];
 let attempts=0,started=0,stopped=0;
 const $=id=>{if(!nodes.has(id))nodes.set(id,{hidden:true,style:{},getContext:()=>({clearRect(){}})});return nodes.get(id);};
 for(const key of ["navigator","document"]){const previous=Object.getOwnPropertyDescriptor(globalThis,key);t.after(()=>previous?Object.defineProperty(globalThis,key,previous):delete globalThis[key]);}
 globalThis.document={body:{classList:{add(){},remove(){}}},addEventListener(){}};
 const stream={getTracks:()=>[{stop(){stopped++;}}]};
 Object.defineProperty(globalThis,"navigator",{configurable:true,value:{mediaDevices:{getUserMedia:async()=>stream}}});
 $("video").play=async()=>{if(++attempts===1)throw Object.assign(Error("Playback needs a tap"),{name:"NotAllowedError"});};
 const flow=setupPhotoFlow({$,state:{},scanner:{},stopTask(){},status:(...args)=>statuses.push(args),liveFactory:()=>({start(){started++;},stop(){}})});
 return {$,flow,statuses,get started(){return started;},get stopped(){return stopped;}};
}
test("blocked autoplay keeps the camera and an explicit tap starts muted inline playback",async t=>{
 const h=await playbackHarness(t);await h.$("camera").onclick();
 assert.equal(h.$("video").muted,true);assert.equal(h.$("video").playsInline,true);
 assert.equal(h.$("start-camera").hidden,false);assert.equal(h.$("camera-panel").hidden,false);assert.equal(h.stopped,0);
 assert.match(h.$("camera-help").textContent,/Start preview/);assert.equal(h.started,0);
 await h.$("start-camera").onclick();assert.equal(h.started,1);assert.equal(h.$("start-camera").hidden,true);
 h.flow.stopCamera();assert.equal(h.stopped,1);
});
test("closing a playback-blocked camera invalidates its pending start button",async t=>{
 const h=await playbackHarness(t);await h.$("camera").onclick();h.flow.stopCamera();await h.$("start-camera").onclick();
 assert.equal(h.started,0);assert.equal(h.stopped,1);assert.equal(h.$("start-camera").hidden,true);
});

test("stalled playback offers a bounded retry and closing clears its timer",async t=>{
 const h=await playbackHarness(t),oldSet=globalThis.setTimeout,oldClear=globalThis.clearTimeout,timers=new Map();let next=0;
 t.after(()=>{globalThis.setTimeout=oldSet;globalThis.clearTimeout=oldClear;});
 globalThis.setTimeout=fn=>{timers.set(++next,fn);return next;};globalThis.clearTimeout=id=>timers.delete(id);
 h.$("video").play=()=>new Promise(()=>{});
 const opening=h.$("camera").onclick();await tick();assert.equal(timers.size,1);
 [...timers.values()][0]();await opening;
 assert.equal(h.$("start-camera").hidden,false);assert.match(h.$("camera-help").textContent,/No camera frame/);assert.equal(timers.size,0);
 h.flow.stopCamera();assert.equal(h.$("start-camera").hidden,true);assert.equal(timers.size,0);
});

test("a finished unique preview stops periodic re-reading until the scene changes", async t => {
 const h=session(t);h.s.observe(h.frame());h.s.observe(h.frame());
 h.reads[0].resolve(found());await tick();h.solves[0].resolve(unique);await tick();
 assert.equal(h.s.preview.result,unique);
 for(let i=0;i<12;i++){h.advance(5000);h.s.observe(h.frame());}
 assert.equal(h.reads.length,1,"a solved stable scene must not be re-read every few seconds");
 h.s.motion(new Uint8Array(4096));h.s.observe(h.frame());h.s.observe(h.frame());
 assert.equal(h.reads.length,1,"brief motion followed by the same board reuses the verified reading");
});
test("an unresolved scene backs off between recognition attempts",async t=>{
 const h=session(t);const unread=()=>{const f=found();f.markedCells.push(1);return f;};
 h.s.observe(h.frame());h.s.observe(h.frame());assert.equal(h.reads.length,1);
 h.reads[0].resolve(unread());await tick();assert.equal(h.solves.length,0);
 const attempt=async(wait,expected)=>{h.advance(wait);h.s.observe(h.frame());
  assert.equal(h.reads.length,expected,`after ${wait}ms`);
  if(h.reads.length===expected&&h.reads.at(-1).resolve&&!h.reads.at(-1).done){h.reads.at(-1).done=true;h.reads.at(-1).resolve(unread());await tick();}};
 await attempt(2900,1);await attempt(200,2);
 await attempt(5900,2);await attempt(200,3);
 await attempt(11900,3);await attempt(200,4);
 await attempt(23900,4);await attempt(200,5);
 await attempt(23900,5);await attempt(200,6);
});
// The first download can take longer than any pause between two tries: the next
// one came at once, and "Reading…" over the line that says what to do.
test("a part that did not come is said for three seconds before the next try, whatever the try took",async t=>{
 for(const [error,pause] of [[recognitionLoading(),3000],[Error("No printed clues found. Move closer."),0]]){
  const h=session(t);h.s.observe(h.frame());h.s.observe(h.frame());
  h.advance(90000);h.reads[0].reject(error);await tick();assert.equal(h.statuses.at(-1),error.message);
  if(pause){h.advance(pause-1);h.s.observe(h.frame());assert.equal(h.reads.length,1);assert.equal(h.statuses.at(-1),error.message);h.advance(1);}
  h.s.observe(h.frame());assert.equal(h.reads.length,2);
 }
});
test("sampled frames release their pixels once recognition has used them",async t=>{
 const h=session(t);const a={...h.frame(),image:{pixels:true}},b={...h.frame(),image:{pixels:true},sharpness:500};
 h.s.observe(a);h.s.observe(b);assert.equal(h.reads[0].frame,b);
 h.reads[0].resolve(found());await tick();
 assert.equal(b.image,null,"the recognised sample keeps only its signature and geometry");
 assert.equal(h.s.preview.sample.image,null);
});
test("an exhausted search budget warms a replacement runtime for the next preview",async()=>{
 const h=workerHarness(),pending=h.solver.solve(found().puzzle),w=h.workers[0];
 w.onmessage({data:{id:1,type:"status",message:"Solving and checking uniqueness…"}});
 [...h.timers.values()][0].fn();assert.deepEqual(await pending,{status:"out-of-time"});assert.equal(w.terminated,true);
 assert.equal(h.workers.length,2);assert.deepEqual(h.workers[1].messages,[{type:"warm"}]);
 const next=h.solver.solve(found().puzzle);assert.equal(h.workers.length,2,"the warmed worker serves the next preview");
 assert.equal(h.workers[1].messages.length,2);h.result(h.workers[1],unique);assert.equal(await next,unique);
});
test("closing the camera or a runtime-loading timeout does not warm another worker",async()=>{
 const h=workerHarness(),one=h.solver.solve(found().puzzle);h.solver.cancel();assert.equal(await one,null);
 assert.equal(h.workers.length,1);
 const two=h.solver.solve(found().puzzle);[...h.timers.values()][0].fn();assert.equal(await two,null);
 assert.equal(h.workers.length,2,"a loading timeout terminates without an immediate reload");
});
test("a session cannot be built without the camera's identity functions",()=>{
 const base={read:async()=>found(),solve:async()=>null,cancelRead(){},cancelSolve(){},onChange(){},onStatus(){}};
 assert.throws(()=>createLiveSession({...base,sameScene:()=>true}),/isCurrent/);
 assert.throws(()=>createLiveSession({...base,isCurrent:()=>true}),/sameScene/);
});
test("what the detector said of the view is forgotten once the grid is followed again",t=>{
 let time=0,verified=true;const statuses=[];
 const s=createLiveSession({read:()=>new Promise(()=>{}),solve:async()=>null,cancelRead(){},cancelSolve(){},onChange(){},onStatus:m=>statuses.push(m),
  isCurrent:()=>verified,sameScene:()=>true,now:()=>time});
 s.start();t.after(()=>s.stop());
 const frame=()=>({key:"latin:2",width:200,corners:[{x:0,y:0},{x:199,y:0},{x:199,y:199},{x:0,y:199}],sharpness:200});
 s.observe(frame());s.observe(frame());
 const line="Keep the whole grid in view, in even light.",lose=ms=>{verified=false;for(let at=0;at<ms;at+=100){time+=100;s.validate();}};
 verified=false;s.suspend(line);lose(2500);assert.equal(statuses.at(-1),line);assert.ok(!statuses.some(m=>/^Aligning/.test(m)));
 // Followed by the tracker alone: no new detection comes to the session.
 verified=true;s.validate();assert.match(statuses.at(-1),/^Reading printed clues/);
 lose(2500);assert.match(statuses.at(-1),/^Aligning the grid/);
 // And by a new detection, also of a grid that does not match the followed one.
 s.suspend(line);assert.equal(statuses.at(-1),line);verified=true;s.observe(frame());lose(2500);assert.match(statuses.at(-1),/^Aligning the grid/);
 verified=true;s.validate();s.suspend(line);const said=statuses.length;s.observe({...frame(),key:"latin:2x1"});
 assert.ok(!statuses.slice(said).includes(line));lose(2500);assert.match(statuses.at(-1),/^Aligning the grid/);
 // A newer word of the detector takes its place, and an empty one the session's own line, "Grid lost" at last.
 verified=true;s.validate();verified=false;s.suspend(line);s.suspend("Hold still for sharper numbers.");lose(2500);assert.equal(statuses.at(-1),"Hold still for sharper numbers.");
 s.suspend("");s.validate();assert.match(statuses.at(-1),/^Aligning the grid/);lose(3000);assert.match(statuses.at(-1),/^Grid lost/);
});
test("a delayed but verified proof keeps the preview published and still lets reading and solving start",async t=>{
 const reads=[],solves=[],changes=[];
 const s=createLiveSession({read(){const d=deferred();reads.push(d);return d.promise;},solve(){const d=deferred();solves.push(d);return d.promise;},
  cancelRead(){},cancelSolve(){},onStatus(){},onChange:v=>changes.push(v),
  isCurrent:frame=>({corners:frame.corners,stale:true}),sameScene:()=>true});
 s.start();t.after(()=>s.stop());
 const frame=()=>({key:"latin:2",width:200,corners:[{x:0,y:0},{x:199,y:0},{x:199,y:199},{x:0,y:199}],signature:new Uint8Array(4096).fill(180),sharpness:200});
 s.observe(frame());s.observe(frame());
 assert.equal(reads.length,1,"a delayed proof is still a verified frame, so reading starts");
 reads[0].resolve(found());await tick();
 assert.ok(s.preview,"the reading is published");assert.equal(s.preview.stale,true,"the tier reaches the preview unchanged");
 assert.deepEqual(s.preview.corners,frame().corners);
 assert.equal(solves.length,1,"solving is not gated on the live tier either");
 solves[0].resolve(unique);await tick();assert.equal(s.preview.result,unique);
});
test("preparing the preview solver warms one worker that the first preview reuses",async()=>{
 const h=workerHarness();h.solver.prepare();h.solver.prepare();
 assert.equal(h.workers.length,1);assert.deepEqual(h.workers[0].messages,[{type:"warm"}]);
 const pending=h.solver.solve(found().puzzle);assert.equal(h.workers.length,1);
 assert.equal(h.workers[0].messages[1].puzzle,undefined===h.workers[0].messages[1].puzzle?undefined:h.workers[0].messages[1].puzzle);
 h.result(h.workers[0],unique);assert.equal(await pending,unique);
});

const corners = [{x:0,y:0},{x:299,y:0},{x:299,y:299},{x:0,y:299}];

for (const phase of ["reading", "solving", "solved"]) test(`new pixels retire ${phase} results even when coarse motion misses the change`, async (t) => {
  const read = deferred(), solve = deferred(); let valid = true, solveCalls = 0;
  const s = createLiveSession({ read:()=>read.promise, solve:()=>{solveCalls++;return solve.promise;}, cancelRead(){}, cancelSolve(){},
    onChange(){},onStatus(){},isCurrent:()=>valid,sameScene:()=>true });
  t.after(()=>s.stop()); s.start();
  const frame = { key:"2x2",width:300,corners,signature:new Uint8Array(4096).fill(180),sharpness:200 };
  const puzzle = makePuzzle("latinsquare",2);puzzle.cells[0]=1;
  s.observe(frame);s.observe(frame);
  if (phase !== "reading") { read.resolve({puzzle,markedCells:[0]});await tick(); }
  if (phase === "solved") { solve.resolve({status:"unique",complete:true,solutions:[{cells:[1,2,2,1]}]});await tick();assert.ok(s.preview.result); }
  valid=false;
  // Pending callbacks also validate, even before the next motion tick.
  if (phase === "reading") read.resolve({puzzle,markedCells:[0]});
  else if (phase === "solving") solve.resolve({status:"unique",complete:true,solutions:[{cells:[1,2,2,1]}]});
  else s.motion(frame.signature);
  await tick();assert.equal(s.preview,null);assert.equal(s.busy,false);
  if (phase === "reading") assert.equal(solveCalls,0);
});

// --- live-overlay: blocker reasons and balanced context state ------------
test("the preview blocker names the actual obstacle", () => {
  const puzzle = makePuzzle("latinsquare", 2);
  // A grid was read and holds not one clue, with marks in it or without: another
  // distance does not help a type or a print that the reader does not know.
  for (const markedCells of [[], [0, 1, 2]]) assert.equal(previewBlocker({ puzzle, markedCells }),
    "The grid was found, but no clue could be read. Close the camera and check the puzzle type, or save the picture and enter the clues.");
  assert.equal(previewBlocker({ puzzle, markedCells: [], cageLike: true }),
    "The grid was found, but no clue could be read. This looks like a cage puzzle: close the camera and set KenKen or Killer Sudoku.");
  // A Kakuro without a sum: the same, not that its white cells lack their runs.
  const kakuro = makePuzzle("kakuro", 2); kakuro.cells[0] = "#";
  assert.match(previewBlocker({ puzzle: kakuro, markedCells: [] }), /^The grid was found, but no clue could be read\./);
  // The live video shows no clue digits: the cells meant are named by their
  // legend entry, never by a colour on screen.
  puzzle.cells = [1, 1, null, null];
  const conflict = previewBlocker({ puzzle, markedCells: [0, 1] });
  assert.match(conflict, /^Conflicting readings \(uncertain \? in the legend\)/);
  puzzle.cells = [1, null, null, null];
  const unread = previewBlocker({ puzzle, markedCells: [0, 3] });
  assert.match(unread, /could not be read \(unread clue \? in the legend\)/);
  for (const text of [conflict, unread]) assert.doesNotMatch(text, /\b(red|yellow|green|blue)\b/i);
  assert.equal(previewBlocker({ puzzle, markedCells: [0] }), null);
  const cage = makePuzzle("kenken", 2);
  cage.cages = [{ cells: [0, 1], target: 3, op: "+" }];
  assert.match(previewBlocker({ puzzle: cage, markedCells: [] }), /cage/i);
  assert.match(previewBlocker({}), /Check the readings/);
});

test("drawing an invalid guide puzzle leaves the canvas state balanced", () => {
  let saves = 0, restores = 0;
  const ctx = { save() { saves++; }, restore() { restores++; }, translate() {}, rotate() {}, fillRect() {}, fillText() {}, beginPath() {}, moveTo() {}, lineTo() {}, stroke() {} };
  const puzzle = makePuzzle("sudoku", 9, 6);
  assert.throws(() => drawLiveOverlay(ctx, 300, 300, [{ x: 0, y: 0 }, { x: 299, y: 0 }, { x: 299, y: 299 }, { x: 0, y: 299 }], { puzzle, markedCells: [] }));
  assert.equal(saves, restores, "a rejected puzzle shape must not leak a save()");
});

// The solver's Slitherlink edges are ("H", r, c), from grid vertex (r, c) to
// (r, c + 1), and ("V", r, c), from (r, c) to (r + 1, c), as app.js draws them.
test("a solved Slitherlink's loop is drawn along the grid lines it takes", () => {
  const segments = [], strokes = [];
  const ctx = { save() {}, restore() {}, translate() {}, rotate() {}, fillRect() {}, fillText() {}, beginPath() {},
    moveTo(x, y) { segments.push([[x, y]]); }, lineTo(x, y) { segments.at(-1).push([x, y]); }, stroke() { strokes.push(this.strokeStyle); } };
  // Two rows of three 100 px cells; the loop goes round cells 0 and 1.
  const puzzle = makePuzzle("slitherlink", 2, 3); puzzle.cells[0] = 3; puzzle.cells[5] = 0;
  const edges = [["H", 0, 0], ["H", 0, 1], ["H", 1, 0], ["H", 1, 1], ["V", 0, 0], ["V", 0, 2]];
  drawLiveOverlay(ctx, 320, 220, [{ x: 0, y: 0 }, { x: 300, y: 0 }, { x: 300, y: 200 }, { x: 0, y: 200 }], { puzzle, cellUncertain: [], markedCells: [] },
    { status: "unique", complete: true, solutions: [{ cells: [...puzzle.cells], edges }] });
  assert.deepEqual(segments.map((points) => points.map(([x, y]) => [Math.round(x), Math.round(y)])),
    [[[0, 0], [100, 0]], [[100, 0], [200, 0]], [[0, 100], [100, 100]], [[100, 100], [200, 100]], [[0, 0], [0, 100]], [[200, 0], [200, 100]]]);
  assert.deepEqual(strokes, Array(6).fill(SCAN_COLOURS.solution));
  // Without a unique, complete answer there is no loop to draw.
  segments.length = 0;
  drawLiveOverlay(ctx, 320, 220, [{ x: 0, y: 0 }, { x: 300, y: 0 }, { x: 300, y: 200 }, { x: 0, y: 200 }], { puzzle, cellUncertain: [], markedCells: [] },
    { status: "multiple", complete: true, solutions: [{ cells: [...puzzle.cells], edges }] });
  assert.deepEqual(segments, []);
});

// In a saved picture the bar is the only key to the colours: each label is
// written in the colour it names.
test("the preview bar's legend is written in the colours it names", () => {
  const written = [], ctx = { fillRect() {}, fillText(text) { written.push([text, this.fillStyle]); } };
  drawPreviewBar(ctx, 600, 400);
  assert.deepEqual(written, [["PREVIEW", "#fff"], ["Read", SCAN_COLOURS.recognised], ["Check ?", SCAN_COLOURS.uncertain],
    ["Unread ?", SCAN_COLOURS.unknown], ["Solution", SCAN_COLOURS.solution]]);
  assert.equal(new Set(written.map(([, colour]) => colour)).size, 5, "five colours, none repeated");
});
