import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import { normalize } from '../public/events.js';
import * as workout from '../public/workout.js';
import * as rest from '../public/rest.js';
import * as history from '../public/history.js';
import { createRestAlerts } from '../public/rest-alerts.js';

// Run the actual page handlers with disposable storage and a minimal DOM.
const html = await readFile(new URL('../public/index.html', import.meta.url), 'utf8');
const script = html.split('<script type="module">')[1].split('</script>')[0].replace(/^import .*;\n/gm, '');
function harness(rows = {}) {
  const stores = Object.fromEntries(['state', 'exercises', 'templates', 'workouts'].map(store => [store, new Map((rows[store] || []).map(row => [row.id, structuredClone(row)]))]));
  const nodes = new Map(), handlers = {}, confirmations = [];
  const node = id => { if (!nodes.has(id)) nodes.set(id, { innerHTML: '', textContent: '' }); return nodes.get(id); };
  const local = {
    all: async store => structuredClone([...stores[store].values()]),
    get: async (store, id) => structuredClone(stores[store].get(id)),
    put: async (store, value) => stores[store].set(value.id, structuredClone(value)),
    del: async (store, id) => stores[store].delete(id),
    batch: async changes => { for (const change of changes) { if (change.value) await local.put(change.store, change.value); else await local.del(change.store, change.id); } },
  };
  let invalid = null, confirmed = false, overlays = [];
  const document = { getElementById: node, querySelector: () => invalid, querySelectorAll: () => overlays, addEventListener: (type, handler) => { handlers[type] = handler; } };
  const source = script.slice(0, script.indexOf('init().catch')) + `globalThis.ui={reload,chooseDraft,persistDraft,resumeWorkout,renderHistory,showModal,exerciseChoices,updateRestTimers,state:()=>({active,drafts})};})();`;
  const context = vm.createContext({ ...workout, ...rest, ...history, createRestAlerts:()=>createRestAlerts({}), garminPanel:()=>'', syncPanel:()=>'', strongPanel:()=>'', enableExerciseReordering() {}, local, normalize, document, crypto, structuredClone, console,
    setInterval: () => 1, setTimeout: () => 1, clearTimeout() {}, confirm: message => { confirmations.push(message); return confirmed; },
  });
  vm.runInContext(source, context);
  return { ui: context.ui, local, stores, confirmations, nodes,
    confirm(value) { confirmed = value; },
    overlays(value) { overlays = value; },
    click: async dataset => handlers.click({ target: { matches: () => false, closest: () => ({ dataset }) } }),
    async input(raw, key, index = 0) {
      const attrs = new Map();
      const input = { value: raw, dataset: { setInput: `0:${index}:${key}` }, validity: { badInput: false }, matches: selector => selector === '[data-set-input]',
        setCustomValidity(message) { this.error = message; }, setAttribute: (key, value) => attrs.set(key, value), removeAttribute: key => attrs.delete(key), focus() {}, reportValidity() {} };
      handlers.input({ target: input });
      invalid = attrs.has('aria-invalid') ? input : null;
      await context.ui.persistDraft();
      return input;
    },
  };
}
const exercise = { id: 'bike', name: 'Cycling (Indoor)' };
const draft = id => normalize({ id, name: id, startedAt: '2026-11-10', items: [{ exerciseId: 'bike', sets: [{ kg: 50, reps: 10, done: true }, { kg: 60, reps: 12, done: false, notes: 'Keep this', rpe: 8 }] }] });
const row = value => ({ id: 'draft:' + value.id, value });

test('draft edits refresh the cache and resuming reads the latest saved draft', async () => {
  const h = harness({ exercises: [exercise], state: [row(draft('a')), row(draft('b'))] });
  await h.ui.resumeWorkout('a');
  await h.input('75', 'kg');
  assert.equal(h.ui.state().drafts.find(d => d.id === 'a').items[0].sets[0].kg, 75);
  await h.ui.resumeWorkout('b');
  const saved = await h.local.get('state', 'draft:a'); saved.value.items[0].sets[0].kg = 90;
  await h.local.put('state', saved);
  await h.ui.resumeWorkout('a');
  assert.equal(h.ui.state().active.items[0].sets[0].kg, 90);
});

