// Boostly platform API client for Node.js 18+ (grammY, Telegraf, node-telegram-bot-api). No dependencies.
//
//   import { Boostly } from 'boostly-sdk';
//   const b = new Boostly(process.env.BOOSTLY_KEY);
//   const page = await b.tasks(ctx.from.id, { languageCode: ctx.from.language_code });
//   const result = await b.check(ctx.from.id, taskId);
//   if (Boostly.rewardable(result)) await giveRewardOnce(ctx.from.id, result.id);
import { createHmac, timingSafeEqual, randomUUID } from 'node:crypto';

export const DEFAULT_BASE_URL = 'https://www.boostlyofficial.online';
const MAX_BATCH = 30;            // POST /v1/tasks/check takes up to 30 task ids
const WEBHOOK_TOLERANCE = 300;   // seconds

/** A refused request: `code` is Boostly's error code, `status` the HTTP status. `retryable`: try again later. */
export class BoostlyError extends Error {
  constructor(code, status = null, { retryAfter = null, retryable = false } = {}) {
    super(status ? `${code} (HTTP ${status})` : code);
    this.name = 'BoostlyError';
    Object.assign(this, { code, status, retryAfter, retryable });
  }
}

/** Confirmed, paid and not part of the mandatory subscription: the user may get a reward (once per task id). */
export function rewardable(result) {
  const value = result?.payload ?? result;
  return !!value && (value.status ?? (value.event === 'task.confirmed' ? 'confirmed' : null)) === 'confirmed' && (value.paid == null || value.paid === true) && (value.op == null || value.op === false);
}

/** Check X-Boostly-Signature: HMAC-SHA256 of "timestamp.body" with webhook_secret. `body` = the raw request body. */
export function verifyWebhook(body, headers, secret, { now = Date.now() / 1000, tolerance = WEBHOOK_TOLERANCE } = {}) {
  const get = (name) => {
    if (headers && typeof headers.get === 'function') return headers.get(name) || '';
    const key = Object.keys(headers || {}).find((k) => k.toLowerCase() === name);
    const value = key ? headers[key] : '';
    return Array.isArray(value) ? value[0] || '' : String(value || '');
  };
  const stamp = get('x-boostly-timestamp');
  const given = get('x-boostly-signature');
  if (!/^[0-9]{1,12}$/.test(stamp) || typeof secret !== 'string' || !secret || !Number.isFinite(now) || !Number.isFinite(tolerance) || tolerance < 0 || Math.abs(now - Number(stamp)) > tolerance) return false;
  if (typeof body !== 'string' && !(body instanceof Uint8Array)) return false;
  const raw = Buffer.from(body);
  const expected = 'sha256=' + createHmac('sha256', secret).update(stamp + '.').update(raw).digest('hex');
  const a = Buffer.from(expected), b = Buffer.from(given);
  return a.length === b.length && timingSafeEqual(a, b);
}

function pathId(value) {
  if (typeof value !== 'string' && !Number.isSafeInteger(value)) throw new TypeError('Invalid id');
  const id = String(value);
  if (!id || id.length > 256 || id === '.' || id === '..' || /[\\/\\\\\x00-\x1f\x7f]/.test(id)) throw new TypeError('Invalid id');
  return encodeURIComponent(id);
}
function positiveId(value) {
  if (!Number.isSafeInteger(value) || value <= 0) throw new TypeError('Expected positive integer id');
  return value;
}
function profile(userId, { languageCode, firstName, username, isPremium } = {}) {
  const params = { telegram_user_id: String(positiveId(userId)) };
  if (languageCode != null) params.language_code = str(languageCode,'languageCode',0,16);
  if (firstName != null) params.first_name = str(firstName,'firstName',0,128);
  if (username != null) params.username = str(username,'username',0,64);
  if (isPremium != null) params.is_premium = bool(isPremium,'isPremium') ? 'true' : 'false';
  return params;
}

class BoostlyClient {

