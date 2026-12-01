/**
 * NPC 独立信念系统回归测试。
 * 验证线索可信度、危险区域与杀手位置分离、同伴报告延迟和记忆衰减。
 */
import {
  advanceNpcBelief,
  beliefDistanceToThreat,
  believedThreatRoom,
  createNpcBelief,
  recordDangerRoom,
  recordNoise,
  recordReport,
  recordSighting,
} from '../src/game/npc/ai/belief';
import type { Person } from '../src/game/types';

let pass = 0;
let fail = 0;
function check(name: string, ok: boolean): void {
  if (ok) { pass += 1; console.log(`  ok   ${name}`); }
  else { fail += 1; console.log(`  FAIL ${name}`); }
}
function person(): Person {
  return { id: 'belief-test', room: 'kitchen', belief: createNpcBelief() } as Person;
}

const witness = person();
recordSighting(witness, 'kitchen', 1);
check('亲眼目击：置信度 100 并确认房间', witness.belief?.confidence === 100 && believedThreatRoom(witness) === 'kitchen');
advanceNpcBelief(witness, 2);
check('目击记忆逐回合衰减，但短期仍可确认', witness.belief?.confidence === 82 && believedThreatRoom(witness) === 'kitchen');
advanceNpcBelief(witness, 3);
advanceNpcBelief(witness, 4);
check('过时目击不再作为确定位置', believedThreatRoom(witness) === null);

const listener = person();
recordNoise(listener, 'garage', 1, 42, 9);
check('听见动静只形成低置信线索', listener.belief?.confidence === 42 && believedThreatRoom(listener) === null);
check('低置信声音可用于估算方向，但不算确认目击', Number.isFinite(beliefDistanceToThreat(listener)) && beliefDistanceToThreat(listener) > 0);
check('同一声响只记录一次', listener.belief?.lastNoiseClock === 9);

const discoverer = person();
recordDangerRoom(discoverer, 'basement', 1, 70);
check('发现尸体只记危险区域，不泄露杀手位置',
  discoverer.belief?.dangerRooms[0]?.room === 'basement' && discoverer.belief?.killerRoom === null);

const informed = person();
recordReport(informed, 'study', 3, 'witness-1');
advanceNpcBelief(informed, 3);
check('同伴报告不会在发出当回合立即送达', informed.belief?.killerRoom === null);
advanceNpcBelief(informed, 4);
check('同伴报告下一回合送达，但仍低于确认阈值',
  informed.belief?.killerRoom === 'study' && informed.belief?.confidence === 48 && believedThreatRoom(informed) === null);

console.log(`\nNPC 信念 ${pass} 通过 / ${fail} 失败`);
if (fail > 0) process.exitCode = 1;
