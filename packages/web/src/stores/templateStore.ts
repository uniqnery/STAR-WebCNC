// Template Store - 장비 템플릿 관리 (HQ_ENGINEER/ADMIN 전용)

import { create } from 'zustand';
import { templateApi } from '../lib/api';

// ── PMC 주소 (공통 타입) ──────────────────────────────────
export interface PmcAddress {
  type: 'R' | 'D' | 'E' | 'G' | 'Y' | 'X' | 'F' | 'K' | 'A' | 'C' | 'T';
  address: number;
  bit: number;
  dataType: 'bit' | 'byte' | 'word' | 'dword';
}

// ── Section 2: System Info ────────────────────────────────
export interface SystemInfo {
  cncType: string;
  seriesName: string;
  modelName: string;
  photoUrl?: string;
  maxPaths: number;
  maxAxes: number; // 0=자동감지, >0=상한 캡
  supportedOptions: string[];
  coordinateDecimalPlaces: number; // IS-B=3(0.001mm), IS-C=4(0.0001mm)
}

// ── Section 3: Axis Config ────────────────────────────────
export interface PathAxisConfig {
  axes: string[] | null;
  spindleName: string | null;
  toolPrefix: string | null;
}

export interface AxisConfig {
  path1: PathAxisConfig;
  path2: PathAxisConfig;
  path3: PathAxisConfig;
}

// ── Section 4: PMC Map ────────────────────────────────────
export interface PmcInterlock {
  doorClosed: PmcAddress | null;
  chuckClamped: PmcAddress | null;
  spindleStopped: PmcAddress | null;
  coolantLevel: PmcAddress | null;
}

export interface PmcStatus {
  operationMode: PmcAddress | null;
  cycleRunning: PmcAddress | null;
  alarmActive: PmcAddress | null;
  emergencyStop: PmcAddress | null;
  programEnd: PmcAddress | null;
}

export interface PmcControl {
  cycleStart: PmcAddress | null;
  feedHold: PmcAddress | null;
  singleBlock: PmcAddress | null;
  reset: PmcAddress | null;
}

export interface PmcCounters {
  partCount: PmcAddress | null;
  targetCount: PmcAddress | null;
  cycleTime: PmcAddress | null;
}

export interface PmcSchedulerSignals {
  loadable: PmcAddress | null;
  dataReady: PmcAddress | null;
  m20Complete: PmcAddress | null;
}

export interface PmcMap {
  interlock: PmcInterlock;
  status: PmcStatus;
  control: PmcControl;
  counters: PmcCounters;
  scheduler: PmcSchedulerSignals;
}

// ── Section 5: Virtual Panel ──────────────────────────────
export interface VirtualPanelKey {
  keyId: string;
  displayName: string;
  keyType: 'momentary' | 'toggle' | 'selector';
  pmcOutput: PmcAddress | null;
  pmcFeedback: PmcAddress | null;
  requiresInterlock: boolean;
  safetyLevel: 'normal' | 'caution' | 'critical';
}

export interface OverrideConfig {
  pmcAddress: PmcAddress | null;
  min: number;
  max: number;
  step: number;
  unit: string;
}

export interface VirtualPanel {
  modeKeys: Record<string, VirtualPanelKey | null>;
  controlKeys: Record<string, VirtualPanelKey | null>;
  toggleKeys: Record<string, VirtualPanelKey | null>;
  overrides: {
    feedRate: OverrideConfig | null;
    spindleRate: OverrideConfig | null;
  };
}

// ── Section 8: Scheduler Config ───────────────────────────
export interface SchedulerConfig {
  // ── 사이클 스타트 출력 ──────────────────────────────────
  cycleStartAddr: string;            // 사이클 스타트 출력 주소. 빈값 = pmcMap.control.cycleStart fallback

  // ── M20 감지 (필수) ──────────────────────────────────────
  m20Addr: string;                   // PMC bit polling 주소 (예: "R6002.4"). 빈값 = 스케줄러 비활성화

