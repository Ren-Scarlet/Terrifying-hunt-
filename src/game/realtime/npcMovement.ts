import { ROOM_EDGE_GAP_TOLERANCE, ROOM_MAP } from '../rooms';
import { PROPS, type Prop } from '../../ui/scene/config';
import type { GameState, Person, RoomId } from '../types';

export interface RealtimeNpcPosition {
  x: number;
  y: number;
  room: RoomId;
}

type Motion = {
  x: number;
  y: number;
  room: RoomId;
  targetRoom: RoomId;
  route: Array<{ x: number; y: number; room: RoomId }>;
  waypoint: number;
  roamCount: number;
};

const motions = new Map<string, Motion>();
let motionState: GameState | null = null;
let motionMapId = '';

const NPC_RADIUS = 0.42;
const SOLID_PROPS = new Set<Prop['k']>([
  'bed', 'wardrobe', 'desk', 'chair', 'shelf', 'counter', 'fridge', 'stove',
  'table', 'fireplace', 'stairs', 'car', 'boiler', 'pipes', 'crate', 'tree',
  'bush', 'fence', 'tires', 'bench', 'sheet',
]);

/** 与场景家具共用 PROPS 数据，NPC 不能穿过床、柜台、桌椅等实体。 */
function canNpcOccupy(roomId: RoomId, x: number, y: number): boolean {
  const room = ROOM_MAP[roomId].rect;
  if (x < room.left + 0.25 || x > room.left + room.width - 0.25
    || y < room.top + 0.25 || y > room.top + room.height - 0.25) return false;
  for (const prop of PROPS[roomId] ?? []) {
    if (!SOLID_PROPS.has(prop.k)) continue;
    const angle = ((prop.rot ?? 0) * Math.PI) / 180;
    const halfW = (Math.abs(Math.cos(angle)) * prop.w + Math.abs(Math.sin(angle)) * prop.h) * room.width / 2;
    const halfH = (Math.abs(Math.sin(angle)) * prop.w + Math.abs(Math.cos(angle)) * prop.h) * room.height / 2;
    const centerX = room.left + prop.x * room.width;
    const centerY = room.top + prop.y * room.height;
    if (x + NPC_RADIUS > centerX - halfW && x - NPC_RADIUS < centerX + halfW
      && y + NPC_RADIUS > centerY - halfH && y - NPC_RADIUS < centerY + halfH) return false;
  }
  return true;
}

/** 被家具挡住时先贴边滑动，再寻找附近最近的可走点，避免 NPC 原地卡死。 */
function moveNpcAroundProps(roomId: RoomId, x: number, y: number, targetX: number, targetY: number, amount: number): { x: number; y: number } {
  const dx = targetX - x;
  const dy = targetY - y;
  const distance = Math.hypot(dx, dy);
  if (distance <= 0.001) return { x, y };
  const directX = x + dx / distance * amount;
  const directY = y + dy / distance * amount;
  if (canNpcOccupy(roomId, directX, directY)) return { x: directX, y: directY };

  const xOnly = canNpcOccupy(roomId, directX, y) ? { x: directX, y } : null;
  const yOnly = canNpcOccupy(roomId, x, directY) ? { x, y: directY } : null;
  if (xOnly && yOnly) {
    return Math.hypot(targetX - xOnly.x, targetY - xOnly.y) < Math.hypot(targetX - yOnly.x, targetY - yOnly.y) ? xOnly : yOnly;
  }
  if (xOnly) return xOnly;
  if (yOnly) return yOnly;

  let best: { x: number; y: number } | null = null;
  let bestDistance = distance;
  for (const radius of [0.7, 1.1, 1.6, 2.2, 3.0]) {
    for (let i = 0; i < 16; i++) {
      const angle = (Math.PI * 2 * i) / 16;
      const candidate = { x: x + Math.cos(angle) * radius, y: y + Math.sin(angle) * radius };
      if (!canNpcOccupy(roomId, candidate.x, candidate.y)) continue;
      const remaining = Math.hypot(targetX - candidate.x, targetY - candidate.y);
      if (remaining < bestDistance) { best = candidate; bestDistance = remaining; }
    }
    if (best) break;
  }
  return best ?? { x, y };
}


