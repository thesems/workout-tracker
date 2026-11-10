// Field registers use Lamport time, device ID, then event ID as a total order.
export const STORES = ['exercises', 'templates', 'workouts', 'state'];
const forbidden = new Set(['__proto__', 'prototype', 'constructor']);
export const uuid = () => crypto.randomUUID();
export function normalize(value) {
  if (Array.isArray(value)) return value.map(x => normalize(x && typeof x === 'object' && !Array.isArray(x) ? { ...x, id: x.id || uuid() } : x));
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, normalize(v)]));
  return value;
}
export function flatten(value, path = [], out = new Map()) {
  const key = JSON.stringify(path);
  if (Array.isArray(value)) {
    out.set(key, { kind: 'array' });
    const seen = new Set();
    value.forEach((v, i) => {
      // All application arrays contain records with stable IDs.
      if (!v || typeof v !== 'object' || typeof v.id !== 'string' || !v.id || v.id === '$order' || forbidden.has(v.id) || seen.has(v.id)) throw new Error('Array entries require unique, stable IDs');
      seen.add(v.id);
      flatten(v, [...path, v.id], out);
      out.set(JSON.stringify([...path, v.id, '$order']), { kind: 'value', value: i });
    });
  } else if (value && typeof value === 'object') {
    out.set(key, { kind: 'object' });
    for (const [k, v] of Object.entries(value)) {
      if (forbidden.has(k) || k === '$order') throw new Error('Invalid field name');
      flatten(v, [...path, k], out);
    }
  } else out.set(key, { kind: 'value', value });
  return out;
}
export function patches(before, after) {
  const a = before === undefined ? new Map() : flatten(before);
  const b = after === undefined ? new Map() : flatten(after);
  const result = [];
  for (const [path, node] of b) if (JSON.stringify(a.get(path)) !== JSON.stringify(node)) result.push({ path: JSON.parse(path), ...node });
  for (const path of a.keys()) if (!b.has(path)) result.push({ path: JSON.parse(path), kind: 'deleted' });
  return result;
}
export function compare(a, b) {
  if (a.clock !== b.clock) return a.clock - b.clock;
  for (const key of ['deviceId', 'eventId']) { if (a[key] < b[key]) return -1; if (a[key] > b[key]) return 1; }
  return 0;
}
export function validate(event) {
  if (!event || event.version !== 1 || !STORES.includes(event.store) || typeof event.entityId !== 'string' || !event.entityId || typeof event.eventId !== 'string' || !event.eventId || typeof event.deviceId !== 'string' || !event.deviceId || !Number.isSafeInteger(event.clock) || event.clock < 1 || !Number.isSafeInteger(event.sequence) || event.sequence < 1 || !['create', 'update', 'upsert', 'delete'].includes(event.operation) || !Array.isArray(event.payload) || event.payload.length > 100000) throw new Error('Invalid event');
  for (const p of event.payload) {
    if (!Array.isArray(p.path) || p.path.length > 32 || p.path.some(x => typeof x !== 'string' || forbidden.has(x)) || !['array', 'object', 'value', 'deleted'].includes(p.kind) || (p.kind === 'value' && p.value !== null && !['string', 'number', 'boolean'].includes(typeof p.value)) || (typeof p.value === 'number' && !Number.isFinite(p.value))) throw new Error('Invalid event patch');
  }
}
export function apply(registers, event) {
  validate(event);
  for (const p of event.payload) {
    const key = JSON.stringify(p.path), prev = registers[key];
    if (!prev || compare(event, prev) > 0) registers[key] = { ...p, clock: event.clock, deviceId: event.deviceId, eventId: event.eventId };
  }
  return registers;
}
export function materialize(registers) {
  const children = new Map();
  for (const node of Object.values(registers)) {
    if (!node.path.length) continue;
    const parent = JSON.stringify(node.path.slice(0, -1));
    if (!children.has(parent)) children.set(parent, []);
    children.get(parent).push(node.path.at(-1));
  }
  function visit(path) {
    const node = registers[JSON.stringify(path)];
    if (!node || node.kind === 'deleted') return undefined;
    if (node.kind === 'value') return node.value;
    const entries = (children.get(JSON.stringify(path)) || []).filter(k => k !== '$order').map(k => [k, visit([...path, k])]).filter(([, v]) => v !== undefined);
    if (node.kind === 'array') return entries.sort(([a], [b]) => {
      const order = k => registers[JSON.stringify([...path, k, '$order'])]?.value ?? 0;
      return order(a) - order(b) || (a < b ? -1 : a > b ? 1 : 0);
    }).map(([, v]) => v);
    return Object.fromEntries(entries);
  }
  return visit([]);
}
export const encode = bytes => { const view = new Uint8Array(bytes); let text = ''; for (let i = 0; i < view.length; i += 8192) text += String.fromCharCode(...view.subarray(i, i + 8192)); return btoa(text); };
export const decode = text => Uint8Array.from(atob(text), c => c.charCodeAt(0));
export async function importKey(raw) {
  const bytes = decode(raw);
  if (bytes.length !== 32) throw new Error('Recovery key must contain 32 bytes');
  return crypto.subtle.importKey('raw', bytes, 'AES-GCM', true, ['encrypt', 'decrypt']);
}
export async function encrypt(key, event) {
  const iv = crypto.getRandomValues(new Uint8Array(12)), id = event.eventId;
  const ciphertext = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: new TextEncoder().encode(`lift-event-v1:${id}`) }, key, new TextEncoder().encode(JSON.stringify(event)));
  return { id, iv: encode(iv), ciphertext: encode(ciphertext) };
}
export async function decrypt(key, record) {
  const data = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: decode(record.iv), additionalData: new TextEncoder().encode(`lift-event-v1:${record.id}`) }, key, decode(record.ciphertext));
  const event = JSON.parse(new TextDecoder().decode(data));
  validate(event);
  if (event.eventId !== record.id) throw new Error('Event identity mismatch');
  return event;
}

// A trusted client checkpoint commits to the entire ordered relay prefix.
export async function hashRecord(previous, record) {
  const bytes = new TextEncoder().encode(JSON.stringify([previous, record.cursor, record.id, record.iv, record.ciphertext]));
  return encode(await crypto.subtle.digest('SHA-256', bytes));
}