  // ── 카운트 동기화 ────────────────────────────────────────
  countDisplay: {
    // count: 현재 생산 수량을 NC에서 읽는 변수
    countMacroNo: number;            // 카운트 변수 번호 (기본 #900)
    countVarType: 'macro' | 'pcode'; // macro: 커스텀 매크로(#xxx), pcode: P코드(cnc_rdpmacro)
    // preset: 목표 수량을 NC에서 읽는 변수
    presetMacroNo: number;           // 프리셋 변수 번호 (기본 #10000)
    presetVarType: 'macro' | 'pcode';
    counterEnableMacroNo: number;     // 설비 자체 카운터 ON/OFF 변수 (기본 P10002)
    counterEnableVarType: 'macro' | 'pcode';
    counterEnableOnValue: number;
    counterEnableOffValue: number;
    // cycle time: PMC D 어드레스 기반
    cycleTimeAddr: string;           // PMC 주소 (예: "D96"), 빈값이면 수집 안함
    cycleTimeMultiplier: number;     // 래더 주기 → ms 배수 (파라미터 No.11930: 4 또는 8)
    cycleTimeHmsStartAddr?: string;   // 시작 주소부터 초, 분, 시를 각각 1바이트로 읽음
  };

  // ── 프로그램 선두 복귀 ───────────────────────────────────
  resetAddr: string;                 // 2차 fallback RESET 신호 주소. 빈값 = 2차 스킵

  // ── 원사이클 스톱 (출력/상태 분리) ──────────────────────
  oneCycleStopAddr: string;          // 출력 (쓰기) — ON/OFF 토글 신호
  oneCycleStopStatusAddr: string;    // 상태 (읽기) — 현재 ON/OFF 확인. 빈값 = 상태 확인 스킵

  // ── HEAD 제어 (출력/상태 분리) ───────────────────────────
  mainHeadAddr: string;              // MAIN HEAD 출력 (쓰기). 빈값 = 스킵
  mainHeadStatusAddr: string;        // MAIN HEAD 상태 (읽기)
  subHeadAddr: string;               // SUB HEAD 출력 (쓰기). 빈값 = 스킵
  subHeadStatusAddr: string;         // SUB HEAD 상태 (읽기)

  // ── path2 only 확인 메시지 ───────────────────────────────
  path2OnlyConfirmAddr: string;      // 확인 메시지 PMC 주소. 빈값 = path2 only 전체 스킵
  path2OnlyConfirmDelayMs: number;   // 감지 후 사이클 스타트까지 대기 (기본 500ms)
  path2OnlyTimeoutMs: number;        // 확인 메시지 감지 timeout (기본 4000ms)
  path2OnlyTimeoutAction: 'error' | 'skip'; // timeout 시 동작

  // ── 큐 설정 ─────────────────────────────────────────────
  maxQueueSize: number;              // 큐 최대 행 수 (기본 15)
}

// ── Panel Layout (조작반 커스텀 레이아웃) ────────────────
export type PanelKeyColor = 'green' | 'yellow' | 'red' | 'blue' | 'gray';
export type PanelKeySize = 'small' | 'normal' | 'wide' | 'large';

export interface PanelKey {
  id: string;
  label: string;
  hasLamp: boolean;
  color: PanelKeyColor;
  size: PanelKeySize;
  reqAddr: string;       // PMC Write 주소 (Y0030.0 등)
  lampAddr: string;      // PMC Read 주소 (R6004.0 등), 빈값=없음
  timing: {
    longPressMs: number;
    holdMs: number;
    timeoutMs: number;
  };
}

export type GroupNameAlign = 'left' | 'center' | 'right';
export type GroupNameSize = 'xs' | 'sm' | 'base';
export type GroupNameWeight = 'normal' | 'semibold' | 'bold';
export type GroupNameColor = 'gray' | 'white' | 'blue' | 'green' | 'yellow' | 'red';

