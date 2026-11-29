/**
 * 房间内部家具的统一碰撞与视线遮挡查询。
 *
 * 直接复用场景 Canvas 的 PROPS 数据，确保视觉家具、移动阻挡和视线遮挡
 * 使用同一套坐标；不会另造一份与画面错位的家具表。
 */
import { PROPS } from '../../ui/scene/config';
import type { RoomId } from '../types';

export interface LocalPoint {
  x: number;
  y: number;
}

const SOLID_PROPS = new Set([
  'bed', 'wardrobe', 'desk', 'chair', 'shelf', 'counter', 'fridge', 'stove',
  'table', 'fireplace', 'stairs', 'car', 'boiler', 'pipes', 'crate', 'tree',
  'bush', 'fence', 'tires', 'bench', 'plant', 'sheet',
]);

function solidRect(room: RoomId, prop: (typeof PROPS)[RoomId][number], padding = 0): { left: number; top: number; right: number; bottom: number } | null {
  if (!SOLID_PROPS.has(prop.k)) return null;
  // Props 的旋转角度按其外接 AABB 近似；宁可略微保守，也不允许穿过家具。
  const angle = Math.abs((prop.rot ?? 0) * Math.PI / 180);
  const w = Math.abs(prop.w * Math.cos(angle)) + Math.abs(prop.h * Math.sin(angle));
  const h = Math.abs(prop.h * Math.cos(angle)) + Math.abs(prop.w * Math.sin(angle));
  return {
    left: (prop.x - w / 2) * 100 - padding,
    top: (prop.y - h / 2) * 100 - padding,
    right: (prop.x + w / 2) * 100 + padding,
    bottom: (prop.y + h / 2) * 100 + padding,
  };
}

function insideDepth(point: LocalPoint, rect: { left: number; top: number; right: number; bottom: number }): number {
  if (point.x < rect.left || point.x > rect.right || point.y < rect.top || point.y > rect.bottom) return -1;
  return Math.min(point.x - rect.left, rect.right - point.x, point.y - rect.top, rect.bottom - point.y);
}

export function isLocalMovementBlocked(room: RoomId, from: LocalPoint, to: LocalPoint, radius = 2.8): boolean {
  return (PROPS[room] ?? []).some((prop) => {
    const rect = solidRect(room, prop, radius);
    if (!rect) return false;
    const startDepth = insideDepth(from, rect);
    const endDepth = insideDepth(to, rect);
    // 如果旧存档/出生点刚好落在家具内，允许玩家逐步离开，但不允许继续深入。
    if (startDepth >= 0) return endDepth >= 0 && endDepth >= startDepth - 0.01;
    return segmentHitsRect(from, to, rect);
  });
}

export function isLocalPointBlocked(room: RoomId, point: LocalPoint, radius = 2.8): boolean {
  return (PROPS[room] ?? []).some((prop) => {
    const rect = solidRect(room, prop, radius);
    return !!rect && insideDepth(point, rect) >= 0;
  });
}

function segmentHitsRect(from: LocalPoint, to: LocalPoint, rect: { left: number; top: number; right: number; bottom: number }): boolean {
  let tMin = 0;
  let tMax = 1;
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const clips: Array<[number, number]> = [
    [-dx, from.x - rect.left],
    [dx, rect.right - from.x],
    [-dy, from.y - rect.top],
    [dy, rect.bottom - from.y],
  ];
  for (const [p, q] of clips) {
    if (Math.abs(p) < 1e-8) {
      if (q < 0) return false;
      continue;
    }
    const t = q / p;
    if (p < 0) tMin = Math.max(tMin, t);
    else tMax = Math.min(tMax, t);
    if (tMin > tMax) return false;
  }
  return tMax >= 0 && tMin <= 1;
}

/** 家具遮挡视线；终点落在家具边缘时也视为被挡，避免隔桌透视。 */
export function hasLocalLineOfSight(room: RoomId, from: LocalPoint, to: LocalPoint): boolean {
  return !(PROPS[room] ?? []).some((prop) => {
    const rect = solidRect(room, prop, 0.8);
    if (!rect) return false;
    // 起点或终点在家具内部时不应把家具当成中间遮挡物。
    const inside = (p: LocalPoint): boolean =>
      p.x > rect.left && p.x < rect.right && p.y > rect.top && p.y < rect.bottom;
    if (inside(from) || inside(to)) return false;
    return segmentHitsRect(from, to, rect);
  });
}
