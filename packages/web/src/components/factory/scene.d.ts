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
export function createFactoryScene(host: HTMLElement, callbacks: {
  hover?: (id: string | null) => void;
  view: (view: ViewPose) => void;
  pick: (id: string | null, multi: boolean, floor: Point | null) => void;
  move: (ids: string[], dx: number, dz: number) => void;
  anchors?: (points: { id: string; x: number; y: number; visible: boolean }[]) => void;
}, premium?: boolean): {
  build: (config: SceneConfig) => void;
  update: (config: SceneConfig) => void;
  dispose: () => void;
};
