// 上帝狀態機：transition(state, event) 為純函式，不依賴 IO，方便單元測試與回放。
// setTimeout / 廣播由 engine.ts 負責；本檔只改 RoomState。
//
// v3 資訊洩漏紅線（docs/phase3-rules.md 第 2 節）：
// system_log 為全體可見頻道，任何會讓人推斷「某玩家是某角色」的字串一律禁止。
// 因此本檔所有 pushSystemLog 一律不寫角色名、技能名、技能發起者暱稱、
// 情侶／魅惑／詛咒來源關聯；且「進入階段…」等流程雜訊不進 system_log。
// 幽靈私聊（ghost_talk / ghost_reply）由 server/index.ts 直接處理，本檔不重複結算。
import crypto from 'node:crypto';
import {
  ROLE_BY_ID, campOf, soulSwapChancePct,
  smallDeckFor, smallStepRole, SMALL_NIGHT_STEPS, clampSmallDiscussSeconds,
} from '../shared/constants.js';
import type { RoomState, DeathCause, Winner, SmallNightAction } from '../shared/types.js';
import type { Phase, RoleId, CheckResult } from '../shared/types.js';
import {
  findSeatByPlayerId, livingPlayers, seatedPlayers, nicknameOf,
  pushSystemLog, clearNightForNewRound, cloneConfig, rolesOfAll, emptyNightActions,
} from './state.js';
import { ROLE_HANDLERS, nightActors, roleCanAct } from './roleHandlers.js';

// GameEvent union 定義於此並由 engine.ts / middleware.ts 引用。
// GHOST_TALK / GHOST_REPLY 由 entry 層直接處理（見 docs/phase3-rules.md 第 6 節），
// 刻意不進此 union，避免兩個地方同時寫同一份 state。
export type GameEvent =
  | { type: 'START_GAME' }
  | { type: 'NIGHT_ACTION'; actorId: string; role: RoleId; targetId: string | null; action?: 'save' | 'poison' | 'skip' }
  | { type: 'NIGHT_TIMEOUT' }
  | { type: 'DAWN_DONE' }
  | { type: 'SHERIFF_DONE' }
  | { type: 'SPEECH_NEXT' }
  | { type: 'VOTE'; voterId: string; targetId: string | null }
  | { type: 'VOTE_TIMEOUT' }
  | { type: 'PK_VOTE'; voterId: string; targetId: string | null }
  | { type: 'PK_TIMEOUT' }
  | { type: 'LAST_WORDS_NEXT' }
  | { type: 'HUNTER_SHOOT'; shooterId: string; targetId: string | null }
  | { type: 'HUNTER_TIMEOUT' }
  | { type: 'CHECK_WIN_DONE' }
  | { type: 'RESET_GAME' }
  // ---- 第二階段角色事件（伺服端權威結算）----
  | { type: 'KNIGHT_DUEL'; actorId: string; targetId: string }
  | { type: 'ELDER_SILENCE'; actorId: string; targetId: string }
  | { type: 'WHITE_WOLF_EXPLODE'; actorId: string; targetId: string | null }
  | { type: 'CUPID_LINK'; actorId: string; firstId: string; secondId: string }
  | { type: 'DESIGNATE_SUBSTITUTE'; playerId: string }
  // ---- V20 輕量模式（One Night 式）----
  | {
      type: 'SMALL_NIGHT_ACTION'; actorId: string; action: SmallNightAction;
      targetId?: string; targetIds?: string[]; centerIndex?: number; centerIndexes?: number[];
    }
  | { type: 'SMALL_NIGHT_TIMEOUT' }
  | { type: 'SMALL_DISCUSS_END' };

const PHASE_ORDER: Phase[] = [
  'NIGHT_JAIL', 'NIGHT_GUARD', 'NIGHT_WOLF', 'NIGHT_WITCH', 'NIGHT_SEER', 'DAWN',
  'DAY_SPEECH', 'DAY_VOTE', 'CHECK_WIN',
];

export function nextPhaseAfter(state: RoomState, phase: Phase): Phase {
  switch (phase) {
    case 'NIGHT_JAIL': return 'NIGHT_GUARD';
    case 'NIGHT_GUARD': return 'NIGHT_WOLF';
    case 'NIGHT_WOLF': return 'NIGHT_WITCH';
    case 'NIGHT_WITCH': return 'NIGHT_SEER';
    case 'NIGHT_SEER': return 'DAWN';
    case 'DAWN': return state.config?.sheriffEnabled ? 'SHERIFF_ELECTION' : 'DAY_SPEECH';
    case 'SHERIFF_ELECTION': return 'DAY_SPEECH';
    case 'DAY_SPEECH': return 'DAY_VOTE';
    case 'DAY_VOTE': return 'CHECK_WIN'; // 平票時由 transition 改為 EXILE_PK
    case 'EXILE_PK': return 'CHECK_WIN';
    case 'LAST_WORDS': return state.hunterPending ? 'HUNTER_SHOOT' : 'CHECK_WIN';
    case 'HUNTER_SHOOT': return 'CHECK_WIN';
    case 'CHECK_WIN': return state.winner ? 'GAME_OVER' : 'NIGHT_JAIL';
    case 'SMALL_NIGHT': return 'SMALL_DISCUSS';
    case 'SMALL_DISCUSS': return 'DAY_VOTE';
    default: return 'WAITING';
  }
}

/** 洗牌發牌：伺服端權威，crypto.randomInt 避免可預測。 */
export function dealRoles(state: RoomState): void {
  const cfg = state.config!;
  const deck: RoleId[] = [];
  for (const r of cfg.roles) for (let i = 0; i < r.count; i += 1) deck.push(r.roleId);
  // Fisher-Yates，伺服端隨機
  for (let i = deck.length - 1; i > 0; i -= 1) {
    const j = crypto.randomInt(0, i + 1);
    [deck[i], deck[j]] = [deck[j]!, deck[i]!];
  }
  const seated = seatedPlayers(state);
  seated.forEach((seat, i) => {
    seat.role = deck[i] ?? 'villager';
    seat.alive = true;
  });
}

// ---------------------------------------------------------------------------
// V20 輕量模式（One Night 式，3～6 人）：
// 牌組＝人數＋3 張（狼×2、預言家、強盜、搗蛋鬼、村民×(人數−2)），3 張中央牌。
// 一夜依「初始牌」順序行動（狼→預言家→強盜→搗蛋鬼），天亮自由交叉討論，
// 最後同時投票一次；勝負依「最終牌面」（seat.role，可能已被交換）判定。
// 夜間資訊只寫 smallNightInfo（本人私有），絕不進 system_log。
// ---------------------------------------------------------------------------

/** 測試用：覆寫洗牌結果（前 n 張發給玩家、後 3 張為中央牌）。 */
let smallDeckOverride: RoleId[] | null = null;
export function setSmallDeckForTest(deck: RoleId[] | null): void {
  smallDeckOverride = deck ? [...deck] : null;
}

/** 清空所有輕量模式欄位（開新局／回大廳共用）。 */
export function clearSmallState(state: RoomState): void {
  state.centerCards = [];
  state.smallInitialRoles = {};
  state.smallNightStep = 'done';
  state.smallNightInfo = {};
  state.smallActed = {};
}

function smallSeatLabel(state: RoomState, pid: string): string {
  const seat = findSeatByPlayerId(state, pid);
  return seat ? `${seat.index} 號 ${seat.nickname ?? pid}` : pid;
}

function roleNameOf(role: RoleId): string {
  return ROLE_BY_ID[role]?.name ?? role;
}

function pushSmallInfo(state: RoomState, pid: string, text: string): void {
  const list = state.smallNightInfo[pid] ?? (state.smallNightInfo[pid] = []);
  list.push(text);
}

/** 目前夜間步驟的應行動者（初始牌符合該步驟、存活入座者）。 */
export function smallNightActors(state: RoomState): string[] {
  const role = smallStepRole(state.smallNightStep);
  if (!role) return [];
  return seatedPlayers(state)
    .filter((s) => s.alive === true && state.smallInitialRoles[s.playerId!] === role)
    .map((s) => s.playerId!);
}

/**
 * 輕量模式發牌：洗牌組（人數＋3 張），前 n 張發給玩家、後 3 張為中央牌。
 * seat.role 與 smallInitialRoles 同步寫入初始牌；之後強盜／搗蛋鬼只換 seat.role。
 */
export function dealSmallRoles(state: RoomState): void {
  const seated = seatedPlayers(state);
  const n = seated.length;
  const deck = smallDeckOverride && smallDeckOverride.length === n + 3
    ? [...smallDeckOverride]
    : shuffleCopy(smallDeckFor(n));
  clearSmallState(state);
  seated.forEach((seat, i) => {
    const role = deck[i] ?? 'villager';
    seat.role = role;
    seat.alive = true;
    state.smallInitialRoles[seat.playerId!] = role;
    state.smallNightInfo[seat.playerId!] = [];
  });
  state.centerCards = deck.slice(n, n + 3);
}

