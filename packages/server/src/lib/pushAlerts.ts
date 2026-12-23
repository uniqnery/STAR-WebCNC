// 템플릿 알림 설정(pushConfig)
// - machiningMode: 이 신호가 켜져 있을 때(머시닝 모드)만 그 장비의 알람·메시지 알림을 보낸다. 꺼져 있으면 세팅 모드로 보고 보내지 않는다.
// - messages: 등록한 PMC 신호가 꺼짐 → 켜짐으로 바뀌는 순간 "[번호] 문구" 알림을 한 번 보낸다.
// 신호 값은 에이전트가 보내는 화면용 PMC 비트(pmcBits)에서 읽는다. 템플릿을 에이전트에 내려줄 때 이 주소들을 읽을 목록에 합친다.

import { isValidPmcAddr } from '../types/template';

export type Contact = 'A' | 'B';
export interface PushSignal { pmcAddr: string; contact: Contact }
export interface PushMessage extends PushSignal { id: string; enabled: boolean; messageNo: string; text: string }
export interface PushConfig { machiningMode: PushSignal | null; messages: PushMessage[] }

export const MAX_PUSH_MESSAGES = 50;
const isObject = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
const contactOf = (value: unknown): Contact => (value === 'B' ? 'B' : 'A');

/** 저장 전에 검사한다. 잘못된 값이면 무엇이 틀렸는지 한국어로 throw한다. 비어 있으면 기본값. */
export function validatePushConfig(raw: unknown): PushConfig {
  if (raw === undefined || raw === null) return { machiningMode: null, messages: [] };
  if (!isObject(raw)) throw new Error('알림 설정 형식이 올바르지 않습니다.');
  let machiningMode: PushSignal | null = null;
  if (raw.machiningMode !== undefined && raw.machiningMode !== null) {
    const mode = raw.machiningMode;
    if (!isObject(mode)) throw new Error('머시닝 모드 신호 형식이 올바르지 않습니다.');
    const addr = typeof mode.pmcAddr === 'string' ? mode.pmcAddr.trim().toUpperCase() : '';
    if (addr) {
      if (!isValidPmcAddr(addr)) throw new Error(`머시닝 모드 신호 주소가 올바르지 않습니다: ${addr} (예: R6000.0)`);
      if (mode.contact !== undefined && mode.contact !== 'A' && mode.contact !== 'B') throw new Error('머시닝 모드 신호 접점은 A 또는 B입니다.');
      machiningMode = { pmcAddr: addr, contact: contactOf(mode.contact) };
    }
  }
  const list = raw.messages ?? [];
  if (!Array.isArray(list)) throw new Error('알림 메시지 목록 형식이 올바르지 않습니다.');
  if (list.length > MAX_PUSH_MESSAGES) throw new Error(`알림 메시지는 ${MAX_PUSH_MESSAGES}개까지 등록할 수 있습니다.`);
  const ids = new Set<string>();
  const messages = list.map((item, index): PushMessage => {
    const row = `알림 메시지 ${index + 1}번째 줄`;
    if (!isObject(item)) throw new Error(`${row} 형식이 올바르지 않습니다.`);
    const pmcAddr = typeof item.pmcAddr === 'string' ? item.pmcAddr.trim().toUpperCase() : '';
    if (!isValidPmcAddr(pmcAddr)) throw new Error(`${row}: PMC 주소가 올바르지 않습니다 (예: R6100.0).`);
    if (item.contact !== undefined && item.contact !== 'A' && item.contact !== 'B') throw new Error(`${row}: 접점은 A 또는 B입니다.`);
    const messageNo = typeof item.messageNo === 'string' || typeof item.messageNo === 'number' ? String(item.messageNo).trim() : '';
    if (messageNo.length > 16) throw new Error(`${row}: 메시지 번호가 너무 깁니다.`);
    const text = typeof item.text === 'string' ? item.text.trim() : '';
    if (!text) throw new Error(`${row}: 알림 문구를 입력하세요.`);
    if (text.length > 100) throw new Error(`${row}: 알림 문구는 100자까지입니다.`);
    let id = typeof item.id === 'string' && item.id.trim() ? item.id.trim().slice(0, 64) : `pm-${index + 1}`;
    while (ids.has(id)) id = `${id}-${index + 1}`;
    ids.add(id);
    return { id, enabled: item.enabled !== false, pmcAddr, contact: contactOf(item.contact), messageNo, text };
  });
  return { machiningMode, messages };
}

/** DB에 저장된 값을 읽을 때 — 틀린 값이 있어도 서버가 멈추지 않게 기본값으로 둔다. */
export function readPushConfig(raw: unknown): PushConfig {
  try { return validatePushConfig(raw); } catch { return { machiningMode: null, messages: [] }; }
}

/** 에이전트가 계속 읽어야 하는 알림용 PMC 주소. */
export function pushConfigAddrs(config: PushConfig): string[] {
  return [...new Set([
    ...(config.machiningMode ? [config.machiningMode.pmcAddr] : []),
    ...config.messages.filter(m => m.enabled).map(m => m.pmcAddr),
  ])];
}