test('invalid repetitions do not overwrite the saved value or allow completing a set', async () => {
  const h = harness({ exercises: [exercise], state: [row(draft('a'))] });
  await h.ui.resumeWorkout('a');
  const input = await h.input('2.5', 'reps');
  assert.match(input.error, /whole number/);
  assert.equal((await h.local.get('state', 'draft:a')).value.items[0].sets[0].reps, 10);
  await h.click({ check: '0:0' });
  assert.equal(h.ui.state().active.items[0].sets[0].done, true);
  await h.input('15', 'reps');
  assert.equal((await h.local.get('state', 'draft:a')).value.items[0].sets[0].reps, 15);
});

test('set removal can be undone after reloading with the original ID, values and notes', async () => {
  const original = draft('a'), removed = original.items[0].sets[1];
  const h = harness({ exercises: [exercise], state: [row(original)] });
  await h.ui.resumeWorkout('a');
  await h.click({ removeSet: '0' });
  assert.equal(h.ui.state().active.items[0].sets.length, 1);
  await h.ui.resumeWorkout('a');
  await h.click({ undoSet: '' });
  assert.deepEqual(h.ui.state().active.items[0].sets[1], removed);
  assert.equal((await h.local.get('state', 'draft:a')).value.removedSet, null);
});

test('archiving hides exercises from selection while preserving old workout names', async () => {
  const h = harness({ exercises: [exercise], workouts: [{ ...draft('done'), endedAt: '2026-11-10' }] });
  await h.ui.reload();
  await h.click({ archiveExercise: 'bike' });
  assert.equal((await h.local.get('exercises', 'bike')).archived, true);
  assert.match(h.ui.renderHistory(), /Cycling \(Indoor\)/);
  h.ui.showModal('library-select');
  assert.doesNotMatch(h.ui.exerciseChoices(), /data-pick-exercise="bike"/);
  await h.click({ archiveExercise: 'bike' });
  assert.match(h.ui.exerciseChoices(), /data-pick-exercise="bike"/);
});

test('finishing warns about unfinished sets and stores exercise snapshots after confirmation', async () => {
  const h = harness({ exercises: [exercise], state: [row(draft('a'))] });
  await h.ui.resumeWorkout('a');
  await h.click({ finish: '' });
  assert.match(h.confirmations[0], /1 set is not marked complete/);
  assert.ok(await h.local.get('state', 'draft:a'));
  assert.equal(await h.local.get('workouts', 'a'), undefined);
  h.confirm(true); await h.click({ finish: '' });
  const saved = await h.local.get('workouts', 'a');
  assert.equal(saved.items[0].exerciseName, 'Cycling (Indoor)');
  assert.equal(saved.items[0].measurementType, 'distance-time');
  assert.equal(saved.items[0].sets.length, 2);
  assert.equal(await h.local.get('state', 'draft:a'), undefined);
  await h.local.del('exercises', 'bike');
  await h.ui.reload();
  assert.match(h.ui.renderHistory(), /Cycling \(Indoor\)/);
});

