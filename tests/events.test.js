import test from 'node:test';
import assert from 'node:assert/strict';
import { patches, apply, materialize, normalize, encrypt, decrypt, importKey, encode } from '../public/events.js';
const event = (before, after, clock = 1, deviceId = 'a', eventId = crypto.randomUUID()) => ({ version: 1, store: 'workouts', entityId: 'w', eventId, deviceId, sequence: clock, clock, operation: after === undefined ? 'delete' : 'upsert', payload: patches(before, after) });
const replay = events => materialize(events.reduce(apply, {}));
const workout = { id: 'w', name: 'A', items: [{ id: 'ex', exerciseId: 'bench', sets: [{ id: 's1', kg: 10, reps: 5 }, { id: 's2', kg: 20, reps: 6 }] }] };
test('independent field changes converge in every delivery order, including duplicates', () => {
 const a = structuredClone(workout), b = structuredClone(workout); a.items[0].sets[0].kg = 30; b.items[0].sets[0].reps = 10;
 const base = event(undefined, workout), ea = event(workout, a, 2, 'a'), eb = event(workout, b, 2, 'b');
 for (const order of [[base, ea, eb], [eb, ea, base], [ea, base, eb, ea]]) { const value = replay(order); assert.equal(value.items[0].sets[0].kg, 30); assert.equal(value.items[0].sets[0].reps, 10); }
});
test('same-field ties have deterministic device ordering', () => {
 const base = event(undefined, workout), a = event(workout, { ...workout, name: 'a' }, 2, 'a'), b = event(workout, { ...workout, name: 'b' }, 2, 'b');
 assert.equal(replay([base, a, b]).name, 'b'); assert.deepEqual(replay([b, base, a]), replay([base, a, b]));
});
test('stable IDs prevent a removed set from redirecting an edit to the next set', () => {
 const removed = structuredClone(workout), edited = structuredClone(workout); removed.items[0].sets.shift(); edited.items[0].sets[1].reps = 12;
 const value = replay([event(workout, edited, 2, 'b'), event(undefined, workout), event(workout, removed, 2)]);
 assert.equal(value.items[0].sets.length, 1); assert.equal(value.items[0].sets[0].id, 's2'); assert.equal(value.items[0].sets[0].reps, 12);
});
test('concurrent additions with the same position both survive', () => {
 const a = structuredClone(workout), b = structuredClone(workout); a.items[0].sets.push({ id: 's3', kg: 30 }); b.items[0].sets.push({ id: 's4', kg: 40 });
 const value = replay([event(workout, b, 2, 'b'), event(undefined, workout), event(workout, a, 2)]);
 assert.deepEqual(value.items[0].sets.map(s => s.id), ['s1', 's2', 's3', 's4']);
});
test('tombstones suppress concurrent child updates and allow explicit recreation', () => {
 const base = event(undefined, workout), deletion = event(workout, undefined, 2), edit = event(workout, { ...workout, name: 'changed' }, 3, 'b');
 assert.equal(replay([base, deletion, edit]), undefined);
 assert.equal(replay([deletion, event(undefined, workout, 4), base]).name, 'A');
});
test('normalization creates persistent IDs', () => { const a = normalize({ items: [{ sets: [{}] }] }); assert.deepEqual(normalize(a), a); assert.ok(a.items[0].sets[0].id); });
test('AES-GCM authenticates content, event identity and nonce; recovered keys work', async () => {
 const key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, true, ['encrypt', 'decrypt']);
 const e = event(undefined, workout), record = await encrypt(key, e), recovered = await importKey(encode(await crypto.subtle.exportKey('raw', key)));
 assert.deepEqual(await decrypt(recovered, record), e);
 assert.notEqual((await encrypt(key, e)).iv, record.iv);
 await assert.rejects(decrypt(key, { ...record, id: 'changed' }));
 await assert.rejects(decrypt(key, { ...record, iv: encode(new Uint8Array(12)) }));
 await assert.rejects(decrypt(key, { ...record, ciphertext: record.ciphertext.slice(0, -4) + 'AAAA' }));
});
test('large payloads can be encoded without exceeding argument limits', async () => {
 const key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, true, ['encrypt', 'decrypt']);
 const e = event(undefined, { id: 'w', notes: 'x'.repeat(200000) }); assert.deepEqual(await decrypt(key, await encrypt(key, e)), e);
});
test('dangerous keys and malformed events are rejected', () => {
 const e = event(undefined, workout); e.payload.push({ path: ['__proto__', 'polluted'], kind: 'value', value: true }); assert.throws(() => apply({}, e));
});