/**
 * 進入輕量夜晚：先寫狼的互認資訊（雙狼互知座位；獨狼可看一張中央牌；
 * 無狼在場不寫），再從 wolf 步驟開始，無行動者的步驟自動跳過。
 */
function startSmallNight(state: RoomState): void {
  const wolves = seatedPlayers(state)
    .filter((s) => state.smallInitialRoles[s.playerId!] === 'werewolf')
    .map((s) => s.playerId!);
  if (wolves.length === 1) {
    pushSmallInfo(state, wolves[0]!, '你是唯一的狼人（獨狼），可以查看一張中央牌。');
  } else if (wolves.length >= 2) {
    for (const pid of wolves) {
      const others = wolves.filter((x) => x !== pid)
        .map((x) => smallSeatLabel(state, x)).join('、');
      pushSmallInfo(state, pid, `你是狼人，另一名狼人是 ${others}。`);
    }
  }
  state.smallNightStep = 'wolf';
  state.smallActed = {};
  enter(state, 'SMALL_NIGHT');
  if (smallNightActors(state).length === 0) advanceSmallNight(state);
}

/**
 * 推進到下一個有行動者的夜間步驟；全部走完進自由討論。
 * 每步 phaseToken 遞增，讓 engine 重設該步 deadline／timer 並通知行動者。
 */
function advanceSmallNight(state: RoomState): void {
  const idx = SMALL_NIGHT_STEPS.indexOf(state.smallNightStep as typeof SMALL_NIGHT_STEPS[number]);
  for (let i = idx + 1; i < SMALL_NIGHT_STEPS.length; i += 1) {
    state.smallNightStep = SMALL_NIGHT_STEPS[i]!;
    state.smallActed = {};
    if (smallNightActors(state).length > 0) {
      enter(state, 'SMALL_NIGHT');
      return;
    }
  }
  state.smallNightStep = 'done';
  state.smallActed = {};
  state.votes = {};
  state.exileTarget = null;
  state.currentSpeakerId = null;
  state.speechQueue = [];
  const secs = clampSmallDiscussSeconds(state.config?.smallDiscussSeconds);
  pushSystemLog(state, `天亮了！自由討論 ${secs} 秒，時間到或主持人結束討論後同時投票。`);
  enter(state, 'SMALL_DISCUSS');
}

function isOtherSeatedPlayer(state: RoomState, actorId: string, targetId: unknown): targetId is string {
  if (typeof targetId !== 'string' || targetId === actorId) return false;
  const seat = findSeatByPlayerId(state, targetId);
  return !!seat && seat.alive === true;
}

function isValidCenterIndex(state: RoomState, idx: unknown): idx is number {
  return typeof idx === 'number' && Number.isInteger(idx) && idx >= 0 && idx < state.centerCards.length;
}

/**
 * 輕量夜間行動結算。驗證不過一律原樣回傳（不標記已行動，可重送）：
 * 只有該步驟初始角色本人、每人每步一次、目標為他人／合法中央索引。
 * 效果只寫本人 smallNightInfo，不進 system_log。
 */
function handleSmallNightAction(
  state: RoomState,
  event: Extract<GameEvent, { type: 'SMALL_NIGHT_ACTION' }>,
): void {
  if (state.phase !== 'SMALL_NIGHT' || state.config?.mode !== 'small') return;
  const actor = findSeatByPlayerId(state, event.actorId);
  if (!actor || actor.alive !== true) return;
  if (state.smallActed[event.actorId] === true) return;
  const stepRole = smallStepRole(state.smallNightStep);
  if (!stepRole || state.smallInitialRoles[event.actorId] !== stepRole) return;

  const step = state.smallNightStep;
  const action = event.action;
  const wolvesInPlay = seatedPlayers(state)
    .filter((s) => state.smallInitialRoles[s.playerId!] === 'werewolf').length;

  if (action === 'skip') {
    // 雙狼的 skip 是「確認互認資訊」；其餘角色的 skip 是放棄本步行動。
    if (step === 'seer') pushSmallInfo(state, event.actorId, '你選擇不查看任何牌。');
    if (step === 'robber') pushSmallInfo(state, event.actorId, '你選擇不交換牌。');
    if (step === 'troublemaker') pushSmallInfo(state, event.actorId, '你選擇不交換任何人的牌。');
  } else if (step === 'wolf' && action === 'wolf_peek_center') {
    // 只有獨狼可看中央牌（雙狼已互認，不再看牌）。
    if (wolvesInPlay !== 1 || !isValidCenterIndex(state, event.centerIndex)) return;
    pushSmallInfo(
      state, event.actorId,
      `中央牌第 ${event.centerIndex + 1} 張是「${roleNameOf(state.centerCards[event.centerIndex]!)}」。`,
    );
  } else if (step === 'seer' && action === 'seer_peek_player') {
    if (!isOtherSeatedPlayer(state, event.actorId, event.targetId)) return;
    const target = findSeatByPlayerId(state, event.targetId)!;
    pushSmallInfo(
      state, event.actorId,
      `你查看了 ${smallSeatLabel(state, event.targetId)} 的牌，是「${roleNameOf(target.role!)}」。`,
    );
  } else if (step === 'seer' && action === 'seer_peek_center') {
    const idxs = event.centerIndexes;
    if (!Array.isArray(idxs) || idxs.length !== 2) return;
    if (!idxs.every((i) => isValidCenterIndex(state, i)) || idxs[0] === idxs[1]) return;
    const [a, b] = idxs as [number, number];
    pushSmallInfo(
      state, event.actorId,
      `你查看了中央牌第 ${a + 1} 張「${roleNameOf(state.centerCards[a]!)}」與第 ${b + 1} 張「${roleNameOf(state.centerCards[b]!)}」。`,
    );
  } else if (step === 'robber' && action === 'robber_swap') {
    if (!isOtherSeatedPlayer(state, event.actorId, event.targetId)) return;
    const target = findSeatByPlayerId(state, event.targetId)!;
    const tmp = actor.role;
    actor.role = target.role;
    target.role = tmp;
    pushSmallInfo(
      state, event.actorId,
      `你與 ${smallSeatLabel(state, event.targetId)} 交換了牌，你的新牌是「${roleNameOf(actor.role!)}」。`,
    );
  } else if (step === 'troublemaker' && action === 'troublemaker_swap') {
    const ids = event.targetIds;
    if (!Array.isArray(ids) || ids.length !== 2 || ids[0] === ids[1]) return;
    if (!ids.every((id) => isOtherSeatedPlayer(state, event.actorId, id))) return;
    const [a, b] = ids as [string, string];
    const seatA = findSeatByPlayerId(state, a)!;
    const seatB = findSeatByPlayerId(state, b)!;
    const tmp = seatA.role;
    seatA.role = seatB.role;
    seatB.role = tmp;
    pushSmallInfo(
      state, event.actorId,
      `你交換了 ${smallSeatLabel(state, a)} 與 ${smallSeatLabel(state, b)} 的牌，你不知道他們的新牌。`,
    );
  } else {
    return; // 步驟與行動不相符
  }

  state.smallActed[event.actorId] = true;
  if (smallNightActors(state).every((pid) => state.smallActed[pid] === true)) {
    advanceSmallNight(state);
  }
}

/**
 * 輕量模式投票結算（同時投票、可棄票）：
 * - 得票最高者全數出局（平票一起出局）；
 * - 無人得票（全棄票）或全員各得恰好 1 票 → 無人出局。
 * 勝負依最終牌面：有狼出局→好人勝；無狼出局且場上有狼存活→狼勝；
 * 場上無狼且無人出局→好人勝（和平村）；場上無狼卻有人出局→平手。
 */
