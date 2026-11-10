import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
const source = await readFile(new URL('../public/sw.js', import.meta.url), 'utf8');

test('tapping a rest notification focuses the app or opens its own origin', async () => {
  for (const existing of [true, false]) {
    const handlers = {}, opened = [];
    let focused = false, closed = false, pending;
    const self = { location: 'https://fitness.example/sw.js', addEventListener(type, handler) { handlers[type] = handler; }, clients: {
      matchAll: async () => existing ? [{ url: 'https://fitness.example/', focus: async () => { focused = true; } }] : [],
      openWindow: async url => opened.push(url),
    } };
    vm.runInNewContext(source, { self, URL });
    handlers.notificationclick({ notification: { data: { type: 'rest-complete' }, close() { closed = true; } }, waitUntil(value) { pending = value; } });
    await pending;
    assert.equal(closed, true);
    assert.equal(focused, existing);
    assert.deepEqual(opened, existing ? [] : ['https://fitness.example/']);
  }
});