test('completing a set starts a persisted rest timer, which can be extended and skipped', async () => {
  const h = harness({ exercises: [exercise], state: [row(draft('a'))] });
  await h.ui.resumeWorkout('a');
  const before = Date.now();
  await h.click({ check: '0:1' });
  const saved = (await h.local.get('state', 'draft:a')).value;
  assert.equal(saved.items[0].sets[1].done, true);
  const timer = saved.items[0].restTimer;
  assert.equal(timer.afterSetId, saved.items[0].sets[1].id);
  assert.equal(timer.endsAt - timer.startedAt, 60000);
  assert.ok(timer.startedAt >= before);
  await h.ui.resumeWorkout('a');
  assert.equal(h.ui.state().active.items[0].restTimer.endsAt, timer.endsAt);
  await h.click({ restExtend: saved.items[0].id });
  assert.equal((await h.local.get('state', 'draft:a')).value.items[0].restTimer.endsAt, timer.endsAt + 30000);
  await h.click({ restSkip: saved.items[0].id });
  assert.equal((await h.local.get('state', 'draft:a')).value.items[0].restTimer, null);
  assert.equal(h.ui.state().active.items[0].sets[1].done, true);
});

test('undoing completion cancels its timer and finishing does not retain live timers', async () => {
  const h = harness({ exercises: [exercise], state: [row(draft('a'))] });
  await h.ui.resumeWorkout('a');
  await h.click({ check: '0:1' });
  await h.click({ check: '0:1' });
  assert.equal(h.ui.state().active.items[0].restTimer, null);
  await h.click({ check: '0:1' });
  await h.click({ finish: '' });
  assert.equal((await h.local.get('workouts', 'a')).items[0].restTimer, null);
});

test('timer expiry unlocks only its exercise without rerendering or stealing focus', async () => {
  const h = harness({ exercises: [exercise], state: [row(draft('a'))] });
  await h.ui.resumeWorkout('a');
  await h.click({ check: '0:1' });
  const item = h.ui.state().active.items[0];
  let removed = false, focused = false;
  const content = { inert: true, removeAttribute(name) { assert.equal(name, 'aria-hidden'); } };
  const card = { querySelector(selector) { return selector === '.exercise-content' ? content : { focus() { focused = true; } }; } };
  const overlay = { dataset: { restOverlay: item.id }, contains: () => false, closest: () => card, remove() { removed = true; } };
  item.restTimer = { ...item.restTimer, startedAt: Date.now() - 61000, endsAt: Date.now() - 1000 };
  h.overlays([overlay]);
  h.ui.updateRestTimers();
  assert.equal(removed, true);
  assert.equal(content.inert, false);
  assert.equal(focused, false);
  assert.equal(item.sets[1].done, true);
});

test('exercise history modal shows previous completed sets without changing the live workout', async () => {
  const previous = { ...draft('previous'), name: 'Previous <session>', endedAt: '2026-11-09' };
  previous.items[0].sets[0].notes = '<script>not markup</script>';
  const h = harness({ exercises: [exercise], state: [row(draft('a'))], workouts: [previous] });
  await h.ui.resumeWorkout('a');
  await h.click({ check: '0:1' });
  assert.ok(h.ui.state().active.items[0].restTimer);
  const before = structuredClone(h.ui.state().active);
  await h.click({ exerciseHistory: before.items[0].id });
  const rendered = h.nodes.get('overlay').innerHTML;
  assert.match(rendered, /LATEST/);
  assert.match(rendered, /Previous &lt;session&gt;/);
  assert.match(rendered, /history-set-table/);
  assert.match(rendered, /50/);
  assert.doesNotMatch(rendered, />60<|Keep this/);
  assert.match(rendered, /&lt;script&gt;not markup&lt;\/script&gt;/);
  assert.deepEqual(h.ui.state().active, before);
  await h.click({ closeModal: '' });
  assert.equal(h.nodes.get('overlay').innerHTML, '');
  assert.deepEqual(h.ui.state().active, before);
});

test('exercise history gives a clear empty state and historic details use set tables', async () => {
  const h = harness({ exercises: [exercise], state: [row(draft('a'))] });
  await h.ui.resumeWorkout('a');
  await h.click({ exerciseHistory: h.ui.state().active.items[0].id });
  assert.match(h.nodes.get('overlay').innerHTML, /No completed sets yet/);
  const historic = { ...draft('done'), endedAt: '2026-11-09' };
  historic.items[0].measurementType = 'strength';
  await h.local.put('workouts', historic);
  await h.ui.reload();
  const rendered = h.ui.renderHistory();
  assert.match(rendered, /history-exercise/);
  assert.match(rendered, /scope="col">KG/);
  assert.match(rendered, /scope="col">REPS/);
  assert.match(rendered, /aria-expanded="false"/);
  assert.doesNotMatch(rendered, /Keep this/);
});

