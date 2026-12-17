import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { factoryStudioApi } from '../../lib/api';
import { useAuthStore } from '../../stores/authStore';
import { useMachineStore } from '../../stores/machineStore';
import { FactoryCanvas, useFactoryDark } from './FactoryCanvas';
import { baseView, defaultFloor, initialStudio, kinds, shapes, sideNames } from './types';
import type { Asset, FactoryDocument, Kind, Point, Shape, Side, ViewPose } from './types';
import starter from './sample.json';

const sample = starter as unknown as { assets: Asset[]; factory: FactoryDocument['factory'] };
const palette = ['#858f9e','#bcc6d2','#275197','#243451','#252c37','#969eaa','#425865','#d7dce5'];
const emptySignals = {};
const partFields = {
  width:'가로',height:'높이',depth:'깊이',x:'X',y:'Y',z:'Z',angle:'회전',tilt:'기울기',roll:'좌우 기울기',
} as const;

function NumberField({ label, value, apply, min, max }: {
  label: string; value: number; apply: (value: number) => void; min?: number; max?: number;
}) {
  return <label>{label}
    <input key={value} type="number" step="any" defaultValue={Number(value.toFixed(3))} min={min} max={max}
      onBlur={event=>{
        const input=event.currentTarget;
        if(input.validity.valid && Number.isFinite(input.valueAsNumber) && input.valueAsNumber!==Number(value.toFixed(3)))apply(input.valueAsNumber);
      }}
      onKeyDown={event=>{if(event.key==='Enter')event.currentTarget.blur();}}/>
  </label>;
}
type TiltPivot = 'bottom' | 'center' | 'top';
const tiltPivots: Record<TiltPivot, string> = { bottom: '아래 앞 모서리', center: '중심', top: '위 앞 모서리' };
const round3 = (value: number) => Math.round(value * 1000) / 1000;

/**
 * Tilts the chosen parts together about the model's X axis (front = +z), as one rigid group.
 * Positive `backward` leans the top of the group toward the back. Adding the same angle to each
 * part's tilt is exact because tilt is the outermost rotation (Euler XYZ).
 */
function tiltParts(parts: Asset['parts'], indexes: number[], backward: number, pivot: TiltPivot) {
  const chosen = indexes.map(index => parts[index]).filter(Boolean);
  if (!chosen.length || !backward) return;
  const ys = chosen.flatMap(part => [part.y - part.height / 2, part.y + part.height / 2]);
  const zs = chosen.flatMap(part => [part.z - part.depth / 2, part.z + part.depth / 2]);
  const pivotY = pivot === 'bottom' ? Math.min(...ys) : pivot === 'top' ? Math.max(...ys) : (Math.min(...ys) + Math.max(...ys)) / 2;
  const pivotZ = pivot === 'center' ? (Math.min(...zs) + Math.max(...zs)) / 2 : Math.max(...zs);
  const degrees = -backward, radians = degrees * Math.PI / 180, cos = Math.cos(radians), sin = Math.sin(radians);
  for (const part of chosen) {
    const dy = part.y - pivotY, dz = part.z - pivotZ;
    part.y = round3(pivotY + dy * cos - dz * sin);
    part.z = round3(pivotZ + dy * sin + dz * cos);
    part.tilt = round3((part.tilt ?? 0) + degrees);
  }
}

