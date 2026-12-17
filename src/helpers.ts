import { DEFAULT_CONFIG, configTotal, campOf, clampSmallDiscussSeconds } from '../shared/constants.js';
import type { ActionMeta, ChatMessage, GameConfig, PublicState, RoleCount, RoleId } from '../shared/types.js';

// 完整 GameConfig：改角色時保留 DEFAULT_CONFIG 其餘欄位，避免送出不完整設定。
export function withRoles(roles: RoleCount[], base: GameConfig = DEFAULT_CONFIG): GameConfig {
  return {
    roles: roles.map((r) => ({ roleId: r.roleId, count: r.count })),
    winCondition: base.winCondition,
    sheriffEnabled: false,
    speechSeconds: base.speechSeconds,
    voteSeconds: base.voteSeconds,
    nightSeconds: base.nightSeconds,
    guardWitchConflict: base.guardWitchConflict,
    advanceWhenAllReady: base.advanceWhenAllReady,
    lastWordsSeconds: base.lastWordsSeconds,
    soulSwap: base.soulSwap === true,
    mode: base.mode === 'small' ? 'small' : 'standard',
    smallTopic: typeof base.smallTopic === 'string' ? base.smallTopic.slice(0, 80) : '',
    smallDiscussSeconds: clampSmallDiscussSeconds(base.smallDiscussSeconds),
  };
}

export function countOf(roles: RoleCount[], id: RoleId): number {
  return roles.find((r) => r.roleId === id)?.count ?? 0;
}

export function setRoleCount(roles: RoleCount[], id: RoleId, count: number): RoleCount[] {
  const next = roles.filter((r) => r.roleId !== id);
  const clamped = Math.max(0, Math.min(10, Math.trunc(count)));
  if (clamped > 0) next.push({ roleId: id, count: clamped });
  return next;
}

export function totalOf(roles: RoleCount[]): number {
  return configTotal(withRoles(roles));
}

export function wolfGoodRatio(roles: RoleCount[]): { wolves: number; good: number; warning: string | null } {
  let wolves = 0;
  let good = 0;
  for (const r of roles) {
    if (campOf(r.roleId) === 'wolf') wolves += r.count;
    else good += r.count; // third（丘比特）歸入好人，與伺服端 checkWin 一致
  }
  let warning: string | null = null;
  if (wolves > good) warning = '狼人數多於好人數，好人方劣勢偏大。';
  else if (good > wolves * 3) warning = '好人數過多（超過狼人數三倍），狼人方劣勢偏大。';
  return { wolves, good, warning };
}

export function actionMeta(state: PublicState): ActionMeta {
  return { phase: state.phase, round: state.round, phaseToken: state.phaseToken };
}

export function cls(...parts: (string | false | null | undefined)[]): string {
  return parts.filter(Boolean).join(' ');
}

export function seatCount(state: PublicState): number {
  return state.seats.filter((s) => s.playerId !== null).length;
}
