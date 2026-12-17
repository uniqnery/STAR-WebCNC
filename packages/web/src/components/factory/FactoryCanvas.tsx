import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { createFactoryScene, type SceneConfig } from './scene';
import type { Point, Signal, ViewPose } from './types';
import './factoryStudio.css';

type Anchor = { id: string; x: number; y: number; visible: boolean; offset?: number };
const labelGap = 6;
const signalNames: Record<Signal, string> = { running: '가동', idle: '대기', alarm: '알람', offline: '오프라인' };

interface Props extends SceneConfig {
  premium?: boolean;
  fallback?: ReactNode;
  hoverLabels?: Record<string, string>;
  /** Machine name tags drawn above each linked placement, keyed by placement id. */
  labels?: Record<string, { text: string; state: Signal }>;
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
  const [anchors,setAnchors]=useState<Anchor[]>([]);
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
        anchors: points => {
          if (!latest.current.labels) return;
          const next = points.map(point => ({ ...point, x: Math.round(point.x), y: Math.round(point.y),
            offset: point.offset === undefined ? undefined : Math.round(point.offset) }));
          setAnchors(previous => previous.length === next.length && previous.every((item, index) =>
            item.id === next[index].id && item.x === next[index].x && item.y === next[index].y
            && item.offset === next[index].offset && item.visible === next[index].visible)
            ? previous : next);
        },
      },props.premium);
    } catch { setFailed(true); }
    return () => { scene.current?.dispose(); scene.current=undefined; };
  }, []);
  useEffect(() => { scene.current?.build(latest.current); }, [props.factory,props.assets,props.dark,props.editingParts,props.modelFitRevision]);
  useEffect(() => { scene.current?.update(latest.current); }, [props.view,props.signals,props.top,props.selected,props.drawing,props.navigable,props.dragRotate]);
  return <div className={`factory-studio-viewport ${props.editable || props.navigable ? 'factory-studio-interactive' : ''}${hoverLabel ? ' factory-studio-has-hover' : ''}`} ref={host} aria-label="3D 공장 배치">
    {props.labels && anchors.map(anchor => {
      const label = props.labels?.[anchor.id];
      if (!label || !anchor.visible) return null;
      const beside = anchor.offset !== undefined;
      return <span key={anchor.id} className={`factory-studio-label factory-studio-label-${label.state}${beside ? ' factory-studio-label-beside' : ''}`}
        style={{ left: beside ? anchor.x + anchor.offset! + labelGap : anchor.x, top: anchor.y }}>
        {label.text}<b>{signalNames[label.state]}</b>
      </span>;
    })}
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
