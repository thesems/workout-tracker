import test from 'node:test';
import assert from 'node:assert/strict';
import { csvRows, strongDate, parseStrong, importStrong } from '../public/strong.js';
import { patches, validate } from '../public/events.js';

const header = ['Date','Workout Name','Duration','Exercise Name','Set Order','Weight','Reps','Distance','Seconds','Notes','Workout Notes','RPE'];
const row = ['2026-07-01 12:00:00','Workout','1h 5m','Bench Press','1','60','8','0','0','Use a pause','Feeling good','8'];
const csv = rows => '\uFEFF' + [header,...rows].map(r => r.map(s => '"'+String(s).replaceAll('"','""')+'"').join(',')).join('\r\n');
function localStore() {
  const rows = new Map([['exercises:bench', { id:'bench',name:'bench press' }], ['workouts:manual',{id:'manual'}]]); let batches=0;
  return { rows, get batches(){return batches;}, async all(store){return [...rows].filter(([k])=>k.startsWith(store+':')).map(([,v])=>v);}, async get(store,id){return rows.get(store+':'+id);}, async batch(changes){batches++;for(const c of changes)rows.set(c.store+':'+c.value.id,c.value);} };
}

test('CSV handles BOM, CRLF, escaped quotes and multiline notes without losing fields', () => {
  const note = 'A pause, then "go"\nsecond line';
  const changed = [...row]; changed[9] = note;
  assert.equal(csvRows(csv([changed]))[1][9], note);
  assert.throws(()=>csvRows('"unfinished'),/quoted/);
  assert.throws(()=>csvRows('"a"b,c'),/quoting/);
});

test('Strong dates use Vienna summer and winter offsets and reject invalid dates', () => {
  assert.equal(strongDate('2026-07-01 12:00:00'),'2026-07-01T10:00:00.000Z');
  assert.equal(strongDate('2026-01-01 12:00:00'),'2026-01-01T11:00:00.000Z');
  assert.throws(()=>strongDate('2026-02-31 12:00:00'));
  assert.throws(()=>strongDate('2026-03-29 02:30:00'));
});

test('Strong import preserves reps, timed sets, notes, RPE and rest timers with stable record IDs', async () => {
  const rest=[...row];rest[4]='Rest Timer';rest[8]='90';
  const second=[...row];second[4]='2';second[8]='60';second[7]='0.8';
  const p=await parseStrong(csv([row,rest,second]));
  assert.equal(p.workouts.length,1);assert.equal(p.setCount,2);assert.equal(p.restCount,1);
  const w=p.workouts[0],item=w.items[0],set=item.sets[0];
  assert.equal(w.endedAt,'2026-07-01T11:05:00.000Z');
  assert.equal(w.notes,'Feeling good');assert.equal(set.kg,60);assert.equal(set.reps,8);assert.equal(set.rpe,8);assert.equal(set.notes,'Use a pause');assert.equal(set.done,true);
  assert.equal(item.rests[0].afterSetId,set.id);assert.equal(item.rests[0].seconds,90);
  assert.equal(item.sets[1].seconds,60);assert.equal(item.sets[1].distanceKm,0.8);
  assert.equal((await parseStrong(csv([row,rest,second]))).workouts[0].id,w.id);
  validate({version:1,store:'workouts',entityId:w.id,eventId:'test',deviceId:'device',clock:1,sequence:1,operation:'create',payload:patches(undefined,w)});
  const converted=(await parseStrong(csv([row]),{weightUnit:'lb',distanceUnit:'mi'})).workouts[0].items[0].sets[0];
  assert.equal(converted.kg,60*0.45359237);
});

test('Strong import merges exercise names, skips repeated or deleted workouts, and preserves manual history', async () => {
  const local=localStore();
  const first=await importStrong(csv([row]),{},local);
  assert.deepEqual(first,{workouts:1,sets:1,exercises:0,skipped:0});
  const id=[...local.rows.keys()].find(k=>k.startsWith('workouts:strong:'));
  assert.equal(local.rows.get(id).items[0].exerciseId,'bench');
  assert.equal((await importStrong(csv([row]),{},local)).skipped,1);
  local.rows.delete(id);
  assert.equal((await importStrong(csv([row]),{},local)).skipped,1);
  assert.ok(local.rows.has('workouts:manual'));
});

test('Malformed Strong records cannot partially commit an import', async () => {
  const local=localStore(),bad=[...row];bad[5]='not a weight';
  await assert.rejects(importStrong(csv([row,bad]),{},local));
  await assert.rejects(parseStrong('not,strong\n1,2'));
  assert.equal(local.batches,0);
});

test('Strong imports preserve exercise names and measurement types in workout items', async () => {
  const cycling = [...row]; cycling[3] = 'Cycling (Indoor)'; cycling[5] = '0'; cycling[6] = '0'; cycling[7] = '5.25'; cycling[8] = '1230';
  const parsed = await parseStrong(csv([cycling]));
  assert.equal(parsed.exercises[0].measurementType, 'distance-time');
  assert.equal(parsed.workouts[0].items[0].exerciseName, 'Cycling (Indoor)');
  assert.equal(parsed.workouts[0].items[0].measurementType, 'distance-time');
});
