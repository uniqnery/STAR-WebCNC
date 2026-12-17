export type Shape = 'box' | 'plate' | 'cylinder' | 'window' | 'beacon' | 'badge';
export type Kind = 'machine' | 'feeder' | 'other' | 'misc';
export type Side = 'north' | 'east' | 'south' | 'west';
export type Point = [number, number];
export type Signal = 'running' | 'idle' | 'alarm' | 'offline';
export interface Part {
  name: string; shape: Shape; x: number; y: number; z: number; width: number; height: number; depth: number;
  angle: number; tilt?: number; roll?: number; color: string;
}
export interface Asset { id: string; name: string; kind: Kind; parts: Part[] }
export interface Placement { id: string; asset: string; name: string; x: number; z: number; angle: number; deviceId?: string }
export interface FloorLine { id: string; name: string; width: number; color: string; points: Point[] }
export interface Column { id: string; name: string; shape: 'square' | 'round'; x: number; z: number; width: number; depth: number; height: number; color: string }
/** `aspect`: width/height of the screen the view was saved on; other screens keep that whole frame visible. */
export interface ViewPose { yaw: number; pitch: number; zoom: number; offset?: [number, number, number]; aspect?: number }
/** Where a machine's name tag sits; chosen per user, per placement. */
export type LabelAt = 'beacon-below' | 'beacon-above' | 'beacon-right' | 'machine-right';
export const labelAtNames: Record<LabelAt, string> = {
  'beacon-below': '경광등 아래', 'beacon-above': '경광등 위', 'beacon-right': '경광등 오른쪽', 'machine-right': '장비 오른쪽',
};
export const defaultLabelAt: LabelAt = 'beacon-below';
/** A user's own dashboard view: camera pose plus name tag positions keyed by placement id. */
export interface PersonalView extends ViewPose { labels?: Record<string, LabelAt> }
export interface FactoryDocument {
  version: 1;
  revision: number;
  assets: Asset[];
  factory: {
    width: number; depth: number; placements: Placement[]; lines: FloorLine[]; columns: Column[];
    wall: { sides: Side[]; height: number; color: string } | null;
    floorColors: { light?: string; dark?: string };
  };
  view: ViewPose;
}
export const kinds: Record<Kind, string> = { machine: '설비', feeder: '바피더', other: '주변장치', misc: '기타' };
export const shapes: Record<Shape, string> = { box: '박스', plate: '판', cylinder: '원통', window: '작업창', beacon: '경광등', badge: '로고' };
export const sideNames: Record<Side, string> = { north: '북쪽', east: '동쪽', south: '남쪽', west: '서쪽' };
export const baseView = { yaw: -.35, pitch: .63, zoom: 1 };
export const defaultFloor = { light: '#e0e7ef', dark: '#526780' };
export function initialStudio(assets: Asset[]): FactoryDocument {
  return { version: 1, revision: 0, assets, factory: {
    width: 28000, depth: 22000, placements: [], lines: [], columns: [], wall: null, floorColors: {},
  }, view: { ...baseView } };
}