function resolveSmallVote(state: RoomState): void {
  const alive = livingPlayers(state);
  for (const s of alive) if (!(s.playerId! in state.votes)) state.votes[s.playerId!] = null;

  const tally = new Map<string, number>();
  for (const s of alive) {
    const target = state.votes[s.playerId!];
    if (!target) continue;
    const targetSeat = findSeatByPlayerId(state, target);
    if (!targetSeat || targetSeat.alive !== true) continue;
    tally.set(target, (tally.get(target) ?? 0) + 1);
  }
  state.votes = {};

  const max = Math.max(0, ...tally.values());
  const everyoneOneVote = alive.length > 0
    && tally.size === alive.length
    && [...tally.values()].every((n) => n === 1);
  const out: string[] = max === 0 || everyoneOneVote
    ? []
    : [...tally.entries()].filter(([, n]) => n === max).map(([pid]) => pid);

  for (const pid of out) {
    const seat = findSeatByPlayerId(state, pid);
    if (seat) seat.alive = false;
  }
  state.exileTarget = out.length === 1 ? out[0]! : null;

  const seated = seatedPlayers(state);
  const wolvesInPlay = seated.filter((s) => s.role === 'werewolf');
  const wolfOut = out.some((pid) => findSeatByPlayerId(state, pid)?.role === 'werewolf');
  const wolfAlive = wolvesInPlay.some((s) => s.alive === true);

  let winner: Winner;
  let line: string;
  if (wolfOut) {
    winner = 'good';
    line = '好人陣營獲勝！有狼人被投出局。';
  } else if (wolfAlive) {
    winner = 'wolf';
    line = out.length === 0
      ? '狼陣營獲勝！沒有狼人被投出局。'
      : '狼陣營獲勝！被投出局的不是狼人。';
  } else if (out.length === 0) {
    winner = 'good';
    line = '好人陣營獲勝！場上沒有狼人，也沒有人被投出局，和平村成立。';
  } else {
    winner = 'draw';
    line = '和平村破裂：場上沒有狼人，卻有人被投出局，無人獲勝。';
  }
  state.winner = winner;
  state.revealedRoles = rolesOfAll(state);

  const outText = out.length > 0
    ? `投票結果：${out.map((pid) => smallSeatLabel(state, pid)).join('、')} 出局。`
    : `投票結果：無人出局${max === 0 ? '（全員棄票）' : '（全員各得 1 票）'}。`;
  const centerText = state.centerCards.map((r) => roleNameOf(r)).join('、');
  pushSystemLog(state, `${outText}遊戲結束：${line}中央牌是：${centerText}。所有人最終身分已公開。`);
  enter(state, 'GAME_OVER');
}

/**
 * 勝負判定：每次有人出局後立刻呼叫。
 * v3 新規則（docs/phase3-rules.md 第 8 節）：
 *  - 狼全死 → 好人勝；
 *  - 所有「非狼」玩家皆死 → 狼勝；
 *  - 其餘平手未結束。
 * third（丘比特）歸入好人陣營計數。slaughter_side / slaughter_all 不再區分，
 * 也不再假設一定有村民／神職（第 9 項已放寬開局陣營規則）。
 * V20 追加：派對模式存活恰 2 人、1 狼＋1 神職（camp==='god'；村民與丘比特不算）
 * 直接判狼勝，否則 1:1 永遠平票僵局。1 狼＋1 村民不擴大判勝，維持原規則。
 * 連鎖未結算完時延後這條新判定：獵人／狼王開槍待處理（hunterPending）或
 * 遺言佇列未完，先回 null 讓連鎖跑完（開槍後進 CHECK_WIN 再判）；
 * 情侶／魅惑殉情是 markDead 內同步結算，checkWin 被呼叫時已完成。
 * 既有「狼全滅／非狼全滅」維持立刻判定，不受延後影響。
 */
export function checkWin(state: RoomState): 'wolf' | 'good' | null {
  if (!state.started || state.phase === 'GAME_OVER') return state.winner === 'draw' ? null : state.winner;
  // V20 輕量模式：勝負只在「同時投票結算」時依最終牌面判定（resolveSmallVote），
  // 夜間交換／討論期間不得用一般規則提前判勝。
  if (state.config?.mode === 'small') return state.winner === 'draw' ? null : state.winner;
  const alive = livingPlayers(state);
  const wolves = alive.filter((s) => campOf(s.role!) === 'wolf').length;
  const good = alive.filter((s) => campOf(s.role!) !== 'wolf').length;
  if (wolves === 0) return 'good';
  if (good === 0) return 'wolf';
  if (
    alive.length === 2 && wolves === 1
    && alive.some((x) => campOf(x.role!) === 'god')
    && !state.hunterPending && state.lastWordsQueue.length === 0
  ) {
    return 'wolf';
  }
  return null;
}

/** 該角色是否具備「死後開槍」資格（獵人／狼王；遭毒／殉情／自爆不可）。 */
function canShootOnDeath(role: RoleId | null, cause: DeathCause): boolean {
  if (role !== 'hunter' && role !== 'wolf_king') return false;
  return cause === 'wolf' || cause === 'exile' || cause === 'hunter' || cause === 'duel';
}

/** 查驗結果：隱狼顯示好人（伺服端特例，見 docs/phase2-rules.md）。 */
export function checkCampOf(role: RoleId): CheckResult {
  if (role === 'hidden_wolf') return 'good';
  return campOf(role) === 'wolf' ? 'wolf' : 'good';
}

/**
 * 進入新 phase：只改 phase 與 phaseToken，不寫 system_log。
 * 規則 2.3：「進入階段…」等流程雜訊一律不進 system_log，改由前端依 state.phase 顯示標題。
 */
function enter(state: RoomState, phase: Phase): void {
  state.phase = phase;
  state.phaseToken += 1;
}

function phaseLabel(p: Phase): string {
  const map: Record<Phase, string> = {
    WAITING: '等待大廳', NIGHT_JAIL: '夜晚結算中', NIGHT_GUARD: '夜晚結算中',
    NIGHT_WOLF: '夜晚結算中', NIGHT_WITCH: '夜晚結算中', NIGHT_SEER: '夜晚結算中',
    DAWN: '天亮', SHERIFF_ELECTION: '白天', DAY_SPEECH: '白天・輪麥發言',
    DAY_VOTE: '白天・投票', EXILE_PK: '平票 PK', LAST_WORDS: '遺言',
    HUNTER_SHOOT: '結算', CHECK_WIN: '勝負判定', GAME_OVER: '遊戲結束',
    SMALL_NIGHT: '夜晚結算中', SMALL_DISCUSS: '白天・自由討論',
  };
  return map[p];
}

/**
 * 標記死亡並處理連鎖效果。
 * - 殉情：情侶另一方連帶死亡（cause='lover'，不再開槍、不再連鎖避免無限迴圈）。
 * - 狼美人魅惑：狼美人出局時被魅惑者殉情。
 * - 開槍資格：獵人／狼王且非毒／殉情／自爆 → 加入 hunterPending。
 * - 每次死亡後立刻更新 winner（checkWin）。
 * v3：system_log 不公開角色名、技能名、技能發起者，也不公開情侶／魅惑來源關聯。
 */
function markDead(state: RoomState, playerId: string, cause: DeathCause, allowChain = true): string[] {
  const seat = findSeatByPlayerId(state, playerId);
  if (!seat || seat.alive !== true) return [];
  seat.alive = false;
  // 中性死訊：只說「誰出局」，不說因何角色／技能而死（避免推斷身分）。
  pushSystemLog(state, `${seat.nickname ?? playerId} 出局。`);
  const extraDeaths: string[] = [];

  // 開槍資格（內部判定仍依死因）；殉情者與自爆者不開槍。公開日誌改用中性「有位玩家可發動技能」。
  if (canShootOnDeath(seat.role, cause) && !state.hunterPending) {
    state.hunterPending = playerId;
    pushSystemLog(state, '有位玩家可發動技能。');
  }

  if (allowChain) {
    // 情侶殉情：不公開「情侶」關係與來源。
    if (state.lovers) {
      const [a, b] = state.lovers;
      const other = playerId === a ? b : playerId === b ? a : null;
      if (other && findSeatByPlayerId(state, other)?.alive === true) {
        pushSystemLog(state, '一位玩家出局，另一位玩家隨之出局。');
        extraDeaths.push(other);
        markDead(state, other, 'lover', false); // 說明書明定殉情不再連鎖
      }
    }
    // 狼美人魅惑殉情：不公開魅惑者／被魅惑者關聯；出局後清除標記避免下一輪誤觸發。
    if (seat.role === 'wolf_beauty' && state.nightActions.beautyCharmTarget) {
      const charmed = state.nightActions.beautyCharmTarget;
      state.nightActions.beautyCharmTarget = null;
      if (findSeatByPlayerId(state, charmed)?.alive === true) {
        pushSystemLog(state, '一位玩家出局，另一位玩家隨之出局。');
        extraDeaths.push(charmed);
        markDead(state, charmed, 'lover', false);
      }
    }
  }

  const w = checkWin(state);
  if (w) state.winner = w;
  return extraDeaths;
}

/**
 * 開局時清空大廳聊天訊息（規則第 7 節）：lobby_chat 不帶進對局，回到 WAITING 亦清空重來。
 * 其餘頻道（system_log / public_speech / dead_chat / ghost_chat）原樣保留。
 */
function clearLobbyChat(state: RoomState): void {
  state.messages = state.messages.filter((m) => m.channel !== 'lobby_chat');
}

/** V4：開新局／回大廳時清空所有聊天紀錄（不把上一局的對話帶進下一局）。 */
function clearAllChat(state: RoomState): void {
  state.messages = [];
}

