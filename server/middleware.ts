// 所有 socket 訊息入口統一過一遍：payload 校驗 → 身分 → phase/round/phaseToken 比對 → handler。
import type { Server, Socket } from 'socket.io';
import type { RoomState, Phase } from '../shared/types.js';
import type { GodEngine } from './engine.js';
import { getState } from './state.js';
import { validatePayload } from './security.js';

export interface HandlerCtx {
  socket: Socket;
  playerId: string;
  state: RoomState;
  engine: GodEngine;
  io: Server;
}

export interface GuardDeps {
  io: Server;
  engine: GodEngine;
}

const META_EVENTS = new Set(['night_action', 'speak', 'end_speech', 'vote', 'hunter_shoot']);

/**
 * 回傳一個「綁定 socket」的工廠：Socket.IO 的 listener 第一參數是 payload，
 * 不含 socket，所以由呼叫端把 socket 綁進來。
 * 使用：socket.on('sit', withGuard(deps, 'sit', fn)(socket))
 */
export function withGuard(
  deps: GuardDeps,
  event: string,
  fn: (ctx: HandlerCtx, data: any) => void,
): (socket: Socket) => (...args: any[]) => void {
  return (socket) => (...args) => {
    const raw = args[0];
    const checked = validatePayload(event, raw);
    if (!checked.ok) {
      socket.emit('error', { code: 'INVALID_INPUT', message: checked.reason ?? '輸入不合法' });
      return;
    }
    const state = getState();
    const playerId: string | undefined = socket.data.playerId;
    if (!playerId) {
      socket.emit('error', { code: 'NO_SESSION', message: '尚未加入房間' });
      return;
    }
    const data = checked.value ?? {};
    if (META_EVENTS.has(event)) {
      if (data.phase !== state.phase || data.round !== state.round || data.phaseToken !== state.phaseToken) {
        socket.emit('error', { code: 'STALE_ACTION', message: '操作已過期，請依當前階段重新送出' });
        return;
      }
    }
    fn({ socket, playerId, state, engine: deps.engine, io: deps.io }, data);
  };
}

/** public_speech 頻道權限（第 6 節）：伺服端判定，不靠前端隱藏。 */
export function assertSpeakAllowed(state: RoomState, playerId: string): { ok: boolean; code?: string; message?: string } {
  const seat = state.seats.find((s) => s.playerId === playerId);
  // 禁言長老：本輪 DAY_SPEECH 被指定的玩家一律不得公開發言（伺服端權威）。
  if (state.phase === 'DAY_SPEECH' && state.silencedThisDay === playerId) {
    return { ok: false, code: 'SILENCED', message: '你本輪遭禁言，無法發言' };
  }
  if (state.phase === 'DAY_VOTE' || state.phase === 'EXILE_PK') {
    return { ok: false, code: 'VOTE_PHASE_NO_SPEECH', message: '投票階段禁止發言' };
  }
  // V20 輕量自由討論：所有存活入座玩家隨時可多次發言（交叉討論）。
  if (state.phase === 'SMALL_DISCUSS') {
    if (!seat || seat.alive !== true) {
      return { ok: false, code: 'DEAD_CANNOT_SPEAK', message: '僅存活入座玩家可參與討論' };
    }
    return { ok: true };
  }
  if (state.currentSpeakerId !== playerId) {
    return { ok: false, code: 'NOT_YOUR_TURN', message: '不是你的發言輪次' };
  }
  if (state.phase !== 'DAY_SPEECH' && state.phase !== 'LAST_WORDS') {
    return { ok: false, code: 'VOTE_PHASE_NO_SPEECH', message: '目前階段不可公開發言' };
  }
  // 遺言階段（LAST_WORDS）的持麥者必然是已出局者，必須放行；
  // 白天發言（DAY_SPEECH）則禁止出局者公開發言。
  if (state.phase === 'DAY_SPEECH' && seat?.alive === false) {
    return { ok: false, code: 'DEAD_CANNOT_SPEAK', message: '已出局玩家不可公開發言' };
  }
  return { ok: true };
}

export function assertDeadChatAllowed(state: RoomState, playerId: string): { ok: boolean; code?: string; message?: string } {
  const seat = state.seats.find((s) => s.playerId === playerId);
  if (seat?.alive !== false) {
    return { ok: false, code: 'DEAD_CHAT_ONLY_FOR_DEAD', message: '僅已出局玩家可使用死者頻道' };
  }
  return { ok: true };
}

/**
 * v3 大廳聊天（第 7 節）：僅 WAITING 階段放行。
 * 開局後訊息由 game.ts 清空，projectStateFor 亦雙重裁剪，這裡是事件入口的伺服端權威檢查。
 * 需有 session（withGuard 已保證 playerId 存在）；alive 與否不重要（WAITING 尚未發牌）。
 */
export function assertLobbyChatAllowed(state: RoomState, playerId: string): { ok: boolean; code?: string; message?: string } {
  // DU：僅已入座者可聊。舊版只查 phase，登入後停在遊戲選擇頁（未入座）
  // 也能往狼人殺大廳/結算灌訊息，暱稱還查不到座位顯示成空。
  if (!state.seats.some((x) => x.playerId === playerId)) {
    return { ok: false, code: 'LOBBY_CHAT_CLOSED', message: '入座後才可使用大廳聊天' };
  }
  // CO：結算（GAME_OVER）也開放同一頻道聊結果，比照小遊戲結算可聊天；
  // 訊息在回大廳（RESET_GAME clearAllChat）時清空，不帶進下一局。
  if (state.phase !== 'WAITING' && state.phase !== 'GAME_OVER') {
    return { ok: false, code: 'LOBBY_CHAT_CLOSED', message: '大廳聊天僅在等待與結算階段開放' };
  }
  return { ok: true };
}

/**
 * v3 幽靈私聊（第 6 節）：僅 ghostPair 的兩名成員（幽靈本人＋被喚醒死者）可送 ghost_chat。
 * 其他存活者、其他死者、上帝日誌一律看不到（broadcastMessage 與 projectStateFor 雙重裁剪）。
 */
export function assertGhostChatAllowed(state: RoomState, playerId: string): { ok: boolean; code?: string; message?: string } {
  const pair = state.ghostPair;
  if (!pair || (pair[0] !== playerId && pair[1] !== playerId)) {
    return { ok: false, code: 'GHOST_CHAT_NOT_ALLOWED', message: '你不在這段私聊中' };
  }
  return { ok: true };
}

export function isNightPhase(phase: Phase): boolean {
  // v3：NIGHT_JAIL 為獄卒關押相位，屬夜間行動階段之一。
  return ['NIGHT_JAIL', 'NIGHT_GUARD', 'NIGHT_WOLF', 'NIGHT_WITCH', 'NIGHT_SEER'].includes(phase);
}
