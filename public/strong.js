import * as storage from './storage.js';
import { exerciseType } from './workout.js';

const required = ['Date', 'Workout Name', 'Duration', 'Exercise Name', 'Set Order', 'Weight', 'Reps', 'Distance', 'Seconds', 'Notes', 'Workout Notes', 'RPE'];
const escape = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
let busy = false, message = '', onImported;

export function csvRows(text) {
  const rows = []; let row = [], field = '', quoted = false, closed = false;
  text = text.replace(/^\uFEFF/, '');
  function cell() { row.push(field); field = ''; closed = false; }
  function finish() { cell(); if (row.some(x => x !== '')) rows.push(row); row = []; }
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"') { if (text[i + 1] === '"') { field += '"'; i++; } else { quoted = false; closed = true; } }
      else field += c;
    } else if (c === ',') cell();
    else if (c === '\r' || c === '\n') { if (c === '\r' && text[i + 1] === '\n') i++; finish(); }
    else if (c === '"' && !field && !closed) quoted = true;
    else { if (closed || c === '"') throw new Error('Invalid CSV quoting.'); field += c; }
  }
  if (quoted) throw new Error('The CSV ends inside a quoted field.');
  if (field || row.length || closed) finish();
  return rows;
}

const digest = async value => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value))), b => b.toString(16).padStart(2, '0')).join('');
const nameKey = name => name.trim().replace(/\s+/g, ' ').toLowerCase();
function numeric(value, column, line) {
  if (value.trim() === '') return null;
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0) throw new Error(`Invalid ${column} on CSV row ${line}.`);
  return n;
}
function seconds(value, line) {
  if (!/^(?:(\d+)h\s*)?(?:(\d+)m\s*)?(?:(\d+)s\s*)?$/.test(value) || !value) throw new Error(`Invalid workout duration on CSV row ${line}.`);
  let total = 0;
  for (const [, amount, unit] of value.matchAll(/(\d+)([hms])/g)) total += Number(amount) * ({ h: 3600, m: 60, s: 1 }[unit]);
  return total;
}

export function strongDate(value, timeZone = 'Europe/Vienna') {
  const match = /^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2}):(\d{2})$/.exec(value);
  if (!match) throw new Error('Invalid Strong workout date.');
  const parts = match.slice(1).map(Number), wall = Date.UTC(parts[0], parts[1] - 1, ...parts.slice(2));
  const formatter = new Intl.DateTimeFormat('en-GB', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' });
  const inZone = time => {
    const p = Object.fromEntries(formatter.formatToParts(new Date(time)).map(x => [x.type, x.value]));
    return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second);
  };
  let utc = wall;
  for (let i = 0; i < 4; i++) utc += wall - inZone(utc);
  if (inZone(utc) !== wall || new Date(wall).toISOString().slice(0,19) !== value.replace(' ', 'T')) throw new Error('Invalid Strong workout date in the selected timezone.');
  return new Date(utc).toISOString();
}

export async function parseStrong(text, { weightUnit = 'kg', distanceUnit = 'km', timeZone = 'Europe/Vienna' } = {}) {
  if (!['kg', 'lb'].includes(weightUnit) || !['km', 'mi'].includes(distanceUnit)) throw new Error('Invalid Strong import units.');
  const rows = csvRows(text), header = rows.shift()?.map(x => x.trim());
  if (!header || required.some(x => !header.includes(x)) || new Set(header).size !== header.length) throw new Error('This file is not a supported Strong CSV export.');
  const exercises = new Map(), sessions = new Map(); let setCount = 0, restCount = 0;
  for (const [index, row] of rows.entries()) {
    const line = index + 2;
    if (row.length !== header.length) throw new Error(`Wrong number of columns on CSV row ${line}.`);
    const r = Object.fromEntries(header.map((key, i) => [key, row[i]]));
    const name = r['Exercise Name'].trim(), title = r['Workout Name'].trim();
    if (!name || !title) throw new Error(`Missing workout or exercise name on CSV row ${line}.`);
    const key = nameKey(name);
    if (!exercises.has(key)) exercises.set(key, { id: 'strong-exercise:' + await digest(key), name, measurementType: exerciseType(name) });
    const workoutKey = JSON.stringify([r.Date, title]);
    if (!sessions.has(workoutKey)) {
      const id = 'strong:' + await digest(workoutKey), startedAt = strongDate(r.Date, timeZone);
      const endedAt = new Date(Date.parse(startedAt) + seconds(r.Duration, line) * 1000).toISOString();
      sessions.set(workoutKey, { id, name: title, startedAt, endedAt, notes: r['Workout Notes'], items: [], strong: { date: r.Date, timeZone, weightUnit, distanceUnit } });
    }
    const workout = sessions.get(workoutKey);
    if (r['Workout Notes'] && !workout.notes) workout.notes = r['Workout Notes'];
    const rest = r['Set Order'] === 'Rest Timer', order = rest ? null : numeric(r['Set Order'], 'set order', line);
    if (!rest && (!Number.isInteger(order) || order < 1)) throw new Error(`Invalid set order on CSV row ${line}.`);
    let item = workout.items.at(-1);
    const exerciseId = exercises.get(key).id;
    if (!item || item.exerciseId !== exerciseId || (!rest && item.sets.length && order <= item.sets.at(-1).order)) {
      item = { id: workout.id + ':item:' + workout.items.length, exerciseId, exerciseName: name, measurementType: exerciseType(name), sets: [], rests: [] };
      workout.items.push(item);
    }
    const elapsed = numeric(r.Seconds, 'seconds', line);
    if (rest) {
      item.rests.push({ id: item.id + ':rest:' + item.rests.length, seconds: elapsed, afterSetId: item.sets.at(-1)?.id || null, notes: r.Notes }); restCount++; continue;
    }
    const weight = numeric(r.Weight, 'weight', line), distance = numeric(r.Distance, 'distance', line), reps = numeric(r.Reps, 'reps', line), rpe = numeric(r.RPE, 'RPE', line);
    if (reps !== null && !Number.isInteger(reps) || rpe !== null && rpe > 10) throw new Error(`Invalid reps or RPE on CSV row ${line}.`);
    item.sets.push({ id: item.id + ':set:' + order, order, kg: weight === null ? null : weight * (weightUnit === 'lb' ? 0.45359237 : 1), reps, seconds: elapsed, distanceKm: distance === null ? null : distance * (distanceUnit === 'mi' ? 1.609344 : 1), rpe, notes: r.Notes, done: true });
    setCount++;
  }
  if (!sessions.size) throw new Error('The Strong CSV contains no workouts.');
  return { workouts: [...sessions.values()], exercises: [...exercises.values()], setCount, restCount };
}

