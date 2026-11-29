// 伺服端 HTTP + Socket.IO 入口。所有狀態變更在伺服端；所有廣播走 broadcast.ts。
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import crypto from 'node:crypto';
import express from 'express';
import { Server } from 'socket.io';
import type { ClientToServerEvents, ServerToClientEvents, Phase, RoleId, ChatMessage } from '../shared/types.js';
import { SESSION_COOKIE, MAX_PER_IP, MAX_TOTAL, SPEECH_THROTTLE_MS, JWT_TTL_SECONDS } from '../shared/constants.js';
import {
  verifyPassword, checkRateLimit, clearRateLimit, getClientIpFromRequest,
  getClientIpFromSocket, signSession, verifySession, parseCookie,
  createConnLimiter, validateLoginBody, resetRateLimitForTest,
} from './security.js';
import { getState, resetState, findSeatByPlayerId, findSeatByNickname, seatedPlayers, nicknameOf, pushMessage, canStartGame, cloneConfig } from './state.js';
import { createBroadcaster } from './broadcast.js';
import { withGuard, assertSpeakAllowed, assertDeadChatAllowed } from './middleware.js';
import { GodEngine } from './engine.js';
import { roleCanAct } from './roleHandlers.js';

interface SocketData {
  playerId?: string;
  sessionId?: string;
  nickname?: string;
  ip?: string;
  connIp?: string;
  authenticated?: boolean;
  lastSpeakAt?: number;
}

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CLIENT_DIR = path.resolve(__dirname, '../../client'); // dist/server/server → dist/client
const IS_PROD = process.env.NODE_ENV === 'production';
const PORT = Number(process.env.PORT) || 3000;

// production 缺 JWT_SECRET 必須啟動失敗（不硬編碼）
if (IS_PROD && (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 16)) {
  throw new Error('JWT_SECRET 未設定或長度不足 16 字元：production 模式拒絕啟動');
}

const app = express();
app.use(express.json({ limit: '16kb' }));

app.post('/api/login', (req, res) => {
  const ip = getClientIpFromRequest(req);
  const body = validateLoginBody(req.body);
  if (!body.ok) {
    res.status(400).json({ code: 'INVALID_INPUT', message: body.reason ?? '輸入不合法' });
    return;
  }
  if (!checkRateLimit(ip)) {
    res.status(429).json({ code: 'RATE_LIMITED', message: '嘗試次數過多，請 15 分鐘後再試' });
    return;
  }
  if (!verifyPassword(body.value!.password)) {
    // 密碼明文絕不進 log 或回應
    res.status(401).json({ code: 'BAD_PASSWORD', message: '密碼錯誤' });
    return;
  }
  clearRateLimit(ip);
  const sessionId = crypto.randomUUID();
  const token = signSession({ nickname: body.value!.nickname, sessionId });
  const cookie = [
    `${SESSION_COOKIE}=${encodeURIComponent(token)}`,
    'HttpOnly',
    'SameSite=Lax',
    'Path=/',
    `Max-Age=${JWT_TTL_SECONDS}`,
    ...(IS_PROD ? ['Secure'] : []),
  ].join('; ');
  res.setHeader('Set-Cookie', cookie);
  res.status(200).json({ ok: true });
});

app.get('/api/health', (_req, res) => { res.status(200).json({ ok: true }); });

if (IS_PROD) {
  app.use(express.static(CLIENT_DIR));
  app.get(/^\/(?!api\/|socket\.io\/).*/, (_req, res) => {
    res.sendFile(path.join(CLIENT_DIR, 'index.html'));
  });
}

const httpServer = http.createServer(app);
const io = new Server<ClientToServerEvents, ServerToClientEvents, {}, SocketData>(httpServer, {
  cors: { origin: false }, // 同源，不開 CORS
});

const socketIds = new Map<string, string>(); // playerId -> socketId
const connLimiter = createConnLimiter(() => io.engine.clientsCount);

