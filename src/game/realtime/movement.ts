import { ROOM_EDGE_GAP_TOLERANCE, ROOM_MAP } from '../rooms';
import { isLocked, isObstacle } from '../world/roomState';
import { PROPS, type Prop } from '../../ui/scene/config';
import type { GameState, RoomId } from '../types';

export interface RealtimePlayerPose {
  x: number;
  y: number;
  facing: number;
  room: RoomId;
}

let pose: RealtimePlayerPose | null = null;
let poseMapId = '';
let poseState: GameState | null = null;

const clamp = (value: number, min: number, max: number): number => Math.max(min, Math.min(max, value));

export function getRealtimePlayerPose(state: GameState): RealtimePlayerPose {
  if (!pose || poseState !== state || poseMapId !== state.mapId || pose.room !== state.playerRoom) {
    const rect = ROOM_MAP[state.playerRoom].rect;
    const centerX = rect.left + rect.width / 2;
    const centerY = rect.top + rect.height / 2;
    // 部分房间中心正好落在床、桌子或柜台上；出生点必须先投到最近的可走位置。
    const safeSpawn = nearestFreeEntry(state.playerRoom, centerX, centerY);
    pose = {
      x: safeSpawn?.x ?? centerX,
      y: safeSpawn?.y ?? centerY,
      facing: Math.atan2(state.playerFacing.y, state.playerFacing.x),
      room: state.playerRoom,
    };
    poseMapId = state.mapId;
    poseState = state;
  }
  return pose;
}

const PLAYER_RADIUS = 0.58;
const SOLID_PROPS = new Set<Prop['k']>([
  'bed', 'wardrobe', 'desk', 'chair', 'shelf', 'counter', 'fridge', 'stove',
  'table', 'fireplace', 'stairs', 'car', 'boiler', 'pipes', 'crate', 'tree',
  'bush', 'fence', 'tires', 'bench', 'sheet',
]);

/** 使用场景实际绘制的 PROPS 数据计算碰撞，画面与碰撞不会各自维护一套家具坐标。 */
function canOccupy(roomId: RoomId, x: number, y: number): boolean {
  const room = ROOM_MAP[roomId].rect;
  for (const prop of PROPS[roomId] ?? []) {
    if (!SOLID_PROPS.has(prop.k)) continue;
    // 用旋转后的真实矩形检测圆形角色，不再用扩大过头的轴对齐包围盒。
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
    const closestX = clamp(localX, -halfW, halfW);
    const closestY = clamp(localY, -halfH, halfH);
    if (Math.hypot(localX - closestX, localY - closestY) < PLAYER_RADIUS) return false;
  }
  return true;
}

/** 门口被家具挤住时，在门内侧寻找最近的真实空位，避免整间房间都进不去。 */
function nearestFreeEntry(roomId: RoomId, x: number, y: number): { x: number; y: number } | null {
  const room = ROOM_MAP[roomId].rect;
  const minX = room.left + 0.8;
  const maxX = room.left + room.width - 0.8;
  const minY = room.top + 0.8;
  const maxY = room.top + room.height - 0.8;
  for (let radius = 0; radius <= 3.2; radius += 0.25) {
    const count = Math.max(1, Math.ceil(radius * 8));
    for (let i = 0; i < count; i++) {
      const angle = (Math.PI * 2 * i) / count;
      const candidateX = clamp(x + Math.cos(angle) * radius, minX, maxX);
      const candidateY = clamp(y + Math.sin(angle) * radius, minY, maxY);
      if (canOccupy(roomId, candidateX, candidateY)) return { x: candidateX, y: candidateY };
    }
    if (radius === 0 && canOccupy(roomId, clamp(x, minX, maxX), clamp(y, minY, maxY))) {
      return { x: clamp(x, minX, maxX), y: clamp(y, minY, maxY) };
    }
  }
  return null;
}

function canEnter(state: GameState, room: RoomId): boolean {
  if (isLocked(state, room)) return false;
  if (state.barricades.includes(room)) return false;
  if (isObstacle(room) && !state.clearedObstacles.includes(room) && !state.possessed) return false;
  return true;
}

/** 连续坐标移动；跨过相邻房间的门洞时更新正式 GameState.playerRoom。 */
export function facePlayerRealtime(state: GameState, angle: number): RealtimePlayerPose {
  const current = getRealtimePlayerPose(state);
  current.facing = angle;
  state.playerFacing = { x: Math.cos(angle), y: Math.sin(angle) };
  return current;
}

