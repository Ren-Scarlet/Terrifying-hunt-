/**
 * 幸存者独立信念系统。
 *
 * 记忆属于单个 Person，不存在全局共享的“NPC 已知事实”。
 * 目击、声音、尸体与传闻使用不同可信度；传闻只能通过喊叫/交流传播，
 * 每传播一跳都会衰减，并允许误判。警戒、恐惧、全局警报不在本模块修改。
 */
import type { Person, RoomId, SurvivorBelief, SurvivorBeliefState } from '../../types';
import { ROOM_MAP } from '../../rooms';

export type BeliefObservationSource = 'sight' | 'sound' | 'corpse' | 'residue' | 'rumor' | 'inference';

const BASE_CONFIDENCE: Record<BeliefObservationSource, number> = {
  sight: 100,
  corpse: 88,
  residue: 68,
  sound: 42,
  rumor: 55,
  inference: 30,
};

const MAX_MEMORIES_PER_CATEGORY = 12;

export function createSurvivorBeliefs(): SurvivorBeliefState {
  return { location: [], danger: [], events: [], inbox: [] };
}

function bucket(state: SurvivorBeliefState, category: SurvivorBelief['category']): SurvivorBelief[] {
  if (category === 'location') return state.location;
  if (category === 'danger') return state.danger;
  return state.events;
}

function ensure(person: Person): SurvivorBeliefState {
  person.beliefs ??= createSurvivorBeliefs();
  person.beliefs.inbox ??= [];
  return person.beliefs;
}

function confidenceAt(memory: SurvivorBelief, turn: number): number {
  const age = Math.max(0, turn - memory.updatedTurn);
  const sourceRate = memory.source === 'rumor' ? 13
    : memory.source === 'sound' ? 11
      : memory.source === 'residue' ? 9
        : memory.source === 'inference' ? 14
        : memory.category === 'location' ? 17 : 8;
  return Math.max(0, memory.confidence - age * sourceRate);
}

function remember(
  person: Person,
  input: Omit<SurvivorBelief, 'id' | 'confidence' | 'createdTurn' | 'updatedTurn' | 'hops'> & {
    confidence?: number;
    turn: number;
  },
): SurvivorBelief {
  const state = ensure(person);
  const list = bucket(state, input.category);
  const id = `${input.category}:${input.subjectId ?? input.event}:${input.room}:${input.event}`;
  const existing = list.find((entry) => entry.id === id);
  const source = input.source;
  const next: SurvivorBelief = {
    id,
    category: input.category,
    subjectId: input.subjectId,
    room: input.room,
    event: input.event,
    label: input.label,
    source,
    confidence: Math.max(0, Math.min(100, input.confidence ?? BASE_CONFIDENCE[source])),
    createdTurn: existing?.createdTurn ?? input.turn,
    updatedTurn: input.turn,
    hops: existing?.hops ?? 0,
    mayBeWrong: input.mayBeWrong ?? (source === 'sound' || source === 'rumor' || source === 'inference'),
  };

  if (existing) {
    // 新证据可以修正旧判断；低可信度传闻不能冲掉亲眼目击。
    const oldConfidence = confidenceAt(existing, input.turn);
    if (source === 'sight' || source === 'corpse' || next.confidence >= oldConfidence) {
      Object.assign(existing, next);
      return existing;
    }
    existing.updatedTurn = input.turn;
    existing.confidence = oldConfidence;
    return existing;
  }

  // 新的直接目击会推翻同一主体在其他房间的旧位置判断，但不删除旧证据。
  for (const previous of list) {
    if (previous.subjectId !== next.subjectId || previous.room === next.room) continue;
    if (source === 'sight' || source === 'corpse' || source === 'residue') {
      previous.confidence = Math.min(previous.confidence, 28);
      previous.mayBeWrong = true;
      previous.contradictedBy = next.id;
    } else if (source === 'rumor' || source === 'sound' || source === 'inference') {
      previous.mayBeWrong = true;
      next.mayBeWrong = true;
      next.contradictedBy = previous.id;
    }
  }
  list.push(next);
  list.sort((a, b) => b.updatedTurn - a.updatedTurn || b.confidence - a.confidence);
  if (list.length > MAX_MEMORIES_PER_CATEGORY) list.length = MAX_MEMORIES_PER_CATEGORY;
  return next;
}