// 只在 handshake 讀一次 cookie；無有效 cookie 仍允許連線，由 join 判定 NO_SESSION。
io.use((socket, next) => {
  const cookies = parseCookie(socket.handshake.headers.cookie);
  const session = cookies[SESSION_COOKIE] ? verifySession(cookies[SESSION_COOKIE]!) : null;
  socket.data.ip = getClientIpFromSocket(socket);
  socket.data.authenticated = session !== null;
  if (session) {
    socket.data.sessionId = session.sessionId;
    socket.data.nickname = session.nickname;
  }
  connLimiter.middleware(socket, (err) => {
    if (err) {
      const code = err.message.includes('已滿') ? 'SERVER_FULL' : 'TOO_MANY_CONNECTIONS';
      next(Object.assign(err, { code }));
      return;
    }
    next();
  });
});

const broadcaster = createBroadcaster(io, () => socketIds);
const engine = new GodEngine({
  getState,
  broadcast: () => broadcaster.broadcast(),
  sendPhaseChanged: (phase, deadline) => broadcaster.sendPhaseChanged(phase, deadline),
  sendSpeakerChanged: (id, nickname, deadline) => broadcaster.sendSpeakerChanged(id, nickname, deadline),
  sendYourTurn: (playerId, phase, deadline) => broadcaster.sendYourTurn(playerId, phase, deadline),
  sendGameOver: (winner, roles) => broadcaster.sendGameOver(winner, roles),
});
const guardDeps = { io, engine };

// 僅開發／驗收模式：重設記憶體房間與速率限制，讓每個驗收案例在乾淨狀態下跑。
// production 不存在此端點，不會影響正式部署。
if (!IS_PROD) {
  app.post('/api/test/reset', (_req, res) => {
    engine.stop();
    resetState();
    resetRateLimitForTest();
    socketIds.clear();
    res.status(200).json({ ok: true });
  });
}

function emitStateTo(socketId: string, playerId: string): void {
  broadcaster.sendTo(socketId, playerId);
}

function attachSeat(playerId: string, nickname: string, socketId: string): boolean {
  const state = getState();
  let seat = findSeatByPlayerId(state, playerId);
  if (!seat) seat = findSeatByNickname(state, nickname);
  if (!seat) {
    const free = state.seats.find((s) => s.playerId === null);
    if (!free) return false;
    const isFirst = seatedPlayers(state).length === 0;
    free.playerId = playerId;
    free.nickname = nickname;
    free.online = true;
    free.ready = false;
    free.isHost = isFirst;
    seat = free;
  }
  seat.playerId = playerId;
  seat.nickname = nickname;
  seat.online = true;
  socketIds.set(playerId, socketId);
  return true;
}

