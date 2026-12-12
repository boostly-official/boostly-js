// Boostly platform API client for Node.js 18+ (grammY, Telegraf, node-telegram-bot-api). No dependencies.
//
//   import { Boostly } from 'boostly-sdk';
//   const b = new Boostly(process.env.BOOSTLY_KEY);
//   const page = await b.tasks(ctx.from.id, { languageCode: ctx.from.language_code });
//   const result = await b.check(ctx.from.id, taskId);
//   if (Boostly.rewardable(result)) await giveRewardOnce(ctx.from.id, result.id);
import { createHmac, timingSafeEqual } from 'node:crypto';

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
  return !!result && result.status === 'confirmed' && result.paid !== false && !result.op;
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
  if (!/^[0-9]{1,12}$/.test(stamp) || !secret || Math.abs(now - Number(stamp)) > tolerance) return false;
  const raw = typeof body === 'string' ? Buffer.from(body) : Buffer.from(body);
  const expected = 'sha256=' + createHmac('sha256', secret).update(stamp + '.').update(raw).digest('hex');
  const a = Buffer.from(expected), b = Buffer.from(given);
  return a.length === b.length && timingSafeEqual(a, b);
}

function profile(userId, { languageCode, firstName, username, isPremium } = {}) {
  const params = { telegram_user_id: String(userId) };
  if (languageCode) params.language_code = languageCode;
  if (firstName) params.first_name = firstName;
  if (username) params.username = username;
  if (isPremium !== undefined && isPremium !== null) params.is_premium = isPremium ? 'true' : 'false';
  return params;
}

export class Boostly {
  static rewardable = rewardable;
  static verifyWebhook = verifyWebhook;

  /** @param {string} apiKey platform key from the Boostly bot. Options: baseUrl, timeoutMs (10 s), fetch. */
  constructor(apiKey, { baseUrl = DEFAULT_BASE_URL, timeoutMs = 10000, fetch: fetchImpl = globalThis.fetch } = {}) {
    if (!apiKey) throw new TypeError('apiKey is required: the platform key from the Boostly bot');
    this.baseUrl = baseUrl.replace(/\/+$/, '');
    this.apiKey = apiKey;
    this.timeoutMs = timeoutMs;
    this.fetch = fetchImpl;
  }

