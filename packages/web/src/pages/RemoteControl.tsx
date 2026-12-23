// RemoteControl Page - 리모트 오퍼레이션 패널

import { useState, useEffect, useCallback, useRef, useMemo } from 'react';
import { AlarmStrip } from '../components/AlarmStrip';
import {
  useMachineStore,
  useMachineTelemetry,
  useFocasEvents,
  useMachineAlarms,
  useControlLock,
} from '../stores/machineStore';
import {
  useTemplateStore,
  type PanelGroup,
  type PanelKey,
  type GroupNameAlign,
  type GroupNameSize,
  type GroupNameWeight,
  type GroupNameColor,
} from '../stores/templateStore';
import { TABS, type MonitorTab } from '../components/NCMonitor';
import { DEFAULT_PANEL_GROUPS } from '../config/pmcTemplate';
import { commandApi } from '../lib/api';
import { NCMonitor } from '../components/NCMonitor';
import { FocasEventLog } from '../components/FocasEventLog';
import { UserActivityFeed } from '../components/UserActivityFeed';
import { MachineTopBar } from '../components/MachineTopBar';
import { useLongPress } from '../hooks/useLongPress';
import { useRemoteInterlock } from '../hooks/useRemoteInterlock';
import { useMobilePaneSwipe, PANE_SWIPE_EVENT } from '../hooks/useMobilePaneSwipe';