io.on('connection', (socket) => {
  const ip = socket.data.ip ?? getClientIpFromSocket(socket);
  // 綁定 socket 的 guard 捷徑：Socket.IO listener 第一參數是 payload，socket 由 closure 帶入。
  const g = (ev: string, fn: (ctx: any, data: any) => void) => withGuard(guardDeps, ev, fn)(socket);
  const setSession = (playerId: string, sessionId: string, nickname: string) => {
    socket.data.playerId = playerId;
    socket.data.sessionId = sessionId;
    socket.data.nickname = nickname;
  };

  // ---- join：cookie resume 為主；帶 password 的舊協定仍支援但前端不使用 ----
  socket.on('join', (payload, ack) => {
    if (typeof payload?.nickname === 'string' && payload.nickname.length > 20) {
      socket.emit('join_failed', { code: 'INVALID_INPUT', message: '暱稱不得超過 20 字' });
      ack?.({ ok: false, error: { code: 'INVALID_INPUT', message: '暱稱不得超過 20 字' } });
      return;
    }
    if (socket.data.sessionId && socket.data.nickname) {
      const pid = socket.data.sessionId;
      const nick = socket.data.nickname;
      const ok = attachSeat(pid, nick, socket.id);
      if (!ok) {
        socket.emit('join_failed', { code: 'SEAT_FULL', message: '座位已滿' });
        ack?.({ ok: false, error: { code: 'SEAT_FULL', message: '座位已滿' } });
        return;
      }
      setSession(pid, pid, nick);
      socket.emit('joined', { playerId: pid, nickname: nick, resumed: true });
      ack?.({ ok: true });
      emitStateTo(socket.id, pid);
      broadcaster.broadcast();
      return;
    }
    if (typeof payload?.password === 'string') {
      const limIp = getClientIpFromSocket(socket);
      if (!checkRateLimit(limIp)) {
        socket.emit('join_failed', { code: 'RATE_LIMITED', message: '嘗試次數過多，請 15 分鐘後再試' });
        ack?.({ ok: false, error: { code: 'RATE_LIMITED', message: '嘗試次數過多，請 15 分鐘後再試' } });
        return;
      }
      if (!verifyPassword(payload.password)) {
        socket.emit('join_failed', { code: 'BAD_PASSWORD', message: '密碼錯誤' });
        ack?.({ ok: false, error: { code: 'BAD_PASSWORD', message: '密碼錯誤' } });
        return;
      }
      clearRateLimit(limIp);
      const nickname = (payload.nickname ?? '玩家').slice(0, 20);
      const sessionId = crypto.randomUUID();
      const ok = attachSeat(sessionId, nickname, socket.id);
      if (!ok) {
        socket.emit('join_failed', { code: 'SEAT_FULL', message: '座位已滿' });
        ack?.({ ok: false, error: { code: 'SEAT_FULL', message: '座位已滿' } });
        return;
      }
      setSession(sessionId, sessionId, nickname);
      socket.emit('joined', { playerId: sessionId, nickname, resumed: false });
      ack?.({ ok: true });
      emitStateTo(socket.id, sessionId);
      broadcaster.broadcast();
      return;
    }
    // 無 session、無 password：一律不放行（避免繞過密碼）
    socket.emit('join_failed', { code: 'NO_SESSION', message: '尚未登入，請輸入密碼與暱稱' });
    ack?.({ ok: false, error: { code: 'NO_SESSION', message: '尚未登入，請輸入密碼與暱稱' } });
  });

  socket.on('request_state', () => {
    if (socket.data.playerId) emitStateTo(socket.id, socket.data.playerId);
  });

  socket.on('sit', g('sit', ({ playerId }, data) => {
    const state = getState();
    if (state.phase !== 'WAITING') { socket.emit('error', { code: 'PHASE_NOT_ALLOWED', message: '開局後不可更換座位' }); return; }
    const target = state.seats.find((s) => s.index === data.seatIndex);
    if (!target) { socket.emit('error', { code: 'INVALID_TARGET', message: '座位不存在' }); return; }
    if (target.playerId && target.playerId !== playerId) { socket.emit('error', { code: 'SEAT_FULL', message: '座位已滿' }); return; }
    const me = findSeatByPlayerId(state, playerId);
    if (me) { me.playerId = null; me.nickname = null; me.online = false; me.ready = false; me.role = null; me.alive = null; me.isHost = false; }
    target.playerId = playerId;
    target.nickname = socket.data.nickname ?? nicknameOf(state, playerId) ?? '玩家';
    target.online = true;
    target.ready = false;
    socketIds.set(playerId, socket.id);
    broadcaster.broadcast();
  }));

  socket.on('stand', g('stand', ({ playerId }) => {
    const state = getState();
    if (state.phase !== 'WAITING') { socket.emit('error', { code: 'PHASE_NOT_ALLOWED', message: '開局後不可離座' }); return; }
    const me = findSeatByPlayerId(state, playerId);
    if (me) {
      const wasHost = me.isHost;
      me.playerId = null; me.nickname = null; me.online = false; me.ready = false; me.role = null; me.alive = null; me.isHost = false;
      if (wasHost) {
        const next = seatedPlayers(state)[0];
        if (next) next.isHost = true;
      }
    }
    socketIds.delete(playerId);
    socket.data.playerId = undefined;
    broadcaster.broadcast();
  }));

  socket.on('ready', g('ready', ({ playerId }, data) => {
    const state = getState();
    if (state.phase !== 'WAITING') return;
    const me = findSeatByPlayerId(state, playerId);
    if (me) me.ready = data.ready;
    broadcaster.broadcast();
  }));

  socket.on('claim_host', g('claim_host', ({ playerId }) => {
    const state = getState();
    if (state.phase !== 'WAITING') { socket.emit('error', { code: 'PHASE_NOT_ALLOWED', message: '僅等待階段可認領主持人' }); return; }
    const hosts = state.seats.filter((s) => s.isHost);
    if (hosts.length && hosts[0]!.playerId !== playerId) {
      socket.emit('error', { code: 'NOT_HOST', message: '已有主持人' }); return;
    }
    for (const s of state.seats) s.isHost = false;
    const me = findSeatByPlayerId(state, playerId);
    if (me) me.isHost = true;
    broadcaster.broadcast();
  }));

  socket.on('set_config', g('set_config', ({ playerId }, data) => {
    const state = getState();
    if (state.phase !== 'WAITING') { socket.emit('error', { code: 'PHASE_NOT_ALLOWED', message: '開局後配置已凍結' }); return; }
    const me = findSeatByPlayerId(state, playerId);
    if (!me?.isHost) { socket.emit('error', { code: 'NOT_HOST', message: '僅主持人可修改配置' }); return; }
    const cfg = cloneConfig(data.config);
    if (!cfg) { socket.emit('error', { code: 'CONFIG_INVALID', message: '設定不合法' }); return; }
    cfg.sheriffEnabled = false; // Phase 1 強制關閉
    state.configDraft = cfg;
    broadcaster.broadcast();
  }));

  socket.on('start_game', g('start_game', ({ playerId }) => {
    const state = getState();
    const me = findSeatByPlayerId(state, playerId);
    if (!me?.isHost) { socket.emit('error', { code: 'NOT_HOST', message: '僅主持人可開局' }); return; }
    const check = canStartGame(state);
    if (!check.ok) {
      socket.emit('error', { code: 'NOT_READY', message: check.reason ?? '尚不符合開局條件' });
      return;
    }
    engine.startFromWaiting(); // 自己做 config 快照、發牌、進 NIGHT_GUARD
  }));

  socket.on('reset_game', g('reset_game', ({ playerId }) => {
    const state = getState();
    if (state.phase !== 'GAME_OVER') {
      socket.emit('error', { code: 'PHASE_NOT_ALLOWED', message: '僅遊戲結束後可回到等待大廳' }); return;
    }
    const me = findSeatByPlayerId(state, playerId);
    if (!me) { socket.emit('error', { code: 'NOT_SEATED', message: '尚未入座' }); return; }
    engine.apply({ type: 'RESET_GAME' });
  }));

  socket.on('night_action', g('night_action', ({ playerId }, data) => {
    const state = getState();
    const role = findSeatByPlayerId(state, playerId)?.role;
    if (!role || !roleCanAct(state.phase, role)) {
      socket.emit('error', { code: 'PHASE_NOT_ALLOWED', message: '目前不是你的夜間行動階段' }); return;
    }
    // 女巫同夜不可雙用
    if (role === 'witch') {
      const na = state.nightActions;
      if (data.action === 'save' && na.witchSaveUsed) {
        socket.emit('error', { code: 'WITCH_DOUBLE_USE', message: '解藥已用過' }); return;
      }
      if (data.action === 'poison' && na.witchPoisonUsed) {
        socket.emit('error', { code: 'WITCH_DOUBLE_USE', message: '毒藥已用過' }); return;
      }
      if (na.witchSaveUsed && na.witchPoisonUsed) {
        socket.emit('error', { code: 'WITCH_DOUBLE_USE', message: '同夜不可同時使用解藥與毒藥' }); return;
      }
      if ((data.action === 'save' && na.witchPoisonUsed) || (data.action === 'poison' && na.witchSaveUsed)) {
        socket.emit('error', { code: 'WITCH_DOUBLE_USE', message: '同夜不可同時使用解藥與毒藥' }); return;
      }
    }
    state.nightSubmitted[playerId] = true;
    engine.apply({ type: 'NIGHT_ACTION', actorId: playerId, role, targetId: data.targetId ?? null, action: data.action });
    engine.onActionComplete();
  }));

  socket.on('speak', g('speak', ({ playerId }, data) => {
    const state = getState();
    const allowed = assertSpeakAllowed(state, playerId);
    if (!allowed.ok) { socket.emit('error', { code: allowed.code!, message: allowed.message! }); return; }
    const now = Date.now();
    if (socket.data.lastSpeakAt && now - socket.data.lastSpeakAt < SPEECH_THROTTLE_MS) return; // 靜默丟棄
    socket.data.lastSpeakAt = now;
    const msg: ChatMessage = {
      channel: 'public_speech', senderId: playerId, nickname: nicknameOf(state, playerId),
      text: data.text, ts: now,
    };
    pushMessage(state, msg);
    broadcaster.broadcast();
    broadcaster.broadcastMessage(msg);
    // 注意：發言不推進輪次，只靠 end_speech 或逾時（game-owner 明確要求）
  }));

  socket.on('end_speech', g('end_speech', ({ playerId }) => {
    const state = getState();
    if (state.currentSpeakerId !== playerId) {
      socket.emit('error', { code: 'NOT_YOUR_TURN', message: '不是你的發言輪次' }); return;
    }
    engine.apply({ type: state.phase === 'LAST_WORDS' ? 'LAST_WORDS_NEXT' : 'SPEECH_NEXT' });
  }));

  socket.on('vote', g('vote', ({ playerId }, data) => {
    const state = getState();
    const evt = state.phase === 'EXILE_PK' ? 'PK_VOTE' : 'VOTE';
    engine.apply({ type: evt, voterId: playerId, targetId: data.targetId ?? null } as any);
    engine.onActionComplete();
  }));

  socket.on('hunter_shoot', g('hunter_shoot', ({ playerId }, data) => {
    const state = getState();
    if (state.hunterPending !== playerId) {
      socket.emit('error', { code: 'PHASE_NOT_ALLOWED', message: '目前不是你可開槍的時機' }); return;
    }
    engine.apply({ type: 'HUNTER_SHOOT', shooterId: playerId, targetId: data.targetId ?? null });
  }));

  socket.on('chat_dead', g('chat_dead', ({ playerId }, data) => {
    const state = getState();
    const allowed = assertDeadChatAllowed(state, playerId);
    if (!allowed.ok) { socket.emit('error', { code: allowed.code!, message: allowed.message! }); return; }
    const msg: ChatMessage = {
      channel: 'dead_chat', senderId: playerId, nickname: nicknameOf(state, playerId),
      text: data.text, ts: Date.now(),
    };
    pushMessage(state, msg);
    // dead_chat 只送已出局者（由 broadcaster 依視角裁剪）
    broadcaster.broadcast();
    broadcaster.broadcastMessage(msg);
  }));

  socket.on('heartbeat', () => {
    const state = getState();
    if (state.phase !== 'WAITING' || seatedPlayers(state).length === 0) return; // 遊戲中不增加保活流量
    state.lastActiveAt = Date.now();
    socket.emit('heartbeat_ack', { ts: Date.now() });
  });

  socket.on('disconnect', () => {
    connLimiter.onDisconnect(ip);
    if (socket.data.playerId) {
      const seat = findSeatByPlayerId(getState(), socket.data.playerId);
      if (seat) seat.online = false; // 保留 playerId / role，供重新整理 resume
    }
    broadcaster.broadcast();
  });
});

httpServer.listen(PORT, '0.0.0.0', () => {
  console.log(`[wolfgame] listening on 0.0.0.0:${PORT} (${IS_PROD ? 'production' : 'development'})`);
});
