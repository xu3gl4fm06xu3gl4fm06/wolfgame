// 廣播唯一出口：所有伺服端 → 客戶端的訊息都必須經過本檔。
// 其它檔案禁止呼叫 io.emit / socket.emit。state_update 永遠走 projectStateFor。
//
// AY 欄位級 diff（引擎在 server/stateDiff.ts，BE 起 uc/mp 共用）：broadcast() 只送變動欄位
// （state_patch）；messages 走 drop/append（不整包重送歷史）。量測（200 則訊息）：
// 全量 ~50KB，單票 patch ~16B、發言換人 ~128B、ready 切換 ~1.5KB（seats 整欄）。
// 安全邊界（任一成立就改送全量 state_update 校準）：
// - 該連線無快取（join 後第一份）／playerId 換人／連續 512 份 patch 後定期校準
// - messages 缺 id 無法指紋比對（形狀不合時 drop 全部＋append 全部重建，
//   死者看見 dead_chat 歷史等大批 append 會被下面 90% 門檻擋下改全量）
// - patch 體積 >= 全量 90%（diff 沒省到就直接校準）
// 前端 base 對不上（漏接／本地已清空）會忽略 patch 並 request_state 全量校準。
// 無任何欄位變動時不送（uc/mp 廣播連帶 broadcastWolf、presence 重送等冗餘廣播歸零）。
import type { Server } from 'socket.io';
import type { Phase, RoleId, GameOverPayload, ChatMessage, Winner, PublicState, StatePatch } from '../shared/types.js';
import { getState, projectStateFor, findSeatByPlayerId } from './state.js';
import { computeDiff, makeDiffCache, diffMsgKey, type DiffCache } from './stateDiff.js';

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
  const cache = new Map<string, DiffCache>();

  function sendFull(socketId: string, playerId: string, projected: PublicState): void {
    const seq = (cache.get(socketId)?.seq ?? 0) + 1;
    cache.set(socketId, makeDiffCache(playerId, seq, projected));
    io.to(socketId).emit('state_update', { ...projected, stateSeq: seq });
  }

  function sendDiff(socketId: string, playerId: string, projected: PublicState): void {
    // ghostViewers 不上線路（比照 broadcastMessage）；append 只來自本人投影，不外洩他人。
    const r = computeDiff<PublicState, ChatMessage>(cache.get(socketId), playerId, projected, (m) => {
      if (m.ghostViewers === undefined) return m;
      const { ghostViewers: _gv, ...wire } = m;
      return wire;
    });
    if (r.kind === 'full') sendFull(socketId, playerId, projected);
    else if (r.kind === 'patch') io.to(socketId).emit('state_patch', r.patch as StatePatch);
    // 'none'：無變動不送，seq 不動（前端 base 仍對齊）
  }

  return {
    broadcast() {
      const state = getState();
      const live = new Set<string>();
      for (const [playerId, socketIds] of getSocketIds()) {
        if (socketIds.size === 0) continue;
        const projected = projectStateFor(state, playerId);
        for (const socketId of socketIds) {
          live.add(socketId);
          sendDiff(socketId, playerId, projected);
        }
      }
      // 清掉已斷線連線的快取，避免長期運行 Map 無限成長。
      for (const socketId of cache.keys()) {
        if (!live.has(socketId)) cache.delete(socketId);
      }
    },
    /** 單點全量校準（resume / request_state 用）：永遠全量並重置該連線 diff 快取。 */
    sendTo(socketId, playerId) {
      sendFull(socketId, playerId, projectStateFor(getState(), playerId));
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
        // DU：未入座者不收增量（與 projectStateFor 一致），hub 不可旁聽。
        if (!seat) continue;
        if (msg.channel === 'dead_chat' && seat.alive !== false) continue;
        if (msg.channel === 'ghost_chat') {
          const viewers = msg.ghostViewers;
          // 沒有 ghostViewers 或不是這兩人 → 不投遞（雙重裁剪：projectStateFor 亦過濾）。
          if (!viewers || (viewers[0] !== playerId && viewers[1] !== playerId)) continue;
        }
        for (const socketId of socketIds) {
          io.to(socketId).emit('message', wire);
          // AY：聊天增量已送達該連線，同步進 diff 快取的 msgKeys，
          // 下一份 patch 的 messagesAppend 就不會把聊天訊息重送一次。
          // 收件人判定與 projectStateFor 過濾一致，故序列仍與投影對齊。
          const entry = cache.get(socketId);
          const key = diffMsgKey(msg);
          if (entry && entry.playerId === playerId && key !== null) {
            entry.msgKeys.push(key);
            // DU：純聊天不觸發 broadcast，快取不會重置；比照小遊戲裁到上限防無限成長。
            if (entry.msgKeys.length > 1000) entry.msgKeys.splice(0, entry.msgKeys.length - 1000);
          }
        }
      }
    },
    sendPhaseChanged(phase, deadline) {
      // V4 資安修正：只發給已加入房間的玩家，未登入訪客不應看到任何對局事件。
      // DY：再收斂到已入座者；未入座 hub 只收人數摘要，不收夜晚步驟/deadline。
      const state = getState();
      for (const [playerId, socketIds] of getSocketIds()) {
        if (!findSeatByPlayerId(state, playerId)) continue;
        for (const socketId of socketIds) io.to(socketId).emit('phase_changed', { phase, deadline });
      }
    },
    sendSpeakerChanged(currentSpeakerId, nickname, deadline) {
      // DY：持麥者暱稱只給入座者，hub 不旁聽發言進度。
      const state = getState();
      for (const [playerId, socketIds] of getSocketIds()) {
        if (!findSeatByPlayerId(state, playerId)) continue;
        for (const socketId of socketIds) io.to(socketId).emit('speaker_changed', { currentSpeakerId, nickname, deadline });
      }
    },
    sendYourTurn(playerId, phase, deadline) {
      const socketIds = getSocketIds().get(playerId);
      if (!socketIds) return;
      for (const socketId of socketIds) io.to(socketId).emit('your_turn', { phase, deadline });
    },
    sendGameOver(winner, roles) {
      // 只發給已入座玩家；角色表絕不可外流給未登入或未入座（hub）連線（DY）。
      const payload: GameOverPayload = { winner, roles };
      const state = getState();
      for (const [playerId, socketIds] of getSocketIds()) {
        if (!findSeatByPlayerId(state, playerId)) continue;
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