export interface PanelGroup {
  id: string;
  name: string;          // 사용자 정의 그룹명
  keys: PanelKey[];      // 순서 = 렌더링 순서
  sameRowAsPrev?: boolean; // true면 이전 그룹과 같은 줄에 배치
  nameAlign?: GroupNameAlign;
  nameFontSize?: GroupNameSize;
  nameFontWeight?: GroupNameWeight;
  nameColor?: GroupNameColor;
}

// ── Section 10: Offset / Counter / Tool-Life Config ───────

export interface OffsetConfig {
  toolCount: number;   // 최대 공구 수 (기본 64)
  pageSize: number;    // 페이지당 표시 수 (기본 16)
}

export interface CounterField {
  key: string;
  label: string;
  varType: 'macro' | 'pcode';
  varNo: number;
  readonly: boolean;
  unit?: string;
}

export interface CounterConfig {
  fields: CounterField[];
}

export interface ToolLifeColumn {
  key: string;
  label: string;
  varType: 'macro' | 'pcode' | 'ddata'; // 변수 종류: 매크로(#), P코드(P), D데이터(D)
  dataType?: 'byte' | 'word' | 'dword';  // pcode/ddata일 때 PMC 데이터 폭 (macro는 항상 실수)
  readonly: boolean;
  unit?: string;
}

export interface ToolLifeEntry {
  id: string;                           // React key용 고유 ID
  toolNo: string;                       // 공구 번호 (예: "T0101"), separator일 때 ""
  isSeparator: boolean;                 // true = 시각적 구분선 행
  varNos: Record<string, number>;       // colKey → 변수 번호 (예: { preset: 12001, count: 12101 })
}

export interface ToolLifePathConfig {
  pathNo: 1 | 2;
  columns: ToolLifeColumn[];
  entries: ToolLifeEntry[];             // 공구 목록 + 구분선
}

export interface ToolLifeConfig {
  paths: ToolLifePathConfig[];
}


// ── Section 10: TopBar Interlock (페이지별 인터록 표시) ────
export interface TopBarInterlockField {
  id: string;            // 고유 식별자
  label: string;         // 명칭 (탑바 pill 표시명)
  pmcAddr: string;       // PMC 주소 (예: R6001.3)
  contact: 'A' | 'B';   // A접=신호1이면 정상(녹색), B접=신호0이면 정상(녹색)
  enabled: boolean;      // 이 항목 표시 여부
}

export interface TopBarInterlockPageConfig {
  interlockEnabled: boolean;       // 전체 인터록 활성화/비활성화
  fields: TopBarInterlockField[];  // 인터록 항목 목록
}

export interface TopBarInterlockConfig {
  remote:      TopBarInterlockPageConfig;  // 원격 조작반 페이지
  scheduler:   TopBarInterlockPageConfig;  // 스케줄러 페이지
  monitoring:  TopBarInterlockPageConfig;  // 모니터링 페이지
  transfer:    TopBarInterlockPageConfig;  // 파일 전송 페이지
  backup:      TopBarInterlockPageConfig;  // 백업 페이지
}

// ── Section 9: Capabilities ──────────────────────────────
export interface Capabilities {
  monitoring: boolean;
  scheduler: boolean;
  fileTransfer: boolean;
  alarmHistory: boolean;
  remoteControl: boolean;
  hasSubSpindle: boolean;
  hasCAxis: boolean;
  hasYAxis: boolean;
}

// ── Section 10: 알림 설정 (서버가 푸시에 사용) ─────────────────
export interface PushSignal { pmcAddr: string; contact: 'A' | 'B' }
export interface PushMessageConfig extends PushSignal { id: string; enabled: boolean; messageNo: string; text: string }
export interface PushConditionConfig extends PushSignal { id: string; label: string }
export interface PushConfig {
  conditions: PushConditionConfig[];  // 알림 조건 — 모두 만족할 때(AND)만 그 장비 알림을 보낸다. 비우면 항상 보냄
  messages: PushMessageConfig[];      // 신호가 켜지는 순간 "[번호] 문구" 알림
}

