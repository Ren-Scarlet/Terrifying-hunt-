import { PROPS } from '../../ui/scene/config';
import type { RoomId } from '../types';

export interface RoomPoint { x: number; y: number }

/** 家具碰撞与视线共用场景摆件配置，避免画面与判定使用两套地图。 */
const SOLID_PROPS = new Set([
  'bed', 'wardrobe', 'desk', 'chair', 'shelf', 'counter', 'fridge', 'stove',
  'table', 'fireplace', 'stairs', 'car', 'boiler', 'pipes', 'crate',
  'tree', 'bush', 'fence', 'tires', 'bench', 'plant', 'sheet',
]);

function bounds(room: RoomId) {
  return PROPS[room].filter((prop) => SOLID_PROPS.has(prop.k)).map((prop) => {
    const angle = (prop.rot ?? 0) * Math.PI / 180;
    const halfW = prop.w / 2;
    const halfH = prop.h / 2;
    const extentX = Math.abs(Math.cos(angle)) * halfW + Math.abs(Math.sin(angle)) * halfH;
    const extentY = Math.abs(Math.sin(angle)) * halfW + Math.abs(Math.cos(angle)) * halfH;
    return { left: prop.x - extentX, right: prop.x + extentX, top: prop.y - extentY, bottom: prop.y + extentY };
  });
}

/** 点是否落在实心家具上；地毯、污渍、布料等装饰不参与碰撞。 */
export function isRoomPointBlocked(room: RoomId, point: RoomPoint, radius = 0.018): boolean {
  return bounds(room).some((box) =>
    point.x + radius > box.left && point.x - radius < box.right &&
    point.y + radius > box.top && point.y - radius < box.bottom,
  );
}

/** 同房间射线遮挡，跳过两端以免人物脚下家具边缘造成自遮挡。 */
export function isRoomSegmentBlocked(room: RoomId, from: RoomPoint, to: RoomPoint): boolean {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const steps = Math.max(2, Math.ceil(Math.hypot(dx, dy) / 0.018));
  for (let i = 2; i < steps - 2; i += 1) {
    const t = i / steps;
    if (isRoomPointBlocked(room, { x: from.x + dx * t, y: from.y + dy * t }, 0.004)) return true;
  }
  return false;
}

/** 坐标输入为房间内 0–100 百分比。 */
export function isLocalSegmentBlocked(room: RoomId, from: RoomPoint, to: RoomPoint): boolean {
  return isRoomSegmentBlocked(room, { x: from.x / 100, y: from.y / 100 }, { x: to.x / 100, y: to.y / 100 });
}


/** 房间内连续移动的家具碰撞；坐标输入为 0–100 百分比。 */
export function isLocalMovementBlocked(room: RoomId, from: RoomPoint, to: RoomPoint, radius = 0.028): boolean {
  const fromN = { x: from.x / 100, y: from.y / 100 };
  const toN = { x: to.x / 100, y: to.y / 100 };
  const boxes = bounds(room);
  for (const box of boxes) {
    const left = box.left - radius;
    const right = box.right + radius;
    const top = box.top - radius;
    const bottom = box.bottom + radius;
    const depth = (point: RoomPoint): number => {
      if (point.x < left || point.x > right || point.y < top || point.y > bottom) return -1;
      return Math.min(point.x - left, right - point.x, point.y - top, bottom - point.y);
    };
    const startDepth = depth(fromN);
    const endDepth = depth(toN);
    // 出生点或旧存档位置若恰好落在家具里，允许逐步走出，但不能继续深入。
    if (startDepth >= 0) {
      if (endDepth >= 0 && endDepth >= startDepth - 0.0001) return true;
      continue;
    }
    const steps = Math.max(2, Math.ceil(Math.hypot(toN.x - fromN.x, toN.y - fromN.y) / 0.008));
    for (let i = 1; i <= steps; i += 1) {
      const t = i / steps;
      const point = { x: fromN.x + (toN.x - fromN.x) * t, y: fromN.y + (toN.y - fromN.y) * t };
      if (point.x > left && point.x < right && point.y > top && point.y < bottom) return true;
    }
  }
  return false;
}
