// 角色 handler 註冊表：新增角色只改 shared/constants.ts 的 ROLE_DEFS 加一個 handler，不動主狀態機。
// 本檔只在伺服端執行，嚴禁放進 shared/ 以免打包到前端。
// 第二階段規則全文見 docs/phase2-rules.md；nightOrder 僅為註冊展示用，夜間歸屬由 roleCanAct 明確集合判定。
import { ROLE_BY_ID, campOf } from '../shared/constants.js';
import type { RoomState, RoleId } from '../shared/types.js';
import { checkCampOf } from './game.js';
import { findSeatByPlayerId, livingPlayers } from './state.js';

export type RoleHandler = (state: RoomState, actorId: string, targetId: string | null) => void;

/** 目標必須存活且非自己；空目標（null）合法，回傳 null 代表「不選人」。 */
function validLivingTarget(state: RoomState, targetId: string | null, actorId: string): string | null {
  if (!targetId || targetId === actorId) return null;
  const seat = findSeatByPlayerId(state, targetId);
  if (!seat || seat.alive !== true) return null;
  return targetId;
}

/** 標記該玩家當夜行動「已提交」（冪等、無害）；空行動也算完成，避免卡局。 */
function markSubmitted(state: RoomState, actorId: string): void {
  state.nightSubmitted[actorId] = true;
}

/** 狼系共同刀人：寫入 wolfVotes 後以多數決更新 wolfTarget（平票取第一位，伺服端權威）。 */
function wolfKill(state: RoomState, actorId: string, targetId: string | null): void {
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
  const max = Math.max(0, ...tally.values());
  const tied = [...tally.entries()].filter(([, n]) => n === max).map(([t]) => t);
  // 平票隨機選一個，後座位的狼選的目標也有同等機會。
  na.wolfTarget = tied.length ? tied[Math.floor(Math.random() * tied.length)]! : null;
  // 狼美人魅惑＝狼隊最終刀口（說明書：不能刀 A、魅惑 B）。
  // 只有「本夜有投出刀口票」的狼美人才更新魅惑：棄票保留舊魅惑（V44），
  // 被關押者票不會寫入 wolfVotes、魅惑同樣不更新。隊友後投改刀口時在此同步。
  if (na.wolfTarget) {
    const beautyActed = wolves.some(
      (w) => w.role === 'wolf_beauty' && na.wolfVotes[w.playerId!],
    );
    if (beautyActed) na.beautyCharmTarget = na.wolfTarget;
  }
}

// ---------------------------------------------------------------------------
// 既有 6 個角色（第一階段）
// ---------------------------------------------------------------------------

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

/** 狼人：共同刀人；空刀合法。 */
const werewolf: RoleHandler = (state, actorId, targetId) => {
  wolfKill(state, actorId, targetId);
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
    // 只能救當夜被刀者；空刀（沒有人被刀）視為不用藥，**不消耗解藥**。
    const victim = na.wolfTarget && livingPlayers(state).some((s) => s.playerId === na.wolfTarget)
      ? na.wolfTarget : null;
    if (!victim) { na.witchSaveTarget = null; return; }
    na.witchSaveUsed = true;
    na.witchSaveTarget = victim;
    return;
  }
  if (intent === 'poison') {
    if (na.witchPoisonUsed) return;
    // 目標無效（空/自己/已死）不消耗毒藥，比照解藥空刀不消耗。
    const chosen = validLivingTarget(state, targetId, _actorId);
    if (!chosen) { na.witchPoisonTarget = null; return; }
    na.witchPoisonUsed = true;
    na.poisonedVictims.push(chosen);
    na.witchPoisonTarget = chosen;
    return;
  }
  // skip：不用藥，合法
};

/** 預言家：每晚查驗一人陣營；隱狼經 checkCampOf 顯示好人。 */
const seer: RoleHandler = (state, actorId, targetId) => {
  const chosen = validLivingTarget(state, targetId, actorId);
  if (!chosen) return;
  const target = findSeatByPlayerId(state, chosen);
  if (!target?.role) return;
  const result = { targetId: chosen, camp: checkCampOf(target.role) };
  state.nightActions.seerResults[actorId] = result;
  // 逐晚累積的查驗歷史：跨輪保留，僅開新局／RESET_GAME 時清空。
  const history = state.seerHistory[actorId];
  if (history) { history.push(result); if (history.length > 100) history.splice(0, history.length - 100); }
  else state.seerHistory[actorId] = [result];
};

/** 獵人：無夜間行動；開槍資格在 game.ts 的 markDead / HUNTER_SHOOT 結算。 */
const hunter: RoleHandler = (state, actorId) => {
  markSubmitted(state, actorId);
};
/** 村民：無夜間行動。 */
const villager: RoleHandler = (state, actorId) => {
  markSubmitted(state, actorId);
};

// ---------------------------------------------------------------------------
// 第二階段 13 個角色
// ---------------------------------------------------------------------------

/** 隱狼：與狼隊共同刀人；被查驗顯示好人由 checkCampOf 處理。 */
const hidden_wolf: RoleHandler = (state, actorId, targetId) => {
  wolfKill(state, actorId, targetId);
};

