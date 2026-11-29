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

function roomSize(room: RoomId) {
  const rect = ROOM_MAP[room].rect;
  return { width: Math.max(1, rect.width), height: Math.max(1, rect.height) };
}

/** 所有碰撞都先转换成房间实际像素比例，不能把宽房间的 X/Y 百分比当成等长单位。 */
function propCenter(prop: Prop, room: RoomId): LocalPoint {
  const size = roomSize(room);
  return { x: prop.x * size.width, y: prop.y * size.height };
}

function toRoomPixels(point: LocalPoint, room: RoomId): LocalPoint {
  const size = roomSize(room);
  return { x: point.x * size.width / 100, y: point.y * size.height / 100 };
}

function propBounds(prop: Prop, room: RoomId, padding = 0): Bounds {
  const size = roomSize(room);
  const w = prop.w * size.width;
  const h = prop.h * size.height;
  const angle = Math.abs((prop.rot ?? 0) * Math.PI / 180);
  const rw = Math.abs(w * Math.cos(angle)) + Math.abs(h * Math.sin(angle));
  const rh = Math.abs(h * Math.cos(angle)) + Math.abs(w * Math.sin(angle));
  const center = propCenter(prop, room);
  return {
    left: (center.x - rw / 2 - padding) / size.width * 100,
    top: (center.y - rh / 2 - padding) / size.height * 100,
    right: (center.x + rw / 2 + padding) / size.width * 100,
    bottom: (center.y + rh / 2 + padding) / size.height * 100,
  };
}

/** 根据真实门位生成通道；门前通道按房间长宽比换算，不会因非正方形房间错位。 */
function doorClearanceBounds(room: RoomId): Bounds[] {
  const rect = ROOM_MAP[room].rect;
  return ROOM_MAP[room].neighbors.flatMap((neighbor) => {
    const door = doorMarkerPosition(room, neighbor);
    if (!door || rect.width <= 0 || rect.height <= 0) return [];
    const x = (door.left - rect.left) / rect.width * 100;
    const y = (door.top - rect.top) / rect.height * 100;
    const vertical = door.orientation === 'vertical';
    const spanScale = vertical ? 1 / Math.max(0.1, layoutAspectNum()) : 1;
    const span = Math.max(22, Math.min(48, 30 * spanScale));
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

/** 绘制和碰撞共用同一份家具清单；清出门口时只剔除真正侵入通行区的家具。 */
export function getRoomProps(room: RoomId): Prop[] {
  const clearances = doorClearanceBounds(room);
  return (PROPS[room] ?? []).filter((prop) => {
    if (!SOLID_PROPS.has(prop.k)) return true;
    const bounds = propBounds(prop, room, 0.8);
    return !clearances.some((zone) =>
      bounds.left < zone.right && bounds.right > zone.left &&
      bounds.top < zone.bottom && bounds.bottom > zone.top,
    );
  });
}

function solidProps(room: RoomId): Prop[] {
  return getRoomProps(room).filter((prop) => SOLID_PROPS.has(prop.k));
}

/** 先将点换算成真实房间像素，再旋转到家具自身坐标系。 */
function toPropLocal(prop: Prop, room: RoomId, point: LocalPoint): LocalPoint {
  const p = toRoomPixels(point, room);
  const center = propCenter(prop, room);
  const angle = -(prop.rot ?? 0) * Math.PI / 180;
  const dx = p.x - center.x;
  const dy = p.y - center.y;
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  return { x: dx * cos - dy * sin, y: dx * sin + dy * cos };
}

function propCollisionBounds(prop: Prop, room: RoomId, radius = 0): Bounds {
  const size = roomSize(room);
  return {
    left: -prop.w * size.width / 2 - radius,
    top: -prop.h * size.height / 2 - radius,
    right: prop.w * size.width / 2 + radius,
    bottom: prop.h * size.height / 2 + radius,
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

function collisionRadius(room: RoomId, radius: number): number {
  const size = roomSize(room);
  // radius 参数仍沿用旧 API 的房间百分比语义，转换为等比例的真实像素半径。
  return radius / 100 * Math.min(size.width, size.height);
}

/** 玩家/幸存者不能穿过实心家具；坐标为房间内 0–100 百分比。 */
export function isLocalPointBlocked(room: RoomId, point: LocalPoint, radius = 2.8): boolean {
  const r = collisionRadius(room, radius);
  return solidProps(room).some((prop) =>
    inside(toPropLocal(prop, room, point), propCollisionBounds(prop, room, r)),
  );
}

/** 门口出生点若被家具/墙边占用，寻找离门最近的真实可行走位置。 */
export function findNearestWalkablePoint(room: RoomId, desired: LocalPoint, radius = 2.8): LocalPoint {
  if (!isLocalPointBlocked(room, desired, radius)) return desired;
  const rect = ROOM_MAP[room].rect;
  const candidates: LocalPoint[] = [];
  for (let y = 8; y <= 92; y += 3) {
    for (let x = 8; x <= 92; x += 3) candidates.push({ x, y });
  }
  candidates.sort((a, b) => {
    const da = Math.hypot((a.x - desired.x) * rect.width, (a.y - desired.y) * rect.height);
    const db = Math.hypot((b.x - desired.x) * rect.width, (b.y - desired.y) * rect.height);
    return da - db;
  });
  return candidates.find((point) => !isLocalPointBlocked(room, point, radius)) ?? { x: 50, y: 50 };
}

/** 连续移动的扫掠碰撞；旋转家具按真实房间长宽比计算，减少虚假阻挡与贴边减速。 */
export function isLocalMovementBlocked(room: RoomId, from: LocalPoint, to: LocalPoint, radius = 2.8): boolean {
  const r = collisionRadius(room, radius);
  return solidProps(room).some((prop) => {
    const localFrom = toPropLocal(prop, room, from);
    const localTo = toPropLocal(prop, room, to);
    const rect = propCollisionBounds(prop, room, r);
    if (inside(localFrom, rect)) {
      if (!inside(localTo, rect)) return false;
      const depth = (point: LocalPoint): number =>
        Math.min(point.x - rect.left, rect.right - point.x, point.y - rect.top, rect.bottom - point.y);
      // 只禁止继续挤进家具内部；贴着家具边缘平行移动属于切向滑行，必须放行。
      // 旧的 >= 判定会把“深度不变”的切向移动也当成碰撞，导致角色沿家具边缘发黏。
      return depth(localTo) > depth(localFrom) + 0.01;
    }
    return segmentHitsRect(localFrom, localTo, rect);
  });
}

/** 家具遮挡视线也使用真实长宽比和旋转矩形。 */
export function hasLocalLineOfSight(room: RoomId, from: LocalPoint, to: LocalPoint): boolean {
  return !solidProps(room).some((prop) => {
    const localFrom = toPropLocal(prop, room, from);
    const localTo = toPropLocal(prop, room, to);
    const rect = propCollisionBounds(prop, room, collisionRadius(room, 0.8));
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