// ── Full Template ─────────────────────────────────────────
export interface CncTemplate {
  id: string;
  templateId: string;
  readonly counterSourceKey?: string;
  version: string;
  name: string;
  description: string;
  systemInfo: SystemInfo;
  axisConfig: AxisConfig;
  pmcMap: PmcMap;
  virtualPanel: VirtualPanel;
  schedulerConfig: SchedulerConfig;
  capabilities: Capabilities;
  panelLayout: PanelGroup[];                   // 조작반 커스텀 레이아웃
  topBarInterlock: TopBarInterlockConfig;      // 페이지별 인터록 표시 설정
  offsetConfig?: OffsetConfig;                 // 오프셋 표시 설정
  counterConfig?: CounterConfig;               // 카운터 필드 설정
  toolLifeConfig?: ToolLifeConfig;             // 공구 수명 설정
  pushConfig?: PushConfig;                     // 알림 설정
  createdAt: string;
  updatedAt: string;
  createdBy: string;
  isActive: boolean;
}

// ── Store ─────────────────────────────────────────────────
const STORAGE_KEY   = 'star-webcnc-templates';
const SELECTED_KEY  = 'star-webcnc-selected-template';

// 서버 create 중복 방지 — 로컬 id 기준으로 진행 중인 create 추적
const _pendingServerCreates = new Set<string>();

function syncCreateToServer(
  localId: string,
  tpl: CncTemplate,
  onSuccess: (serverId: string, serverUpdatedAt: string) => void
) {
  if (_pendingServerCreates.has(localId)) return;
  _pendingServerCreates.add(localId);
  templateApi.create(tpl as unknown as Record<string, unknown>)
    .then((res) => {
      _pendingServerCreates.delete(localId);
      const serverTpl = res.data as { id: string; updatedAt: string } | null;
      if (res.success && serverTpl?.id && serverTpl.updatedAt) onSuccess(serverTpl.id, serverTpl.updatedAt);
    })
    .catch((err) => {
      _pendingServerCreates.delete(localId);
      console.error('[TemplateStore] Server create failed:', err);
    });
}

interface TemplateState {
  templates: CncTemplate[];
  selectedTemplateId: string | null;

  loadTemplates: () => void;
  refreshTemplates: () => Promise<void>;
  selectTemplate: (id: string | null) => void;
  createTemplate: () => string;
  duplicateTemplate: (id: string) => string;
  updateTemplate: (id: string, updates: Partial<CncTemplate>) => Promise<{ notifiedMachines: string[]; pendingMachines: string[] } | undefined>;
  deleteTemplate: (id: string) => void;
  importFromJsonc: (text: string) => string;
  exportToJsonc: (id: string) => string;
}

let templateReadGeneration = 0;
let pendingRefresh: { generation: number; promise: Promise<void> } | undefined;

function saveToStorage(templates: CncTemplate[]) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(templates));
  } catch { /* quota exceeded - ignore */ }
}

const EMPTY_PAGE_CONFIG: TopBarInterlockPageConfig = { interlockEnabled: true, fields: [] };

function migrateTopBarInterlock(raw: unknown): TopBarInterlockConfig {
  const def = {
    remote:     { ...EMPTY_PAGE_CONFIG },
    scheduler:  { ...EMPTY_PAGE_CONFIG },
    monitoring: { ...EMPTY_PAGE_CONFIG },
    transfer:   { ...EMPTY_PAGE_CONFIG },
    backup:     { ...EMPTY_PAGE_CONFIG },
  };
  if (!raw || typeof raw !== 'object') return def;
  const r = raw as Record<string, unknown>;
  const migratePageOrArray = (v: unknown): TopBarInterlockPageConfig => {
    if (!v) return { ...EMPTY_PAGE_CONFIG };
    // 이미 새 포맷: { interlockEnabled, fields }
    if (typeof v === 'object' && !Array.isArray(v) && 'fields' in (v as object)) {
      return v as TopBarInterlockPageConfig;
    }
    // 구형 포맷: 배열 그대로 → { interlockEnabled: true, fields: [] } (기존 키 기반 필드는 버림)
    return { interlockEnabled: true, fields: [] };
  };
  return {
    remote:     migratePageOrArray(r.remote),
    scheduler:  migratePageOrArray(r.scheduler),
    monitoring: migratePageOrArray(r.monitoring),
    transfer:   migratePageOrArray(r.transfer),
    backup:     migratePageOrArray(r.backup) ?? { ...EMPTY_PAGE_CONFIG },
  };
}

