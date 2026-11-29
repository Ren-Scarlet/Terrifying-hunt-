import { KILLER_MAP } from '../killers';
import { modifierValue } from '../modifiers';
import { isLocalSegmentBlocked } from './roomGeometry';
import { hasLocalLineOfSight } from './obstacles';
/**
 * 房间内部感知模型。
 * 玩家、幸存者、家具统一使用房间内 0–100 百分比坐标。
 */
import type { GameState, Person, RoomId } from '../types';

export interface LocalPoint {
  x: number;
  y: number;
}

export function personLocalPoint(roomId: RoomId, personId: string, index: number): LocalPoint {
  let hash = 0;
  for (const ch of roomId + personId) hash = (hash * 31 + ch.charCodeAt(0)) >>> 0;
  const x = 42 + (hash % 18) + (index % 3) * 3;
  const y = 52 + ((hash >> 9) % 13) + Math.floor(index / 3) * 4;
  return { x: Math.min(61, x), y: Math.min(66, y) };
}

function personIndex(state: GameState, person: Person): number {
  return state.people.filter((p) => p.room === person.room && p.role !== 'police' && !p.hidden)
    .findIndex((p) => p.id === person.id);
}

function withinCone(origin: LocalPoint, target: LocalPoint, facing: LocalPoint, range: number, halfAngleDegrees: number): boolean {
  const dx = target.x - origin.x;
  const dy = target.y - origin.y;
  const distance = Math.hypot(dx, dy);
  if (distance < 0.001) return true;
  if (distance > range) return false;
  const facingLength = Math.hypot(facing.x, facing.y) || 1;
  const dot = (dx * facing.x + dy * facing.y) / (distance * facingLength);
  return dot >= Math.cos(halfAngleDegrees * Math.PI / 180);
}

/** 玩家在当前房间内能否直接看见某名幸存者；家具会真实遮挡视线。 */
export function playerCanSeePerson(state: GameState, person: Person): boolean {
  if (person.room !== state.playerRoom) return true;
  const player = state.playerLocalPosition ?? { x: 50, y: 50 };
  const target = personLocalPoint(person.room, person.id, Math.max(0, personIndex(state, person)));
  return withinCone(player, target, state.playerFacing ?? { x: 1, y: 0 }, 78, 55)
    && hasLocalLineOfSight(person.room, player, target);
}

/** 幸存者是否能看见同屋的屠夫；警觉者会在 NPC 回合主动转向玩家。 */
export function survivorCanSeePlayer(state: GameState, person: Person): boolean {
  if (person.room !== state.playerRoom || person.hidden) return false;
  const effects = person.statusEffects ?? {};
  if ((effects.blind ?? 0) > 0 || (effects.oblivious ?? 0) > 0) return false;
  const index = personIndex(state, person);
  const origin = localPointForPerson(state, person);
  const player = state.playerLocalPosition ?? { x: 50, y: 50 };
  let hash = 0;
  for (const ch of person.id) hash = (hash * 33 + ch.charCodeAt(0)) >>> 0;
  const angle = (hash % 360) * Math.PI / 180;
  const facing = person.facing ?? { x: Math.cos(angle), y: Math.sin(angle) };
  return withinCone(origin, player, facing, 78, 52)
    && hasLocalLineOfSight(person.room, origin, player);
}

/** 供 UI 与 AI 共用，避免人物图标位置和视野判定各算各的。 */
export function localPointForPerson(state: GameState, person: Person): LocalPoint {
  return state.survivorLocalPositions?.[person.id]
    ?? personLocalPoint(person.room, person.id, Math.max(0, personIndex(state, person)));
}

/** 杀手基础被察觉半径：0 潜行、1 同屋、2 相邻房间。 */
export function perceptionRadius(state: GameState): number {
  if (state.stealthActions > 0) return 0;
  if (state.killer === '迈克尔·迈尔斯' && state.myersStalking) return 0;
  const base = KILLER_MAP[state.killer]?.fearRadius ?? 1;
  return Math.max(0, Math.min(2, base + modifierValue(state, 'fearRadius')));
}