export function rememberKillerSighting(
  person: Person,
  room: RoomId,
  turn: number,
  source: 'sight' | 'sound' = 'sight',
): void {
  const confidence = BASE_CONFIDENCE[source];
  remember(person, {
    category: 'location',
    subjectId: 'killer',
    room,
    event: 'killer_last_seen',
    label: source === 'sight' ? '亲眼看见杀手' : '听见疑似杀手的动静',
    source,
    confidence,
    mayBeWrong: source !== 'sight',
    turn,
  });
  remember(person, {
    category: 'danger',
    subjectId: 'killer',
    room,
    event: 'killer_activity',
    label: source === 'sight' ? '确认杀手出现过的危险地点' : '疑似有危险动静的地点',
    source,
    confidence: Math.max(20, confidence - (source === 'sight' ? 0 : 8)),
    mayBeWrong: source !== 'sight',
    turn,
  });
  remember(person, {
    category: 'event',
    subjectId: 'killer',
    room,
    event: source === 'sight' ? 'saw_killer' : 'heard_suspicious_noise',
    label: source === 'sight' ? '目击杀手' : '听见可疑声音',
    source,
    confidence,
    mayBeWrong: source !== 'sight',
    turn,
  });
}

/** 按人格与回合种子模拟听觉误判；不掷全局随机，便于复现和测试。 */
export function interpretSoundRoom(
  person: Person,
  listenerRoom: RoomId,
  actualRoom: RoomId,
  turn: number,
  adjacentRooms: readonly RoomId[],
): RoomId {
  if (listenerRoom === actualRoom) return actualRoom;
  const errorRate = person.archetypeId === 'alarmist' ? 0.38
    : person.archetypeId === 'avoidant' ? 0.30
      : person.archetypeId === 'curious' ? 0.08 : 0.18;
  const seed = [...person.id].reduce((value, char) => (value * 31 + char.charCodeAt(0)) >>> 0, turn + 11);
  const roll = (seed % 100) / 100;
  if (roll >= errorRate) return actualRoom;
  const alternatives = adjacentRooms.filter((room) => room !== actualRoom);
  if (!alternatives.length) return actualRoom;
  return alternatives[seed % alternatives.length];
}

export function rememberSound(person: Person, room: RoomId, turn: number, label = '附近传来可疑声音'): void {
  remember(person, {
    category: 'event',
    room,
    event: 'sound',
    label,
    source: 'sound',
    confidence: BASE_CONFIDENCE.sound + (person.archetypeId === 'curious' ? 8 : person.archetypeId === 'steady' ? 4 : person.archetypeId === 'avoidant' ? -6 : -2),
    mayBeWrong: true,
    turn,
  });
  remember(person, {
    category: 'danger',
    room,
    event: 'possible_danger',
    label: '声音来源附近可能有危险',
    source: 'sound',
    confidence: 34,
    mayBeWrong: true,
    turn,
  });
  inferDangerFromEvidence(person, room, turn);
}

export function rememberCorpse(person: Person, room: RoomId, turn: number, bodyId: string): void {
  remember(person, {
    category: 'event',
    subjectId: bodyId,
    room,
    event: 'corpse_found',
    label: '亲眼发现尸体',
    source: 'corpse',
    confidence: BASE_CONFIDENCE.corpse,
    mayBeWrong: false,
    turn,
  });
  remember(person, {
    category: 'danger',
    subjectId: bodyId,
    room,
    event: 'corpse_danger',
    label: '发现尸体的房间很危险',
    source: 'corpse',
    confidence: BASE_CONFIDENCE.corpse,
    mayBeWrong: false,
    turn,
  });

  rememberDangerResidue(person, room, turn, `尸体与拖拽痕迹：${bodyId}`, bodyId);
}

export function rememberWitnessedEvent(
  person: Person,
  room: RoomId,
  turn: number,
  event: string,
  subjectId: string,
  label: string,
): void {
  remember(person, {
    category: 'event',
    subjectId,
    room,
    event,
    label,
    source: 'sight',
    confidence: BASE_CONFIDENCE.sight,
    mayBeWrong: false,
    turn,
  });
  rememberKillerSighting(person, room, turn, 'sight');
}

