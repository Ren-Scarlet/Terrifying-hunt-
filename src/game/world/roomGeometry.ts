import { PROPS, type Prop } from '../../ui/scene/config';
import { doorMarkerPosition, layoutAspectNum, ROOM_MAP } from '../rooms';
import type { RoomId } from '../types';

export interface LocalPoint { x: number; y: number }

const SOLID_PROPS = new Set([
  'bed', 'wardrobe', 'desk', 'chair', 'shelf', 'counter', 'fridge', 'stove',
  'table', 'fireplace', 'stairs', 'car', 'boiler', 'pipes', 'crate', 'tree',
  'bush', 'fence', 'tires', 'bench', 'plant', 'sheet',
]);

type Bounds = { left: number; top: number; right: number; bottom: number };

function propBounds(prop: Prop, padding = 0): Bounds {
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

/** 根据本局真实门位，为每个门洞生成从门槛向房间内延伸的安全通道。 */
function doorClearanceBounds(room: RoomId): Bounds[] {
  const rect = ROOM_MAP[room].rect;
  return ROOM_MAP[room].neighbors.flatMap((neighbor) => {
    const door = doorMarkerPosition(room, neighbor);
    if (!door || rect.width <= 0 || rect.height <= 0) return [];
    const x = (door.left - rect.left) / rect.width * 100;
    const y = (door.top - rect.top) / rect.height * 100;
    const vertical = door.orientation === 'vertical';
    const doorSpanOnMapAxis = 3.2 * (vertical ? layoutAspectNum() : 1);
    const span = Math.max(18, Math.min(58, doorSpanOnMapAxis / (vertical ? rect.height : rect.width) * 100 + 7));
    const depth = 18;
    if (vertical) {
      return [{
        left: x < 50 ? 0 : 100 - depth,
        top: y - span / 2,
        right: x < 50 ? depth : 100,
        bottom: y + span / 2,
      }];
    }
    return [{
      left: x - span / 2,
      top: y < 50 ? 0 : 100 - depth,
      right: x + span / 2,
      bottom: y < 50 ? depth : 100,
    }];
  });
}

/** 绘制和碰撞共用同一份家具清单；实心家具不会侵入门洞通道。 */
export function getRoomProps(room: RoomId): Prop[] {
  const clearances = doorClearanceBounds(room);
  return (PROPS[room] ?? []).filter((prop) => {
    if (!SOLID_PROPS.has(prop.k)) return true;
    const bounds = propBounds(prop, 4);
    return !clearances.some((zone) =>
      bounds.left < zone.right && bounds.right > zone.left &&
      bounds.top < zone.bottom && bounds.bottom > zone.top,
    );
  });
}

function solidProps(room: RoomId): Prop[] {
  return getRoomProps(room).filter((prop) => SOLID_PROPS.has(prop.k));
}

/** 将世界点旋转到家具自身坐标系，避免旋转家具使用外接 AABB 把通道虚假变窄。 */
function toPropLocal(prop: Prop, point: LocalPoint): LocalPoint {
  const angle = -(prop.rot ?? 0) * Math.PI / 180;
  const dx = point.x - prop.x * 100;
  const dy = point.y - prop.y * 100;
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  return { x: dx * cos - dy * sin, y: dx * sin + dy * cos };
}

function propCollisionBounds(prop: Prop, radius = 0): Bounds {
  return {
    left: -prop.w * 50 - radius,
    top: -prop.h * 50 - radius,
    right: prop.w * 50 + radius,
    bottom: prop.h * 50 + radius,
  };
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
  return solidProps(room).some((prop) =>
    inside(toPropLocal(prop, point), propCollisionBounds(prop, radius)),
  );
}

/** 连续移动的扫掠碰撞；按家具自身旋转角计算，避免桌椅的外接矩形挤窄通道。 */
export function isLocalMovementBlocked(room: RoomId, from: LocalPoint, to: LocalPoint, radius = 2.8): boolean {
  return solidProps(room).some((prop) => {
    const localFrom = toPropLocal(prop, from);
    const localTo = toPropLocal(prop, to);
    const rect = propCollisionBounds(prop, radius);
    if (inside(localFrom, rect)) {
      if (!inside(localTo, rect)) return false;
      const depth = (point: LocalPoint): number =>
        Math.min(point.x - rect.left, rect.right - point.x, point.y - rect.top, rect.bottom - point.y);
      // 从旧出生点/门口家具重叠处开始时，允许沿边缘脱离。
      return depth(localTo) >= depth(localFrom) - 0.01;
    }
    return segmentHitsRect(localFrom, localTo, rect);
  });
}

/** 家具遮挡视线也使用旋转后的真实矩形，而不是放大的轴对齐外接框。 */
export function hasLocalLineOfSight(room: RoomId, from: LocalPoint, to: LocalPoint): boolean {
  return !solidProps(room).some((prop) => {
    const localFrom = toPropLocal(prop, from);
    const localTo = toPropLocal(prop, to);
    const rect = propCollisionBounds(prop, 0.8);
    return !inside(localFrom, rect) && !inside(localTo, rect) && segmentHitsRect(localFrom, localTo, rect);
  });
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