/**
 * 產生本局公開的角色配置（規則第 1 節）：
 * 用 state.config.roles 中 count>0 的 ROLE_BY_ID[roleId].name 組成 {roleId,name,count}[]，
 * 只公開「板子組成」，不含任何 playerId → role 對應。
 */
function buildPublicRoleConfig(state: RoomState): void {
  const cfg = state.config;
  state.publicRoleConfig = cfg
    ? cfg.roles
        .filter((r) => r.count > 0)
        .map((r) => ({
          roleId: r.roleId,
          name: ROLE_BY_ID[r.roleId]?.name ?? String(r.roleId),
          count: r.count,
        }))
    : [];
}

/** DAWN 結算：狼刀（獄卒免疫）→ 女巫 → 守救衝突 → 預言家結果 → 死亡 → 開槍判定 → 遺言佇列 → 熊咆哮 → 烏鴉詛咒。 */
function resolveDawn(state: RoomState): void {
  const na = state.nightActions;
  const killed: string[] = [];

  // 狼刀 + 守衛 + 女巫解藥。
  // v3 獄卒：被關押者當夜免疫狼刀（狼刀目標若為被關押者 → 整段視為無效刀，不死）。
  // 女巫毒藥不受此防禦影響（poisonedVictims 於下方另行結算，仍可毒死被關押者）。
  const jailed = na.jailTarget;
  if (na.wolfTarget && na.wolfTarget !== jailed) {
    const guarded = na.guardTarget === na.wolfTarget;
    const saved = na.witchSaveTarget === na.wolfTarget && na.witchSaveUsed;
    let dies = true;
    if (guarded && saved) {
      dies = state.config?.guardWitchConflict === 'live' ? false : true; // 預設同守同救則死
    } else if (guarded || saved) {
      dies = false;
    }
    if (dies && !killed.includes(na.wolfTarget)) killed.push(na.wolfTarget);
    if (guarded && saved && dies) pushSystemLog(state, '同守同救衝突：依設定該玩家仍死亡。');
  }
  // 女巫毒藥（獄卒防禦僅擋狼刀，不擋毒）。
  for (const v of na.poisonedVictims) {
    if (!killed.includes(v) && findSeatByPlayerId(state, v)?.alive === true) killed.push(v);
  }

  const lastWordsSet = new Set<string>();
  for (const pid of killed) {
    const wasPoisoned = na.poisonedVictims.includes(pid);
    // markDead 統一處理開槍資格、情侶／魅惑殉情、勝負更新。
    const chain = markDead(state, pid, wasPoisoned ? 'poison' : 'wolf');
    lastWordsSet.add(pid);
    for (const c of chain) lastWordsSet.add(c);
  }

  // 天亮死訊含殉情連鎖死者，與遺言名單一致（舊版只列直接死者）。
  const allKilled = [...lastWordsSet];
  state.killedTonight = allKilled;
  // 遺言佇列：本夜所有死者（含殉情者）皆可留遺言；自爆另走「無遺言」路徑。
  state.lastWordsQueue = allKilled;
  // 天亮死訊：全體可見的狀態變化，保留（規則 2.3）。不含角色名。
  pushSystemLog(state, allKilled.length
    ? `天亮了，昨夜出局者：${allKilled.map((p) => nicknameOf(state, p)).join('、')}。`
    : '天亮了，昨夜是平安夜。');

  // 熊咆哮：公開宣布「熊咆哮／沒咆哮」但不指明是誰、不透露熊身分（既有設計保留）。
  const bear = state.seats.find((s) => s.playerId && s.alive === true && s.role === 'bear');
  if (bear) {
    // 左右存活鄰居：以存活者環狀序列取最近者（人數 <10 或鄰座已死時，
    // 舊寫法用固定座位號環繞會判到空位/死者，漏咆哮）。
    const ring = livingPlayers(state).slice().sort((a, b) => a.index - b.index);
    const bi = ring.findIndex((s) => s.playerId === bear.playerId);
    const neighbors = ring.length > 2 && bi >= 0
      ? [ring[(bi - 1 + ring.length) % ring.length]!, ring[(bi + 1) % ring.length]!]
      : ring.filter((s) => s.playerId !== bear.playerId);
    const roar = neighbors.some((s) => campOf(s.role!) === 'wolf');
    pushSystemLog(state, roar ? '熊咆哮了：熊的左右鄰居中有狼！' : '熊沒有咆哮。');
  }

  // 烏鴉詛咒 → 本輪投票對被詛咒者 +1 票（公開結果，但不寫「烏鴉」等詛咒來源）。
  // 被詛咒者當夜已死就不再公告（投不到他，加票無意義）。
  state.crowCurseForVote = na.crowTarget
    && findSeatByPlayerId(state, na.crowTarget)?.alive === true ? na.crowTarget : null;
  if (state.crowCurseForVote) {
    pushSystemLog(state, `本輪投票中 ${nicknameOf(state, na.crowTarget) ?? na.crowTarget} 若被投，得票額外加 1。`);
  }

  // 預言家查驗結果本來就只給本人（projectStateFor 裁剪）；依規則 2.2 完全不寫 system_log。
  // 保留變數迭代僅為向後相容與避免未使用警告，純函式不產生任何副作用。
  for (const result of Object.values(na.seerResults)) void result;
}

function setupSpeech(state: RoomState): void {
  state.dayPhaseDoneThisRound = true; // 本輪已進入白天發言（供 CHECK_WIN 判斷）
  // 禁言：本輪被指定者跳過發言（伺服端權威，不靠前端）。不公開禁言來源（技能名／發起者）。
  // 被禁言者夜間已死就不再公告禁言。
  state.silencedThisDay = state.silencedNextDay
    && findSeatByPlayerId(state, state.silencedNextDay)?.alive === true
    ? state.silencedNextDay : null;
  state.silencedNextDay = null;
  const alive = livingPlayers(state).filter((s) => s.playerId !== state.silencedThisDay);
  state.speechQueue = alive.map((s) => s.playerId!);
  state.speakerIndex = 0;
  state.currentSpeakerId = state.speechQueue[0] ?? null;
  if (state.silencedThisDay) {
    pushSystemLog(state, `${nicknameOf(state, state.silencedThisDay) ?? state.silencedThisDay} 本輪遭禁言，跳過發言。`);
  }
  // 「開始輪麥發言」為流程雜訊，依規則 2.3 不進 system_log。
}

/**
 * 計票（伺服端權威）：
 * - 投票村民 2 票；白痴翻牌後 0 票；其餘 1 票。
 * - 被詛咒者若被投，其「得票」額外 +1（加在該目標身上一次，不是每票都加）。
 * candidates 為 PK 候選人時，只計投給候選人的票。
 */
function tallyVotes(state: RoomState, candidates: string[] | null): { top: string[]; max: number } {
  const tally = new Map<string, number>();
  for (const [voter, target] of Object.entries(state.votes)) {
    if (!target) continue;
    if (candidates && !candidates.includes(target)) continue;
    const seat = findSeatByPlayerId(state, voter);
    if (!seat || seat.alive !== true) continue;
    // DH：目標已出局／不存在的票不計（投票後目標被技能帶走等殘留票防禦）。
    const targetSeat = findSeatByPlayerId(state, target);
    if (!targetSeat || targetSeat.alive !== true) continue;
    if (state.idiotRevealed[voter]) continue; // 白痴翻牌後失去投票權
    const weight = seat.role === 'vote_villager' ? 2 : 1;
    tally.set(target, (tally.get(target) ?? 0) + weight);
  }
  // 詛咒加票：被詛咒者被投時得票 +1（僅當有人投他才加，避免 0 票也變 1 票）。
  if (state.crowCurseForVote && tally.has(state.crowCurseForVote)) {
    tally.set(state.crowCurseForVote, tally.get(state.crowCurseForVote)! + 1);
  }
  let max = 0;
  for (const n of tally.values()) max = Math.max(max, n);
  const top = max > 0 ? [...tally.entries()].filter(([, n]) => n === max).map(([t]) => t) : [];
  return { top, max };
}

function beginLastWords(state: RoomState): void {
  if (!state.lastWordsQueue.length) {
    // 無遺言：直接進開槍或勝負判定。DH：清持麥者，避免殘留 speaker
    // 在開槍／勝負階段被 end_speech 誤用跳階段（前端也誤顯示發言中）。
    state.currentSpeakerId = null;
    enter(state, state.hunterPending ? 'HUNTER_SHOOT' : 'CHECK_WIN');
    return;
  }
  state.currentSpeakerId = state.lastWordsQueue[0] ?? null;
  state.phaseToken += 1; // 換下一位遺言者也要讓舊 timer 失效
  enter(state, 'LAST_WORDS');
}

