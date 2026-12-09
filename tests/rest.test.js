import test from 'node:test';
import assert from 'node:assert/strict';
import { startRest, restState, extendRest, restClock } from '../public/rest.js';

test('rest starts at 60 seconds and follows wall time through delayed ticks and reloads', () => {
  const start = 100000, timer = startRest('set-1', start);
  assert.equal(timer.afterSetId, 'set-1');
  assert.equal(restState(timer, start).remaining, 60);
  assert.equal(restState(timer, start + 550).remaining, 60);
  assert.equal(restState(timer, start + 1500).remaining, 59);
  const restored = JSON.parse(JSON.stringify(timer));
  assert.equal(restState(restored, start + 45000).remaining, 15);
  assert.equal(restState(restored, start + 60000), null);
  assert.equal(restState(restored, start + 300000), null);
});

test('extensions add 30 seconds to the existing deadline and may be repeated', () => {
  const start = 100000, timer = startRest('set-1', start);
  const extended = extendRest(timer, start + 10000);
  assert.equal(restState(extended, start + 10000).remaining, 80);
  assert.equal(extended.totalSeconds, 90);
  assert.equal(extended.startedAt, start);
  assert.equal(extended.afterSetId, 'set-1');
  assert.equal(extendRest(extended, start + 20000).endsAt, start + 120000);
  assert.equal(extendRest(timer, start + 60000), null);
  assert.equal(timer.endsAt, start + 60000);
});

test('expired and malformed timers cannot produce an overlay', () => {
  for (const timer of [null, {}, { startedAt: 0, endsAt: Infinity, totalSeconds: 60 }, { startedAt: 60000, endsAt: 0, totalSeconds: 60 }]) assert.equal(restState(timer, 1000), null);
  assert.equal(restClock(60), '1:00');
  assert.equal(restClock(90), '1:30');
  assert.equal(restClock(9), '0:09');
});


test('custom rest duration supports longer timers and zero disables rest', () => {
  assert.equal(startRest('set', 1000, 90).endsAt, 91000);
  assert.equal(startRest('set', 1000, 0), null);
  assert.equal(startRest('set', 1000, NaN).totalSeconds, 60);
  assert.equal(startRest('set', 1000, 99999).totalSeconds, 3600);
});