function ColorField({ label, value, apply }: { label:string; value:string; apply:(value:string)=>void }) {
  return <label>{label}
    <input type="color" value={value} onChange={event=>apply(event.target.value)}/>
    <input key={value} aria-label={label+' HEX'} defaultValue={value} maxLength={7}
      onBlur={event=>{if(/^#[0-9a-f]{6}$/i.test(event.target.value))apply(event.target.value);}}
      onKeyDown={event=>{if(event.key==='Enter')event.currentTarget.blur();}}/>
  </label>;
}

export function FactoryStudioEditor() {
  const role=useAuthStore(state=>state.user?.role);
  if(role!=='HQ_ENGINEER')return <p className="p-6" role="alert">본사 엔지니어 전용 페이지입니다.</p>;
  return <Editor/>;
}

function Editor() {
  const machines=useMachineStore(state=>state.machines);
  const fetchMachines=useMachineStore(state=>state.fetchMachines);
  const dark=useFactoryDark();
  const [saved,setSaved]=useState<FactoryDocument|null>(null);
  const [draft,setDraft]=useState<FactoryDocument|null>(null);
  const [mode,setMode]=useState<'layout'|'model'>('layout');
  const [asset,setAsset]=useState<Asset|null>(null);
  const [selected,setSelected]=useState<string[]>([]);
  const [view,setView]=useState<ViewPose>(baseView);
  const [modelView,setModelView]=useState<ViewPose>(baseView);
  const pinView=useRef<(view:ViewPose)=>ViewPose>();
  const [modelFitRevision,setModelFitRevision]=useState(0);
  const [top,setTop]=useState(true);
  const [tool,setTool]=useState<'line'|'square'|'round'|null>(null);
  const [points,setPoints]=useState<Point[]>([]);
  const [shape,setShape]=useState<Shape>('box');
  const [status,setStatus]=useState('공장 배치를 불러오는 중입니다.');
  const [busy,setBusy]=useState(false);
  const [chooser,setChooser]=useState<'create'|'open'|'insert'|'column'|null>(null);
  const [kind,setKind]=useState<Kind|'all'>('all');
  const [choice,setChoice]=useState('');
  const [preview,setPreview]=useState(false);
  const [undo,setUndo]=useState<FactoryDocument[]>([]);
  const [modelUndo,setModelUndo]=useState<Asset[]>([]);
  const [reload,setReload]=useState(0);
  const [tiltPivot,setTiltPivot]=useState<TiltPivot>('bottom');
  const [tiltRun,setTiltRun]=useState(0);

  useEffect(()=>{
    let active=true;
    factoryStudioApi.get().then(response=>{
      if(!active)return;
      if(!response.success)throw new Error('Load failed');
      const value=response.data ?? initialStudio(sample.assets);
      setSaved(value);setDraft(structuredClone(value));setView(value.view);setStatus('');
      setUndo([]);setSelected([]);setTool(null);setPoints([]);
    }).catch(()=>{if(active)setStatus('공장 배치를 불러오지 못했습니다.');});
    return ()=>{active=false;};
  },[reload]);
  useEffect(()=>{void fetchMachines({metadataOnly:true});},[fetchMachines]);

  const modelMode=mode==='model';
  const factory=draft?.factory;
  const partIndex=modelMode && selected.length===1?Number(selected[0]):-1;
  const part=asset?.parts[partIndex];
  const activeId=!modelMode&&selected.length===1?selected[0]:undefined;
  const placement=factory?.placements.find(item=>item.id===activeId);
  const line=factory?.lines.find(item=>item.id===activeId);
  const column=factory?.columns.find(item=>item.id===activeId);
  const placementKind=draft?.assets.find(item=>item.id===placement?.asset)?.kind;
  const modelFactory=useMemo<FactoryDocument['factory']>(()=>({
    width:4000,depth:3000,lines:[],columns:[],wall:null,floorColors:{},
    placements:asset?[{id:'model',asset:asset.id,name:asset.name,x:0,z:0,angle:0}]:[],
  }),[asset]);
  const modelAssets=useMemo(()=>asset?[asset]:[],[asset]);
  const renderedFactory=useMemo(()=>{
    if(modelMode)return modelFactory;
    if(!factory || tool!=='line' || points.length<2)return factory;
    return {...factory,lines:[...factory.lines,{id:'drawing',name:'',width:750,color:'#7395b5',points}]};
  },[modelMode,modelFactory,factory,tool,points]);
  const layoutDirty=Boolean(saved&&draft&&JSON.stringify(saved.factory)!==JSON.stringify(draft.factory));

  function edit(change:(next:FactoryDocument)=>void) {
    if(!draft)return;
    const next=structuredClone(draft);change(next);
    setUndo(history=>[...history.slice(-29),draft]);setDraft(next);
  }
  function editModel(change:(next:Asset)=>void) {
    if(!asset)return;
    const next=structuredClone(asset);change(next);
    setModelUndo(history=>[...history.slice(-29),asset]);setAsset(next);
  }
  function undoLast() {
    if(modelMode){
      const previous=modelUndo.at(-1);
      if(previous){setAsset(previous);setModelUndo(modelUndo.slice(0,-1));}
    } else {
      const previous=undo.at(-1);
      if(previous){setDraft(previous);setUndo(undo.slice(0,-1));}
    }
    setSelected([]);
  }
  function removeSelection() {
    if(!selected.length)return;
    if(modelMode) editModel(next=>{next.parts=next.parts.filter((_,i)=>!selected.includes(String(i)));});
    else if(window.confirm('선택한 항목을 배치에서 삭제할까요?')) edit(next=>{
      const f=next.factory;
      f.placements=f.placements.filter(item=>!selected.includes(item.id));
      f.lines=f.lines.filter(item=>!selected.includes(item.id));
      f.columns=f.columns.filter(item=>!selected.includes(item.id));
    });
    else return;
    setSelected([]);
  }
  useEffect(()=>{
    const listener=(event:KeyboardEvent)=>{
      if(event.key==='Escape'){setSelected([]);setTool(null);setPoints([]);return;}
      if((event.target as HTMLElement)?.closest('input,textarea,select,[contenteditable]'))return;
      if(event.key==='Delete'&&modelMode){event.preventDefault();removeSelection();}
      if(event.key.toLowerCase()==='z'&&(event.ctrlKey||event.metaKey)&&!event.shiftKey){event.preventDefault();undoLast();}
    };
    window.addEventListener('keydown',listener);
    return ()=>window.removeEventListener('keydown',listener);
  });
  async function persist(value:FactoryDocument,retainLayout=false) {
    if(busy)return false;
    setBusy(true);
    try{
      const result=await factoryStudioApi.save(value);
      if(!result.success||!result.data)throw new Error(result.error?.message||'저장하지 못했습니다.');
      setSaved(result.data);
      setDraft(retainLayout && draft?{...result.data,factory:draft.factory}:result.data);
      setUndo([]);
      setStatus('서버에 저장했습니다.');
      return true;
    }catch(error){
      setStatus(error instanceof Error?error.message:'서버에 저장하지 못했습니다.');return false;
    }finally{setBusy(false);}
  }
  function choose(type:NonNullable<typeof chooser>) {
    setKind(type==='create'?'machine':'all');setChoice(type==='column'?'square':'');setChooser(type);
  }
  function confirmChoice() {
    if(chooser==='column'){setTool(choice==='round'?'round':'square');setPoints([]);setSelected([]);setChooser(null);return;}
    if(chooser==='open'||chooser==='create'){
      if(asset && !window.confirm('현재 모델 편집을 종료할까요?'))return;
      const chosen=draft?.assets.find(item=>item.id===choice);
      if(chooser==='open'&&!chosen)return;
      setAsset(chooser==='open'&&chosen?structuredClone(chosen):{id:crypto.randomUUID(),name:'',kind:kind==='all'?'machine':kind,parts:[]});
      setModelUndo([]);setSelected([]);fitModelView();
    } else if(chooser==='insert'){
      const chosen=draft?.assets.find(item=>item.id===choice);
      if(!chosen)return;
      const id=crypto.randomUUID();
      edit(next=>{next.factory.placements.push({id,asset:chosen.id,name:chosen.name,x:0,z:0,angle:0});});
      setSelected([id]);
    }
    setChooser(null);
  }
  function pick(id:string|null,multi:boolean,point:Point|null) {
    if(!modelMode&&tool&&point&&factory){
      const bounded:Point=[Math.max(-factory.width/2,Math.min(factory.width/2,point[0])),
        Math.max(-factory.depth/2,Math.min(factory.depth/2,point[1]))];
      if(tool==='line'){setPoints(previous=>[...previous,bounded]);return;}
      const newId=crypto.randomUUID();
      edit(next=>{next.factory.columns.push({id:newId,name:tool==='round'?'원형 기둥':'사각 기둥',shape:tool,
        x:bounded[0],z:bounded[1],width:350,depth:350,height:2500,color:'#bcc6d2'});});
      setSelected([newId]);setTool(null);return;
    }
    setSelected(previous=>!id?[]:!multi?[id]:previous.includes(id)?previous.filter(item=>item!==id):[...previous,id]);
  }
  function move(ids:string[],dx:number,dz:number) {
    if(!factory)return;
    const items=[...factory.placements,...factory.columns].filter(item=>ids.includes(item.id));
    const lines=factory.lines.filter(item=>ids.includes(item.id));
    const all:Point[]=[...items.map(item=>[item.x,item.z] as Point),...lines.flatMap(item=>item.points)];
    if(!all.length)return;
    const xs=all.map(p=>p[0]),zs=all.map(p=>p[1]);
    dx=Math.max(-factory.width/2-Math.min(...xs),Math.min(factory.width/2-Math.max(...xs),dx));
    dz=Math.max(-factory.depth/2-Math.min(...zs),Math.min(factory.depth/2-Math.max(...zs),dz));
    setSelected(ids);
    edit(next=>{
      for(const item of [...next.factory.placements,...next.factory.columns])if(ids.includes(item.id)){item.x+=dx;item.z+=dz;}
      for(const item of next.factory.lines)if(ids.includes(item.id))item.points=item.points.map(([x,z])=>[x+dx,z+dz]);
    });
  }
  function finishLine() {
    if(points.length<2){setStatus('점을 두 개 이상 선택하세요.');return;}
    const id=crypto.randomUUID();
    edit(next=>{next.factory.lines.push({id,name:'바닥선 '+(next.factory.lines.length+1),points,width:750,color:'#c5d2e2'});});
    setTool(null);setPoints([]);setSelected([id]);
  }
  function changeWall(value:string) {
    const sides:Side[]=value==='rear-pair'?[Math.cos(view.yaw)>=0?'north':'south',Math.sin(view.yaw)<=0?'east':'west']:value?[value as Side]:[];
    edit(next=>{next.factory.wall=sides.length?{sides,height:next.factory.wall?.height??500,color:next.factory.wall?.color??'#f5f7fb'}:null;});
  }
  function saveLayout() {
    if(draft && !tool && window.confirm('공장 배치를 저장하고 대시보드에 반영할까요?'))void persist(draft);
  }
  function applyView() {
    if(!saved || !saved.revision || layoutDirty){setStatus('공장 배치를 먼저 저장하세요.');return;}
    if(top){setStatus('3D 미리보기에서 각도를 맞추세요.');return;}
    // Record this pane's ratio so the dashboard shows the same frame on any screen.
    if(window.confirm('현재 각도와 확대율을 대시보드에 적용할까요?'))void persist({...saved,view:pinView.current?.(view) ?? view});
  }
  function fitModelView() {
    setModelView(baseView);
    setModelFitRevision(revision=>revision+1);
    setTop(false);
  }
  function changeMode(next:'model'|'layout') {
    setMode(next);setTop(next==='layout');setSelected([]);setTool(null);setPoints([]);
  }
  if(!draft||!factory||!renderedFactory)return <div className="factory-studio-editor"><p role="status">{status}</p>
    <button onClick={()=>setReload(value=>value+1)}>다시 불러오기</button></div>;

  const controls=(children:ReactNode)=><div className="factory-studio-actions">{children}</div>;
  const available=draft.assets.filter(item=>kind==='all'||item.kind===kind);
  const lineup=[
    ...factory.placements.map(item=>[item.id,(kinds[draft.assets.find(a=>a.id===item.asset)?.kind??'misc'])+' · '+item.name]),
    ...factory.lines.map(item=>[item.id,'바닥선 · '+item.name]),
    ...factory.columns.map(item=>[item.id,'기둥 · '+item.name]),
  ];
  const floorTheme=dark?'dark':'light';
  const canvas=<FactoryCanvas factory={renderedFactory} assets={modelMode?modelAssets:draft.assets} dark={dark} view={modelMode?modelView:view} top={top}
    editable editingParts={modelMode} modelFitRevision={modelFitRevision} drawing={Boolean(tool)}
    selected={selected} signals={emptySignals} onView={modelMode?setModelView:setView} onPick={pick} onMove={move} pinRef={pinView}/>;
  return <div className="factory-studio-editor">
    <div className="factory-studio-heading"><h1>Factory Studio</h1><Link to="/admin/templates">템플릿 편집</Link></div>
    {controls(<>
      <button aria-pressed={modelMode} onClick={()=>changeMode('model')}>모델 편집</button>
      <button aria-pressed={!modelMode} onClick={()=>changeMode('layout')}>공장 배치</button>
      <button disabled={modelMode?!modelUndo.length:!undo.length} onClick={undoLast}>작업 취소</button>
    </>)}
    <div className="factory-studio-grid">
      <section className="factory-studio-panel">
        <h2>모델 라이브러리</h2>
        {modelMode ? <>
          {controls(<><button onClick={()=>choose('create')}>새 모델 등록</button><button onClick={()=>choose('open')}>모델 불러오기</button></>)}
          {asset && <>
            <label>모델 이름<input value={asset.name} maxLength={80} onChange={event=>setAsset({...asset,name:event.target.value})}/></label>
            <p>{kinds[asset.kind]}</p>
            {controls(<>
              <button disabled={busy||!asset.parts.length||!asset.name.trim()} onClick={()=>{
                if(!saved||!window.confirm('모델을 저장할까요?'))return;
                const next={...asset,name:asset.name.trim()};
                void persist({...saved,assets:saved.assets.some(item=>item.id===asset.id)?
                  saved.assets.map(item=>item.id===asset.id?next:item):[...saved.assets,next]},true);
              }}>저장</button>
              <button onClick={()=>{if(window.confirm('저장하지 않은 모델 편집을 취소할까요?')){setAsset(null);setSelected([]);setModelUndo([]);}}}>취소</button>
            </>)}
          </>}
        </> : <>
          {controls(<>
            <button onClick={()=>choose('insert')}>모델 삽입</button>
            <button onClick={()=>{setTool('line');setPoints([]);setSelected([]);setStatus('시작점과 꼭짓점을 클릭하세요.');}}>바닥선 삽입</button>
            <button onClick={()=>choose('column')}>구조물 삽입</button>
          </>)}
          <NumberField label="공장 길이 (mm)" value={factory.width} min={1000} max={200000} apply={value=>edit(next=>{next.factory.width=value;})}/>
          <NumberField label="공장 폭 (mm)" value={factory.depth} min={1000} max={200000} apply={value=>edit(next=>{next.factory.depth=value;})}/>
          <label>바닥색 · {dark?'다크 모드':'라이트 모드'}
            <select value={factory.floorColors[floorTheme]?'custom':'default'} onChange={event=>{
              const custom=event.target.value==='custom';
              edit(next=>{if(custom)next.factory.floorColors[floorTheme]=defaultFloor[floorTheme];else delete next.factory.floorColors[floorTheme];});
            }}><option value="default">기본</option><option value="custom">직접 지정</option></select>
          </label>
          {factory.floorColors[floorTheme]&&<ColorField label="바닥 색상" value={factory.floorColors[floorTheme]??defaultFloor[floorTheme]} apply={value=>edit(next=>{next.factory.floorColors[floorTheme]=value;})}/>}
          <label>벽 배치<select value={factory.wall?.sides.length===2?'rear-pair':factory.wall?.sides[0]??''} onChange={event=>changeWall(event.target.value)}>
            <option value="">없음</option>{Object.entries(sideNames).map(([key,name])=><option key={key} value={key}>{name} 고정</option>)}
            <option value="rear-pair">현재 뷰 기준 뒤쪽 두 벽</option>
          </select></label>
          {factory.wall&&<>
            <p>{factory.wall.sides.map(side=>sideNames[side]).join(' / ')}</p>
            <NumberField label="벽 높이 (mm)" value={factory.wall.height} min={1} max={30000} apply={value=>edit(next=>{if(next.factory.wall)next.factory.wall.height=value;})}/>
            <ColorField label="벽 색상" value={factory.wall.color} apply={value=>edit(next=>{if(next.factory.wall)next.factory.wall.color=value;})}/>
          </>}
          {!factory.placements.length&&<button onClick={()=>edit(next=>{next.factory=structuredClone(sample.factory);})}>8대 예제 배치 열기</button>}
          {controls(<>
            <button disabled={busy} onClick={saveLayout}>저장</button>
            <button disabled={busy} onClick={()=>{if(saved&&window.confirm('저장하지 않은 배치 변경을 취소할까요?')){setDraft(saved);setSelected([]);setTool(null);setPoints([]);setUndo([]);}}}>취소</button>
          </>)}
          <button disabled={busy} onClick={()=>{if(!layoutDirty||window.confirm('저장하지 않은 변경을 버리고 다시 불러올까요?'))setReload(value=>value+1);}}>서버 저장본 다시 불러오기</button>
        </>}
      </section>
      <section className="factory-studio-panel factory-studio-center">
        {controls(<>
          <button aria-pressed={top} onClick={()=>setTop(true)}>평면도</button>
          <button aria-pressed={!top} onClick={()=>setTop(false)}>3D 미리보기</button>
          <button onClick={modelMode?fitModelView:()=>{setView(saved?.view??baseView);setTop(false);}}>
            {modelMode?'모델 화면 맞춤':'기본 각도'}
          </button>
          {!modelMode&&<>
            <button disabled={top||layoutDirty||!saved?.revision} onClick={()=>setPreview(true)}>대시보드 미리보기</button>
            <button disabled={busy||top||layoutDirty||!saved?.revision} onClick={applyView}>대시보드 뷰어에 적용</button>
          </>}
          {tool==='line'&&<button onClick={finishLine}>그리기 완료</button>}
        </>)}
        {canvas}
        <p className="text-xs">빈 공간 드래그로 화면 이동 · 왼쪽 클릭으로 선택 · 휠 버튼으로 회전 · 휠로 확대</p>
      </section>
      <section className="factory-studio-panel">
        <h2>{modelMode?'모델 부품':'배치 목록'}</h2>
        <label><span className="sr-only">편집 대상</span><select size={6} multiple value={selected}
          onChange={event=>setSelected(Array.from(event.target.selectedOptions,option=>option.value))}>
          {(modelMode?(asset?.parts??[]).map((item,i)=>[String(i),item.name]):lineup).map(([id,name])=><option key={id} value={id}>{name}</option>)}
        </select></label>
        {modelMode&&asset&&<label>부품 형태<select value={shape} onChange={event=>setShape(event.target.value as Shape)}>
          {Object.entries(shapes).filter(([type])=>type!=='badge').map(([type,name])=><option value={type} key={type}>{name}</option>)}
        </select><button onClick={()=>{
          const height=shape==='plate'?50:shape==='beacon'?360:shape==='window'?420:500;
          editModel(next=>{next.parts.push({shape,name:shapes[shape],width:shape==='beacon'?210:500,height,depth:shape==='window'?12:shape==='beacon'?210:500,
            x:0,y:shape==='beacon'?1600:height/2,z:0,angle:0,color:shape==='window'?'#425865':palette[0]});});
          setSelected([String(asset.parts.length)]);
        }}>부품 추가</button></label>}
        <div className="factory-studio-properties">
          {part&&<>
            <label>부품 이름<input key={partIndex} value={part.name} onChange={event=>editModel(next=>{next.parts[partIndex].name=event.target.value;})}/></label>
            {Object.entries(partFields).map(([key,label])=>{
              const field=key as keyof typeof partFields;
              return <NumberField key={partIndex+key} label={label+(['angle','tilt','roll'].includes(key)?' (°)':' (mm)')}
                value={part[field]??0} min={['width','height','depth'].includes(key)?.001:undefined}
                apply={value=>editModel(next=>{next.parts[partIndex][field]=value;})}/>;
            })}
            <label>기본 팔레트<select value={palette.includes(part.color)?part.color:''} onChange={event=>{
              if(event.target.value)editModel(next=>{next.parts[partIndex].color=event.target.value;});
            }}><option value="">사용자 지정</option>{palette.map(color=><option key={color}>{color}</option>)}</select></label>
            <ColorField label="부품 색상" value={part.color} apply={value=>editModel(next=>{next.parts[partIndex].color=value;})}/>
          </>}
          {placement&&<>
            {(['x','z','angle'] as const).map(key=><NumberField key={placement.id+key} label={key==='angle'?'회전 (°)':key.toUpperCase()+' (mm)'} value={placement[key]}
              apply={value=>edit(next=>{const row=next.factory.placements.find(item=>item.id===placement.id);if(row)row[key]=value;})}/>)}
            {placementKind==='machine'&&<label>연동할 설비
              <select value={placement.deviceId??''} onChange={event=>{
                const value=event.target.value;
                edit(next=>{const row=next.factory.placements.find(item=>item.id===placement.id);if(row)row.deviceId=value||undefined;});
              }}>
                <option value="">연동 안 함</option>
                {placement.deviceId&&!machines.some(machine=>machine.machineId===placement.deviceId)&&<option value={placement.deviceId}>{placement.deviceId} · 기존 연결</option>}
                {machines.map(machine=><option key={machine.machineId} value={machine.machineId}
                  disabled={factory.placements.some(item=>item.id!==placement.id&&item.deviceId===machine.machineId)}>
                  {machine.name} ({machine.machineId})
                </option>)}
              </select>
            </label>}
          </>}
          {line&&<>
            <NumberField label="선 폭 (mm)" value={line.width} min={1} max={20000} apply={value=>edit(next=>{next.factory.lines.find(item=>item.id===line.id)!.width=value;})}/>
            <ColorField label="선 색상" value={line.color} apply={value=>edit(next=>{next.factory.lines.find(item=>item.id===line.id)!.color=value;})}/>
            {line.points.flatMap((point,index)=>point.map((value,axis)=><NumberField key={line.id+index+':'+axis} label={`점 ${index+1} ${axis===0?'X':'Z'} (mm)`} value={value}
              apply={number=>edit(next=>{next.factory.lines.find(item=>item.id===line.id)!.points[index][axis]=number;})}/>))}
          </>}
          {column&&<>
            {(['x','z','width','depth','height'] as const).filter(key=>column.shape!=='round'||key!=='depth').map(key=>
              <NumberField key={column.id+key} label={(key==='width'&&column.shape==='round'?'지름':partFields[key])+' (mm)'}
                value={column[key]} min={key==='x'||key==='z'?undefined:1}
                apply={value=>edit(next=>{const item=next.factory.columns.find(row=>row.id===column.id)!;item[key]=value;if(key==='width'&&item.shape==='round')item.depth=value;})}/>)}
            <ColorField label="기둥 색상" value={column.color} apply={value=>edit(next=>{next.factory.columns.find(item=>item.id===column.id)!.color=value;})}/>
          </>}
        </div>
        {selected.length>1&&<p>{selected.length}개 항목 선택됨</p>}
        {modelMode&&selected.length>1&&<div className="factory-studio-properties">
          <label>기울이기 기준<select value={tiltPivot} onChange={event=>setTiltPivot(event.target.value as TiltPivot)}>
            {Object.entries(tiltPivots).map(([key,name])=><option key={key} value={key}>{name}</option>)}
          </select></label>
          <NumberField key={'group-tilt'+tiltRun} label="선택 부품 함께 기울이기 (°, + 위쪽이 뒤로)" value={0}
            apply={value=>{
              editModel(next=>{tiltParts(next.parts,selected.map(Number),value,tiltPivot);});
              setTiltRun(run=>run+1);
            }}/>
        </div>}
        {!modelMode&&!!selected.length&&<button onClick={removeSelection}>선택 항목 삭제</button>}
      </section>
    </div>
    <p role="status">{status}</p>
    {chooser&&<StudioModal title={{create:'새 모델 등록',open:'모델 불러오기',insert:'모델 삽입',column:'구조물 삽입'}[chooser]} close={()=>setChooser(null)}>
      {chooser==='column'?<label>기둥 형태<select value={choice} onChange={event=>setChoice(event.target.value)}>
        <option value="square">사각 기둥</option><option value="round">원형 기둥</option>
      </select></label>:<>
        <label>분류<select value={kind} onChange={event=>{setKind(event.target.value as Kind|'all');setChoice('');}}>
          {chooser!=='create'&&<option value="all">전체</option>}{Object.entries(kinds).map(([key,name])=><option key={key} value={key}>{name}</option>)}
        </select></label>
        {chooser!=='create'&&<label>등록 모델<select value={choice} onChange={event=>setChoice(event.target.value)}>
          <option value="">모델 선택</option>{available.map(item=><option value={item.id} key={item.id}>{item.name}</option>)}
        </select></label>}
      </>}
      {controls(<><button disabled={chooser!=='create'&&!choice} onClick={confirmChoice}>확인</button><button onClick={()=>setChooser(null)}>취소</button></>)}
    </StudioModal>}
    {preview&&<StudioModal title="대시보드 시점 미리보기" close={()=>setPreview(false)} wide>
      <FactoryCanvas factory={factory} assets={draft.assets} view={view} dark={dark} top={false} editable={false} selected={[]} signals={emptySignals}/>
      <button onClick={()=>setPreview(false)}>닫기</button>
    </StudioModal>}
  </div>;
}

function StudioModal({title,children,close,wide}: {title:string;children:ReactNode;close:()=>void;wide?:boolean}) {
  return <dialog className="factory-studio-dialog" style={wide?{width:'min(900px,calc(100vw - 2rem))'}:undefined}
    ref={node=>{if(node&&!node.open)node.showModal();}} onCancel={event=>{event.preventDefault();close();}}>
    <h2 className="mb-3 font-semibold">{title}</h2><div className="factory-studio-panel">{children}</div>
  </dialog>;
}
