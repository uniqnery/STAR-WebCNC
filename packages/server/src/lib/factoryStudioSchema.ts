import { z } from 'zod';

const coordinate = z.number().finite().min(-200000).max(200000);
const dimension = z.number().finite().min(.001).max(200000);
const angle = z.number().finite().min(-3600).max(3600);
const color = z.string().regex(/^#[0-9a-f]{6}$/i);
const name = z.string().trim().min(1).max(80);
const id = z.string().trim().min(1).max(100);
const dimensionOffset = z.number().finite().min(-250).max(250);
const point = z.tuple([coordinate, coordinate]);
const side = z.enum(['north', 'east', 'south', 'west']);
const part = z.object({
  name, shape: z.enum(['box', 'plate', 'cylinder', 'window', 'beacon', 'badge']),
  x: coordinate, y: coordinate, z: coordinate, width: dimension, height: dimension, depth: dimension,
  angle, tilt: angle.optional(), roll: angle.optional(), color,
});
export const factoryViewSchema = z.object({
    yaw: z.number().finite().min(-Math.PI).max(Math.PI),
    pitch: z.number().finite().min(-1.45).max(1.45),
    zoom: z.number().finite().min(.4).max(12),
    offset: z.tuple([dimensionOffset, dimensionOffset, dimensionOffset]).optional(),
    // Width/height of the screen the view was saved on; other screens keep that frame visible.
    aspect: z.number().finite().min(.3).max(6).optional(),
});

/** Where a user wants each machine's name tag, keyed by placement id (personal setting only). */
export const factoryLabelPlacements = ['beacon-below', 'beacon-above', 'beacon-right', 'machine-right'] as const;
export const factoryPersonalViewSchema = factoryViewSchema.extend({
  labels: z.record(id, z.enum(factoryLabelPlacements))
    .refine(labels => Object.keys(labels).length <= 300, { message: 'Too many label settings' })
    .optional(),
});

export const factoryStudioSchema = z.object({
  version: z.literal(1),
  revision: z.number().int().nonnegative(),
  assets: z.array(z.object({
    id, name, kind: z.enum(['machine', 'feeder', 'other', 'misc']), parts: z.array(part).min(1).max(250),
  })).max(100),
  factory: z.object({
    width: dimension.min(1000), depth: dimension.min(1000),
    placements: z.array(z.object({ id, asset: id, name, x: coordinate, z: coordinate, angle, deviceId: id.optional() })).max(300),
    lines: z.array(z.object({ id, name, width: dimension.max(20000), color, points: z.array(point).min(2).max(100) })).max(150),
    columns: z.array(z.object({ id, name, shape: z.enum(['square', 'round']), x: coordinate, z: coordinate,
      width: dimension, depth: dimension, height: dimension, color })).max(150),
    wall: z.object({ sides: z.array(side).min(1).max(2), height: dimension.max(30000), color }).nullable(),
    floorColors: z.object({ light: color.optional(), dark: color.optional() }),
  }),
  view: factoryViewSchema,
}).superRefine((document, context) => {
  const assets = new Map(document.assets.map(asset => [asset.id, asset.kind]));
  const ids = [...document.factory.placements, ...document.factory.lines, ...document.factory.columns].map(item => item.id);
  const devices = document.factory.placements.flatMap(item => item.deviceId ? [item.deviceId] : []);
  if (assets.size !== document.assets.length || new Set(ids).size !== ids.length || new Set(devices).size !== devices.length ||
      document.factory.placements.some(item => !assets.has(item.asset) || (item.deviceId && assets.get(item.asset) !== 'machine'))) {
    context.addIssue({ code: 'custom', message: '중복 항목 또는 유효하지 않은 모델·설비 연결입니다.' });
  }
  const sides = document.factory.wall?.sides;
  if (sides?.length === 2 && (sides[0] === sides[1] || ['north:south','south:north','east:west','west:east'].includes(sides.join(':')))) {
    context.addIssue({ code: 'custom', message: '두 벽은 서로 맞닿는 가장자리를 선택해야 합니다.' });
  }
});
