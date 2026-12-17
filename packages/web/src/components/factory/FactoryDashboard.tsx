import { useEffect, useRef, useState } from 'react';
import { factoryStudioApi, factoryViewApi } from '../../lib/api';
import { getStatusFromTelemetry } from '../../lib/machineUtils';
import { useMachineStore } from '../../stores/machineStore';
import type { Machine } from '../../stores/machineStore';
import { FactoryCanvas, useFactoryDark } from './FactoryCanvas';
import { useAuthStore } from '../../stores/authStore';
import { defaultLabelAt, labelAtNames } from './types';
import type { FactoryDocument, LabelAt, PersonalView, Signal, ViewPose } from './types';

/** Splits a stored personal view into the camera pose and the name tag positions. */
function splitView(view: PersonalView): [ViewPose, Record<string, LabelAt>] {
  const { labels, ...pose } = view;
  return [pose, labels ?? {}];
}

type Props = {
  machines: Machine[];
  onSelect: (machineId: string) => void;
};

export function FactoryDashboard(props: Props) {
  const userId = useAuthStore(state => state.user?.id);
  return <AccountFactoryDashboard key={userId} {...props} />;
}

function AccountFactoryDashboard({ machines, onSelect }: Props) {
  const [document,setDocument]=useState<FactoryDocument|null>(null);
  const [status,setStatus]=useState<'loading'|'ready'|'error'>('loading');
  const [savedView, setSavedView] = useState<ViewPose>();
  const [draft, setDraft] = useState<ViewPose>();
  const [touchRotate, setTouchRotate] = useState(false);
  const [saving, setSaving] = useState(false);
  const [viewLoad, setViewLoad] = useState<'loading'|'ready'|'error'>('loading');
  const [retry, setRetry] = useState(0);
  const [notice, setNotice] = useState('');
  const [savedLabels, setSavedLabels] = useState<Record<string, LabelAt>>({});
  const [labelDraft, setLabelDraft] = useState<Record<string, LabelAt>>();
  const [labelTarget, setLabelTarget] = useState('all');
  const pin = useRef<(view: ViewPose) => ViewPose>();
  const dark=useFactoryDark();
  useEffect(() => {
    let active = true;
    factoryViewApi.get().then(result => {
      if (!active) return;
      if (!result.success || !result.data) { setViewLoad('error'); return; }
      if (result.data.view) {
        const [pose, labels] = splitView(result.data.view);
        setSavedView(pose); setSavedLabels(labels);
      } else setSavedView(undefined);
      setViewLoad('ready');
    }).catch(() => { if (active) setViewLoad('error'); });
    return () => { active = false; };
  }, [retry]);
  const telemetry=useMachineStore(state=>state.telemetryMap);
  const receivedAt=useMachineStore(state=>state.telemetryReceivedAt);
  const [clock,setClock]=useState(Date.now);
  useEffect(()=>{
    const interval=setInterval(()=>setClock(Date.now()),2000);
    return ()=>clearInterval(interval);
  },[]);
  useEffect(()=>{
    let active=true;
    factoryStudioApi.get().then(result=>{
      if(!active)return;
      if(!result.success){setStatus('error');return;}
      setDocument(result.data ?? null);setStatus('ready');
    }).catch(()=>{if(active)setStatus('error');});
    return ()=>{active=false;};
  },[]);
  if(status==='loading')return <p className="factory-studio-empty">공장 배치를 불러오는 중입니다.</p>;
  if(status==='error')return <p className="factory-studio-empty" role="alert">공장 배치를 불러오지 못했습니다.</p>;
  if(!document)return <p className="factory-studio-empty">저장된 3D 공장 배치가 없습니다.</p>;
  const byId=new Map(machines.map(machine=>[machine.machineId,machine]));
  const hoverLabels=Object.fromEntries(document.factory.placements.flatMap(placement=>{
    const machine=placement.deviceId && byId.get(placement.deviceId);
    if(!machine)return [];
    const label=machine.modelName && !machine.name.includes(machine.modelName)
      ? machine.name+' · '+machine.modelName : machine.name;
    return [[placement.id,label.includes(machine.machineId)?label:label+' · '+machine.machineId]];
  }));
  const now=Math.max(clock,Date.now());
  const signals:Record<string,Signal>=Object.fromEntries(machines.map(machine=>{
    const id=machine.machineId;
    const fresh=Object.prototype.hasOwnProperty.call(receivedAt,id) && now-receivedAt[id]<=60000;
    return [id,getStatusFromTelemetry(telemetry[id],fresh)];
  }));
  const labelAt=labelDraft ?? savedLabels;
  const linked=document.factory.placements.flatMap(placement=>{
    const machine=placement.deviceId && byId.get(placement.deviceId);
    return machine ? [{placement,machine}] : [];
  });
  const labels=Object.fromEntries(linked.map(({placement,machine})=>
    [placement.id,{text:machine.name,state:signals[machine.machineId] ?? 'offline',at:labelAt[placement.id]}]));
  // The position shown for the chosen target: its own, or for "all" the shared value ('' when they differ).
  const targetIds=labelTarget==='all' ? linked.map(item=>item.placement.id) : [labelTarget];
  const targetValues=new Set(targetIds.map(id=>labelAt[id] ?? defaultLabelAt));
  const targetAt=targetValues.size===1 ? [...targetValues][0] : '';
  const setLabelAt=(at:LabelAt)=>setLabelDraft(current=>{
    const next={...(current ?? savedLabels)};
    for(const id of targetIds)next[id]=at;
    return next;
  });
  const openPlacement=(id:string|null)=>{
    const device=document.factory.placements.find(item=>item.id===id)?.deviceId;
    if(device && byId.has(device))onSelect(device);
  };
  const editView = () => {
    setNotice('');
    setTouchRotate(false);
    setDraft(savedView ?? document.view);
    setLabelDraft(savedLabels);
    setLabelTarget('all');
  };
  const cancelEdit = () => { setDraft(undefined); setLabelDraft(undefined); setNotice(''); };
  const saveView = async () => {
    if (!draft || saving) return;
    setSaving(true);
    setNotice('');
    try {
      // Keep only positions for placements that still exist, so stale ids do not pile up.
      const ids=new Set(document.factory.placements.map(placement=>placement.id));
      const labels=Object.fromEntries(Object.entries(labelDraft ?? savedLabels).filter(([id])=>ids.has(id)));
      // Record this screen's ratio so other screens show the same frame.
      const pinned = pin.current?.(draft) ?? draft;
      const result = await factoryViewApi.save({ ...pinned, labels });
      if (!result.success || !result.data) throw new Error('Save failed');
      const [pose, saved] = splitView(result.data.view);
      setSavedView(pose); setSavedLabels(saved);
      setDraft(undefined); setLabelDraft(undefined);
      setNotice('개인 시점을 저장했습니다.');
    } catch {
      setNotice('시점을 저장하지 못했습니다. 다시 시도해 주세요.');
    } finally {
      setSaving(false);
    }
  };
  const zoom = (factor: number) => setDraft(view => view && { ...view, zoom: Math.min(12, Math.max(.4, view.zoom * factor)) });
  return <section className="factory-studio-board factory-studio-personal-board" aria-label="3D 공장 현황">
    <div className="factory-studio-heading factory-studio-personal-heading">
      <h2>3D 공장 배치</h2>
      <div className="factory-studio-view-actions">
        {draft ? <>
          <button type="button" className="factory-studio-view-reset" onClick={saveView} disabled={saving}>{saving ? '저장 중' : '현재 뷰어 저장'}</button>
          <button type="button" className="factory-studio-view-reset" disabled={saving} onClick={cancelEdit}>취소</button>
        </> : <>
          <span className="text-xs">고정됨</span>
          {viewLoad === 'error'
            ? <button type="button" className="factory-studio-view-reset" onClick={() => { setViewLoad('loading'); setRetry(value => value + 1); }}>시점 다시 불러오기</button>
            : <button type="button" className="factory-studio-view-reset" onClick={editView} disabled={viewLoad !== 'ready'}>뷰어 수정</button>}
        </>}
      </div>
    </div>
    {draft && <div className="factory-studio-view-tools">
      <button type="button" aria-pressed={!touchRotate} disabled={saving} onClick={() => setTouchRotate(false)}>드래그 이동</button>
      <button type="button" aria-pressed={touchRotate} disabled={saving} onClick={() => setTouchRotate(true)}>드래그 회전</button>
      <button type="button" aria-label="확대" disabled={saving} onClick={() => zoom(1.16)}>+</button>
      <button type="button" aria-label="축소" disabled={saving} onClick={() => zoom(1 / 1.16)}>−</button>
      <button type="button" disabled={saving} onClick={() => setDraft(document.view)}>기본값</button>
      {linked.length > 0 && <span className="factory-studio-label-tools">
        <label>이름표<select value={labelTarget} disabled={saving} onChange={event => setLabelTarget(event.target.value)}>
          <option value="all">전체 장비</option>
          {linked.map(({placement,machine}) => <option key={placement.id} value={placement.id}>{machine.name}</option>)}
        </select></label>
        <label><span className="sr-only">이름표 위치</span><select value={targetAt} disabled={saving}
          onChange={event => { if (event.target.value) setLabelAt(event.target.value as LabelAt); }}>
          {targetAt === '' && <option value="">위치 혼합</option>}
          {Object.entries(labelAtNames).map(([value,name]) => <option key={value} value={value}>{name}</option>)}
        </select></label>
      </span>}
    </div>}
    {notice && <p role="status" className="factory-studio-view-notice">{notice}</p>}
    <FactoryCanvas factory={document.factory} assets={document.assets} view={draft ?? savedView ?? document.view}
      dark={dark} signals={signals} selected={[]} top={false} editable={false} premium pinRef={pin} navigable={!!draft && !saving} dragRotate={touchRotate}
      hoverLabels={draft ? undefined : hoverLabels} labels={labels} onView={draft && !saving ? setDraft : undefined} onPick={draft ? undefined : openPlacement}
      fallback={<div className="factory-studio-jumps" aria-label="설비 상세보기">
        {document.factory.placements.flatMap(placement=>{
          const machine=placement.deviceId && byId.get(placement.deviceId);
          return machine ? [<button key={placement.id} type="button" onClick={()=>onSelect(machine.machineId)}>{machine.name}</button>] : [];
        })}
      </div>}/>
  </section>;
}
