import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { createFactoryScene, type SceneConfig } from './scene';
import type { Point, ViewPose } from './types';
import './factoryStudio.css';

interface Props extends SceneConfig {
  premium?: boolean;
  fallback?: ReactNode;
  hoverLabels?: Record<string, string>;
  onView?: (view: ViewPose) => void;
  onPick?: (id: string | null, multi: boolean, floor: Point | null) => void;
  onMove?: (ids: string[], dx: number, dz: number) => void;
}
export function FactoryCanvas(props: Props) {
  const host = useRef<HTMLDivElement>(null);
  const scene = useRef<ReturnType<typeof createFactoryScene>>();
  const latest = useRef(props);
  const [failed, setFailed] = useState(false);
  const [hoverId,setHoverId]=useState<string|null>(null);
  const hoverLabel=hoverId ? props.hoverLabels?.[hoverId] : undefined;
  latest.current = props;
  useEffect(() => {
    if (!host.current) return;
    try {
      scene.current = createFactoryScene(host.current,{
        hover: id => { if (latest.current.hoverLabels) setHoverId(id); },
        view: next => latest.current.onView?.(next),
        pick: (id,multi,point) => latest.current.onPick?.(id,multi,point),
        move: (ids,dx,dz) => latest.current.onMove?.(ids,dx,dz),
      },props.premium);
    } catch { setFailed(true); }
    return () => { scene.current?.dispose(); scene.current=undefined; };
  }, []);
  useEffect(() => { scene.current?.build(latest.current); }, [props.factory,props.assets,props.dark,props.editingParts,props.modelFitRevision]);
  useEffect(() => { scene.current?.update(latest.current); }, [props.view,props.signals,props.top,props.selected,props.drawing,props.navigable,props.dragRotate]);
  return <div className={`factory-studio-viewport ${props.editable || props.navigable ? 'factory-studio-interactive' : ''}${hoverLabel ? ' factory-studio-has-hover' : ''}`} ref={host} aria-label="3D 공장 배치">
    {hoverLabel && <span className="factory-studio-machine-hover">{hoverLabel}</span>}
    {failed && <><p role="status">이 환경에서 3D를 표시할 수 없습니다. 설비 목록에서 상세보기를 열 수 있습니다.</p>{props.fallback}</>}
  </div>;
}

export function useFactoryDark() {
  const [dark, setDark]=useState(()=>document.documentElement.classList.contains('dark'));
  useEffect(()=>{
    const root=document.documentElement;
    const observer=new MutationObserver(()=>setDark(root.classList.contains('dark')));
    observer.observe(root,{attributes:true,attributeFilter:['class']});
    return ()=>observer.disconnect();
  },[]);
  return dark;
}
