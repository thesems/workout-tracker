import test from 'node:test';
import assert from 'node:assert/strict';
import { previousExerciseSessions, historyColumns } from '../public/history.js';
const item = (exerciseId, done = true) => ({ exerciseId, sets: [{ kg: 40, reps: 10, done }] });
const session = (id, endedAt, items) => ({ id, name: id, endedAt, items });

test('previous sessions use stable IDs, completed sets, and descending dates', () => {
  const rows = [
    session('old', '2026-11-01', [item('bench')]),
    session('new', '2026-11-09', [item('bench'), item('bench'), item('row')]),
    session('unchecked', '2026-11-10', [item('bench', false)]),
    session('other', '2026-11-10', [item('different-id')]),
    session('active', '2026-11-11', [item('bench')]),
  ];
  const found = previousExerciseSessions(rows, 'bench', 3, 'active');
  assert.deepEqual(found.map(s => s.workout.id), ['new', 'old']);
  assert.equal(found[0].items.length, 2);
  assert.equal(previousExerciseSessions(rows, 'bench', 1, 'active').length, 1);
  assert.deepEqual(previousExerciseSessions(rows, 'missing'), []);
  assert.equal(rows[0].id, 'old');
});

test('history tables show strength, cardio and mixed imported measurements without hiding RPE', () => {
  assert.deepEqual(historyColumns([{ kg: 0, reps: 12 }], 'strength'), [['kg', 'KG'], ['reps', 'REPS']]);
  assert.deepEqual(historyColumns([{ kg: 0, reps: 0, distanceKm: 5, seconds: 1200 }], 'distance-time'), [['distanceKm', 'KM'], ['seconds', 'TIME']]);
  assert.deepEqual(historyColumns([{ kg: 20, reps: 10, distanceKm: 1, seconds: 60, rpe: 8 }], 'strength'), [['kg', 'KG'], ['reps', 'REPS'], ['distanceKm', 'KM'], ['seconds', 'TIME'], ['rpe', 'RPE']]);
});
