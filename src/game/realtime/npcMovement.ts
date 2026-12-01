import { ROOM_EDGE_GAP_TOLERANCE, ROOM_MAP } from '../rooms';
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
};

const motions = new Map<string, Motion>();

function stableOffset(id: string): { x: number; y: number } {
  let hash = 0;
  for (const ch of id) hash = (hash * 31 + ch.charCodeAt(0)) >>> 0;
  return { x: ((hash % 5) - 2) * 0.85, y: (((hash >>> 4) % 5) - 2) * 0.75 };
}

function roomPoint(room: RoomId, id: string): { x: number; y: number } {
  const rect = ROOM_MAP[room].rect;
  const offset = stableOffset(id);
  return {
    x: rect.left + rect.width * 0.5 + offset.x,
    y: rect.top + rect.height * 0.5 + offset.y,
  };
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
    const door = doorPoint(path[i], path[i + 1], id);
    route.push({ ...door, room: path[i + 1] });
  }
  route.push({ ...roomPoint(to, id), room: to });
  return route;
}

function ensureMotion(person: Person): Motion {
  let motion = motions.get(person.id);
  if (!motion) {
    const point = roomPoint(person.room, person.id);
    motion = { ...point, room: person.room, targetRoom: person.room, route: [], waypoint: 0 };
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
        motion.x += ((point.x - motion.x) / distance) * remaining;
        motion.y += ((point.y - motion.y) / distance) * remaining;
        remaining = 0;
      }
    }
    if (motion.waypoint >= motion.route.length && motion.room !== motion.targetRoom) {
      const point = roomPoint(motion.targetRoom, person.id);
      motion.x = point.x;
      motion.y = point.y;
      motion.room = motion.targetRoom;
    }
  }
}

export function getRealtimeNpcPosition(person: Person): RealtimeNpcPosition {
  const motion = ensureMotion(person);
  return { x: motion.x, y: motion.y, room: motion.room };
}

export function resetRealtimeNpcMovement(): void {
  motions.clear();
}
