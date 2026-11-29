// 上帝狀態機：transition(state, event) 為純函式，不依賴 IO，方便單元測試與回放。
// setTimeout / 廣播由 engine.ts 負責；本檔只改 RoomState。
import crypto from 'node:crypto';
import { ROLE_BY_ID, campOf } from '../shared/constants.js';
import type { RoomState, DeathCause } from '../shared/types.js';
import type { Phase, RoleId, CheckResult } from '../shared/types.js';
import {
  findSeatByPlayerId, livingPlayers, seatedPlayers, nicknameOf,
  pushSystemLog, clearNightForNewRound, cloneConfig, rolesOfAll, emptyNightActions,
} from './state.js';
import { ROLE_HANDLERS, nightActors } from './roleHandlers.js';

// GameEvent union 定義於此並由 engine.ts / middleware.ts 引用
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
  'NIGHT_GUARD', 'NIGHT_WOLF', 'NIGHT_WITCH', 'NIGHT_SEER', 'DAWN',
  'DAY_SPEECH', 'DAY_VOTE', 'CHECK_WIN',
];

export function nextPhaseAfter(state: RoomState, phase: Phase): Phase {
  switch (phase) {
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
    case 'CHECK_WIN': return state.winner ? 'GAME_OVER' : 'NIGHT_GUARD';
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
 * 裁決：third（丘比特）歸入好人陣營計數（見 docs/phase2-rules.md 共通裁決 2）。
 */
export function checkWin(state: RoomState): 'wolf' | 'good' | null {
  if (!state.started || state.phase === 'GAME_OVER') return state.winner;
  const alive = livingPlayers(state);
  const wolves = alive.filter((s) => campOf(s.role!) === 'wolf').length;
  const gods = alive.filter((s) => campOf(s.role!) === 'god').length;
  const villagers = alive.filter((s) => campOf(s.role!) === 'villager').length;
  const thirds = alive.filter((s) => campOf(s.role!) === 'third').length;
  const good = gods + villagers + thirds;
  const cond = state.config?.winCondition ?? 'slaughter_side';
  if (wolves === 0) return 'good';
  if (cond === 'slaughter_all') {
    if (good === 0) return 'wolf';
  } else {
    if (gods === 0 || villagers === 0) return 'wolf';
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

function enter(state: RoomState, phase: Phase): void {
  state.phase = phase;
  state.phaseToken += 1;
  pushSystemLog(state, `進入階段：${phaseLabel(phase)}（第 ${state.round} 輪）`);
}

function phaseLabel(p: Phase): string {
  const map: Record<Phase, string> = {
    WAITING: '等待大廳', NIGHT_GUARD: '夜晚・守衛', NIGHT_WOLF: '夜晚・狼人',
    NIGHT_WITCH: '夜晚・女巫', NIGHT_SEER: '夜晚・預言家', DAWN: '天亮',
    SHERIFF_ELECTION: '警長競選', DAY_SPEECH: '白天・輪麥發言', DAY_VOTE: '白天・投票',
    EXILE_PK: '平票 PK', LAST_WORDS: '遺言', HUNTER_SHOOT: '開槍',
    CHECK_WIN: '勝負判定', GAME_OVER: '遊戲結束',
  };
  return map[p];
}

const CAUSE_LABEL: Record<DeathCause, string> = {
  wolf: '遭狼刀', poison: '遭毒殺', exile: '遭放逐', hunter: '遭開槍',
  lover: '殉情', self_explode: '自爆', duel: '決鬥落敗',
};

/**
 * 標記死亡並處理連鎖效果。
 * - 殉情：情侶另一方連帶死亡（cause='lover'，不再開槍、不再連鎖避免無限迴圈）。
 * - 狼美人魅惑：狼美人出局時被魅惑者殉情。
 * - 開槍資格：獵人／狼王且非毒／殉情／自爆 → 加入 hunterPending（沿用既有 HUNTER_SHOOT 階段）。
 * - 每次死亡後立刻更新 winner（checkWin）。
 */
function markDead(state: RoomState, playerId: string, cause: DeathCause, allowChain = true): string[] {
  const seat = findSeatByPlayerId(state, playerId);
  if (!seat || seat.alive !== true) return [];
  seat.alive = false;
  pushSystemLog(state, `${seat.nickname ?? playerId} 出局（${CAUSE_LABEL[cause]}）。`);
  const extraDeaths: string[] = [];

  // 開槍資格（獵人／狼王）；殉情者與自爆者不開槍。
  if (canShootOnDeath(seat.role, cause) && !state.hunterPending) {
    state.hunterPending = playerId;
    pushSystemLog(state, `${ROLE_BY_ID[seat.role!].name} ${seat.nickname ?? playerId} 可開槍帶走一人。`);
  }

  if (allowChain) {
    // 情侶殉情
    if (state.lovers) {
      const [a, b] = state.lovers;
      const other = playerId === a ? b : playerId === b ? a : null;
      if (other && findSeatByPlayerId(state, other)?.alive === true) {
        pushSystemLog(state, `情侶一方出局，另一方 ${nicknameOf(state, other) ?? other} 殉情。`);
        extraDeaths.push(other);
        markDead(state, other, 'lover', false); // 不再連鎖
      }
    }
    // 狼美人魅惑殉情（狼美人自己出局時）；出局後清除魅惑標記，避免下一輪誤觸發。
    if (seat.role === 'wolf_beauty' && state.nightActions.beautyCharmTarget) {
      const charmed = state.nightActions.beautyCharmTarget;
      state.nightActions.beautyCharmTarget = null;
      if (findSeatByPlayerId(state, charmed)?.alive === true) {
        pushSystemLog(state, `狼美人出局，被魅惑者 ${nicknameOf(state, charmed) ?? charmed} 殉情。`);
        extraDeaths.push(charmed);
        markDead(state, charmed, 'lover', false);
      }
    }
  }

  const w = checkWin(state);
  if (w) state.winner = w;
  return extraDeaths;
}

/** DAWN 結算：守衛 → 狼刀 → 女巫 → 守救衝突 → 預言家結果 → 死亡 → 開槍判定 → 遺言佇列 → 熊咆哮 → 烏鴉詛咒。 */
function resolveDawn(state: RoomState): void {
  const na = state.nightActions;
  const killed: string[] = [];

  // 狼刀 + 守衛 + 女巫解藥
  if (na.wolfTarget) {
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
  // 女巫毒藥
  for (const v of na.poisonedVictims) {
    if (!killed.includes(v) && findSeatByPlayerId(state, v)?.alive === true) killed.push(v);
  }

  const lastWordsSet = new Set<string>();
  for (const pid of killed) {
    const wasPoisoned = na.poisonedVictims.includes(pid);
    // markDead 統一處理開槍資格（獵人／狼王）、情侶／魅惑殉情、勝負更新。
    const chain = markDead(state, pid, wasPoisoned ? 'poison' : 'wolf');
    lastWordsSet.add(pid);
    for (const c of chain) lastWordsSet.add(c);
  }

  state.killedTonight = killed;
  // 遺言佇列：本夜所有死者（含殉情者）皆可留遺言；白狼王自爆另走「無遺言」路徑。
  state.lastWordsQueue = [...lastWordsSet];
  pushSystemLog(state, killed.length
    ? `天亮了，昨夜出局者：${killed.map((p) => nicknameOf(state, p)).join('、')}。`
    : '天亮了，昨夜是平安夜。');

  // 熊咆哮：熊仍存活時，檢查左右兩位「存活」鄰居（1..10 循環）是否有狼。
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

  // 烏鴉詛咒 → 本輪投票對被詛咒者 +1 票（公開資訊，不透露詛咒者）。
  state.crowCurseForVote = na.crowTarget;
  if (na.crowTarget) {
    pushSystemLog(state, `烏鴉的詛咒生效：本輪投票中 ${nicknameOf(state, na.crowTarget) ?? na.crowTarget} 若被投，得票額外加 1。`);
  }

  // 預言家結果（僅寫入 seerResults，由 projectStateFor 裁剪給本人）
  for (const [seerId, result] of Object.entries(na.seerResults)) {
    pushSystemLog(state, `預言家 ${nicknameOf(state, seerId)} 已完成查驗。`);
    void result;
  }
}

function setupSpeech(state: RoomState): void {
  // 禁言長老：本輪被指定禁言者跳過發言（伺服端權威，不靠前端）。
  state.silencedThisDay = state.silencedNextDay;
  state.silencedNextDay = null;
  const alive = livingPlayers(state).filter((s) => s.playerId !== state.silencedThisDay);
  state.speechQueue = alive.map((s) => s.playerId!);
  state.speakerIndex = 0;
  state.currentSpeakerId = state.speechQueue[0] ?? null;
  if (state.silencedThisDay) {
    pushSystemLog(state, `${nicknameOf(state, state.silencedThisDay) ?? state.silencedThisDay} 本輪遭禁言，跳過發言。`);
  }
  pushSystemLog(state, `開始輪麥發言，共 ${state.speechQueue.length} 位存活玩家。`);
}

/**
 * 計票（伺服端權威）：
 * - 投票村民 2 票；白痴翻牌後 0 票；其餘 1 票。
 * - 被烏鴉詛咒者若被投，其「得票」額外 +1（加在該目標身上一次，不是每票都加）。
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
  // 烏鴉詛咒：被詛咒者被投時得票 +1（僅當有人投他才加，避免 0 票也變 1 票）。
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
 */
function resolveExile(state: RoomState, exiled: string, votes: number): void {
  state.exileTarget = exiled;
  pushSystemLog(state, `${nicknameOf(state, exiled)} 以 ${votes} 票遭放逐。`);
  const role = findSeatByPlayerId(state, exiled)?.role;
  if (role === 'idiot' && !state.idiotRevealed[exiled]) {
    state.idiotRevealed[exiled] = true;
    pushSystemLog(state, `${nicknameOf(state, exiled)} 翻牌：白痴免死，但從此失去投票權。`);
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
  state.crowCurseForVote = null; // 烏鴉詛咒只影響當輪投票
  clearNightForNewRound(state); // 保留 lastGuardTarget 與女巫已用藥標記／魅惑目標
  pushSystemLog(state, `第 ${state.round} 輪夜晚開始。`);
  enter(state, 'NIGHT_GUARD');
}

export function transition(state: RoomState, event: GameEvent): RoomState {
  switch (event.type) {
    case 'START_GAME': {
      if (state.phase !== 'WAITING') return state;
      state.config = cloneConfig(state.configDraft);
      state.started = true;
      state.winner = null;
      state.revealedRoles = null;
      state.seerHistory = {}; // 新的一局：清空上一局預言家查驗歷史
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
      state.substituteId = null; // 開局後清除等待大廳的替補標記（本局不需要）
      state.round = 1;
      state.votes = {};
      state.pkCandidates = [];
      state.lastWordsQueue = [];
      state.hunterPending = null;
      dealRoles(state);
      pushSystemLog(state, `遊戲開始！共 ${seatedPlayers(state).length} 人，角色已由伺服端洗牌發牌。配置已凍結。`);
      pushSystemLog(state, `第 ${state.round} 輪夜晚開始。`);
      enter(state, 'NIGHT_GUARD');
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
      const handler = ROLE_HANDLERS[event.role];
      if (handler) handler(state, event.actorId, event.targetId);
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
      const shooterRole = shooter ? findSeatByPlayerId(state, shooter)?.role : null;
      const shooterName = shooterRole && (shooterRole === 'wolf_king' || shooterRole === 'hunter')
        ? ROLE_BY_ID[shooterRole].name : '開槍者';
      if (shooter && event.targetId) {
        const target = findSeatByPlayerId(state, event.targetId);
        if (target && target.alive === true && event.targetId !== shooter) {
          pushSystemLog(state, `${shooterName} ${nicknameOf(state, shooter)} 開槍帶走 ${nicknameOf(state, event.targetId)}。`);
          markDead(state, event.targetId, 'hunter');
        }
      } else {
        pushSystemLog(state, `${shooterName}選擇不帶人。`);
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
        pushSystemLog(state, `遊戲結束：${state.winner === 'wolf' ? '狼人陣營獲勝' : '好人陣營獲勝'}！所有人身分已公開。`);
        enter(state, 'GAME_OVER');
      } else {
        startNewRound(state);
      }
      return state;
    }

    // ---- 第二階段角色主動技能（伺服端驗角色／階段／一次性由 index.ts 的 guard 把關，這裡只結算）----

    case 'KNIGHT_DUEL': {
      // 騎士決鬥：查到狼（含隱狼）→ 目標出局；查到好人 → 騎士自己出局。之後進勝負判定。
      const knight = findSeatByPlayerId(state, event.actorId);
      const target = findSeatByPlayerId(state, event.targetId);
      if (!knight || !target || knight.alive !== true || target.alive !== true) return state;
      const isWolf = campOf(target.role!) === 'wolf';
      pushSystemLog(state, `騎士 ${nicknameOf(state, event.actorId)} 對 ${nicknameOf(state, event.targetId)} 發起決鬥。`);
      state.knightDuelUsed[event.actorId] = true;
      if (isWolf) {
        pushSystemLog(state, '決鬥結果：查驗為狼人，對方出局！');
        markDead(state, event.targetId, 'duel');
      } else {
        pushSystemLog(state, '決鬥結果：查驗為好人，騎士自己出局。');
        markDead(state, event.actorId, 'duel');
      }
      enter(state, 'CHECK_WIN');
      return state;
    }

    case 'ELDER_SILENCE': {
      // 禁言長老：指定一名存活玩家，下一輪 DAY_SPEECH 跳過（本輪若已設則覆蓋）。
      const elder = findSeatByPlayerId(state, event.actorId);
      const target = findSeatByPlayerId(state, event.targetId);
      if (!elder || !target || elder.alive !== true || target.alive !== true) return state;
      state.elderSilenceUsed[event.actorId] = true;
      state.silencedNextDay = event.targetId;
      pushSystemLog(state, `禁言長老指定 ${nicknameOf(state, event.targetId)}，下一輪發言將被跳過。`);
      return state;
    }

    case 'WHITE_WOLF_EXPLODE': {
      // 白狼王自爆：自己與指定目標出局，立即入夜、無遺言、不開槍。
      const wolf = findSeatByPlayerId(state, event.actorId);
      if (!wolf || wolf.alive !== true || state.whiteWolfExploded) return state;
      state.whiteWolfExploded = true;
      pushSystemLog(state, `白狼王 ${nicknameOf(state, event.actorId)} 自爆！立即入夜，無遺言。`);
      markDead(state, event.actorId, 'self_explode', false);
      if (event.targetId && event.targetId !== event.actorId) {
        const target = findSeatByPlayerId(state, event.targetId);
        if (target && target.alive === true) {
          pushSystemLog(state, `自爆帶走 ${nicknameOf(state, event.targetId)}。`);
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
      // 丘比特：第一夜連結兩名存活玩家為情侶（公開只說「有情侶」，對象僅丘比特可見）。
      const cupid = findSeatByPlayerId(state, event.actorId);
      const a = findSeatByPlayerId(state, event.firstId);
      const b = findSeatByPlayerId(state, event.secondId);
      if (!cupid || !a || !b || a.alive !== true || b.alive !== true || event.firstId === event.secondId) return state;
      state.lovers = [event.firstId, event.secondId];
      pushSystemLog(state, '丘比特已悄悄連結兩人為情侶（對象僅丘比特可見）。');
      return state;
    }

    case 'DESIGNATE_SUBSTITUTE': {
      // 主持人於等待大廳指定替補村民（公開標記）。
      const target = findSeatByPlayerId(state, event.playerId);
      if (!target) return state;
      state.substituteId = event.playerId;
      pushSystemLog(state, `主持人指定 ${target.nickname ?? event.playerId} 為替補村民。`);
      return state;
    }

    case 'RESET_GAME': {
      // GAME_OVER 後回到等待大廳：保留入座者與主持人，清掉整局狀態。
      // 不清 messages/history，讓上一局的上帝日誌仍可回顧。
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
      state.nightActions = emptyNightActions(); // 新的一局：女巫藥與守衛紀錄全部重置
      state.nightSubmitted = {};
      state.seerHistory = {}; // 回到等待大廳：清空上一局預言家查驗歷史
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
      pushSystemLog(state, '回到等待大廳，可重新配置角色並開下一局。');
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
  if (['NIGHT_GUARD', 'NIGHT_WOLF', 'NIGHT_WITCH', 'NIGHT_SEER'].includes(phase)) {
    const actors = nightActors(state);
    // 夜晚四階段一律以 nightSubmitted 判定：不查驗／空守／空刀／女巫 skip 皆算已提交。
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
