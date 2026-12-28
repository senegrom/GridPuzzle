/* Cross-feature browser regressions: real UI, JSON files and camera stream.
   OCR/solver replies are controlled ONLY in the preference race checks; real
   moving OCR and solver integration have their own mandatory suites. */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { PHONE, serve, engines, keepPlaying, main, stubCamera } = require('./harness.cjs');
// The page has handled everything already dispatched to it once a frame has
// been painted and a following task has run.
const settled=page=>page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>setTimeout(resolve,0))));
async function ready(page) {
  await page.waitForSelector('body[data-ready="true"]');
  await page.evaluate(async()=>{window.reviewApp=await import('./app.js');});
}
async function backupChecks(page, report, base) {
  await page.goto(base); await ready(page);
  await page.evaluate(async()=>{
    const {makePuzzle}=await import('./model.js'); const puzzle=makePuzzle('latinsquare',2);puzzle.cells[0]=1;
    localStorage.setItem('gridpuzzle-session-v1',JSON.stringify({puzzle,cellUncertain:[0],cageUncertain:[],needsReview:true,
      notes:['Check printed 1'],play:[null,2,null,null],hints:[1]}));
    sessionStorage.clear(); // the board this tab had would stay its own (open-tabs.js)
    localStorage.setItem('gridpuzzle-settings-v2',JSON.stringify({editing:'play',type:'auto','auto-solve':false}));
  });
  await page.reload();await ready(page);
  const before=await page.evaluate(()=>reviewApp.getState());
  await page.locator('summary').filter({hasText:'Save, import & install'}).click();
  const downloadPromise=page.waitForEvent('download');await page.click('#export-json');
  const download=await downloadPromise, filename=await download.path();
  const bytes=fs.readFileSync(filename), backup=JSON.parse(bytes.toString('utf8'));
  assert.equal(backup.format,'gridpuzzle-backup');assert.equal(backup.version,1);
  assert.equal(backup.session.needsReview,true);assert.deepEqual(backup.session.cellUncertain,[0]);
  await page.evaluate(async()=>{const {demo}=await import('./model.js');reviewApp.loadPuzzle(demo('sudoku'));});
  await page.locator('#json-file').setInputFiles({name:'round-trip.json',mimeType:'application/json',buffer:bytes});
  await page.waitForFunction(()=>reviewApp.getState().puzzle.type==='latinsquare');
  const after=await page.evaluate(()=>reviewApp.getState());
  for(const key of ['puzzle','cellUncertain','cageUncertain','needsReview','play','hints','playing'])assert.deepEqual(after[key],before[key],key);
  assert.equal(await page.evaluate(()=>JSON.parse(localStorage.getItem('gridpuzzle-session-v1')).notes[0]),'Check printed 1');
  await page.click('#check-play');assert.equal(await page.locator('#confirm-dialog').isVisible(),true);await page.click('#confirm-back');
  await page.click('#export-definition');assert.match(await page.textContent('#status-text'),/backup|review/i);
  const invalid=structuredClone(backup);invalid.version=999;
  await page.locator('#json-file').setInputFiles({name:'future.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(invalid))});
  await page.waitForFunction(()=>document.getElementById('status-text').textContent.includes('Unsupported backup'));
  assert.deepEqual((await page.evaluate(()=>reviewApp.getState())).puzzle,before.puzzle);
  await page.locator('#json-file').setInputFiles({name:'legacy.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(backup.session.puzzle))});
  await page.waitForFunction(()=>reviewApp.getState().play.every(v=>v===null));
  assert.equal((await page.evaluate(()=>reviewApp.getState())).needsReview,true);
  report.checks.push('actual downloaded backup/import preserves uncertainty, notes, Play answers and hints; confirmation is retained; malformed versions fail atomically; raw definitions require review');
}
async function arithmeticChecks(page, report) {
  await page.evaluate(async()=>{const {demo}=await import('./model.js');reviewApp.loadPuzzle(demo('kakuro'));});
  await page.selectOption('#edit-tool','play');
  for (const [value, conflict] of [[1,true],[2,false]]) {
    await page.click('[data-cell="5"]');await page.waitForSelector('#cell-dialog[open]');
    await page.fill('#cell-value',String(value));await page.click('#cell-form button[type=submit]');
    await page.waitForFunction(()=>!document.getElementById('cell-dialog').open);
    assert.equal((await page.locator('[data-cell="5"]').getAttribute('class')).includes('conflict'),conflict);
    assert.equal((await page.evaluate(()=>reviewApp.getState())).puzzle.cells[5],null,'Play feedback never alters a printed clue');
  }
  report.checks.push('Kakuro Play immediately highlights duplicate/impossible sum and clears it after a valid edit');
}
// The marks on black cells as the browser draws them: a class says that a cell is
// in doubt, but a later rule may paint it black again. Every Kakuro clue stands on
// a black cell. A cell that was checked is black again.
async function markChecks(page, report) {
  await page.evaluate(async()=>{
    const {demo}=await import('./model.js'),puzzle=demo('kakuro');
    puzzle.clues.find(clue=>clue.cell===6).across=20; // two white cells make at most 17
    localStorage.setItem('gridpuzzle-session-v1',JSON.stringify({puzzle,cellUncertain:[1,3],cageUncertain:[],needsReview:true,notes:[]}));
    sessionStorage.clear();
  });
  await page.reload();await ready(page);await page.selectOption('#edit-tool','value');
  const look=cell=>page.evaluate(cell=>{
    const g=document.querySelector(`#board [data-cell="${cell}"]`),square=getComputedStyle(g.querySelector('.cell-hit'));
    return {ground:square.fill,stroke:square.stroke,text:getComputedStyle(g.querySelector('text')).fill,name:g.getAttribute('aria-label')};
  },cell);
  const [doubt,clash,checked]=[await look(1),await look(6),await look(2)];
  assert.equal(new Set([doubt.ground,clash.ground,checked.ground]).size,3,JSON.stringify({doubt,clash,checked}));
  assert.notEqual(doubt.text,checked.text,'dark print on the gold ground');assert.equal(clash.text,checked.text);
  assert.match(doubt.name,/check reading/);assert.match(clash.name,/, clash$/);assert.doesNotMatch(checked.name,/check reading|clash/);
  for(const [cell,before] of [[1,doubt],[6,clash]]){
    await page.focus(`#board [data-cell="${cell}"]`);
    assert.notEqual((await look(cell)).stroke,before.stroke,`focus shows on cell ${cell}`);
  }
  await page.click('[data-cell="1"]');await page.waitForSelector('#cell-dialog[open]');await page.click('#save-cell');
  await page.waitForFunction(()=>!document.getElementById('cell-dialog').open);await page.evaluate(()=>document.activeElement.blur());
  assert.deepEqual(await look(1),{...checked,name:'Row 1, column 2: blocked, down 4'},'a checked cell is black again');
  report.marks={doubt,clash,checked};
  report.checks.push('a black cell in doubt, one in a clash and a checked one look different, focus shows on the first two, and saving a clue makes its cell black again');
}
// Keyboard focus on the board (WCAG 2.4.7). In the Cages and Inequalities
// tools Enter and Space select the focused cell, so focus sits on a selected
// cell after every selection: its square, as the browser draws it, must differ
// from a selected square without focus in colour, not only by a pixel or two
// of width.
async function focusChecks(page, report) {
  report.focus = {};
  for (const [type, size, tool] of [['killersudoku', 9, 'cage'], ['futoshiki', 4, 'inequality']]) {
    await page.evaluate(async([type,size])=>{const {makePuzzle}=await import('./model.js');reviewApp.loadPuzzle(makePuzzle(type,size));},[type,size]);
    await page.selectOption('#edit-tool',tool);
    await page.focus('#board [data-cell="0"]');
    await page.keyboard.press('Enter');await page.keyboard.press('ArrowRight');await page.keyboard.press(' ');
    const square=cell=>page.evaluate(cell=>{
      const rect=document.querySelector(`#board [data-cell="${cell}"] .cell-hit`),style=getComputedStyle(rect);
      return {focused:document.activeElement===rect.parentNode,selected:rect.parentNode.classList.contains('selected'),stroke:style.stroke,width:style.strokeWidth};
    },cell);
    const focused=await square(1),other=await square(0);
    assert.deepEqual([focused.focused,focused.selected,other.focused,other.selected],[true,true,false,true],tool);
    assert.notEqual(focused.stroke,other.stroke,`${tool}: focus changes the colour of a selected cell's square (${focused.stroke} ${focused.width}, other ${other.stroke} ${other.width})`);
    report.focus[tool]={focused,other};
  }
  await page.selectOption('#edit-tool','value');
  report.checks.push('keyboard focus stays visible on a selected board cell in the Cages and Inequalities tools');
}
// Phone screens as Safari leaves them with its bars shown, on the side and
// upright: iPhone 15, 13 mini and SE. The camera's panel is put into each of
// its states by hand, under a line as long as the longest that the camera
// writes and with "Why isn't this working?" closed and open: every button of
// the state and the cross are what a finger finds in their place, and no line
// runs into the next; on the side the picture takes the whole height. And no
// field of the page is under 16 px, where iOS zooms in on a tap and stays so.
const SCREENS=[[852,343],[812,331],[667,331],[393,659],[375,547]];
const PANEL_STATES={live:['take-photo'],silent:['start-camera','take-photo'],stalled:['restart-live','take-photo'],frozen:['take-photo','clear-freeze'],
  refused:['start-camera','take-photo','clear-freeze'],captured:['retake-photo','download-live-capture','use-live-capture']};
const LONGEST='Solution preview — frozen, solved with boxes of 2 rows × 3 columns, guessed from the grid size. If the printed boxes differ, close the camera and set Rows, Columns, Box height and Box width in Grid size & settings. Save picture keeps this picture; Clear returns to the live camera.';
async function screenChecks(page, report) {
  const size=page.viewportSize(),panel=(states,line)=>page.evaluate(([states,line])=>{
    const $=id=>document.getElementById(id),panel=$('camera-panel'),help=$('camera-help'),said=help.textContent,buttons=[...panel.querySelectorAll('.camera-actions button')],wrong=[];
    const found=node=>{const b=node.getBoundingClientRect();return [[.5,.5],[.2,.5],[.8,.5],[.5,.15],[.5,.85]].every(([x,y])=>node.contains(document.elementFromPoint(b.x+b.width*x,b.y+b.height*y)));};
    panel.hidden=false;help.textContent=line;
    for(const [state,shown] of Object.entries(states))for(const open of [false,true]){
      const at=`${innerWidth} x ${innerHeight}, ${state}${open?', the report open':''}: `;
      panel.dataset.view={refused:'frozen',captured:'captured',frozen:'frozen'}[state]??'live';$('view-state').hidden=panel.dataset.view!=='frozen';$('live-diagnostics').open=open;
      for(const button of buttons)button.hidden=!shown.includes(button.id);
      for(const id of [...shown,'close-camera'])if(!found($(id)))wrong.push(at+id);
      const rows=[panel.querySelector('.live-legend'),help,panel.querySelector('.live-warning'),$('live-diagnostics')],text=document.createRange();
      rows.slice(1).forEach((row,i)=>{text.selectNodeContents(rows[i]);if(text.getBoundingClientRect().bottom>row.getBoundingClientRect().top+1)wrong.push(`${at}line ${i} runs into the next`);});
      const picture=panel.querySelector('.viewfinder').getBoundingClientRect().height,style=getComputedStyle(panel);
      if(innerWidth>innerHeight&&picture<innerHeight-parseFloat(style.paddingTop)-parseFloat(style.paddingBottom)-1)wrong.push(`${at}the picture is ${picture} px high`);
      if(panel.scrollWidth>panel.clientWidth)wrong.push(`${at}too wide`);
    }
    // As it was: a closed panel, without a session.
    for(const button of buttons)button.hidden=button.id!=='take-photo';
    $('view-state').hidden=panel.hidden=true;$('live-diagnostics').open=false;delete panel.dataset.view;help.textContent=said;return wrong;
  },[states,line]);
  const fields=()=>page.evaluate(()=>{
    const closed=[...document.querySelectorAll('details:not([open])')],own=[...document.querySelectorAll('#cage-editor,#kakuro-inputs,#value-field')],were=own.map(node=>node.hidden),dialog=document.getElementById('cell-dialog');
    closed.forEach(node=>{node.open=true;});own.forEach(node=>{node.hidden=false;});dialog.showModal();
    const all=[...document.querySelectorAll('input:not([type=checkbox],[type=file]),select,textarea')].filter(node=>node.getClientRects().length);
    const small=all.filter(node=>parseFloat(getComputedStyle(node).fontSize)<16).map(node=>node.id),wide=document.documentElement.scrollWidth>innerWidth;
    dialog.close();own.forEach((node,i)=>{node.hidden=were[i];});closed.forEach(node=>{node.open=false;});return {fields:all.length,small,wide};
  });
  const text=()=>page.evaluate(()=>{
    const boxes=[...document.querySelectorAll('.brand,.privacy-pill,main h1,main h2,main p,footer span')].filter(node=>node.getClientRects().length).map(node=>node.getBoundingClientRect());
    return [Math.min(...boxes.map(b=>b.left)),innerWidth-Math.max(...boxes.map(b=>b.right))];
  });
  report.screens={};
  for(const [width,height] of SCREENS){
    await page.setViewportSize({width,height});
    assert.deepEqual(await panel(PANEL_STATES,LONGEST),[]);
    const seen=report.screens[`${width}x${height}`]=await fields();
    assert.ok(seen.fields>=13,`${seen.fields} fields seen`);assert.deepEqual([seen.small,seen.wide],[[],false],`${width} x ${height}`);
  }
  // An iPhone's notch and home bar on its side, which only Chromium can stand in for.
  if(report.browser==='chromium'){
    const cdp=await page.context().newCDPSession(page),insets=(side,bottom)=>cdp.send('Emulation.setSafeAreaInsetsOverride',{insets:{left:side,leftMax:side,right:side,rightMax:side,bottom,bottomMax:bottom}});
    await insets(59,21);
    for(const [width,height] of SCREENS.slice(0,2)){
      await page.setViewportSize({width,height});
      assert.deepEqual(await panel(PANEL_STATES,LONGEST),[],'beside the notch');
      const [left,right]=await text();assert.ok(left>=59&&right>=59,`the page's text keeps clear of the notch: ${left} and ${right} px`);
    }
    await insets(0,0);await cdp.detach();
  }
  await page.setViewportSize(size);
  report.checks.push("on an iPhone's screens, upright and on its side, every button of the camera's panel is in reach in each of its states and no line runs into the next, the picture takes the full height of a phone on its side, no field is under 16 px, and the page keeps clear of the notch");
}
async function preferenceChecks(page, report) {
  await page.evaluate(async()=>{
    const {Scanner}=await import('./scanner.js'),{makePuzzle}=await import('./model.js');
    const cells=[1,2,3,4,3,null,1,2,2,1,null,3,4,3,2,1];
    window.reviewReads=0;window.reviewSolves=[];
    const post=Worker.prototype.postMessage;
    Worker.prototype.postMessage=function(data,...rest){
      if(data.puzzle){reviewSolves.push({id:data.id,handler:this.onmessage});return;}
      return post.call(this,data,...rest);
    };
    Scanner.prototype.read=async()=>{
      reviewReads++;await new Promise(r=>setTimeout(r,250));
      const puzzle=makePuzzle('sudoku',4);puzzle.cells=[...cells];
      return {puzzle,markedCells:cells.flatMap((v,i)=>v===null?[]:[i]),cellUncertain:[],cageUncertain:[],needsReview:true,notes:[]};
    };
    const paper=document.createElement('canvas');paper.width=paper.height=700;const ctx=paper.getContext('2d');
    function paint(){
      ctx.fillStyle='#fff';ctx.fillRect(0,0,700,700);ctx.strokeStyle='#000';
      for(let n=0;n<=4;n++){ctx.lineWidth=n%2?3:7;ctx.beginPath();ctx.moveTo(50+n*150,50);ctx.lineTo(50+n*150,650);ctx.moveTo(50,50+n*150);ctx.lineTo(650,50+n*150);ctx.stroke();}
      ctx.fillStyle='#000';ctx.font='58px Arial';ctx.textAlign='center';ctx.textBaseline='middle';
      cells.forEach((v,i)=>{if(v!==null)ctx.fillText(String(v),50+(i%4+.5)*150,50+(Math.floor(i/4)+.5)*150);});
      window.__camera?.stream?.getVideoTracks().forEach(t=>t.requestFrame?.());
      window.__keepPlaying?.(window.__camera?.stream);
    }
    paint();window.reviewPaint=setInterval(paint,80);
    window.__cameraCanvas=paper;
    document.getElementById('auto-capture').checked=true;document.getElementById('auto-solve').checked=false;
    document.getElementById('puzzle-type').value='auto';
  });
  await stubCamera(page,'canvas');await keepPlaying(page);
  await page.click('#camera');
  await page.waitForFunction(()=>!document.getElementById('start-camera').hidden || document.getElementById('video').videoWidth>0);
  if(await page.locator('#start-camera').isVisible())await page.click('#start-camera');
  await page.waitForFunction(()=>/Automatic solving is off/.test(document.getElementById('camera-help').textContent));
  // WCAG 2.5.3: the shutter is named by the words it shows, as the help says them.
  assert.equal(await page.getByRole('button',{name:'Save picture',exact:true}).count(),1,'the shutter is named "Save picture"');
  assert.equal(await page.evaluate(()=>reviewSolves.length),0);assert.equal(await page.evaluate(()=>reviewReads),1);
  assert.equal(Number(await page.locator('#live-preview').getAttribute('data-solution')),0);
  assert.equal(await page.locator('#camera-panel').getAttribute('aria-modal'),'true');
  assert.equal(await page.evaluate(()=>!!document.getElementById('solve').closest('[inert]')),true);
  await page.locator('#close-camera').focus();await page.keyboard.press('Shift+Tab');
  assert.equal(await page.evaluate(()=>document.activeElement.id),'take-photo');
  await page.keyboard.press('Tab');assert.equal(await page.evaluate(()=>document.activeElement.id),'close-camera');
  await page.evaluate(()=>document.getElementById('solve').focus());
  assert.equal(await page.evaluate(()=>document.getElementById('camera-panel').contains(document.activeElement)),true);
  const toggle=async value=>page.evaluate(value=>{const el=document.getElementById('auto-solve');el.checked=value;el.dispatchEvent(new Event('change'));},value);
  await toggle(true);await page.waitForFunction(()=>reviewSolves.length===1);
  await toggle(false);await page.waitForFunction(()=>/Automatic solving is off/.test(document.getElementById('camera-help').textContent));
  await toggle(true);await page.waitForFunction(()=>reviewSolves.length===2);
  const reply=index=>page.evaluate(index=>{const p=reviewSolves[index];p.handler({data:{type:'result',id:p.id,
    result:{status:'unique',complete:true,solutions:[{cells:[1,2,3,4,3,4,1,2,2,1,4,3,4,3,2,1]}]}}});},index);
  await reply(0);await settled(page);assert.equal(Number(await page.locator('#live-preview').getAttribute('data-solution')),0,'a solve reply for a retired request is ignored');
  await reply(1);await page.waitForFunction(()=>Number(document.getElementById('live-preview').dataset.solution)===2);
  // The solved view is frozen until Clear, which joins the tab order.
  assert.equal(await page.locator('#live-preview').getAttribute('data-view'),'frozen');
  assert.equal(await page.locator('#camera-panel').getAttribute('data-view'),'frozen');
  assert.equal(await page.locator('#clear-freeze').isVisible(),true);
  await page.locator('#close-camera').focus();await page.keyboard.press('Shift+Tab');
  assert.equal(await page.evaluate(()=>document.activeElement.id),'clear-freeze');
  // A setting changed while frozen takes effect after Clear.
  await toggle(false);await settled(page);
  assert.equal(Number(await page.locator('#live-preview').getAttribute('data-solution')),2,'the frozen solution stays until Clear');
  assert.equal(await page.evaluate(()=>reviewReads),1);
  await page.click('#clear-freeze');
  await page.waitForFunction(()=>document.getElementById('live-preview').dataset.view==='live');
  assert.equal(Number(await page.locator('#live-preview').getAttribute('data-solution')),0);
  assert.equal(await page.evaluate(()=>document.activeElement.id),'take-photo');
  await page.waitForFunction(()=>/Automatic solving is off/.test(document.getElementById('camera-help').textContent));
  assert.equal(await page.evaluate(()=>reviewReads),2,'Clear reads the grid afresh');
  assert.equal(await page.evaluate(()=>reviewSolves.length),2,'with automatic solving off nothing is solved');
  assert.equal(Number(await page.locator('#live-preview').getAttribute('data-solution')),0);
  await page.screenshot({path:`browser-artifacts/${report.browser}-review-camera.png`});
  await page.keyboard.press('Escape');assert.equal(await page.locator('#camera-panel').isVisible(),false);
  assert.equal(await page.evaluate(()=>document.activeElement.id),'camera');
  assert.equal(await page.evaluate(()=>!!document.getElementById('solve').closest('[inert]')),false);
  assert.equal(await page.evaluate(()=>window.__camera.stream.getTracks().every(t=>t.readyState==='ended')),true);
  await page.evaluate(()=>clearInterval(reviewPaint));
  report.checks.push('real camera UI honours auto-solve off, keeps one OCR reading when toggled, cancels/hides pending solutions, rejects late replies, freezes a solved view until Clear (which is in the tab order and reads afresh); modal traps focus and restores background/opener on Escape');
}
async function run() {
  const server = await serve();
  try {
    await engines('app-review.json', async (page, report) => {
      report.checks = [];
      try {
        await backupChecks(page, report, server.base); await arithmeticChecks(page, report); await markChecks(page, report); await focusChecks(page, report);
        await screenChecks(page, report); await preferenceChecks(page, report);
      } catch (error) {
        report.statusText = await page.textContent('#status-text').catch(() => null);
        report.camera = await page.textContent('#camera-help').catch(() => null);
        throw error;
      }
    }, { context: { ...PHONE, acceptDownloads: true }, timeout: 30000 });
  } finally {
    await server.close();
  }
}
module.exports = { run, screenChecks };
main(module, run);