test('rest completion alerts away from the workout even without a visible exercise overlay', async () => {
  const h = harness({ exercises: [exercise], state: [row(draft('a'))] });
  await h.ui.resumeWorkout('a');
  await h.click({ check: '0:1' });
  const timer = h.ui.state().active.items[0].restTimer;
  timer.startedAt = Date.now() - 61000;
  timer.endsAt = Date.now() - 1000;
  await h.click({ nav: 'more' });
  h.ui.updateRestTimers();
  assert.match(h.nodes.get('toast').innerHTML, /Rest complete/);
  h.nodes.get('toast').innerHTML = '';
  h.ui.updateRestTimers();
  assert.equal(h.nodes.get('toast').innerHTML, '');
});

test('template starts prefill each exercise from its latest completed session and persist fresh sets', async () => {
  const rowExercise = { id: 'row', name: 'Single-arm Cable Row', measurementType: 'strength' };
  const exercises = [rowExercise, exercise, { id: 'new', name: 'New exercise' }];
  const templates = [{ id: 'template', name: 'Workout A', items: [{ exerciseId: 'row', setCount: 3 }, { exerciseId: 'bike', setCount: 1 }, { exerciseId: 'new', setCount: 2 }] }];
  const session = (id, endedAt, items) => ({ id, name: id, endedAt, items });
  const workouts = [
    session('older', '2026-11-01', [{ exerciseId: 'row', sets: [{ kg: 10, reps: 8, done: true }] }]),
    session('latest-row', '2026-11-09', [{ exerciseId: 'row', sets: [
      { id: 'old-1', kg: 30, reps: 12, done: true, notes: 'Old note', rpe: 8 },
      { kg: 99, reps: 99, done: false },
      { id: 'old-2', kg: 35, reps: 10, done: true },
    ] }]),
    session('latest-bike', '2026-11-10', [{ exerciseId: 'bike', sets: [{ distanceKm: 5, seconds: 1200, done: true }, { distanceKm: 6, seconds: 1500, done: true }] }]),
    session('unfinished-sets', '2026-11-11', [{ exerciseId: 'row', sets: [{ kg: 100, reps: 1, done: false }] }]),
    session('similar-name', '2026-11-11', [{ exerciseId: 'other-row', exerciseName: rowExercise.name, sets: [{ kg: 200, reps: 1, done: true }] }]),
    session('draft', null, [{ exerciseId: 'row', sets: [{ kg: 300, reps: 1, done: true }] }]),
  ];
  const h = harness({ exercises, templates, workouts });
  await h.ui.reload();
  // History can change after the page was loaded; starting reads current storage.
  await h.local.put('workouts', session('fresh-row', '2026-11-10', workouts[1].items));
  await h.click({ start: 'template' });
  const active = h.ui.state().active;
  const values = active.items[0].sets.map(({ kg, reps, done }) => ({ kg, reps, done }));
  assert.deepEqual(values, [{ kg: 30, reps: 12, done: false }, { kg: 35, reps: 10, done: false }, { kg: 35, reps: 10, done: false }]);
  assert.equal(new Set(active.items.flatMap(item => item.sets.map(set => set.id))).size, 6);
  for (const set of active.items[0].sets) {
    assert.ok(!['old-1', 'old-2'].includes(set.id));
    assert.ok(!set.notes);
    assert.ok(set.rpe == null);
  }
  assert.deepEqual(active.items[1].sets.map(({ distanceKm, seconds, done }) => ({ distanceKm, seconds, done })), [{ distanceKm: 5, seconds: 1200, done: false }]);
  assert.deepEqual(active.items[2].sets.map(({ kg, reps, done }) => ({ kg, reps, done })), [{ kg: null, reps: null, done: false }, { kg: null, reps: null, done: false }]);
  assert.deepEqual((await h.local.get('state', 'draft:' + active.id)).value, active);
  assert.equal((await h.local.get('workouts', 'latest-row')).items[0].sets[0].done, true);
});


