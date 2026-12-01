import {
  bestInvestigationRoom,
  createSurvivorBeliefs,
  decayBeliefs,
  deliverBeliefMessages,
  interpretSoundRoom,
  interpretRumorRoom,
  rememberDangerResidue,
  rememberCorpse,
  rememberKillerSighting,
  rememberSound,
  rememberWitnessedEvent,
  shareRecentBeliefs,
  strongestDangerBelief,
  strongestKillerLocation,
} from '../src/game/npc/ai/beliefs';
import type { Person, RoomId } from '../src/game/types';

let pass = 0;
let fail = 0;
function check(name: string, ok: boolean): void {
  if (ok) { pass += 1; console.log(`  ok   ${name}`); }
  else { fail += 1; console.log(`  FAIL ${name}`); }
}
function person(id: string, room: RoomId): Person {
  return { id, name: id, role: 'civilian', room, hp: 4, marked: false, bloodSacrifice: false,
    alert: 0, fear: 0, dialogue: '', activity: '', blockedTurns: 0, bleed: 0, downedTurns: 0,
    escapeProgress: 0, callTurns: 0, hidden: false, armed: false, item: null, itemUses: 0,
    curse: 0, hasTape: false, sneaky: false, watchValue: 0, watched: false, trackedTurns: 0,
    lastSeenRoom: room, lastSeenTurn: 0, movesThisTurn: 0, beliefs: createSurvivorBeliefs() };
}

const a = person('A', 'hall');
const b = person('B', 'corridor');
const c = person('C', 'basement');
rememberKillerSighting(a, 'kitchen', 1, 'sight');
check('亲眼目击会形成独立的杀手位置记忆', strongestKillerLocation(a, 1)?.room === 'kitchen');
check('同一事件不会自动写入其他幸存者的大脑', strongestKillerLocation(b, 1) === null);
check('亲眼目击会形成危险地点认知', strongestDangerBelief(a, 1)?.room === 'kitchen');
check('声音只形成低可信度判断', (() => {
  rememberSound(b, 'garage', 1);
  const belief = strongestDangerBelief(b, 1);
  return belief?.room === 'garage' && belief.confidence < 60 && belief.mayBeWrong === true;
})());
check('尸体形成独立事件记忆与危险地点记忆', (() => {
  rememberCorpse(c, 'basement', 1, 'body-1');
  return c.beliefs?.events.some((entry) => entry.event === 'corpse_found')
    && strongestDangerBelief(c, 1)?.room === 'basement';
})());
check('喊叫只向同屋/相邻房间投递私有消息', shareRecentBeliefs([a, b, c], a, 1, (x, y) => x === y ? 0 : (x === 'hall' && y === 'corridor' ? 1 : 4)) === 1
  && (b.beliefs?.inbox.length ?? 0) > 0
  && strongestKillerLocation(b, 1) === null
  && strongestKillerLocation(c, 1) === null);
check('传闻不会在发送当回合瞬间到达', deliverBeliefMessages(b, 1) === 0 && strongestKillerLocation(b, 1) === null);
check('相邻房间传闻延迟两回合送达', deliverBeliefMessages(b, 3) >= 1 && strongestKillerLocation(b, 3)?.source === 'rumor');
check('传闻可信度低于原始目击', (strongestKillerLocation(b, 3)?.confidence ?? 100) < (strongestKillerLocation(a, 3)?.confidence ?? 0));
check('传闻标记允许误判', strongestKillerLocation(b, 3)?.mayBeWrong === true);
check('新目击会降低旧位置判断可信度并留下矛盾记录', (() => {
  const observer = person('G', 'hall');
  rememberKillerSighting(observer, 'kitchen', 1, 'sight');
  rememberKillerSighting(observer, 'basement', 2, 'sight');
  const old = observer.beliefs?.location.find(memory => memory.room === 'kitchen');
  return strongestKillerLocation(observer, 2)?.room === 'basement'
    && !!old?.contradictedBy
    && old.confidence <= 28;
})());
check('两种独立证据会形成低可信度的危险推断', (() => {
  const investigator = person('infer-1', 'hall');
  rememberSound(investigator, 'basement', 1);
  rememberDangerResidue(investigator, 'basement', 2, '血迹');
  return investigator.beliefs?.danger.some(memory => memory.event === 'inferred_danger' && memory.source === 'inference');
})());
check('传闻可能发生地点误传，而非所有 NPC 自动得到正确位置', (() => {
  let falseReports = 0;
  for (let index = 0; index < 200; index += 1) {
    const receiver = person(`rumor-${index}`, 'hall');
    receiver.archetypeId = 'alarmist';
    if (interpretRumorRoom(receiver, 'kitchen', 4, 'killer-location') !== 'kitchen') falseReports += 1;
  }
  return falseReports > 0;
})());
check('不同人格会产生不同的听觉误判概率', (() => {
  let alarmistErrors = 0;
  let curiousErrors = 0;
  for (let index = 0; index < 200; index += 1) {
    const alarmist = person(`alarm-${index}`, 'hall');
    const curious = person(`curious-${index}`, 'hall');
    alarmist.archetypeId = 'alarmist';
    curious.archetypeId = 'curious';
    if (interpretSoundRoom(alarmist, 'hall', 'kitchen', 4, ['kitchen', 'bedroom']) !== 'kitchen') alarmistErrors += 1;
    if (interpretSoundRoom(curious, 'hall', 'kitchen', 4, ['kitchen', 'bedroom']) !== 'kitchen') curiousErrors += 1;
  }
  return alarmistErrors > curiousErrors;
})());
check('危险痕迹只证明地点有过危险，不会伪造杀手实时位置', (() => {
  const witness = person('E', 'attic');
  rememberDangerResidue(witness, 'basement', 1, '血迹与拖拽痕迹');
  return strongestDangerBelief(witness, 1)?.source === 'residue'
    && strongestKillerLocation(witness, 1) === null;
})());
const panicSource = person('F', 'hall');
rememberWitnessedEvent(panicSource, 'hall', 1, 'murder', 'victim-1', '目睹同伴死亡');
shareRecentBeliefs([panicSource, b], panicSource, 1, (x, y) => x === y ? 0 : 1);
deliverBeliefMessages(b, 3);
check('延迟传闻会引发有限的社会恐惧传播', b.fear > 0 && b.alert > 0);

const soundOnly = person('D', 'hall');
rememberSound(soundOnly, 'garage', 1);
check('好奇型可调查自己听到的声音来源', bestInvestigationRoom(soundOnly, 1, 'hall', () => 1) === 'garage');
check('位置记忆会随时间衰减', (strongestKillerLocation(a, 4)?.confidence ?? 100) < (strongestKillerLocation(a, 1)?.confidence ?? 0));
decayBeliefs(a, 20);
check('过期记忆会被清理', strongestKillerLocation(a, 20) === null);

console.log(`\n信念系统 ${pass} 通过 / ${fail} 失败`);
if (fail > 0) process.exitCode = 1;
