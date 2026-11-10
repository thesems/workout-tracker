import * as storage from './storage.js';
const escape = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
let state = {}, message = '', busy = false, refreshApp, timer, deferred = false, ready = false;
export function syncPanel() {
  return `<div class="section-head"><h2>Encrypted sync</h2></div><div class="card stack" id="sync-panel" aria-busy="${busy}">
    <p class="sub">${state.config ? `Connected · ${state.pending || 0} pending · ${state.total || 0} events` : 'Connect a relay to sync your devices. Your encryption key stays on your devices.'}</p>
    ${state.config ? `<p class="small muted">${escape(state.config.url)}<br>Last sync: ${state.lastSync ? escape(new Date(state.lastSync).toLocaleString()) : 'Not yet'}</p><button class="btn primary wide" data-sync-action="sync" ${busy ? 'disabled' : ''}>${busy ? 'Working…' : 'Sync now'}</button><button class="btn wide" data-sync-action="export" ${busy ? 'disabled' : ''}>Save recovery kit / pair device</button><p class="sub small">Keep the recovery kit somewhere private. It grants access to your encrypted history. On your other device, choose “Recover / pair device” and open the kit.</p>` : `<label class="field-label">Relay URL<input class="field" id="relay-url" type="url" value="${escape(location.hostname === 'fitness.lifeofsems.com' ? 'https://sync.lifeofsems.com' : location.origin)}" placeholder="https://your-relay.example"></label><label class="field-label">Relay enrollment secret (required)<input class="field" id="relay-secret" type="password" autocomplete="off" placeholder="Provided by the relay owner" required></label><p class="sub small">Use the existing enrollment secret provided by the relay owner.</p><button class="btn primary wide" data-sync-action="connect" ${busy ? 'disabled' : ''}>Create sync account</button>`}
    <button class="btn wide" data-sync-action="recover" ${busy ? 'disabled' : ''}>Recover / pair device</button><input type="file" id="recovery-file" accept="application/json,.json" hidden>
    <p class="sub small" role="status">${escape(message || 'Local data remains readable in this browser. The relay receives encrypted records only.')}</p>
  </div>`;
}
async function update(force = false) {
  state = await storage.status();
  const panel = document.getElementById('sync-panel');
  // Preserve fields while the user is entering connection details.
  if (panel && (force || !panel.contains(document.activeElement))) panel.outerHTML = syncPanel().slice(syncPanel().indexOf('<div class="card'));
}
async function run(fn) {
  if (busy) return;
  busy = true; message = '';
  try { await update(true); await fn(); message = 'Done. Your data is saved on this device.'; }
  catch (e) { console.error(e); message = e.message; }
  finally { busy = false; await update(true); }
}
function download(value) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(value, null, 2)], { type: 'application/json' }));
  const a = document.createElement('a'); a.href = url; a.download = 'ramo-fitness-recovery-kit.json'; a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
}
function schedule() { clearTimeout(timer); timer = setTimeout(autoSync, 1800); }
async function autoSync() {
  if (!ready || busy || !navigator.onLine || !state.config) return;
  if (document.activeElement?.matches('input, select, textarea') || document.querySelector('.modal')) { schedule(); return; }
  await run(() => storage.sync());
}
export async function startSyncUI(onSynced) {
  refreshApp = onSynced;
  await update(); ready = true;
  document.addEventListener('click', e => {
    const action = e.target.closest('[data-sync-action]')?.dataset.syncAction;
    if (!action) return;
    if (action === 'recover') { document.getElementById('recovery-file').click(); return; }
    const url = document.getElementById('relay-url')?.value, secret = document.getElementById('relay-secret')?.value;
    run(async () => {
      if (action === 'connect') await storage.connect(url, secret);
      if (action === 'sync') await storage.sync();
      if (action === 'export') { await storage.sync(); download(await storage.recoveryKit()); }
    });
  });
  document.addEventListener('change', e => {
    if (e.target.id !== 'recovery-file' || !e.target.files[0]) return;
    const file = e.target.files[0]; e.target.value = '';
    if (!confirm('Replace this device’s current data with the encrypted history from this recovery kit? Export a backup first if needed.')) return;
    run(async () => { await storage.recover(JSON.parse(await file.text())); await refreshApp(); });
  });
  window.addEventListener('lift-saved', () => { update(); schedule(); });
  window.addEventListener('lift-synced', async () => {
    if (document.activeElement?.matches('input, select, textarea') || document.querySelector('.modal')) deferred = true;
    else await refreshApp();
    await update();
  });
  document.addEventListener('focusout', () => { if (deferred) { deferred = false; setTimeout(() => refreshApp(), 0); } });
  window.addEventListener('online', schedule);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) schedule(); });
  setInterval(autoSync, 30000); schedule();
}
