// Run: node test.mjs [timestamp signature body]  (tests/test_sdk.py passes a signature made by Boostly's own sender)
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { Boostly, BoostlyFactory, BoostlyAdvertiser, BoostlyError, rewardable, verifyWebhook, parseWebhook, usdToMinor, minorToUsd, formatUsd } from './boostly.mjs';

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

const recorded = [];
const recorder = async (url, init) => {
  const request = {path:new URL(url).pathname, query:Object.fromEntries(new URL(url).searchParams), method:init.method, headers:init.headers, body:init.body ? JSON.parse(init.body):undefined};
  recorded.push(request);
  if (request.method === 'DELETE' && request.path === '/factory/key') return new Response(null,{status:204});
  if (request.path === '/v1/factory/bots' && request.method === 'GET') return json(200,{bots:[{bot_id:1}],total:1});
  if (request.path === '/v1/gate/check' || request.path === '/v1/gate') return json(200,{access:true,tasks:[]});
  if (request.path === '/v1/tasks') return json(200,{tasks:[]});
  if (request.path === '/v1/tasks/check') return json(200,{results:[{id:'t1',status:'confirmed',paid:true}],confirmed_ids:['t1']});
  if (request.path === '/v1/tasks/t1/check') return json(200,{id:'t1',status:'confirmed',paid:true});
  if (request.path === '/v1/events') return json(200,[]);
  if (request.path === '/v1/webhook/history') return json(200,{items:[]});
  if (request.path === '/balance') return json(200,{available_minor:12345,currency:'USD'});
  if (request.path === '/balance/transfers') return json(200,{journal_id:1,amount_minor:request.body.amount_minor});
  if (request.path === '/campaigns' && request.method === 'POST') return json(201,{id:'c1',status:'draft'});
  if (request.path === '/campaigns/c1/fund') return json(200,{budget_minor:20000,spent_minor:0,status:'active'});
  return json(200,{status:'ok'});
};
const ad = new BoostlyAdvertiser('personal-key',{fetch:recorder});
const pid = 'a'.repeat(32);
const key = 'operation-test-1234';
const matrix = [
  ['GET','/balance',()=>ad.balance()],
  ['GET','/history',()=>ad.history()],
  ['GET','/balance/transfer-recipient',()=>ad.transferRecipient('@alice'),undefined,{recipient:'@alice'}],
  ['POST','/balance/transfers',()=>ad.transfer(42,12345,{idempotencyKey:key}),{recipient_telegram_id:42,amount_minor:12345},undefined,key],
  ['GET','/campaigns/meta',()=>ad.campaignsMeta()],
  ['GET','/campaigns',()=>ad.campaigns()],
  ['GET','/campaigns/c1',()=>ad.campaign('c1')],
  ['POST','/campaigns',()=>ad.createCampaign({kind:'channel',price_minor:100,budget_minor:20000,limit_total:200,channel_ref:'@channel',idempotencyKey:key}),{kind:'channel',price_minor:100,budget_minor:20000,limit_total:200,channel_ref:'@channel'},undefined,key],
  ['PATCH','/campaigns/c1',()=>ad.editCampaign('c1',{price_minor:100,budget_minor:20000,limit_total:200}),{price:100,budget:20000,limit_total:200}],
  ['DELETE','/campaigns/c1',()=>ad.deleteCampaign('c1')],
  ['POST','/campaigns/c1/bots',()=>ad.setCampaignBots('c1',[pid]),{only_platforms:[pid]}],
  ['POST','/campaigns/c1/spread',()=>ad.spreadCampaign('c1',7),{days:7}],
  ['POST','/campaigns/c1/fund',()=>ad.fundCampaign('c1',100,{idempotencyKey:key}),{amount_minor:100},undefined,key],
  ['POST','/campaigns/c1/link',()=>ad.setCampaignLink('c1','https://t.me/example'),{link:'https://t.me/example'}],
  ['POST','/campaigns/c1/state',()=>ad.setCampaignState('c1','closed'),{status:'closed'}],
  ['GET','/catalog',()=>ad.catalog()],
  ['POST','/catalog/cart',()=>ad.setCatalogCart([pid]),{platforms:[pid]}],
  ['GET','/factory/key',()=>ad.factoryKeyStatus()],
  ['POST','/factory/key',()=>ad.issueFactoryKey()],
  ['DELETE','/factory/key',()=>ad.revokeFactoryKey()]
];
for (const [method,path,call,body,query,idem] of matrix) {
  const n=recorded.length;
  await call();
  assert.equal(recorded.length,n+1);
  const last=recorded.at(-1);
  assert.equal(last.method,method);
  assert.equal(last.path,path);
  assert.equal(last.headers.Authorization,'Bearer personal-key');
  assert.deepEqual(last.body,body);
  assert.deepEqual(last.query,query||{});
  assert.equal(last.headers['Idempotency-Key'],idem);
}
let attempts=0;
const uncertain=new BoostlyAdvertiser('personal-key',{fetch:async()=>{attempts++;throw new Error('timeout');}});
for (const call of [()=>uncertain.transfer(42,100),()=>uncertain.fundCampaign('c1',100),()=>uncertain.createCampaign({price_minor:100,channel_ref:'@channel',draft:true})]) {
  const before=attempts;
  await assert.rejects(call(),e=>e.code==='network_error' && /^sdk-/.test(e.idempotencyKey) && !e.retryable);
  assert.equal(attempts,before+1);
}
const before=recorded.length;
for(const bad of [0,-1,0.1,NaN,Infinity,1e12+1,'100',true]) assert.throws(()=>ad.transfer(42,bad));
assert.throws(()=>ad.createCampaign({price_minor:100}));
assert.throws(()=>ad.editCampaign('c1',{}));
assert.throws(()=>ad.setCampaignState('c1','invalid'));
assert.throws(()=>ad.fundCampaign('..',100));
assert.throws(()=>ad.setCatalogCart([]));
assert.throws(()=>ad.transfer(42,100,{idempotencyKey:'short'}));
assert.equal(recorded.length,before);
assert.equal(usdToMinor('1.2345'),12345);
assert.equal(usdToMinor('0.0001'),1);
assert.equal(usdToMinor('-0.05'),-500);
assert.equal(minorToUsd(12345),'1.2345');
assert.equal(formatUsd(-500),'-$0.05');
assert.equal(formatUsd(10000),'$1.00');
assert.throws(()=>usdToMinor(0.1));
assert.throws(()=>usdToMinor('0.00001'));
const eventBody=JSON.stringify({sequence:1,id:'event-1',payload:{event:'task.confirmed',paid:true}});
const signedHeaders={'X-Boostly-Timestamp':String(now),'X-Boostly-Signature':sign(now,'whsec',eventBody)};
assert.equal(parseWebhook(eventBody,signedHeaders,'whsec',{now}).id,'event-1');
assert.throws(()=>parseWebhook(eventBody+' ',signedHeaders,'whsec',{now}),rejectsCode('invalid_signature'));
const factory=new BoostlyFactory('factory-key',{fetch:recorder});
assert.throws(()=>factory.connect('123456:example-token-placeholder'));
await factory.connect('123456:example-token-placeholder',{consent:true,max_tasks:5});
assert.equal(recorded.at(-1).body.consent,true);
assert.equal(recorded.at(-1).headers.Authorization,'Bearer factory-key');
const bots=[];
for await(const bot of factory.iterBots()) bots.push(bot);
assert.equal(bots.length,1);
console.log('advertiser: 20 routes verified; money, webhooks and factory checks: ok');

