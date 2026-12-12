import Boostly, { BoostlyFactory, BoostlyAdvertiser, BoostlyError, rewardable, parseWebhook, usdToMinor, formatUsd } from 'boostly-sdk';
async function smoke() {
  const b = new Boostly('platform');
  const tasks = await b.tasks(123, { languageCode: 'en', kind: 'channel' });
  if (tasks.tasks[0]) rewardable(await b.check(123, tasks.tasks[0].id));
  for await (const event of b.iterEvents()) rewardable(event);
  const a = new BoostlyAdvertiser('personal');
  formatUsd((await a.balance()).available_minor);
  await a.createCampaign({price_minor:usdToMinor('0.01'), draft:true, channel_ref:'@channel'});
  await a.transfer(123, usdToMinor('1'), {idempotencyKey:'test-key-123'});
  const f = new BoostlyFactory('factory');
  await f.connect('mock-token',{consent:true,max_tasks:5});
  for await (const bot of f.iterBots()) void bot;
  parseWebhook('{}', {}, 'secret');
  const error = new BoostlyError('test', 400);
  void error.idempotencyKey;
  // @ts-expect-error USD must be a string
  usdToMinor(0.1);
  // @ts-expect-error consent is mandatory
  f.connect('mock-token');
  // @ts-expect-error invalid campaign state
  a.setCampaignState('id','invalid');
}
void smoke;