/** 由两种独立线索触发的谨慎推测；它不会覆盖直接目击。 */
function inferDangerFromEvidence(person: Person, room: RoomId, turn: number): void {
  const state = ensure(person);
  const clues = state.events.filter((memory) =>
    memory.room === room &&
    memory.source !== 'inference' &&
    turn - memory.updatedTurn <= 2 &&
    ['sound', 'residue_found', 'corpse_found', 'attack', 'murder', 'abduction'].includes(memory.event),
  );
  const distinctSources = new Set(clues.map((memory) => memory.source));
  if (distinctSources.size < 2) return;
  remember(person, {
    category: 'danger',
    room,
    event: 'inferred_danger',
    label: '多种独立线索指向这里可能有危险',
    source: 'inference',
    confidence: 38,
    mayBeWrong: true,
    turn,
  });
}

/** 接收者可能误解传闻地点；偏见越强，错误报告的概率越高。 */
export function interpretRumorRoom(person: Person, room: RoomId, turn: number, memoryId: string): RoomId {
  const errorRate = person.archetypeId === 'alarmist' ? 0.20
    : person.archetypeId === 'avoidant' ? 0.16
      : person.archetypeId === 'curious' ? 0.04 : 0.09;
  const seedText = `${person.id}:${memoryId}:${turn}`;
  const seed = [...seedText].reduce((value, char) => (value * 31 + char.charCodeAt(0)) >>> 0, 17);
  if ((seed % 100) / 100 >= errorRate) return room;
  const alternatives = ROOM_MAP[room]?.neighbors ?? [];
  if (!alternatives.length) return room;
  return alternatives[seed % alternatives.length];
}

function receiveRumor(person: Person, memory: SurvivorBelief, turn: number): void {
  if (memory.hops >= 2) return;
  const reportedRoom = interpretRumorRoom(person, memory.room, turn, memory.id);
  const distorted = reportedRoom !== memory.room;
  const received = remember(person, {
    category: memory.category,
    subjectId: memory.subjectId,
    room: reportedRoom,
    event: memory.event,
    label: distorted ? `听说（地点可能传错）：${memory.label}` : `听说：${memory.label}`,
    source: 'rumor',
    confidence: Math.round(confidenceAt(memory, turn) * 0.62 * (person.archetypeId === 'alarmist' ? 1.12 : person.archetypeId === 'steady' ? 0.88 : person.archetypeId === 'curious' ? 1.06 : 0.94) * (distorted ? 0.72 : 1)),
    mayBeWrong: true,
    turn,
  });
  received.hops = memory.hops + 1;
}

/** 现场留下的血迹、拖痕或异常痕迹：只能证明这里发生过危险，不能证明杀手仍在。 */
export function rememberDangerResidue(
  person: Person,
  room: RoomId,
  turn: number,
  label = '发现可疑痕迹',
  subjectId?: string,
): void {
  remember(person, {
    category: 'danger',
    subjectId,
    room,
    event: 'danger_residue',
    label,
    source: 'residue',
    confidence: BASE_CONFIDENCE.residue,
    mayBeWrong: true,
    turn,
  });
  remember(person, {
    category: 'event',
    subjectId,
    room,
    event: 'residue_found',
    label,
    source: 'residue',
    confidence: BASE_CONFIDENCE.residue,
    mayBeWrong: true,
    turn,
  });
  inferDangerFromEvidence(person, room, turn);
}

/**
 * 喊叫只建立私有消息队列；消息至少下一回合才会送达，不会瞬间全图广播。
 * 接收者必须在同屋或相邻房间且没有躲藏。
 */