  /** @param {string} apiKey platform key from the Boostly bot. Options: baseUrl, timeoutMs (10 s), fetch. */
  constructor(apiKey, { baseUrl = process.env.BOOSTLY_BASE_URL || DEFAULT_BASE_URL, timeoutMs, fetch: fetchImpl = globalThis.fetch } = {}) {
    if (typeof apiKey !== 'string' || !apiKey.trim() || /[\r\n]/.test(apiKey)) throw new TypeError('apiKey is required');
    const parsed = new URL(baseUrl);
    if ((parsed.protocol !== 'https:' && !(parsed.protocol === 'http:' && ['localhost','127.0.0.1','[::1]'].includes(parsed.hostname))) || parsed.username || parsed.password || parsed.search || parsed.hash) throw new TypeError('baseUrl must use HTTPS without credentials, query or fragment');
    this.defaultTimeout = timeoutMs === undefined;
    timeoutMs ??= 10000;
    if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 600000 || typeof fetchImpl !== 'function') throw new TypeError('Invalid timeout or fetch');
    this.baseUrl = parsed.href.replace(/\/+$/, '');
    Object.defineProperty(this, 'apiKey', {value: apiKey, enumerable: false});
    this.timeoutMs = timeoutMs;
    this.fetch = fetchImpl;
  }

  async request(method, path, { params, body, headers, idempotencyKey, emptyOk = false, validate } = {}) {
    const url = new URL(this.baseUrl + path);
    if (!path.startsWith('/') || url.origin !== new URL(this.baseUrl).origin) throw new TypeError('Invalid API path');
    for (const [k, v] of Object.entries(params || {})) url.searchParams.set(k, v);
    const failure = (code, status, extra = {}) => {
      const error = new BoostlyError(code, status, extra);
      if (idempotencyKey) error.idempotencyKey = idempotencyKey;
      return error;
    };
    let response, raw;
    try {
      response = await this.fetch(url, {
        method, redirect: 'error',
        headers: { ...(headers || {}), Authorization: 'Bearer ' + this.apiKey, Accept: 'application/json',
          'User-Agent': 'boostly-js/1.1', ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
          ...(idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {}) },
        body: body !== undefined ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(this.defaultTimeout && method === 'POST' && path.startsWith('/v1/tasks/') ? 15000 : this.timeoutMs),
      });
      if (response.status >= 300 && response.status < 400) throw failure('unexpected_redirect', response.status);
      const max = 8 * 1024 * 1024;
      if (Number(response.headers.get('Content-Length')) > max) throw failure('response_too_large', response.status);
      if (response.body?.getReader) {
        const reader = response.body.getReader();
        const chunks = [];
        let size = 0;
        try {
          for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            size += value.byteLength;
            if (size > max) { await reader.cancel(); throw failure('response_too_large', response.status); }
            chunks.push(Buffer.from(value));
          }
        } finally { reader.releaseLock(); }
        raw = Buffer.concat(chunks).toString('utf8');
      } else {
        raw = await response.text();
        if (Buffer.byteLength(raw) > max) throw failure('response_too_large', response.status);
      }
    } catch (error) {
      if (error instanceof BoostlyError) throw error;
      throw failure('network_error', null, { retryable: method === 'GET' && !idempotencyKey });
    }
    let data = null;
    try { data = raw.trim() ? JSON.parse(raw) : null; }
    catch { if (response.ok) throw failure('invalid_json', response.status); }
    if (response.ok) {
      if (data === null && emptyOk) return null;
      if (data === null || typeof data !== 'object') throw failure('unexpected_response', response.status);
      if (validate && !validate(data)) throw failure('unexpected_response', response.status);
      return data;
    }
    const retryAfter = Number(response.headers.get('Retry-After')) || null;
    const candidate = data?.error?.code;
    const code = typeof candidate === 'string' && /^[a-z][a-z0-9_]{0,63}$/.test(candidate) && !candidate.includes(this.apiKey) ? candidate : `http_${response.status}`;
    throw failure(code, response.status, { retryAfter, retryable: method === 'GET' && !idempotencyKey && (response.status === 429 || response.status >= 500) });
  }

}