function loadFromStorage(): CncTemplate[] | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as CncTemplate[];
    return parsed.map((t) => {
      let result = { ...t };

      // topBarInterlock 마이그레이션 (구형 배열 포맷 → 새 PageConfig 포맷)
      result = {
        ...result,
        topBarInterlock: migrateTopBarInterlock(result.topBarInterlock as unknown),
      };

      return result;
    });
  } catch {
    return null;
  }
}

function migrateSchedulerConfig(config: SchedulerConfig): SchedulerConfig {
  return {
    ...config,
    countDisplay: Object.assign({
      countMacroNo: 900,
      countVarType: 'macro',
      presetMacroNo: 10000,
      presetVarType: 'pcode',
      counterEnableMacroNo: 10002,
      counterEnableVarType: 'pcode',
      counterEnableOnValue: 1,
      counterEnableOffValue: 0,
      cycleTimeAddr: 'D96',
      cycleTimeMultiplier: 4,
    }, config.countDisplay),
  };
}

// ── JSONC Utilities ───────────────────────────────────────

function stripJsoncComments(text: string): string {
  // Remove single-line comments (// ...) that are not inside strings
  // Simple approach: remove lines where // is not preceded by : "
  let result = '';
  let inString = false;
  let i = 0;
  while (i < text.length) {
    const ch = text[i];
    if (ch === '"' && (i === 0 || text[i - 1] !== '\\')) {
      inString = !inString;
      result += ch;
      i++;
    } else if (!inString && ch === '/' && i + 1 < text.length && text[i + 1] === '/') {
      // Skip rest of line
      while (i < text.length && text[i] !== '\n') i++;
    } else {
      result += ch;
      i++;
    }
  }
  // Remove trailing commas before } or ]
  result = result.replace(/,(\s*[}\]])/g, '$1');
  return result;
}

function stripAnnotationKeys(obj: unknown): unknown {
  if (obj === null || obj === undefined) return obj;
  if (Array.isArray(obj)) return obj.map(stripAnnotationKeys);
  if (typeof obj === 'object') {
    const result: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(obj as Record<string, unknown>)) {
      if (key.startsWith('_')) continue;
      result[key] = stripAnnotationKeys(value);
    }
    return result;
  }
  return obj;
}

export function parseJsonc(text: string): Record<string, unknown> {
  const json = stripJsoncComments(text);
  const parsed = JSON.parse(json);
  return stripAnnotationKeys(parsed) as Record<string, unknown>;
}

// ── Default Template Factory ──────────────────────────────