/**
 * 放逐結算（VOTE_TIMEOUT / PK_TIMEOUT 共用）：
 * - 白痴第一次被放逐 → 翻牌免死、失去投票權、不進遺言，直接進 CHECK_WIN。
 * - 其餘角色 → markDead 統一處理開槍／殉情／勝負，死者進遺言佇列。
 * v3：翻牌訊息不公開角色名（規則 2.2）。
 */
function resolveExile(state: RoomState, exiled: string, votes: number): void {
  const exiledSeat = findSeatByPlayerId(state, exiled);
  // 防禦：目標不存在或已出局 → 視同無人放逐，避免「死者被放逐」卡住遺言。
  if (!exiledSeat || exiledSeat.alive !== true) {
    state.exileTarget = null;
    pushSystemLog(state, '本輪無人可被放逐。');
    enter(state, 'CHECK_WIN');
    return;
  }
  state.exileTarget = exiled;
  pushSystemLog(state, `${nicknameOf(state, exiled)} 以 ${votes} 票遭放逐。`);
  const role = findSeatByPlayerId(state, exiled)?.role;
  if (role === 'idiot' && !state.idiotRevealed[exiled]) {
    state.idiotRevealed[exiled] = true;
    pushSystemLog(state, '被放逐者免死，但失去投票權。');
    enter(state, 'CHECK_WIN');
    return;
  }
  const chain = markDead(state, exiled, 'exile');
  const dead = [exiled, ...chain];
  state.lastWordsQueue = dead;
  state.currentSpeakerId = dead[0] ?? null;
  enter(state, 'LAST_WORDS');
}

/**
 * V3 高階玩法：靈魂互換。
 *
 * 規則裁決（docs/phase3-v3-rules.md 第 10 節，逐條對應使用者需求）：
 *  1. 只有「存活玩家」參與重抽；已出局者的角色凍結（他們是用舊角色打完的，
 *     事後改寫會讓 GAME_OVER 的身分公開與實際經歷不符）。
 *  2. 角色多重集合完全不變（只是重新分配）→ 狼／好人存活數量不變，
 *     因此不可能因為一次互換就瞬間分出勝負或出現 0 狼的殘局。
 *  3. 「跟人不跟角色」：由其他玩家能力造成的效果留在原玩家身上
 *     （情侶 lovers、魅惑 beautyCharmTarget、翻牌 idiotRevealed、禁言 silencedNextDay／
 *     silencedThisDay、幽靈私聊 ghostPair、替補標記 substituteId、投票加票 crowCurseForVote）。
 *     這些欄位本來就以 playerId 為 key，這裡刻意「不搬」。
 *  4. 「跟角色不跟人」：角色自身資源與一次性技能紀錄跟著角色走
 *     （seerHistory、detectiveUsed、knightDuelUsed、elderSilenceUsed、ghostUsed）。
 *     以「同一角色的新舊持有者」配對搬移；重複角色（例如 2 個預言家）依座位順序配對。
 *     女巫藥水（witchSaveUsed／witchPoisonUsed）、守衛／獄卒的上一夜目標、
 *     白狼王自爆旗標本來就是全域單值，天然跟著角色，不需要搬。
 *
 * 一局最多發動一次（由 startNewRound 以 soulSwapCount === 0 把關）。
 */
export function applySoulSwap(state: RoomState): boolean {
  const living = livingPlayers(state);
  if (living.length < 2) return false;
  if (living.some((s) => s.role === null)) return false;
  // 防呆：一局只允許一次；重複呼叫直接拒絕，避免任何呼叫端繞過 startNewRound 的檢查。
  if (state.soulSwapCount > 0) return false;

  const oldRoles = living.map((s) => s.role as RoleId);

  // 洗牌並盡量讓每個人都換到不同角色。有重複角色時（例如 2 個村民＋1 狼）
  // 「人人換」在數學上不可能，因此改成「保留變動人數最多的一次」，
  // 避免重試 200 次後反而拿到變動更少的結果。
  let best = oldRoles.slice();
  let bestChanged = -1;
  for (let attempt = 0; attempt < 200; attempt += 1) {
    const cand = shuffleCopy(oldRoles);
    let changed = 0;
    for (let i = 0; i < cand.length; i += 1) if (cand[i] !== oldRoles[i]) changed += 1;
    if (changed > bestChanged) {
      bestChanged = changed;
      best = cand;
    }
    if (changed === oldRoles.length) break;
  }

  // 同角色新舊持有者配對（依座位順序），用於搬移「跟角色」的資源。
  const pairMap = new Map<string, string>(); // 舊持有者 playerId → 同角色的新持有者 playerId
  const roleSet = new Set<RoleId>(oldRoles);
  for (const role of roleSet) {
    const oldHolders = living.filter((_, i) => oldRoles[i] === role).map((s) => s.playerId as string);
    const newHolders = living.filter((_, i) => best[i] === role).map((s) => s.playerId as string);
    for (let i = 0; i < oldHolders.length; i += 1) {
      const from = oldHolders[i]!;
      const to = newHolders[i]!;
      if (from !== to) pairMap.set(from, to);
    }
  }

  // 實際換角色（能力／陣營由 role 決定，投影時自動跟著改變）。
  living.forEach((seat, i) => {
    seat.role = best[i]!;
  });

  const move = <T>(rec: Record<string, T>): Record<string, T> => {
    const out: Record<string, T> = {};
    for (const [k, v] of Object.entries(rec)) out[pairMap.get(k) ?? k] = v;
    return out;
  };
  state.seerHistory = move(state.seerHistory);
  state.detectiveUsed = move(state.detectiveUsed);
  state.knightDuelUsed = move(state.knightDuelUsed);
  state.elderSilenceUsed = move(state.elderSilenceUsed);
  state.ghostUsed = move(state.ghostUsed);
  // 當夜暫存（正常情況下已由 clearNightForNewRound 清空）防禦性搬移，
  // 避免日後調整呼叫順序時把查驗結果留在舊玩家身上。
  state.nightActions.seerResults = move(state.nightActions.seerResults);
  state.nightActions.detectiveResults = move(state.nightActions.detectiveResults);

  state.soulSwapCount += 1;
  // 公開訊息：只說「發生了互換」，不含任何角色、陣營、誰換到什麼（資訊洩漏紅線）。
  pushSystemLog(state, '「靈魂互換」發動：所有存活玩家的角色已重新分配，能力與陣營隨之改變。');
  return true;
}

/** 洗牌副本（Fisher-Yates，crypto.randomInt 避免可預測）。 */
function shuffleCopy<T>(arr: readonly T[]): T[] {
  const out = arr.slice();
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = crypto.randomInt(0, i + 1);
    const tmp = out[i]!;
    out[i] = out[j]!;
    out[j] = tmp;
  }
  return out;
}

/**
 * 測試用注入點：覆寫抽取判定（參數為本次使用的機率百分比，回傳是否觸發）。
 * 正式執行時恆為 null，行為只由 crypto.randomInt 決定。單元測試用它驗證
 * 「每晚都抽、機率 50→55→60…」與「一局只抽到中為止」。
 */
let soulSwapRngOverride: ((pct: number) => boolean) | null = null;
export function setSoulSwapRngForTest(fn: ((pct: number) => boolean) | null): void {
  soulSwapRngOverride = fn;
}

/**
 * 本次抽取是否觸發。pct 為 1..100 的整數百分比。
 * SOUL_SWAP_ROLL 僅供自動測試強制結果（'always' / 'never'），正式環境請勿設定。
 */
export function soulSwapRollSucceeds(pct: number): boolean {
  if (soulSwapRngOverride) return soulSwapRngOverride(pct);
  const force = process.env.SOUL_SWAP_ROLL;
  if (force === 'always') return true;
  if (force === 'never') return false;
  return crypto.randomInt(0, 100) < pct;
}

function startNewRound(state: RoomState): void {
  state.round += 1;
  state.votes = {};
  state.pkCandidates = [];
  state.exileTarget = null;
  state.killedTonight = [];
  state.lastWordsQueue = [];
  state.hunterPending = null;
  state.speechQueue = [];
  state.speakerIndex = 0;
  state.currentSpeakerId = null;
  state.crowCurseForVote = null; // 詛咒只影響當輪投票
  state.silencedThisDay = null; // 入夜後不再顯示昨天的禁言
  state.dayPhaseDoneThisRound = false; // 新的一輪尚未進入白天
  clearNightForNewRound(state); // 保留 lastGuardTarget / lastJailTarget 與女巫已用藥標記／魅惑目標
  // V3 靈魂互換：從「第 1 天結束進入第 2 夜前」開始，每晚入夜前抽一次，
  // 第 1 次 50%、之後每次 +5%、上限 100%（shared/constants.ts soulSwapChancePct）。
  // **一局只會發動一次**：成功互換後 soulSwapCount 變 1，之後的夜晚不再抽取。
  // 必須放在 clearNightForNewRound 之後：當夜暫存已清空，不會把上一夜的查驗結果
  // 搬到新角色身上。
  if (state.config?.soulSwap && state.round >= 2 && state.soulSwapCount === 0) {
    const pct = soulSwapChancePct(state.round - 1); // 第 r 夜 = 第 r-1 次抽取
    if (soulSwapRollSucceeds(pct)) applySoulSwap(state);
  }
  // 新輪開始屬流程雜訊，依規則 2.3 不進 system_log。
  enter(state, 'NIGHT_JAIL');
}

