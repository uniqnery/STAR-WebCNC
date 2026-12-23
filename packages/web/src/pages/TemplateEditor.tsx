import { Link } from 'react-router-dom';
// Template Editor - 숨김 경로 관리 도구 (/admin/templates)
// HQ_ENGINEER 전용: 장비 템플릿 작성/편집/Import/Export

import { useState, useEffect, useCallback, useRef, type ReactNode } from 'react';
import { templateApi } from '../lib/api';
import { useAuthStore } from '../stores/authStore';
import {
  useTemplateStore,
  useSelectedTemplate,
  type CncTemplate,
  type PmcAddress,
  type ToolLifeColumn,
  type ToolLifeEntry,
  type ToolLifePathConfig,
  type PushConfig,
  type PushMessageConfig,
  type PushConditionConfig,
} from '../stores/templateStore';

// ═══════════════════════════════════════════════════════════
//  Utility: Nested field update via dot-notation path
// ═══════════════════════════════════════════════════════════

function setNestedValue(obj: Record<string, unknown>, path: string, value: unknown) {
  const keys = path.split('.');
  let cur: Record<string, unknown> = obj;
  for (let i = 0; i < keys.length - 1; i++) {
    if (cur[keys[i]] === undefined || cur[keys[i]] === null || typeof cur[keys[i]] !== 'object') {
      cur[keys[i]] = {};
    }
    cur = cur[keys[i]] as Record<string, unknown>;
  }
  cur[keys[keys.length - 1]] = value;
}



// ═══════════════════════════════════════════════════════════
//  Sub-Components (local)
// ═══════════════════════════════════════════════════════════

const PMC_TYPES = ['R', 'D', 'E', 'G', 'Y', 'X', 'F', 'K', 'A', 'C', 'T'] as const;
const DATA_TYPES = ['bit', 'byte', 'word', 'dword'] as const;

// ── PmcAddressField ───────────────────────────────────────
function PmcAddressField({ label, description, value, onChange }: {
  label: string;
  description?: string;
  value: PmcAddress | null;
  onChange: (v: PmcAddress | null) => void;
}) {
  if (value === null) {
    return (
      <div className="flex items-center gap-3 py-1.5">
        <span className="w-36 text-xs text-slate-600 truncate" title={description}>{label}</span>
        <span className="text-xs text-gray-600 italic">미설정</span>
        <button
          onClick={() => onChange({ type: 'R', address: 0, bit: 0, dataType: 'bit' })}
          className="px-2 py-0.5 text-[10px] bg-slate-100 text-slate-700 rounded hover:bg-slate-100"
        >+ 설정</button>
        {description && <span className="text-[10px] text-gray-600 truncate">{description}</span>}
      </div>
    );
  }

  return (
    <div className="flex items-center gap-2 py-1.5">
      <span className="w-36 text-xs text-slate-700 truncate" title={description}>{label}</span>
      <select
        value={value.type}
        onChange={e => onChange({ ...value, type: e.target.value as PmcAddress['type'] })}
        className="w-14 px-1 py-1 text-xs bg-slate-100 border border-slate-300 rounded text-slate-900"
      >
        {PMC_TYPES.map(t => <option key={t} value={t}>{t}</option>)}
      </select>
      <input
        type="number"
        value={value.address}
        onChange={e => onChange({ ...value, address: Number(e.target.value) })}
        className="w-20 px-2 py-1 text-xs bg-slate-100 border border-slate-300 rounded text-slate-900 font-mono [appearance:textfield]"
        placeholder="주소"
      />
      <span className="text-gray-500 text-xs">.</span>
      <input
        type="number"
        min={0}
        max={7}
        value={value.bit}
        onChange={e => onChange({ ...value, bit: Number(e.target.value) })}
        disabled={value.dataType !== 'bit'}
        className="w-10 px-1 py-1 text-xs bg-slate-100 border border-slate-300 rounded text-slate-900 font-mono disabled:opacity-40 [appearance:textfield]"
      />
      <select
        value={value.dataType}
        onChange={e => onChange({ ...value, dataType: e.target.value as PmcAddress['dataType'] })}
        className="w-16 px-1 py-1 text-xs bg-slate-100 border border-slate-300 rounded text-slate-900"
      >
        {DATA_TYPES.map(t => <option key={t} value={t}>{t}</option>)}
      </select>
      <button
        onClick={() => onChange(null)}
        className="px-1.5 py-0.5 text-[10px] text-red-700 hover:text-red-300"
        title="제거"
      >x</button>
    </div>
  );
}

// ── CollapsibleSection ────────────────────────────────────
function CollapsibleSection({ title, expanded, onToggle, children }: {
  title: string;
  expanded: boolean;
  onToggle: () => void;
  children: ReactNode;
}) {
  return (
    <div className="mb-3 bg-white rounded-lg overflow-hidden">
      <button
        onClick={onToggle}
        className="w-full flex items-center gap-2 px-4 py-2.5 text-left text-sm font-semibold text-slate-800 hover:bg-slate-100"
      >
        <span className="text-[10px] text-gray-500">{expanded ? '▼' : '▶'}</span>
        {title}
      </button>
      {expanded && (
        <div className="px-4 pb-4 border-t border-slate-200">
          {children}
        </div>
      )}
    </div>
  );
}

// ── TextInput ─────────────────────────────────────────────
function TextInput({ label, value, onChange, placeholder, mono, wide }: {
  label: string; value: string; onChange: (v: string) => void;
  placeholder?: string; mono?: boolean; wide?: boolean;
}) {
  return (
    <div className={wide ? 'col-span-2' : ''}>
      <label className="block text-xs font-medium text-slate-600 mb-1">{label}</label>
      <input
        type="text"
        value={value}
        onChange={e => onChange(e.target.value)}
        placeholder={placeholder}
        className={`w-full px-3 py-2 text-sm bg-slate-100 border border-slate-300 rounded-lg text-white placeholder-gray-500 ${mono ? 'font-mono' : ''}`}
      />
    </div>
  );
}

// ── NumberInput ───────────────────────────────────────────
function NumberInput({ label, value, onChange, min, max }: {
  label: string; value: number; onChange: (v: number) => void; min?: number; max?: number;
}) {
  return (
    <div>
      <label className="block text-xs font-medium text-slate-600 mb-1">{label}</label>
      <input
        type="number"
        value={value}
        onChange={e => onChange(Number(e.target.value))}
        min={min}
        max={max}
        className="w-full px-3 py-2 text-sm bg-slate-100 border border-slate-300 rounded-lg text-slate-900 font-mono [appearance:textfield]"
      />
    </div>
  );
}

// ── Toggle ────────────────────────────────────────────────
function Toggle({ label, value, onChange, description }: {
  label: string; value: boolean; onChange: (v: boolean) => void; description?: string;
}) {
  return (
    <div className="flex items-center justify-between py-1.5">
      <div>
        <span className="text-sm text-slate-800">{label}</span>
        {description && <p className="text-[10px] text-gray-500">{description}</p>}
      </div>
      <button
        onClick={() => onChange(!value)}
        className={`relative w-10 h-5 rounded-full transition-colors ${value ? 'bg-blue-600' : 'bg-slate-200'}`}
      >
        <span className={`absolute top-0.5 left-0.5 w-4 h-4 rounded-full bg-white transition-transform ${value ? 'translate-x-5' : ''}`} />
      </button>
    </div>
  );
}