const platform=new Boostly('platform-key',{fetch:recorder});
assert.throws(()=>platform.tasks(1,{limit:0}));
assert.throws(()=>platform.tasks(1,{kind:'other'}));
assert.throws(()=>platform.tasks(1,{exclude:'not-array'}));
assert.throws(()=>platform.tasks(1,{isPremium:'false'}));
assert.throws(()=>platform.events(-1));
assert.throws(()=>platform.setWebhook('http://example.com/hook'));
assert.throws(()=>factory.bots({limit:101}));
assert.throws(()=>factory.setBotSource(1,'..',true));
assert.throws(()=>factory.setBotSource(1,'test','false'));
assert.throws(()=>factory.update(1,{max_tasks:31}));
assert.throws(()=>factory.update(1,{}));
const oldFactory=process.env.BOOSTLY_FACTORY_KEY,oldPlatform=process.env.BOOSTLY_API_KEY;
try {
  delete process.env.BOOSTLY_FACTORY_KEY;
  process.env.BOOSTLY_API_KEY='platform-only';
  assert.throws(()=>new BoostlyFactory());
} finally {
  if(oldFactory===undefined) delete process.env.BOOSTLY_FACTORY_KEY; else process.env.BOOSTLY_FACTORY_KEY=oldFactory;
  if(oldPlatform===undefined) delete process.env.BOOSTLY_API_KEY; else process.env.BOOSTLY_API_KEY=oldPlatform;
}
const weird=new Boostly('platform-key',{fetch:async()=>json(200,{access:'false'})});
assert.equal((await weird.gate(1)).fail_open,true);
await assert.rejects(weird.gate(1,{failOpen:false}),rejectsCode('unexpected_response'));
const shape=new Boostly('platform-key',{fetch:async()=>json(200,{})});
await assert.rejects(shape.check(1,'t'),rejectsCode('unexpected_response'));
const stuck=new Boostly('platform-key',{fetch:async()=>json(200,[{id:'e',sequence:0,payload:{event:'task.confirmed'}}])});
await assert.rejects(async()=>{for await(const event of stuck.iterEvents()) void event;},rejectsCode('invalid_event_cursor'));
const large=new Boostly('platform-key',{fetch:async()=>new Response('{}',{headers:{'Content-Length':String(8*1024*1024+1)}})});
await assert.rejects(large.stats(),rejectsCode('response_too_large'));
assert.equal(rewardable({status:'confirmed',paid:'false'}),false);
assert.equal(rewardable({status:'confirmed',op:0}),false);
console.log('platform and factory validation: ok');

