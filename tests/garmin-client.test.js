import test from 'node:test';
import assert from 'node:assert/strict';
import { createGarminClient } from '../public/garmin-client.js';
const now = Date.parse('2026-11-08T12:00:00Z');
const jwt = () => 'header.'+btoa(JSON.stringify({exp:now/1000+86400}))+'.signature';

test('Each browser client exchanges its own key and keeps tokens isolated; subsequent imports filter to 30 days', async () => {
  const requests=[];
  function transport(user){return async request=>{
    requests.push(request);
    if(request.method==='POST'){assert.equal(request.headers.Authorization,'ApiKey '+user);return {status:200,body:jwt()+user};}
    assert.equal(request.headers.Authorization,'Bearer '+jwt()+user);
    const q=new URL(request.url).searchParams;
    assert.equal(q.get('limit'),'100');
    return {status:200,body:JSON.stringify(q.get('start')==='0'?Array.from({length:100},(_,i)=>({activityId:i+1})):[])};
  };}
  const a=createGarminClient('alice',transport('alice'),()=>now),b=createGarminClient('bob',transport('bob'),()=>now);
  assert.equal((await a.activities(0,true)).nextStart,100);
  await a.activities(100,true);await b.activities(0,false);await a.activities(0,false);
  assert.equal(requests.filter(r=>r.method==='POST').length,2);
  assert.ok(!new URL(requests[1].url).searchParams.has('startDate'));
  assert.equal(new URL(requests.at(-1).url).searchParams.get('startDate'),'2026-10-09');
});

test('Rejected bearer tokens refresh once; upstream diagnostics never become user messages', async () => {
  let tokens=0,pages=0;
  const client=createGarminClient('secret-key',async req=>{
    if(req.method==='POST'){tokens++;return {status:200,body:jwt()};}
    pages++;return {status:pages===1?401:429,body:'secret-key and account details'};
  },()=>now);
  await assert.rejects(client.activities(),error=>/rate limit/.test(error.message)&&!error.message.includes('secret-key'));
  assert.equal(tokens,2);assert.equal(pages,2);
});

test('Expired tokens and invalid activity lists fail without exposing responses', async () => {
  const badToken=createGarminClient('key',async()=>({status:200,body:'secret invalid token'}),()=>now);
  await assert.rejects(badToken.activities(),/invalid access token/);
  const badPage=createGarminClient('key',async req=>({status:200,body:req.method==='POST'?jwt():'{"secret":"not an array"}'}),()=>now);
  await assert.rejects(badPage.activities(),/invalid activity list/);
});
