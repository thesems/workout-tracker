import { STORES, uuid, normalize, patches, apply, materialize, encrypt, decrypt, encode, importKey, hashRecord } from './events.js';
const request = req => new Promise((resolve, reject) => { req.onsuccess = () => resolve(req.result); req.onerror = () => reject(req.error); });
const complete = tx => new Promise((resolve, reject) => { tx.oncomplete = resolve; tx.onabort = () => reject(tx.error || new Error('Transaction aborted')); tx.onerror = () => {}; });
const observed = new Map(), views = new WeakMap();
let db, key, queue = Promise.resolve(), syncing, generation;
const exclusive = (name, fn) => navigator.locks ? navigator.locks.request(name, fn) : fn();
function serial(fn) { const next = queue.then(fn); queue = next.catch(() => {}); return next; }
async function read(store, id) { return request(db.transaction(store).objectStore(store).get(id)); }
export async function all(store) { await queue; const rows = await request(db.transaction(store).objectStore(store).getAll()); if (STORES.includes(store)) for (const row of rows) { observed.set(JSON.stringify([store,row.id]), structuredClone(row)); views.set(row, structuredClone(row)); } return rows; }
export async function get(store, id) { await queue; const row = await read(store, id); if (STORES.includes(store)) { observed.set(JSON.stringify([store,id]), structuredClone(row)); if (row) views.set(row, structuredClone(row)); } return row; }
async function meta(id) { return (await read('meta', id))?.value; }
async function setMeta(id, value) { const tx = db.transaction('meta', 'readwrite'), done = complete(tx); tx.objectStore('meta').put({ id, value }); await done; }
export function open() { return exclusive('lift-bootstrap', openDatabase); }
async function openDatabase() {
  if (!globalThis.isSecureContext || !crypto.subtle) throw new Error('Ramo Fitness requires HTTPS or localhost');
  db = await new Promise((resolve, reject) => {
    const req = indexedDB.open('lift-local-v1', 2);
    req.onupgradeneeded = () => { for (const name of [...STORES, 'meta', 'events', 'registers']) if (!req.result.objectStoreNames.contains(name)) req.result.createObjectStore(name, { keyPath: 'id' }); };
    req.onsuccess = () => resolve(req.result); req.onerror = () => reject(req.error);
    req.onblocked = () => reject(new Error('Close other Ramo Fitness tabs to upgrade storage'));
  });
  db.onversionchange = () => db.close();
  key = await meta('key');
  if (!key) { key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, true, ['encrypt', 'decrypt']); await setMeta('key', key); }
  if (!await meta('device')) await setMeta('device', uuid());
  if (!await meta('generation')) await setMeta('generation', uuid());
  generation = await meta('generation');
  // A restart during migration is safe: deterministic IDs and the migration flag
  // are committed with the event log and materialized records in one transaction.
  if (!await meta('migrated')) {
    const changes = [];
    for (const store of STORES) for (const value of await all(store)) {
      if (store === 'state' && value.id === 'draft') {
        if (value.value) changes.push({ store, value: { id: 'draft:' + value.value.id, value: normalize(value.value) } });
      } else changes.push({ store, value: normalize(value) });
    }
    await mutate(changes, true);
  }
  return db;
}
export function put(store, value, before) {
  const source = value, id = JSON.stringify([store,value.id]);
  const baseline = arguments.length >= 3 ? structuredClone(before) : views.has(source) ? views.get(source) : observed.get(id);
  value = normalize(structuredClone(value));
  observed.set(id, structuredClone(value)); views.set(source, structuredClone(value));
  return mutate([{ store, value, baseline, useBaseline: true }]).catch(e => { observed.delete(id); views.delete(source); throw e; });
}
export function del(store, id) { observed.set(JSON.stringify([store,id]), undefined); return mutate([{ store, id }]); }
export function batch(changes) { const prepared = changes.map(c => c.value ? { ...c, value: normalize(structuredClone(c.value)) } : c); for (const c of prepared) observed.set(JSON.stringify([c.store,c.value?.id || c.id]), structuredClone(c.value)); return mutate(prepared).catch(e => { for (const c of prepared) observed.delete(JSON.stringify([c.store,c.value?.id || c.id])); throw e; }); }
function mutate(changes, migration = false) {
  return serial(async () => {
    const deviceId = await meta('device');
    // Encryption occurs after commit. Persisting plaintext events + materialized
    // state atomically keeps Web Crypto out of IndexedDB transaction lifetimes.
    const tx = db.transaction([...STORES, 'events', 'registers', 'meta'], 'readwrite'), done = complete(tx);
    try {
      const m = tx.objectStore('meta');
      if ((await request(m.get('generation')))?.value !== generation) throw new Error('Another tab recovered a different account. Reload this tab.');
      if (migration && (await request(m.get('migrated')))?.value) { await done; return; }
      let clock = (await request(m.get('clock')))?.value || 0;
      let sequence = (await request(m.get('sequence')))?.value || 0;
      for (const c of changes) {
        if (!STORES.includes(c.store)) throw new Error('Invalid store');
        const entityId = c.value?.id || c.id;
        if (!entityId) throw new Error('Missing entity ID');
        const os = tx.objectStore(c.store), before = migration ? undefined : c.useBaseline ? c.baseline : await request(os.get(entityId));
        const payload = patches(before, c.value);
        if (!payload.length) continue;
        const event = { version: 1, eventId: uuid(), deviceId, sequence: ++sequence, clock: ++clock, store: c.store, entityId, operation: c.value === undefined ? 'delete' : before ? 'update' : 'create', payload };
        const id = JSON.stringify([c.store, entityId]), registers = (await request(tx.objectStore('registers').get(id)))?.value || {};
        apply(registers, event);
        tx.objectStore('registers').put({ id, value: registers });
        tx.objectStore('events').add({ id: event.eventId, event, uploaded: false });
        const value = materialize(registers);
        if (value === undefined) os.delete(entityId); else os.put({ ...value, id: entityId });
      }
      m.put({ id: 'clock', value: clock }); m.put({ id: 'sequence', value: sequence });
      if (migration) { tx.objectStore('state').delete('draft'); m.put({ id: 'migrated', value: true }); }
    } catch (e) { tx.abort(); await done.catch(() => {}); throw e; }
    await done;
    window.dispatchEvent(new Event('lift-saved'));
  });
}
async function ingest(records, cursor, checkpoint) {
  const tx = db.transaction([...STORES, 'events', 'registers', 'meta'], 'readwrite'), done = complete(tx);
  try {
    if ((await request(tx.objectStore('meta').get('generation')))?.value !== generation) throw new Error('Account changed in another tab; reload this tab');
    let clock = (await request(tx.objectStore('meta').get('clock')))?.value || 0;
    for (const { event, envelope } of records) {
      if (await request(tx.objectStore('events').get(event.eventId))) continue;
      const id = JSON.stringify([event.store, event.entityId]), regs = (await request(tx.objectStore('registers').get(id)))?.value || {};
      apply(regs, event);
      const value = materialize(regs), os = tx.objectStore(event.store);
      if (value === undefined) os.delete(event.entityId); else os.put({ ...value, id: event.entityId });
      tx.objectStore('registers').put({ id, value: regs });
      tx.objectStore('events').add({ id: event.eventId, event, envelope, uploaded: true });
      clock = Math.max(clock, event.clock);
    }
    const m = tx.objectStore('meta');
    m.put({ id: 'clock', value: clock });
    const oldCursor = (await request(m.get('cursor')))?.value || 0;
    if (cursor >= oldCursor) { m.put({ id: 'cursor', value: cursor }); if (checkpoint) m.put({ id: 'checkpoint', value: checkpoint }); }
  } catch (e) { tx.abort(); await done.catch(() => {}); throw e; }
  await done;
}
export async function status() {
  await queue;
  const events = await all('events');
  return { config: await meta('config'), pending: events.filter(e => !e.uploaded).length, total: events.length, cursor: await meta('cursor') || 0, lastSync: await meta('lastSync') };
}
function relayURL(value) {
  const url = new URL(value, location.href);
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname))) throw new Error('Relay requires HTTPS (or localhost)');
  if (url.username || url.password || url.search || url.hash) throw new Error('Invalid relay URL');
  return url.href.replace(/\/$/, '');
}
async function api(config, path, options = {}) {
  const response = await fetch(config.url + path, { ...options, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${config.token}`, ...options.headers }, cache: 'no-store', signal: AbortSignal.timeout(30000), credentials: 'omit', redirect: 'error' });
  if (!response.ok) {
    const error = new Error(`Relay returned ${response.status}`);
    error.status = response.status;
    throw error;
  }
  return response.json();
}
export function connect(url, enrollmentSecret) {
  if (typeof enrollmentSecret !== 'string' || !enrollmentSecret.trim()) return Promise.reject(new Error('Enrollment secret is required'));
  if (syncing) return Promise.reject(new Error('Wait for synchronization to finish'));
  syncing = exclusive('lift-replication', async () => { await createAccount(url, enrollmentSecret); await synchronize(); }).finally(() => { syncing = null; });
  return syncing;
}
// Generic authenticated transport for browser integrations blocked by upstream
// CORS. The relay has no provider-specific credentials or request logic.
export async function externalRequest(request) {
  const config = await meta('config');
  if (!config) throw new Error('Connect encrypted sync before using external integrations.');
  return api(config, `/fetch?account=${encodeURIComponent(config.account)}`, { method: 'POST', body: JSON.stringify(request) });
}
async function createAccount(url, enrollmentSecret) {
  await queue;
  if (await meta('generation') !== generation) throw new Error('Account changed in another tab; reload this tab');
  if (await meta('config')) throw new Error('This device is already connected');
  url = relayURL(url);
  let created;
  try {
    created = await api({ url, token: enrollmentSecret }, '/accounts', { method: 'POST', body: '{}' });
  } catch (error) {
    if (error.status === 401) throw new Error('Enrollment secret is incorrect');
    throw error;
  }
  await serial(() => setMeta('config', { url, account: created.account, token: created.token }));
}

async function verifyCheckpoint(config) {
  const checkpoint = await meta('checkpoint');
  if (!checkpoint) return;
  const record = await api(config, `/events/${encodeURIComponent(checkpoint.record.id)}?account=${encodeURIComponent(config.account)}`);
  if (JSON.stringify(record) !== JSON.stringify(checkpoint.record)) throw new Error('Relay history changed or rolled back; synchronization stopped');
}
export function sync() {
  if (syncing) return syncing;
  syncing = exclusive('lift-replication', synchronize).finally(() => { syncing = null; });
  return syncing;
}
async function synchronize() {
  await queue;
  const config = await meta('config');
  if (!config) return;
  if (await meta('generation') !== generation) throw new Error('Account changed in another tab; reload this tab');
  await verifyCheckpoint(config);
  const query = `account=${encodeURIComponent(config.account)}`;
  async function pull() {
    let cursor = await meta('cursor') || 0;
    let checkpoint = await meta('checkpoint');
    let hash = checkpoint?.hash || '';
    for (;;) {
      const page = await api(config, `/events?${query}&cursor=${cursor}`);
      if (!Number.isSafeInteger(page.cursor) || page.cursor < cursor || !Array.isArray(page.records)) throw new Error('Invalid or rolled-back relay cursor');
      const records = [];
      let next = cursor;
      for (const envelope of page.records) {
        if (envelope.cursor !== ++next) throw new Error('Relay omitted an event');
        records.push({ envelope, event: await decrypt(key, envelope) });
        hash = await hashRecord(hash, envelope);
        checkpoint = { record: envelope, hash };
      }
      if (page.cursor !== next) throw new Error('Invalid relay page');
      cursor = next;
      await serial(() => ingest(records, cursor, checkpoint));
      if (!page.hasMore) break;
      if (!records.length) throw new Error('Relay returned an empty continuation');
    }
  }
  await pull();
  const pending = (await all('events')).filter(e => !e.uploaded);
  for (const row of pending) {
    const envelope = row.envelope || await encrypt(key, row.event);
    // Persist exact ciphertext before network I/O: retries must be byte-identical.
    if (!row.envelope) await serial(async () => {
      row.envelope = envelope;
      const tx = db.transaction('events', 'readwrite'), done = complete(tx); tx.objectStore('events').put(row); await done;
    });
    const ack = await api(config, `/events?${query}`, { method: 'POST', body: JSON.stringify(envelope) });
    if (ack.id !== envelope.id || !Number.isSafeInteger(ack.cursor) || ack.cursor < 1) throw new Error('Invalid relay acknowledgement');
    await serial(async () => { const tx = db.transaction('events', 'readwrite'), done = complete(tx); tx.objectStore('events').put({ ...row, uploaded: true }); await done; });
  }
  if (pending.length) await pull();
  await serial(() => setMeta('lastSync', new Date().toISOString()));
  window.dispatchEvent(new Event('lift-synced'));
}
export async function recoveryKit() {
  await queue;
  return { app: 'lift-recovery', version: 1, key: encode(await crypto.subtle.exportKey('raw', key)), config: await meta('config') || null, checkpoint: await meta('checkpoint') || null };
}
export function recover(kit) {
  if (syncing) return Promise.reject(new Error('Wait for synchronization to finish'));
  syncing = exclusive('lift-replication', () => recoverAccount(kit)).finally(() => { syncing = null; });
  return syncing;
}
async function recoverAccount(kit) {
  if (kit.app !== 'lift-recovery' || kit.version !== 1 || !kit.config?.account || !kit.config?.token) throw new Error('A connected Ramo Fitness recovery kit is required');
  const recoveredKey = await importKey(kit.key), config = { ...kit.config, url: relayURL(kit.config.url) };
  // Authenticate and decrypt the entire history before replacing any local data.
  const records = []; let cursor = 0, checkpoint, hash = '', verified = !kit.checkpoint;
  if (kit.checkpoint) {
    const stored = await api(config, `/events/${encodeURIComponent(kit.checkpoint.record.id)}?account=${encodeURIComponent(config.account)}`);
    if (JSON.stringify(stored) !== JSON.stringify(kit.checkpoint.record)) throw new Error('Recovery checkpoint mismatch');
  }
  for (;;) {
    const page = await api(config, `/events?account=${encodeURIComponent(config.account)}&cursor=${cursor}`);
    if (!Array.isArray(page.records)) throw new Error('Invalid recovery page');
    for (const envelope of page.records) {
      if (envelope.cursor !== ++cursor) throw new Error('Incomplete recovery history');
      records.push({ envelope, event: await decrypt(recoveredKey, envelope) });
      hash = await hashRecord(hash, envelope); checkpoint = { record: envelope, hash };
      if (kit.checkpoint?.record.cursor === cursor) {
        if (kit.checkpoint.hash !== hash) throw new Error('Recovery history does not match trusted checkpoint');
        verified = true;
      }
    }
    if (page.cursor !== cursor || (page.hasMore && !page.records.length)) throw new Error('Invalid recovery cursor');
    if (!page.hasMore) break;
  }
  if (!verified) throw new Error('Recovery history is shorter than trusted checkpoint');
  const recoveredGeneration = uuid();
  await serial(async () => {
    // Single transaction: recovery cannot leave half-cleared data behind.
    const tx = db.transaction([...STORES, 'events', 'registers', 'meta'], 'readwrite'), done = complete(tx);
    try {
      for (const name of [...STORES, 'events', 'registers', 'meta']) tx.objectStore(name).clear();
      const maps = new Map(); let clock = 0;
      for (const { event, envelope } of records) {
        const id = JSON.stringify([event.store, event.entityId]);
        if (!maps.has(id)) maps.set(id, { store: event.store, entityId: event.entityId, registers: {} });
        apply(maps.get(id).registers, event); clock = Math.max(clock, event.clock);
        tx.objectStore('events').put({ id: event.eventId, event, envelope, uploaded: true });
      }
      for (const [id, row] of maps) {
        tx.objectStore('registers').put({ id, value: row.registers });
        const value = materialize(row.registers);
        if (value !== undefined) tx.objectStore(row.store).put({ ...value, id: row.entityId });
      }
      for (const [id, value] of Object.entries({ key: recoveredKey, generation: recoveredGeneration, device: uuid(), config, clock, sequence: 0, cursor, checkpoint: checkpoint || null, migrated: true })) tx.objectStore('meta').put({ id, value });
      // Prevent starter routines from appearing in an intentionally empty account.
      tx.objectStore('state').put({ id: 'initialized', value: true });
    } catch (e) { tx.abort(); await done.catch(() => {}); throw e; }
    await done; key = recoveredKey; generation = recoveredGeneration; observed.clear();
  });
  window.dispatchEvent(new Event('lift-synced'));
}