function createDefaultTemplate(): CncTemplate {
  const now = new Date().toISOString();
  return {
    id: `tpl-${Date.now()}`,
    templateId: '',
    version: '1.0.0',
    name: '',
    description: '',
    systemInfo: {
      cncType: 'FANUC',
      seriesName: '',
      modelName: '',
      maxPaths: 2,
      maxAxes: 0,
      supportedOptions: [],
      coordinateDecimalPlaces: 3,
    },
    axisConfig: {
      path1: { axes: [], spindleName: '', toolPrefix: '' },
      path2: { axes: [], spindleName: '', toolPrefix: '' },
      path3: { axes: null, spindleName: null, toolPrefix: null },
    },
    pmcMap: {
      interlock: { doorClosed: null, chuckClamped: null, spindleStopped: null, coolantLevel: null },
      status: { operationMode: null, cycleRunning: null, alarmActive: null, emergencyStop: null, programEnd: null },
      control: { cycleStart: null, feedHold: null, singleBlock: null, reset: null },
      counters: { partCount: null, targetCount: null, cycleTime: null },
      scheduler: { loadable: null, dataReady: null, m20Complete: null },
    },
    virtualPanel: {
      modeKeys: { edit: null, memory: null, mdi: null, jog: null, ref: null, handle: null },
      controlKeys: { cycleStart: null, feedHold: null, reset: null, alarmClear: null },
      toggleKeys: { singleBlock: null, dryRun: null, optionalStop: null, blockSkip: null },
      overrides: { feedRate: null, spindleRate: null },
    },
    schedulerConfig: {
      cycleStartAddr: '',
      m20Addr: '',
      countDisplay: { countMacroNo: 900, countVarType: 'macro' as const, presetMacroNo: 10000, presetVarType: 'pcode' as const, counterEnableMacroNo: 10002, counterEnableVarType: 'pcode' as const, counterEnableOnValue: 1, counterEnableOffValue: 0, cycleTimeAddr: 'D96', cycleTimeMultiplier: 4 },
      resetAddr: '',
      oneCycleStopAddr: '',
      oneCycleStopStatusAddr: '',
      mainHeadAddr: '',
      mainHeadStatusAddr: '',
      subHeadAddr: '',
      subHeadStatusAddr: '',
      path2OnlyConfirmAddr: '',
      path2OnlyConfirmDelayMs: 500,
      path2OnlyTimeoutMs: 4000,
      path2OnlyTimeoutAction: 'error',
      maxQueueSize: 15,
    },
    capabilities: {
      monitoring: true,
      scheduler: true,
      fileTransfer: true,
      alarmHistory: true,
      remoteControl: false,
      hasSubSpindle: false,
      hasCAxis: false,
      hasYAxis: false,
    },
    panelLayout: [],
    topBarInterlock: {
      remote:     { interlockEnabled: true, fields: [] },
      scheduler:  { interlockEnabled: true, fields: [] },
      monitoring: { interlockEnabled: true, fields: [] },
      transfer:   { interlockEnabled: true, fields: [] },
      backup:     { interlockEnabled: true, fields: [] },
    },
    offsetConfig: { toolCount: 64, pageSize: 16 },
    counterConfig: { fields: [] },
    toolLifeConfig: { paths: [] },
    pushConfig: { conditions: [], messages: [] },
    createdAt: now,
    updatedAt: now,
    createdBy: '',
    isActive: true,
  };
}

// ── Zustand Store ─────────────────────────────────────────

