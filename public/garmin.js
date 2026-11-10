import * as storage from './storage.js';
import { createGarminClient } from './garmin-client.js';

const escape = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
let configured = false, available = false, busy = false, auto = true, lastSync = '', message = '', refreshApp, timer;
const settingsID = 'garmin-sync-settings', credentialsID = 'garmin-credentials';
let apiKey = '', client, clientAccount = '', activeAccount = '';

export function garminPanel() {
  return `<div class="section-head"><h2>Garmin Connect</h2></div><div class="card stack" id="garmin-panel" aria-busy="${busy}">
    <p class="sub">${lastSync ? 'Sync activities from the last 30 days.' : 'Your first sync imports your full Garmin activity history.'}</p>
    <label class="field-label">Garmin Personal API key<input class="field" id="garmin-key" type="password" autocomplete="off" placeholder="${configured ? 'Key saved · paste to replace' : 'Paste your Garmin key'}" ${busy ? 'disabled' : ''}></label>
    <div class="action-row"><button class="btn" data-garmin-save ${busy ? 'disabled' : ''}>Save key</button>${configured ? `<button class="btn danger" data-garmin-remove ${busy ? 'disabled' : ''}>Remove key</button>` : ''}</div>
    <p class="sub small">Your key is stored on this device and encrypted when synced to paired devices. It is sent to Garmin through the relay for API requests.</p>
    <p class="small muted">${configured ? 'Personal key saved' : 'Add your own Garmin Personal API key.'}${!available ? '<br>Connect encrypted sync below to enable Garmin requests.' : ''}<br>Last sync: ${lastSync ? escape(new Date(lastSync).toLocaleString()) : 'Not yet'}</p>
    <button class="btn primary wide" data-garmin-sync ${busy || !configured || !available ? 'disabled' : ''}>${busy ? 'Syncing Garmin…' : 'Sync Garmin'}</button>
    <label class="row small"><input type="checkbox" data-garmin-auto ${auto ? 'checked' : ''} ${!configured || !available ? 'disabled' : ''}> Auto sync while the app is open</label>
    <p class="sub small" role="status">${escape(message || 'Activities are imported once. Your logged workouts stay as you recorded them.')}</p>
  </div>`;
}

function update() {
  const panel = document.getElementById('garmin-panel');
  if (panel && !(panel.contains(document.activeElement) && document.activeElement?.matches('input[type="password"]'))) panel.outerHTML = garminPanel().slice(garminPanel().indexOf('<div class="card'));
}

const number = value => typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null;
export function activityWorkout(activity) {
  if (!activity || !/^\d+$/.test(String(activity.activityId))) throw new Error('Garmin returned an activity without a valid ID.');
  // Garmin's startTimeGMT has no suffix even though it represents UTC.
  const raw = activity.startTimeGMT;
  const start = typeof raw === 'string' ? Date.parse(/[zZ]$|[+-]\d\d:\d\d$/.test(raw) ? raw : raw.replace(' ', 'T') + 'Z') : NaN;
  const seconds = number(activity.duration);
  const end = start + seconds * 1000;
  if (!Number.isFinite(start) || seconds === null || !Number.isFinite(end) || Math.abs(end) > 8.64e15) throw new Error('Garmin returned an activity with an invalid date or duration.');
  const type = typeof activity.activityType?.typeKey === 'string' ? activity.activityType.typeKey : 'activity';
  return {
    id: 'garmin:' + activity.activityId, name: typeof activity.activityName === 'string' && activity.activityName.trim() ? activity.activityName : 'Garmin activity',
    startedAt: new Date(start).toISOString(), endedAt: new Date(end).toISOString(), items: [],
    garmin: { activityId: String(activity.activityId), type, seconds, distance: number(activity.distance), calories: number(activity.calories), averageHR: number(activity.averageHR) },
  };
}

export async function importActivities(activities, syncedAt, local = storage, complete = true) {
  if (!Array.isArray(activities) || !Number.isFinite(Date.parse(syncedAt))) throw new Error('Garmin returned an invalid sync response.');
  // Validate every activity before committing anything; markers preserve deletions.
  const workouts = activities.map(activityWorkout), changes = [], seen = new Set();
  for (const workout of workouts) {
    if (seen.has(workout.id)) continue;
    seen.add(workout.id);
    const marker = 'garmin-import:' + workout.garmin.activityId;
    if (await local.get('state', marker)) continue;
    if (!await local.get('workouts', workout.id)) changes.push({ store: 'workouts', value: workout });
    changes.push({ store: 'state', value: { id: marker, value: true } });
  }
  const count = changes.filter(c => c.store === 'workouts').length;
  if (complete) changes.push({ store: 'state', value: { id: 'garmin-last-sync', value: syncedAt } });
  if (changes.length) await local.batch(changes);
  return count;
}

export function garminSummary(workout) {
  const g = workout.garmin;
  if (!g) return '';
  const parts = ['Garmin Connect', g.type.replaceAll('_', ' '), `${Math.round(g.seconds / 60)} min`];
  if (g.distance > 0) parts.push(`${(g.distance / 1000).toFixed(2)} km`);
  if (g.calories !== null) parts.push(`${g.calories} kcal`);
  if (g.averageHR > 0) parts.push(`${Math.round(g.averageHR)} bpm avg`);
  return parts.map(escape).join(' · ');
}