function stableOffset(id: string): { x: number; y: number } {
  let hash = 0;
  for (const ch of id) hash = (hash * 31 + ch.charCodeAt(0)) >>> 0;
  return { x: ((hash % 5) - 2) * 0.85, y: (((hash >>> 4) % 5) - 2) * 0.75 };
}

function roomPoint(room: RoomId, id: string): { x: number; y: number } {
  const rect = ROOM_MAP[room].rect;
  const offset = stableOffset(id);
  const center = {
    x: rect.left + rect.width * 0.5 + offset.x,
    y: rect.top + rect.height * 0.5 + offset.y,
  };
  if (canNpcOccupy(room, center.x, center.y)) return center;
  for (let radius = 0.5; radius <= 4; radius += 0.5) {
    for (let i = 0; i < 24; i++) {
      const angle = (Math.PI * 2 * i) / 24;
      const candidate = { x: center.x + Math.cos(angle) * radius, y: center.y + Math.sin(angle) * radius };
      if (canNpcOccupy(room, candidate.x, candidate.y)) return candidate;
    }
  }
  return { x: rect.left + rect.width * 0.5, y: rect.top + rect.height * 0.5 };
}

/** NPC 到达 AI 指定房间后不会原地站桩，而是在房间内继续巡走。 */
function nextRoamPoint(room: RoomId, id: string, count: number, from: { x: number; y: number }): { x: number; y: number } {
  const rect = ROOM_MAP[room].rect;
  let seed = 0;
  for (const ch of `${id}:${count}`) seed = (seed * 33 + ch.charCodeAt(0)) >>> 0;
  for (let attempt = 0; attempt < 28; attempt++) {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    const x = rect.left + (0.16 + (seed / 0xffffffff) * 0.68) * rect.width;
    seed = (seed * 1664525 + 1013904223) >>> 0;
    const y = rect.top + (0.16 + (seed / 0xffffffff) * 0.68) * rect.height;
    if (Math.hypot(x - from.x, y - from.y) < 1.8) continue;
    if (canNpcOccupy(room, x, y)) return { x, y };
  }
  return roomPoint(room, id);
}

function doorPoint(from: RoomId, to: RoomId, id: string): { x: number; y: number } {
  const a = ROOM_MAP[from].rect;
  const b = ROOM_MAP[to].rect;
  const left = Math.max(a.left, b.left);
  const right = Math.min(a.left + a.width, b.left + b.width);
  const top = Math.max(a.top, b.top);
  const bottom = Math.min(a.top + a.height, b.top + b.height);
  const offset = stableOffset(id);
  const horizontal = Math.abs(a.left + a.width - b.left) < ROOM_EDGE_GAP_TOLERANCE
    || Math.abs(b.left + b.width - a.left) < ROOM_EDGE_GAP_TOLERANCE;
  if (horizontal) {
    const edgeA = b.left >= a.left ? a.left + a.width : a.left;
    const edgeB = b.left >= a.left ? b.left : b.left + b.width;
    return { x: (edgeA + edgeB) / 2, y: (top + bottom) / 2 + offset.y * 0.35 };
  }
  const edgeA = b.top >= a.top ? a.top + a.height : a.top;
  const edgeB = b.top >= a.top ? b.top : b.top + b.height;
  return { x: (left + right) / 2 + offset.x * 0.35, y: (edgeA + edgeB) / 2 };
}

function findRoomPath(from: RoomId, to: RoomId): RoomId[] {
  if (from === to) return [from];
  const queue: RoomId[] = [from];
  const previous = new Map<RoomId, RoomId | null>([[from, null]]);
  while (queue.length) {
    const room = queue.shift()!;
    for (const next of ROOM_MAP[room].neighbors) {
      if (previous.has(next)) continue;
      previous.set(next, room);
      if (next === to) {
        const path: RoomId[] = [to];
        let cursor: RoomId | null = room;
        while (cursor) {
          path.unshift(cursor);
          cursor = previous.get(cursor) ?? null;
        }
        return path;
      }
      queue.push(next);
    }
  }
  return [from, to];
}