export function transition(state: RoomState, event: GameEvent): RoomState {
  switch (event.type) {
    case 'START_GAME': {
      if (state.phase !== 'WAITING') return state;
      state.config = cloneConfig(state.configDraft);
      // DH 警長防禦：警長競選未開放，開局快照一律強制關閉並清 sheriffId，
      // 不只靠 set_config／canStartGame（configDraft 被其他路徑改動也擋得住）。
      if (state.config) state.config.sheriffEnabled = false;
      state.sheriffId = null;
      state.started = true;
      state.dayPhaseDoneThisRound = false;
      state.soulSwapCount = 0; // V3 靈魂互換：新的一局重新計次
      clearSmallState(state); // V20：輕量模式欄位歸零（派對模式恆為空值）
      if (state.config) {
        state.config.smallDiscussSeconds = clampSmallDiscussSeconds(state.config.smallDiscussSeconds);
      }
      state.winner = null;
      state.revealedRoles = null;
      state.seerHistory = {}; // 新的一局：清空上一局查驗歷史
      // 第二階段：新局重置所有角色專屬狀態。
      state.lovers = null;
      state.idiotRevealed = {};
      state.elderSilenceUsed = {};
      state.silencedNextDay = null;
      state.silencedThisDay = null;
      state.crowCurseForVote = null;
      state.knightDuelUsed = {};
      state.detectiveUsed = {};
      state.whiteWolfExploded = false;
      state.substituteId = null; // 開局後清除等待大廳的替補標記
      // 第三階段：明確重設 v3 狀態，避免沿用上一局。
      state.nightActions = emptyNightActions(); // 連 jailTarget / lastJailTarget 一起歸零
      state.nightSubmitted = {};
      state.ghostUsed = {};
      state.ghostPair = null;
      state.ghostChatOpen = false;
      clearAllChat(state); // V4：開局清空所有聊天（含上一局的發言／死者頻道）
      buildPublicRoleConfig(state); // 規則第 1 節：公開本局具體角色配置
      state.round = 1;
      state.votes = {};
      state.pkCandidates = [];
      state.lastWordsQueue = [];
      state.hunterPending = null;
      // V20 輕量模式（One Night 式）：發牌＋3 張中央牌，進一夜依序行動。
      if (state.config?.mode === 'small') {
        const n = seatedPlayers(state).length;
        dealSmallRoles(state);
        // 牌組組成是公開資訊（固定組成）；誰拿到什麼、中央放什麼不公開。
        const counts = new Map<RoleId, number>();
        for (const r of smallDeckFor(n)) counts.set(r, (counts.get(r) ?? 0) + 1);
        state.publicRoleConfig = [...counts.entries()].map(([roleId, count]) => ({
          roleId, name: roleNameOf(roleId), count,
        }));
        state.round = 1;
        state.speechQueue = [];
        state.speakerIndex = 0;
        state.currentSpeakerId = null;
        pushSystemLog(
          state,
          `輕量模式開始！共 ${n} 人，牌組 ${n + 3} 張（含 3 張中央牌）。夜晚依序行動，天亮後自由討論再同時投票。`,
        );
        if (state.config?.smallTopic) pushSystemLog(state, `討論題目：${state.config.smallTopic}`);
        startSmallNight(state);
        return state;
      }
      dealRoles(state);
      // 開局訊息不含角色（規則 2.2 可保留）；不寫流程雜訊。
      pushSystemLog(state, `遊戲開始！共 ${seatedPlayers(state).length} 人，角色已由伺服端洗牌發牌。配置已凍結。`);
      enter(state, 'NIGHT_JAIL'); // 規則第 5 節：第一個夜相位為 NIGHT_JAIL
      return state;
    }

    case 'NIGHT_ACTION': {
      if (!state.started) return state;
      // V46 安全稽核：純函式層第二道防線——只在夜間階段、且 event.role
      // 必須與座位實際角色一致，偽造 role（如村民冒充狼人刀人）直接忽略。
      if (!state.phase.startsWith('NIGHT_')) return state;
      // V4 修正：已出局玩家不得執行夜間技能（入口層已擋，這裡是純函式層的第二道防線）。
      const actorSeat = findSeatByPlayerId(state, event.actorId);
      if (!actorSeat || actorSeat.alive !== true) return state;
      if (actorSeat.role !== event.role) return state;
      // DG：角色必須對應目前夜間步驟。入口層雖已驗，AI／內部呼叫直接走
      // transition，若只驗「是夜晚」守衛可在狼人步守人、女巫可在刀口未定前
      // 先下毒、狼可在獄卒步先刀，全部繞過夜晚順序。錯誤步驟不標記已提交，
      // 輪到正確步驟仍可行動。
      if (!roleCanAct(state.phase, event.role, state)) return state;
      // 同一夜只能提交一次（防止女巫同夜先解毒再下毒；跨夜兩瓶藥仍可各自使用）。
      if (state.nightSubmitted[event.actorId] === true) return state;
      const na = state.nightActions;
      // v3 獄卒：被關押者當夜所有夜間技能靜默忽略（純函式層的冪等保險）。
      // entry 層已攔截並仍標記 nightSubmitted，故不影響 allActionsSubmitted。
      const jailed = na.jailTarget;
      const isJailed = jailed !== null && event.actorId === jailed;
      // 女巫意圖以暫存標記傳給 handler；被關押時不寫，避免 __PENDING__ 殘留。
      if (event.role === 'witch' && !isJailed) {
        if (event.action === 'save') na.witchSaveTarget = '__PENDING__';
        else if (event.action === 'poison') na.witchPoisonTarget = '__PENDING__';
      }
      if (!isJailed) {
        const handler = ROLE_HANDLERS[event.role];
        if (handler) handler(state, event.actorId, event.targetId);
      }
      // 純函式也要標記「已提交」：讓「不查驗」「空守」「空刀」等空行動也算完成。
      state.nightSubmitted[event.actorId] = true;
      return state;
    }

    case 'NIGHT_TIMEOUT': {
      // DG：逾時事件只屬於五個夜間步驟；白天／等待誤送不得跳階段或重結算天亮。
      if (!['NIGHT_JAIL', 'NIGHT_GUARD', 'NIGHT_WOLF', 'NIGHT_WITCH', 'NIGHT_SEER'].includes(state.phase)) return state;
      const next = nextPhaseAfter(state, state.phase);
      enter(state, next);
      if (next === 'DAWN') resolveDawn(state);
      if (next === 'DAY_SPEECH') setupSpeech(state);
      return state;
    }

    case 'DAWN_DONE': {
      if (state.phase !== 'DAWN') return state;
      // DAWN 為結算展示階段，天亮後若有死者進遺言，否則直接發言
      if (state.lastWordsQueue.length) {
        state.currentSpeakerId = state.lastWordsQueue[0] ?? null;
        enter(state, 'LAST_WORDS');
      } else if (state.hunterPending) {
        enter(state, 'HUNTER_SHOOT');
      } else {
        enter(state, 'DAY_SPEECH');
        setupSpeech(state);
      }
      return state;
    }

    case 'SHERIFF_DONE': {
      // DH：警長競選未開放，此事件僅在 SHERIFF_ELECTION（理論上進不去）有效；
      // 舊版任何階段送來都會跳進 DAY_SPEECH 並重排發言。
      if (state.phase !== 'SHERIFF_ELECTION') return state;
      enter(state, 'DAY_SPEECH');
      setupSpeech(state);
      return state;
    }

    case 'SPEECH_NEXT': {
      // DH：只在 DAY_SPEECH 有效。舊版在 CHECK_WIN／HUNTER_SHOOT 等階段
      // 也會推進 speakerIndex，殘留持麥者送 end_speech 可跳過開槍／勝負判定
      // 直接進 DAY_VOTE 多投一輪。遺言推進一律走 LAST_WORDS_NEXT。
      if (state.phase !== 'DAY_SPEECH') return state;
      state.speakerIndex += 1;
      if (state.speakerIndex >= state.speechQueue.length) {
        state.currentSpeakerId = null;
        state.votes = {};
        state.exileTarget = null; // 進入新一輪投票，清除上一輪放逐標記
        enter(state, 'DAY_VOTE');
      } else {
        state.currentSpeakerId = state.speechQueue[state.speakerIndex] ?? null;
        // 換人也要讓 phaseToken 遞增，否則 engine 的舊 timer token 仍相符、
        // 但 enterPhase 未被呼叫，下一位持麥者永遠等不到逾時（卡局）。
        state.phaseToken += 1;
        // V4：不再寫「換 X 發言」——前端已顯示持麥者，寫進上帝日誌只會洗版。
      }
      return state;
    }

    case 'VOTE': {
      if (state.phase !== 'DAY_VOTE') return state;
      // 投票送出後鎖定（說明書 2.6）：已投（含棄票）不可改票，伺服端把關不只靠前端。
      if (event.voterId in state.votes) return state;
      const seat = findSeatByPlayerId(state, event.voterId);
      if (!seat || seat.alive !== true) return state;
      // DH：翻牌白痴失去投票權——直接不記錄（舊版記錄後計票忽略，
      // 但 votedCount 會超過分母、AI 也會白投）。
      if (state.idiotRevealed[event.voterId]) return state;
      // 目標必須是存活玩家或棄票；投已死者視為無效票（不記錄）。
      if (event.targetId !== null) {
        const target = findSeatByPlayerId(state, event.targetId);
        if (!target || target.alive !== true) return state;
      }
      state.votes[event.voterId] = event.targetId;
      return state;
    }

    case 'VOTE_TIMEOUT': {
      if (state.phase !== 'DAY_VOTE') return state;
      // V20 輕量模式：同時投票一次、沒有 PK；最高票全數出局，依最終牌面判勝負。
      if (state.config?.mode === 'small') {
        resolveSmallVote(state);
        return state;
      }
      const aliveCount = livingPlayers(state).length;
      const voted = Object.keys(state.votes).length;
      if (voted < aliveCount) {
        // 逾時未投者視為棄票
        for (const s of livingPlayers(state)) if (!(s.playerId! in state.votes)) state.votes[s.playerId!] = null;
      }
      const { top, max } = tallyVotes(state, null);
      if (max === 0 || top.length === 0) {
        state.exileTarget = null; // 本輪無放逐，清除上一輪殘留標記
        state.votes = {}; // 結算後清票，避免 votedCount 殘留誤導前端
        pushSystemLog(state, '本輪無人獲得有效票，不放逐任何人。');
        enter(state, 'CHECK_WIN');
        return state;
      }
      if (top.length > 1) {
        state.pkCandidates = top;
        state.votes = {};
        pushSystemLog(state, `平票（${top.map((p) => nicknameOf(state, p)).join('、')}），進入 PK 再投一輪。`);
        enter(state, 'EXILE_PK');
        return state;
      }
      state.votes = {};
      resolveExile(state, top[0]!, max);
      return state;
    }

    case 'PK_VOTE': {
      if (state.phase !== 'EXILE_PK') return state;
      if (event.voterId in state.votes) return state; // PK 同樣送出鎖定
      const seat = findSeatByPlayerId(state, event.voterId);
      if (!seat || seat.alive !== true) return state;
      if (state.idiotRevealed[event.voterId]) return state; // DH：同 VOTE，翻牌白痴不記錄
      if (event.targetId !== null) {
        const target = findSeatByPlayerId(state, event.targetId);
        if (!target || target.alive !== true || !state.pkCandidates.includes(event.targetId)) return state;
      }
      state.votes[event.voterId] = event.targetId;
      return state;
    }

    case 'PK_TIMEOUT': {
      if (state.phase !== 'EXILE_PK') return state;
      const { top, max } = tallyVotes(state, state.pkCandidates);
      state.votes = {};
      if (max === 0 || top.length !== 1) {
        state.exileTarget = null; // PK 無結果，清除上一輪殘留標記
        pushSystemLog(state, 'PK 仍平票或無有效票，本輪不出人。');
        enter(state, 'CHECK_WIN');
        return state;
      }
      pushSystemLog(state, `PK 結果：${nicknameOf(state, top[0]!)} 遭放逐。`);
      resolveExile(state, top[0]!, max);
      return state;
    }

    case 'LAST_WORDS_NEXT': {
      if (state.phase !== 'LAST_WORDS') return state;
      state.lastWordsQueue.shift();
      beginLastWords(state);
      return state;
    }

    case 'HUNTER_SHOOT': {
      // 只能在開槍階段開槍：hunterPending 在遺言階段就已設定，
      // 若不擋階段，獵人可跳過遺言提前開槍並跳過白天流程。
      if (state.phase !== 'HUNTER_SHOOT') return state;
      // 偽造 shooterId（非目前待開槍者）直接忽略，不消耗開槍機會。
      if (event.shooterId && event.shooterId !== state.hunterPending) return state;
      const shooter = state.hunterPending;
      state.hunterPending = null;
      if (shooter && event.targetId) {
        const target = findSeatByPlayerId(state, event.targetId);
        if (target && target.alive === true && event.targetId !== shooter) {
          // 中性化：不公開開槍者角色名（獵人／狼王）。
          pushSystemLog(state, `${nicknameOf(state, shooter)} 開槍帶走 ${nicknameOf(state, event.targetId)}。`);
          markDead(state, event.targetId, 'hunter');
        }
      } else {
        pushSystemLog(state, '開槍者選擇不帶人。');
      }
      state.currentSpeakerId = null; // DH：不殘留持麥者
      enter(state, 'CHECK_WIN');
      return state;
    }

    case 'HUNTER_TIMEOUT': {
      if (state.phase !== 'HUNTER_SHOOT') return state;
      state.hunterPending = null;
      state.currentSpeakerId = null;
      pushSystemLog(state, '開槍逾時，視為不帶人。');
      enter(state, 'CHECK_WIN');
      return state;
    }

    case 'CHECK_WIN_DONE': {
      if (state.phase !== 'CHECK_WIN') return state;
      // 連鎖優先：獵人／狼王開槍還沒結算（例如騎士決鬥打死狼王直進 CHECK_WIN），
      // 先進 HUNTER_SHOOT，開槍／逾時後會再進 CHECK_WIN 判定，避免開槍被跳過、
      // 也讓 V20「1 狼＋1 神職」延後判定在連鎖跑完後正確觸發。
      if (state.hunterPending) {
        enter(state, 'HUNTER_SHOOT');
        return state;
      }
      const w = checkWin(state);
      if (w) state.winner = w;
      if (state.winner) {
        state.revealedRoles = rolesOfAll(state);
        pushSystemLog(state, `遊戲結束：${state.winner === 'wolf' ? '狼陣營' : '好人陣營'}獲勝！所有人身分已公開。`);
        state.currentSpeakerId = null;
        enter(state, 'GAME_OVER');
      } else if (!state.dayPhaseDoneThisRound) {
        // 夜晚死者遺言結束後回到白天：先討論、再投票，不可直接跳回夜晚。
        enter(state, 'DAY_SPEECH');
        setupSpeech(state);
      } else {
        startNewRound(state);
      }
      return state;
    }

    // ---- 第二階段角色主動技能 ----
    // index.ts 入口層已驗角色／階段／一次性；這裡再做純函式層第二道防線
    // （比照 V46 夜間行動 actor 驗證），偽造事件不得繞過入口直接結算。

    case 'KNIGHT_DUEL': {
      // 決鬥：查到狼 → 目標出局；查到好人 → 發起者自己出局。之後進勝負判定。
      // v3：不公開「騎士」「決鬥查驗結論」等字，只保留「場上發生決鬥」與「某人出局」。
      if (state.phase !== 'DAY_SPEECH') return state;
      if (state.knightDuelUsed[event.actorId]) return state;
      const knight = findSeatByPlayerId(state, event.actorId);
      const target = findSeatByPlayerId(state, event.targetId);
      if (!knight || knight.role !== 'knight' || knight.alive !== true) return state;
      if (!target || target.alive !== true || event.targetId === event.actorId) return state;
      const isWolf = campOf(target.role!) === 'wolf';
      pushSystemLog(state, '場上發生決鬥，結果如下。');
      state.knightDuelUsed[event.actorId] = true;
      // 僅寫「某人出局」，不說是狼／好人查驗結論（規則 2.2）。
      if (isWolf) {
        markDead(state, event.targetId, 'duel');
      } else {
        markDead(state, event.actorId, 'duel');
      }
      state.currentSpeakerId = null; // DH：決鬥結束當天，不殘留持麥者
      enter(state, 'CHECK_WIN');
      return state;
    }

    case 'ELDER_SILENCE': {
      // 禁言：指定一名存活玩家，下一輪 DAY_SPEECH 跳過。
      // v3：不公開「禁言長老」技能來源，只說「下輪有玩家將被跳過發言」。
      if (state.phase !== 'DAY_SPEECH') return state;
      if (state.elderSilenceUsed[event.actorId]) return state;
      const elder = findSeatByPlayerId(state, event.actorId);
      const target = findSeatByPlayerId(state, event.targetId);
      if (!elder || elder.role !== 'elder' || elder.alive !== true) return state;
      if (!target || target.alive !== true || event.targetId === event.actorId) return state;
      state.elderSilenceUsed[event.actorId] = true;
      state.silencedNextDay = event.targetId;
      pushSystemLog(state, '下輪有玩家將被跳過發言。');
      return state;
    }

    case 'WHITE_WOLF_EXPLODE': {
      // 自爆：自己與指定目標出局，立即入夜、無遺言、不開槍。
      // v3：不公開「白狼王」，只說「有玩家自爆，立即入夜」。
      // 情侶／魅惑殉情照常連鎖（說明書未給自爆例外）；cause='self_explode'
      // 與殉情 cause='lover' 本來就不產生開槍資格。
      if (state.phase !== 'DAY_SPEECH' && state.phase !== 'DAY_VOTE') return state;
      const wolf = findSeatByPlayerId(state, event.actorId);
      if (!wolf || wolf.role !== 'white_wolf_king' || wolf.alive !== true) return state;
      if (state.whiteWolfExploded) return state;
      if (event.targetId === event.actorId) return state;
      const target = event.targetId ? findSeatByPlayerId(state, event.targetId) : null;
      if (event.targetId && (!target || target.alive !== true)) return state;
      state.whiteWolfExploded = true;
      pushSystemLog(state, '有玩家自爆。');
      markDead(state, event.actorId, 'self_explode');
      if (event.targetId && target && target.alive === true) {
        markDead(state, event.targetId, 'self_explode');
      }
      if (state.winner) {
        state.revealedRoles = rolesOfAll(state);
        pushSystemLog(state, `遊戲結束：${state.winner === 'wolf' ? '狼陣營' : '好人陣營'}獲勝！所有人身分已公開。`);
        state.currentSpeakerId = null;
        enter(state, 'GAME_OVER');
      } else {
        pushSystemLog(state, '立即入夜。');
        state.lastWordsQueue = [];
        state.hunterPending = null;
        startNewRound(state);
      }
      return state;
    }

    case 'CUPID_LINK': {
      // 情侶：第一夜連結兩名存活玩家（公開只說「有情侶」，對象僅本人可見）。
      // v3：不公開「丘比特」技能名／發起者；被關押者當夜不得連情侶。
      if (state.phase !== 'NIGHT_GUARD' || state.round !== 1 || state.lovers) return state;
      const cupid = findSeatByPlayerId(state, event.actorId);
      const a = findSeatByPlayerId(state, event.firstId);
      const b = findSeatByPlayerId(state, event.secondId);
      if (!cupid || cupid.role !== 'cupid' || cupid.alive !== true) return state;
      if (!a || !b || a.alive !== true || b.alive !== true || event.firstId === event.secondId) return state;
      if (state.nightActions.jailTarget === event.actorId) return state;
      state.lovers = [event.firstId, event.secondId];
      pushSystemLog(state, '本局有兩位玩家成為情侶。');
      // entry 層會另標記 nightSubmitted[actorId]=true，讓 allActionsSubmitted 完成。
      return state;
    }

    case 'DESIGNATE_SUBSTITUTE': {
      // 主持人於等待大廳設定公開標記；狀態由 state.substituteId 承載，
      // 依規則 2.3 降噪不寫 system_log（等待大廳已有公開欄位供前端顯示）。
      const target = findSeatByPlayerId(state, event.playerId);
      if (!target) return state;
      state.substituteId = event.playerId;
      return state;
    }

    // ---- V20 輕量模式（One Night 式）----

    case 'SMALL_NIGHT_ACTION': {
      handleSmallNightAction(state, event);
      return state;
    }

    case 'SMALL_NIGHT_TIMEOUT': {
      if (state.phase !== 'SMALL_NIGHT' || state.config?.mode !== 'small') return state;
      // 未行動者視為跳過（私有提示，不進 system_log）。
      for (const pid of smallNightActors(state)) {
        if (state.smallActed[pid] !== true) {
          pushSmallInfo(state, pid, '夜間時間到，你未行動，視為跳過。');
        }
      }
      advanceSmallNight(state);
      return state;
    }

    case 'SMALL_DISCUSS_END': {
      if (state.phase !== 'SMALL_DISCUSS' || state.config?.mode !== 'small') return state;
      state.votes = {};
      state.exileTarget = null;
      pushSystemLog(state, '討論結束，開始同時投票（可棄票）。');
      enter(state, 'DAY_VOTE');
      return state;
    }

    case 'RESET_GAME': {
      // GAME_OVER 後回到等待大廳：保留入座者與主持人，清掉整局狀態。
      // 規則第 7 節：回到 WAITING 後清空 lobby_chat 重來。
      if (state.phase !== 'GAME_OVER') return state;
      for (const s of state.seats) {
        s.role = null;
        s.alive = null;
        s.ready = s.isAi === true; // AI 回大廳自動準備，不需真人踢掉重加
      }
      state.phase = 'WAITING';
      state.phaseToken += 1;
      state.started = false;
      state.soulSwapCount = 0;
      clearSmallState(state); // V20：中央牌／初始牌／夜間資訊全部清空
      state.winner = null;
      state.revealedRoles = null;
      state.config = null; // 下次開局重新快照 configDraft
      state.round = 0;
      state.votes = {};
      state.pkCandidates = [];
      state.exileTarget = null;
      state.killedTonight = [];
      state.lastWordsQueue = [];
      state.hunterPending = null;
      state.speechQueue = [];
      state.speakerIndex = 0;
      state.currentSpeakerId = null;
      state.deadline = 0;
      state.nightActions = emptyNightActions(); // 新的一局：女巫藥／守衛／關押紀錄全部重置
      state.nightSubmitted = {};
      state.seerHistory = {}; // 回到等待大廳：清空上一局查驗歷史
      // 第二階段：回到等待大廳時清空所有角色專屬狀態。
      state.lovers = null;
      state.idiotRevealed = {};
      state.elderSilenceUsed = {};
      state.silencedNextDay = null;
      state.silencedThisDay = null;
      state.crowCurseForVote = null;
      state.knightDuelUsed = {};
      state.detectiveUsed = {};
      state.whiteWolfExploded = false;
      state.substituteId = null;
      state.sheriffId = null; // DH：警長未開放，回大廳一併清殘留
      // 第三階段：清空公開配置與幽靈私聊狀態，並清空大廳聊天重來。
      state.publicRoleConfig = [];
      state.ghostUsed = {};
      state.ghostPair = null;
      state.ghostChatOpen = false;
      clearAllChat(state); // V4：回大廳清空聊天紀錄
      // 「回到等待大廳」為流程雜訊，依規則 2.3 不進 system_log。
      return state;
    }

    default:
      return state;
  }
}