/** 白狼王：與狼隊共同刀人；白天自爆由 game.ts 的 WHITE_WOLF_EXPLODE 結算。 */
const white_wolf_king: RoleHandler = (state, actorId, targetId) => {
  wolfKill(state, actorId, targetId);
};

/** 狼王：與狼隊共同刀人；出局開槍由 game.ts 的 canShootOnDeath / HUNTER_SHOOT 結算。 */
const wolf_king: RoleHandler = (state, actorId, targetId) => {
  wolfKill(state, actorId, targetId);
};

/** 狼美人：與狼隊共同刀人，魅惑對象＝狼隊最終刀口（wolfKill 內同步，
 *  說明書：不能刀 A、魅惑 B）；空提交保留舊魅惑。殉情由 game.ts 的 markDead 結算。 */
const wolf_beauty: RoleHandler = (state, actorId, targetId) => {
  wolfKill(state, actorId, targetId);
};

/** 烏鴉：每晚詛咒一名存活玩家（可空）；天亮後轉為本輪投票加票對象。 */
const crow: RoleHandler = (state, actorId, targetId) => {
  state.nightActions.crowTarget = validLivingTarget(state, targetId, actorId);
};

/** 丘比特：第一夜連結情侶改用新事件 cupid_link（index.ts → game.ts CUPID_LINK 結算）。
 *  本 handler 仍標記「已提交」，讓 night_action 路徑的空行動也算完成。 */
const cupid: RoleHandler = (state, actorId) => {
  markSubmitted(state, actorId);
};

/** 偵探村民：每局一次查驗（NIGHT_SEER），結果私有。
 *  送出任一 night_action（含「不查驗」）即視為用掉這次機會、設 detectiveUsed；
 *  但「仍算 nightActors 行動者」，完成與否交給 nightSubmitted（見 nightActors 註解），
 *  避免查驗送出後 actors 變空、allActionsSubmitted 失效而卡 30 秒。 */
const detective_villager: RoleHandler = (state, actorId, targetId) => {
  if (state.detectiveUsed[actorId]) return;
  state.detectiveUsed[actorId] = true;
  const chosen = validLivingTarget(state, targetId, actorId);
  if (!chosen) return;
  const target = findSeatByPlayerId(state, chosen);
  if (!target?.role) return;
  state.nightActions.detectiveResults[actorId] = { targetId: chosen, camp: checkCampOf(target.role) };
};

/** 白痴：無夜間行動；被放逐翻牌免死由 game.ts 的 resolveExile 結算。 */
const idiot: RoleHandler = (state, actorId) => {
  markSubmitted(state, actorId);
};
/** 騎士：無夜間行動；白天決鬥由 game.ts 的 KNIGHT_DUEL 結算。 */
const knight: RoleHandler = (state, actorId) => {
  markSubmitted(state, actorId);
};
/** 熊：無夜間行動；天亮咆哮由 game.ts 的 resolveDawn 結算。 */
const bear: RoleHandler = (state, actorId) => {
  markSubmitted(state, actorId);
};
/** 禁言長老：無夜間行動；白天禁言由 game.ts 的 ELDER_SILENCE 結算。 */
const elder: RoleHandler = (state, actorId) => {
  markSubmitted(state, actorId);
};
/** 投票村民：無夜間行動；2 票權由 game.ts 的 tallyVotes 結算。 */
const vote_villager: RoleHandler = (state, actorId) => {
  markSubmitted(state, actorId);
};
/** 替補村民：無夜間行動；公開標記由 game.ts 的 DESIGNATE_SUBSTITUTE 結算。 */
const substitute_villager: RoleHandler = (state, actorId) => {
  markSubmitted(state, actorId);
};

// ---------------------------------------------------------------------------
// 第三階段 2 個角色（規則見 docs/phase3-rules.md 第 5、6 節）
// ---------------------------------------------------------------------------

/**
 * 獄卒：NIGHT_JAIL 關押一名存活的其他玩家（可空），不可連續兩晚關同一人。
 * 被關押者當夜技能被靜默忽略、免疫狼刀（由 game.ts / index.ts 讀 jailTarget 判定）。
 * 關押對象僅獄卒本人可見（privateInfo.jailTarget 裁剪）。
 */
const jailer: RoleHandler = (state, actorId, targetId) => {
  const na = state.nightActions;
  const chosen = validLivingTarget(state, targetId, actorId);
  if (chosen && chosen === na.lastJailTarget) {
    // 不可連關：視為空關，不報錯（規則第 5 節設計取捨，避免無限關押停滯）。
    na.jailTarget = null;
    return;
  }
  na.jailTarget = chosen;
};

/** 幽靈：無夜間行動；一次性私聊由 index.ts 的 ghost_talk / game.ts 結算。 */
const ghost: RoleHandler = (state, actorId) => {
  markSubmitted(state, actorId);
};

// ---------------------------------------------------------------------------
// V20 輕量模式專用（強盜／搗蛋鬼）
// 夜間行動由 game.ts 的 SMALL_NIGHT_ACTION 結算，不走派對模式 night_action；
// 這裡只註冊 handler 讓「所有 implemented 角色皆有 handler」成立，派對模式
// 開局驗證會擋下這兩個角色（state.ts canStartGame），不會被呼叫到。
// ---------------------------------------------------------------------------

