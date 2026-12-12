export declare const DEFAULT_BASE_URL: string;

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
  created_at: number | string;
  payload: { event: string; task_id?: string; [key: string]: unknown };
}

export interface ProfileOptions { languageCode?: string; firstName?: string; username?: string; isPremium?: boolean; }

export declare class BoostlyError extends Error {
  code: string;
  status: number | null;
  retryAfter: number | null;
  retryable: boolean;
}

export declare function rewardable(result: CheckResult | Record<string, unknown> | null | undefined): boolean;

export declare function verifyWebhook(
  body: string | Uint8Array,
  headers: Record<string, string | string[] | undefined> | { get(name: string): string | null },
  secret: string,
  options?: { now?: number; tolerance?: number },
): boolean;

export declare class Boostly {
  static rewardable: typeof rewardable;
  static verifyWebhook: typeof verifyWebhook;
  constructor(apiKey: string, options?: { baseUrl?: string; timeoutMs?: number; fetch?: typeof fetch });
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
  selfTest(): Promise<Record<string, unknown>>;
  stats(): Promise<Record<string, unknown>>;
}

export interface FactorySettings {
  max_tasks?: number; refresh_seconds?: number; only_channels?: boolean; op_tasks?: number; op_enabled?: boolean;
  min_price?: number; excluded_topics?: string[]; excluded_offers?: string[]; direct_task_links?: boolean; smart_order?: boolean;
}

export declare class BoostlyFactory extends Boostly {
  bots(options?: { offset?: number; limit?: number; status?: 'pending' | 'active' | 'disabled' | 'rejected'; activity?: 'online' | 'idle' | 'no_requests' }): Promise<Record<string, unknown>>;
  connect(botToken: string, settings?: FactorySettings): Promise<{ bot: Record<string, unknown> & { api_key?: string }; created: boolean }>;
  bot(botId: number): Promise<{ bot: Record<string, unknown> }>;
  update(botId: number, settings?: FactorySettings & { is_active?: boolean }): Promise<{ bot: Record<string, unknown> }>;
  botStats(botId: number): Promise<Record<string, unknown>>;
  botSelfTest(botId: number): Promise<Record<string, unknown>>;
  botSources(botId: number): Promise<{ sources: Record<string, unknown>[] }>;
  setBotSource(botId: number, provider: string, enabled: boolean): Promise<{ sources: Record<string, unknown>[] }>;
  rotateKey(botId: number): Promise<{ api_key: string }>;
}

export default Boostly;
