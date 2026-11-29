// 上帝狀態機：transition(state, event) 為純函式，不依賴 IO，方便單元測試與回放。
// setTimeout / 廣播由 engine.ts 負責；本檔只改 RoomState。
import crypto from 'node:crypto';
import { ROLE_BY_ID, configTotal } from '../shared/constants.js';
import type { RoomState } from '../shared/types.js';
import type { Phase, RoleId } from '../shared/types.js';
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
  | { type: 'RESET_GAME' };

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

/** 勝負判定：每次有人出局後立刻呼叫。 */
export function checkWin(state: RoomState): 'wolf' | 'good' | null {
  if (!state.started || state.phase === 'GAME_OVER') return state.winner;
  const alive = livingPlayers(state);
  const wolves = alive.filter((s) => ROLE_BY_ID[s.role!]?.camp === 'wolf').length;
  const gods = alive.filter((s) => ROLE_BY_ID[s.role!]?.camp === 'god').length;
  const villagers = alive.filter((s) => ROLE_BY_ID[s.role!]?.camp === 'villager').length;
  const good = gods + villagers;
  const cond = state.config?.winCondition ?? 'slaughter_side';
  if (wolves === 0) return 'good';
  if (cond === 'slaughter_all') {
    if (good === 0) return 'wolf';
  } else {
    if (gods === 0 || villagers === 0) return 'wolf';
  }
  return null;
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
    EXILE_PK: '平票 PK', LAST_WORDS: '遺言', HUNTER_SHOOT: '獵人開槍',
    CHECK_WIN: '勝負判定', GAME_OVER: '遊戲結束',
  };
  return map[p];
}

function markDead(state: RoomState, playerId: string, cause: 'wolf' | 'poison' | 'exile' | 'hunter'): void {
  const seat = findSeatByPlayerId(state, playerId);
  if (!seat || seat.alive !== true) return;
  seat.alive = false;
  pushSystemLog(state, `${seat.nickname ?? playerId} 出局（${cause === 'wolf' ? '遭狼刀' : cause === 'poison' ? '遭毒殺' : cause === 'exile' ? '遭放逐' : '遭獵人開槍'}）。`);
  const w = checkWin(state);
  if (w) state.winner = w;
}

/** DAWN 結算：守衛 → 狼刀 → 女巫 → 守救衝突 → 預言家結果 → 死亡 → 獵人判定 → 遺言佇列。 */
function resolveDawn(state: RoomState): void {
  const na = state.nightActions;
  const killed: string[] = [];
  const canShoot: string[] = [];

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

  for (const pid of killed) {
    const wasPoisoned = na.poisonedVictims.includes(pid);
    const role = findSeatByPlayerId(state, pid)?.role;
    // 獵人被毒不可開槍；被刀可開槍
    if (role === 'hunter' && !wasPoisoned) canShoot.push(pid);
    markDead(state, pid, wasPoisoned ? 'poison' : 'wolf');
  }

  state.killedTonight = killed;
  state.lastWordsQueue = [...killed];
  state.hunterPending = canShoot.length ? canShoot[0]! : null;
  pushSystemLog(state, killed.length
    ? `天亮了，昨夜出局者：${killed.map((p) => nicknameOf(state, p)).join('、')}。`
    : '天亮了，昨夜是平安夜。');

  // 預言家結果（僅寫入 seerResults，由 projectStateFor 裁剪給本人）
  for (const [seerId, result] of Object.entries(na.seerResults)) {
    pushSystemLog(state, `預言家 ${nicknameOf(state, seerId)} 已完成查驗。`);
    void result;
  }
}

function setupSpeech(state: RoomState): void {
  const alive = livingPlayers(state);
  state.speechQueue = alive.map((s) => s.playerId!);
  state.speakerIndex = 0;
  state.currentSpeakerId = state.speechQueue[0] ?? null;
  pushSystemLog(state, `開始輪麥發言，共 ${state.speechQueue.length} 位存活玩家。`);
}

function tallyVotes(state: RoomState, candidates: string[] | null): { top: string[]; max: number } {
  const tally = new Map<string, number>();
  for (const [voter, target] of Object.entries(state.votes)) {
    if (!target) continue;
    if (candidates && !candidates.includes(target)) continue;
    const seat = findSeatByPlayerId(state, voter);
    if (!seat || seat.alive !== true) continue;
    tally.set(target, (tally.get(target) ?? 0) + 1);
  }
  let max = 0;
  for (const n of tally.values()) max = Math.max(max, n);
  const top = max > 0 ? [...tally.entries()].filter(([, n]) => n === max).map(([t]) => t) : [];
  return { top, max };
}

function beginLastWords(state: RoomState): void {
  if (!state.lastWordsQueue.length) {
    // 無遺言：直接進獵人開槍或勝負判定
    enter(state, state.hunterPending ? 'HUNTER_SHOOT' : 'CHECK_WIN');
    return;
  }
  state.currentSpeakerId = state.lastWordsQueue[0] ?? null;
  state.phaseToken += 1; // 換下一位遺言者也要讓舊 timer 失效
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
  clearNightForNewRound(state); // 保留 lastGuardTarget 與女巫已用藥標記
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
      const exiled = top[0]!;
      state.exileTarget = exiled;
      pushSystemLog(state, `${nicknameOf(state, exiled)} 以 ${max} 票遭放逐。`);
      const role = findSeatByPlayerId(state, exiled)?.role;
      if (role === 'hunter') state.hunterPending = exiled; // 被投可開槍
      markDead(state, exiled, 'exile');
      state.lastWordsQueue = [exiled];
      state.currentSpeakerId = exiled;
      enter(state, 'LAST_WORDS');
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
        pushSystemLog(state, 'PK 仍平票或無有效票，本輪不出人。');
        enter(state, 'CHECK_WIN');
        return state;
      }
      const exiled = top[0]!;
      pushSystemLog(state, `PK 結果：${nicknameOf(state, exiled)} 遭放逐。`);
      const role = findSeatByPlayerId(state, exiled)?.role;
      if (role === 'hunter') state.hunterPending = exiled;
      markDead(state, exiled, 'exile');
      state.lastWordsQueue = [exiled];
      state.currentSpeakerId = exiled;
      enter(state, 'LAST_WORDS');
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
          pushSystemLog(state, `獵人 ${nicknameOf(state, shooter)} 開槍帶走 ${nicknameOf(state, event.targetId)}。`);
          markDead(state, event.targetId, 'hunter');
        }
      } else {
        pushSystemLog(state, '獵人選擇不帶人。');
      }
      enter(state, 'CHECK_WIN');
      return state;
    }

    case 'HUNTER_TIMEOUT': {
      state.hunterPending = null;
      pushSystemLog(state, '獵人開槍逾時，視為不帶人。');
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
    if (!actors.length) return false;
    const na = state.nightActions;
    return actors.every((pid) => {
      switch (phase) {
        case 'NIGHT_GUARD': return na.guardTarget !== null || true; // 守衛可空守，視為已提交
        case 'NIGHT_WOLF': return pid in na.wolfVotes;
        case 'NIGHT_WITCH': return true; // 女巫可不用藥，交由明確 skip 或逾時
        case 'NIGHT_SEER': return na.seerResults[pid] !== undefined;
        default: return true;
      }
    });
  }
  if (phase === 'DAY_VOTE' || phase === 'EXILE_PK') {
    const alive = livingPlayers(state).length;
    return Object.keys(state.votes).length >= alive;
  }
  if (phase === 'HUNTER_SHOOT') return true;
  return false;
}

export { PHASE_ORDER };