export class Boostly extends BoostlyClient {
  static rewardable = rewardable;
  static verifyWebhook = verifyWebhook;
  constructor(apiKey = process.env.BOOSTLY_API_KEY, options = {}) { super(apiKey, options); }

  /** Tasks for one user. Button text: task.title, link: task.url exactly as given.
   *  Options: languageCode, firstName, username, isPremium, limit, kind, exclude (array), initData, gender, age. */
  tasks(userId, opts = {}) {
    const params = profile(userId, opts);
    if (opts.limit != null) params.limit = String(integer(opts.limit,'limit',1,30));
    if (opts.kind != null) params.kind = choice(opts.kind,['channel','bot','link'],'kind');
    if (opts.exclude != null) {
      if (!Array.isArray(opts.exclude)) throw new TypeError('Expected array of excluded task ids');
      const ids = [...new Set(opts.exclude.map(id=>{pathId(id);return String(id);} ))].slice(0,50);
      const selected = [];
      let length = 0;
      for (const id of ids) {
        const size = id.length + (selected.length ? 1 : 0);
        if (length + size > 2000) break;
        selected.push(id);
        length += size;
      }
      if (selected.length) params.exclude = selected.join(',');
    }
    if (opts.gender != null) params.gender = choice(opts.gender,['male','female'],'gender');
    if (opts.age != null) {
      if ((typeof opts.age !== 'string' && !Number.isSafeInteger(opts.age)) || !/^(?:[1-9][0-9]?|c[1-6])$/.test(String(opts.age))) throw new TypeError('Invalid age');
      params.age = String(opts.age);
    }
    const headers = opts.initData != null ? {'X-Telegram-Init-Data':str(opts.initData,'initData',1,8192)} : undefined;
    return this.request('GET', '/v1/tasks', { params, headers }).then(page => {
      if (!Array.isArray(page.tasks)) throw new BoostlyError('unexpected_response');
      return page;
    });
  }

  /** The «Проверить» button for one task. Reward only when Boostly.rewardable(result). */
  check(userId, taskId) {
    return this.request('POST', `/v1/tasks/${pathId(taskId)}/check`, { body: { telegram_user_id: positiveId(userId) } }).then(validateCheck);
  }

  /** Check several tasks of one user (sent 30 at a time). confirmedIds are the rewardable ones. */
  async checkMany(userId, taskIds) {
    if (!Array.isArray(taskIds)) throw new TypeError('Expected task ids array');
    const ids = [...new Set(taskIds.map(id => { pathId(id); return String(id); }))];
    positiveId(userId);
    const out = { results: [], confirmed_ids: [], unavailable_ids: [], refresh_tasks: false };
    for (let i = 0; i < ids.length; i += MAX_BATCH) {
      const part = await this.request('POST', '/v1/tasks/check', { body: { telegram_user_id: positiveId(userId), task_ids: ids.slice(i, i + MAX_BATCH) } });
      if (!Array.isArray(part.results) || (part.confirmed_ids != null && !Array.isArray(part.confirmed_ids)) || (part.unavailable_ids != null && !Array.isArray(part.unavailable_ids))) throw new BoostlyError('unexpected_response');
      out.results.push(...part.results.map(validateCheck));
      out.confirmed_ids.push(...(part.confirmed_ids || []));
      out.unavailable_ids.push(...(part.unavailable_ids || []));
      out.refresh_tasks = out.refresh_tasks || Boolean(part.refresh_tasks);
    }
    return out;
  }

  /** Mandatory subscription. On a network error, limit or server error the user is let through
   *  ({access: true, fail_open: true}), as Boostly asks; pass {failOpen: false} to get the error instead. */
  async gate(userId, opts = {}) {
    try {
      return validateGate(await this.request('GET', '/v1/gate', { params: profile(userId, opts) }));
    } catch (error) {
      if (opts.failOpen !== false && error instanceof BoostlyError) return { access: true, fail_open: true, tasks: [] };
      throw error;
    }
  }

  gateCheck(userId) { return this.request('POST', '/v1/gate/check', { body: { telegram_user_id: positiveId(userId) } }).then(validateGate); }

