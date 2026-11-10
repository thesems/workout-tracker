import test from 'node:test';
import assert from 'node:assert/strict';
import { createRestAlerts } from '../public/rest-alerts.js';

function harness() {
  const values = new Map(), notifications = [], tones = [], vibrations = [];
  let time = 100000, requested = 0;
  class AudioContext {
    state = 'suspended'; currentTime = 0; destination = {};
    resume() { this.state = 'running'; return Promise.resolve(); }
    createOscillator() { return { frequency: {}, connect() {}, disconnect() {}, start: time => tones.push(time), stop() {} }; }
    createGain() { return { gain: { setValueAtTime() {}, exponentialRampToValueAtTime() {} }, connect() {}, disconnect() {} }; }
  }
  const scope = {
    Date: { now: () => time }, isSecureContext: true, AudioContext,
    localStorage: { getItem: key => values.get(key), setItem: (key, value) => values.set(key, value) },
    Notification: { permission: 'default', requestPermission() { requested++; scope.Notification.permission = 'granted'; return Promise.resolve('granted'); } },
    navigator: { vibrate: pattern => vibrations.push(pattern), serviceWorker: { getRegistration: async () => ({ showNotification: async (title, options) => notifications.push({ title, options }) }) } },
  };
  const draft = { id: 'workout', items: [{ id: 'exercise', sets: [{ id: 'set', done: true }], restTimer: { afterSetId: 'set', startedAt: 100000, endsAt: 160000, totalSeconds: 60 } }] };
  return { scope, draft, notifications, tones, vibrations, requested: () => requested, time(value) { time = value; } };
}
const flush = () => new Promise(resolve => setImmediate(resolve));

test('notifications are requested only from the explicit enable action', async () => {
  const h = harness(), alerts = createRestAlerts(h.scope);
  await alerts.prime();
  alerts.poll([h.draft]);
  assert.equal(h.requested(), 0);
  const permission = alerts.enableNotifications();
  assert.equal(h.requested(), 1);
  assert.equal(await permission, 'granted');
  assert.equal(alerts.status().notifications, true);
});

test('expiry alerts once with a chime, vibration and worker notification, including after navigating away', async () => {
  const h = harness(), alerts = createRestAlerts(h.scope);
  await alerts.prime(); await alerts.enableNotifications();
  h.time(160000);
  assert.equal(alerts.poll([h.draft]).length, 1);
  await flush();
  assert.equal(h.tones.length, 3);
  assert.equal(h.vibrations.length, 1);
  assert.equal(h.notifications.length, 1);
  assert.equal(h.notifications[0].title, 'Rest complete');
  assert.equal(h.notifications[0].options.body, 'Time for your next set.');
  assert.equal(alerts.poll([h.draft]).length, 0);
  assert.equal(createRestAlerts(h.scope).poll([h.draft]).length, 0);
  assert.equal(h.notifications.length, 1);
});

test('extended, skipped and unchecked timers do not alert', async () => {
  const h = harness(), alerts = createRestAlerts(h.scope);
  h.time(160000);
  h.draft.items[0].restTimer.endsAt += 30000;
  assert.equal(alerts.poll([h.draft]).length, 0);
  h.time(190000); h.draft.items[0].sets[0].done = false;
  assert.equal(alerts.poll([h.draft]).length, 0);
  h.draft.items[0].sets[0].done = true; h.draft.items[0].restTimer = null;
  assert.equal(alerts.poll([h.draft]).length, 0);
  await flush();
  assert.equal(h.notifications.length, 0);
});

test('an expired timer from an old workout stays silent and muted sound does not suppress notifications', async () => {
  const h = harness(), alerts = createRestAlerts(h.scope);
  await alerts.enableNotifications(); await alerts.prime(); alerts.setSound(false);
  h.time(160000);
  alerts.poll([h.draft]); await flush();
  assert.equal(h.tones.length, 0);
  assert.equal(h.notifications.length, 1);
  const old = structuredClone(h.draft); old.id = 'old-workout';
  h.time(1000000); assert.equal(alerts.poll([old]).length, 0); await flush();
  assert.equal(h.notifications.length, 1);
});

test('missing browser APIs, storage failures and denied notification permission degrade safely', async () => {
  const alerts = createRestAlerts({ localStorage: { getItem() { throw new Error('blocked'); } }, navigator: {} });
  assert.equal(await alerts.enableNotifications(), 'unsupported');
  assert.equal(await alerts.test(), false);
  const h = harness(); h.scope.Notification.permission = 'denied';
  assert.equal(await createRestAlerts(h.scope).enableNotifications(), 'denied');
  assert.equal(h.requested(), 0);
});

test('permission rejection and worker failures do not break timer completion', async () => {
  const h = harness(), alerts = createRestAlerts(h.scope);
  h.scope.Notification.requestPermission = () => Promise.reject(new Error('blocked'));
  assert.equal(await alerts.enableNotifications(), 'unavailable');
  h.scope.Notification.permission = 'granted';
  await alerts.enableNotifications();
  h.scope.navigator.serviceWorker.getRegistration = () => Promise.reject(new Error('worker unavailable'));
  h.time(160000);
  assert.equal(alerts.poll([h.draft]).length, 1);
  await flush();
  assert.equal(alerts.poll([h.draft]).length, 0);
});