export function movePlayerRealtime(state: GameState, dx: number, dy: number, deltaSeconds: number, speedMultiplier = 1): RealtimePlayerPose {
  const current = getRealtimePlayerPose(state);
  if (state.phase !== 'playing' || state.lookingAround || state.nurseBlinkTargeting || state.huntressAiming || state.auraTargeting) return current;
  const length = Math.hypot(dx, dy);
  if (!length) return current;

  const nx = dx / length;
  const ny = dy / length;
  // 朝向由鼠标独立控制；移动方向与面朝方向可以不同。
  // 先在连续世界坐标中移动。房间边界之外只有相邻房间的门洞可通过。
  const speed = 15.5 * Math.max(0.35, Math.min(1.65, speedMultiplier)); // 地图百分比 / 秒
  const step = Math.min(0.05, Math.max(0, deltaSeconds)) * speed;
  const room = ROOM_MAP[state.playerRoom];
  const r = room.rect;
  let nextX = current.x + nx * step;
  let nextY = current.y + ny * step;

  const inset = 0.35;
  const left = r.left + inset;
  const right = r.left + r.width - inset;
  const top = r.top + inset;
  const bottom = r.top + r.height - inset;

  let crossed: RoomId | null = null;
  for (const neighborId of room.neighbors) {
    const nr = ROOM_MAP[neighborId].rect;
    const overlapTop = Math.max(r.top, nr.top);
    const overlapBottom = Math.min(r.top + r.height, nr.top + nr.height);
    const overlapLeft = Math.max(r.left, nr.left);
    const overlapRight = Math.min(r.left + r.width, nr.left + nr.width);
    const doorBandY = overlapTop + (overlapBottom - overlapTop) * 0.34;
    const doorBandY2 = overlapTop + (overlapBottom - overlapTop) * 0.66;
    const doorBandX = overlapLeft + (overlapRight - overlapLeft) * 0.34;
    const doorBandX2 = overlapLeft + (overlapRight - overlapLeft) * 0.66;
    const gap = Math.min(4.0, ROOM_EDGE_GAP_TOLERANCE * 0.20); // 玩家从边界内侧仍能在一帧内跨过门缝

    const horizontal = overlapBottom > overlapTop && (Math.abs(r.left + r.width - nr.left) < ROOM_EDGE_GAP_TOLERANCE || Math.abs(nr.left + nr.width - r.left) < ROOM_EDGE_GAP_TOLERANCE);
    const vertical = overlapRight > overlapLeft && (Math.abs(r.top + r.height - nr.top) < ROOM_EDGE_GAP_TOLERANCE || Math.abs(nr.top + nr.height - r.top) < ROOM_EDGE_GAP_TOLERANCE);
    if (horizontal && nextY >= doorBandY && nextY <= doorBandY2) {
      const movingRight = nr.left > r.left;
      const edge = movingRight ? r.left + r.width : r.left;
      if ((movingRight && nx > 0 && nextX >= edge - gap) || (!movingRight && nx < 0 && nextX <= edge + gap)) {
        if (canEnter(state, neighborId)) crossed = neighborId;
      }
    }
    if (vertical && nextX >= doorBandX && nextX <= doorBandX2) {
      const movingDown = nr.top > r.top;
      const edge = movingDown ? r.top + r.height : r.top;
      if ((movingDown && ny > 0 && nextY >= edge - gap) || (!movingDown && ny < 0 && nextY <= edge + gap)) {
        if (canEnter(state, neighborId)) crossed = neighborId;
      }
    }
  }

  if (crossed) {
    const previous = state.playerRoom;
    const nr = ROOM_MAP[crossed].rect;
    state.lastPlayerRoom = previous;
    state.playerRoom = crossed;
    current.room = crossed;
    // 把角色放在新房间入口内侧，避免一帧后又被边界弹回。
    let entryX: number;
    let entryY: number;
    if (Math.abs(nx) > Math.abs(ny)) {
      entryX = nx > 0 ? nr.left + 0.55 : nr.left + nr.width - 0.55;
      entryY = clamp(nextY, nr.top + 0.7, nr.top + nr.height - 0.7);
    } else {
      entryX = clamp(nextX, nr.left + 0.7, nr.left + nr.width - 0.7);
      entryY = ny > 0 ? nr.top + 0.55 : nr.top + nr.height - 0.55;
    }
    const safeEntry = nearestFreeEntry(crossed, entryX, entryY);
    if (canOccupy(state.playerRoom, nextX, nextY) && safeEntry) {
      current.x = safeEntry.x;
      current.y = safeEntry.y;
      if (!state.explored.includes(crossed)) state.explored.push(crossed);
    } else {
      state.playerRoom = previous;
      state.lastPlayerRoom = '';
      current.room = previous;
      current.x = clamp(current.x, left, right);
      current.y = clamp(current.y, top, bottom);
    }
  } else {
    const candidateX = clamp(nextX, left, right);
    const candidateY = clamp(nextY, top, bottom);
    // 分轴检测：撞到家具时仍可沿家具边缘滑动，不会整个人卡死。
    const movedX = canOccupy(state.playerRoom, candidateX, current.y);
    if (movedX) current.x = candidateX;
    const movedY = canOccupy(state.playerRoom, current.x, candidateY);
    if (movedY) current.y = candidateY;
  }
  return current;
}

export function resetRealtimePlayerPose(): void {
  pose = null;
  poseMapId = '';
  poseState = null;
}
