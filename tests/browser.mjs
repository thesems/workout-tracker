// Dependency-free Chromium DevTools integration test.
// Run relay on localhost:18080 and Chromium with --remote-debugging-port=19222.
import assert from 'node:assert/strict';
const endpoint = process.env.LIFT_TEST_URL || 'http://localhost:18080';
const relayEndpoint = process.env.LIFT_TEST_RELAY_URL || endpoint;
const enrollmentSecret = process.env.LIFT_TEST_ENROLLMENT_SECRET || 'operator';
const browserInfo = await (await fetch('http://127.0.0.1:19222/json/version')).json();
const socket = new WebSocket(browserInfo.webSocketDebuggerUrl);
await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject; });
let nextID = 0; const waiting = new Map(), errors = [];
socket.onmessage = e => {
 const message = JSON.parse(e.data);
 if (message.id) { const waiter = waiting.get(message.id); waiting.delete(message.id); if (message.error) waiter.reject(new Error(JSON.stringify(message.error))); else waiter.resolve(message.result); }
 if (message.method === 'Runtime.exceptionThrown') errors.push(message.params.exceptionDetails.text + ': ' + message.params.exceptionDetails.exception?.description);
};
function send(method, params = {}, sessionId) {
 return new Promise((resolve, reject) => { const id = ++nextID; waiting.set(id, { resolve, reject }); socket.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) })); });
}
const delay = ms => new Promise(r => setTimeout(r, ms));
const contexts = [];
async function device(migrate = false, existingContext) {
 const browserContextId = existingContext || (await send('Target.createBrowserContext')).browserContextId; if (!existingContext) contexts.push(browserContextId);
 const { targetId } = await send('Target.createTarget', { url: 'about:blank', browserContextId });
 const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
 const call = (method, params) => send(method, params, sessionId);
 await call('Runtime.enable'); await call('Page.enable');
 const evalJS = async expression => {
  const r = await call('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, replMode: true });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
  return r.result.value;
 };
 if (migrate) await call('Page.addScriptToEvaluateOnNewDocument', { source: `window.seedPromise=new Promise((resolve,reject)=>{const req=indexedDB.open('lift-local-v1',1);req.onupgradeneeded=()=>{for(const s of ['exercises','templates','workouts','state'])req.result.createObjectStore(s,{keyPath:'id'})};req.onsuccess=()=>{const db=req.result;const tx=db.transaction(['state','workouts'],'readwrite');tx.objectStore('state').put({id:'initialized',value:true});tx.objectStore('state').put({id:'draft',value:{id:'legacy-draft',name:'Unfinished',items:[{exerciseId:'bench',sets:[{kg:50,reps:5}]}],startedAt:'2026-01-01'}});tx.objectStore('workouts').put({id:'legacy',name:'Legacy session',items:[{exerciseId:'bench',sets:[{kg:90,reps:12,done:true}]}],startedAt:'2026-01-01',endedAt:'2026-01-02'});tx.oncomplete=()=>{db.close();resolve()}};req.onerror=()=>reject(req.error)});` });
 // Migration uses a separate origin bootstrap without loading the application.
 if (migrate) {
  await call('Page.navigate', { url: endpoint + '/manifest.webmanifest' }); await delay(300);
  await evalJS('seedPromise');
 }
 await call('Page.navigate', { url: endpoint });
 let ready = false;
 for (let i = 0; i < 100; i++) {
  await delay(100);
  try { ready = await evalJS(`!!document.querySelector('[data-nav="more"]')`); } catch {}
  if (ready) break;
 }
 if (!ready) throw new Error('App did not initialize: ' + await evalJS('document.body.innerText'));
 await evalJS(`window.s=await import('./storage.js');`);
 return { call, eval: evalJS, targetId, contextId: browserContextId };
}
try {
 // Modal actions must reach the document-level handlers, and unsaved template
 // details must survive choosing exercises and creating a custom exercise.
 const ui = await device();
 const clickUI = selector => ui.eval(`document.querySelector(${JSON.stringify(selector)}).click()`);
 const fillUI = (selector, value) => ui.eval(`{const input=document.querySelector(${JSON.stringify(selector)});input.value=${JSON.stringify(value)};input.dispatchEvent(new Event('input',{bubbles:true}))}`);
 const waitUI = async expression => {
  for(let i=0;i<100;i++){if(await ui.eval(expression))return;await delay(50)}
  assert.fail('UI did not reach expected state: '+expression);
 };
 await clickUI('[data-nav="templates"]');await clickUI('[data-new-template]');
 await fillUI('#template-name','Modal regression template');
 await clickUI('[data-template-add]');
 assert.equal(await ui.eval(`!!document.getElementById('exercise-search')`),true);
 await clickUI('[data-pick-exercise="starter-exercise-0"]');
 assert.equal(await ui.eval(`document.getElementById('template-name').value`),'Modal regression template');
 await fillUI('[data-template-sets="0"]','4');
 await clickUI('[data-template-add]');await clickUI('[data-pick-exercise="starter-exercise-1"]');
 assert.equal(await ui.eval(`document.querySelector('[data-template-sets="0"]').value`),'4');
 await clickUI('[data-template-remove="1"]');
 assert.equal(await ui.eval(`document.querySelectorAll('[data-template-sets]').length`),1);
 await clickUI('[data-template-add]');await clickUI('[data-new-exercise]');
 await fillUI('#new-ex-name','Custom modal exercise');await clickUI('[data-save-new-exercise]');
 await waitUI(`!!document.getElementById('template-name')`);
 assert.equal(await ui.eval(`document.getElementById('template-name').value`),'Modal regression template');
 await clickUI('[data-save-template]');
 await waitUI(`!document.querySelector('.modal')`);
 const savedTemplate=await ui.eval(`(await s.all('templates')).find(t=>t.name==='Modal regression template')`);
 assert.ok(savedTemplate);assert.equal(savedTemplate.items.length,2);assert.equal(savedTemplate.items[0].setCount,4);
 const customExercise=await ui.eval(`(await s.all('exercises')).find(e=>e.name==='Custom modal exercise')`);
 assert.equal(savedTemplate.items[1].exerciseId,customExercise.id);
 await clickUI(`[data-edit-template="${savedTemplate.id}"]`);
 await fillUI('#template-name','Edited modal template');await clickUI('[data-template-remove="0"]');await clickUI('[data-save-template]');
 await waitUI(`!document.querySelector('.modal')`);
 const editedTemplate=await ui.eval(`await s.get('templates',${JSON.stringify(savedTemplate.id)})`);
 assert.equal(editedTemplate.name,'Edited modal template');assert.equal(editedTemplate.items.length,1);
 await clickUI(`[data-edit-template="${savedTemplate.id}"]`);await clickUI('[role="dialog"]');
 assert.equal(await ui.eval(`!!document.querySelector('.modal')`),true);
 await clickUI('[data-close-modal]');assert.equal(await ui.eval(`!!document.querySelector('.modal')`),false);
 await clickUI('[data-new-template]');await clickUI('[data-close-backdrop]');
 assert.equal(await ui.eval(`!!document.querySelector('.modal')`),false);
 await clickUI('[data-nav="home"]');await clickUI('[data-start-blank]');
 await waitUI(`!!document.querySelector('[data-rename-workout]')`);
 await clickUI('[data-rename-workout]');await fillUI('#workout-name','Modal workout');await clickUI('[data-save-name]');
 await waitUI(`document.querySelector('h1').textContent==='Modal workout'`);
 await clickUI('[data-add-workout-exercise]');await clickUI(`[data-pick-exercise="${customExercise.id}"]`);
 await waitUI(`document.querySelectorAll('[data-remove-ex]').length===1`);
 console.log('PASS: template create/edit, exercise selection/custom creation, set counts and workout modal actions');
 const a = await device();
 assert.equal((await a.eval(`await s.all('exercises')`)).length, 17);
 await a.eval(`document.querySelector('[data-start="starter-template-0"]').click()`); await delay(200);
 const firstDraft = await a.eval(`((await s.all('state')).find(x=>x.id.startsWith('draft:'))).value`);
 assert.ok(firstDraft.items[0].id); assert.ok(firstDraft.items[0].sets[0].id);
 await a.eval(`const weight=document.querySelector('[data-set-input="0:0:kg"]');weight.value='90';weight.dispatchEvent(new Event('input',{bubbles:true}));`); await delay(100);
 await a.eval(`const reps=document.querySelector('[data-set-input="0:0:reps"]');reps.value='12';reps.dispatchEvent(new Event('input',{bubbles:true}));`); await delay(100);
 const edited = await a.eval(`((await s.all('state')).find(x=>x.id.startsWith('draft:'))).value`);
 assert.equal(edited.items[0].sets[0].id, firstDraft.items[0].sets[0].id);
 assert.equal(edited.items[0].sets[0].kg, 90); assert.equal(edited.items[0].sets[0].reps, 12);
 await a.eval(`document.querySelector('[data-nav="more"]').click()`); await delay(100);
 assert.equal(await a.eval(`document.getElementById('relay-secret').required`), true);
 for (const secret of ['', '   ']) {
  assert.equal(await a.eval(`try{await s.connect(${JSON.stringify(relayEndpoint)},${JSON.stringify(secret)});null}catch(e){e.message}`), 'Enrollment secret is required');
 }
 assert.equal(await a.eval(`try{await s.connect(${JSON.stringify(relayEndpoint)},'incorrect-enrollment-test-secret');null}catch(e){e.message}`), 'Enrollment secret is incorrect');
 assert.equal(await a.eval(`(await s.status()).config`), undefined);
 await a.eval(`document.getElementById('relay-url').value=${JSON.stringify(relayEndpoint)};document.getElementById('relay-secret').value='incorrect-enrollment-test-secret';document.querySelector('[data-sync-action="connect"]').focus();document.querySelector('[data-sync-action="connect"]').click()`);
 let visibleEnrollmentError=false;
 for(let i=0;i<50;i++){await delay(100);if(await a.eval(`document.querySelector('#sync-panel [role="status"]').textContent.includes('Enrollment secret is incorrect')`)){visibleEnrollmentError=true;break}}
 assert.equal(visibleEnrollmentError,true);
 assert.equal(await a.eval(`document.querySelector('[data-sync-action="connect"]').disabled`),false);
 // The deliberate UI failure was rendered; do not treat its expected console error as a suite failure.
 errors.splice(0, errors.length, ...errors.filter(error=>!error.includes('Enrollment secret is incorrect')));
 console.log('PASS: enrollment rejects blank/incorrect secrets and focused signup buttons show errors');
 await a.eval(`await s.put('state',{id:'garmin-sync-settings',value:{auto:false}});document.getElementById('garmin-key').value='isolated-browser-key-a';document.querySelector('[data-garmin-save]').click()`);await delay(200);
 assert.equal(await a.eval(`(await s.get('state','garmin-credentials')).value.apiKey`),'isolated-browser-key-a');
 await a.eval(`document.getElementById('relay-url').value=${JSON.stringify(relayEndpoint)};document.getElementById('relay-secret').value=${JSON.stringify(enrollmentSecret)};document.querySelector('[data-sync-action="connect"]').focus();document.querySelector('[data-sync-action="connect"]').click()`);
 let visibleConnected=false;
 for(let i=0;i<100;i++){await delay(100);if(await a.eval(`!!document.querySelector('[data-sync-action="sync"]:not(:disabled)')`)){visibleConnected=true;break}}
 assert.equal(visibleConnected,true);
 const kit = await a.eval(`await s.recoveryKit()`);
 assert.ok(kit.config.account); assert.equal((await a.eval(`await s.status()`)).pending, 0);
 const b = await device(); await b.eval(`await s.recover(${JSON.stringify(kit)})`);
 assert.deepEqual(await b.eval(`((await s.all('state')).find(x=>x.id.startsWith('draft:'))).value`), edited);
 const bStatus = await b.eval(`await s.status()`); assert.equal(bStatus.pending, 0);
 console.log('PASS: existing UI writes stable IDs; encryption, upload and fresh-device recovery');
 assert.equal(await b.eval(`(await s.get('state','garmin-credentials')).value.apiKey`),'isolated-browser-key-a');
 await b.eval(`document.querySelector('[data-nav="more"]').click()`);await delay(100);
 assert.equal(await b.eval(`document.getElementById('garmin-key').value`),'');
 const unrelated=await device();
 assert.equal(await unrelated.eval(`await s.get('state','garmin-credentials')`),undefined);
 await unrelated.eval(`await s.put('state',{id:'garmin-sync-settings',value:{auto:false}});await s.put('state',{id:'garmin-credentials',value:{apiKey:'isolated-browser-key-b'}});await s.connect(${JSON.stringify(relayEndpoint)}, ${JSON.stringify(enrollmentSecret)})`);
 assert.equal(await a.eval(`(await s.get('state','garmin-credentials')).value.apiKey`),'isolated-browser-key-a');
 const stored=await a.eval(`JSON.stringify(await (await fetch(${JSON.stringify(relayEndpoint)}+'/events?account='+${JSON.stringify(kit.config.account)},{headers:{Authorization:'Bearer '+${JSON.stringify(kit.config.token)}}})).json())`);
 assert.ok(!stored.includes('isolated-browser-key-a'));
 console.log('PASS: per-user settings, encrypted credential pairing and unrelated-account isolation');

 // Offline edits on both devices, including same- and different-field conflicts.
 await a.eval(`window.av=((await s.all('state')).find(x=>x.id.startsWith('draft:')));av.value.items[0].sets[0].kg=100;await s.put('state',av);`);
 await b.eval(`window.bv=((await s.all('state')).find(x=>x.id.startsWith('draft:')));bv.value.items[0].sets[0].reps=15;await s.put('state',bv);`);
 await a.eval('await s.sync()'); await b.eval('await s.sync()'); await a.eval('await s.sync()');
 const mergedA = await a.eval(`((await s.all('state')).find(x=>x.id.startsWith('draft:'))).value`), mergedB = await b.eval(`((await s.all('state')).find(x=>x.id.startsWith('draft:'))).value`);
 assert.deepEqual(mergedA, mergedB); assert.equal(mergedA.items[0].sets[0].kg, 100); assert.equal(mergedA.items[0].sets[0].reps, 15);
 console.log('PASS: concurrent offline field edits converge on two devices');
 // A stale UI snapshot must not clobber newly downloaded fields.
 await a.eval(`window.stale=(await s.all('state')).find(x=>x.id.startsWith('draft:'))`);
 await b.eval(`window.remote=(await s.all('state')).find(x=>x.id.startsWith('draft:'));remote.value.name='Remote name';await s.put('state',remote);await s.sync()`);
 await a.eval(`await s.sync();await new Promise(r=>setTimeout(r,200));stale.value.items[0].sets[0].kg=110;await s.put('state',stale)`);
 assert.equal((await a.eval(`((await s.all('state')).find(x=>x.id.startsWith('draft:'))).value`)).name, 'Remote name');
 console.log('PASS: stale UI preserves unseen remote fields');
 // Atomic finish removes one draft; a new workout has its own stable identity.
 await a.eval(`await s.batch([{store:'workouts',value:{...stale.value,id:'completed',endedAt:new Date().toISOString()}},{store:'state',id:stale.id}]);await s.put('state',{id:'draft:next-workout',value:{...stale.value,id:'next-workout'}})`);
 assert.equal((await a.eval(`((await s.all('state')).find(x=>x.id.startsWith('draft:'))).value`)).id, 'next-workout');
 await a.eval('await s.sync()'); await b.eval('await s.sync()');
 // Recovery must reject wrong keys without changing existing materialized data.
 const before = await b.eval(`await s.all('workouts')`);
 const badKit = { ...kit, key: btoa('x'.repeat(32)) };
 assert.equal(await b.eval(`try{await s.recover(${JSON.stringify(badKit)});false}catch{true}`), true);
 assert.deepEqual(await b.eval(`await s.all('workouts')`), before);
 console.log('PASS: atomic finish, new workout and non-destructive wrong-key recovery');
 // Independently started sessions stay distinct rather than merging their fields.
 await a.eval(`await s.put('state',{id:'draft:session-a',value:{id:'session-a',name:'Session A',startedAt:'2026-11-04',items:[]}})`);
 await b.eval(`await s.put('state',{id:'draft:session-b',value:{id:'session-b',name:'Session B',startedAt:'2026-11-04',items:[]}})`);
 await a.eval('await s.sync()'); await b.eval('await s.sync()'); await a.eval('await s.sync()');
 assert.equal((await a.eval(`await s.get('state','draft:session-b')`)).value.name, 'Session B');
 assert.equal((await b.eval(`await s.get('state','draft:session-a')`)).value.name, 'Session A');
 console.log('PASS: independently started sessions remain separate');
 // Acknowledgement loss must retain the exact envelope through a restart.
 await a.eval(`await s.put('exercises',{id:'lost-ack',name:'Retry test'});window.originalFetch=window.fetch;window.dropAck=true;window.fetch=async (...args)=>{const response=await originalFetch(...args);if(dropAck&&args[1]?.method==='POST'&&String(args[0]).includes('/events?')){dropAck=false;throw new Error('Simulated lost acknowledgement')}return response};try{await s.sync()}catch{};window.fetch=originalFetch`);
 const retryRow = await a.eval(`(await s.all('events')).find(x=>x.event.entityId==='lost-ack')`);
 assert.equal(retryRow.uploaded, false); assert.ok(retryRow.envelope);
 await a.call('Page.reload'); await delay(400); await a.eval(`window.s=await import('./storage.js');await s.sync()`);
 const retried = await a.eval(`(await s.all('events')).find(x=>x.event.entityId==='lost-ack')`);
 assert.equal(retried.uploaded, true); assert.deepEqual(retried.envelope, retryRow.envelope);
 console.log('PASS: lost acknowledgements retry identical ciphertext after restart');
 // Checkpoints reject changed records and a substituted earlier valid ciphertext.
 assert.equal(await a.eval(`window.realFetch=window.fetch;window.fetch=async (...args)=>{const response=await realFetch(...args);if(String(args[0]).includes('/events/')){const value=await response.json();value.cursor++;return new Response(JSON.stringify(value))}return response};try{await s.sync();false}catch{true}finally{window.fetch=realFetch}`), true);
 assert.equal(await b.eval(`window.realFetch=window.fetch;window.fetch=async (...args)=>{const response=await realFetch(...args);if(String(args[0]).includes('/events?')&&(!args[1]?.method||args[1]?.method==='GET')){const page=await response.json();if(page.records.length>1)page.records[1]={...page.records[0],cursor:page.records[1].cursor};return new Response(JSON.stringify(page))}return response};try{await s.recover(${JSON.stringify(kit)});false}catch{true}finally{window.fetch=realFetch}`), true);
 console.log('PASS: trusted checkpoints reject rollback and substituted history');
 // IndexedDB transaction abort cannot partially add events or entities.
 const count = (await a.eval('await s.status()')).total;
 assert.equal(await a.eval(`try{await s.batch([{store:'exercises',value:{id:'must-rollback',name:'test'}},{store:'bad',value:{id:'invalid'}}]);false}catch{true}`), true);
 assert.equal(await a.eval(`await s.get('exercises','must-rollback')`), undefined);
 assert.equal((await a.eval('await s.status()')).total, count);
 console.log('PASS: transaction failure rolls back both event and materialized data');
 // Offline reload after SW activation and a saved event across restart.
 await a.eval(`await navigator.serviceWorker.ready`); await delay(300);
 await a.call('Network.enable'); await a.call('Network.emulateNetworkConditions', { offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0 });
 await a.call('Page.reload'); await delay(700);
 assert.equal(await a.eval(`!!document.querySelector('[data-nav="more"]')`), true);
 await a.eval(`window.s=await import('./storage.js');await s.put('exercises',{id:'offline-exercise',name:'Offline exercise'})`);
 assert.equal((await a.eval(`await s.get('exercises','offline-exercise')`)).name, 'Offline exercise');
 await a.call('Network.emulateNetworkConditions', { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
 await a.eval(`await s.sync()`); await b.eval('await s.sync()');
 assert.equal((await b.eval(`await s.get('exercises','offline-exercise')`)).name, 'Offline exercise');
 console.log('PASS: offline application reload, durable writes and eventual synchronization');
 // Tabs share one sequence, and recovery invalidates stale tabs' keys and views.
 const secondTab = await device(false, a.contextId);
 await Promise.all([a.eval(`await s.put('exercises',{id:'tab-a',name:'Tab A'});await s.sync()`), secondTab.eval(`await s.put('exercises',{id:'tab-b',name:'Tab B'});await s.sync()`)]);
 const localEvents = await a.eval(`(await s.all('events')).map(x=>x.event)`);
 const sequences = localEvents.map(e=>e.deviceId+':'+e.sequence);
 assert.equal(new Set(sequences).size, sequences.length);
 const latestKit = await a.eval('await s.recoveryKit()'); await a.eval(`await s.recover(${JSON.stringify(latestKit)})`);
 assert.equal(await secondTab.eval(`try{await s.put('exercises',{id:'stale-tab',name:'Wrong account'});false}catch{true}`), true);
 console.log('PASS: multi-tab synchronization preserves sequences; recovery rejects stale writers');
 // Migration from the original database creates normalized events in place.
 const legacy = await device(true);
 const migrated = await legacy.eval(`await s.get('workouts','legacy')`);
 assert.equal(migrated.name, 'Legacy session'); assert.ok(migrated.items[0].sets[0].id);
 assert.ok((await legacy.eval("await s.get('state','draft:legacy-draft')")).value.items[0].sets[0].id);
 assert.equal((await legacy.eval('await s.status()')).total, 3);
 console.log('PASS: original v1 IndexedDB migration preserves workouts');
 assert.deepEqual(errors, []);
} finally {
 for (const browserContextId of contexts) await send('Target.disposeBrowserContext', { browserContextId });
 socket.close();
}
