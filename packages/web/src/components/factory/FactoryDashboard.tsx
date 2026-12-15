import { useEffect, useState } from 'react';
import { factoryStudioApi } from '../../lib/api';
import { getStatusFromTelemetry } from '../../lib/machineUtils';
import { useMachineStore } from '../../stores/machineStore';
import type { Machine } from '../../stores/machineStore';
import { FactoryCanvas, useFactoryDark } from './FactoryCanvas';
import type { FactoryDocument, Signal } from './types';

export function FactoryDashboard({ machines, onSelect }: {
  machines: Machine[];
  onSelect: (machineId: string) => void;
}) {
  const [document,setDocument]=useState<FactoryDocument|null>(null);
  const [status,setStatus]=useState<'loading'|'ready'|'error'>('loading');
  const dark=useFactoryDark();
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
  const openPlacement=(id:string|null)=>{
    const device=document.factory.placements.find(item=>item.id===id)?.deviceId;
    if(device && byId.has(device))onSelect(device);
  };
  return <section className="factory-studio-board" aria-label="3D 공장 현황">
    <div className="factory-studio-heading"><h2>3D 공장 배치</h2></div>
    <FactoryCanvas factory={document.factory} assets={document.assets} view={document.view}
      dark={dark} signals={signals} selected={[]} top={false} editable={false} premium hoverLabels={hoverLabels} onPick={openPlacement}
      fallback={<div className="factory-studio-jumps" aria-label="설비 상세보기">
        {document.factory.placements.flatMap(placement=>{
          const machine=placement.deviceId && byId.get(placement.deviceId);
          return machine ? [<button key={placement.id} type="button" onClick={()=>onSelect(machine.machineId)}>{machine.name}</button>] : [];
        })}
      </div>}/>
  </section>;
}
