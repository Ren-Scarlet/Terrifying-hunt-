/**
 * 屠夫主导狩猎循环配置测试。
 * 确保每个开放角色都明确自己的主循环，不把所有角色做成同一种观察/布局玩法。
 */
import { ACTIVE_KILLERS, KILLER_MAP } from '../src/game/killers';

let pass = 0;
let fail = 0;
function check(name: string, ok: boolean): void {
  if (ok) { pass += 1; console.log(`  ok   ${name}`); }
  else { fail += 1; console.log(`  FAIL ${name}`); }
}

for (const killer of ACTIVE_KILLERS) {
  check(`${killer.owner}拥有明确的狩猎循环`,
    !!killer.huntStyle?.approach && !!killer.huntStyle?.tempo
    && killer.huntStyle.loop.length > 12 && killer.huntStyle.mastery.length > 8);
}
check('食人魔走正面暴力压制，而非长时间观察布局',
  KILLER_MAP['食人魔'].huntStyle.approach === 'overwhelm'
  && KILLER_MAP['食人魔'].huntStyle.tempo === 'burst');
check('贞子走灵异扩散与逐步升级的猎杀循环',
  KILLER_MAP['贞子'].huntStyle.approach === 'haunt'
  && KILLER_MAP['贞子'].huntStyle.tempo === 'escalating');
check('迈尔斯保留尾随积累后爆发的循环',
  KILLER_MAP['迈克尔·迈尔斯'].huntStyle.approach === 'stalk'
  && KILLER_MAP['迈克尔·迈尔斯'].huntStyle.tempo === 'escalating');

console.log(`\n屠夫风格 ${pass} 通过 / ${fail} 失败`);
if (fail > 0) process.exitCode = 1;