// ── TagInput (축 이름, 옵션 등) ────────────────────────────
function TagInput({ label, tags, onChange, placeholder }: {
  label: string; tags: string[]; onChange: (v: string[]) => void; placeholder?: string;
}) {
  const [input, setInput] = useState('');

  const addTag = () => {
    const v = input.trim().toUpperCase();
    if (v && !tags.includes(v)) {
      onChange([...tags, v]);
    }
    setInput('');
  };

  return (
    <div>
      <label className="block text-xs font-medium text-slate-600 mb-1">{label}</label>
      <div className="flex flex-wrap items-center gap-1 p-2 bg-slate-100 border border-slate-300 rounded-lg min-h-[36px]">
        {tags.map(tag => (
          <span key={tag} className="flex items-center gap-1 px-2 py-0.5 text-xs bg-slate-200 text-slate-800 rounded">
            {tag}
            <button onClick={() => onChange(tags.filter(t => t !== tag))} className="text-slate-600 hover:text-red-400">x</button>
          </span>
        ))}
        <input
          type="text"
          value={input}
          onChange={e => setInput(e.target.value)}
          onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); addTag(); } }}
          onBlur={addTag}
          placeholder={tags.length === 0 ? placeholder : ''}
          className="flex-1 min-w-[60px] bg-transparent text-sm text-slate-900 outline-none placeholder-gray-500"
        />
      </div>
    </div>
  );
}

// ═══════════════════════════════════════════════════════════
//  Section Renderers
// ═══════════════════════════════════════════════════════════

// ── Section 1: Metadata ──────────────────────────────────
function SectionMetadata({ data, update }: { data: CncTemplate; update: (path: string, v: unknown) => void }) {
  return (
    <div className="grid grid-cols-2 gap-4 pt-3">
      <TextInput label="Template ID" value={data.templateId} onChange={v => update('templateId', v)} placeholder="FANUC_0iTF_SR20J_v1" mono />
      <TextInput label="Version" value={data.version} onChange={v => update('version', v)} placeholder="1.0.0" mono />
      <TextInput label="표시명" value={data.name} onChange={v => update('name', v)} placeholder="Star SR-20J Type C (FANUC 0i-TF)" />
      <TextInput label="설명" value={data.description} onChange={v => update('description', v)} placeholder="템플릿 설명 (선택)" />
    </div>
  );
}

// ── Equipment photo (dashboard machine detail) ──────────
const PHOTO_MAX_SIDE = 1600;
/** Shrinks large photos in the browser so phone originals upload quickly and stay under the server limit. */
async function preparePhoto(file: File): Promise<{ blob: Blob; name: string }> {
  const bitmap = await createImageBitmap(file);
  try {
    const scale = Math.min(1, PHOTO_MAX_SIDE / Math.max(bitmap.width, bitmap.height));
    if (scale === 1 && file.size <= 3 * 1024 * 1024) return { blob: file, name: file.name };
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    const context = canvas.getContext('2d');
    if (!context) throw new Error('canvas unavailable');
    context.fillStyle = '#ffffff';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.86));
    if (!blob) throw new Error('encode failed');
    return { blob, name: file.name.replace(/\.[^.]+$/, '') + '.jpg' };
  } finally {
    bitmap.close();
  }
}