export async function importStrong(text, options, local = storage) {
  const parsed = await parseStrong(text, options), changes = [], existing = new Map((await local.all('exercises')).map(x => [nameKey(x.name), x])), remap = new Map();
  let workouts = 0, sets = 0, exercises = 0;
  for (const exercise of parsed.exercises) remap.set(exercise.id, existing.get(nameKey(exercise.name))?.id || exercise.id);
  const needed = new Set();
  for (const workout of parsed.workouts) {
    if (await local.get('state', 'strong-import:' + workout.id) || await local.get('workouts', workout.id)) continue;
    for (const item of workout.items) { needed.add(item.exerciseId); item.exerciseId = remap.get(item.exerciseId); sets += item.sets.length; }
    changes.push({ store: 'workouts', value: workout }, { store: 'state', value: { id: 'strong-import:' + workout.id, value: true } }); workouts++;
  }
  for (const exercise of parsed.exercises) {
    if (needed.has(exercise.id) && !existing.has(nameKey(exercise.name))) { changes.push({ store: 'exercises', value: exercise }); exercises++; }
  }
  if (changes.length) await local.batch(changes);
  return { workouts, sets, exercises, skipped: parsed.workouts.length - workouts };
}

export function strongPanel() {
  return `<div class="card stack" id="strong-panel" aria-busy="${busy}"><button class="btn wide" data-strong-file ${busy ? 'disabled' : ''}>Import Strong CSV</button><input type="file" id="strong-file" accept="text/csv,.csv" hidden>
  <div class="row"><label class="small">Weights<select class="field" id="strong-weight"><option value="kg">kg</option><option value="lb">lb</option></select></label><label class="small">Distance<select class="field" id="strong-distance"><option value="km">km</option><option value="mi">miles</option></select></label></div>
  <p class="sub small" role="status">${escape(message || 'Adds workouts without replacing your history. Repeat imports skip existing workouts. Dates use Europe/Vienna.')}</p></div>`;
}
function update() { const panel = document.getElementById('strong-panel'); if (panel) panel.outerHTML = strongPanel(); }
async function run(text, options) {
  if (busy) return;
  busy = true; update();
  try {
    const result = await importStrong(text, options);
    message = `Imported ${result.workouts} Strong workouts and ${result.sets} sets. ${result.skipped} already imported.`;
    if (result.workouts) onImported();
    return result;
  } catch (error) { message = 'Strong import failed: ' + error.message; }
  finally { busy = false; update(); }
}
export function startStrongUI(onDone) {
  onImported = onDone;
  document.addEventListener('click', event => { if (event.target.closest('[data-strong-file]')) document.getElementById('strong-file').click(); });
  document.addEventListener('change', async event => {
    if (event.target.id !== 'strong-file' || !event.target.files[0]) return;
    const file = event.target.files[0], options = { weightUnit: document.getElementById('strong-weight').value, distanceUnit: document.getElementById('strong-distance').value };
    event.target.value = '';
    await run(await file.text(), options);
  });
}
