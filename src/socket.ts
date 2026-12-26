import { io } from 'socket.io-client';
import type { Socket } from 'socket.io-client';
import type { ServerToClientEvents, ClientToServerEvents } from '../shared/types.js';

export type GameSocket = Socket<ServerToClientEvents, ClientToServerEvents>;

export const socket = io();

// 同一條連線的具型別視圖；所有事件監聽與發送都走這裡，仍只有上面這一個連線點。
export const typedSocket = socket as unknown as GameSocket;

// EJ：立即重連。socket.connect() 在 manager 退避計時中（_reconnecting）是 no-op，
// 按鈕按了沒反應；先 disconnect 取消退避計時再 connect，才是真的立刻重試。
// 已連線時不動（避免誤斷正常連線）。
export function forceReconnect(): void {
  if (socket.connected) return;
  socket.disconnect();
  socket.connect();
}