/** 強盜：輕量模式夜間交換由 game.ts 結算。 */
const robber: RoleHandler = (state, actorId) => {
  markSubmitted(state, actorId);
};
/** 搗蛋鬼：輕量模式夜間交換由 game.ts 結算。 */
const troublemaker: RoleHandler = (state, actorId) => {
  markSubmitted(state, actorId);
};

export const ROLE_HANDLERS: Partial<Record<RoleId, RoleHandler>> = {
  // 第一階段
  guard,
  werewolf,
  witch,
  seer,
  hunter,
  villager,
  // 第二階段
  hidden_wolf,
  white_wolf_king,
  wolf_king,
  wolf_beauty,
  crow,
  cupid,
  detective_villager,
  idiot,
  knight,
  bear,
  elder,
  vote_villager,
  substitute_villager,
  // 第三階段
  jailer,
  ghost,
  // V20 輕量模式專用
  robber,
  troublemaker,
};

/**
 * 目前夜間階段該角色是否可行動（明確角色集合，不再依賴 nightOrder）。
 * 為相容 index.ts 的兩參數呼叫，state 為可選第三參數；cupid 的「僅第 1 夜」判定需要 state。
 * 一次性技能角色（cupid、detective_villager）用過後仍算行動者，完成與否交給
 * state.nightSubmitted（見 nightActors 註解），避免送出 cupid_link／查驗後 actors 變空而卡 30 秒。
 * NIGHT_JAIL：jailer（僅獄卒）；NIGHT_GUARD：guard、crow、cupid；
 * NIGHT_WOLF：所有 camp==='wolf'；NIGHT_WITCH：witch；
 * NIGHT_SEER：seer、detective_villager。
 */
export function roleCanAct(phase: RoomState['phase'], role: RoleId | null, state?: RoomState): boolean {
  if (!role) return false;
  switch (phase) {
    case 'NIGHT_JAIL':
      // v3：獄卒專屬相位，無獄卒的局由 nightActors 空集合讓 engine 30ms 自動跳過。
      return role === 'jailer';
    case 'NIGHT_GUARD':
      if (role === 'cupid') {
        // 丘比特僅第 1 夜算行動者。刻意不用 lovers/nightSubmitted 判定：
        // cupid_link 設好 lovers 後，同一個 NIGHT_GUARD 階段仍須把 cupid 留在 actors，
        // 否則 actors 變空、allActionsSubmitted 失效，要等滿 30 秒才推進（見 nightActors 註解）。
        // 無 state 時（index.ts 的兩參數相容呼叫）保守回 true。
        return state ? state.round === 1 : true;
      }
      return role === 'guard' || role === 'crow';
    case 'NIGHT_WOLF':
      // 所有狼陣營角色（含隱狼／白狼王／狼王／狼美人／狼人）皆參與刀人。
      return campOf(role) === 'wolf';
    case 'NIGHT_WITCH':
      return role === 'witch';
    case 'NIGHT_SEER':
      return role === 'seer' || role === 'detective_villager';
    default:
      return false;
  }
}

/**
 * 該夜晚階段所有應行動者（決定 engine 30ms 快轉、your_turn 廣播與 allActionsSubmitted）。
 * 一次性技能角色在「本步剛送出後」仍算行動者：完成與否交給
 * state.nightSubmitted[pid]，避免 actors 變空、allActionsSubmitted 回 false。
 * DG：但技能在進本步前已用完者（偵探已查過、情侶已連結、女巫兩瓶皆用完）
 * 且本夜尚未提交，不再列入行動者。舊版每夜都等偵探／第二名丘比特，
 * 前端按鈕又已停用，advanceWhenAllReady 必然等滿 nightSeconds。
 * 判別關鍵是 nightSubmitted：本步剛用掉者 submitted=true 仍保留；
 * 前幾夜用掉者 submitted=false（每夜清空）才排除。
 * v3 獄卒：被關押者（nightActions.jailTarget）**刻意不排除**，仍算行動者；
 * entry 層會把他的 night_action 靜默忽略但照樣設 nightSubmitted=true，
 * 讓 allActionsSubmitted 正確等到他提交。若在此排除，反而會讓 engine 誤判空相位提前跳過。
 * 這條路徑必須把所有活著、phase 相符的角色都算進來，絕不能漏。
 */
export function nightActors(state: RoomState): string[] {
  return state.seats
    .filter((s) => s.playerId !== null && s.alive === true && roleCanAct(state.phase, s.role, state))
    .filter((s) => {
      if (state.nightSubmitted[s.playerId!] === true) return true;
      if (s.role === 'detective_villager' && state.detectiveUsed[s.playerId!]) return false;
      if (s.role === 'cupid' && state.lovers) return false;
      if (s.role === 'witch'
        && state.nightActions.witchSaveUsed && state.nightActions.witchPoisonUsed) return false;
      return true;
    })
    .map((s) => s.playerId!);
}