  /** Up to 100 events after this sequence. Store the last processed sequence; deduplicate by event id. */
  events(afterSequence = 0) { return this.request('GET', '/v1/events', { params: { after_sequence: String(integer(afterSequence,'afterSequence',0,Number.MAX_SAFE_INTEGER)) } }).then(page => { if (!Array.isArray(page)) throw new BoostlyError('unexpected_response'); return page.map(validateEvent); }); }

  async *iterEvents(afterSequence = 0) {
    for (;;) {
      const page = await this.events(afterSequence);
      if (!page?.length) return;
      const next = page[page.length - 1].sequence;
      if (!Number.isSafeInteger(next) || next <= afterSequence) throw new BoostlyError('invalid_event_cursor');
      yield* page;
      afterSequence = next;
    }
  }

  /** Keep the returned webhook_secret for verifyWebhook (a new one each call). */
  setWebhook(url) { str(url,'url',12,500); const parsed = new URL(url); if (parsed.protocol !== 'https:' || parsed.username || parsed.password) throw new TypeError('Webhook requires HTTPS without credentials'); return this.request('PUT', '/v1/webhook', { body: { url } }); }
  webhookStatus() { return this.request('GET', '/v1/webhook'); }
  deleteWebhook() { return this.request('DELETE', '/v1/webhook'); }
  testWebhook() { return this.request('POST', '/v1/webhook/test'); }

  showAd(userId, { languageCode, isPremium } = {}) {
    const body = { telegram_user_id: positiveId(userId) };
    if (languageCode != null) body.language_code = str(languageCode,'languageCode',0,16);
    if (isPremium != null) body.is_premium = bool(isPremium,'isPremium');
    return this.request('POST', '/v1/ads/show', { body });
  }

  sandboxRun({sendWebhook = false} = {}) {
    return this.request('POST','/v1/sandbox/run',{params:{send_webhook:String(bool(sendWebhook,'sendWebhook'))}});
  }
  webhookHistory() { return this.request('GET','/v1/webhook/history').then(data=>{if(!Array.isArray(data.items))throw new BoostlyError('unexpected_response');return data.items;}); }
  webhookReplay(sequence) { return this.request('POST','/v1/webhook/replay/'+integer(sequence,'sequence',1,Number.MAX_SAFE_INTEGER)); }
  selfTest() { return this.request('GET', '/v1/self-test'); }

  /** Earnings, holds and completed tasks of this bot. */
  stats() { return this.request('GET', '/v1/factory/child/stats'); }
}

function bool(value,name) { if(typeof value !== 'boolean') throw new TypeError('Invalid '+name); return value; }
function validateCheck(value) {
  if (!value || typeof value.id !== 'string' || typeof value.status !== 'string' || (value.paid != null && typeof value.paid !== 'boolean') || (value.op != null && typeof value.op !== 'boolean')) throw new BoostlyError('unexpected_response');
  return value;
}
function validateGate(value) {
  if (!value || typeof value.access !== 'boolean' || (value.tasks != null && !Array.isArray(value.tasks))) throw new BoostlyError('unexpected_response');
  return {...value,tasks:value.tasks??[]};
}
function validateEvent(value) {
  if (!value || !Number.isSafeInteger(value.sequence) || typeof value.id !== 'string' || !value.payload || typeof value.payload !== 'object' || Array.isArray(value.payload)) throw new BoostlyError('unexpected_response');
  return value;
}
function factorySettings(settings = {}, allowActive = false) {
  const ranges = {max_tasks:[1,30], refresh_seconds:[60,604800], op_tasks:[1,10], min_price:[0,100000000]};
  const booleans = ['only_channels','op_enabled','direct_task_links','smart_order',...(allowActive?['is_active']:[])];
  const body = {};
  for (const [k,v] of Object.entries(settings)) {
    if (v == null) continue;
    if (Object.hasOwn(ranges,k)) body[k]=integer(v,k,...ranges[k]);
    else if (booleans.includes(k)) body[k]=bool(v,k);
    else if (['excluded_topics','excluded_offers'].includes(k)) {
      if (!Array.isArray(v) || v.length>100 || v.some(x=>typeof x!=='string')) throw new TypeError('Invalid '+k);
      body[k]=v;
    } else throw new TypeError('Unknown factory setting');
  }
  return body;
}

