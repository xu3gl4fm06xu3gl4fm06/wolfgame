import { DEFAULT_CONFIG, ROLE_BY_ID, SMALL_ONLY_ROLE_IDS, configTotal, campOf, clampSmallDiscussSeconds } from '../shared/constants.js';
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

export function roleMaxCount(id: RoleId): number {
  const camp = campOf(id);
  return camp === 'god' || camp === 'third' ? 2 : 10;
}

export function setRoleCount(roles: RoleCount[], id: RoleId, count: number): RoleCount[] {
  // 原地更新：調整數量時保留列順序，否則按一次 +／− 該列就跳到最下面，
  // 主持人連按同一個角色會一直追著按鈕跑（CD 輪稽核）。
  const clamped = Math.max(0, Math.min(roleMaxCount(id), Math.trunc(count) || 0));
  const exists = roles.some((r) => r.roleId === id);
  if (!exists) return clamped > 0 ? [...roles, { roleId: id, count: clamped }] : [...roles];
  if (clamped === 0) return roles.filter((r) => r.roleId !== id);
  return roles.map((r) => (r.roleId === id ? { roleId: id, count: clamped } : r));
}

/**
 * 清理外部來源（localStorage 自訂預設）的角色清單：只留派對模式可用、
 * 數量合法的條目，去重、去掉 0 張、夾到各角色上限。壞資料回空陣列，
 * 不讓一筆舊／手改的預設把設定面板弄到按了沒反應或丟例外。
 */
export function sanitizeRoleCounts(raw: unknown): RoleCount[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: RoleCount[] = [];
  for (const item of raw) {
    if (typeof item !== 'object' || item === null) continue;
    const { roleId, count } = item as { roleId?: unknown; count?: unknown };
    if (typeof roleId !== 'string' || seen.has(roleId)) continue;
    const def = ROLE_BY_ID[roleId as RoleId];
    if (!def || !def.implemented || SMALL_ONLY_ROLE_IDS.includes(def.id)) continue;
    if (typeof count !== 'number' || !Number.isFinite(count)) continue;
    const clamped = Math.min(roleMaxCount(def.id), Math.trunc(count));
    if (clamped <= 0) continue;
    seen.add(roleId);
    out.push({ roleId: def.id, count: clamped });
  }
  return out;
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
  // 0 狼／全狼是開局硬擋條件，要講成擋下原因，不要誤報成比例劣勢。
  if (wolves === 0 && good > 0) warning = '至少需要 1 名狼人角色，否則無法開局。';
  else if (good === 0 && wolves > 0) warning = '不可全部都是狼人，至少需要 1 名非狼角色，否則無法開局。';
  else if (wolves > good) warning = '狼人數多於好人數，好人方劣勢偏大。';
  else if (wolves > 0 && good > wolves * 3) warning = '好人數過多（超過狼人數三倍），狼人方劣勢偏大。';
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
