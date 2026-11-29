/**
 * 持枪警察：固定驻守在本局随机房间，不执行巡逻、搜查、移动或追踪。
 * 玩家进入警察所在房间时，警察开枪；累计三次枪击会压制玩家一回合。
 */
import { KILLER_MAP } from '../killers';
import type { GameState, Person } from '../types';
import type { NpcHost } from './ai/host';

function policeShootLog(host: NpcHost, state: GameState, officer: Person): void {
  host.log(state, `${officer.name} 举枪射击！子弹擦着墙皮飞过（枪击 ${state.policeShots}/3）。`);
}

export function policePhase(host: NpcHost, state: GameState): void {
  if (KILLER_MAP[state.killer]?.school === 'supernatural') return;
  const officer = state.people.find((person) => person.role === 'police' && person.hp > 0);
  if (!officer) return;
  if (state.policeBlocked) {
    state.policeBlocked = false;
    state.policeLock = 0;
    host.log(state, '持枪警察被干扰，本回合无法开枪。');
    return;
  }
  if (officer.room !== state.playerRoom) {
    state.policeLock = 0;
    return;
  }
  state.policeShots += 1;
  host.addAlarm(state, 8);
  policeShootLog(host, state, officer);
  if (state.policeShots >= 3) {
    state.policeShots = 0;
    state.playerSkipTurn = true;
    host.log(state, '你被连续三次枪击压得抬不起头——下一回合无法行动，但幸存者仍会行动。');
  }
}