  async request(method, path, { params, body, headers } = {}) {
    const url = new URL(this.baseUrl + path);
    for (const [k, v] of Object.entries(params || {})) url.searchParams.set(k, v);
    let response;
    try {
      response = await this.fetch(url, {
        method,
        headers: { Authorization: 'Bearer ' + this.apiKey, 'User-Agent': 'boostly-js/1.1',
                   ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(headers || {}) },
        body: body !== undefined ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch (error) {
      throw new BoostlyError('network_error', null, { retryable: true });
    }
    const text = await response.text();
    let data = null;
    try { data = text ? JSON.parse(text) : null; } catch { data = null; }
    if (response.ok) return data;
    const retryAfter = Number(response.headers.get('Retry-After')) || null;
    throw new BoostlyError(data?.error?.code || `http_${response.status}`, response.status,
                           { retryAfter, retryable: response.status === 429 || response.status >= 500 });
  }

  /** Tasks for one user. Button text: task.title, link: task.url exactly as given.
   *  Options: languageCode, firstName, username, isPremium, limit, kind, exclude (array), initData, gender, age. */
  tasks(userId, opts = {}) {
    const params = profile(userId, opts);
    if (opts.limit != null) params.limit = String(opts.limit);
    if (opts.kind) params.kind = opts.kind;
    if (opts.exclude?.length) params.exclude = opts.exclude.join(',');
    if (opts.gender) params.gender = opts.gender;          // 'male' | 'female', when your bot knows it
    if (opts.age != null) params.age = String(opts.age);  // years (1–99) or an age group 'c1'…'c6'
    return this.request('GET', '/v1/tasks', { params, headers: opts.initData ? { 'X-Telegram-Init-Data': opts.initData } : undefined });
  }

  /** The «Проверить» button for one task. Reward only when Boostly.rewardable(result). */
  check(userId, taskId) {
    return this.request('POST', `/v1/tasks/${encodeURIComponent(taskId)}/check`, { body: { telegram_user_id: Number(userId) } });
  }

  /** Check several tasks of one user (sent 30 at a time). confirmedIds are the rewardable ones. */
  async checkMany(userId, taskIds) {
    const ids = [...new Set(taskIds.map(String).filter(Boolean))];
    const out = { results: [], confirmed_ids: [], unavailable_ids: [], refresh_tasks: false };
    for (let i = 0; i < ids.length; i += MAX_BATCH) {
      const part = await this.request('POST', '/v1/tasks/check', { body: { telegram_user_id: Number(userId), task_ids: ids.slice(i, i + MAX_BATCH) } });
      out.results.push(...(part.results || []));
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
      return await this.request('GET', '/v1/gate', { params: profile(userId, opts) });
    } catch (error) {
      if (opts.failOpen !== false && error instanceof BoostlyError && error.retryable) return { access: true, fail_open: true, tasks: [] };
      throw error;
    }
  }

  gateCheck(userId) { return this.request('POST', '/v1/gate/check', { body: { telegram_user_id: Number(userId) } }); }

  /** Up to 100 events after this sequence. Store the last processed sequence; deduplicate by event id. */
  events(afterSequence = 0) { return this.request('GET', '/v1/events', { params: { after_sequence: String(afterSequence) } }); }

  async *iterEvents(afterSequence = 0) {
    for (;;) {
      const page = await this.events(afterSequence);
      if (!page?.length) return;
      yield* page;
      afterSequence = page[page.length - 1].sequence;
    }
  }

  /** Keep the returned webhook_secret for verifyWebhook (a new one each call). */
  setWebhook(url) { return this.request('PUT', '/v1/webhook', { body: { url } }); }
  webhookStatus() { return this.request('GET', '/v1/webhook'); }
  deleteWebhook() { return this.request('DELETE', '/v1/webhook'); }
  testWebhook() { return this.request('POST', '/v1/webhook/test'); }

  showAd(userId, { languageCode, isPremium } = {}) {
    const body = { telegram_user_id: Number(userId) };
    if (languageCode) body.language_code = languageCode;
    if (isPremium !== undefined && isPremium !== null) body.is_premium = !!isPremium;
    return this.request('POST', '/v1/ads/show', { body });
  }

  selfTest() { return this.request('GET', '/v1/self-test'); }

  /** Earnings, holds and completed tasks of this bot. */
  stats() { return this.request('GET', '/v1/factory/child/stats'); }
}

const factorySettings = (settings = {}) => Object.fromEntries(Object.entries(settings).filter(([, v]) => v !== undefined && v !== null));

/** The bot factory (/v1/factory): many bots, one factory key from the Boostly bot («Для разработчика»).
 *  Settings: max_tasks, refresh_seconds, only_channels, op_tasks, op_enabled. */
export class BoostlyFactory extends Boostly {
  bots({ offset = 0, limit = 20, status, activity } = {}) {
    const params = { offset: String(offset), limit: String(limit) };
    if (status) params.status = status;
    if (activity) params.activity = activity;
    return this.request('GET', '/v1/factory/bots', { params });
  }
  /** Connect a bot by its BotFather token (or update the token). A new bot comes back with its api_key. */
  connect(botToken, settings = {}) { return this.request('POST', '/v1/factory/bots', { body: { bot_token: botToken, consent: true, ...factorySettings(settings) } }); }
  bot(botId) { return this.request('GET', `/v1/factory/bots/${Number(botId)}`); }
  /** Change settings, or pause ({ is_active: false }) and resume the tasks of one bot. */
  update(botId, settings = {}) { return this.request('PATCH', `/v1/factory/bots/${Number(botId)}`, { body: factorySettings(settings) }); }
  botStats(botId) { return this.request('GET', `/v1/factory/bots/${Number(botId)}/stats`); }
  botSelfTest(botId) { return this.request('GET', `/v1/factory/bots/${Number(botId)}/self-test`); }
  /** A new api_key for one bot; the old one stops working at once. */
  botSources(botId) { return this.request('GET', `/v1/factory/bots/${Number(botId)}/sources`); }
  setBotSource(botId, provider, enabled) { return this.request('PATCH', `/v1/factory/bots/${Number(botId)}/sources/${encodeURIComponent(provider)}`, { body: { enabled: Boolean(enabled) } }); }
  rotateKey(botId) { return this.request('POST', `/v1/factory/bots/${Number(botId)}/api-key`); }
}

export default Boostly;
