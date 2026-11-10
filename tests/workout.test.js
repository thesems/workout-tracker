import test from 'node:test';
import assert from 'node:assert/strict';
import { isDistanceExercise, newSet } from '../public/workout.js';

test('recognizes imported and custom indoor cycling and treadmill names', () => {
  for (const name of ['Cycling (Indoor)', 'Cycle Indoor', 'Indoor cycling', 'Stationary Bike', 'Bike (Stationary)', 'Treadmill', 'Running (Treadmill)', 'Threadmill']) {
    assert.equal(isDistanceExercise(name), true, name);
  }
  for (const name of ['Seated Leg Press', 'Dumbbell Bicep Curl', 'Bicycle Crunch']) {
    assert.equal(isDistanceExercise(name), false, name);
  }
});

test('new cardio sets retain distance and duration without copying weight or completion', () => {
  assert.deepEqual(newSet('Cycling (Indoor)'), { distanceKm: null, seconds: null, done: false });
  assert.deepEqual(newSet('Treadmill', { id: 'old-set', distanceKm: 5.25, seconds: 1230, kg: 0, reps: 0, done: true }), {
    distanceKm: 5.25, seconds: 1230, done: false,
  });
});

test('strength sets continue to use weight and repetitions', () => {
  assert.deepEqual(newSet('Seated Leg Press', { kg: 90, reps: 12, done: true }), { kg: 90, reps: 12, done: false });
});