export function shareRecentBeliefs(
  people: readonly Person[],
  speaker: Person,
  turn: number,
  distance: (from: RoomId, to: RoomId) => number,
): number {
  const state = ensure(speaker);
  const memories = [...state.location, ...state.danger, ...state.events]
    .filter((memory) => memory.sharedTurn !== turn && memory.hops < 2 && turn - memory.updatedTurn <= 2)
    .sort((a, b) => {
      const urgent = (memory: SurvivorBelief) => memory.category === 'event' && ['attack', 'murder', 'abduction'].includes(memory.event) ? 1 : 0;
      return urgent(b) - urgent(a) || confidenceAt(b, turn) - confidenceAt(a, turn);
    })
    .slice(0, 3);
  if (!memories.length) return 0;

  const listeners = people.filter((person) =>
    person.id !== speaker.id &&
    person.hp > 0 &&
    !person.hidden &&
    distance(speaker.room, person.room) <= 1,
  );
  for (const memory of memories) memory.sharedTurn = turn;
  for (const listener of listeners) {
    const inbox = ensure(listener).inbox;
    for (const memory of memories) {
      const id = `${speaker.id}:${turn}:${memory.id}`;
      if (inbox.some((message) => message.id === id)) continue;
      const distanceToListener = distance(speaker.room, listener.room);
      inbox.push({
        id,
        fromId: speaker.id,
        belief: { ...memory },
        deliverTurn: turn + (distanceToListener === 0 ? 1 : 2),
        expiresTurn: turn + (distanceToListener === 0 ? 3 : 4),
      });
    }
  }
  return listeners.length;
}

/** NPC 阶段开始时投递到期消息；过期、重复和超过两跳的消息不会被接受。 */
export function deliverBeliefMessages(person: Person, turn: number): number {
  const inbox = ensure(person).inbox;
  let delivered = 0;
  const pending = [];
  for (const message of inbox) {
    if (message.expiresTurn < turn) continue;
    if (message.deliverTurn > turn) {
      pending.push(message);
      continue;
    }
    receiveRumor(person, message.belief, turn);
    if (message.belief.category === 'event' && ['attack', 'murder', 'abduction'].includes(message.belief.event)) {
      const fear = message.belief.event === 'murder' ? 14 : message.belief.event === 'abduction' ? 10 : 7;
      const alert = message.belief.event === 'murder' ? 18 : 12;
      person.fear = Math.min(100, person.fear + fear);
      person.alert = Math.min(100, person.alert + alert);
    }
    delivered += 1;
  }
  inbox.splice(0, inbox.length, ...pending);
  return delivered;
}

export function decayBeliefs(person: Person, turn: number): void {
  const state = ensure(person);
  for (const category of ['location', 'danger', 'event'] as const) {
    const list = bucket(state, category);
    const kept = list.filter((memory) =>
      turn - memory.updatedTurn <= 8 && confidenceAt(memory, turn) >= 8,
    );
    list.splice(0, list.length, ...kept);
  }
}

export function strongestKillerLocation(person: Person, turn: number): (SurvivorBelief & { confidence: number }) | null {
  const candidates = (person.beliefs?.location ?? [])
    .filter((memory) => memory.subjectId === 'killer')
    .map((memory) => ({ ...memory, confidence: confidenceAt(memory, turn) }))
    .filter((memory) => memory.confidence >= 15)
    .sort((a, b) => b.confidence - a.confidence || b.updatedTurn - a.updatedTurn);
  return candidates[0] ?? null;
}

export function strongestDangerBelief(person: Person, turn: number): (SurvivorBelief & { confidence: number }) | null {
  const candidates = (person.beliefs?.danger ?? [])
    .map((memory) => ({ ...memory, confidence: confidenceAt(memory, turn) }))
    .filter((memory) => memory.confidence >= 15)
    .sort((a, b) => b.confidence - a.confidence || b.updatedTurn - a.updatedTurn);
  return candidates[0] ?? null;
}

export function bestInvestigationRoom(
  person: Person,
  turn: number,
  currentRoom: RoomId,
  distance: (from: RoomId, to: RoomId) => number,
): RoomId | null {
  const candidates = (person.beliefs?.events ?? [])
    .filter((memory) => ['sound', 'heard_suspicious_noise', 'corpse_found', 'attack', 'murder', 'abduction', 'saw_killer'].includes(memory.event))
    .map((memory) => ({ room: memory.room, confidence: confidenceAt(memory, turn), updatedTurn: memory.updatedTurn }))
    .filter((memory) => memory.room !== currentRoom && memory.confidence >= 20 && turn - memory.updatedTurn <= 3)
    .sort((a, b) =>
      (b.confidence - distance(currentRoom, b.room) * 9) -
      (a.confidence - distance(currentRoom, a.room) * 9) ||
      b.updatedTurn - a.updatedTurn,
    );
  return candidates[0]?.room ?? null;
}
