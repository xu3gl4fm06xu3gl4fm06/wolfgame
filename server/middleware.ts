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

export function isNightPhase(phase: Phase): boolean {
  return ['NIGHT_GUARD', 'NIGHT_WOLF', 'NIGHT_WITCH', 'NIGHT_SEER'].includes(phase);
}