test('decimal weight and rep edits carry both values forward without changing completed sets', async () => {
  const original = draft('a');
  original.items[0].sets.push({ id: 'later-done', kg: 99, reps: 3, done: true }, { id: 'later', kg: 20, reps: 8, done: false });
  const h = harness({ exercises: [{ id: 'bike', name: 'Press', measurementType: 'strength' }], state: [row(original)] });
  await h.ui.resumeWorkout('a');
  await h.input('7.5', 'kg', 1);
  await h.input('9', 'reps', 1);
  let sets = (await h.local.get('state', 'draft:a')).value.items[0].sets;
  assert.equal(sets[0].kg, 50);
  assert.equal(sets[2].kg, 99);
  assert.equal(sets[3].kg, 7.5);
  assert.equal(sets[3].reps, 9);
  await h.input('6,25', 'kg', 1);
  sets = (await h.local.get('state', 'draft:a')).value.items[0].sets;
  assert.equal(sets[3].kg, 6.25);
});

test('removed set undo expires at its persisted deadline and cannot be used after reload', async () => {
  const h = harness({ exercises: [exercise], state: [row(draft('a'))] });
  await h.ui.resumeWorkout('a');
  const now = Date.now();
  await h.click({ removeSet: '0' });
  const deadline = h.ui.state().active.removedSet.expiresAt;
  assert.ok(deadline >= now + 30000 && deadline <= Date.now() + 30000);
  const saved = await h.local.get('state', 'draft:a');
  saved.value.removedSet.expiresAt = Date.now() - 1;
  await h.local.put('state', saved);
  await h.ui.resumeWorkout('a');
  assert.doesNotMatch(h.nodes.get('app').innerHTML, /data-undo-set/);
  await h.click({ undoSet: '' });
  assert.equal(h.ui.state().active.items[0].sets.length, 1);
  h.ui.updateRestTimers();
  await h.ui.persistDraft();
  assert.equal((await h.local.get('state', 'draft:a')).value.removedSet, null);
});

test('template reordering keeps exercise settings and configured rest survives starting and resuming', async () => {
  const h = harness({ exercises: [exercise, { id: 'press', name: 'Press' }], templates: [{ id: 't', name: 'Routine', items: [
    { id: 'a', exerciseId: 'bike', setCount: 2, restSeconds: 0 },
    { id: 'b', exerciseId: 'press', setCount: 4, restSeconds: 90 },
  ] }] });
  await h.ui.reload();
  await h.click({ editTemplate: 't' });
  await h.click({ templateMove: '1:-1' });
  h.nodes.set('template-name', { value: 'Routine' });
  await h.click({ saveTemplate: '' });
  const saved = await h.local.get('templates', 't');
  assert.deepEqual(saved.items.map(item => item.id), ['b', 'a']);
  assert.equal(saved.items[0].restSeconds, 90);
  assert.equal(saved.items[0].setCount, 4);
  await h.click({ start: 't' });
  const id = h.ui.state().active.id;
  await h.ui.resumeWorkout(id);
  await h.click({ check: '0:0' });
  const timer = h.ui.state().active.items[0].restTimer;
  assert.equal(timer.endsAt - timer.startedAt, 90000);
  assert.doesNotMatch(h.nodes.get('app').innerHTML, /rest-history-link|Progress saves automatically/);
  await h.click({ check: '1:0' });
  assert.equal(h.ui.state().active.items[1].restTimer, null);
});
