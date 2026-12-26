// 廣播唯一出口：所有伺服端 → 客戶端的訊息都必須經過本檔。
// 其它檔案禁止呼叫 io.emit / socket.emit。state_update 永遠走 projectStateFor。
//
// AY 欄位級 diff：broadcast() 對每條連線比對上一份投影，只送變動的頂層欄位
// （state_patch）；messages 走 drop/append（不整包重送歷史）。量測（200 則訊息）：
// 全量 ~50KB，單票 patch ~16B、發言換人 ~128B、ready 切換 ~1.5KB（seats 整欄）。
// 安全邊界（任一成立就改送全量 state_update 校準）：
// - 該連線無快取（join 後第一份）／playerId 換人／連續 64 份 patch 後定期校準
// - messages 缺 id 無法指紋比對（形狀不合時 drop 全部＋append 全部重建，
//   死者看見 dead_chat 歷史等大批 append 會被下面 90% 門檻擋下改全量）
// - patch 體積 >= 全量 90%（diff 沒省到就直接校準）
// 前端 base 對不上（漏接／本地已清空）會忽略 patch 並 request_state 全量校準。
// 無任何欄位變動時不送（uc/mp 廣播連帶 broadcastWolf、presence 重送等冗餘廣播歸零）。
import type { Server } from 'socket.io';
import type { Phase, RoleId, GameOverPayload, ChatMessage, Winner, PublicState, StatePatch } from '../shared/types.js';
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

const MAX_PATCHES_BEFORE_FULL = 64;

interface SocketCache {
  playerId: string;
  seq: number;
  patchesSinceFull: number;
  /** 頂層欄位（messages 除外）的 JSON 快照；字串快照不受原物件就地 mutation 影響。 */
  fieldJson: Map<string, string>;
  /** messages 指紋序列（id|senderId）：偵測 append/drop 與 remap 改寫。 */
  msgKeys: string[];
}

function msgKey(m: ChatMessage): string | null {
  return m.id === undefined ? null : `${m.id}|${m.senderId ?? ''}`;
}

/**
 * messages diff：找 drop 使 cached[drop..] 恰為 next 的前綴（逐一相等）。
 * 形狀不合（中間插入／尾部收縮／整批換掉如開局清大廳聊天）退回 drop 全部＋append 全部，
 * 重建結果仍逐字等於 next；體積沒省到時由呼叫端 90% 門檻改送全量校準。
 * 訊息缺 id 無法指紋比對 → 回傳 null → 全量。
 */
function diffMessages(
  cachedKeys: string[],
  next: ChatMessage[],
): { drop: number; append: ChatMessage[] } | null {
  const nextKeys: (string | null)[] = next.map(msgKey);
  if (nextKeys.some((k) => k === null)) return null;
  if (cachedKeys.length === 0) return { drop: 0, append: next };
  if (next.length === 0) return { drop: cachedKeys.length, append: [] };
  const posInNext = new Map<string, number>();
  nextKeys.forEach((k, i) => posInNext.set(k as string, i));
  // cached 中第一個還存在於 next 的位置即候選 drop；其後必須與 next 從 0 連續相等。
  for (let drop = 0; drop < cachedKeys.length; drop += 1) {
    if (!posInNext.has(cachedKeys[drop]!)) continue;
    if (posInNext.get(cachedKeys[drop]!) !== 0) break; // 中間插入（可見性擴張）
    const keep = cachedKeys.length - drop;
    if (keep > next.length) break; // 尾部收縮
    let match = true;
    for (let i = 0; i < keep; i += 1) {
      if (cachedKeys[drop + i] !== nextKeys[i]) { match = false; break; }
    }
    if (match) return { drop, append: next.slice(keep) };
    break;
  }
  // 整批換掉／形狀不合：drop 全部＋append 全部，重建仍等於 next。
  return { drop: cachedKeys.length, append: next };
}

export function createBroadcaster(
  io: Server,
  getSocketIds: () => Map<string, Set<string>>,
): Broadcaster {
  const cache = new Map<string, SocketCache>();

  function sendFull(socketId: string, playerId: string, projected: PublicState): void {
    const seq = (cache.get(socketId)?.seq ?? 0) + 1;
    const fieldJson = new Map<string, string>();
    for (const [k, v] of Object.entries(projected)) {
      if (k !== 'messages' && k !== 'stateSeq') fieldJson.set(k, JSON.stringify(v));
    }
    cache.set(socketId, {
      playerId,
      seq,
      patchesSinceFull: 0,
      fieldJson,
      msgKeys: projected.messages.map((m) => msgKey(m) ?? ''),
    });
    io.to(socketId).emit('state_update', { ...projected, stateSeq: seq });
  }

  function sendDiff(socketId: string, playerId: string, projected: PublicState): void {
    const entry = cache.get(socketId);
    if (!entry || entry.playerId !== playerId || entry.patchesSinceFull >= MAX_PATCHES_BEFORE_FULL) {
      sendFull(socketId, playerId, projected);
      return;
    }
    const fields: Partial<PublicState> = {};
    const changedJson = new Map<string, string>();
    for (const [k, v] of Object.entries(projected)) {
      if (k === 'messages' || k === 'stateSeq') continue;
      const json = JSON.stringify(v);
      if (entry.fieldJson.get(k) !== json) {
        (fields as Record<string, unknown>)[k] = v;
        changedJson.set(k, json);
      }
    }
    const md = diffMessages(entry.msgKeys, projected.messages);
    if (md === null) {
      sendFull(socketId, playerId, projected);
      return;
    }
    // ghostViewers 不上線路（比照 broadcastMessage）；append 只來自本人投影，不外洩他人。
    const append = md.append.map((m) => {
      if (m.ghostViewers === undefined) return m;
      const { ghostViewers: _gv, ...wire } = m;
      return wire;
    });
    if (Object.keys(fields).length === 0 && md.drop === 0 && append.length === 0) {
      return; // 無變動：不送，seq 不動（前端 base 仍對齊）
    }
    const patch: StatePatch = { base: entry.seq, seq: entry.seq + 1, fields };
    if (md.drop > 0) patch.messagesDrop = md.drop;
    if (append.length > 0) patch.messagesAppend = append;
    // patch 沒省到（大批 append 等）就改全量校準；小 patch 不必算全量體積。
    const patchBytes = JSON.stringify(patch).length;
    if (patchBytes > 8192 && patchBytes >= JSON.stringify(projected).length * 0.9) {
      sendFull(socketId, playerId, projected);
      return;
    }
    entry.seq = patch.seq;
    entry.patchesSinceFull += 1;
    for (const [k, json] of changedJson) entry.fieldJson.set(k, json);
    entry.msgKeys = projected.messages.map((m) => msgKey(m) as string);
    io.to(socketId).emit('state_patch', patch);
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
        if (msg.channel === 'dead_chat' && seat?.alive !== false) continue;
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
          const key = msgKey(msg);
          if (entry && entry.playerId === playerId && key !== null) entry.msgKeys.push(key);
        }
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