function PhotoField({ templateUuid, value, onChange }: { templateUuid: string; value: string; onChange: (value: string) => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ error: boolean; text: string } | null>(null);
  const [broken, setBroken] = useState(false);
  useEffect(() => { setBroken(false); }, [value]);
  const uploaded = value.startsWith(`/api/templates/${templateUuid}/photo`);

  const upload = async (file: File) => {
    setBusy(true); setMessage(null);
    try {
      const photo = await preparePhoto(file);
      const response = await templateApi.uploadPhoto(templateUuid, photo.blob, photo.name);
      if (!response.success || !response.data?.photoUrl) throw new Error(response.error?.message || '사진을 올리지 못했습니다.');
      onChange(response.data.photoUrl);
      setMessage({ error: false, text: '사진을 올렸습니다. 템플릿 저장을 눌러야 대시보드에 반영됩니다.' });
    } catch (error) {
      setMessage({ error: true, text: error instanceof Error && error.message !== 'canvas unavailable' && error.message !== 'encode failed'
        ? error.message : '사진을 읽지 못했습니다. JPG, PNG, WebP 파일인지 확인하세요.' });
    } finally {
      setBusy(false);
      if (input.current) input.current.value = '';
    }
  };

  const remove = async () => {
    if (!window.confirm('장비 사진을 삭제할까요?')) return;
    setBusy(true); setMessage(null);
    try {
      if (uploaded) {
        const response = await templateApi.deletePhoto(templateUuid);
        if (!response.success) throw new Error(response.error?.message || '사진을 삭제하지 못했습니다.');
      }
      onChange('');
      setMessage({ error: false, text: '사진을 지웠습니다. 템플릿 저장을 눌러야 대시보드에 반영됩니다.' });
    } catch (error) {
      setMessage({ error: true, text: error instanceof Error ? error.message : '사진을 삭제하지 못했습니다.' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="col-span-2">
      <label className="block text-xs font-medium text-slate-600 mb-1">장비 사진 (대시보드 상세보기)</label>
      <div className="flex items-start gap-3">
        <div className="w-28 h-20 shrink-0 rounded border border-slate-300 bg-slate-50 flex items-center justify-center overflow-hidden">
          {value && !broken
            ? <img src={value} alt="장비 사진 미리보기" className="max-w-full max-h-full object-contain" onError={() => setBroken(true)} referrerPolicy="no-referrer" />
            : <span className="text-[10px] text-slate-500">{value ? '불러오기 실패' : '사진 없음'}</span>}
        </div>
        <div className="flex-1 min-w-0 space-y-2">
          <div className="flex flex-wrap gap-2">
            <input ref={input} type="file" accept="image/jpeg,image/png,image/webp" className="hidden"
              onChange={event => { const file = event.target.files?.[0]; if (file) void upload(file); }} />
            <button type="button" disabled={busy} onClick={() => input.current?.click()}
              className="px-3 py-1.5 text-xs bg-blue-600 text-white rounded hover:bg-blue-700 disabled:opacity-40">
              {busy ? '처리 중…' : value ? '사진 바꾸기' : '사진 올리기'}
            </button>
            {value && <button type="button" disabled={busy} onClick={() => void remove()}
              className="px-3 py-1.5 text-xs bg-slate-100 text-slate-700 rounded border border-slate-300 hover:bg-slate-200 disabled:opacity-40">삭제</button>}
          </div>
          <input type="text" value={value} onChange={event => onChange(event.target.value)} placeholder="또는 주소 직접 입력: https://… 또는 /images/…"
            className="w-full px-3 py-1.5 text-xs bg-slate-100 border border-slate-300 rounded-lg text-slate-900 font-mono placeholder-slate-500" />
          <p className="text-[11px] text-slate-500">JPG·PNG·WebP, 10MB까지. 긴 변 1600px보다 크면 자동으로 줄여 올립니다. 같은 템플릿을 쓰는 장비가 모두 이 사진을 씁니다.</p>
          {message && <p role="status" className={`text-[11px] ${message.error ? 'text-red-600' : 'text-emerald-700'}`}>{message.text}</p>}
        </div>
      </div>
    </div>
  );
}

// ── Section 2: System Info ───────────────────────────────
function SectionSystemInfo({ data, update }: { data: CncTemplate; update: (path: string, v: unknown) => void }) {
  const si = data.systemInfo;
  return (
    <div className="grid grid-cols-2 gap-4 pt-3">
      <div>
        <label className="block text-xs font-medium text-slate-600 mb-1">CNC 제조사</label>
        <select
          value={si.cncType}
          onChange={e => update('systemInfo.cncType', e.target.value)}
          className="w-full px-3 py-2 text-sm bg-slate-100 border border-slate-300 rounded-lg text-slate-900"
        >
          <option value="FANUC">FANUC</option>
          <option value="MITSUBISHI">MITSUBISHI</option>
          <option value="SIEMENS">SIEMENS</option>
        </select>
      </div>
      <TextInput label="컨트롤러 시리즈" value={si.seriesName} onChange={v => update('systemInfo.seriesName', v)} placeholder="0i-TF" />
      <TextInput label="장비 모델명" value={si.modelName} onChange={v => update('systemInfo.modelName', v)} placeholder="SB-20R2" />
      <PhotoField templateUuid={data.id} value={si.photoUrl ?? ''} onChange={value => update('systemInfo.photoUrl', value)} />
      <NumberInput label="계통 수 (Path)" value={si.maxPaths} onChange={v => update('systemInfo.maxPaths', v)} min={1} max={3} />
      <div className="col-span-2">
        <TagInput label="장착 옵션" tags={si.supportedOptions} onChange={v => update('systemInfo.supportedOptions', v)} placeholder="예: PMC-SA1 (Enter로 추가)" />
      </div>
    </div>
  );
}

// ── Section 3: Axis Config ───────────────────────────────
function SectionAxisConfig({ data, update }: { data: CncTemplate; update: (path: string, v: unknown) => void }) {
  const ac = data.axisConfig;
  const maxPaths = data.systemInfo.maxPaths;

  const renderPath = (pathKey: string, cfg: typeof ac.path1, label: string, disabled?: boolean) => (
    <div key={pathKey} className={`p-3 bg-slate-100 rounded-lg ${disabled ? 'opacity-40' : ''}`}>
      <h4 className="text-xs font-semibold text-slate-700 mb-2">{label}</h4>
      {disabled ? (
        <p className="text-xs text-gray-500 italic">이 계통은 사용하지 않습니다 (maxPaths={maxPaths})</p>
      ) : (
        <div className="space-y-3">
          <TagInput label="축 이름 (순서대로)" tags={cfg.axes ?? []} onChange={v => update(`axisConfig.${pathKey}.axes`, v)} placeholder="X, Z, C, Y..." />
          <div className="grid grid-cols-2 gap-3">
            <TextInput label="스핀들 이름" value={cfg.spindleName ?? ''} onChange={v => update(`axisConfig.${pathKey}.spindleName`, v)} placeholder="S1" />
            <TextInput label="공구 번호 범위" value={cfg.toolPrefix ?? ''} onChange={v => update(`axisConfig.${pathKey}.toolPrefix`, v)} placeholder="T0100 ~ T1200" />
          </div>
        </div>
      )}
    </div>
  );

  return (
    <div className="space-y-3 pt-3">
      {renderPath('path1', ac.path1, 'Path 1 (주축)')}
      {renderPath('path2', ac.path2, 'Path 2 (부축)')}
      {renderPath('path3', ac.path3, 'Path 3', maxPaths < 3)}
    </div>
  );
}

// ── Section 4: PMC Map ───────────────────────────────────
function SectionPmcMap({ data, update }: { data: CncTemplate; update: (path: string, v: unknown) => void }) {
  const pm = data.pmcMap;
  const [sub, setSub] = useState<Record<string, boolean>>({
    interlock: true, status: false, control: false, counters: false, scheduler: false,
  });
  const toggleSub = (k: string) => setSub(p => ({ ...p, [k]: !p[k] }));

  const INTERLOCK_FIELDS: [string, string][] = [
    ['doorClosed', '안전 도어 닫힘'],
    ['chuckClamped', '척 클램프 완료'],
    ['spindleStopped', '스핀들 정지'],
    ['coolantLevel', '쿨런트 잔량'],
  ];
  const STATUS_FIELDS: [string, string][] = [
    ['operationMode', '운전 모드'],
    ['cycleRunning', '사이클 실행 중'],
    ['alarmActive', '알람 발생'],
    ['emergencyStop', '비상정지'],
    ['programEnd', '프로그램 종료'],
  ];
  const CONTROL_FIELDS: [string, string][] = [
    ['cycleStart', '사이클 스타트'],
    ['feedHold', '피드 홀드'],
    ['singleBlock', '싱글 블록'],
    ['reset', 'CNC 리셋'],
  ];
  const COUNTER_FIELDS: [string, string][] = [
    ['partCount', '생산 카운터'],
    ['targetCount', '목표 수량'],
    ['cycleTime', '사이클 타임'],
  ];
  const SCHED_FIELDS: [string, string][] = [
    ['loadable', '로딩 가능 신호'],
    ['dataReady', '데이터 준비 완료'],
    ['m20Complete', 'M20 완료 신호'],
  ];

  const renderGroup = (groupKey: string, title: string, fields: [string, string][], obj: Record<string, PmcAddress | null>) => (
    <div key={groupKey} className="mb-2">
      <button onClick={() => toggleSub(groupKey)} className="flex items-center gap-2 text-xs font-semibold text-slate-600 py-1.5 hover:text-gray-300">
        <span className="text-[9px]">{sub[groupKey] ? '▼' : '▶'}</span> {title}
      </button>
      {sub[groupKey] && (
        <div className="ml-2 border-l border-slate-200 pl-3">
          {fields.map(([key, desc]) => (
            <PmcAddressField
              key={key}
              label={key}
              description={desc}
              value={obj[key] ?? null}
              onChange={v => update(`pmcMap.${groupKey}.${key}`, v)}
            />
          ))}
        </div>
      )}
    </div>
  );

  return (
    <div className="pt-2">
      <p className="text-[10px] text-gray-500 mb-3">PMC 주소 형식: [영역] [바이트주소] [.비트] [데이터타입]</p>
      {renderGroup('interlock', '4-1. 인터록(안전) 신호', INTERLOCK_FIELDS, pm.interlock as unknown as Record<string, PmcAddress | null>)}
      {renderGroup('status', '4-2. 상태 신호 (CNC → 웹)', STATUS_FIELDS, pm.status as unknown as Record<string, PmcAddress | null>)}
      {renderGroup('control', '4-3. 제어 신호 (웹 → CNC)', CONTROL_FIELDS, pm.control as unknown as Record<string, PmcAddress | null>)}
      {renderGroup('counters', '4-4. 카운터/데이터', COUNTER_FIELDS, pm.counters as unknown as Record<string, PmcAddress | null>)}
      {renderGroup('scheduler', '4-5. 스케줄러 전용 신호', SCHED_FIELDS, pm.scheduler as unknown as Record<string, PmcAddress | null>)}
    </div>
  );
}

// ── Section 5: Scheduler Config ─────────────────────────
function SectionSchedulerConfig({ data, update }: { data: CncTemplate; update: (path: string, v: unknown) => void }) {
  const sc = data.schedulerConfig;
  const cd = sc.countDisplay;
  return (
    <div className="space-y-4 pt-3">
      {/* COUNT / PRESET / CYCLE TIME */}
      <div>
        <p className="text-xs text-slate-600 font-semibold mb-2 uppercase tracking-wide">카운트 / 프리셋 / 사이클타임</p>
        <div className="grid grid-cols-2 gap-4">
          {/* COUNT */}
          <div className="col-span-2 grid grid-cols-2 gap-2 bg-[var(--operator-canvas)]/40 rounded p-3">
            <p className="col-span-2 text-xs text-blue-700 font-medium mb-1">COUNT (현재 생산 수량)</p>
            <div className="flex items-center gap-2">
              <span className="text-xs text-slate-700 w-20 shrink-0">변수 타입</span>
              <select
                value={cd.countVarType}
                onChange={e => update('schedulerConfig.countDisplay.countVarType', e.target.value)}
                className="flex-1 px-2 py-1 text-xs bg-slate-100 border border-slate-300 rounded text-slate-900"
              >
                <option value="macro">커스텀 변수 (#)</option>
                <option value="pcode">P코드 (cnc_rdpmacro)</option>
              </select>
            </div>
            <NumberInput label="변수 번호 (#)" value={cd.countMacroNo} onChange={v => update('schedulerConfig.countDisplay.countMacroNo', v)} />
          </div>
          {/* PRESET */}
          <div className="col-span-2 grid grid-cols-2 gap-2 bg-[var(--operator-canvas)]/40 rounded p-3">
            <p className="col-span-2 text-xs text-green-800 font-medium mb-1">PRESET (목표 수량)</p>
            <div className="flex items-center gap-2">
              <span className="text-xs text-slate-700 w-20 shrink-0">변수 타입</span>
              <select
                value={cd.presetVarType}
                onChange={e => update('schedulerConfig.countDisplay.presetVarType', e.target.value)}
                className="flex-1 px-2 py-1 text-xs bg-slate-100 border border-slate-300 rounded text-slate-900"
              >
                <option value="macro">커스텀 변수 (#)</option>
                <option value="pcode">P코드 (cnc_rdpmacro)</option>
              </select>
            </div>
            <NumberInput label="변수 번호 (#)" value={cd.presetMacroNo} onChange={v => update('schedulerConfig.countDisplay.presetMacroNo', v)} />
          </div>
          {/* MACHINE COUNTER ENABLE */}
          <div className="col-span-2 grid grid-cols-2 gap-2 bg-[var(--operator-canvas)]/40 rounded p-3">
            <p className="col-span-2 text-xs text-amber-800 font-medium mb-1">설비 자체 카운터 ON/OFF</p>
            <div className="flex items-center gap-2">
              <span className="text-xs text-slate-700 w-20 shrink-0">변수 타입</span>
              <select value={cd.counterEnableVarType} onChange={e => update('schedulerConfig.countDisplay.counterEnableVarType', e.target.value)} className="flex-1 px-2 py-1 text-xs bg-slate-100 border border-slate-300 rounded text-slate-900">
                <option value="macro">커스텀 변수 (#)</option>
                <option value="pcode">P코드 (cnc_rdpmacro)</option>
              </select>
            </div>
            <NumberInput label="변수 번호 (#)" value={cd.counterEnableMacroNo} onChange={v => update('schedulerConfig.countDisplay.counterEnableMacroNo', v)} />
            <NumberInput label="ON 값" value={cd.counterEnableOnValue} onChange={v => update('schedulerConfig.countDisplay.counterEnableOnValue', v)} />
            <NumberInput label="OFF 값" value={cd.counterEnableOffValue} onChange={v => update('schedulerConfig.countDisplay.counterEnableOffValue', v)} />
          </div>
          {/* CYCLE TIME */}
          <div className="col-span-2 grid grid-cols-2 gap-2 bg-[var(--operator-canvas)]/40 rounded p-3">
            <p className="col-span-2 text-xs text-amber-800 font-medium mb-1">CYCLE TIME (PMC D 어드레스)</p>
            <TextInput label="8비트 초 주소" value={cd.cycleTimeHmsStartAddr ?? ''} onChange={v => update('schedulerConfig.countDisplay.cycleTimeHmsStartAddr', v)} placeholder="D97" mono />
            {!cd.cycleTimeHmsStartAddr?.trim() && <TextInput label="PMC 주소" value={cd.cycleTimeAddr} onChange={v => update('schedulerConfig.countDisplay.cycleTimeAddr', v)} placeholder="D96" mono />}
            {!cd.cycleTimeHmsStartAddr?.trim() && <div className="flex items-center gap-2">
              <span className="text-xs text-slate-700 w-20 shrink-0">배수 (ms)</span>
              <select
                value={cd.cycleTimeMultiplier}
                onChange={e => update('schedulerConfig.countDisplay.cycleTimeMultiplier', Number(e.target.value))}
                className="flex-1 px-2 py-1 text-xs bg-slate-100 border border-slate-300 rounded text-slate-900"
              >
                <option value={4}>×4 ms (파라미터 11930=4ms)</option>
                <option value={8}>×8 ms (파라미터 11930=8ms)</option>
              </select>
            </div>}
          </div>
        </div>
      </div>

      {/* 스케줄러 신호 */}
      <div>
        <p className="text-xs text-slate-600 font-semibold mb-2 uppercase tracking-wide">스케줄러 신호</p>
        <div className="grid grid-cols-2 gap-4">
          <div className="col-span-2">
            <TextInput label="사이클 스타트 출력 *필수" value={sc.cycleStartAddr ?? ''} onChange={v => update('schedulerConfig.cycleStartAddr', v)} placeholder="R6105.4" mono />
            {!sc.cycleStartAddr && (
              <p className="mt-1 text-xs text-red-700">미설정 시 스케줄러 START가 거부됩니다.</p>
            )}
          </div>
          <TextInput label="M20 감지 주소" value={sc.m20Addr} onChange={v => update('schedulerConfig.m20Addr', v)} placeholder="R6002.4" mono />
          <TextInput label="RESET 신호 주소" value={sc.resetAddr} onChange={v => update('schedulerConfig.resetAddr', v)} placeholder="R6103.0" mono />
          <TextInput label="원사이클 스톱 출력" value={sc.oneCycleStopAddr} onChange={v => update('schedulerConfig.oneCycleStopAddr', v)} placeholder="R0000.0" mono />
          <TextInput label="원사이클 스톱 상태" value={sc.oneCycleStopStatusAddr} onChange={v => update('schedulerConfig.oneCycleStopStatusAddr', v)} placeholder="R0000.0" mono />
          <TextInput label="MAIN HEAD 출력" value={sc.mainHeadAddr} onChange={v => update('schedulerConfig.mainHeadAddr', v)} placeholder="R0000.0" mono />
          <TextInput label="MAIN HEAD 상태" value={sc.mainHeadStatusAddr} onChange={v => update('schedulerConfig.mainHeadStatusAddr', v)} placeholder="R0000.0" mono />
          <TextInput label="SUB HEAD 출력" value={sc.subHeadAddr} onChange={v => update('schedulerConfig.subHeadAddr', v)} placeholder="R0000.0" mono />
          <TextInput label="SUB HEAD 상태" value={sc.subHeadStatusAddr} onChange={v => update('schedulerConfig.subHeadStatusAddr', v)} placeholder="R0000.0" mono />
          <TextInput label="path2 only 확인 주소" value={sc.path2OnlyConfirmAddr} onChange={v => update('schedulerConfig.path2OnlyConfirmAddr', v)} placeholder="R0000.0" mono />
          <NumberInput label="큐 최대 크기" value={sc.maxQueueSize} onChange={v => update('schedulerConfig.maxQueueSize', v)} min={1} max={100} />
        </div>
      </div>
    </div>
  );
}

// ── Section 6: Tool Life Config ──────────────────────────

const VAR_TYPE_OPTIONS = [
  { value: 'macro', label: '커스텀 변수 (#)', prefix: '#' },
  { value: 'pcode', label: 'P코드 변수 (P)',  prefix: 'P' },
  { value: 'ddata', label: 'D데이터 (D)',      prefix: 'D' },
] as const;

function uid() { return `tl-${Date.now()}-${Math.random().toString(36).slice(2,6)}`; }

function ToolPathTab({
  pathCfg,
  onUpdate,
}: {
  pathCfg: ToolLifePathConfig;
  onUpdate: (cfg: ToolLifePathConfig) => void;
}) {
  const cols = pathCfg.columns;
  const entries = pathCfg.entries;

  // ── Column helpers ──
  const addCol = () => onUpdate({
    ...pathCfg,
    columns: [...cols, { key: `col${cols.length + 1}`, label: 'NEW', varType: 'macro', readonly: false }],
  });
  const updateCol = (i: number, patch: Partial<ToolLifeColumn>) => {
    const next = cols.map((c, idx) => idx === i ? { ...c, ...patch } : c);
    onUpdate({ ...pathCfg, columns: next });
  };
  const removeCol = (i: number) => onUpdate({ ...pathCfg, columns: cols.filter((_, idx) => idx !== i) });

  // ── Entry helpers ──
  const addEntry = () => onUpdate({
    ...pathCfg,
    entries: [
      ...entries,
      { id: uid(), toolNo: '', isSeparator: false, varNos: Object.fromEntries(cols.map(c => [c.key, 0])) },
    ],
  });
  const addSeparator = () => onUpdate({
    ...pathCfg,
    entries: [...entries, { id: uid(), toolNo: '', isSeparator: true, varNos: {} }],
  });
  const updateEntry = (i: number, patch: Partial<ToolLifeEntry>) => {
    const next = entries.map((e, idx) => idx === i ? { ...e, ...patch } : e);
    onUpdate({ ...pathCfg, entries: next });
  };
  const updateVarNo = (entryIdx: number, colKey: string, val: number) => {
    const e = entries[entryIdx];
    const next = entries.map((en, idx) =>
      idx === entryIdx ? { ...en, varNos: { ...en.varNos, [colKey]: val } } : en,
    );
    onUpdate({ ...pathCfg, entries: next });
    void e; // suppress unused warning
  };
  const removeEntry = (i: number) => onUpdate({ ...pathCfg, entries: entries.filter((_, idx) => idx !== i) });
  const moveEntry = (i: number, dir: -1 | 1) => {
    const j = i + dir;
    if (j < 0 || j >= entries.length) return;
    const next = [...entries];
    [next[i], next[j]] = [next[j], next[i]];
    onUpdate({ ...pathCfg, entries: next });
  };

  return (
    <div className="space-y-4">
      {/* ── 컬럼 정의 ── */}
      <div>
        <div className="flex items-center justify-between mb-2">
          <h4 className="text-xs font-semibold text-slate-700">
            컬럼 정의
            <span className="text-gray-500 font-normal ml-1.5 text-[10px]">변수 종류·번호 구조를 먼저 정의하세요</span>
          </h4>
          <div className="flex gap-2">
            {cols.length === 0 && (
              <button
                onClick={() => onUpdate({
                  ...pathCfg,
                  columns: [
                    { key: 'preset', label: 'PRESET', varType: 'macro', readonly: false, unit: '회' },
                    { key: 'count',  label: 'COUNT',  varType: 'macro', readonly: true },
                  ],
                })}
                className="text-xs text-emerald-400 hover:text-emerald-300 border border-emerald-700 px-2 py-0.5 rounded"
              >
                기본 추가 (PRESET+COUNT)
              </button>
            )}
            <button onClick={addCol} className="text-xs text-blue-700 hover:text-blue-300">+ 컬럼 추가</button>
          </div>
        </div>
        {cols.length === 0 ? (
          <p className="text-xs text-gray-600 italic">컬럼이 없으면 공구별 변수 번호를 입력할 수 없습니다. 먼저 컬럼을 추가하세요.</p>
        ) : (
          <div className="border border-slate-200 rounded-lg overflow-hidden">
            <table className="w-full text-xs">
              <thead>
                <tr className="bg-white border-b border-slate-200 text-[10px] text-slate-600">
                  <th className="px-2 py-2 text-left w-24">Key</th>
                  <th className="px-2 py-2 text-left w-28">표시명</th>
                  <th className="px-2 py-2 text-left w-36">변수 종류</th>
                  <th className="px-2 py-2 text-left w-24">데이터 폭</th>
                  <th className="px-2 py-2 text-center w-16">읽기전용</th>
                  <th className="px-2 py-2 text-left w-16">단위</th>
                  <th className="px-2 py-2 w-6" />
                </tr>
              </thead>
              <tbody>
                {cols.map((col, i) => (
                  <tr key={i} className="border-b border-slate-200 last:border-0 hover:bg-slate-100/40">
                    <td className="px-2 py-1.5">
                      <input value={col.key} onChange={e => updateCol(i, { key: e.target.value })}
                        className="w-full px-2 py-1 bg-white border border-slate-200 rounded text-slate-900 font-mono text-xs focus:border-blue-500 focus:outline-none" placeholder="preset" />
                    </td>
                    <td className="px-2 py-1.5">
                      <input value={col.label} onChange={e => updateCol(i, { label: e.target.value })}
                        className="w-full px-2 py-1 bg-white border border-slate-200 rounded text-slate-900 text-xs focus:border-blue-500 focus:outline-none" placeholder="PRESET" />
                    </td>
                    <td className="px-2 py-1.5">
                      <select value={col.varType} onChange={e => {
                        const vt = e.target.value as ToolLifeColumn['varType'];
                        // macro/pcode는 cnc_rdmacro → dataType 불필요, ddata만 byte/word/dword 선택
                        updateCol(i, { varType: vt, dataType: vt === 'ddata' ? (col.dataType ?? 'word') : undefined });
                      }}
                        className="w-full px-2 py-1 bg-white border border-slate-200 rounded text-slate-900 text-xs focus:border-blue-500 focus:outline-none">
                        {VAR_TYPE_OPTIONS.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
                      </select>
                    </td>
                    <td className="px-2 py-1.5">
                      {col.varType === 'ddata' ? (
                        <select
                          value={col.dataType ?? 'word'}
                          onChange={e => updateCol(i, { dataType: e.target.value as ToolLifeColumn['dataType'] })}
                          className="w-full px-2 py-1 bg-white border border-slate-200 rounded text-slate-900 text-xs focus:border-blue-500 focus:outline-none"
                        >
                          <option value="byte">byte (1)</option>
                          <option value="word">word (2)</option>
                          <option value="dword">dword (4)</option>
                        </select>
                      ) : (
                        <span className="text-gray-600 text-[10px] px-1">실수형</span>
                      )}
                    </td>
                    <td className="px-2 py-1.5 text-center">
                      <button onClick={() => updateCol(i, { readonly: !col.readonly })}
                        className={`relative w-8 h-4 rounded-full transition-colors ${col.readonly ? 'bg-blue-600' : 'bg-slate-200'}`}>
                        <span className={`absolute top-0.5 w-3 h-3 bg-white rounded-full shadow transition-transform ${col.readonly ? 'translate-x-4' : 'translate-x-0.5'}`} />
                      </button>
                    </td>
                    <td className="px-2 py-1.5">
                      <input value={col.unit ?? ''} onChange={e => updateCol(i, { unit: e.target.value || undefined })}
                        className="w-full px-2 py-1 bg-white border border-slate-200 rounded text-slate-900 text-xs focus:border-blue-500 focus:outline-none" placeholder="회" />
                    </td>
                    <td className="px-2 py-1.5 text-center">
                      <button onClick={() => removeCol(i)} className="text-red-500/60 hover:text-red-400 text-xs">✕</button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* ── 공구 목록 ── */}
      <div>
        <div className="flex items-center justify-between mb-2">
          <h4 className="text-xs font-semibold text-slate-700">
            공구 목록
            <span className="text-gray-600 font-normal ml-1">({entries.filter(e => !e.isSeparator).length}개)</span>
          </h4>
          <div className="flex gap-2">
            <button onClick={addSeparator} className="text-xs text-slate-600 hover:text-gray-200 border border-slate-300 px-2 py-0.5 rounded">+ 구분선</button>
            <button onClick={addEntry} className="text-xs text-blue-700 hover:text-blue-300">+ 공구 추가</button>
          </div>
        </div>

        {cols.length === 0 ? (
          <div className="border border-dashed border-yellow-700/50 rounded-lg p-4 text-center text-yellow-600 text-xs bg-yellow-900/10">
            ⚠ 위 <span className="font-semibold">컬럼 정의</span>에서 PRESET, COUNT 등의 컬럼을 먼저 추가해야<br />공구별 변수 번호를 입력할 수 있습니다.
          </div>
        ) : entries.length === 0 ? (
          <div className="border border-dashed border-slate-200 rounded-lg p-6 text-center text-gray-600 text-xs">
            공구를 추가하세요
            <br />
            <button onClick={addEntry} className="mt-2 text-blue-700 hover:text-blue-300 underline">+ 공구 추가</button>
          </div>
        ) : (
          <div className="border border-slate-200 rounded-lg overflow-hidden">
            <table className="w-full text-xs">
              <thead>
                <tr className="bg-white border-b border-slate-200 text-[10px] text-slate-600">
                  <th className="px-2 py-2 text-left w-24">공구번호</th>
                  {cols.map(c => {
                    const prefix = VAR_TYPE_OPTIONS.find(o => o.value === c.varType)?.prefix ?? '#';
                    return (
                      <th key={c.key} className="px-2 py-2 text-right">
                        {c.label} <span className="text-gray-600">({prefix})</span>
                      </th>
                    );
                  })}
                  <th className="px-2 py-2 text-center w-16">순서</th>
                  <th className="px-2 py-2 w-6" />
                </tr>
              </thead>
              <tbody>
                {entries.map((entry, i) => {
                  if (entry.isSeparator) {
                    return (
                      <tr key={entry.id} className="border-b border-slate-200 last:border-0 bg-[var(--operator-canvas)]/40">
                        <td colSpan={cols.length + 1} className="px-3 py-1">
                          <div className="border-t border-dashed border-slate-200 w-full" />
                        </td>
                        <td className="px-2 py-1 text-center">
                          <div className="flex items-center justify-center gap-0.5">
                            <button onClick={() => moveEntry(i, -1)} disabled={i === 0} className="px-1 text-gray-500 hover:text-slate-900 disabled:opacity-30">▲</button>
                            <button onClick={() => moveEntry(i, 1)} disabled={i === entries.length - 1} className="px-1 text-gray-500 hover:text-slate-900 disabled:opacity-30">▼</button>
                          </div>
                        </td>
                        <td className="px-2 py-1 text-center">
                          <button onClick={() => removeEntry(i)} className="text-red-500/60 hover:text-red-400 text-xs">✕</button>
                        </td>
                      </tr>
                    );
                  }
                  return (
                    <tr key={entry.id} className="border-b border-slate-200 last:border-0 hover:bg-slate-100/40">
                      <td className="px-2 py-1.5">
                        <input
                          value={entry.toolNo}
                          onChange={e => updateEntry(i, { toolNo: e.target.value })}
                          placeholder="T0101"
                          className="w-full px-2 py-1 bg-white border border-slate-200 rounded text-slate-900 font-mono text-xs focus:border-blue-500 focus:outline-none"
                        />
                      </td>
                      {cols.map(col => (
                        <td key={col.key} className="px-2 py-1.5">
                          <input
                            type="number"
                            value={entry.varNos[col.key] ?? 0}
                            onChange={e => updateVarNo(i, col.key, Number(e.target.value))}
                            className="w-full px-2 py-1 bg-white border border-slate-200 rounded text-slate-900 font-mono text-xs text-right focus:border-blue-500 focus:outline-none [appearance:textfield]"
                          />
                        </td>
                      ))}
                      <td className="px-2 py-1.5 text-center">
                        <div className="flex items-center justify-center gap-0.5">
                          <button onClick={() => moveEntry(i, -1)} disabled={i === 0} className="px-1 text-gray-500 hover:text-slate-900 disabled:opacity-30">▲</button>
                          <button onClick={() => moveEntry(i, 1)} disabled={i === entries.length - 1} className="px-1 text-gray-500 hover:text-slate-900 disabled:opacity-30">▼</button>
                        </div>
                      </td>
                      <td className="px-2 py-1.5 text-center">
                        <button onClick={() => removeEntry(i)} className="text-red-500/60 hover:text-red-400 text-xs">✕</button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            <div className="px-3 py-1.5 bg-white/50 border-t border-slate-200 flex justify-between items-center">
              <button onClick={addEntry} className="text-xs text-blue-700 hover:text-blue-300">+ 공구 추가</button>
              <button onClick={addSeparator} className="text-xs text-gray-500 hover:text-gray-300">+ 구분선</button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

function SectionToolLifeConfig({ data, update }: { data: CncTemplate; update: (path: string, v: unknown) => void }) {
  const [activePath, setActivePath] = useState<1 | 2>(1);
  const paths = data.toolLifeConfig?.paths ?? [];
  const pathCfg = paths.find(p => p.pathNo === activePath) ?? { pathNo: activePath, columns: [], entries: [] };

  const handlePathUpdate = (cfg: ToolLifePathConfig) => {
    const next = paths.filter(p => p.pathNo !== activePath);
    update('toolLifeConfig.paths', [...next, cfg].sort((a, b) => a.pathNo - b.pathNo));
  };

  return (
    <div className="pt-3 space-y-3">
      <div className="flex gap-1">
        {([1, 2] as const).map(pn => (
          <button key={pn} onClick={() => setActivePath(pn)}
            className={`px-3 py-1 text-xs font-semibold rounded transition-colors ${activePath === pn ? 'bg-blue-600 text-white' : 'bg-slate-100 text-slate-600 hover:bg-slate-100'}`}>
            PATH{pn}
            <span className="ml-1.5 text-[10px] opacity-60">
              {paths.find(p => p.pathNo === pn)?.entries?.filter(e => !e.isSeparator).length ?? 0}공구
            </span>
          </button>
        ))}
      </div>
      <ToolPathTab pathCfg={pathCfg as ToolLifePathConfig} onUpdate={handlePathUpdate} />
    </div>
  );
}

// ── Section 7: Capabilities ──────────────────────────────
function SectionCapabilities({ data, update }: { data: CncTemplate; update: (path: string, v: unknown) => void }) {
  const cap = data.capabilities;
  const flags: [string, string, string][] = [
    ['monitoring', '실시간 모니터링', '장비 상태 실시간 표시'],
    ['scheduler', '스케줄러', 'CNC 저장/파일전송 순차실행'],
    ['fileTransfer', '파일 전송', 'NC 프로그램 전송'],
    ['alarmHistory', '알람 이력', '알람 이력 관리'],
    ['remoteControl', '원격 제어', '가상 조작반 (구현 시 활성화)'],
    ['hasSubSpindle', '부축 장착', '서브 스핀들'],
    ['hasCAxis', 'C축', 'C축 인덱싱'],
    ['hasYAxis', 'Y축', 'Y축 장착'],
  ];
  return (
    <div className="grid grid-cols-2 gap-x-6 gap-y-1 pt-3">
      {flags.map(([key, label, desc]) => (
        <Toggle key={key} label={label} description={desc}
          value={(cap as unknown as Record<string, boolean>)[key] ?? false}
          onChange={v => update(`capabilities.${key}`, v)} />
      ))}
    </div>
  );
}

// ── Section 8: 알림 설정 (알림 조건 AND, PMC 신호 메시지 알림) ──
const PUSH_ADDR = /^[A-Za-z]\d+\.\d+$/;
function pushUid(prefix = 'pm') { return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`; }

function ContactSelect({ value, onChange }: { value: 'A' | 'B'; onChange: (v: 'A' | 'B') => void }) {
  return (
    <select value={value} onChange={e => onChange(e.target.value === 'B' ? 'B' : 'A')}
      className="w-14 px-1 py-1 text-xs bg-slate-100 border border-slate-300 rounded text-slate-900">
      <option value="A">A접점</option>
      <option value="B">B접점</option>
    </select>
  );
}

function PushAddrInput({ value, onChange, placeholder }: { value: string; onChange: (v: string) => void; placeholder: string }) {
  const bad = value.trim() !== '' && !PUSH_ADDR.test(value.trim());
  return (
    <input value={value} onChange={e => onChange(e.target.value.toUpperCase())} placeholder={placeholder}
      title={bad ? 'PMC 주소 형식: R6000.0' : undefined}
      className={`w-24 px-2 py-1 text-xs font-mono rounded text-slate-900 bg-slate-100 border ${bad ? 'border-red-500' : 'border-slate-300'}`} />
  );
}

/** 저장된 값(예전 machiningMode 형식 포함)을 편집용 형식으로 맞춘다. */
function pushConfigOf(raw: unknown): PushConfig {
  const value = (raw && typeof raw === 'object' ? raw : {}) as Partial<PushConfig> & { machiningMode?: { pmcAddr?: string; contact?: 'A' | 'B' } | null };
  const conditions = Array.isArray(value.conditions) ? value.conditions
    : value.machiningMode?.pmcAddr
      ? [{ id: 'pc-1', pmcAddr: value.machiningMode.pmcAddr, contact: value.machiningMode.contact === 'B' ? 'B' as const : 'A' as const, label: '머시닝 모드' }]
      : [];
  return { conditions, messages: Array.isArray(value.messages) ? value.messages : [] };
}

function SectionPushConfig({ data, update }: { data: CncTemplate; update: (path: string, v: unknown) => void }) {
  const cfg = pushConfigOf(data.pushConfig);
  const setConditions = (conditions: PushConditionConfig[]) => update('pushConfig', { ...cfg, conditions });
  const setCondition = (id: string, patch: Partial<PushConditionConfig>) =>
    setConditions(cfg.conditions.map(c => c.id === id ? { ...c, ...patch } : c));
  const setMessages = (messages: PushMessageConfig[]) => update('pushConfig', { ...cfg, messages });
  const setMessage = (id: string, patch: Partial<PushMessageConfig>) =>
    setMessages(cfg.messages.map(m => m.id === id ? { ...m, ...patch } : m));

  return (
    <div className="pt-3 space-y-4">
      <div>
        <div className="flex items-center justify-between mb-1">
          <span className="text-xs font-semibold text-slate-700">알림 조건 ({cfg.conditions.length})</span>
          <button disabled={cfg.conditions.length >= 10}
            onClick={() => setConditions([...cfg.conditions, { id: pushUid('pc'), pmcAddr: '', contact: 'A', label: '' }])}
            className="px-2 py-0.5 text-[10px] bg-slate-100 text-slate-700 rounded hover:bg-slate-200 disabled:opacity-40">+ 조건 추가</button>
        </div>
        <p className="text-[10px] text-gray-500 mb-2">
          등록한 조건을 모두 만족할 때(AND)만 이 장비의 알람·메시지 알림을 보냅니다. 하나라도 만족하지 않으면 보내지 않습니다.
          A접점은 신호가 1일 때, B접점은 0일 때 만족입니다. 비워 두면 항상 보냅니다. 신호를 읽을 수 없을 때는 놓치지 않도록 보냅니다.
          예: X47.5 / B접점 / 머시닝 모드
        </p>
        {cfg.conditions.length === 0 ? (
          <div className="text-xs text-gray-500 italic py-1">조건 없음 — 모든 알림을 보냅니다.</div>
        ) : (
          <div className="space-y-1">
            <div className="flex items-center gap-2 text-[10px] text-gray-500 px-0.5">
              <span className="w-24">PMC 주소</span><span className="w-14">접점</span><span className="flex-1">메모</span><span className="w-6" />
            </div>
            {cfg.conditions.map(c => (
              <div key={c.id} className="flex items-center gap-2">
                <PushAddrInput value={c.pmcAddr} placeholder="X47.5" onChange={v => setCondition(c.id, { pmcAddr: v.trim() })} />
                <ContactSelect value={c.contact} onChange={v => setCondition(c.id, { contact: v })} />
                <input value={c.label} onChange={e => setCondition(c.id, { label: e.target.value.slice(0, 30) })} placeholder="머시닝 모드"
                  className="flex-1 min-w-0 px-2 py-1 text-xs bg-slate-100 border border-slate-300 rounded text-slate-900" />
                <button onClick={() => setConditions(cfg.conditions.filter(x => x.id !== c.id))}
                  className="w-6 px-1.5 py-0.5 text-[10px] text-red-700 hover:text-red-500" title="삭제">x</button>
              </div>
            ))}
          </div>
        )}
      </div>

      <div>
        <div className="flex items-center justify-between mb-1">
          <span className="text-xs font-semibold text-slate-700">알림 메시지 ({cfg.messages.length})</span>
          <button
            onClick={() => setMessages([...cfg.messages, { id: pushUid(), enabled: true, pmcAddr: '', contact: 'A', messageNo: '', text: '' }])}
            className="px-2 py-0.5 text-[10px] bg-slate-100 text-slate-700 rounded hover:bg-slate-200">+ 메시지 추가</button>
        </div>
        <p className="text-[10px] text-gray-500 mb-2">
          PMC 신호가 꺼짐에서 켜짐으로 바뀌는 순간 "[메시지 번호] 알림 문구"로 한 번 보냅니다. 켜져 있는 동안에는 다시 보내지 않습니다.
          예: R6100.0 / A접점 / 2001 / 카운트 업 완료
        </p>
        {cfg.messages.length === 0 ? (
          <div className="text-xs text-gray-500 italic py-1">등록된 메시지가 없습니다.</div>
        ) : (
          <div className="space-y-1">
            <div className="flex items-center gap-2 text-[10px] text-gray-500 px-0.5">
              <span className="w-8">사용</span><span className="w-24">PMC 주소</span><span className="w-14">접점</span>
              <span className="w-20">메시지 번호</span><span className="flex-1">알림 문구</span><span className="w-6" />
            </div>
            {cfg.messages.map(m => (
              <div key={m.id} className="flex items-center gap-2">
                <input type="checkbox" checked={m.enabled} onChange={e => setMessage(m.id, { enabled: e.target.checked })} className="w-8" />
                <PushAddrInput value={m.pmcAddr} placeholder="R6100.0" onChange={v => setMessage(m.id, { pmcAddr: v.trim() })} />
                <ContactSelect value={m.contact} onChange={c => setMessage(m.id, { contact: c })} />
                <input value={m.messageNo} onChange={e => setMessage(m.id, { messageNo: e.target.value.slice(0, 16) })} placeholder="2001"
                  className="w-20 px-2 py-1 text-xs font-mono bg-slate-100 border border-slate-300 rounded text-slate-900" />
                <input value={m.text} onChange={e => setMessage(m.id, { text: e.target.value.slice(0, 100) })} placeholder="카운트 업 완료"
                  className={`flex-1 min-w-0 px-2 py-1 text-xs bg-slate-100 border rounded text-slate-900 ${m.text.trim() ? 'border-slate-300' : 'border-red-500'}`} />
                <button onClick={() => setMessages(cfg.messages.filter(x => x.id !== m.id))}
                  className="w-6 px-1.5 py-0.5 text-[10px] text-red-700 hover:text-red-500" title="삭제">x</button>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

// ═══════════════════════════════════════════════════════════
//  Main Page Component
// ═══════════════════════════════════════════════════════════

export function TemplateEditor() {
  const user = useAuthStore(s => s.user);
  const canAccess = user?.role === 'HQ_ENGINEER';

  const {
    templates, selectedTemplateId,
    loadTemplates, selectTemplate,
    createTemplate, duplicateTemplate, deleteTemplate,
    updateTemplate, importFromJsonc, exportToJsonc,
  } = useTemplateStore();

  const selectedTemplate = useSelectedTemplate();
  const [formData, setFormData] = useState<CncTemplate | null>(null);
  const [isDirty, setIsDirty] = useState(false);
  const [deleteConfirm, setDeleteConfirm] = useState(false);
  const [expanded, setExpanded] = useState<Record<string, boolean>>({
    metadata: true,
    systemInfo: false,
    axisConfig: false,
    pmcMap: false,
    schedulerConfig: false,
    toolLifeConfig: false,
    capabilities: false,
    pushConfig: false,
  });

  useEffect(() => { loadTemplates(); }, [loadTemplates]);

  useEffect(() => {
    if (selectedTemplate && (formData?.id !== selectedTemplate.id || !isDirty)) {
      setFormData(structuredClone(selectedTemplate));
      setIsDirty(false);
      setDeleteConfirm(false);
    } else if (!selectedTemplate) {
      setFormData(null);
    }
  }, [selectedTemplate, isDirty, formData?.id]);

  const updateField = useCallback((path: string, value: unknown) => {
    setFormData(prev => {
      if (!prev) return prev;
      const updated = structuredClone(prev);
      setNestedValue(updated as unknown as Record<string, unknown>, path, value);
      return updated;
    });
    setIsDirty(true);
  }, []);

  const handleSave = async () => {
    if (!formData) return;
    try {
      const applied = await updateTemplate(formData.id, formData);
      setIsDirty(false);
      if (applied?.pendingMachines?.length) {
        alert(`설정 저장 완료\n${applied.notifiedMachines.length ? `적용 완료: ${applied.notifiedMachines.join(', ')}\n` : ''}적용 확인 대기: ${applied.pendingMachines.join(', ')}\n해당 설비의 연결 복구 후 적용 상태를 확인하세요.`);
      }
    }
    catch (error) { alert(error instanceof Error ? error.message : '저장 또는 Agent 적용 실패'); }
  };

  const handleImport = () => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.jsonc,.json';
    input.onchange = (e) => {
      const file = (e.target as HTMLInputElement).files?.[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        try {
          importFromJsonc(reader.result as string);
        } catch (err) {
          alert('JSONC 파싱 실패: ' + (err instanceof Error ? err.message : String(err)));
        }
      };
      reader.readAsText(file);
    };
    input.click();
  };

  const handleExport = () => {
    if (!selectedTemplateId) return;
    const json = exportToJsonc(selectedTemplateId);
    if (!json) return;
    const tpl = templates.find(t => t.id === selectedTemplateId);
    const filename = (tpl?.templateId || 'template') + '.jsonc';
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleDelete = () => {
    if (!selectedTemplateId) return;
    if (!deleteConfirm) { setDeleteConfirm(true); return; }
    deleteTemplate(selectedTemplateId);
    setDeleteConfirm(false);
  };

  const toggleSection = (key: string) => setExpanded(p => ({ ...p, [key]: !p[key] }));

  // ── Access Guard ──
  if (!canAccess) {
    return (
      <div className="p-6">
        <div className="bg-red-50 text-red-700 p-4 rounded-lg text-sm">
          본사 엔지니어 전용 페이지입니다. 접근 권한이 없습니다.
        </div>
      </div>
    );
  }

  return (
    <div className="flex h-full bg-[var(--operator-canvas)] text-slate-900">
      {/* ── Left Panel: Template List ── */}
      <div className="w-64 bg-white border-r border-slate-200 flex flex-col flex-shrink-0">
        <div className="p-3 border-b border-slate-200">
          <h2 className="text-sm font-bold text-slate-800">Template Editor</h2>
          <p className="text-[10px] text-gray-500 mt-0.5">장비 템플릿 관리</p>
          <Link to="/admin/templates/factory-studio" className="mt-2 block rounded border border-slate-200 px-2 py-1 text-xs">Factory Studio</Link>
        </div>

        {/* Template list */}
        <div className="flex-1 overflow-y-auto p-2 space-y-1">
          {templates.map(tpl => (
            <button
              key={tpl.id}
              onClick={() => {
                if (isDirty && !confirm('저장하지 않은 변경사항이 있습니다. 전환하시겠습니까?')) return;
                selectTemplate(tpl.id);
              }}
              className={`w-full text-left p-2 rounded-lg text-xs transition-colors ${
                tpl.id === selectedTemplateId
                  ? 'bg-blue-600 text-white'
                  : 'text-slate-700 hover:bg-slate-100'
              }`}
            >
              <div className="font-semibold truncate">{tpl.name || '(이름 없음)'}</div>
              <div className="text-[10px] opacity-70 font-mono truncate">{tpl.templateId || '(ID 미설정)'}</div>
              <div className="flex items-center gap-2 mt-1">
                <span className={`w-1.5 h-1.5 rounded-full ${tpl.isActive ? 'bg-green-400' : 'bg-gray-500'}`} />
                <span className="text-[10px] opacity-60">v{tpl.version}</span>
              </div>
            </button>
          ))}
        </div>

        {/* Action buttons */}
        <div className="p-2 border-t border-slate-200 space-y-1">
          <button
            onClick={() => createTemplate()}
            className="w-full px-3 py-1.5 text-xs bg-blue-600 text-white rounded-lg hover:bg-blue-700"
          >+ 신규 템플릿</button>
          <label className="w-full flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs bg-slate-100 text-slate-700 rounded-lg hover:bg-slate-100 cursor-pointer">
            <span>↑</span> 템플릿 불러오기
            <input
              type="file"
              accept=".jsonc,.json"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (!file) return;
                const reader = new FileReader();
                reader.onload = () => {
                  try { importFromJsonc(reader.result as string); }
                  catch (err) { alert('파싱 실패: ' + (err instanceof Error ? err.message : String(err))); }
                };
                reader.readAsText(file);
                e.target.value = '';
              }}
            />
          </label>
          <div className="flex gap-1">
            <button
              onClick={() => selectedTemplateId && duplicateTemplate(selectedTemplateId)}
              disabled={!selectedTemplateId}
              className="flex-1 px-2 py-1.5 text-xs bg-slate-100 text-slate-700 rounded-lg hover:bg-slate-100 disabled:opacity-40"
            >복제</button>
            <button
              onClick={handleDelete}
              disabled={!selectedTemplateId}
              className={`flex-1 px-2 py-1.5 text-xs rounded-lg disabled:opacity-40 ${
                deleteConfirm ? 'bg-red-600 text-white' : 'bg-slate-100 text-slate-700 hover:bg-slate-100'
              }`}
            >{deleteConfirm ? '확인 삭제' : '삭제'}</button>
          </div>
        </div>
      </div>

      {/* ── Right Panel: Form Editor ── */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Top bar */}
        <div className="flex items-center justify-between px-4 py-2 border-b border-slate-200 bg-gray-850 flex-shrink-0">
          <div className="flex items-center gap-2">
            <span className="text-sm font-semibold text-slate-800">{formData?.name || '템플릿 선택'}</span>
            {isDirty && <span className="w-2 h-2 rounded-full bg-orange-400" title="저장하지 않은 변경사항" />}
          </div>
          <div className="flex items-center gap-2">
            <button onClick={handleImport} className="px-3 py-1.5 text-xs bg-slate-100 text-slate-700 rounded hover:bg-slate-100">Import</button>
            <button onClick={handleExport} disabled={!selectedTemplateId} className="px-3 py-1.5 text-xs bg-slate-100 text-slate-700 rounded hover:bg-slate-100 disabled:opacity-40">Export</button>
            <button onClick={handleSave} disabled={!isDirty} className="px-4 py-1.5 text-xs bg-blue-600 text-white rounded hover:bg-blue-700 disabled:opacity-40 disabled:cursor-not-allowed">
              저장
            </button>
          </div>
        </div>

        {/* Form sections */}
        {formData ? (
          <div className="flex-1 overflow-y-auto p-4 space-y-1" style={{ scrollbarGutter: 'stable' }}>
            <CollapsibleSection title="1. 메타데이터" expanded={expanded.metadata} onToggle={() => toggleSection('metadata')}>
              <SectionMetadata data={formData} update={updateField} />
            </CollapsibleSection>

            <CollapsibleSection title="2. 시스템 정보" expanded={expanded.systemInfo} onToggle={() => toggleSection('systemInfo')}>
              <SectionSystemInfo data={formData} update={updateField} />
            </CollapsibleSection>

            <CollapsibleSection title="3. 축 구성 (Axis Config)" expanded={expanded.axisConfig} onToggle={() => toggleSection('axisConfig')}>
              <SectionAxisConfig data={formData} update={updateField} />
            </CollapsibleSection>

            <CollapsibleSection title="4. PMC 주소 매핑" expanded={expanded.pmcMap} onToggle={() => toggleSection('pmcMap')}>
              <SectionPmcMap data={formData} update={updateField} />
            </CollapsibleSection>

            <CollapsibleSection title="5. 스케줄러 설정" expanded={expanded.schedulerConfig} onToggle={() => toggleSection('schedulerConfig')}>
              <SectionSchedulerConfig data={formData} update={updateField} />
            </CollapsibleSection>

            <CollapsibleSection title="6. 툴라이프 설정" expanded={expanded.toolLifeConfig} onToggle={() => toggleSection('toolLifeConfig')}>
              <SectionToolLifeConfig data={formData} update={updateField} />
            </CollapsibleSection>

            <CollapsibleSection title="7. 기능 플래그 (Capabilities)" expanded={expanded.capabilities} onToggle={() => toggleSection('capabilities')}>
              <SectionCapabilities data={formData} update={updateField} />
            </CollapsibleSection>

            <CollapsibleSection title="8. 알림 설정 (푸시)" expanded={expanded.pushConfig} onToggle={() => toggleSection('pushConfig')}>
              <SectionPushConfig data={formData} update={updateField} />
            </CollapsibleSection>
          </div>
        ) : (
          <div className="flex-1 flex items-center justify-center text-gray-500 text-sm">
            좌측에서 템플릿을 선택하거나 신규 생성하세요
          </div>
        )}
      </div>
    </div>
  );
}
