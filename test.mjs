// Run: node test.mjs [timestamp signature body]  (tests/test_sdk.py passes a signature made by Boostly's own sender)
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { Boostly, BoostlyError, rewardable, verifyWebhook } from './boostly.mjs';

const calls = [];
const json = (status, data, headers = {}) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json', ...headers } });
const fake = async (url, init) => {
  calls.push({ url: new URL(url), init });
  const path = new URL(url).pathname;
  if (path === '/v1/tasks') return json(200, { tasks: [{ id: 't1', title: 'Канал', url: 'https://t.me/x', kind: 'subscribe channel', source: 'own' }] });
  if (path === '/v1/tasks/check') {
    const ids = JSON.parse(init.body).task_ids;
    return json(200, { results: ids.map((id) => ({ id, status: 'confirmed' })), confirmed_ids: ids });
  }
  if (path === '/v1/tasks/t1/check') return json(200, { id: 't1', status: 'confirmed', paid: true });
  if (path === '/v1/tasks/nope/check') return json(404, { error: { code: 'not_found' } });
  if (path === '/v1/gate') return json(429, { error: { code: 'rate_limited' } }, { 'Retry-After': '7' });
  if (path === '/v1/events') {
    const after = Number(new URL(url).searchParams.get('after_sequence'));
    return json(200, after === 0 ? [{ sequence: 1, id: 'e1', payload: { event: 'task.confirmed' } }, { sequence: 2, id: 'e2', payload: { event: 'task.paid' } }] : []);
  }
  return json(500, {});
};

const b = new Boostly('k3y', { baseUrl: 'https://api.example/', fetch: fake });

const page = await b.tasks(9, { languageCode: 'en', isPremium: true, kind: 'channel', exclude: ['a', 'b'], initData: 'q=1' });
assert.equal(page.tasks[0].url, 'https://t.me/x');
const sent = calls.at(-1);
assert.equal(sent.url.host, 'api.example');
assert.equal(sent.init.headers.Authorization, 'Bearer k3y');
assert.equal(sent.init.headers['X-Telegram-Init-Data'], 'q=1');
assert.deepEqual(Object.fromEntries(sent.url.searchParams), { telegram_user_id: '9', language_code: 'en', is_premium: 'true', kind: 'channel', exclude: 'a,b' });

assert.ok(rewardable(await b.check(9, 't1')));
assert.ok(!rewardable({ status: 'confirmed', paid: false }) && !rewardable({ status: 'confirmed', op: true }) && !rewardable(null));
await assert.rejects(b.check(9, 'nope'), (e) => e instanceof BoostlyError && e.code === 'not_found' && e.status === 404 && !e.retryable);

calls.length = 0;
const many = await b.checkMany(9, Array.from({ length: 65 }, (_, i) => String(i)));
assert.equal(many.confirmed_ids.length, 65);
assert.deepEqual(calls.map((c) => JSON.parse(c.init.body).task_ids.length), [30, 30, 5]);

assert.deepEqual(await b.gate(9), { access: true, fail_open: true, tasks: [] });
await assert.rejects(b.gate(9, { failOpen: false }), (e) => e.code === 'rate_limited' && e.retryAfter === 7 && e.retryable);
const down = new Boostly('k', { baseUrl: 'https://x', fetch: async () => { throw new TypeError('fetch failed'); } });
assert.equal((await down.gate(1)).fail_open, true);

const events = [];
for await (const e of b.iterEvents(0)) events.push(e.id);
assert.deepEqual(events, ['e1', 'e2']);

// Webhook signatures
const body = '{"sequence":1}';
const now = Math.floor(Date.now() / 1000);
const sign = (stamp, secret = 'whsec', raw = body) => 'sha256=' + createHmac('sha256', secret).update(`${stamp}.${raw}`).digest('hex');
assert.ok(verifyWebhook(body, { 'X-Boostly-Timestamp': String(now), 'X-Boostly-Signature': sign(now) }, 'whsec'));
assert.ok(verifyWebhook(Buffer.from(body), new Headers({ 'x-boostly-timestamp': String(now), 'x-boostly-signature': sign(now) }), 'whsec'));
assert.ok(!verifyWebhook(body + ' ', { 'X-Boostly-Timestamp': String(now), 'X-Boostly-Signature': sign(now) }, 'whsec'));
assert.ok(!verifyWebhook(body, { 'X-Boostly-Timestamp': String(now), 'X-Boostly-Signature': sign(now, 'other') }, 'whsec'));
assert.ok(!verifyWebhook(body, { 'X-Boostly-Timestamp': String(now - 900), 'X-Boostly-Signature': sign(now - 900) }, 'whsec'));
assert.ok(!verifyWebhook(body, { 'X-Boostly-Timestamp': '²', 'X-Boostly-Signature': 'x' }, 'whsec'));
const [stamp, signature, raw] = process.argv.slice(2);
if (stamp) assert.ok(verifyWebhook(raw, { 'X-Boostly-Timestamp': stamp, 'X-Boostly-Signature': signature }, 'whsec'), 'signature from Boostly sender');

assert.throws(() => new Boostly(''), TypeError);
console.log('boostly js sdk: ok');

 // Security regression checks: no real API calls.
 const rejectsCode = code => e => e instanceof BoostlyError && e.code === code;
 assert.throws(() => new Boostly('k', {baseUrl:'http://api.example'}));
 assert.throws(() => new Boostly('k', {baseUrl:'https://user:pass@api.example'}));
 let lastInit;
 const redirect = new Boostly('k', {fetch: async (url, init) => { lastInit=init; return new Response(null,{status:302,headers:{Location:'https://other.example'}}); }});
 await assert.rejects(redirect.stats(), rejectsCode('unexpected_redirect'));
 assert.equal(lastInit.redirect, 'error');
 const invalid = new Boostly('k', {fetch: async () => new Response('<html>',{status:200})});
 await assert.rejects(invalid.stats(), rejectsCode('invalid_json'));
 const invalidGate = await invalid.gate(1);
 assert.equal(invalidGate.fail_open,true);
 const bodyFailure = new Boostly('k', {fetch: async () => ({status:200,ok:true,headers:new Headers(),text:async()=>{throw new Error('secret');}})});
 await assert.rejects(bodyFailure.stats(), rejectsCode('network_error'));
 assert.equal(verifyWebhook(null, {'X-Boostly-Timestamp':String(now),'X-Boostly-Signature':sign(now)}, 'whsec'),false);
 assert.equal(verifyWebhook(body, {'X-Boostly-Timestamp':String(now),'X-Boostly-Signature':sign(now)}, 'whsec',{now:NaN}),false);
 assert.equal(rewardable({payload:{event:'task.confirmed',paid:true,op:false}}),true);
 assert.equal(rewardable({payload:{event:'task.confirmed',paid:false}}),false);
 assert.throws(()=>b.check(9,'..'));
 console.log('security regression checks: ok');
