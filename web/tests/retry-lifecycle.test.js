import test from 'node:test';
import assert from 'node:assert/strict';
import { createLiveSession } from '../live-session.js';
import { makePuzzle } from '../model.js';
const flush = () => new Promise(resolve => setImmediate(resolve));
function setup(t) {
  let time = 0, serial = 0, current = true, reads = 0, cancelled = 0;
  const timers = new Map(), jobs = [], statuses = [], events = [];
  const puzzle = makePuzzle('latinsquare', 2); puzzle.cells = [1, null, null, null];
  const original = { puzzle, cellUncertain: [1], uncertain: [1], cageUncertain: [], markedCells: [0, 1],
    entries: [{ cell: 0, kind: 'value', text: '1', confidence: 99 }, { cell: 1, kind: 'value', text: '', confidence: 0 }],
    notes: ['Check the original'], rectified: { source: 'original' }, needsReview: true };
  const session = createLiveSession({ read: async () => { reads++; return original; },
    readCells: (sample, base, cells) => new Promise((resolve, reject) => jobs.push({ sample, base, cells, resolve, reject })),
    solve: async () => null, autoSolve: () => false, cancelRead() { cancelled++; }, cancelSolve() {},
    onChange() {}, onStatus: s => statuses.push(s), onEvent: e => events.push(e),
    sameScene: () => true, isCurrent: () => current, now: () => time,
    setTimer(fn, ms) { timers.set(++serial, { fn, at: time + ms }); return serial; }, clearTimer: id => timers.delete(id) });
  const observe = score => session.observe({ key: 'same', width: 100, height: 100, rows: 2, cols: 2,
    image: { width: 100, height: 100 }, corners: [{x:0,y:0},{x:99,y:0},{x:99,y:99},{x:0,y:99}],
    sharpness: score, quality: { cellPixels: 40, cells: [{cell:1, score, contrast:100}] } });
  async function at(value) { time = value; for (const [id, job] of [...timers]) if (job.at <= time) { timers.delete(id); job.fn(); } await flush(); }
  session.start(); observe(20); observe(20); t.after(() => session.stop());
  const result = (value=2) => { const p=makePuzzle('latinsquare',2);p.cells[1]=value;
    return { puzzle:p, targetCells:[1], blackLayout:[], entries:[{cell:1,kind:'value',text:String(value),confidence:99,evidence:'new'}],ocrStats:{calls:3}}; };
  return { session, original, jobs, statuses, events, observe, at, result, timers,
    visible(v) { current=v;session.validate(); }, get reads(){return reads;}, get cancelled(){return cancelled;} };
}
for (const failure of ['reject','timeout']) test(`targeted ${failure} keeps original reading and releases only its own job`, async t => {
  const h=setup(t);await flush();await h.at(1600);h.observe(60);const job=h.jobs[0];
  const cancelled=h.cancelled;
  if(failure==='reject') { job.reject(Error('network stopped'));await flush(); }
  else { await h.at(91600);job.resolve(h.result());await flush(); }
  assert.equal(h.session.busy,false);assert.equal(h.session.preview.found,h.original);
  assert.deepEqual(h.session.preview.found.notes,['Check the original']);assert.equal(h.reads,1);
  assert.equal(h.cancelled,cancelled+1);assert.equal(job.sample.image,null);assert.equal(h.timers.size,0);
  assert.match(h.statuses.at(-1),/Keeping the previous reading/);
  assert.ok(h.events.some(e=>e.reason===(failure==='reject'?'retry-failed':'retry-timeout')));
});
test('zero-OCR skips do not exhaust either cell attempt; unchanged quality is throttled',async t=>{
  const h=setup(t);await flush();
  for(const [i,score] of [60,120].entries()){
    await h.at(1600+i*2000);h.observe(score);h.jobs[i].resolve({identicalCrops:true,ocrStats:{calls:0}});await flush();
    assert.equal(h.session.preview.found,h.original);
    await h.at(3400+i*2000);h.observe(score);assert.equal(h.jobs.length,i+1);
  }
  await h.at(8000);h.observe(200);assert.equal(h.jobs.length,3);h.jobs[2].resolve(h.result());await flush();
  assert.equal(h.session.preview.found.puzzle.cells[1],2);assert.equal(h.reads,1);
  assert.ok(h.session.preview.found.uncertain.includes(1));
});
test('empty zero-OCR retry cannot erase clues, source image or spend the read allowance',async t=>{
  const h=setup(t);await flush();await h.at(1600);h.observe(60);
  h.jobs[0].resolve({entries:[],ocrStats:{calls:0},rectified:{source:'empty'}});await flush();
  assert.equal(h.session.preview.found,h.original);assert.equal(h.events.at(-1).reason,'retry-skipped');
});
test('exhausted cells stop retries and request manual review rather than a better frame forever',async t=>{
  const h=setup(t);await flush();
  for(const [i,score] of [60,120].entries()){
    await h.at(2000+i*2000);h.observe(score);h.jobs[i].reject(Error('failed'));await flush();
  }
  await h.at(8000);h.observe(250);assert.equal(h.jobs.length,2);assert.equal(h.reads,1);
  assert.equal(h.events.at(-1).reason,'retry-exhausted');assert.match(h.statuses.at(-1),/Automatic retries finished/);
  assert.equal(h.session.preview.found,h.original);
});
for (const solution of [{status:'no-solution',complete:true,solutions:[]}, {status:'multiple',complete:true,solutions:[]}, null])
test(`a yellow clue does not end the full re-reads of a reading without its solution (${solution?.status ?? 'search ran out'})`, async t => {
  // The other clue is misread with confidence: no targeted retry looks at it.
  let time = 0, reads = 0, sharp = 20;
  const reading = value => { const puzzle = makePuzzle('latinsquare', 2); puzzle.cells = [value, null, null, 1];
    return { puzzle, cellUncertain: [3], uncertain: [3], cageUncertain: [], markedCells: [0, 3], notes: [], needsReview: true,
      entries: [0, 3].map(cell => ({ cell, kind: 'value', text: String(puzzle.cells[cell]), confidence: 90 })) }; };
  const events = [], statuses = [], unique = { status: 'unique', complete: true, solutions: [{ cells: [1, 2, 2, 1] }] };
  const s = createLiveSession({ read: async () => { reads++; return reading(sharp > 50 ? 1 : 2); }, readCells: () => new Promise(() => {}),
    solve: async puzzle => puzzle.cells[0] === 1 ? unique : solution, cancelRead() {}, cancelSolve() {},
    onChange() {}, onStatus: m => statuses.push(m), onEvent: e => events.push(e.reason), sameScene: () => true, isCurrent: () => true,
    now: () => time, setTimer: () => 0, clearTimer() {} });
  // No cell is clearer than it was, so no targeted retry can start.
  const observe = async () => { s.observe({ key: 'same', width: 100, height: 100, image: { width: 100, height: 100 }, sharpness: sharp,
    corners: [{x:0,y:0},{x:99,y:0},{x:99,y:99},{x:0,y:99}], quality: { cellPixels: 40, cells: [{ cell: 3, score: 20, contrast: 100 }] } }); await flush(); };
  t.after(() => s.stop()); s.start(); await observe(); await observe();
  assert.equal(reads, 1); assert.equal(s.preview.result, null);
  time = 1000; await observe(); assert.equal(reads, 1, 'not before its time'); assert.ok(events.includes('clearer-frame-needed'));
  assert.match(statuses.at(-1), /^Waiting for a clearer frame/);
  time = 3100; await observe(); assert.equal(reads, 2, 'after three seconds'); assert.equal(s.preview.result, null);
  time = 6000; await observe(); assert.equal(reads, 2, 'then after six');
  sharp = 90; time = 6100; await observe(); assert.equal(reads, 3, 'a much sharper frame may come sooner');
  assert.equal(s.preview.result?.status, 'unique'); assert.equal(s.preview.found.puzzle.cells[0], 1);
  sharp = 400; time = 60000; await observe(); assert.equal(reads, 3, 'a reading with its solution stays as it is, however sharp the frame');
});
test('a failed hidden retry cannot show a reading until the original scene is verified',async t=>{
  const h=setup(t);await flush();await h.at(1600);h.observe(60);h.visible(false);
  h.jobs[0].reject(Error('failed'));await flush();assert.equal(h.session.preview,null);
  h.visible(true);assert.equal(h.session.preview.found,h.original);
});
test('obsolete rejection cannot restore a reading after a new puzzle replaces it',async t=>{
  const h=setup(t);await flush();await h.at(1600);h.observe(60);h.session.invalidate();
  h.jobs[0].reject(Error('late failure'));await flush();assert.equal(h.session.preview,null);assert.equal(h.timers.size,0);
});
test('late timed-out result cannot overwrite a subsequent successful retry',async t=>{
  const h=setup(t);await flush();await h.at(1600);h.observe(60);await h.at(91600);
  await h.at(94000);h.observe(150);assert.equal(h.jobs.length,2);h.jobs[1].resolve(h.result(2));await flush();
  h.jobs[0].resolve(h.result(1));await flush();assert.equal(h.session.preview.found.puzzle.cells[1],2);
});

