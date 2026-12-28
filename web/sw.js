/* GridPuzzle owns only caches under this service-worker scope. */
const VERSION="__BUILD_ID__";
const PREFIX=`gridpuzzle:${self.registration.scope}:`;
const META=PREFIX+`meta:${VERSION}`;
const CONTENT=PREFIX+"content-v1";
const url=path=>new URL(path,self.registration.scope).href;
const scopeURL=new URL(self.registration.scope);
const RETAINED=url(".retained-solvers.json");
// Builds before the WebAssembly solver ship a .zip of Python modules; tabs may still run one.
const isSolver=asset=>/^solver\.[a-f0-9]{12}\.(?:wasm|zip)$/.test(asset.path);
// tesseract.js 6.0.1 loads one of the two LSTM cores per device
// (src/worker-script/browser/getCore.js): the SIMD build where
// wasm-feature-detect's simd() probe below validates, the plain build
// elsewhere. Offline storage needs only that one; where WebAssembly cannot be
// probed here, both are kept.
const SIMD_PROBE=new Uint8Array([0,97,115,109,1,0,0,0,1,5,1,96,0,1,123,3,2,1,0,10,10,1,8,0,65,0,253,15,253,98,11]);
function unusedCore(){
  try{return WebAssembly.validate(SIMD_PROBE)?"tesseract-core-lstm.wasm.js":"tesseract-core-simd-lstm.wasm.js";}
  catch{return null;}
}
function offlineAssets(assets,skip=unusedCore()){
  return skip?assets.filter(asset=>!asset.path.endsWith(`/tesseract-core/${skip}`)):assets;
}
// Messages for offline tasks. The fetch handler never puts exception text in
// a response; it fails generically. `gone` marks a file this build needs that
// is no longer on the server, with no identical copy anywhere (relocated()):
// after a deploy only the app update fixes that, not a retry.
const diagnostic=(message,details)=>Object.assign(Error(message),details);