function makeRoute(from: RoomId, to: RoomId, id: string): Array<{ x: number; y: number; room: RoomId }> {
  const path = findRoomPath(from, to);
  if (path.length <= 1) return [];
  const route: Array<{ x: number; y: number; room: RoomId }> = [];
  for (let i = 0; i < path.length - 1; i++) {
    const fromRoom = path[i];
    const toRoom = path[i + 1];
    const door = doorPoint(fromRoom, toRoom, id);
    const fromCenter = roomPoint(fromRoom, id);
    const toCenter = roomPoint(toRoom, id);
    const dx = toCenter.x - fromCenter.x;
    const dy = toCenter.y - fromCenter.y;
    const length = Math.max(0.001, Math.hypot(dx, dy));
    const nx = dx / length;
    const ny = dy / length;
    // 先在本房间内走到门前，再穿过门洞，最后进入新房间，避免边界碰撞把 NPC 卡在门口。
    route.push({ x: door.x - nx * 0.65, y: door.y - ny * 0.65, room: fromRoom });
    route.push({ ...door, room: toRoom });
    route.push({ x: door.x + nx * 0.65, y: door.y + ny * 0.65, room: toRoom });
  }
  route.push({ ...roomPoint(to, id), room: to });
  return route;
}

function ensureMotion(person: Person): Motion {
  let motion = motions.get(person.id);
  if (!motion) {
    const point = roomPoint(person.room, person.id);
    motion = { ...point, room: person.room, targetRoom: person.room, route: [], waypoint: 0, roamCount: 0 };
    motions.set(person.id, motion);
  }
  if (motion.targetRoom !== person.room) {
    motion.targetRoom = person.room;
    motion.route = makeRoute(motion.room, person.room, person.id);
    motion.waypoint = 0;
    if (!motion.route.length) {
      const point = roomPoint(person.room, person.id);
      motion.x = point.x;
      motion.y = point.y;
      motion.room = person.room;
    }
  }
  return motion;
}

/** 每帧推进幸存者的世界坐标；NPC 决策只负责给出目的房间，移动由此处连续完成。 */
export function advanceRealtimeNpcMovement(state: GameState, deltaSeconds: number): void {
  if (motionState !== state || motionMapId !== state.mapId) {
    motions.clear();
    motionState = state;
    motionMapId = state.mapId;
  }
  const liveIds = new Set(state.people.map((person) => person.id));
  for (const id of motions.keys()) if (!liveIds.has(id)) motions.delete(id);
  const delta = Math.min(0.05, Math.max(0, deltaSeconds));
  const speed = 10.5; // 地图百分比 / 秒
  for (const person of state.people) {
    const motion = ensureMotion(person);
    let remaining = speed * delta;
    while (remaining > 0 && motion.waypoint < motion.route.length) {
      const point = motion.route[motion.waypoint];
      const distance = Math.hypot(point.x - motion.x, point.y - motion.y);
      if (distance <= remaining || distance < 0.001) {
        motion.x = point.x;
        motion.y = point.y;
        motion.room = point.room;
        remaining -= distance;
        motion.waypoint++;
      } else {
        if (point.room !== motion.room) {
          // 门洞穿越阶段不套用房间边界碰撞；前后两侧的室内路段仍正常绕开家具。
          motion.x += ((point.x - motion.x) / distance) * remaining;
          motion.y += ((point.y - motion.y) / distance) * remaining;
        } else {
          const moved = moveNpcAroundProps(motion.room, motion.x, motion.y, point.x, point.y, remaining);
          motion.x = moved.x;
          motion.y = moved.y;
        }
        remaining = 0;
      }
    }
    if (motion.waypoint >= motion.route.length && motion.room !== motion.targetRoom) {
      const point = roomPoint(motion.targetRoom, person.id);
      motion.x = point.x;
      motion.y = point.y;
      motion.room = motion.targetRoom;
    }
    // 当前 AI 决策节拍只决定目的房间；在下一次决策前，NPC 仍持续在房间内巡走。
    if (motion.waypoint >= motion.route.length && motion.room === motion.targetRoom) {
      const target = nextRoamPoint(motion.room, person.id, motion.roamCount++, { x: motion.x, y: motion.y });
      if (Math.hypot(target.x - motion.x, target.y - motion.y) > 0.8) {
        motion.route = [{ ...target, room: motion.room }];
        motion.waypoint = 0;
      }
    }
  }
}

export function getRealtimeNpcPosition(person: Person): RealtimeNpcPosition {
  const motion = ensureMotion(person);
  return { x: motion.x, y: motion.y, room: motion.room };
}

export function resetRealtimeNpcMovement(): void {
  motions.clear();
  motionState = null;
  motionMapId = '';
}
