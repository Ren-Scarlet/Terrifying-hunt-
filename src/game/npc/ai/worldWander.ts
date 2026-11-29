import type { GameState, Person, RoomId } from '../../types';
import { doorMarkerPosition, ROOM_MAP } from '../../rooms';
import {
  findLocalPath,
  findNearestWalkablePoint,
  isLocalMovementBlocked,
  isLocalPointBlocked,
  type LocalPoint,
} from '../../world/roomGeometry';

type WanderState = {
  mode: 'wander' | 'flee';
  route: RoomId[];
  destination: LocalPoint | null;
  path: LocalPoint[];
  pathIndex: number;
  lastStepAt: number;
  waitUntil: number;
};

const statesByGame = new WeakMap<GameState, Map<string, WanderState>>();
const STEP_INTERVAL = 420;
const WALK_STEP = 2.35;
const RUN_STEP = 3.8;
const COLLISION_RADIUS = 1.3;

function stateFor(game: GameState, person: Person): WanderState {
  let states = statesByGame.get(game);
  if (!states) {
    states = new Map();
    statesByGame.set(game, states);
  }
  let state = states.get(person.id);
  if (!state) {
    state = {
      mode: person.alert >= 40 ? 'flee' : 'wander',
      route: [],
      destination: null,
      path: [],
      pathIndex: 1,
      lastStepAt: 0,
      waitUntil: 0,
    };
    states.set(person.id, state);
  }
  return state;
}

function randomIndex(length: number, random: () => number): number {
  return Math.min(length - 1, Math.max(0, Math.floor(random() * length)));
}

function roomDistances(start: RoomId, game: GameState): Map<RoomId, number> {
  const distances = new Map<RoomId, number>([[start, 0]]);
  const queue: RoomId[] = [start];
  for (let cursor = 0; cursor < queue.length; cursor += 1) {
    const room = queue[cursor];
    for (const next of ROOM_MAP[room].neighbors) {
      if (distances.has(next)) continue;
      if ((game.roomLocks?.[next] ?? 0) > 0 || game.barricades?.includes(next)) continue;
      distances.set(next, distances.get(room)! + 1);
      queue.push(next);
    }
  }
  return distances;
}

function roomRoute(start: RoomId, goal: RoomId, game: GameState): RoomId[] {
  if (start === goal) return [start];
  const previous = new Map<RoomId, RoomId>();
  const visited = new Set<RoomId>([start]);
  const queue: RoomId[] = [start];
  for (let cursor = 0; cursor < queue.length; cursor += 1) {
    const room = queue[cursor];
    for (const next of ROOM_MAP[room].neighbors) {
      if (visited.has(next)) continue;
      if ((game.roomLocks?.[next] ?? 0) > 0 || game.barricades?.includes(next)) continue;
      visited.add(next);
      previous.set(next, room);
      if (next === goal) {
        const route = [goal];
        let current = goal;
        while (current !== start) {
          current = previous.get(current)!;
          route.push(current);
        }
        return route.reverse();
      }
      queue.push(next);
    }
  }
  return [];
}

function chooseDestinationRoom(
  game: GameState,
  person: Person,
  random: () => number,
): RoomId {
  const current = person.room;
  const fromCurrent = roomDistances(current, game);
  if (person.alert >= 40) {
    const fromPlayer = roomDistances(game.playerRoom, game);
    const candidates = [...fromCurrent.keys()]
      .filter((room) => room !== current && fromPlayer.has(room))
      .sort((a, b) => (fromPlayer.get(b) ?? 0) - (fromPlayer.get(a) ?? 0));
    if (candidates.length) {
      const farthest = fromPlayer.get(candidates[0]) ?? 0;
      const safest = candidates.filter((room) => fromPlayer.get(room) === farthest);
      return safest[randomIndex(safest.length, random)];
    }
    return current;
  }

  const candidates = [...fromCurrent.entries()]
    .filter(([room, distance]) => room !== current && distance >= 1 && distance <= 3)
    .map(([room]) => room);
  return candidates.length ? candidates[randomIndex(candidates.length, random)] : current;
}