/** 템플릿을 에이전트에 내려줄 때 알림용 주소를 extraPmcAddrs에 합친다(저장 값은 바꾸지 않는다). */
export function withPushAddrs<T extends { extraPmcAddrs?: unknown; pushConfig?: unknown }>(template: T): T {
  const extra = Array.isArray(template.extraPmcAddrs) ? template.extraPmcAddrs.filter((a): a is string => typeof a === 'string') : [];
  const seen = new Set(extra.map(a => a.toUpperCase()));
  const added = pushConfigAddrs(readPushConfig(template.pushConfig)).filter(a => !seen.has(a.toUpperCase()));
  return added.length ? { ...template, extraPmcAddrs: [...extra, ...added] } : template;
}

/** 신호가 켜져 있는가(A접점: 1이 켜짐, B접점: 0이 켜짐). 값을 모르면 null. */
export function signalOn(bits: Record<string, number> | undefined, signal: PushSignal): boolean | null {
  if (!bits) return null;
  const key = signal.pmcAddr in bits ? signal.pmcAddr : Object.keys(bits).find(k => k.toUpperCase() === signal.pmcAddr);
  const value = key === undefined ? undefined : bits[key];
  if (value !== 0 && value !== 1) return null;
  return signal.contact === 'A' ? value === 1 : value === 0;
}

export type ModeState = 'machining' | 'setting' | 'unknown' | 'unset';
/** 알림을 보내도 되는 상태인가. 세팅 모드만 막는다. 신호를 모르거나 등록하지 않았으면 놓치지 않도록 보낸다. */
export const modeAllowsPush = (state: ModeState) => state !== 'setting';

export const SIGNAL_FRESH_MS = 5000;   // 이보다 오래된 PMC 값은 모르는 것으로 본다
export const MESSAGE_REPEAT_MS = 30000; // 같은 메시지 신호가 깜박일 때 다시 보내지 않는 시간

type Sender = (machineId: string, message: PushMessage) => void | Promise<void>;
type ConfigLoader = (machineId: string) => Promise<PushConfig | null>;

/**
 * 장비별 최근 PMC 값과 메시지 신호의 직전 상태를 들고, 켜지는 순간을 찾는다.
 * 서버를 막 켰을 때 이미 켜져 있던 신호는 보내지 않는다(처음 본 값은 기준으로만 쓴다).
 */
export class PushAlertMonitor {
  private latest = new Map<string, { bits: Record<string, number>; at: number }>();
  private previous = new Map<string, boolean>();
  private lastSent = new Map<string, number>();
  private configs = new Map<string, { config: PushConfig | null; at: number }>();
  private loading = new Map<string, Promise<PushConfig | null>>();

  constructor(private load: ConfigLoader, private send: Sender, private now: () => number = Date.now, private configTtlMs = 10000) {}

  /** 템플릿을 저장했을 때 다시 읽도록 비운다. */
  invalidate(): void { this.configs.clear(); }

  private async config(machineId: string): Promise<PushConfig | null> {
    const cached = this.configs.get(machineId);
    if (cached && this.now() - cached.at < this.configTtlMs) return cached.config;
    let pending = this.loading.get(machineId);
    if (!pending) {
      pending = this.load(machineId).catch(() => cached?.config ?? null)
        .then(config => { this.configs.set(machineId, { config, at: this.now() }); return config; })
        .finally(() => this.loading.delete(machineId));
      this.loading.set(machineId, pending);
    }
    return pending;
  }

  private stateFrom(config: PushConfig | null, machineId: string): ModeState {
    if (!config?.machiningMode) return 'unset';
    const latest = this.latest.get(machineId);
    if (!latest || this.now() - latest.at > SIGNAL_FRESH_MS) return 'unknown';
    const on = signalOn(latest.bits, config.machiningMode);
    return on === null ? 'unknown' : on ? 'machining' : 'setting';
  }

  /** 지금 이 장비가 머시닝 모드인가(알람 알림을 보낼 때 묻는다). */
  async modeState(machineId: string): Promise<ModeState> {
    return this.stateFrom(await this.config(machineId), machineId);
  }

  /** pmcBits를 받을 때마다 부른다. */
  async onPmcBits(machineId: string, bits: Record<string, number>): Promise<void> {
    this.latest.set(machineId, { bits, at: this.now() });
    const config = await this.config(machineId);
    if (!config) return;
    const allowed = modeAllowsPush(this.stateFrom(config, machineId));
    for (const message of config.messages) {
      if (!message.enabled) continue;
      const key = `${machineId}|${message.id}|${message.pmcAddr}|${message.contact}`;
      const on = signalOn(bits, message);
      if (on === null) continue; // 아직 읽지 않은 주소 — 직전 상태를 그대로 둔다
      const before = this.previous.get(key);
      this.previous.set(key, on);
      if (before !== false || !on || !allowed) continue;
      const sentAt = this.lastSent.get(key);
      if (sentAt !== undefined && this.now() - sentAt < MESSAGE_REPEAT_MS) continue;
      this.lastSent.set(key, this.now());
      void Promise.resolve(this.send(machineId, message)).catch(() => undefined);
    }
  }
}