/** The bot factory (/v1/factory): many bots, one factory key from the Boostly bot («Для разработчика»).
 *  Settings: max_tasks, refresh_seconds, only_channels, op_tasks, op_enabled. */
export class BoostlyFactory extends Boostly {
  constructor(apiKey = process.env.BOOSTLY_FACTORY_KEY, options = {}) { super(apiKey ?? '', options); }
  bots({ offset = 0, limit = 20, status, activity } = {}) {
    const params = { offset: String(integer(offset,'offset',0,Number.MAX_SAFE_INTEGER)), limit: String(integer(limit,'limit',1,100)) };
    if (status != null) params.status = choice(status,['pending','active','disabled','rejected'],'status');
    if (activity != null) params.activity = choice(activity,['online','idle','no_requests'],'activity');
    return this.request('GET', '/v1/factory/bots', { params });
  }
  async *iterBots(options = {}) {
    let offset = options.offset ?? 0;
    for (;;) {
      const page = await this.bots({...options, offset});
      if (!Array.isArray(page.bots) || !Number.isSafeInteger(page.total)) throw new BoostlyError('unexpected_response');
      if (!page.bots.length) return;
      yield* page.bots;
      offset += page.bots.length;
      if (offset >= page.total) return;
    }
  }
  /** Connect a bot by its BotFather token (or update the token). A new bot comes back with its api_key. */
  connect(botToken, {consent, ...settings} = {}) {
    if (consent !== true) throw new TypeError('Explicit consent: true is required');
    if (typeof botToken !== 'string' || botToken.length < 1 || botToken.length > 256 || /\s/.test(botToken)) throw new TypeError('Invalid bot token');
    return this.request('POST', '/v1/factory/bots', { body: { ...factorySettings(settings), bot_token: botToken, consent: true } });
  }
  bot(botId) { return this.request('GET', `/v1/factory/bots/${positiveId(botId)}`); }
  /** Change settings, or pause ({ is_active: false }) and resume the tasks of one bot. */
  update(botId, settings = {}) { const body=factorySettings(settings,true); if (!Object.keys(body).length) throw new TypeError('No changes supplied'); return this.request('PATCH', `/v1/factory/bots/${positiveId(botId)}`, { body }); }
  botStats(botId) { return this.request('GET', `/v1/factory/bots/${positiveId(botId)}/stats`); }
  botSelfTest(botId) { return this.request('GET', `/v1/factory/bots/${positiveId(botId)}/self-test`); }
  /** A new api_key for one bot; the old one stops working at once. */
  botSources(botId) { return this.request('GET', `/v1/factory/bots/${positiveId(botId)}/sources`); }
  setBotSource(botId, provider, enabled) { if (typeof provider !== 'string' || !/^[a-z][a-z0-9_]{0,31}$/.test(provider)) throw new TypeError('Invalid provider'); return this.request('PATCH', `/v1/factory/bots/${positiveId(botId)}/sources/${provider}`, { body: { enabled: bool(enabled,'enabled') } }); }
  rotateKey(botId) { return this.request('POST', `/v1/factory/bots/${positiveId(botId)}/api-key`); }
}


export function parseWebhook(body, headers, secret, options) {
  if (!verifyWebhook(body, headers, secret, options)) throw new BoostlyError('invalid_signature');
  let event;
  try { event = JSON.parse(Buffer.from(body).toString('utf8')); }
  catch { throw new BoostlyError('invalid_payload'); }
  if (!event || !Number.isSafeInteger(event.sequence) || typeof event.id !== 'string' || !event.payload || typeof event.payload !== 'object' || Array.isArray(event.payload)) throw new BoostlyError('invalid_payload');
  return event;
}