function randomWalkablePoint(room: RoomId, random: () => number): LocalPoint | null {
  for (let attempt = 0; attempt < 16; attempt += 1) {
    const point = {
      x: 12 + random() * 76,
      y: 12 + ((random() + attempt * 0.173) % 1) * 76,
    };
    if (!isLocalPointBlocked(room, point, COLLISION_RADIUS)) return point;
  }
  return findNearestWalkablePoint(room, { x: 50, y: 50 }, COLLISION_RADIUS);
}

function doorApproachPoint(from: RoomId, to: RoomId): LocalPoint | null {
  const door = doorMarkerPosition(from, to);
  if (!door) return null;
  const rect = ROOM_MAP[from].rect;
  const x = (door.left - rect.left) / rect.width * 100;
  const y = (door.top - rect.top) / rect.height * 100;
  const next = ROOM_MAP[to].rect;
  const currentCenter = {
    x: rect.left + rect.width / 2,
    y: rect.top + rect.height / 2,
  };
  const nextCenter = {
    x: next.left + next.width / 2,
    y: next.top + next.height / 2,
  };
  return door.orientation === 'vertical'
    ? { x: nextCenter.x < currentCenter.x ? 92 : 8, y: Math.max(8, Math.min(92, y)) }
    : { x: Math.max(8, Math.min(92, x)), y: nextCenter.y < currentCenter.y ? 92 : 8 };
}

function roomEntryPoint(from: RoomId, to: RoomId): LocalPoint | null {
  const door = doorMarkerPosition(from, to);
  if (!door) return null;
  const fromRect = ROOM_MAP[from].rect;
  const toRect = ROOM_MAP[to].rect;
  const fromCenterX = fromRect.left + fromRect.width / 2;
  const fromCenterY = fromRect.top + fromRect.height / 2;
  const toCenterX = toRect.left + toRect.width / 2;
  const toCenterY = toRect.top + toRect.height / 2;
  const entry = door.orientation === 'vertical'
    ? {
        x: toCenterX < fromCenterX ? 92 : 8,
        y: Math.max(8, Math.min(92, (door.top - toRect.top) / toRect.height * 100)),
      }
    : {
        x: Math.max(8, Math.min(92, (door.left - toRect.left) / toRect.width * 100)),
        y: toCenterY < fromCenterY ? 92 : 8,
      };
  return findNearestWalkablePoint(to, entry, COLLISION_RADIUS);
}

function planNextLeg(
  game: GameState,
  person: Person,
  state: WanderState,
  random: () => number,
): boolean {
  if (!state.route.length || state.route[0] !== person.room) {
    const targetRoom = chooseDestinationRoom(game, person, random);
    state.route = roomRoute(person.room, targetRoom, game);
    state.destination = targetRoom === person.room ? randomWalkablePoint(person.room, random) : null;
    state.path = [];
    state.pathIndex = 1;
  }
  if (state.route.length > 1) {
    const goal = doorApproachPoint(person.room, state.route[1]);
    if (!goal) {
      state.route = [];
      return false;
    }
    const current = game.survivorLocalPositions?.[person.id] ?? { x: 50, y: 50 };
    state.path = findLocalPath(person.room, current, goal, COLLISION_RADIUS);
    state.pathIndex = 1;
    return state.path.length > 0;
  }
  if (!state.destination) state.destination = randomWalkablePoint(person.room, random);
  if (!state.destination) return false;
  const current = game.survivorLocalPositions?.[person.id] ?? { x: 50, y: 50 };
  state.path = findLocalPath(person.room, current, state.destination, COLLISION_RADIUS);
  state.pathIndex = 1;
  return state.path.length > 0;
}

