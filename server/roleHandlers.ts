// 角色 handler 註冊表：新增角色只改 shared/constants.ts 的 ROLE_DEFS 加一個 handler，不動主狀態機。
// 本檔只在伺服端執行，嚴禁放進 shared/ 以免打包到前端。
import { ROLE_BY_ID } from '../shared/constants.js';
import type { RoomState, RoleId, CheckResult } from '../shared/types.js';
import { findSeatByPlayerId, livingPlayers } from './state.js';

export type RoleHandler = (state: RoomState, actorId: string, targetId: string | null) => void;

function validLivingTarget(state: RoomState, targetId: string | null, actorId: string): string | null {
  if (!targetId || targetId === actorId) return null;
  const seat = findSeatByPlayerId(state, targetId);
  if (!seat || seat.alive !== true) return null;
  return targetId;
}

/** 守衛：每晚守一人，不可連守；空守合法。 */
const guard: RoleHandler = (state, actorId, targetId) => {
  const na = state.nightActions;
  const chosen = validLivingTarget(state, targetId, actorId);
  if (chosen && chosen === na.lastGuardTarget) {
    // 不可連守：視為空守，不報錯（邊界規則八）
    na.guardTarget = null;
    return;
  }
  na.guardTarget = chosen;
};

/** 狼人：共同刀人；空刀合法。多數決，平票取第一位（伺服端權威）。 */
const werewolf: RoleHandler = (state, actorId, targetId) => {
  const na = state.nightActions;
  na.wolfVotes[actorId] = validLivingTarget(state, targetId, actorId);
  const tally = new Map<string, number>();
  const wolves = state.seats.filter(
    (s) => s.playerId && s.alive === true && ROLE_BY_ID[s.role!]?.camp === 'wolf',
  );
  for (const w of wolves) {
    const t = na.wolfVotes[w.playerId!];
    if (t) tally.set(t, (tally.get(t) ?? 0) + 1);
  }
  let best: string | null = null;
  let bestCount = 0;
  for (const [t, n] of tally) {
    if (n > bestCount) { best = t; bestCount = n; }
  }
  na.wolfTarget = best;
};

/** 女巫：一瓶解藥一瓶毒藥，同夜不可雙用。action 由 game.ts 先寫入 na.witch*Used 標記前的意圖。 */
const witch: RoleHandler = (state, _actorId, targetId) => {
  const na = state.nightActions;
  const intent = na.witchSaveTarget === '__PENDING__' ? 'save'
    : na.witchPoisonTarget === '__PENDING__' ? 'poison' : 'skip';
  // 清掉暫存標記
  if (na.witchSaveTarget === '__PENDING__') na.witchSaveTarget = null;
  if (na.witchPoisonTarget === '__PENDING__') na.witchPoisonTarget = null;

  if (intent === 'save') {
    if (na.witchSaveUsed) return; // 已用過
    na.witchSaveUsed = true;
    // 只能救當夜被刀者；空刀或藥已用視為不用藥，不報錯
    na.witchSaveTarget = na.wolfTarget && livingPlayers(state).some((s) => s.playerId === na.wolfTarget)
      ? na.wolfTarget : null;
    return;
  }
  if (intent === 'poison') {
    if (na.witchPoisonUsed) return;
    na.witchPoisonUsed = true;
    const chosen = validLivingTarget(state, targetId, _actorId);
    if (chosen) na.poisonedVictims.push(chosen);
    na.witchPoisonTarget = chosen;
    return;
  }
  // skip：不用藥，合法
};

/** 預言家：每晚查驗一人陣營，結果只寫入該預言家專屬欄位。 */
const seer: RoleHandler = (state, actorId, targetId) => {
  const chosen = validLivingTarget(state, targetId, actorId);
  if (!chosen) return;
  const target = findSeatByPlayerId(state, chosen);
  if (!target?.role) return;
  const camp: CheckResult = ROLE_BY_ID[target.role].camp === 'wolf' ? 'wolf' : 'good';
  const result = { targetId: chosen, camp };
  state.nightActions.seerResults[actorId] = result;
  // 逐晚累積的查驗歷史：跨輪保留，僅開新局／RESET_GAME 時清空。
  const history = state.seerHistory[actorId];
  if (history) history.push(result);
  else state.seerHistory[actorId] = [result];
};

/** 獵人：無夜間行動；死因判定在 game.ts 的 DAWN / 放逐結算處理。 */
const hunter: RoleHandler = () => { /* 無夜間行動 */ };
const villager: RoleHandler = () => { /* 無夜間行動 */ };

export const ROLE_HANDLERS: Partial<Record<RoleId, RoleHandler>> = {
  guard,
  werewolf,
  witch,
  seer,
  hunter,
  villager,
};

/** 目前夜間階段該角色是否可行動（註冊表驅動，不寫死角色清單）。 */
export function roleCanAct(phase: RoomState['phase'], role: RoleId | null): boolean {
  if (!role) return false;
  const nightOrder = ROLE_BY_ID[role]?.nightOrder;
  if (nightOrder === null || nightOrder === undefined) return false;
  switch (phase) {
    case 'NIGHT_GUARD': return role === 'guard';
    case 'NIGHT_WOLF': return ROLE_BY_ID[role].camp === 'wolf';
    case 'NIGHT_WITCH': return role === 'witch';
    case 'NIGHT_SEER': return role === 'seer';
    default: return false;
  }
}

/** 該夜晚階段所有應行動者（用於 advanceWhenAllReady 與 your_turn 廣播）。 */
export function nightActors(state: RoomState): string[] {
  return state.seats
    .filter((s) => s.playerId && s.alive === true && roleCanAct(state.phase, s.role))
    .map((s) => s.playerId!);
}