export const MINOR_PER_USD = 10000;
export const MAX_AMOUNT_MINOR = 1000000000000;
function integer(value, name, min, max) {
  if (!Number.isSafeInteger(value) || value < min || value > max) throw new RangeError(name + ' must be a safe integer in range');
  return value;
}
function amount(value) { return integer(value, 'amount_minor', 1, MAX_AMOUNT_MINOR); }
export function usdToMinor(value) {
  if (typeof value !== 'string') throw new TypeError('USD amount must be a decimal string');
  const match = /^([+-]?)(\d{1,20})(?:\.(\d{1,4}))?$/.exec(value.trim());
  if (!match) throw new RangeError('USD amount must have at most four decimal places');
  const result = BigInt(match[2]) * 10000n + BigInt((match[3] || '').padEnd(4, '0'));
  if (result > BigInt(Number.MAX_SAFE_INTEGER)) throw new RangeError('Amount exceeds safe integer range');
  return (match[1] === '-' ? -1 : 1) * Number(result) || 0;
}
export function minorToUsd(value) {
  if (!Number.isSafeInteger(value)) throw new TypeError('Expected integer minor units');
  const n = BigInt(Math.abs(value));
  return (value < 0 ? '-' : '') + String(n / 10000n) + '.' + String(n % 10000n).padStart(4, '0');
}
export function formatUsd(value) {
  const raw = minorToUsd(value);
  const [whole, fraction] = raw.replace('-', '').split('.');
  return (value < 0 ? '-' : '') + '$' + whole + '.' + fraction.replace(/0+$/, '').padEnd(2, '0');
}
function moneyKey(key = 'sdk-' + randomUUID()) {
  if (typeof key !== 'string' || !/^[\x20-\x7e]{8,128}$/.test(key) || key.trim() !== key) throw new TypeError('Invalid idempotency key');
  return key;
}
function choice(value, options, name) {
  if (!options.includes(value)) throw new TypeError('Invalid ' + name);
  return value;
}
function str(value, name, min, max) {
  if (typeof value !== 'string' || value.length < min || value.length > max) throw new TypeError('Invalid ' + name);
  return value;
}
function platforms(values, min = 0) {
  if (!Array.isArray(values) || values.length < min || values.length > 100 || values.some(v => typeof v !== 'string' || !/^[0-9a-f]{32}$/.test(v))) throw new TypeError('Expected catalog platform ids');
  return values;
}
function campaignPath(id) { return '/campaigns/' + pathId(id); }