function stepAlongPath(
  game: GameState,
  person: Person,
  state: WanderState,
  stepSize: number,
): boolean {
  const path = state.path;
  if (!path.length) return false;
  const current = game.survivorLocalPositions?.[person.id] ?? { x: 50, y: 50 };
  while (state.pathIndex < path.length - 1 &&
    Math.hypot(path[state.pathIndex].x - current.x, path[state.pathIndex].y - current.y) < 1.1) {
    state.pathIndex += 1;
  }
  const waypoint = path[Math.min(state.pathIndex, path.length - 1)];
  const dx = waypoint.x - current.x;
  const dy = waypoint.y - current.y;
  const distance = Math.hypot(dx, dy);
  if (distance < 0.01) return false;
  const amount = Math.min(stepSize, distance);
  const next = { x: current.x + dx / distance * amount, y: current.y + dy / distance * amount };
  if (isLocalMovementBlocked(person.room, current, next, COLLISION_RADIUS)) {
    state.path = [];
    state.pathIndex = 1;
    return false;
  }
  game.survivorLocalPositions ??= {};
  game.survivorFacing ??= {};
  game.survivorLocalPositions[person.id] = next;
  game.survivorFacing[person.id] = { x: dx / distance, y: dy / distance };
  return true;
}

/**
 * 每次只推进一小段真实的室内路径；到达门口才切换 room。
 * 房间切换由表现层沿门洞补间，因此不会把 NPC 直接传送到新房间。
 */
export function advanceSurvivorWorldMovement(
  game: GameState,
  now: number,
  random: () => number = Math.random,
): boolean {
  let crossedRoom = false;
  for (const person of game.people) {
    if (person.role === 'police' || person.hp <= 0 || person.hidden || person.blockedTurns > 0) continue;
    const state = stateFor(game, person);
    const mode = person.alert >= 40 ? 'flee' : 'wander';
    if (state.mode !== mode) {
      state.mode = mode;
      state.route = [];
      state.destination = null;
      state.path = [];
      state.waitUntil = 0;
    }
    if (now - state.lastStepAt < STEP_INTERVAL || now < state.waitUntil) continue;
    state.lastStepAt = now;
    game.survivorLocalPositions ??= {};
    game.survivorFacing ??= {};
    if (!game.survivorLocalPositions[person.id]) {
      game.survivorLocalPositions[person.id] = { x: 50, y: 50 };
    }

    if (!state.route.length || state.route[0] !== person.room || !state.path.length) {
      if (!planNextLeg(game, person, state, random)) {
        state.waitUntil = now + 700;
        continue;
      }
    }

    const stepSize = mode === 'flee' ? RUN_STEP : WALK_STEP;
    stepAlongPath(game, person, state, stepSize);
    const current = game.survivorLocalPositions[person.id];

    if (state.route.length > 1 && state.path.length > 0) {
      const nextRoom = state.route[1];
      const doorGoal = state.path[state.path.length - 1];
      if (Math.hypot(current.x - doorGoal.x, current.y - doorGoal.y) <= 4.2) {
        const entry = roomEntryPoint(person.room, nextRoom);
        if (entry) {
          const previousRoom = person.room;
          person.room = nextRoom;
          game.survivorLocalPositions[person.id] = entry;
          state.route.shift();
          state.path = [];
          state.pathIndex = 1;
          const fromRect = ROOM_MAP[previousRoom].rect;
          const toRect = ROOM_MAP[nextRoom].rect;
          const dx = toRect.left + toRect.width / 2 - (fromRect.left + fromRect.width / 2);
          const dy = toRect.top + toRect.height / 2 - (fromRect.top + fromRect.height / 2);
          const length = Math.hypot(dx, dy) || 1;
          game.survivorFacing[person.id] = { x: dx / length, y: dy / length };
          person.activity = mode === 'flee' ? '沿门洞逃离屠夫' : '在房间之间自由漫游';
          crossedRoom = true;
        }
      }
    } else if (state.destination &&
      Math.hypot(current.x - state.destination.x, current.y - state.destination.y) < 2.4) {
      state.route = [];
      state.destination = null;
      state.path = [];
      state.waitUntil = now + 900 + random() * 1800;
      person.activity = mode === 'flee' ? '在远处寻找藏身位置' : '在房间内活动';
    }
  }
  return crossedRoom;
}