const remaining = [
  ['GET','/v1/tasks',()=>platform.tasks(42),undefined,{telegram_user_id:'42'}],
  ['POST','/v1/tasks/t1/check',()=>platform.check(42,'t1'),{telegram_user_id:42}],
  ['POST','/v1/tasks/check',()=>platform.checkMany(42,['t1']),{telegram_user_id:42,task_ids:['t1']}],
  ['GET','/v1/gate',()=>platform.gate(42),undefined,{telegram_user_id:'42'}],
  ['POST','/v1/gate/check',()=>platform.gateCheck(42),{telegram_user_id:42}],
  ['POST','/v1/ads/show',()=>platform.showAd(42,{isPremium:false}),{telegram_user_id:42,is_premium:false}],
  ['GET','/v1/events',()=>platform.events(5),undefined,{after_sequence:'5'}],
  ['PUT','/v1/webhook',()=>platform.setWebhook('https://example.com/webhook'),{url:'https://example.com/webhook'}],
  ['GET','/v1/webhook',()=>platform.webhookStatus()],
  ['DELETE','/v1/webhook',()=>platform.deleteWebhook()],
  ['POST','/v1/webhook/test',()=>platform.testWebhook()],
  ['POST','/v1/sandbox/run',()=>platform.sandboxRun({sendWebhook:true}),undefined,{send_webhook:'true'}],
  ['GET','/v1/webhook/history',()=>platform.webhookHistory()],
  ['POST','/v1/webhook/replay/5',()=>platform.webhookReplay(5)],
  ['GET','/v1/self-test',()=>platform.selfTest()],
  ['GET','/v1/factory/child/stats',()=>platform.stats()],
  ['GET','/v1/factory/bots',()=>factory.bots({offset:1,limit:10,status:'active'}),undefined,{offset:'1',limit:'10',status:'active'}],
  ['POST','/v1/factory/bots',()=>factory.connect('mock-token',{consent:true,max_tasks:5}),{max_tasks:5,bot_token:'mock-token',consent:true}],
  ['GET','/v1/factory/bots/42',()=>factory.bot(42)],
  ['PATCH','/v1/factory/bots/42',()=>factory.update(42,{is_active:false}),{is_active:false}],
  ['GET','/v1/factory/bots/42/sources',()=>factory.botSources(42)],
  ['PATCH','/v1/factory/bots/42/sources/example',()=>factory.setBotSource(42,'example',false),{enabled:false}],
  ['GET','/v1/factory/bots/42/stats',()=>factory.botStats(42)],
  ['GET','/v1/factory/bots/42/self-test',()=>factory.botSelfTest(42)],
  ['POST','/v1/factory/bots/42/api-key',()=>factory.rotateKey(42)]
];
for (const [method,path,call,body,query] of remaining) {
  const count=recorded.length;
  await call();
  assert.equal(recorded.length,count+1);
  const last=recorded.at(-1);
  assert.equal(last.method,method);
  assert.equal(last.path,path);
  assert.deepEqual(last.body,body);
  assert.deepEqual(last.query,query||{});
  assert.equal(last.headers.Authorization,path.startsWith('/v1/factory/bots')?'Bearer factory-key':'Bearer platform-key');
}
assert.equal(matrix.length+remaining.length,45);
console.log('all 45 documented API routes: mock request checks passed');

const longIds = Array.from({length:50},(_,i)=>String(i).padStart(2,'0')+'x'.repeat(250));
await platform.tasks(1,{exclude:longIds});
assert.deepEqual(recorded.at(-1).query.exclude.split(','),longIds.slice(0,7));
assert.throws(()=>platform.webhookReplay(0));
assert.throws(()=>platform.sandboxRun({sendWebhook:'true'}));

const malformed = value => new BoostlyAdvertiser('test-key',{fetch:async()=>json(200,value)});
await assert.rejects(malformed({available_minor:'100'}).balance(),rejectsCode('unexpected_response'));
await assert.rejects(malformed({journal_id:1,amount_minor:101}).transfer(42,100,{idempotencyKey:key}),e=>e.code==='unexpected_response'&&e.idempotencyKey===key&&!e.retryable);
await assert.rejects(malformed({status:'ok'}).createCampaign({price_minor:100,channel_ref:'@channel',draft:true,idempotencyKey:key}),e=>e.code==='unexpected_response'&&e.idempotencyKey===key&&!e.retryable);
await assert.rejects(malformed({budget_minor:100.1,spent_minor:0,status:'active'}).fundCampaign('c1',100,{idempotencyKey:key}),e=>e.code==='unexpected_response'&&e.idempotencyKey===key&&!e.retryable);
const ambiguous = new BoostlyFactory('factory-key',{fetch:async()=>{throw new Error('network failure');}});
await assert.rejects(ambiguous.rotateKey(1),e=>e.code==='network_error'&&!e.retryable);
console.log('financial response validation and mutation error policy: ok');
