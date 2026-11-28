import { io } from 'socket.io-client';
import type { Socket } from 'socket.io-client';
import type { ServerToClientEvents, ClientToServerEvents } from '../shared/types.js';

export type GameSocket = Socket<ServerToClientEvents, ClientToServerEvents>;

export const socket = io();

// 同一條連線的具型別視圖；所有事件監聽與發送都走這裡，仍只有上面這一個連線點。
export const typedSocket = socket as unknown as GameSocket;
