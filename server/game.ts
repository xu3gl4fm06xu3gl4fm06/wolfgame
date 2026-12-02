// 上帝狀態機：transition(state, event) 為純函式，不依賴 IO，方便單元測試與回放。
// setTimeout / 廣播由 engine.ts 負責；本檔只改 RoomState。
//
// v3 資訊洩漏紅線（docs/phase3-rules.md 第 2 節）：
// system_log 為全體可見頻道，任何會讓人推斷「某玩家是某角色」的字串一律禁止。
// 因此本檔所有 pushSystemLog 一律不寫角色名、技能名、技能發起者暱稱、
// 情侶／魅惑／詛咒來源關聯；且「進入階段…」等流程雜訊不進 system_log。
// 幽靈私聊（ghost_talk / ghost_reply）由 server/index.ts 直接處理，本檔不重複結算。
import crypto from 'node:crypto';
import { ROLE_BY_ID, campOf } from '../shared/constants.js';
import type { RoomState, DeathCause } from '../shared/types.js';
import type { Phase, RoleId, CheckResult } from '../shared/types.js';
import {
  findSeatByPlayerId, livingPlayers, seatedPlayers, nicknameOf,
  pushSystemLog, clearNightForNewRound, cloneConfig, rolesOfAll, emptyNightActions,
} from './state.js';
import { ROLE_HANDLERS, nightActors } from './roleHandlers.js';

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
  | { type: 'DESIGNATE_SUBSTITUTE'; playerId: string };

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

/**
 * 勝負判定：每次有人出局後立刻呼叫。
 * v3 新規則（docs/phase3-rules.md 第 8 節）：
 *  - 狼全死 → 好人勝；
 *  - 所有「非狼」玩家皆死 → 狼勝；
 *  - 其餘平手未結束。
 * third（丘比特）歸入好人陣營計數。slaughter_side / slaughter_all 不再區分，
 * 也不再假設一定有村民／神職（第 9 項已放寬開局陣營規則）。
 */
export function checkWin(state: RoomState): 'wolf' | 'good' | null {
  if (!state.started || state.phase === 'GAME_OVER') return state.winner;
  const alive = livingPlayers(state);
  const wolves = alive.filter((s) => campOf(s.role!) === 'wolf').length;
  const good = alive.filter((s) => campOf(s.role!) !== 'wolf').length;
  if (wolves === 0) return 'good';
  if (good === 0) return 'wolf';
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
        markDead(state, other, 'lover', false); // 不再連鎖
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

  state.killedTonight = killed;
  // 遺言佇列：本夜所有死者（含殉情者）皆可留遺言；自爆另走「無遺言」路徑。
  state.lastWordsQueue = [...lastWordsSet];
  // 天亮死訊：全體可見的狀態變化，保留（規則 2.3）。不含角色名。
  pushSystemLog(state, killed.length
    ? `天亮了，昨夜出局者：${killed.map((p) => nicknameOf(state, p)).join('、')}。`
    : '天亮了，昨夜是平安夜。');

  // 熊咆哮：公開宣布「熊咆哮／沒咆哮」但不指明是誰、不透露熊身分（既有設計保留）。
  const bear = state.seats.find((s) => s.playerId && s.alive === true && s.role === 'bear');
  if (bear) {
    const N = state.seats.length;
    const prevIdx = bear.index === 1 ? N : bear.index - 1;
    const nextIdx = bear.index === N ? 1 : bear.index + 1;
    const neighbors = state.seats.filter(
      (s) => (s.index === prevIdx || s.index === nextIdx) && s.playerId && s.alive === true,
    );
    const roar = neighbors.some((s) => campOf(s.role!) === 'wolf');
    pushSystemLog(state, roar ? '熊咆哮了：熊的左右鄰居中有狼！' : '熊沒有咆哮。');
  }

  // 烏鴉詛咒 → 本輪投票對被詛咒者 +1 票（公開結果，但不寫「烏鴉」等詛咒來源）。
  state.crowCurseForVote = na.crowTarget;
  if (na.crowTarget) {
    pushSystemLog(state, `本輪投票中 ${nicknameOf(state, na.crowTarget) ?? na.crowTarget} 若被投，得票額外加 1。`);
  }

  // 預言家查驗結果本來就只給本人（projectStateFor 裁剪）；依規則 2.2 完全不寫 system_log。
  // 保留變數迭代僅為向後相容與避免未使用警告，純函式不產生任何副作用。
  for (const result of Object.values(na.seerResults)) void result;
}

