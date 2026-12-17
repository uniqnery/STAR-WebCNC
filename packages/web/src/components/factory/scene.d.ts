import type { Asset, FactoryDocument, Point, Signal, ViewPose } from './types';
export interface SceneConfig {
  factory: FactoryDocument['factory'];
  assets: Asset[];
  dark: boolean;
  view: ViewPose;
  top: boolean;
  editable: boolean;
  navigable?: boolean;
  dragRotate?: boolean;
  editingParts?: boolean;

  modelFitRevision?: number;
  drawing?: boolean;
  selected: string[];
  signals: Record<string, Signal>;
}
export interface LabelAnchor {
  id: string;
  visible: boolean;
  machine: { right: number; y: number };
  beacon: { x: number; y: number; right: number; top: number; bottom: number };
}
export function createFactoryScene(host: HTMLElement, callbacks: {
  hover?: (id: string | null) => void;
  view: (view: ViewPose) => void;
  pick: (id: string | null, multi: boolean, floor: Point | null) => void;
  move: (ids: string[], dx: number, dz: number) => void;
  /** Per placement, in host CSS pixels: machine outline right edge and middle; beacon lamp centre, glow-clearing right edge, cap top and base. */
  anchors?: (points: LabelAnchor[]) => void;
}, premium?: boolean): {
  build: (config: SceneConfig) => void;
  update: (config: SceneConfig) => void;
  /** The view with this screen's `aspect` and a matching zoom: saving it reproduces the current picture. */
  pin: (view: ViewPose) => ViewPose;
  dispose: () => void;
};
