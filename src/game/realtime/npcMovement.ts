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
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    const centerX = room.left + prop.x * room.width;
    const centerY = room.top + prop.y * room.height;
    const dx = x - centerX;
    const dy = y - centerY;
    const localX = dx * cos + dy * sin;
    const localY = -dx * sin + dy * cos;
    const halfW = prop.w * room.width / 2;
    const halfH = prop.h * room.height / 2;
    const nearestX = Math.max(-halfW, Math.min(halfW, localX));
    const nearestY = Math.max(-halfH, Math.min(halfH, localY));
    if (Math.hypot(localX - nearestX, localY - nearestY) < NPC_RADIUS) return false;
  }
  return true;
}

/** 与测试版相同思路：房间内小网格 A*，八方向搜索并在安全直线上做路径平滑。 */
function findRoomWalkPath(roomId: RoomId, from: { x: number; y: number }, to: { x: number; y: number }): Array<{ x: number; y: number }> {
  const rect = ROOM_MAP[roomId].rect;
  const cell = 0.7;
  const cols = Math.max(2, Math.ceil(rect.width / cell));
  const rows = Math.max(2, Math.ceil(rect.height / cell));
  const key = (x: number, y: number): number => y * cols + x;
  const center = (x: number, y: number) => ({
    x: rect.left + Math.min(rect.width - 0.2, x * cell + cell / 2),
    y: rect.top + Math.min(rect.height - 0.2, y * cell + cell / 2),
  });
  const cellOf = (p: { x: number; y: number }) => ({
    x: Math.max(0, Math.min(cols - 1, Math.floor((p.x - rect.left) / cell))),
    y: Math.max(0, Math.min(rows - 1, Math.floor((p.y - rect.top) / cell))),
  });
  const free = (x: number, y: number): boolean => {
    if (x < 0 || y < 0 || x >= cols || y >= rows) return false;
    const p = center(x, y);
    return canNpcOccupy(roomId, p.x, p.y);
  };
  const lineClear = (a: { x: number; y: number }, b: { x: number; y: number }): boolean => {
    const distance = Math.hypot(b.x - a.x, b.y - a.y);
    const steps = Math.max(1, Math.ceil(distance / 0.25));
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      if (!canNpcOccupy(roomId, a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t)) return false;
    }
    return true;
  };
  const nearestFree = (origin: { x: number; y: number }, anchor?: { x: number; y: number }) => {
    const candidates: Array<{ x: number; y: number; score: number }> = [];
    for (let ring = 0; ring <= 8; ring++) {
      for (let oy = -ring; oy <= ring; oy++) for (let ox = -ring; ox <= ring; ox++) {
        if (Math.max(Math.abs(ox), Math.abs(oy)) !== ring) continue;
        const x = origin.x + ox;
        const y = origin.y + oy;
        if (!free(x, y)) continue;
        const p = center(x, y);
        if (anchor && !lineClear(anchor, p)) continue;
        candidates.push({ x, y, score: Math.hypot(ox, oy) });
      }
    }
    candidates.sort((a, b) => a.score - b.score);
    return candidates[0] ? { x: candidates[0].x, y: candidates[0].y } : null;
  };
  const start = nearestFree(cellOf(from), from);
  const goal = nearestFree(cellOf(to));
  if (!start || !goal) return lineClear(from, to) ? [to] : [];
  const startKey = key(start.x, start.y);
  const goalKey = key(goal.x, goal.y);
  if (startKey === goalKey) return lineClear(from, to) ? [to] : [];
  const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]];
  const open: Array<{ x: number; y: number; g: number; f: number }> = [{ ...start, g: 0, f: 0 }];
  const came = new Map<number, number>();
  const costs = new Map<number, number>([[startKey, 0]]);
  const closed = new Set<number>();
  let found = false;
  let loops = 0;
  while (open.length && loops++ < 5000) {
    open.sort((a, b) => a.f - b.f);
    const current = open.shift()!;
    const currentKey = key(current.x, current.y);
    if (closed.has(currentKey)) continue;
    closed.add(currentKey);
    if (currentKey === goalKey) { found = true; break; }
    for (const [dx, dy] of dirs) {
      const x = current.x + dx;
      const y = current.y + dy;
      if (!free(x, y)) continue;
      if (dx && dy && (!free(current.x + dx, current.y) || !free(current.x, current.y + dy))) continue;
      const nextKey = key(x, y);
      if (closed.has(nextKey)) continue;
      const g = current.g + (dx && dy ? 1.414 : 1);
      if (g >= (costs.get(nextKey) ?? Infinity)) continue;
      costs.set(nextKey, g);
      came.set(nextKey, currentKey);
      open.push({ x, y, g, f: g + Math.hypot(goal.x - x, goal.y - y) });
    }
  }
  if (!found) return lineClear(from, to) ? [to] : [];
  const raw: Array<{ x: number; y: number }> = [];
  let cursor = goalKey;
  while (cursor !== startKey) {
    raw.push(center(cursor % cols, Math.floor(cursor / cols)));
    const previous = came.get(cursor);
    if (previous === undefined) return [];
    cursor = previous;
  }
  raw.reverse();
  const smooth: Array<{ x: number; y: number }> = [];
  let anchor = from;
  for (let i = 0; i < raw.length; i++) {
    let far = i;
    for (let j = raw.length - 1; j >= i; j--) {
      if (lineClear(anchor, raw[j])) { far = j; break; }
    }
    smooth.push(raw[far]);
    anchor = raw[far];
    i = far;
  }
  if (lineClear(anchor, to)) smooth.push(to);
  return smooth;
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

function makeRoute(from: RoomId, to: RoomId, id: string, start: { x: number; y: number }): Array<{ x: number; y: number; room: RoomId }> {
  const rooms = findRoomPath(from, to);
  if (rooms.length <= 1) return [];
  const route: Array<{ x: number; y: number; room: RoomId }> = [];
  let cursor = start;
  for (let i = 0; i < rooms.length - 1; i++) {
    const fromRoom = rooms[i];
    const toRoom = rooms[i + 1];
    const door = doorPoint(fromRoom, toRoom, id);
    const nextCenter = roomPoint(toRoom, id);
    const dx = nextCenter.x - door.x;
    const dy = nextCenter.y - door.y;
    const length = Math.max(0.001, Math.hypot(dx, dy));
    const nx = dx / length;
    const ny = dy / length;
    const approach = { x: door.x - nx * 0.72, y: door.y - ny * 0.72 };
    const entry = { x: door.x + nx * 0.72, y: door.y + ny * 0.72 };
    // 室内路段用 A* 绕家具，门洞段单独跨越房间边界。
    const indoorPath = findRoomWalkPath(fromRoom, cursor, approach);
    for (const point of indoorPath) route.push({ ...point, room: fromRoom });
    route.push({ ...door, room: toRoom });
    route.push({ ...entry, room: toRoom });
    cursor = entry;
  }
  const destination = roomPoint(to, id);
  const finalPath = findRoomWalkPath(to, cursor, destination);
  for (const point of finalPath) route.push({ ...point, room: to });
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
    motion.route = makeRoute(motion.room, person.room, person.id, { x: motion.x, y: motion.y });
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
        const path = findRoomWalkPath(motion.room, { x: motion.x, y: motion.y }, target);
        motion.route = path.map((point) => ({ ...point, room: motion.room }));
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
