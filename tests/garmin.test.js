import test from 'node:test';
import assert from 'node:assert/strict';
import { activityWorkout, importActivities, garminSummary } from '../public/garmin.js';
import { patches, validate } from '../public/events.js';

const activity = { activityId: 123, activityName: 'Morning run', startTimeGMT: '2026-11-08 08:00:00', duration: 1800, activityType: { typeKey: 'running' }, distance: 5000, calories: 300, averageHR: 140 };
const syncedAt = '2026-11-08T10:00:00Z';
function localStore() {
  const rows = new Map(); let batches = 0;
  return {
    rows, get batches() { return batches; },
    async get(store, id) { return rows.get(store + ':' + id); },
    async batch(changes) { batches++; for (const c of changes) rows.set(c.store + ':' + c.value.id, structuredClone(c.value)); },
  };
}

test('Garmin summaries preserve UTC, metrics and stable IDs in the encrypted event format', () => {
  const w = activityWorkout(activity);
  assert.equal(w.startedAt, '2026-11-08T08:00:00.000Z');
  assert.equal(w.endedAt, '2026-11-08T08:30:00.000Z');
  assert.equal(w.id, 'garmin:123');
  assert.deepEqual(w.items, []);
  assert.match(garminSummary(w), /5.00 km.*300 kcal.*140 bpm/);
  validate({ version: 1, store: 'workouts', entityId: w.id, eventId: 'test', deviceId: 'device', clock: 1, sequence: 1, operation: 'create', payload: patches(undefined, w) });
  assert.equal(activityWorkout({ ...activity, startTimeGMT: '2026-11-08T09:00:00+01:00' }).startedAt, w.startedAt);
  assert.equal(activityWorkout({ ...activity, calories: undefined }).garmin.calories, null);
});

test('Repeated imports and deleted activities stay deduplicated; manual workouts are preserved', async () => {
  const local = localStore();
  local.rows.set('workouts:manual', { id: 'manual', name: 'My workout' });
  assert.equal(await importActivities([activity, activity], syncedAt, local), 1);
  assert.equal(await importActivities([activity], syncedAt, local), 0);
  local.rows.delete('workouts:garmin:123');
  assert.equal(await importActivities([activity], syncedAt, local), 0);
  assert.equal(await local.get('workouts', 'garmin:123'), undefined);
  assert.equal((await local.get('workouts', 'manual')).name, 'My workout');
});

test('Invalid responses do not partially import activities or advance last sync', async () => {
  const local = localStore();
  for (const invalid of [{ ...activity, activityId: null }, { ...activity, startTimeGMT: 'invalid' }, { ...activity, duration: null }]) {
    await assert.rejects(importActivities([activity, invalid], syncedAt, local));
  }
  await assert.rejects(importActivities({}, syncedAt, local));
  await assert.rejects(importActivities([activity], 'invalid', local));
  assert.equal(local.batches, 0);
  assert.equal(local.rows.size, 0);
});


test('Full-history pages import older activities and only finish last sync after the final page', async () => {
  const local = localStore();
  const oldActivity = { ...activity, activityId: 1000, startTimeGMT: '2019-01-01 08:00:00' };
  assert.equal(await importActivities([activity], syncedAt, local, false), 1);
  assert.equal(await local.get('state', 'garmin-last-sync'), undefined);
  // Replaying a page after interruption keeps its records without duplicates.
  assert.equal(await importActivities([activity], syncedAt, local, false), 0);
  assert.equal(await importActivities([oldActivity], syncedAt, local, true), 1);
  assert.equal((await local.get('workouts', 'garmin:1000')).startedAt, '2019-01-01T08:00:00.000Z');
  assert.equal((await local.get('state', 'garmin-last-sync')).value, syncedAt);
});