/** 該階段是否已「全部應行動者都提交」，供 advanceWhenAllReady 使用。 */
export function allActionsSubmitted(state: RoomState): boolean {
  const phase = state.phase;
  // 投票不限時、沒有 timer 兜底：全員投完必須結算，不受 advanceWhenAllReady
  // 控制（關掉提前推進時舊版投票永遠不結算、整局卡死）。
  if (phase === 'DAY_VOTE' || phase === 'EXILE_PK') {
    // 翻牌白痴失去投票權，不計入分母（前端不給投票 UI 也不會卡住）。
    const voters = livingPlayers(state).filter((s) => !state.idiotRevealed[s.playerId!]);
    return voters.length > 0 && voters.every((s) => s.playerId! in state.votes);
  }
  if (!state.config?.advanceWhenAllReady) return false;
  if (['NIGHT_JAIL', 'NIGHT_GUARD', 'NIGHT_WOLF', 'NIGHT_WITCH', 'NIGHT_SEER'].includes(phase)) {
    // 依 Lead 裁決：直接用 nightActors(state)，不另外濾掉被關押者。
    // entry 層保證被關押者會設 nightSubmitted=true（靜默忽略但算已提交），避免卡局。
    const actors = nightActors(state);
    return actors.length > 0 && actors.every((pid) => state.nightSubmitted[pid] === true);
  }
  // V20 輕量夜晚：全員行動完由 transition 直接推進下一步，這裡僅作語意完整；
  // 推進後 smallActed 已重置，不會誤觸發 SMALL_NIGHT_TIMEOUT 跳步。
  if (phase === 'SMALL_NIGHT') {
    const actors = smallNightActors(state);
    return actors.length > 0 && actors.every((pid) => state.smallActed[pid] === true);
  }
  // HUNTER_SHOOT 只能靠開槍／逾時推進；不可因其他事件呼叫 onActionComplete 就提前結算
  // （否則任何玩家送一個 vote 封包就能取消獵人／狼王的開槍）。
  if (phase === 'HUNTER_SHOOT') return false;
  return false;
}

export { PHASE_ORDER };
