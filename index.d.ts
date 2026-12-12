export declare const DEFAULT_BASE_URL: string;
export interface ClientOptions { baseUrl?: string; timeoutMs?: number; fetch?: typeof fetch; }

export interface Task {
  id: string;
  title: string;
  /** Use exactly as given for the button link. */
  url: string;
  link: string;
  kind: string;
  source: string;
  paid?: boolean;
  status?: string;
  [key: string]: unknown;
}

export interface TasksPage {
  tasks: Task[];
  onboarding_required?: boolean;
  [key: string]: unknown;
}

export interface CheckResult {
  id: string;
  status: 'confirmed' | 'incomplete' | 'pending' | 'rejected' | 'not_counted' | 'reverted' | 'unavailable' | 'verification_error' | string;
  paid?: boolean;
  op?: boolean;
  code?: string;
  retryable?: boolean;
  release_at?: number;
  [key: string]: unknown;
}

export interface BatchCheck { results: CheckResult[]; confirmed_ids: string[]; unavailable_ids: string[]; refresh_tasks: boolean; }

export interface GateResult { access: boolean; fail_open?: boolean; text?: string; tasks: Task[]; [key: string]: unknown; }

export interface BoostlyEvent {
  sequence: number;
  id: string;
  created_at?: string | null;
  payload: { event: string; task_id?: string; [key: string]: unknown };
}

export interface ProfileOptions { languageCode?: string; firstName?: string; username?: string; isPremium?: boolean; }

export declare class BoostlyError extends Error {
  constructor(code: string, status?: number | null, options?: { retryAfter?: number | null; retryable?: boolean });
  code: string;
  status: number | null;
  retryAfter: number | null;
  retryable: boolean;
  idempotencyKey?: string;
}

export declare function rewardable(result: CheckResult | BoostlyEvent | Record<string, unknown> | null | undefined): boolean;

export declare function verifyWebhook(
  body: string | Uint8Array,
  headers: Record<string, string | string[] | undefined> | { get(name: string): string | null },
  secret: string,
  options?: { now?: number; tolerance?: number },
): boolean;

export declare class Boostly {
  static rewardable: typeof rewardable;
  static verifyWebhook: typeof verifyWebhook;
  constructor(apiKey?: string, options?: ClientOptions);
  tasks(userId: number, options?: ProfileOptions & { limit?: number; kind?: 'channel' | 'bot' | 'link'; exclude?: string[]; initData?: string; gender?: 'male' | 'female'; age?: number | string }): Promise<TasksPage>;
  check(userId: number, taskId: string): Promise<CheckResult>;
  checkMany(userId: number, taskIds: string[]): Promise<BatchCheck>;
  gate(userId: number, options?: ProfileOptions & { failOpen?: boolean }): Promise<GateResult>;
  gateCheck(userId: number): Promise<GateResult>;
  events(afterSequence?: number): Promise<BoostlyEvent[]>;
  iterEvents(afterSequence?: number): AsyncGenerator<BoostlyEvent>;
  setWebhook(url: string): Promise<{ webhook_secret: string; [key: string]: unknown }>;
  webhookStatus(): Promise<Record<string, unknown>>;
  deleteWebhook(): Promise<Record<string, unknown>>;
  testWebhook(): Promise<Record<string, unknown>>;
  showAd(userId: number, options?: { languageCode?: string; isPremium?: boolean }): Promise<{ shown: boolean; reason?: string }>;
  sandboxRun(options?: { sendWebhook?: boolean }): Promise<Record<string, unknown>>;
  webhookHistory(): Promise<Record<string, unknown>[]>;
  webhookReplay(sequence: number): Promise<Record<string, unknown>>;
  selfTest(): Promise<Record<string, unknown>>;
  stats(): Promise<Record<string, unknown>>;
}

export interface FactorySettings {
  max_tasks?: number; refresh_seconds?: number; only_channels?: boolean; op_tasks?: number; op_enabled?: boolean;
  min_price?: number; excluded_topics?: string[]; excluded_offers?: string[]; direct_task_links?: boolean; smart_order?: boolean;
}