export const useTemplateStore = create<TemplateState>((set, get) => ({
  templates: [],
  selectedTemplateId: null,

  loadTemplates: () => {
    const stored = loadFromStorage();
    if (get().templates.length === 0 && stored && stored.length > 0) {
      // 로컬 데이터 우선 (사용자 편집 내용 보존)
      const savedId = localStorage.getItem(SELECTED_KEY);
      const restoredId = stored.find(t => t.id === savedId)?.id ?? stored[0].id;
      set({ templates: stored.map((template) => ({ ...template, schedulerConfig: migrateSchedulerConfig(template.schedulerConfig) })), selectedTemplateId: restoredId });
    }

    void get().refreshTemplates().catch(() => undefined);
  },

  refreshTemplates: () => {
    const generation = templateReadGeneration;
    if (pendingRefresh?.generation === generation) return pendingRefresh.promise;
    const promise = templateApi.getAll()
      .then((res) => {
        if (!res.success || !Array.isArray(res.data)) throw new Error('템플릿 최신 설정을 확인하지 못했습니다.');
        if (generation !== templateReadGeneration) return;
        const serverTemplates = (res.data as CncTemplate[] | null);
        if (serverTemplates) {
          const migrated = serverTemplates.map((t) => ({
            ...t,
            topBarInterlock: migrateTopBarInterlock(t.topBarInterlock as unknown),
            schedulerConfig: migrateSchedulerConfig(t.schedulerConfig),
          })).map(t => {
            const previous = get().templates.find(p => p.id === t.id);
            return previous && JSON.stringify(previous) === JSON.stringify(t) ? previous : t;
          });
          migrated.push(...get().templates.filter(t => t.id.startsWith('tpl-')));
          saveToStorage(migrated);
          set((s) => ({
            templates: migrated,
            selectedTemplateId: migrated.find((t) => t.id === s.selectedTemplateId)
              ? s.selectedTemplateId
              : migrated[0]?.id ?? null,
          }));
        }
      }).finally(() => { if (pendingRefresh?.promise === promise) pendingRefresh = undefined; });
    pendingRefresh = { generation, promise };
    return promise;
  },

  selectTemplate: (id) => {
    if (id) localStorage.setItem(SELECTED_KEY, id);
    set({ selectedTemplateId: id });
  },

  createTemplate: () => {
    const tpl = createDefaultTemplate();
    const updated = [...get().templates, tpl];
    saveToStorage(updated);
    set({ templates: updated, selectedTemplateId: tpl.id });
    return tpl.id;
  },

  duplicateTemplate: (id) => {
    const src = get().templates.find(t => t.id === id);
    if (!src) return '';
    const now = new Date().toISOString();
    const localId = `tpl-${Date.now()}`;
    const dup: CncTemplate = {
      ...structuredClone(src),
        counterSourceKey: undefined,
      id: localId,
      templateId: `${src.templateId}-copy-${Date.now().toString().slice(-6)}`,
      name: src.name + ' (복제)',
      createdAt: now,
      updatedAt: now,
    };
    const updated = [...get().templates, dup];
    saveToStorage(updated);
    set({ templates: updated, selectedTemplateId: dup.id });

    syncCreateToServer(localId, dup, (serverId, serverUpdatedAt) => {
      set((s) => {
        const templates = s.templates.filter(t => t.id !== serverId).map(t => t.id === localId ? { ...t, id: serverId, updatedAt: serverUpdatedAt } : t);
        saveToStorage(templates);
        return {
          templates,
          selectedTemplateId: s.selectedTemplateId === localId ? serverId : s.selectedTemplateId,
        };
      });
    });

    return dup.id;
  },

  updateTemplate: async (id, updates) => {
    templateReadGeneration++;
    const updated = get().templates.map(t =>
      t.id === id ? { ...t, ...updates } : t
    );
    const tpl = updated.find(t => t.id === id);
    if (!tpl) return;

    if (id.startsWith('tpl-')) {
      saveToStorage(updated);
      set({ templates: updated });
      // 로컬 전용 템플릿 — 필수 필드가 채워지면 서버에 신규 생성
      if (tpl.templateId && tpl.name && tpl.systemInfo?.cncType && tpl.systemInfo?.seriesName) {
        syncCreateToServer(id, tpl, (serverId, serverUpdatedAt) => {
          set((s) => {
            const templates = s.templates.filter(t => t.id !== serverId).map(t => t.id === id ? { ...t, id: serverId, updatedAt: serverUpdatedAt } : t);
            saveToStorage(templates);
            return {
              templates,
              selectedTemplateId: s.selectedTemplateId === id ? serverId : s.selectedTemplateId,
            };
          });
        });
      }
    } else {
      // 서버에 이미 존재하는 템플릿 — 업데이트
      const saved = await templateApi.update(id, { ...tpl, expectedUpdatedAt: updates.updatedAt ?? tpl.updatedAt } as unknown as Record<string, unknown>);
      if (!saved.success) {
        if (['TEMPLATE_CONFLICT', 'TEMPLATE_FILE_PENDING'].includes(saved.error?.code ?? '')) void get().refreshTemplates().catch(() => undefined);
        throw new Error(saved.error?.message ?? '서버 저장 실패');
      }
      const savedTemplate = saved.data as CncTemplate | undefined;
      if (savedTemplate?.templateId !== tpl.templateId.trim().normalize('NFC')) {
        void get().refreshTemplates().catch(() => undefined);
        throw new Error('요청한 Template ID와 저장 결과가 다릅니다. 서버 버전과 최신 템플릿을 확인하세요.');
      }
      if (!savedTemplate?.updatedAt) throw new Error('저장된 템플릿 버전을 확인하지 못했습니다. 최신 설정을 다시 불러오세요.');
      templateReadGeneration++;
      try {
        const applied = await templateApi.reload(id);
        if (!applied.success) return { notifiedMachines: [], pendingMachines: ['적용 상태 확인 불가'] };
        return applied.data as { notifiedMachines: string[]; pendingMachines: string[] };
      } catch {
        // Saving succeeded even if the apply request lost its connection.
        return { notifiedMachines: [], pendingMachines: ['적용 상태 확인 불가'] };
      } finally {
        // Publish changed variable settings only after the apply attempt, so an
        // open monitor does not query the Agent with its previous configuration.
        templateReadGeneration++;
        const templates = get().templates.map(t => t.id === id && new Date(t.updatedAt).getTime() <= new Date(savedTemplate.updatedAt).getTime() ? savedTemplate : t);
        saveToStorage(templates);
        set({ templates });
      }
    }
  },

  deleteTemplate: (id) => {
    const updated = get().templates.filter(t => t.id !== id);
    saveToStorage(updated);
    const sel = get().selectedTemplateId === id
      ? (updated[0]?.id ?? null)
      : get().selectedTemplateId;
    set({ templates: updated, selectedTemplateId: sel });
  },

  importFromJsonc: (text) => {
    const parsed = parseJsonc(text);
    const now = new Date().toISOString();
    const base = createDefaultTemplate();
    // Merge parsed values over defaults
    const tpl: CncTemplate = {
      ...base,
      ...parsed as Partial<CncTemplate>,
        counterSourceKey: undefined,
      id: `tpl-${Date.now()}`,
      createdAt: now,
      updatedAt: now,
    };
    // Deep merge nested objects that might be partially filled
    if (parsed.systemInfo) tpl.systemInfo = { ...base.systemInfo, ...(parsed.systemInfo as Partial<SystemInfo>) };
    if (parsed.axisConfig) tpl.axisConfig = { ...base.axisConfig, ...(parsed.axisConfig as Partial<AxisConfig>) };
    if (parsed.pmcMap) {
      const pm = parsed.pmcMap as Partial<PmcMap>;
      tpl.pmcMap = {
        interlock: { ...base.pmcMap.interlock, ...pm.interlock },
        status: { ...base.pmcMap.status, ...pm.status },
        control: { ...base.pmcMap.control, ...pm.control },
        counters: { ...base.pmcMap.counters, ...pm.counters },
        scheduler: { ...base.pmcMap.scheduler, ...pm.scheduler },
      };
    }
    if (parsed.virtualPanel) {
      const vp = parsed.virtualPanel as Partial<VirtualPanel>;
      tpl.virtualPanel = {
        modeKeys: { ...base.virtualPanel.modeKeys, ...vp.modeKeys },
        controlKeys: { ...base.virtualPanel.controlKeys, ...vp.controlKeys },
        toggleKeys: { ...base.virtualPanel.toggleKeys, ...vp.toggleKeys },
        overrides: { ...base.virtualPanel.overrides, ...vp.overrides },
      };
    }
    if (parsed.schedulerConfig) tpl.schedulerConfig = { ...base.schedulerConfig, ...(parsed.schedulerConfig as Partial<SchedulerConfig>) };
    if (parsed.capabilities) tpl.capabilities = { ...base.capabilities, ...(parsed.capabilities as Partial<Capabilities>) };

    const updated = [...get().templates, tpl];
    saveToStorage(updated);
    set({ templates: updated, selectedTemplateId: tpl.id });
    return tpl.id;
  },

  exportToJsonc: (id) => {
    const tpl = get().templates.find(t => t.id === id);
    if (!tpl) return '';
    // Export without internal id field
    const { id: _id, counterSourceKey: _counterSourceKey, ...exportData } = tpl;
    return JSON.stringify(exportData, null, 2);
  },
}));

// ── Selector Hooks ────────────────────────────────────────
export const useSelectedTemplate = () =>
  useTemplateStore(s => s.templates.find(t => t.id === s.selectedTemplateId) ?? null);
