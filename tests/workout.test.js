import test from 'node:test';
import assert from 'node:assert/strict';
import { isDistanceExercise, newSet, exerciseType, parseSetInput, formatSeconds, unfinishedSets } from '../public/workout.js';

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

test('explicit measurement types override legacy name detection', () => {
  assert.equal(exerciseType({ name: 'Treadmill', measurementType: 'strength' }), 'strength');
  assert.equal(exerciseType({ name: 'My cardio machine', measurementType: 'distance-time' }), 'distance-time');
  assert.equal(exerciseType({ name: 'Cycling (Indoor)' }), 'distance-time');
  assert.deepEqual(newSet({ name: 'My cardio machine', measurementType: 'distance-time' }), { distanceKm: null, seconds: null, done: false });
});

test('manual input rejects negative, nonfinite and fractional repetition values', () => {
  for (const key of ['kg', 'reps', 'distanceKm', 'seconds']) {
    for (const raw of ['-1', 'NaN', 'Infinity', '1e999', 'bad']) assert.throws(() => parseSetInput(raw, key));
    assert.equal(parseSetInput('', key), null);
    assert.equal(parseSetInput('0', key), 0);
  }
  assert.throws(() => parseSetInput('1.5', 'reps'));
  assert.throws(() => parseSetInput('9007199254740992', 'reps'));
  assert.throws(() => parseSetInput('1e308', 'seconds'));
  assert.equal(parseSetInput('12', 'reps'), 12);
  assert.equal(parseSetInput('2.25', 'kg'), 2.25);
  assert.equal(parseSetInput('5.25', 'distanceKm'), 5.25);
  assert.equal(parseSetInput('20.5', 'seconds'), 1230);
});

test('history formats durations without losing seconds', () => {
  assert.equal(formatSeconds(0), '0 sec');
  assert.equal(formatSeconds(45), '45 sec');
  assert.equal(formatSeconds(60), '1 min');
  assert.equal(formatSeconds(1230), '20 min 30 sec');
  assert.equal(formatSeconds(3723), '1 hr 2 min 3 sec');
  assert.equal(formatSeconds(59.999), '1 min');
});

test('unfinished workout checks include blank and partially entered sets', () => {
  assert.equal(unfinishedSets({ items: [] }), 0);
  assert.equal(unfinishedSets({ items: [{ sets: [{ done: true }, { kg: 50, done: false }, { done: false }] }] }), 2);
});
