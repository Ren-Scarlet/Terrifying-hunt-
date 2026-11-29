import { propsForRoom } from '../../ui/scene/config';
import type { RoomId } from '../types';

export interface LocalPoint { x: number; y: number }

const SOLID_PROPS = new Set([
  'bed', 'wardrobe', 'desk', 'chair', 'shelf', 'counter', 'fridge', 'stove',
  'table', 'fireplace', 'stairs', 'car', 'boiler', 'pipes', 'crate', 'tree',
  'bush', 'fence', 'tires', 'bench', 'plant', 'sheet',
]);

type Bounds = { left: number; top: number; right: number; bottom: number };

function solidBounds(room: RoomId, padding = 0): Bounds[] {
  return propsForRoom(room).filter((prop) => SOLID_PROPS.has(prop.k)).map((prop) => {
    const angle = Math.abs((prop.rot ?? 0) * Math.PI / 180);
    // 视觉家具包含阴影/软边，碰撞只取实体主体，避免离家具还有一段距离就被空气墙拖慢。
    const rawW = Math.abs(prop.w * Math.cos(angle)) + Math.abs(prop.h * Math.sin(angle));
    const rawH = Math.abs(prop.h * Math.cos(angle)) + Math.abs(prop.w * Math.sin(angle));
    const w = rawW * 0.78;
    const h = rawH * 0.78;
    return {
      left: (prop.x - w / 2) * 100 - padding,
      top: (prop.y - h / 2) * 100 - padding,
      right: (prop.x + w / 2) * 100 + padding,
      bottom: (prop.y + h / 2) * 100 + padding,
    };
  });
}

function inside(point: LocalPoint, rect: Bounds): boolean {
  return point.x >= rect.left && point.x <= rect.right && point.y >= rect.top && point.y <= rect.bottom;
}

function segmentHitsRect(from: LocalPoint, to: LocalPoint, rect: Bounds): boolean {
  let tMin = 0;
  let tMax = 1;
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const clips: Array<[number, number]> = [
    [-dx, from.x - rect.left], [dx, rect.right - from.x],
    [-dy, from.y - rect.top], [dy, rect.bottom - from.y],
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

/** 玩家/幸存者不能穿过实心家具；坐标为房间内 0–100 百分比。 */
export function isLocalPointBlocked(room: RoomId, point: LocalPoint, radius = 2.8): boolean {
  return solidBounds(room, radius).some((rect) => inside(point, rect));
}

/** 连续移动的扫掠碰撞，防止一步跨过窄家具或穿过床沿。 */
export function isLocalMovementBlocked(room: RoomId, from: LocalPoint, to: LocalPoint, radius = 2.8): boolean {
  return solidBounds(room, radius).some((rect) => {
    if (inside(from, rect)) {
      if (!inside(to, rect)) return false;
      const depth = (point: LocalPoint): number =>
        Math.min(point.x - rect.left, rect.right - point.x, point.y - rect.top, rect.bottom - point.y);
      // 玩家若从出生点/旧位置的家具重叠处开始，允许沿边缘方向逐步脱离。
      return depth(to) >= depth(from) - 0.01;
    }
    return segmentHitsRect(from, to, rect);
  });
}

/** 家具遮挡视线；人物自身位于家具边缘时不把脚下家具算作中间遮挡。 */
export function hasLocalLineOfSight(room: RoomId, from: LocalPoint, to: LocalPoint): boolean {
  return !solidBounds(room, 0.8).some((rect) =>
    !inside(from, rect) && !inside(to, rect) && segmentHitsRect(from, to, rect),
  );
}

/** 与旧调用保持兼容。 */
export function isLocalSegmentBlocked(room: RoomId, from: LocalPoint, to: LocalPoint): boolean {
  return !hasLocalLineOfSight(room, from, to);
}

/** 兼容早期调用：坐标为 0–1 时自动换算，0–100 时直接使用。 */
export function isRoomPointBlocked(room: RoomId, point: LocalPoint, radius = 0.018): boolean {
  const normalized = point.x <= 1 && point.y <= 1;
  return isLocalPointBlocked(room, normalized ? { x: point.x * 100, y: point.y * 100 } : point, normalized ? radius * 100 : radius);
}
