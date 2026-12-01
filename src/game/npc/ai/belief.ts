/**
 * NPC 独立信念与记忆。
 *
 * 这里只处理情报，不读取 GameState，也不判断真实玩家位置。
 * 事件来源不同，置信度与衰减速度不同；尸体只证明房间危险，不证明杀手仍在那里。
 */
import { roomDistance } from '../../navigation';
import type { NpcBelief, NpcBeliefEvent, NpcBeliefSource, Person, RoomId } from '../../types';

const clamp = (value: number) => Math.max(0, Math.min(100, Math.round(value)));

export function createNpcBelief(): NpcBelief {
  return {
    killerRoom: null,
    confidence: 0,
    source: null,
    updatedTurn: 0,
    dangerRooms: [],
    events: [],
    pendingReports: [],
    lastNoiseClock: -1,
  };
}

export function ensureNpcBelief(person: Person): NpcBelief {
  person.belief ??= createNpcBelief();
  return person.belief;
}

function remember(belief: NpcBelief, event: NpcBeliefEvent): void {
  belief.events.push(event);
  belief.events = belief.events.slice(-12);
}

function setThreat(belief: NpcBelief, room: RoomId, turn: number, confidence: number, source: NpcBeliefSource): void {
  if (confidence < belief.confidence && belief.killerRoom !== room) return;
  belief.killerRoom = room;
  belief.confidence = clamp(confidence);
  belief.source = source;
  belief.updatedTurn = turn;
}

export function recordSighting(person: Person, room: RoomId, turn: number): void {
  const belief = ensureNpcBelief(person);
  setThreat(belief, room, turn, 100, 'sight');
  remember(belief, { kind: 'sighting', room, turn, confidence: 100 });
}

/** 灵异感知不依赖视线，且比普通目击记忆衰减更慢。 */
export function recordSupernaturalSense(person: Person, room: RoomId, turn: number): void {
  const belief = ensureNpcBelief(person);
  setThreat(belief, room, turn, 100, 'supernatural');
  remember(belief, { kind: 'sighting', room, turn, confidence: 100 });
}

export function recordNoise(person: Person, room: RoomId, turn: number, confidence = 42, clock?: number): void {
  const belief = ensureNpcBelief(person);
  setThreat(belief, room, turn, confidence, 'noise');
  if (clock !== undefined) belief.lastNoiseClock = Math.max(belief.lastNoiseClock, clock);
  remember(belief, { kind: 'noise', room, turn, confidence });
}

export function recordReport(person: Person, room: RoomId, turn: number, sourceId?: string, confidence = 48): void {
  const belief = ensureNpcBelief(person);
  belief.pendingReports.push({ room, availableTurn: turn + 1, confidence, sourceId });
  remember(belief, { kind: 'report', room, turn, confidence, sourceId });
}

export function recordDangerRoom(person: Person, room: RoomId, turn: number, confidence = 70): void {
  const belief = ensureNpcBelief(person);
  const existing = belief.dangerRooms.find((entry) => entry.room === room);
  if (existing) {
    existing.confidence = Math.max(existing.confidence, confidence);
    existing.lastSeenTurn = turn;
  } else {
    belief.dangerRooms.push({ room, confidence: clamp(confidence), lastSeenTurn: turn });
  }
  remember(belief, { kind: 'corpse', room, turn, confidence });
}

export function advanceNpcBelief(person: Person, turn: number): void {
  const belief = ensureNpcBelief(person);
  const due = belief.pendingReports.filter((report) => report.availableTurn <= turn);
  belief.pendingReports = belief.pendingReports.filter((report) => report.availableTurn > turn);
  for (const report of due) {
    setThreat(belief, report.room, turn, report.confidence, 'report');
  }

  if (belief.updatedTurn < turn && belief.confidence > 0) {
    const decay = belief.source === 'sight' ? 18
      : belief.source === 'supernatural' ? 8
        : belief.source === 'noise' ? 24
          : 20;
    belief.confidence = clamp(belief.confidence - decay);
    if (belief.confidence === 0) {
      belief.killerRoom = null;
      belief.source = null;
    }
  }

  belief.dangerRooms = belief.dangerRooms
    .map((entry) => ({ ...entry, confidence: clamp(entry.confidence - (entry.lastSeenTurn < turn ? 4 : 0)) }))
    .filter((entry) => entry.confidence >= 12);
  belief.events = belief.events.filter((event) => turn - event.turn <= 6);
}

/** NPC 只能按自己掌握的线索估算威胁距离；没有线索时视为未知，而非读取真实位置。 */
export function beliefDistanceToThreat(person: Person): number {
  const room = believedThreatRoom(person, 35);
  return room ? roomDistance(person.room, room) : Number.POSITIVE_INFINITY;
}

/** 只有达到确认阈值的情报，才能让 NPC 把某个房间当作杀手当前所在位置。 */
export function believedThreatRoom(person: Person, minimumConfidence = 60): RoomId | null {
  const belief = person.belief;
  return belief && belief.killerRoom && belief.confidence >= minimumConfidence ? belief.killerRoom : null;
}
