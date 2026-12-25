// 廣播唯一出口：所有伺服端 → 客戶端的訊息都必須經過本檔。
// 其它檔案禁止呼叫 io.emit / socket.emit。state_update 永遠走 projectStateFor。
import type { Server } from 'socket.io';
import type { Phase, RoleId, GameOverPayload, ChatMessage, Winner } from '../shared/types.js';
import { getState, projectStateFor, findSeatByPlayerId } from './state.js';

export interface Broadcaster {
  broadcast(): void;
  broadcastMessage(msg: ChatMessage): void;
  sendTo(socketId: string, playerId: string): void;
  sendPhaseChanged(phase: Phase, deadline: number): void;
  sendSpeakerChanged(id: string | null, nickname: string | null, deadline: number): void;
  sendYourTurn(playerId: string, phase: Phase, deadline: number): void;
  sendGameOver(winner: Winner | null, roles: Record<string, RoleId>): void;
  sendRoomClosed(reason: 'host_closed' | 'idle_reset', message: string): void;
  sendKicked(socketId: string, message: string): void;
}

export function createBroadcaster(
  io: Server,
  getSocketIds: () => Map<string, Set<string>>,
): Broadcaster {
  return {
    broadcast() {
      const state = getState();
      for (const [playerId, socketIds] of getSocketIds()) {
        const projected = projectStateFor(state, playerId);
        for (const socketId of socketIds) io.to(socketId).emit('state_update', projected);
      }
    },
    /** 單點回覆該連線的裁剪後全量狀態（resume / request_state 用）。 */
    sendTo(socketId, playerId) {
      io.to(socketId).emit('state_update', projectStateFor(getState(), playerId));
    },
    /**
     * 訊息廣播：依視角裁剪後才送出，不直接把同一份訊息丟給所有人。
     * - public_speech / system_log：全體可見。
     * - dead_chat：僅已出局者（alive === false）。
     * - lobby_chat：全體可見（訊息只會在 WAITING 產生；projectStateFor 雙重把關）。
     * - ghost_chat：僅該訊息 ghostViewers 指定的兩名 playerId 可見，其餘一律 continue
     *   （嚴格兩人隔離，不複用 dead_chat 訊息流；見 phase3-rules.md 第 6 節）。
     */
    broadcastMessage(msg) {
      const state = getState();
      // ghostViewers 只供伺服端裁剪，不上線路（前端不用，也少洩漏配對資訊）。
      const { ghostViewers: _gv, ...wire } = msg;
      for (const [playerId, socketIds] of getSocketIds()) {
        const seat = findSeatByPlayerId(state, playerId);
        if (msg.channel === 'dead_chat' && seat?.alive !== false) continue;
        if (msg.channel === 'ghost_chat') {
          const viewers = msg.ghostViewers;
          // 沒有 ghostViewers 或不是這兩人 → 不投遞（雙重裁剪：projectStateFor 亦過濾）。
          if (!viewers || (viewers[0] !== playerId && viewers[1] !== playerId)) continue;
        }
        for (const socketId of socketIds) io.to(socketId).emit('message', wire);
      }
    },
    sendPhaseChanged(phase, deadline) {
      // V4 資安修正：只發給已加入房間的玩家，未登入訪客不應看到任何對局事件。
      for (const socketIds of getSocketIds().values()) {
        for (const socketId of socketIds) io.to(socketId).emit('phase_changed', { phase, deadline });
      }
    },
    sendSpeakerChanged(currentSpeakerId, nickname, deadline) {
      for (const socketIds of getSocketIds().values()) {
        for (const socketId of socketIds) io.to(socketId).emit('speaker_changed', { currentSpeakerId, nickname, deadline });
      }
    },
    sendYourTurn(playerId, phase, deadline) {
      const socketIds = getSocketIds().get(playerId);
      if (!socketIds) return;
      for (const socketId of socketIds) io.to(socketId).emit('your_turn', { phase, deadline });
    },
    sendGameOver(winner, roles) {
      // 只發給已入房玩家；角色表絕不可外流給未登入的連線。
      const payload: GameOverPayload = { winner, roles };
      for (const socketIds of getSocketIds().values()) {
        for (const socketId of socketIds) io.to(socketId).emit('game_over', payload);
      }
    },
    /** 房間關閉／閒置清空：對所有連線公告，讓前端回到登入頁並清 cookie。 */
    sendRoomClosed(reason, message) {
      io.emit('room_closed', { reason, message });
    },
    /** 踢人：只對指定連線送出通知，再由入口端 disconnect。 */
    sendKicked(socketId, message) {
      io.to(socketId).emit('kicked', { message });
    },
  };
}