function validateManifest(data,build=VERSION){
  if(data?.build!==build||!Array.isArray(data.assets))throw diagnostic("Update the app before downloading offline assets.");
  const seen=new Set();
  for(const asset of data.assets){
    if(!asset||typeof asset.path!=="string"||seen.has(asset.path)||!url(asset.path).startsWith(self.registration.scope)||!/^[a-f0-9]{64}$/.test(asset.sha256))throw diagnostic("Invalid offline asset manifest.");
    seen.add(asset.path);
  }
  return data.assets;
}
function assetKey(asset){return url(`.gridpuzzle-cache/${asset.sha256}`);}
// The whole body. `arrived` is told of each piece of a download as it comes.
async function bytesOf(response,signal,arrived){
  if(!arrived||!response.body)return response.arrayBuffer();
  const reader=response.body.getReader(),pieces=[];
  let size=0;
  for(;;){
    const {done,value}=await reader.read();
    signal?.throwIfAborted();
    if(done)break;
    arrived();
    pieces.push(value);
    size+=value.length;
  }
  const bytes=new Uint8Array(size);
  let at=0;
  for(const piece of pieces){bytes.set(piece,at);at+=piece.length;}
  return bytes;
}
async function digest(response,signal,arrived){
  signal?.throwIfAborted();
  const bytes=await bytesOf(response.clone(),signal,arrived);
  signal?.throwIfAborted();
  const hash=await crypto.subtle.digest("SHA-256",bytes);
  signal?.throwIfAborted();
  return [...new Uint8Array(hash)].map(v=>v.toString(16).padStart(2,"0")).join("");
}
// Without a connection a request fails, or the file it brings breaks off, with
// the browser's own words ("Load failed" in Safari; Firefox can call the
// second an AbortError that nobody asked for): say what to do instead.
async function online(path,signal,load){
  try{return await load();}
  catch(error){
    signal?.throwIfAborted();
    throw ["TypeError","AbortError"].includes(error?.name)?diagnostic(`Could not download ${path}. Stay online and retry.`):error;
  }
}
async function matchesAsset(response,asset,signal,arrived){return !!response?.ok&&(await digest(response,signal,arrived))===asset.sha256;}
async function contentCache(){return caches.open(CONTENT);}
function injectedCache(value){return !!value&&typeof value.match==="function"&&typeof value.put==="function";}
async function manifest({network=false,signal}={}){
  signal?.throwIfAborted();
  const cache=await caches.open(META),key=url("assets.json");
  let response=await cache.match(key);
  if(!response&&network){
    // Browsers may evict this cache under storage pressure. Restore the list
    // for this exact build rather than failing every request until a reinstall.
    response=await online("the app's file list",signal,()=>fetch(new Request(key,{cache:"reload",signal})));
    if(!response.ok)throw diagnostic("Could not load the offline manifest.");
    const assets=validateManifest(await online("the app's file list",signal,()=>response.clone().json()));
    signal?.throwIfAborted();
    try{await cache.put(key,response.clone());}catch{}
    return assets;
  }
  if(!response)throw diagnostic("The offline asset list is missing. Reload online.");
  return validateManifest(await response.clone().json());
}
async function verifiedAsset(cacheOrAsset,assetOrOptions={},maybeOptions={}){
  const injected=injectedCache(cacheOrAsset);
  const cache=injected?cacheOrAsset:await contentCache();
  const asset=injected?assetOrOptions:cacheOrAsset;
  const options=injected?maybeOptions:assetOrOptions;
  const {network=true,requireStorage=true,verifyStored=false,signal,arrived}=options||{};
  signal?.throwIfAborted();
  const key=assetKey(asset);
  let response=await cache.match(key);
  signal?.throwIfAborted();
  if(response&&verifyStored&&!(await matchesAsset(response,asset,signal))){signal?.throwIfAborted();await cache.delete(key);signal?.throwIfAborted();response=null;}
  if(response)return response;
  if(!network)return null;
  let same=false;
  await online(asset.path,signal,async()=>{
    response=await fetch(new Request(url(asset.path),{cache:"reload",signal}));
    signal?.throwIfAborted();
    same=await matchesAsset(response,asset,signal,arrived);
  });
  if(response.ok){
    if(!same)throw diagnostic(`Asset changed during download: ${asset.path}. Update the app and retry.`);
  }else{
    const gone=response.status===404;
    response=await relocated(asset,signal,arrived);
    if(!response)throw diagnostic(`Could not download ${asset.path}. Stay online and retry.`,{gone});
  }
  signal?.throwIfAborted();
  try{await cache.put(key,response.clone());}catch(error){
    if(requireStorage)throw error?.name==="QuotaExceededError"?diagnostic("The browser's storage for this app is full. Free some space and retry."):error;
  }
  signal?.throwIfAborted();
  return response;
}
async function offlineReadyFast(cacheOrAssets,maybeAssets){
  const injected=injectedCache(cacheOrAssets),cache=injected?cacheOrAssets:await contentCache(),assets=injected?maybeAssets:cacheOrAssets;
  for(const asset of assets)if(!(await cache.match(assetKey(asset))))return false;
  return true;
}
async function offlineReadyVerified(cacheOrAssets,maybeAssets){
  const injected=injectedCache(cacheOrAssets),cache=injected?cacheOrAssets:await contentCache(),assets=injected?maybeAssets:cacheOrAssets;
  for(const asset of assets)if(!(await verifiedAsset(cache,asset,{network:false,verifyStored:true})))return false;
  return true;
}
function routeAsset(request,target){
  const rootNavigation=request.mode==="navigate"&&target.origin===scopeURL.origin&&target.pathname===scopeURL.pathname;
  return rootNavigation?url("index.html"):target.href;
}
// What a build that is being installed has stored, and the list of one that
// waits, belong to nobody yet: meanwhile nothing is deleted. The next
// activation tidies up.
const newerBuild=()=>Boolean(self.registration.installing||self.registration.waiting);
async function pruneContent(assets){
  const keep=new Set(assets.map(assetKey)),cache=await contentCache();
  for(const request of await cache.keys()){
    if(newerBuild())return;
    if(!keep.has(request.url))await cache.delete(request);
  }
}
async function retainedSolvers(cache){
  try{
    const response=await (cache||await caches.open(META)).match(RETAINED);
    const assets=response?await response.json():[];
    validateManifest({build:VERSION,assets});
    return assets.filter(asset=>isSolver(asset)&&Array.isArray(asset.clients)&&asset.clients.every(id=>typeof id==="string"));
  }catch{return [];}
}
async function buildAssets(build){
  const name=PREFIX+`meta:${build}`;
  if(!(await caches.keys()).includes(name))return [];
  try{
    const response=await (await caches.open(name)).match(url("assets.json"));
    return response?validateManifest(await response.json(),build):[];
  }catch{return [];}
}
// The origin's current asset list and the build it describes, whichever
// that is; no build and no assets when it cannot be read. GitHub Pages lets
// browsers keep every file for ten minutes, so the HTTP cache may still
// hold the list a deploy replaced.
async function originManifest(signal){
  try{
    const response=await fetch(new Request(url("assets.json"),{cache:"reload",signal}));
    const data=response.ok?await response.json():null;
    if(typeof data?.build==="string")return {build:data.build,assets:validateManifest(data,data.build)};
  }catch{signal?.throwIfAborted();}
  return {build:null,assets:[]};
}
// The builds this worker has asked the browser to look for.
const updateRequested=new Set();
/* The origin serves another build than this worker's: a deploy the browser
   may not have looked for yet. It looks when a page navigates, and may when
   a page starts a worker, so a page kept open that, say, only downloads for
   offline use would not offer the update until it reloads. Ask the browser
   to look now; once it has installed that build's worker, the page offers
   "Update app & reload" ("updatefound", offline.js). Once per build while
   this worker runs, so that a page reading many missing files, even at the
   same time, does not start a check for each: the build is recorded before
   anything is awaited. A worker the browser stopped while idle starts again
   with nothing recorded and may ask once more; a check that finds that
   build's worker already installed changes nothing. The check is never
   awaited, and one that fails changes nothing else. The browser refuses the
   check of an installing worker, which then does not ask for that build
   again while it runs; the browser looks at the next navigation anyway,
   such as the reload that activates an update. */