export declare class BoostlyFactory extends Boostly {
  bots(options?: { offset?: number; limit?: number; status?: 'pending' | 'active' | 'disabled' | 'rejected'; activity?: 'online' | 'idle' | 'no_requests' }): Promise<Record<string, unknown>>;
  iterBots(options?: { offset?: number; limit?: number; status?: 'pending' | 'active' | 'disabled' | 'rejected'; activity?: 'online' | 'idle' | 'no_requests' }): AsyncGenerator<Record<string, unknown>>;
  connect(botToken: string, settings: FactorySettings & { consent: true }): Promise<{ bot: Record<string, unknown> & { api_key?: string }; created: boolean }>;
  bot(botId: number): Promise<{ bot: Record<string, unknown> }>;
  update(botId: number, settings?: FactorySettings & { is_active?: boolean }): Promise<{ bot: Record<string, unknown> }>;
  botStats(botId: number): Promise<Record<string, unknown>>;
  botSelfTest(botId: number): Promise<Record<string, unknown>>;
  botSources(botId: number): Promise<{ sources: Record<string, unknown>[] }>;
  setBotSource(botId: number, provider: string, enabled: boolean): Promise<{ sources: Record<string, unknown>[] }>;
  rotateKey(botId: number): Promise<{ api_key: string }>;
}

export declare function parseWebhook(body: string | Uint8Array, headers: Parameters<typeof verifyWebhook>[1], secret: string, options?: Parameters<typeof verifyWebhook>[3]): BoostlyEvent;
export declare const MINOR_PER_USD: 10000;
export declare const MAX_AMOUNT_MINOR: 1000000000000;
export declare function usdToMinor(value: string): number;
export declare function minorToUsd(value: number): string;
export declare function formatUsd(value: number): string;
export interface MoneyOptions { idempotencyKey?: string; }
export interface Balance { available_minor: number; campaign_reserved_minor?: number; withdrawal_reserved_minor?: number; held_minor?: number; debt_minor?: number; bonus_minor?: number; [key: string]: unknown; }
export interface CampaignEdit { title?: string; topic?: string; price_minor?: number; budget_minor?: number; limit_total?: number; }
export interface CampaignCreate extends CampaignEdit, MoneyOptions {
  kind?: 'channel' | 'bot' | 'link' | 'folder';
  price_minor: number;
  draft?: boolean;
  channel_ref?: string;
  channel_id?: number;
  link?: string;
  bot_token?: string;
  bot_link?: string;
  audience?: 'all' | 'premium' | 'ru';
  only_platforms?: string[];
}
export declare class BoostlyAdvertiser {
  constructor(apiKey?: string, options?: ClientOptions);
  balance(): Promise<Balance>;
  history(): Promise<Record<string, unknown>[]>;
  transferRecipient(recipient: string | number): Promise<{ telegram_id: number; [key: string]: unknown }>;
  transfer(recipientTelegramId: number, amountMinor: number, options?: MoneyOptions): Promise<{ journal_id: number; amount_minor: number; [key: string]: unknown }>;
  campaignsMeta(): Promise<Record<string, unknown>>;
  campaigns(): Promise<{ campaigns: Record<string, unknown>[]; [key: string]: unknown }>;
  campaign(id: string): Promise<Record<string, unknown>>;
  createCampaign(options: CampaignCreate): Promise<{ id: string; status: string; [key: string]: unknown }>;
  editCampaign(id: string, options: CampaignEdit): Promise<Record<string, unknown>>;
  deleteCampaign(id: string): Promise<Record<string, unknown>>;
  setCampaignBots(id: string, ids: string[]): Promise<{ only_platforms: string[]; [key: string]: unknown }>;
  spreadCampaign(id: string, days: number): Promise<{ daily_limit: number; [key: string]: unknown }>;
  fundCampaign(id: string, amountMinor: number, options?: MoneyOptions): Promise<{ status: string; budget_minor: number; spent_minor: number; [key: string]: unknown }>;
  setCampaignLink(id: string, link?: string): Promise<Record<string, unknown>>;
  setCampaignState(id: string, status: 'active' | 'paused' | 'closed'): Promise<Record<string, unknown>>;
  catalog(): Promise<{ items: Record<string, unknown>[]; [key: string]: unknown }>;
  setCatalogCart(ids: string[]): Promise<{ platforms: string[]; [key: string]: unknown }>;
  factoryKeyStatus(): Promise<{ configured: boolean; [key: string]: unknown }>;
  issueFactoryKey(): Promise<Record<string, unknown>>;
  revokeFactoryKey(): Promise<Record<string, unknown> | null>;
}
export default Boostly;