async function sync() {
  if (busy || !navigator.onLine || !configured || !available) return;
  busy = true; message = ''; update();
  let count = 0, scanned = 0;
  try {
    // Existing installations have already imported their history. A successful
    // final page marks the first sync complete; partial imports keep retrying it.
    const fullHistory = !(await storage.get('state', 'garmin-last-sync'))?.value && !(await storage.all('workouts')).some(w => w.garmin);
    const range = fullHistory ? 'full history' : 'last 30 days';
    if (!client || clientAccount !== activeAccount) { client = createGarminClient(apiKey, storage.externalRequest); clientAccount = activeAccount; }
    const syncKey = apiKey, syncAccount = activeAccount, currentClient = client;
    let start = 0;
    while (true) {
      const data = await currentClient.activities(start, fullHistory);
      const currentKey = (await storage.get('state', credentialsID))?.value?.apiKey;
      const currentAccount = (await storage.status()).config?.account;
      if (currentKey !== syncKey || currentAccount !== syncAccount) throw new Error('Garmin account settings changed. Sync again.');
      const complete = data.nextStart === null;
      if (!complete && (!Number.isSafeInteger(data.nextStart) || data.nextStart !== start + 100)) throw new Error('Garmin returned an invalid activity page.');
      count += await importActivities(data.activities, data.syncedAt, storage, complete);
      scanned += data.activities.length;
      message = `Checked ${scanned} Garmin activities · ${count} imported…`; update();
      if (complete) { lastSync = data.syncedAt; break; }
      start = data.nextStart;
    }
    message = count ? `Imported ${count} Garmin ${count === 1 ? 'activity' : 'activities'}. Checked ${scanned} activities (${range}).` : `Up to date. Checked ${scanned} Garmin activities (${range}).`;
  } catch (error) {
    const reason = error.name === 'TimeoutError' ? 'Garmin sync timed out. Try again.' : error.message;
    message = count ? `Imported ${count} activities before sync stopped. ${reason} Sync again to continue; imported activities are kept.` : reason;
  }
  finally { busy = false; if (count) await refreshApp(); update(); }
}

function schedule() {
  clearTimeout(timer);
  timer = setTimeout(() => {
    if (!auto || document.hidden || !navigator.onLine) return;
    if (document.activeElement?.matches('input, select, textarea') || document.querySelector('.modal')) { schedule(); return; }
    sync();
  }, 1800);
}

async function readSettings() {
  const [credentials, settings, synced, status] = await Promise.all([
    storage.get('state', credentialsID), storage.get('state', settingsID), storage.get('state', 'garmin-last-sync'), storage.status(),
  ]);
  const nextKey = credentials?.value?.apiKey || '', nextAccount = status.config?.account || '';
  const changed = apiKey !== nextKey || activeAccount !== nextAccount || auto !== (settings?.value?.auto !== false);
  if (apiKey !== nextKey || activeAccount !== nextAccount) client = null;
  apiKey = nextKey; activeAccount = nextAccount;
  configured = Boolean(apiKey); available = Boolean(status.config);
  auto = settings?.value?.auto !== false; lastSync = synced?.value || '';
  update();
  return changed;
}

export async function startGarminUI(onSynced) {
  refreshApp = onSynced;
  await readSettings();
  document.addEventListener('click', async event => {
    if (event.target.closest('[data-garmin-sync]')) { await readSettings(); sync(); return; }
    const save = event.target.closest('[data-garmin-save]'), remove = event.target.closest('[data-garmin-remove]');
    if ((!save && !remove) || busy) return;
    const input = document.getElementById('garmin-key'), value = remove ? '' : input.value.trim();
    if (save && !value) { message = 'Paste your Garmin Personal API key first.'; input.blur(); update(); return; }
    if (value.length > 4096 || /[\r\n]/.test(value)) { message = 'Invalid Garmin key.'; input.value = ''; input.blur(); update(); return; }
    busy = true; input.value = ''; input.blur(); update();
    try {
      await storage.put('state', { id: credentialsID, value: { apiKey: value } });
      client = null; message = remove ? 'Garmin key removed. Imported activities are kept.' : 'Garmin key saved for your paired devices.';
      await readSettings(); if (value) schedule();
    } catch { message = 'Could not save the Garmin key.'; }
    finally { busy = false; update(); }
  });
  document.addEventListener('change', async event => {
    if (!event.target.matches('[data-garmin-auto]')) return;
    const previous = auto; auto = event.target.checked;
    try { await storage.put('state', { id: settingsID, value: { auto } }); if (auto) schedule(); else clearTimeout(timer); }
    catch { auto = previous; message = 'Could not save the auto sync setting.'; update(); }
  });
  async function check() { await readSettings(); schedule(); }
  window.addEventListener('lift-synced', () => { readSettings().then(changed => { if (changed) schedule(); }).catch(() => {}); });
  window.addEventListener('lift-saved', () => { readSettings().catch(() => {}); });
  window.addEventListener('online', check);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) check(); });
  setInterval(schedule, 5 * 60 * 1000); schedule();
}