/** Advertiser API: personal account key; never put this key in a browser. */
export class BoostlyAdvertiser extends BoostlyClient {
  constructor(apiKey = process.env.BOOSTLY_ADVERTISER_KEY, options = {}) { super(apiKey, options); }
  balance() { return this.request('GET', '/balance', {validate: v => !Array.isArray(v) && Number.isSafeInteger(v.available_minor) && ['bonus_minor','campaign_reserved_minor','withdrawal_reserved_minor','held_minor','debt_minor'].every(k=>v[k] == null || Number.isSafeInteger(v[k]))}); }
  history() { return this.request('GET', '/history'); }
  transferRecipient(recipient) {
    if (typeof recipient === 'number') recipient = String(positiveId(recipient));
    if (typeof recipient !== 'string' || !/^(?:[0-9]{1,16}|@?[A-Za-z][A-Za-z0-9_]{2,31})$/.test(recipient.trim())) throw new TypeError('Invalid recipient');
    return this.request('GET', '/balance/transfer-recipient', {params: {recipient: recipient.trim()}});
  }
  transfer(recipientTelegramId, amountMinor, {idempotencyKey} = {}) {
    return this.request('POST', '/balance/transfers', {body: {recipient_telegram_id: positiveId(recipientTelegramId), amount_minor: amount(amountMinor)}, idempotencyKey: moneyKey(idempotencyKey), validate: v => Number.isSafeInteger(v.journal_id) && v.journal_id > 0 && v.amount_minor === amountMinor});
  }
  campaignsMeta() { return this.request('GET', '/campaigns/meta'); }
  campaigns() { return this.request('GET', '/campaigns'); }
  campaign(id) { return this.request('GET', campaignPath(id)); }
  createCampaign({kind='channel', price_minor, budget_minor, limit_total, draft=false, title, topic, channel_ref, channel_id, link, bot_token, bot_link, audience, only_platforms, idempotencyKey} = {}) {
    const body = {kind: choice(kind,['channel','bot','link','folder'],'kind'),price_minor:amount(price_minor)};
    if (typeof draft !== 'boolean') throw new TypeError('Invalid draft');
    if (!draft && (budget_minor == null || limit_total == null)) throw new TypeError('Budget and limit required');
    if (draft) body.draft = true;
    if (budget_minor != null) body.budget_minor = amount(budget_minor);
    if (limit_total != null) body.limit_total = integer(limit_total,'limit_total',1,10000000);
    if (title != null) body.title = str(title,'title',1,120);
    if (topic != null) body.topic = str(topic,'topic',0,60);
    if (audience != null) body.audience = choice(audience,['all','premium','ru'],'audience');
    if (kind === 'channel' || kind === 'folder') {
      if ((channel_ref == null) === (channel_id == null)) throw new TypeError('Exactly one channel reference or id required');
      if (channel_ref != null) body.channel_ref = str(channel_ref,'channel_ref',4,160);
      if (channel_id != null) body.channel_id = integer(channel_id,'channel_id',Number.MIN_SAFE_INTEGER,-1);
    }
    if (kind === 'link' || kind === 'folder') body.link = str(link,'link',8,300);
    if (kind === 'bot') {
      body.bot_token = str(bot_token,'bot_token',20,128);
      if (bot_link != null) body.bot_link = str(bot_link,'bot_link',8,300);
    }
    if (only_platforms != null) body.only_platforms = platforms(only_platforms);
    return this.request('POST','/campaigns',{body,idempotencyKey:moneyKey(idempotencyKey),validate:v=>typeof v.id==='string'&&v.id.length>0&&typeof v.status==='string'&&v.status.length>0});
  }
  editCampaign(id,{title,topic,price_minor,budget_minor,limit_total} = {}) {
    const body = {};
    if (title != null) body.title = str(title,'title',1,120);
    if (topic != null) body.topic = str(topic,'topic',1,60);
    if (price_minor != null) body.price = amount(price_minor);
    if (budget_minor != null) body.budget = amount(budget_minor);
    if (limit_total != null) body.limit_total = integer(limit_total,'limit_total',1,10000000);
    if (!Object.keys(body).length) throw new TypeError('No changes supplied');
    return this.request('PATCH',campaignPath(id),{body});
  }
  deleteCampaign(id) { return this.request('DELETE',campaignPath(id)); }
  setCampaignBots(id, ids) { return this.request('POST',campaignPath(id)+'/bots',{body:{only_platforms:platforms(ids)}}); }
  spreadCampaign(id,days) { return this.request('POST',campaignPath(id)+'/spread',{body:{days:integer(days,'days',1,90)}}); }
  fundCampaign(id,amountMinor,{idempotencyKey}={}) { return this.request('POST',campaignPath(id)+'/fund',{body:{amount_minor:amount(amountMinor)},idempotencyKey:moneyKey(idempotencyKey),validate:v=>Number.isSafeInteger(v.budget_minor)&&v.budget_minor>=0&&Number.isSafeInteger(v.spent_minor)&&v.spent_minor>=0&&typeof v.status==='string'&&v.status.length>0}); }
  setCampaignLink(id,link='') { return this.request('POST',campaignPath(id)+'/link',{body:{link:str(link,'link',0,300)}}); }
  setCampaignState(id,status) { return this.request('POST',campaignPath(id)+'/state',{body:{status:choice(status,['active','paused','closed'],'status')}}); }
  catalog() { return this.request('GET','/catalog'); }
  setCatalogCart(ids) { return this.request('POST','/catalog/cart',{body:{platforms:platforms(ids,1)}}); }
  factoryKeyStatus() { return this.request('GET','/factory/key'); }
  issueFactoryKey() { return this.request('POST','/factory/key'); }
  revokeFactoryKey() { return this.request('DELETE','/factory/key',{emptyOk:true}); }
}

export default Boostly;