export function RemoteControl() {
  const { machines, selectedMachineId, addFocasEvent } = useMachineStore();
  const telemetry = useMachineTelemetry(selectedMachineId || '');
  const focasEvents = useFocasEvents(selectedMachineId || '');
  const activeAlarms = useMachineAlarms(selectedMachineId || '');
  const controlLock = useControlLock(selectedMachineId || '');
  const selectedMachine = machines.find((m) => m.machineId === selectedMachineId);
  const userActivityContent = useMemo(() => <UserActivityFeed machineId={selectedMachineId || ''} page="control" />, [selectedMachineId]);
  const monitorActivityContent = useMemo(() => <UserActivityFeed machineId={selectedMachineId || ''} page="monitor" />, [selectedMachineId]);
  // 기록 박스: 모니터 쪽(오프셋·카운터·공구수명 수정 + 이벤트 로그) / 조작반 쪽(키·MDI·제어권)
  const monitorLog = <FocasEventLog events={focasEvents} userActivityContent={monitorActivityContent} userActivityLabel="모니터 기록" />;
  const controlLog = <FocasEventLog events={focasEvents} userActivityContent={userActivityContent} userActivityLabel="조작반 기록" showEventTab={false} />;

  // 템플릿에서 panelLayout 로드: 장비에 할당된 템플릿을 우선 사용
  const { templates, loadTemplates, selectedTemplateId } = useTemplateStore();
  const selectedTemplate =
    (selectedMachine?.template?.templateId
      ? templates.find((t) => t.templateId === selectedMachine.template?.templateId)
      : null) ??
    (selectedTemplateId ? templates.find((t) => t.id === selectedTemplateId) : null) ??
    null;

  useEffect(() => {
    if (templates.length === 0) loadTemplates();
  }, [templates.length, loadTemplates]);

  // panelLayout: 템플릿 → fallback DEFAULT_PANEL_GROUPS
  const panelGroups: PanelGroup[] =
    selectedTemplate?.panelLayout && selectedTemplate.panelLayout.length > 0
      ? selectedTemplate.panelLayout
      : DEFAULT_PANEL_GROUPS;

  // PMC 메시지: 템플릿 등록 항목 중 pmcBits에서 활성(1)인 것만 표시
  const operatorMessages = telemetry?.operatorMessages ?? [];

  const hasControlLock = controlLock?.isOwner ?? false;
  const interlockFailure = useRemoteInterlock(selectedMachineId || '');

  const [monitorTab, setMonitorTab] = useState<MonitorTab>('monitor');
  const [mobileTab, setMobileTab] = useState<'monitor' | 'panel'>('monitor');
  // 모바일 세로: 모니터·패널을 나란히 두고 손가락을 따라 밀어 넘긴다(공통 hooks/useMobilePaneSwipe).
  const { rootRef: swipeRootRef, trackRef: swipeTrackRef } =
    useMobilePaneSwipe(REMOTE_PANES, mobileTab, setMobileTab, selectedMachineId);
  const [activePressId, setActivePressId] = useState<string | null>(null);
  const progressCircleRef = useRef<SVGCircleElement>(null);
  const updatePressProgress = useCallback((progress: number) => {
    if (progressCircleRef.current) progressCircleRef.current.style.strokeDashoffset = String(2 * Math.PI * 50 * (1 - progress));
  }, []);
  const [activeLabel, setActiveLabel] = useState('');
  const [lampStates, setLampStates] = useState<Record<string, boolean>>({});
  const [buttonWarnings, setButtonWarnings] = useState<Record<string, string>>({});
  const [showLockPopup, setShowLockPopup] = useState(false);
  const warningTimers = useRef<Record<string, ReturnType<typeof setTimeout>>>({});

  // 램프 상태: lampAddr이 있으면 telemetry.pmcBits 기반, 없으면 mode/runState fallback
  useEffect(() => {
    const states: Record<string, boolean> = {};
    const pmcBits = telemetry?.pmcBits ?? {};
    const modeMap: Record<string, string> = {
      EDIT: 'EDIT', MEM: 'MEMORY', MDI: 'MDI',
      HANDLE: 'HANDLE', JOG: 'JOG', JOG_HANDLE: 'JOG', DNC: 'DNC',
    };
    for (const group of panelGroups) {
      for (const key of group.keys) {
        if (!key.hasLamp) continue;
        if (key.lampAddr && key.lampAddr in pmcBits) {
          // 실PMC 비트
          states[key.id] = pmcBits[key.lampAddr] === 1;
        } else if (group.name === 'MODE') {
          // PMC 미수신 시 telemetry.mode fallback
          states[key.id] = telemetry?.mode ? modeMap[telemetry.mode] === key.id : false;
        } else if (key.id === 'CYCLE_START') {
          states[key.id] = (telemetry?.runState ?? 0) === 2;
        } else {
          states[key.id] = false;
        }
      }
    }
    setLampStates(states);
  }, [telemetry?.pmcBits, telemetry?.mode, telemetry?.runState, panelGroups]);

  // 경고 설정 (5초 후 자동 제거)
  const setWarning = useCallback((id: string, msg: string) => {
    if (warningTimers.current[id]) clearTimeout(warningTimers.current[id]);
    setButtonWarnings((prev) => ({ ...prev, [id]: msg }));
    warningTimers.current[id] = setTimeout(() => {
      setButtonWarnings((prev) => {
        const next = { ...prev };
        delete next[id];
        return next;
      });
      delete warningTimers.current[id];
    }, 5000);
  }, []);

  // 타이머 정리
  useEffect(() => {
    const timers = warningTimers.current;
    return () => {
      Object.values(timers).forEach(clearTimeout);
    };
  }, []);

  // 버튼 실행 핸들러
  const handleButtonExecute = useCallback(async (key: PanelKey) => {
    if (!selectedMachineId) return;
    if (!hasControlLock) {
      setShowLockPopup(true);
      return;
    }

    const group = panelGroups.find((g) => g.keys.some((k) => k.id === key.id));
    if (interlockFailure && !['STOP', 'FEED_HOLD', 'CYCLE_STOP'].includes(key.id)) {
      setWarning(key.id, interlockFailure);
      return;
    }

    if (warningTimers.current[key.id]) {
      clearTimeout(warningTimers.current[key.id]);
      delete warningTimers.current[key.id];
    }
    setButtonWarnings((prev) => {
      const next = { ...prev };
      delete next[key.id];
      return next;
    });

    addFocasEvent(selectedMachineId, {
      id: `evt-${Date.now()}`,
      machineId: selectedMachineId,
      type: 'COMMAND_SENT',
      message: `[${key.label}] PMC Write → ${key.reqAddr} = 1`,
      timestamp: new Date().toISOString(),
    });

    try {
      const response = await commandApi.sendAndWait(selectedMachineId, 'PMC_WRITE', {
        address: key.reqAddr,
        value: 1,
        holdMs: key.timing.holdMs,
        panelKeyId: key.id,
        panelLabel: key.label,
        panelGroupName: group?.name,
      });

      if (!response.success || response.data?.status !== 'SUCCESS') {
        setWarning(key.id, response.error?.message ?? response.data?.errorMessage ?? '실행 결과 확인 불가');
        return;
      }
      addFocasEvent(selectedMachineId, {
        id: `evt-${Date.now()}-release`,
        machineId: selectedMachineId,
        type: 'COMMAND_ACK',
        message: `[${key.label}] PMC Release → ${key.reqAddr} = 0 (hold ${key.timing.holdMs}ms)`,
        timestamp: new Date().toISOString(),
      });

      if (!response.success) {
        setWarning(key.id, '통신 오류');
      }
    } catch {
      setWarning(key.id, '타임아웃');
      addFocasEvent(selectedMachineId, {
        id: `evt-${Date.now()}-err`,
        machineId: selectedMachineId,
        type: 'COMMAND_SENT',
        message: `[${key.label}] 오류 발생`,
        timestamp: new Date().toISOString(),
      });
    }
  }, [selectedMachineId, hasControlLock, panelGroups, addFocasEvent, setWarning, interlockFailure]);

  return (
    <div
      className="operator-light remote-workspace mobile-pane-root p-6 lg:p-4 lg:pt-6 space-y-4 lg:space-y-0 lg:gap-3 lg:h-full lg:flex lg:flex-col lg:overflow-hidden max-lg:landscape:h-full max-lg:landscape:flex max-lg:landscape:flex-col max-lg:landscape:overflow-hidden max-lg:landscape:space-y-0 max-lg:landscape:gap-1 max-lg:portrait:overflow-x-hidden max-lg:portrait:p-3 max-lg:portrait:min-h-full max-lg:portrait:flex max-lg:portrait:flex-col max-lg:portrait:space-y-0 max-lg:portrait:gap-4"
      ref={swipeRootRef}
    >
      {/* MachineTopBar */}
      <div className="lg:shrink-0">
        <MachineTopBar
          pageTitle="원격 조작반"
          pageId="remote"
        />
      </div>

      {/* 2분할 레이아웃: NC 모니터 / 오퍼레이션 패널 */}
      {selectedMachineId && (
        <>
          {/* 모바일 portrait 탭 바 — PC(lg:) 및 landscape에서 숨김 */}
          <div className="hidden max-lg:portrait:flex rounded-lg overflow-hidden border border-slate-200">
            {(['monitor', 'panel'] as const).map((t) => (
              <button
                key={t}
                onClick={() => setMobileTab(t)}
                className={`flex-1 py-2 max-lg:landscape:py-1 text-xs max-lg:landscape:text-[10px] font-medium transition-colors ${
                  mobileTab === t
                    ? 'bg-[var(--operator-accent-soft)] text-[color:var(--operator-ink)]'
                    : 'bg-white text-slate-600 hover:bg-slate-50'
                }`}
              >
                {t === 'monitor' ? '모니터' : '패널'}
              </button>
            ))}
          </div>

          {/* PC: lg:grid-cols-2 / 모바일 landscape: grid-cols-2 */}
          <div ref={swipeTrackRef} className="remote-swipe-track grid grid-cols-1 lg:grid-cols-2 max-lg:landscape:grid-cols-2 gap-4 max-lg:landscape:gap-1 max-lg:portrait:flex max-lg:portrait:flex-1 max-lg:portrait:items-stretch max-lg:portrait:gap-3 lg:flex-[4_1_0%] lg:min-h-0 max-lg:landscape:flex-1 max-lg:landscape:min-h-0 max-lg:portrait:w-full max-lg:portrait:max-w-full max-lg:portrait:min-w-0 max-lg:portrait:overflow-x-hidden">
            {/* 좌측: NC 모니터 + 알람 + 탭 바 */}
            <div className={`remote-monitor-column flex flex-col gap-2 max-lg:gap-1 overflow-hidden max-lg:portrait:w-full max-lg:portrait:max-w-full max-lg:portrait:min-w-0 lg:h-full max-lg:portrait:h-auto max-lg:landscape:h-full max-lg:landscape:min-h-0 lg:flex max-lg:landscape:flex max-lg:portrait:flex max-lg:portrait:shrink-0`}>
              <div className="flex-1 min-h-0 max-lg:portrait:flex-none max-lg:landscape:flex-none lg:flex-none lg:shrink-0">
                <NCMonitor
                  path1={telemetry?.path1}
                  path2={telemetry?.path2}
                  machineMode={telemetry?.mode ? `PROGRAM( ${telemetry.mode} )` : undefined}
                  mode={telemetry?.mode}
                  machineId={selectedMachineId || undefined}
                  activeTab={monitorTab}
                  onTabChange={setMonitorTab}
                  hideTabs
                />
              </div>
              <div className="shrink-0 h-24 max-lg:landscape:h-auto max-lg:landscape:flex-1 max-lg:landscape:min-h-[22px] lg:h-auto lg:flex-1 lg:min-h-0"><AlarmStrip alarms={activeAlarms} messages={operatorMessages} machineId={selectedMachineId || undefined} /></div>
              {/* NC 탭 바 */}
              <div className="shrink-0 flex rounded-lg overflow-hidden border border-slate-200 max-lg:landscape:h-6">
                {TABS.map((tab) => (
                  <button
                    key={tab.id}
                    onClick={() => setMonitorTab(tab.id)}
                    className={`flex-1 py-2 max-lg:landscape:py-1 text-xs max-lg:landscape:text-[10px] font-medium transition-colors ${
                      monitorTab === tab.id
                        ? 'bg-[var(--operator-accent-soft)] text-[color:var(--operator-ink)]'
                        : 'bg-white text-slate-600 hover:bg-slate-50'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>
              {/* 모바일 portrait: 모니터 기록 박스 — 칸과 함께 넘어가고 화면 끝까지 채움(최소 10rem, 안에서 스크롤) */}
              <div className="lg:hidden landscape:hidden max-lg:portrait:flex max-lg:portrait:flex-col max-lg:portrait:flex-1 max-lg:portrait:basis-0 max-lg:portrait:min-h-40 max-lg:portrait:[&>*]:flex-1 max-lg:portrait:[&>*]:min-h-0">{monitorLog}</div>
            </div>

            {/* 우측: 오퍼레이션 패널 */}
            <div className={`flex flex-col gap-2 max-lg:portrait:gap-1 max-lg:portrait:w-full max-lg:portrait:max-w-full max-lg:portrait:min-w-0 lg:h-full max-lg:portrait:h-auto max-lg:landscape:h-full max-lg:landscape:min-h-0 lg:flex max-lg:landscape:flex max-lg:portrait:flex max-lg:portrait:shrink-0`}>
              <div className="operation-panel bg-gray-800 text-white rounded-lg shadow p-4 max-lg:p-2 max-lg:landscape:p-1 flex flex-col lg:flex-1 lg:min-h-0 max-lg:landscape:flex-1 max-lg:landscape:min-h-0 max-lg:portrait:flex-none max-lg:portrait:max-h-[38rem] max-lg:portrait:overflow-hidden">
                <OperationPanel
                  groups={panelGroups}
                  lampStates={lampStates}
                  buttonWarnings={buttonWarnings}
                  disabled={!hasControlLock}
                  interlockBlocked={!!interlockFailure}
                  activePressId={activePressId}
                  onPressStart={(id, label) => { setActivePressId(id); setActiveLabel(label); }}
                  onPressProgress={updatePressProgress}
                  onPressEnd={() => { setActivePressId(null); setActiveLabel(''); }}
                  onExecute={handleButtonExecute}
                />
              </div>
              {/* 모바일 portrait: 조작반 기록 박스 — 칸과 함께 넘어감 */}
              <div className="lg:hidden landscape:hidden max-lg:portrait:flex max-lg:portrait:flex-col max-lg:portrait:flex-1 max-lg:portrait:basis-0 max-lg:portrait:min-h-40 max-lg:portrait:[&>*]:flex-1 max-lg:portrait:[&>*]:min-h-0">{controlLog}</div>
            </div>
          </div>

          {/* 기록 박스 — PC: 위 두 칸 아래에 좌우로 나눠 나머지 공간 채움(최소 4rem). 모바일은 각 칸 안에 있음(landscape 숨김) */}
          <div className="max-lg:hidden lg:grid lg:grid-cols-2 lg:gap-4 lg:flex-1 lg:min-h-[4rem] lg:overflow-hidden">
            <div className="min-h-0 overflow-hidden">{monitorLog}</div>
            <div className="min-h-0 overflow-hidden">{controlLog}</div>
          </div>

          {/* 롱프레스 중앙 오버레이 */}
          {activePressId && (
            <LongPressOverlay circleRef={progressCircleRef} label={activeLabel} />
          )}

          {/* 제어권 미획득 팝업 */}
          {showLockPopup && (
            <ControlLockPopup onClose={() => setShowLockPopup(false)} />
          )}
        </>
      )}
    </div>
  );
}

// ─── 오퍼레이션 패널 (PanelGroup 기반) ───

interface OperationPanelProps {
  interlockBlocked: boolean;
  groups: PanelGroup[];
  lampStates: Record<string, boolean>;
  buttonWarnings: Record<string, string>;
  disabled: boolean;
  activePressId: string | null;
  onPressStart: (id: string, label: string) => void;
  onPressProgress: (progress: number) => void;
  onPressEnd: () => void;
  onExecute: (key: PanelKey) => void;
}

function OperationPanel({
  groups, lampStates, buttonWarnings, disabled, interlockBlocked,
  activePressId, onPressStart, onPressProgress, onPressEnd, onExecute,
}: OperationPanelProps) {
  // 같은 줄 그룹을 묶어 "행" 단위로 구성
  const rows: PanelGroup[][] = [];
  for (const group of groups) {
    if (group.sameRowAsPrev && rows.length > 0) {
      rows[rows.length - 1].push(group);
    } else {
      rows.push([group]);
    }
  }

  const lastRowIdx = rows.length - 1;

  const renderGroup = (group: PanelGroup) => {
    const justifyCls = KEYS_JUSTIFY_CLS[group.nameAlign || 'left'];
    return (
      <GroupSection key={group.id} group={group}>
        <div className={`flex flex-wrap gap-1.5 max-lg:landscape:gap-1 lg:gap-2 ${justifyCls}`}>
          {group.keys.map((key) => (
            <PmcButton
              key={key.id}
              panelKey={key}
              lampOn={lampStates[key.id] ?? false}
              warning={buttonWarnings[key.id]}
              disabled={disabled || (interlockBlocked && !['STOP', 'FEED_HOLD', 'CYCLE_STOP'].includes(key.id)) || (activePressId !== null && activePressId !== key.id)}
              onPressStart={onPressStart}
              onPressProgress={onPressProgress}
              onPressEnd={onPressEnd}
              onExecute={onExecute}
            />
          ))}
        </div>
      </GroupSection>
    );
  };

  return (
    <div className="flex flex-col gap-2 max-lg:landscape:gap-1 lg:gap-3 h-full overflow-y-auto px-2 max-lg:landscape:px-1 lg:px-3 py-1 max-lg:landscape:py-0 lg:py-2">
      {rows.map((row, ri) => (
        <div key={row[0].id}>
          {ri > 0 && <div className="border-t border-gray-700 mb-2 max-lg:landscape:mb-1 lg:mb-3" />}
          {ri === lastRowIdx && <div className="flex-1 min-h-1 lg:min-h-2" />}
          {row.length === 1 ? (
            renderGroup(row[0])
          ) : (
            <div className="flex items-start gap-3 max-lg:landscape:gap-1.5 lg:gap-4">
              {row.map((group, gi) => (
                <div key={group.id} className="flex items-start gap-3 max-lg:landscape:gap-1.5 lg:gap-4">
                  {gi > 0 && <div className="self-stretch w-px bg-gray-700" />}
                  {renderGroup(group)}
                </div>
              ))}
            </div>
          )}
        </div>
      ))}
    </div>
  );
}

const GROUP_NAME_SIZE_CLS: Record<GroupNameSize, string> = {
  xs: 'text-[10px]', sm: 'text-xs', base: 'text-sm',
};
const GROUP_NAME_WEIGHT_CLS: Record<GroupNameWeight, string> = {
  normal: 'font-normal', semibold: 'font-semibold', bold: 'font-bold',
};
const GROUP_NAME_COLOR_CLS: Record<GroupNameColor, string> = {
  gray: 'text-gray-500', white: 'text-white', blue: 'text-blue-400',
  green: 'text-green-400', yellow: 'text-yellow-400', red: 'text-red-400',
};
const GROUP_NAME_ALIGN_CLS: Record<GroupNameAlign, string> = {
  left: 'text-left', center: 'text-center', right: 'text-right',
};
const KEYS_JUSTIFY_CLS: Record<GroupNameAlign, string> = {
  left: '', center: 'justify-center', right: 'justify-end',
};

function GroupSection({ group, children }: { group: PanelGroup; children: React.ReactNode }) {
  const sizeCls = GROUP_NAME_SIZE_CLS[group.nameFontSize || 'xs'];
  const weightCls = GROUP_NAME_WEIGHT_CLS[group.nameFontWeight || 'semibold'];
  const colorCls = GROUP_NAME_COLOR_CLS[group.nameColor || 'gray'];
  const alignCls = GROUP_NAME_ALIGN_CLS[group.nameAlign || 'left'];

  return (
    <div>
      <div className={`operation-group-label ${sizeCls} ${weightCls} ${colorCls} ${alignCls} mb-1 max-lg:landscape:mb-0.5 tracking-widest uppercase`}>

        {group.name}
      </div>
      {children}
    </div>
  );
}

// ─── PMC 버튼 (PanelKey 기반) ───

interface PmcButtonProps {
  panelKey: PanelKey;
  lampOn: boolean;
  warning?: string;
  disabled: boolean;
  onPressStart: (id: string, label: string) => void;
  onPressProgress: (progress: number) => void;
  onPressEnd: () => void;
  onExecute: (key: PanelKey) => void;
}

function PmcButton({ panelKey, lampOn, warning, disabled, onPressStart, onPressProgress, onPressEnd, onExecute }: PmcButtonProps) {
  const progressBarRef = useRef<HTMLDivElement>(null);
  const { isPressed, handlers } = useLongPress({
    longPressMs: panelKey.timing.longPressMs,
    onComplete: () => { onPressEnd(); onExecute(panelKey); },
    onStart: () => onPressStart(panelKey.id, panelKey.label),
    onCancel: () => onPressEnd(),
    trackProgress: false,
    onProgress: (progress) => {
      if (progressBarRef.current) progressBarRef.current.style.transform = `scaleX(${progress})`;
      onPressProgress(progress);
    },
    disabled,
  });
  const cancelPress = handlers.onPointerCancel;
  useEffect(() => {
    window.addEventListener(PANE_SWIPE_EVENT, cancelPress);
    return () => window.removeEventListener(PANE_SWIPE_EVENT, cancelPress);
  }, [cancelPress]);

  const colorConfig: Record<string, { bg: string; bgPressed: string; text: string }> = {
    green: {
      bg: 'bg-gradient-to-b from-[#21804f] to-[#187244]',
      bgPressed: 'bg-gradient-to-b from-[#187244] to-[#145d38]',
      text: 'text-white',
    },
    yellow: {
      bg: 'bg-gradient-to-b from-[#9a681c] to-[#895a16]',
      bgPressed: 'bg-gradient-to-b from-[#895a16] to-[#704910]',
      text: 'text-white',
    },
    red: {
      bg: 'bg-gradient-to-b from-[#bf474f] to-[#ad3d45]',
      bgPressed: 'bg-gradient-to-b from-[#ad3d45] to-[#96333b]',
      text: 'text-white',
    },
    blue: {
      bg: 'bg-gradient-to-b from-[#426eaf] to-[#355c98]',
      bgPressed: 'bg-gradient-to-b from-[#355c98] to-[#294b82]',
      text: 'text-white',
    },
    gray: {
      bg: 'bg-gradient-to-b from-[#596d82] to-[#52667d]',
      bgPressed: 'bg-gradient-to-b from-[#4d6177] to-[#46596f]',
      text: 'text-white',
    },
  };
  const c = colorConfig[panelKey.color || 'gray'];

  const sizeConfig: Record<string, { w: string; h: string; font: string; landscape: string }> = {
    small:  { w: 'w-[3.5rem]',   h: 'h-[4.375rem]', font: 'text-[0.5625rem]', landscape: 'max-lg:landscape:w-[2.75rem] max-lg:landscape:h-[3.125rem] max-lg:landscape:text-[0.5rem]' },
    normal: { w: 'w-[4.375rem]', h: 'h-[5.375rem]', font: 'text-[0.625rem]',  landscape: 'max-lg:landscape:w-[3.375rem] max-lg:landscape:h-[3.75rem] max-lg:landscape:text-[0.5rem]' },
    wide:   { w: 'w-[6.875rem]', h: 'h-[5.375rem]', font: 'text-[0.625rem]',  landscape: 'max-lg:landscape:w-[5rem] max-lg:landscape:h-[3.75rem] max-lg:landscape:text-[0.5rem]' },
    large:  { w: 'w-[5rem]',     h: 'h-[6rem]',     font: 'text-[0.6875rem]', landscape: 'max-lg:landscape:w-[3.75rem] max-lg:landscape:h-[4.125rem] max-lg:landscape:text-[0.5625rem]' },
  };
  const sz = sizeConfig[panelKey.size] || sizeConfig.normal;
  const btnW = sz.w;
  const btnH = sz.h;
  const fontSize = sz.font;
  const landscapeSize = sz.landscape;
  const landscapeFont = panelKey.size === 'large' ? 'max-lg:landscape:!text-[0.5625rem]' : 'max-lg:landscape:!text-[0.5rem]';

  return (
    <button
      {...handlers}
      disabled={disabled}
      className={`operation-key relative ${btnW} ${btnH} ${landscapeSize} rounded-lg max-lg:landscape:rounded-md border border-transparent transition-all select-none touch-none
        flex flex-col items-center justify-center shrink-0
        ${disabled ? 'cursor-not-allowed' : 'cursor-pointer'}
        ${isPressed
          ? `${c.bgPressed} operation-key-pressed`
          : `${c.bg} ${!disabled ? 'hover:brightness-105' : ''}`
        }`}
      style={{ WebkitTouchCallout: 'none', WebkitUserSelect: 'none' }}
    >
      {panelKey.hasLamp && (
        <span
          data-lamp={lampOn ? 'on' : 'off'}
          aria-hidden="true"
          className="operation-lamp absolute top-1.5 right-1.5 max-lg:landscape:top-1 max-lg:landscape:right-1 w-2.5 h-2.5 max-lg:landscape:w-2 max-lg:landscape:h-2 rounded-full"
        />
      )}

      <span className={`${c.text} ${fontSize} ${landscapeFont} max-lg:landscape:leading-[1.25] font-semibold leading-tight text-center`}>
        {panelKey.label}
      </span>

      {isPressed && (
        <div className="absolute bottom-0 left-1 right-1 h-1 bg-black/30 rounded-full overflow-hidden">
          <div
            ref={progressBarRef}
            className="h-full bg-white/70 rounded-full transition-none origin-left"
            style={{ transform: 'scaleX(0)' }}
          />
        </div>
      )}

      {warning && (
        <WarningBadge text={warning} />
      )}
    </button>
  );
}

// ─── 경고 뱃지 (페이드아웃) ───

function WarningBadge({ text }: { text: string }) {
  const [fading, setFading] = useState(false);

  useEffect(() => {
    const timer = setTimeout(() => setFading(true), 4000);
    return () => clearTimeout(timer);
  }, []);

  return (
    <span
      className={`absolute -top-1 -right-1 px-1 py-0.5 bg-red-600 text-white rounded text-[9px] leading-none transition-opacity duration-1000 ${
        fading ? 'opacity-0' : 'opacity-100'
      }`}
    >
      {text}
    </span>
  );
}

// ─── 실시간 알람/메시지 스트립 ───

// ─── 제어권 미획득 팝업 ───

function ControlLockPopup({ onClose }: { onClose: () => void }) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50">
      <div className="bg-white border border-amber-300 rounded-lg p-6 w-72 shadow-2xl flex flex-col items-center gap-4">
        <svg className="w-10 h-10 text-yellow-400" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
          <path strokeLinecap="round" strokeLinejoin="round" d="M12 9v3.75m-9.303 3.376c-.866 1.5.217 3.374 1.948 3.374h14.71c1.73 0 2.813-1.874 1.948-3.374L13.949 3.378c-.866-1.5-3.032-1.5-3.898 0L2.697 16.126zM12 15.75h.007v.008H12v-.008z" />
        </svg>
        <div className="text-center">
          <div className="text-amber-800 font-bold text-sm mb-1">제어권 획득이 필요합니다</div>
          <div className="text-slate-600 text-xs">패널 조작 전 제어권을 먼저 획득하세요.</div>
        </div>
        <button
          onClick={onClose}
          className="px-6 py-1.5 text-sm bg-amber-800 hover:bg-amber-900 text-white rounded-lg transition-colors font-medium"
        >
          확인
        </button>
      </div>
    </div>
  );
}

// ─── 롱프레스 중앙 오버레이 ───

function LongPressOverlay({ circleRef, label }: { circleRef: React.RefObject<SVGCircleElement>; label: string }) {
  const radius = 50;
  const circumference = 2 * Math.PI * radius;

  return (
    <div className="long-press-overlay fixed inset-0 z-50 flex items-center justify-center bg-black/40 pointer-events-none">
      <div className="flex flex-col items-center gap-3">
        <svg width="120" height="120" className="transform -rotate-90">
          <circle cx="60" cy="60" r={radius} stroke="#53647A" strokeWidth="6" fill="none" />
          <circle
            ref={circleRef}
            cx="60" cy="60" r={radius}
            stroke="#B0D9FF"
            strokeWidth="6"
            fill="none"
            strokeLinecap="round"
            strokeDasharray={circumference}
            strokeDashoffset={circumference}
            className="transition-none"
          />
        </svg>
        <span className="text-white text-sm font-medium">{label}</span>
        <span className="text-gray-400 text-xs">손을 떼면 취소</span>
      </div>
    </div>
  );
}

const REMOTE_PANES = ['monitor', 'panel'] as const;