// With yellow clues the latest frame is read, not the sharpest. A soft one must
// not make the next ordinary one count as much sharper, or the reads follow
// each other after one second instead of 3, 6, 12 and 24.
test('an ordinary frame after a soft one is no gain in sharpness', async t => {
  let time = 0, reads = 0, sharp = 200;
  const reading = () => { const puzzle = makePuzzle('latinsquare', 2); puzzle.cells = [2, null, null, 1];
    return { puzzle, cellUncertain: [3], uncertain: [3], cageUncertain: [], markedCells: [0, 3], notes: [], needsReview: true,
      entries: [0, 3].map(cell => ({ cell, kind: 'value', text: String(puzzle.cells[cell]), confidence: 90 })) }; };
  const s = createLiveSession({ read: async () => { reads++; return reading(); }, readCells: () => new Promise(() => {}),
    solve: async () => ({ status: 'multiple', complete: true, solutions: [] }), cancelRead() {}, cancelSolve() {},
    onChange() {}, onStatus() {}, onEvent() {}, sameScene: () => true, isCurrent: () => true, now: () => time, setTimer: () => 0, clearTimer() {} });
  const observe = async () => { s.observe({ key: 'same', width: 100, height: 100, image: { width: 100, height: 100 }, sharpness: sharp,
    corners: [{x:0,y:0},{x:99,y:0},{x:99,y:99},{x:0,y:99}], quality: { cellPixels: 40, cells: [{ cell: 3, score: 20, contrast: 100 }] } }); await flush(); };
  t.after(() => s.stop()); s.start(); await observe(); await observe(); assert.equal(reads, 1);
  sharp = 60; time = 3100; await observe(); assert.equal(reads, 2, 'the re-read takes the soft frame');
  sharp = 200; time = 4500; await observe(); assert.equal(reads, 2, 'as sharp as the first one: no reason to read again');
  time = 9200; await observe(); assert.equal(reads, 3, 'after six seconds');
  sharp = 300; time = 10500; await observe(); assert.equal(reads, 4, 'sharper than any frame read');
});