function requestUpdate(build){
  if(!build||build===VERSION||updateRequested.has(build))return;
  updateRequested.add(build);
  Promise.resolve().then(()=>self.registration.update()).catch(()=>{});
}
/* A deploy replaces the whole site, so an older build's versioned URLs stop
   existing while its pages and its worker still run, until the user chooses
   "Update app & reload". Another manifest may list the same bytes under its
   own URL: the other stored ones, newest first (after a deploy, the waiting
   build's), then the origin's current one, whose build, if it is another,
   the browser is asked to find now (requestUpdate()). A copy is accepted
   only if its digest matches; nothing is substituted because its name
   matches. */
async function relocated(asset,signal,arrived){
  const tried=new Set([asset.path]);
  const from=async assets=>{
    for(const other of assets){
      if(other.sha256!==asset.sha256||tried.has(other.path))continue;
      tried.add(other.path);
      const response=await online(asset.path,signal,()=>fetch(new Request(url(other.path),{cache:"reload",signal})));
      signal?.throwIfAborted();
      if(await online(asset.path,signal,()=>matchesAsset(response,asset,signal,arrived)))return response;
    }
    return null;
  };
  // CacheStorage lists caches in the order they were created.
  const stored=(await caches.keys()).filter(name=>name.startsWith(PREFIX+"meta:")&&name!==META).reverse();
  for(const name of stored){
    const found=await from(await buildAssets(name.slice((PREFIX+"meta:").length)));
    if(found)return found;
  }
  const origin=await originManifest(signal);
  requestUpdate(origin.build);
  return from(origin.assets);
}
function assetBuild(key){
  const path=key.slice(self.registration.scope.length);
  return path.match(/^(?:solver\.|solver-worker\.)([a-f0-9]{12})\.(?:wasm|zip|js)$/)?.[1]
    ||path.match(/^vendor\/([a-f0-9]{12})\//)?.[1];
}
// A worker that an old tab starts is a new client: it joins the owners of that
// tab's build, `path` its solver, before it asks for its modules. One at a
// time, or two workers started together would lose one of them.
let joined=Promise.resolve();
function joinOwners(path,id){
  return joined=joined.then(async()=>{
    const cache=await caches.open(META),assets=await retainedSolvers(cache),owner=assets.find(asset=>asset.path===path);
    if(!owner||owner.clients.includes(id))return;
    owner.clients.push(id);
    await cache.put(RETAINED,new Response(JSON.stringify(assets)));
  }).catch(()=>{/* A full storage must not cost the worker its script. */});
}
async function historicalAsset(key,clientId,workerId){
  let build=assetBuild(key);
  if(clientId&&(!build||workerId)){
    // An old tab's lazy imports of unversioned modules come from its own
    // build. Runtime URLs carry their build and need no client ID.
    const owner=(await retainedSolvers()).find(asset=>asset.clients.includes(clientId));
    if(owner){
      build??=assetBuild(url(owner.path));
      if(workerId)await joinOwners(owner.path,workerId);
    }
  }
  return build?(await buildAssets(build)).find(asset=>url(asset.path)===key):null;
}
async function preserveActiveSolvers(){
  // Preserve whole outgoing builds, not just their solver archives. A worker
  // can still need its Python module, WASM, stdlib and lock file after activation.
  // Include the owning tabs: worker enumeration varies by engine and a worker
  // still loading its script may not be enumerable yet. Later tabs/workers
  // must not prolong retention of unrelated old archives.
  const clients=await self.clients.matchAll({type:"all",includeUncontrolled:true});
  const alive=new Set(clients.filter(client=>client.url.startsWith(self.registration.scope)&&(
    client.type==="window"||client.type==="worker"||client.type==="sharedworker"
    ||/\/solver-worker(?:\.[a-f0-9]{12})?\.js$/.test(new URL(client.url).pathname)
  )).map(client=>client.id));
  const previous=(await caches.keys()).filter(key=>key.startsWith(PREFIX+"meta:")&&key!==META);
  const keep=new Map();
  // Preserve owners recorded by earlier updates before adding the outgoing
  // build, so another update cannot reset an old archive's client lifetime.
  for(const key of previous){
    const meta=await caches.open(key);
    for(const asset of await retainedSolvers(meta)){
      const owners=asset.clients.filter(id=>alive.has(id));
      keep.set(asset.path,{...asset,clients:owners});
    }
  }
  for(const key of previous){
    const meta=await caches.open(key),response=await meta.match(url("assets.json"));
    if(!response)continue;
    try{
      const assets=validateManifest(await response.json(),key.slice((PREFIX+"meta:").length));
      // A tab that already owns an older retained build never ran this one:
      // recording it again would keep every intermediate build alive for as
      // long as that single tab stays open.
      const owned=new Set([...keep.values()].flatMap(asset=>asset.clients));
      for(const asset of assets)if(isSolver(asset)&&!keep.has(asset.path))keep.set(asset.path,{...asset,clients:[...alive].filter(id=>!owned.has(id))});
    }catch{/* Damaged old metadata must not prevent a verified update. */}
  }
  const retained=[...keep.values()].filter(asset=>asset.clients.length);
  await (await caches.open(META)).put(RETAINED,new Response(JSON.stringify(retained)));
  // An existing worker may still route through its previous controller.
  // Keep that controller's manifest while its archive has live owners too.
  const retainedPaths=new Set(retained.map(asset=>asset.path));
  for(const key of previous){
    const name=`solver.${key.slice((PREFIX+"meta:").length)}.`;
    if(!newerBuild()&&!retainedPaths.has(name+"wasm")&&!retainedPaths.has(name+"zip"))await caches.delete(key);
  }
  const assets=[];
  for(const asset of retained)assets.push(...await buildAssets(assetBuild(url(asset.path))));
  return assets;
}

self.addEventListener("install",event=>event.waitUntil((async()=>{
  const job={controller:new AbortController()},signal=job.controller.signal;
  const phase=work=>assetPhase(job,work,"App update stalled. Stay online and retry the update.");
  try{
    const response=await phase(()=>fetch(new Request(url("assets.json"),{cache:"reload",signal})));
    if(!response.ok)throw diagnostic("Could not load the offline manifest.");
    const assets=validateManifest(await phase(()=>response.clone().json()));
    const cache=await phase(()=>contentCache());
    // Install the complete solver before this build can control tabs.
    // Content addressing reuses identical bytes without dropping verification.
    const shell=assets.filter(a=>a.path.startsWith("icons/")||!a.path.includes("/"));
    for(const asset of shell)await phase(arrived=>verifiedAsset(cache,asset,{verifyStored:true,signal,arrived}));
    // Another build that took over meanwhile may have deleted some of them.
    for(const asset of shell)await phase(arrived=>verifiedAsset(cache,asset,{signal,arrived}));
    const meta=await phase(()=>caches.open(META));
    // Publish the manifest last. A failed or timed-out phase must not proceed
    // to later writes, claim clients, or turn a late completion into success.
    await phase(()=>meta.put(url("assets.json"),response));
  }catch(error){job.controller.abort(error);throw error;}
})()));
// Pages that ask for a file while it is still coming share its download: on a
// slow line every new try to read a photograph would start the same file again
// beside the running one. A download that fails, or stands still for a minute,
// fails for all of them and is forgotten, so that the next request starts anew.
// The offline job has downloads of its own.
const coming=new Map();
function sharedAsset(asset){
  if(!coming.has(asset.sha256)){
    const job={controller:new AbortController()};
    job.response=assetPhase(job,arrived=>verifiedAsset(asset,{requireStorage:false,signal:job.controller.signal,arrived}),
      `Could not download ${asset.path}. Stay online and retry.`,60000).finally(()=>coming.delete(asset.sha256));
    coming.set(asset.sha256,job);
  }
  return coming.get(asset.sha256).response.then(response=>response.clone());
}
let activationReady=Promise.resolve();
self.addEventListener("activate",event=>event.waitUntil(activationReady=(async()=>{
  try{
    const assets=await manifest(),retained=await preserveActiveSolvers();
    await pruneContent([...assets,...retained]);
  }catch{
    // Activation always completes, so a retention or pruning failure (an
    // evicted manifest, a quota error while writing the retention index)
    // must not leave this worker unable to route requests. Stale caches
    // are pruned by the next update; the fetch path restores the manifest.
  }
  await self.clients.claim();
})()));
self.addEventListener("fetch",event=>{
  const request=event.request,target=new URL(request.url);
  if(request.method!=="GET"||target.origin!==self.location.origin||!request.url.startsWith(self.registration.scope)||request.headers.has("range"))return;
  event.respondWith((async()=>{
    // A rejected activation must fail open: the routing below already falls
    // back to the network whenever no verified asset can be identified.
    await activationReady.catch(()=>{});
    let assets;
    // Without a usable asset list (evicted, or this worker outlived its build)
    // the page must still load from the network instead of failing every request.
    try{assets=await manifest({network:true});}catch{return fetch(request);}
    if(target.href===url("assets.json"))return (await (await caches.open(META)).match(url("assets.json")))||fetch(request);
    try{
      const key=routeAsset(request,target),current=assets.find(a=>url(a.path)===key);
      // `resultingClientId`: the worker whose script this is.
      const historical=request.mode==="navigate"?null:await historicalAsset(key,event.clientId,event.resultingClientId);
      const asset=historical||current;
      if(!asset)return fetch(request);
      // An outgoing build's URL may no longer exist on the origin. Identical
      // bytes under the current immutable URL are a safe cache-miss fallback;
      // never substitute a dependency merely because its filename matches.
      // verifiedAsset() looks further, in the other manifests (relocated()),
      // when that URL is missing too, as a page of this worker's own build
      // finds after a deploy.
      const equivalent=historical&&assets.find(current=>current.sha256===asset.sha256),wanted=equivalent||asset;
      const response=await verifiedAsset(wanted,{network:false})||await sharedAsset(wanted);
      // A digest cache may reuse a module downloaded under another build's URL.
      // Strip that old response URL so relative imports resolve against THIS
      // request's versioned directory, not the cache entry's original location.
      return new Response(response.body,{status:response.status,statusText:response.statusText,headers:response.headers});
    }catch(error){
      // Fail closed, but legibly: a rejected respondWith reaches the page only
      // as "Failed to fetch". A 502 says what failed and is never cached.
      console.warn(`GridPuzzle service worker: ${error?.message||String(error)} (${target.href})`);
      return new Response("Request failed.",{status:502,statusText:"Bad Gateway",headers:{"content-type":"text/plain; charset=utf-8","cache-control":"no-store"}});
    }
  })());
});
// One build-scoped job, shared by tabs. A page timing out never cancels another
// tab's healthy download. Each phase has its own worker-owned deadline covering
// fetch, body verification and storage, and retries can join current progress.
// The deadline is for a pause: `work` gets a function that starts it again, for
// each piece of a file that arrives.
let offlineJob = null, offlineSerial = 0;
const OFFLINE_PHASE_MS = 240000;
function assetPhase(job, work, message = "Offline download stalled. Stay online and retry.", limit = OFFLINE_PHASE_MS) {
  let timer, arrived;
  const deadline = new Promise((_, reject) => {
    arrived = () => {
      const due = Date.now() + limit;
      clearTimeout(timer);
      timer = setTimeout(() => {
        // Far too late: the phone slept, during an app switch say, and the
        // download has not had its time.
        if (Date.now() > due + 5000) { arrived(); return; }
        const error = diagnostic(message);
        job.controller.abort(error); reject(error);
      }, limit);
    };
  });
  arrived();
  return Promise.race([Promise.resolve().then(() => {
    job.controller.signal.throwIfAborted();
    return work(arrived);
  }), deadline]).then(result => {
    job.controller.signal.throwIfAborted();
    return result;
  }).finally(() => clearTimeout(timer));
}
function offlineNotify(job, message) {
  job.last = { ...message, jobId: job.id };
  job.told = Date.now();
  for (const [key, port] of job.ports) {
    try { port.postMessage(job.last); } catch { job.ports.delete(key); }
    if (message.done || message.error) { try { port.close?.(); } catch {} }
  }
}
function prepareOffline(port, clientId) {
  let job = offlineJob;
  if (!job) {
    job = { id: ++offlineSerial, controller: new AbortController(), ports: new Map(),
      last: { progress: 0, total: 1 }, told: Date.now(), promise: null };
    offlineJob = job;
    job.promise = Promise.resolve().then(async () => {
      try {
        const signal = job.controller.signal;
        const assets = offlineAssets(await assetPhase(job, () => manifest({ network: true, signal })));
        const cache = await assetPhase(job, () => contentCache());
        for (let i = 0; i < assets.length; i++) {
          await assetPhase(job, going => verifiedAsset(cache, assets[i], { verifyStored: true, requireStorage: true, signal, arrived() {
            going();
            // The page has a limit of its own, which starts again with every message.
            if (Date.now() - job.told >= 10000) offlineNotify(job, job.last);
          } }));
          signal.throwIfAborted();
          offlineNotify(job, { progress: i + 1, total: assets.length });
        }
        // Read back stored bytes rather than certifying an attempted cache put.
        for (const asset of assets) {
          const stored = await assetPhase(job, () => verifiedAsset(cache, asset, { network: false, verifyStored: true, signal }));
          if (!stored) throw diagnostic("Offline verification failed. Retry while online.");
        }
        signal.throwIfAborted();
        offlineNotify(job, { done: true, ready: true });
      } catch (error) {
        job.controller.abort(error);
        offlineNotify(job, { error: error?.message || String(error), ...(error?.gone ? { gone: true } : {}) });
      } finally {
        if (offlineJob === job) offlineJob = null;
        job.ports.clear();
      }
    });
  }
  // A new request from the same tab replaces only its obsolete message port.
  const key = clientId || port;
  if (!job.ports.has(key) && job.ports.size >= 16) {
    port.postMessage({ error: "Too many offline download listeners. Retry shortly." });
    port.close?.(); return Promise.resolve();
  }
  try { job.ports.get(key)?.close?.(); } catch {}
  job.ports.set(key, port);
  try { port.postMessage({ ...job.last, jobId: job.id }); } catch { job.ports.delete(key); }
  return job.promise;
}
// The user has chosen an update, which has to wait until this worker has
// nothing left to do.
function stopDownloads() {
  for (const job of [offlineJob, ...coming.values()])
    job?.controller.abort(diagnostic("The download was stopped for an update of the app. Start it again afterwards."));
}
self.addEventListener("message", event => {
  if (event.data?.type === "ACTIVATE") { self.skipWaiting(); return; }
  if (event.data?.type === "STOP_DOWNLOADS") { stopDownloads(); return; }
  const port = event.ports[0]; if (!port) return;
  if (event.data?.type === "PREPARE_OFFLINE") {
    event.waitUntil(prepareOffline(port, event.source?.id)); return;
  }
  event.waitUntil((async () => {
    try {
      if (event.data?.type !== "OFFLINE_STATUS") throw diagnostic("Unknown offline task");
      // Nobody misses a licence text without a connection: an update that brings
      // another one leaves the app as ready as it was, and a picture that was read
      // online, for which nothing asks for them, makes it ready.
      const needed = offlineAssets(await manifest()).filter(asset => !/^licenses\/|LICENSE\.txt$/.test(asset.path));
      port.postMessage({ done: true, ready: await offlineReadyFast(needed) });
    } catch (error) { port.postMessage({ error: error?.message || String(error) }); }
    finally { port.close?.(); }
  })());
});
