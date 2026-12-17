import { useEffect, useRef, useState } from 'react';
import type { MutableRefObject, ReactNode } from 'react';
import { createFactoryScene, type LabelAnchor, type SceneConfig } from './scene';
import { defaultLabelAt } from './types';
import type { LabelAt, Point, Signal, ViewPose } from './types';
import './factoryStudio.css';

const labelGap = 6;
const roundAnchor = (anchor: LabelAnchor): LabelAnchor => ({
  id: anchor.id, visible: anchor.visible,
  machine: { right: Math.round(anchor.machine.right), y: Math.round(anchor.machine.y) },
  beacon: { x: Math.round(anchor.beacon.x), y: Math.round(anchor.beacon.y), right: Math.round(anchor.beacon.right),
    top: Math.round(anchor.beacon.top), bottom: Math.round(anchor.beacon.bottom) },
});
/** Tag position (left/top in px) and the CSS class that sets which side of the tag that point is. */
function labelPlacement(anchor: LabelAnchor, at: LabelAt) {
  const { machine, beacon } = anchor;
  switch (at) {
    case 'beacon-above': return { left: beacon.x, top: beacon.top - 4, side: 'above' };
    case 'beacon-right': return { left: beacon.right + labelGap, top: beacon.y, side: 'beside' };
    case 'machine-right': return { left: machine.right + labelGap, top: machine.y, side: 'beside' };
    default: return { left: beacon.x, top: beacon.bottom + 4, side: 'below' };
  }
}
const signalNames: Record<Signal, string> = { running: '가동', idle: '대기', alarm: '알람', offline: '오프라인' };

interface Props extends SceneConfig {
  premium?: boolean;
  fallback?: ReactNode;
  hoverLabels?: Record<string, string>;
  /** Machine name tags for linked placements, keyed by placement id; `at` defaults to below the beacon. */
  labels?: Record<string, { text: string; state: Signal; at?: LabelAt }>;
  onView?: (view: ViewPose) => void;
  onPick?: (id: string | null, multi: boolean, floor: Point | null) => void;
  onMove?: (ids: string[], dx: number, dz: number) => void;
  /** Set to a function that records this screen's ratio into a view before it is saved. */
  pinRef?: MutableRefObject<((view: ViewPose) => ViewPose) | undefined>;
}
export function FactoryCanvas(props: Props) {
  const host = useRef<HTMLDivElement>(null);
  const scene = useRef<ReturnType<typeof createFactoryScene>>();
  const latest = useRef(props);
  const [failed, setFailed] = useState(false);
  const [hoverId,setHoverId]=useState<string|null>(null);
  const [anchors,setAnchors]=useState<LabelAnchor[]>([]);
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
          const next = points.map(roundAnchor);
          setAnchors(previous => JSON.stringify(previous) === JSON.stringify(next) ? previous : next);
        },
      },props.premium);
    } catch { setFailed(true); }
    return () => { scene.current?.dispose(); scene.current=undefined; };
  }, []);
  useEffect(() => {
    const ref = props.pinRef;
    if (!ref) return;
    ref.current = view => scene.current?.pin(view) ?? view;
    return () => { ref.current = undefined; };
  }, [props.pinRef]);
  useEffect(() => { scene.current?.build(latest.current); }, [props.factory,props.assets,props.dark,props.editingParts,props.modelFitRevision]);
  useEffect(() => { scene.current?.update(latest.current); }, [props.view,props.signals,props.top,props.selected,props.drawing,props.navigable,props.dragRotate]);
  return <div className={`factory-studio-viewport ${props.editable || props.navigable ? 'factory-studio-interactive' : ''}${hoverLabel ? ' factory-studio-has-hover' : ''}`} ref={host} aria-label="3D 공장 배치">
    {props.labels && anchors.map(anchor => {
      const label = props.labels?.[anchor.id];
      if (!label || !anchor.visible) return null;
      const { left, top, side } = labelPlacement(anchor, label.at ?? defaultLabelAt);
      return <span key={anchor.id} className={`factory-studio-label factory-studio-label-${label.state} factory-studio-label-${side}`}
        style={{ left, top }}>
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