function setupSpeech(state: RoomState): void {
  state.dayPhaseDoneThisRound = true; // 本輪已進入白天發言（供 CHECK_WIN 判斷）
  // 禁言：本輪被指定者跳過發言（伺服端權威，不靠前端）。不公開禁言來源（技能名／發起者）。
  state.silencedThisDay = state.silencedNextDay;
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
    // 無遺言：直接進開槍或勝負判定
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
  state.dayPhaseDoneThisRound = false; // 新的一輪尚未進入白天
  clearNightForNewRound(state); // 保留 lastGuardTarget / lastJailTarget 與女巫已用藥標記／魅惑目標
  // 新輪開始屬流程雜訊，依規則 2.3 不進 system_log。
  enter(state, 'NIGHT_JAIL');
}

export function transition(state: RoomState, event: GameEvent): RoomState {
  switch (event.type) {
    case 'START_GAME': {
      if (state.phase !== 'WAITING') return state;
      state.config = cloneConfig(state.configDraft);
      state.started = true;
      state.dayPhaseDoneThisRound = false;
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
      clearLobbyChat(state); // 規則第 7 節：開局時清空大廳聊天
      buildPublicRoleConfig(state); // 規則第 1 節：公開本局具體角色配置
      state.round = 1;
      state.votes = {};
      state.pkCandidates = [];
      state.lastWordsQueue = [];
      state.hunterPending = null;
      dealRoles(state);
      // 開局訊息不含角色（規則 2.2 可保留）；不寫流程雜訊。
      pushSystemLog(state, `遊戲開始！共 ${seatedPlayers(state).length} 人，角色已由伺服端洗牌發牌。配置已凍結。`);
      enter(state, 'NIGHT_JAIL'); // 規則第 5 節：第一個夜相位為 NIGHT_JAIL
      return state;
    }

    case 'NIGHT_ACTION': {
      if (!state.started) return state;
      const na = state.nightActions;
      // 女巫意圖以暫存標記傳給 handler
      if (event.role === 'witch') {
        if (event.action === 'save') na.witchSaveTarget = '__PENDING__';
        else if (event.action === 'poison') na.witchPoisonTarget = '__PENDING__';
      }
      // v3 獄卒：被關押者當夜所有夜間技能靜默忽略（純函式層的冪等保險）。
      // entry 層已攔截並仍標記 nightSubmitted，故不影響 allActionsSubmitted。
      const jailed = na.jailTarget;
      if (jailed === null || event.actorId !== jailed) {
        const handler = ROLE_HANDLERS[event.role];
        if (handler) handler(state, event.actorId, event.targetId);
      }
      // 純函式也要標記「已提交」：讓「不查驗」「空守」「空刀」等空行動也算完成。
      state.nightSubmitted[event.actorId] = true;
      return state;
    }

    case 'NIGHT_TIMEOUT': {
      const next = nextPhaseAfter(state, state.phase);
      enter(state, next);
      if (next === 'DAWN') resolveDawn(state);
      if (next === 'DAY_SPEECH') setupSpeech(state);
      return state;
    }

    case 'DAWN_DONE': {
      // DAWN 為結算展示階段，天亮後若有死者進遺言，否則直接發言
      if (state.lastWordsQueue.length) {
        state.currentSpeakerId = state.lastWordsQueue[0] ?? null;
        enter(state, 'LAST_WORDS');
      } else {
        enter(state, state.hunterPending ? 'HUNTER_SHOOT' : 'DAY_SPEECH');
        if (state.phase === 'DAY_SPEECH') setupSpeech(state);
      }
      return state;
    }

    case 'SHERIFF_DONE': {
      enter(state, 'DAY_SPEECH');
      setupSpeech(state);
      return state;
    }

    case 'SPEECH_NEXT': {
      if (state.phase === 'LAST_WORDS') {
        state.lastWordsQueue.shift();
        beginLastWords(state);
        return state;
      }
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
        // 「換 X 發言」不含角色 → 可保留（規則 2.2）。
        pushSystemLog(state, `換 ${nicknameOf(state, state.currentSpeakerId)} 發言。`);
      }
      return state;
    }

    case 'VOTE': {
      const seat = findSeatByPlayerId(state, event.voterId);
      if (!seat || seat.alive !== true) return state;
      state.votes[event.voterId] = event.targetId;
      return state;
    }

    case 'VOTE_TIMEOUT': {
      const aliveCount = livingPlayers(state).length;
      const voted = Object.keys(state.votes).length;
      if (voted < aliveCount) {
        // 逾時未投者視為棄票
        for (const s of livingPlayers(state)) if (!(s.playerId! in state.votes)) state.votes[s.playerId!] = null;
      }
      const { top, max } = tallyVotes(state, null);
      if (max === 0 || top.length === 0) {
        state.exileTarget = null; // 本輪無放逐，清除上一輪殘留標記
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
      resolveExile(state, top[0]!, max);
      return state;
    }

    case 'PK_VOTE': {
      const seat = findSeatByPlayerId(state, event.voterId);
      if (!seat || seat.alive !== true) return state;
      state.votes[event.voterId] = event.targetId;
      return state;
    }

    case 'PK_TIMEOUT': {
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
      state.lastWordsQueue.shift();
      beginLastWords(state);
      return state;
    }

    case 'HUNTER_SHOOT': {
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
      enter(state, 'CHECK_WIN');
      return state;
    }

    case 'HUNTER_TIMEOUT': {
      state.hunterPending = null;
      pushSystemLog(state, '開槍逾時，視為不帶人。');
      enter(state, 'CHECK_WIN');
      return state;
    }

    case 'CHECK_WIN_DONE': {
      const w = checkWin(state);
      if (w) state.winner = w;
      if (state.winner) {
        state.revealedRoles = rolesOfAll(state);
        pushSystemLog(state, `遊戲結束：${state.winner === 'wolf' ? '狼陣營' : '好人陣營'}獲勝！所有人身分已公開。`);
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

    // ---- 第二階段角色主動技能（伺服端驗角色／階段／一次性由 index.ts 的 guard 把關，這裡只結算）----

    case 'KNIGHT_DUEL': {
      // 決鬥：查到狼 → 目標出局；查到好人 → 發起者自己出局。之後進勝負判定。
      // v3：不公開「騎士」「決鬥查驗結論」等字，只保留「場上發生決鬥」與「某人出局」。
      const knight = findSeatByPlayerId(state, event.actorId);
      const target = findSeatByPlayerId(state, event.targetId);
      if (!knight || !target || knight.alive !== true || target.alive !== true) return state;
      const isWolf = campOf(target.role!) === 'wolf';
      pushSystemLog(state, '場上發生決鬥，結果如下。');
      state.knightDuelUsed[event.actorId] = true;
      // 僅寫「某人出局」，不說是狼／好人查驗結論（規則 2.2）。
      if (isWolf) {
        markDead(state, event.targetId, 'duel');
      } else {
        markDead(state, event.actorId, 'duel');
      }
      enter(state, 'CHECK_WIN');
      return state;
    }

    case 'ELDER_SILENCE': {
      // 禁言：指定一名存活玩家，下一輪 DAY_SPEECH 跳過（本輪若已設則覆蓋）。
      // v3：不公開「禁言長老」技能來源，只說「下輪有玩家將被跳過發言」。
      const elder = findSeatByPlayerId(state, event.actorId);
      const target = findSeatByPlayerId(state, event.targetId);
      if (!elder || !target || elder.alive !== true || target.alive !== true) return state;
      state.elderSilenceUsed[event.actorId] = true;
      state.silencedNextDay = event.targetId;
      pushSystemLog(state, '下輪有玩家將被跳過發言。');
      return state;
    }

    case 'WHITE_WOLF_EXPLODE': {
      // 自爆：自己與指定目標出局，立即入夜、無遺言、不開槍。
      // v3：不公開「白狼王」，只說「有玩家自爆，立即入夜」。
      const wolf = findSeatByPlayerId(state, event.actorId);
      if (!wolf || wolf.alive !== true || state.whiteWolfExploded) return state;
      state.whiteWolfExploded = true;
      pushSystemLog(state, '有玩家自爆，立即入夜。');
      markDead(state, event.actorId, 'self_explode', false);
      if (event.targetId && event.targetId !== event.actorId) {
        const target = findSeatByPlayerId(state, event.targetId);
        if (target && target.alive === true) {
          markDead(state, event.targetId, 'self_explode', false);
        }
      }
      if (state.winner) {
        state.revealedRoles = rolesOfAll(state);
        enter(state, 'GAME_OVER');
      } else {
        state.lastWordsQueue = [];
        state.hunterPending = null;
        startNewRound(state);
      }
      return state;
    }

    case 'CUPID_LINK': {
      // 情侶：第一夜連結兩名存活玩家（公開只說「有情侶」，對象僅本人可見）。
      // v3：不公開「丘比特」技能名／發起者；被關押者當夜不得連情侶。
      const cupid = findSeatByPlayerId(state, event.actorId);
      const a = findSeatByPlayerId(state, event.firstId);
      const b = findSeatByPlayerId(state, event.secondId);
      if (!cupid || !a || !b || a.alive !== true || b.alive !== true || event.firstId === event.secondId) return state;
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

    case 'RESET_GAME': {
      // GAME_OVER 後回到等待大廳：保留入座者與主持人，清掉整局狀態。
      // 規則第 7 節：回到 WAITING 後清空 lobby_chat 重來。
      if (state.phase !== 'GAME_OVER') return state;
      for (const s of state.seats) {
        s.role = null;
        s.alive = null;
        s.ready = false;
      }
      state.phase = 'WAITING';
      state.phaseToken += 1;
      state.started = false;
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
      // 第三階段：清空公開配置與幽靈私聊狀態，並清空大廳聊天重來。
      state.publicRoleConfig = [];
      state.ghostUsed = {};
      state.ghostPair = null;
      state.ghostChatOpen = false;
      clearLobbyChat(state);
      // 「回到等待大廳」為流程雜訊，依規則 2.3 不進 system_log。
      return state;
    }

    default:
      return state;
  }
}

/** 該階段是否已「全部應行動者都提交」，供 advanceWhenAllReady 使用。 */
export function allActionsSubmitted(state: RoomState): boolean {
  if (!state.config?.advanceWhenAllReady) return false;
  const phase = state.phase;
  if (['NIGHT_JAIL', 'NIGHT_GUARD', 'NIGHT_WOLF', 'NIGHT_WITCH', 'NIGHT_SEER'].includes(phase)) {
    // 依 Lead 裁決：直接用 nightActors(state)，不另外濾掉被關押者。
    // entry 層保證被關押者會設 nightSubmitted=true（靜默忽略但算已提交），避免卡局。
    const actors = nightActors(state);
    return actors.length > 0 && actors.every((pid) => state.nightSubmitted[pid] === true);
  }
  if (phase === 'DAY_VOTE' || phase === 'EXILE_PK') {
    const alive = livingPlayers(state).length;
    return Object.keys(state.votes).length >= alive;
  }
  if (phase === 'HUNTER_SHOOT') return true;
  return false;
}

export { PHASE_ORDER };
