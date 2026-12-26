// 伺服端 HTTP + Socket.IO 入口。所有狀態變更在伺服端；所有廣播走 broadcast.ts。
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import crypto from 'node:crypto';
import express from 'express';
import { Server } from 'socket.io';
import type {
  ClientToServerEvents, ServerToClientEvents, Phase, RoomState, ChatMessage, SkillAck,
} from '../shared/types.js';
import {
  SESSION_COOKIE, SPEECH_THROTTLE_MS, JWT_TTL_SECONDS,
  IDLE_RESET_MS, WAITING_SEAT_TTL_MS, ROLE_BY_ID, configTotal,
  MAX_SMALL_TOPIC, SMALL_MAX_PLAYERS, clampSmallDiscussSeconds,
} from '../shared/constants.js';
import {
  verifyPassword, getClientIpFromRequest, getClientIpFromRaw,
  getClientIpFromSocket, signSession, verifySession, parseCookie,
  createConnLimiter, validateLoginBody,
  bumpSessionEpoch, isSessionRevoked, revokeSession, clearRevokedSessions,
  validatePayload, sanitizeNickname, isBanned, noteFailedLogin, clearFailedLogins, resetBanForTest,
  isCrossSiteRequest,
  loadBannedIps, bannedIpList,
} from './security.js';
import { createBanStore, isValidIp } from './banStore.js';
import {
  getState, resetState, findSeatByPlayerId, findSeatByNickname, seatedPlayers,
  livingPlayers, nicknameOf, pushMessage, canStartGame, cloneConfig, releaseSeat,
  ensureOnlineHost, remapPlayerId, compactSeatsAfterExit, pushSystemLog,
} from './state.js';
import { createBroadcaster } from './broadcast.js';
import { geminiKeyCount, generateAiText } from './gemini.js';
import { withGuard, assertSpeakAllowed, assertDeadChatAllowed, assertLobbyChatAllowed, assertGhostChatAllowed } from './middleware.js';
import { GodEngine } from './engine.js';
import { roleCanAct } from './roleHandlers.js';
import {
  isAiPlayer, fillWithAi, clearAiSeats, aiDecide,
  aiShouldActNow, publicAiRoster, seatedAiPersonaIds, resetAiMemory,
} from './ai.js';
import { smallNightActors } from './game.js';
import { GamesManager } from './games.js';
import { compressedStatic } from './staticCompress.js';
import { setHubCountsProvider } from './state.js';
import { logError, logInfo, logWarn, guardAsync, sanitizeLogText } from './logging.js';

interface SocketData {
  playerId?: string;
  sessionId?: string;
  sessionExp?: number; // EP：handshake 時 JWT 的 exp，join 時再驗一次
  nickname?: string;
  ip?: string;
  connIp?: string;
  authenticated?: boolean;
  lastSpeakAt?: number;
  lastChatAt?: number;
}

interface AttachResult { ok: boolean; code?: string; message?: string; hubOnly?: boolean }

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CLIENT_DIR = path.resolve(__dirname, '../../client'); // dist/server/server → dist/client
const IS_PROD = process.env.NODE_ENV === 'production';
// PORT=0 表示由 OS 配隨機空閒埠（整合測試用，避免固定區段互撞）；未設定才用 3000。
const PORT = process.env.PORT === undefined ? 3000 : Number(process.env.PORT);

// production 缺 JWT_SECRET 必須啟動失敗（不硬編碼）
if (IS_PROD && (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 16)) {
  throw new Error('JWT_SECRET 未設定或長度不足 16 字元：production 模式拒絕啟動');
}

const app = express();
// 不透露伺服器框架（減少指紋資訊）。
app.disable('x-powered-by');

// ---- V3 永久 IP 黑名單 ----
const banStore = createBanStore();
let banSaveQueued = false;

/** 封鎖時把完整名單寫回外部免費儲存；失敗仍保留本 process 的封鎖（fail-closed）。 */
function persistBan(): void {
  if (banSaveQueued) return;
  banSaveQueued = true;
  guardAsync('ban-store-save', (async () => {
    try {
      await banStore.save(bannedIpList());
    } catch (e) {
      logError('ban-store-save', e); // 記憶體封鎖仍生效（fail-closed）
    } finally {
      banSaveQueued = false;
    }
  })());
}

// 啟動即載入外部永久名單，讓 Render Free 重啟後舊 Ban 依舊有效。
// BQ：listen 前先等載入 settle（fetch 自帶 8 秒逾時），避免 health 已回 ok、
// 流量已進來、但封鎖名單還沒載入的空窗；載入失敗仍啟動（降級），log 留 stack。
const banLoadPromise = (async () => {
  try {
    const ips = await banStore.load();
    loadBannedIps(ips.filter(isValidIp));
    if (ips.length) logInfo('ban-store', `已載入 ${ips.length} 筆永久黑名單`);
  } catch (e) {
    logError('ban-store-load', e); // 不誤放行既有記憶體封鎖
  }
})();

// 被封鎖的 IP 開啟網頁時，直接回一個不可快取的「已被封鎖」頁。
// 這是伺服器對每個 HTML 請求即時判定，前端快取／Service Worker／重整／
// localStorage 都無法繞過；no-store + no-cache + must-revalidate 三道保險。
const BAN_PAGE = `<!doctype html><html lang="zh-Hant"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>狼人殺・已被封鎖</title>
<style>html,body{height:100%;margin:0}body{display:flex;align-items:center;justify-content:center;
background:#0b0d0c;color:#d8d9cf;font:clamp(18px,2vw,24px) system-ui,-apple-system,"PingFang TC","Microsoft JhengHei",sans-serif}
div{max-width:32rem;padding:2rem;border:1px solid #2b332d;border-radius:14px;background:#171c19;text-align:center;line-height:1.8}
h1{font-size:1.4rem;color:#b07a72;margin:0 0 .8rem}p{color:#8a9087;margin:.4rem 0;font-size:.9rem}</style></head>
<body><div><h1>已被封鎖</h1><p>你的 IP 已因密碼錯誤次數過多被永久封鎖，無法進入狼人殺。</p>
<p>此判定由伺服器即時執行，重新整理或清除快取都不會改變。</p></div></body></html>`;

function sendBanPage(res: import('express').Response): void {
  res.status(403);
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, max-age=0');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('Expires', '0');
  res.setHeader('Clear-Site-Data', '"cache", "storage"');
  res.type('html').send(BAN_PAGE);
}

// V4 資安修正：全站安全標頭（含 CSP）。放在最前層，連 Ban 頁與 API 都套用。
// 目的：即使使用者打開瀏覽器 DevTools，也拿不到任何伺服端機密或原始碼；
// 同時擋 clickjacking、MIME sniffing、外部資源注入。
const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data:",
  "media-src 'self'",
  "connect-src 'self' ws: wss:",
  "font-src 'self' data:",
  "object-src 'none'",
  "base-uri 'none'",
  "frame-ancestors 'none'",
  "form-action 'self'",
].join('; ');
app.use((_req, res, next) => {
  res.setHeader('Content-Security-Policy', CSP);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=()');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  if (IS_PROD) res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  next();
});

// express 最前層：命中黑名單的「網頁導覽」回 Ban 頁；其餘請求直接中止 TCP。
app.use((req, res, next) => {
  if (!isBanned(getClientIpFromRaw(req))) { next(); return; }
  const accept = String(req.headers.accept ?? '');
  const isHtmlNav = (req.method === 'GET' || req.method === 'HEAD')
    && accept.includes('text/html')
    && !req.path.startsWith('/api/')
    && !req.path.startsWith('/socket.io/');
  if (isHtmlNav) { sendBanPage(res); return; }
  req.socket.destroy();
  res.destroy();
});

app.use(express.json({ limit: '16kb' }));

app.post('/api/login', (req, res) => {
  // EP：登入回應帶 Set-Cookie，一律 no-store；跨站 POST 直接擋（CSRF 第二道）。
  res.setHeader('Cache-Control', 'no-store');
  if (isCrossSiteRequest(req.headers)) {
    res.status(403).json({ code: 'CROSS_SITE', message: '跨站請求已拒絕' });
    return;
  }
  const ip = getClientIpFromRequest(req);
  if (isBanned(ip)) {
    req.socket.destroy();
    res.destroy();
    return;
  }
  const body = validateLoginBody(req.body);
  if (!body.ok) {
    res.status(400).json({ code: 'INVALID_INPUT', message: body.reason ?? '輸入不合法' });
    return;
  }
  if (!verifyPassword(body.value!.password)) {
    // 密碼相關資訊絕不進 log 或回應；錯誤記數，超過門檻即靜默封鎖。
    if (noteFailedLogin(ip)) {
      dropBannedSockets(ip);
      persistBan(); // 寫入永久免費儲存，跨重啟仍生效
      req.socket.destroy();
      res.destroy();
      return;
    }
    res.status(401).json({ code: 'BAD_PASSWORD', message: '密碼錯誤' });
    return;
  }
  clearFailedLogins(ip);
  // EP：session 輪替。重新登入成功時，舊 cookie 的 session 一併作廢並
  // 清理座位/連線——舊版舊 session 在 12 小時效期內一直有效，被偷走的
  // cookie 不會因為本人重新登入而失效，舊暱稱座位也變殭屍佔位。
  const oldRaw = parseCookie(req.headers.cookie)[SESSION_COOKIE];
  const oldSession = oldRaw ? verifySession(oldRaw) : null;
  if (oldSession && !isSessionRevoked(oldSession.sessionId)) detachPlayer(oldSession.sessionId);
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

// 登出：清掉 cookie，並在伺服端作廢 session、釋放座位、移交主持、切斷該 session 連線。
// V16 修正：舊版只清 cookie，已登出的主持人座位／暱稱仍被占用，房間被殭屍主持人卡住。
app.post('/api/logout', (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  if (isCrossSiteRequest(req.headers)) {
    res.status(403).json({ code: 'CROSS_SITE', message: '跨站請求已拒絕' });
    return;
  }
  const raw = parseCookie(req.headers.cookie)[SESSION_COOKIE];
  const session = raw ? verifySession(raw) : null;
  if (session) detachPlayer(session.sessionId);
  const cookie = [
    `${SESSION_COOKIE}=`,
    'Max-Age=0',
    'Expires=Thu, 01 Jan 1970 00:00:00 GMT',
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    ...(IS_PROD ? ['Secure'] : []),
  ].join('; ');
  res.setHeader('Set-Cookie', cookie);
  res.status(200).json({ ok: true });
});

// 健康檢查（Render healthCheckPath）：極輕量、不查外部依賴、不洩漏內部狀態；
// 只回 ok + uptime（方便從外部判斷是否一直重啟）。關機中回 503 讓平台停止導流。
let shuttingDown = false;
app.get('/api/health', (_req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  if (shuttingDown) { res.status(503).json({ ok: false }); return; }
  res.status(200).json({ ok: true, uptime_s: Math.floor(process.uptime()) });
});

if (IS_PROD) {
  // 快取分級：Vite hashed assets 內容不變可永久快取；BGM 檔名固定但內容
  // 很少換（季節切換是換檔名），給 7 天；index.html 必須每次確認，
  // 否則新版 hashed 檔名拿不到。先前全無 Cache-Control，BGM（1.9–5.2MB）
  // 與 JS/CSS 每次進站都可能重抓。
  const cacheControlFor = (filePath: string): string => {
    if (filePath.includes(`${path.sep}assets${path.sep}`)) return 'public, max-age=31536000, immutable';
    if (filePath.includes(`${path.sep}audio${path.sep}`)) return 'public, max-age=604800';
    if (filePath.endsWith('index.html')) return 'no-cache';
    return 'public, max-age=86400';
  };
  // 文字資產先走 brotli/gzip（首屏 472KB → 約 135KB 以下）；音檔與 Range 交給 static。
  app.use(compressedStatic(CLIENT_DIR, cacheControlFor));
  app.use(express.static(CLIENT_DIR, {
    setHeaders: (res, filePath) => { res.setHeader('Cache-Control', cacheControlFor(filePath)); },
  }));
  app.get(/^\/(?!api\/|socket\.io\/).*/, (req, res) => {
    // 只對「頁面導覽」回 index.html。帶副檔名的資產路徑若不存在就 404，
    // 不要把 index.html 當成 .map／.json／.ts 回傳（避免掃描器誤判檔案存在）。
    if (/\.[a-z0-9]{1,8}$/i.test(req.path)) { res.status(404).end(); return; }
    res.setHeader('Cache-Control', 'no-cache');
    res.sendFile(path.join(CLIENT_DIR, 'index.html'));
  });
}

const httpServer = http.createServer(app);
const io = new Server<ClientToServerEvents, ServerToClientEvents, {}, SocketData>(httpServer, {
  cors: { origin: false }, // 同源，不開 CORS
  // engine.io 層：被封鎖 IP 的 handshake／upgrade 直接摧毀底層連線，
  // 「不呼叫 fn」→ 不回 403、不建立 Socket.IO client、不進 express。
  allowRequest: (req, fn) => {
    const ip = getClientIpFromRaw(req);
    if (isBanned(ip)) {
      req.socket?.destroy();
      return;
    }
    fn(null, true);
  },
});

/** 密碼錯誤剛觸發封鎖時，把該 IP 既有的所有連線一併切斷。 */
function dropBannedSockets(ip: string): void {
  for (const socket of io.of('/').sockets.values()) {
    if (socket.data.ip === ip || socket.data.connIp === ip) socket.disconnect(true);
  }
}

const socketIds = new Map<string, Set<string>>(); // playerId -> 所有分頁 socketId
// V46 安全稽核：發言/聊天節流改以 playerId 計，多分頁不能繞過（舊版 per-socket）。
const lastSpeakByPlayer = new Map<string, number>();
const lastChatByPlayer = new Map<string, number>();
function throttled(map: Map<string, number>, pid: string, ms: number): boolean {
  const now = Date.now();
  if (now - (map.get(pid) ?? 0) < ms) return true;
  map.set(pid, now);
  if (map.size > 500) { for (const [k, v] of map) if (now - v > 60000) map.delete(k); }
  return false;
}

function addSocketId(playerId: string, socketId: string): void {
  let set = socketIds.get(playerId);
  if (!set) { set = new Set(); socketIds.set(playerId, set); }
  set.add(socketId);
}

function removeSocketId(playerId: string, socketId: string): number {
  const set = socketIds.get(playerId);
  if (!set) return 0;
  set.delete(socketId);
  if (set.size === 0) socketIds.delete(playerId);
  return set.size;
}

function hasLiveSocket(playerId: string | null | undefined): boolean {
  if (!playerId) return false;
  const set = socketIds.get(playerId);
  if (!set) return false;
  for (const id of set) {
    const s = io.sockets.sockets.get(id);
    if (s?.connected && s.data.playerId === playerId) return true;
  }
  return false;
}
const connLimiter = createConnLimiter(() => io.engine.clientsCount);

// 只在 handshake 讀一次 cookie；無有效 cookie 仍允許連線，由 join 判定 NO_SESSION。
io.use((socket, next) => {
  const cookies = parseCookie(socket.handshake.headers.cookie);
  const raw = cookies[SESSION_COOKIE];
  let session = raw ? verifySession(raw) : null;
  // 被踢除／關閉房間後的舊 session 一律視為未登入。
  if (session && isSessionRevoked(session.sessionId)) session = null;
  socket.data.ip = getClientIpFromSocket(socket);
  socket.data.authenticated = session !== null;
  if (session) {
    socket.data.sessionId = session.sessionId;
    socket.data.nickname = session.nickname;
    socket.data.sessionExp = session.exp;
  }
  connLimiter.middleware(socket, (err) => {
    if (err) {
      const existing = (err as Error & { code?: string }).code;
      const code = existing ?? (err.message.includes('已滿') ? 'SERVER_FULL' : 'TOO_MANY_CONNECTIONS');
      // Socket.IO 只序列化 message/data 到 client 的 connect_error，
      // 故除了契約要求的 err.code，也帶 data.code 讓前端讀得到。
      next(Object.assign(err, { code, data: { code } }));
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
  onPhaseEntered: (phase) => driveAi(phase),
});
const guardDeps = { io, engine };

// 誰是臥底＋大富翁房間管理（與狼人殺互斥：對局中擋下，等待中自動離座）。
const games = new GamesManager({
  io,
  getSocketIds: () => socketIds,
  addSocketId,
  wolfInGameSeated: (pid) => getState().phase !== 'WAITING' && getState().phase !== 'GAME_OVER'
    && findSeatByPlayerId(getState(), pid) !== undefined,
  releaseWolfSeat: (pid) => {
    const state = getState();
    const seat = findSeatByPlayerId(state, pid);
    if (seat && (state.phase === 'WAITING' || state.phase === 'GAME_OVER')) {
      const { index, isHost } = seat;
      releaseSeat(seat);
      compactSeatsAfterExit(state, index, isHost);
      clearSeatTtl(pid);
    }
  },
  broadcastWolf: () => broadcaster.broadcast(),
});
setHubCountsProvider((pid) => games.hubCounts(pid));

// ---------------------------------------------------------------------------
// V3 / 第 20 項：AI 陪玩驅動
// AI 只是座位上的玩家：輪到它發言就送一則，投票與夜間行動由伺服端代為送出。
// 所有動作仍走同一套 transition，維持「伺服器唯一權威」。
// ---------------------------------------------------------------------------
const aiTimers = new Set<ReturnType<typeof setTimeout>>();

// 本機整合測試專用：非 production 可用 AI_DELAY_SCALE 縮短 AI 節奏
// （閱讀停留 5–14 秒等真人節奏不變，production 一律忽略）。
const AI_DELAY_SCALE = !IS_PROD
  && Number.isFinite(Number(process.env.AI_DELAY_SCALE))
  && Number(process.env.AI_DELAY_SCALE) > 0
  && Number(process.env.AI_DELAY_SCALE) <= 1
  ? Number(process.env.AI_DELAY_SCALE)
  : 1;

function later(fn: () => void, ms: number): void {
  const t = setTimeout(() => {
    aiTimers.delete(t);
    try { fn(); } catch (err) { logError('ai-timer', err); }
  }, ms * AI_DELAY_SCALE);
  aiTimers.add(t);
}

function clearAiTimers(): void {
  for (const t of aiTimers) clearTimeout(t);
  aiTimers.clear();
}

/** V17：AI 陪玩或真人離線 AI 接管，都由 AI 驅動行動。 */
function isAiDriven(state: RoomState, pid: string | null | undefined): boolean {
  if (!pid) return false;
  if (isAiPlayer(pid)) return true;
  return state.seats.find((x) => x.playerId === pid)?.aiTakeover === true;
}

function seatIdByIndex(state: RoomState, idx: number | null | undefined): string | null {
  if (idx === null || idx === undefined) return null;
  return state.seats.find((s) => s.index === idx)?.playerId ?? null;
}

function pushAiSpeech(state: RoomState, who: string, text: string): ChatMessage {
  const msg: ChatMessage = {
    channel: 'public_speech', senderId: who, nickname: nicknameOf(state, who), text, ts: Date.now(),
  };
  pushMessage(state, msg);
  // AS 增量聊天：純發言不改其他狀態，只送 message 增量，不再全量 broadcast。
  broadcaster.broadcastMessage(msg);
  return msg;
}

// V20 輕量自由討論 AI 觸發節流：每人上限 4 則、冷卻 8 秒、全場錯開，避免洗版與燒額度。
const SMALL_DISCUSS_AI_CAP = 4;
const SMALL_DISCUSS_AI_COOLDOWN_MS = 8000;
const smallDiscussAi = new Map<string, { count: number; lastAt: number }>();
// EW：pending 記 phaseToken，舊局的 async 收尾不可刪掉新局的 pending 標記。
const smallDiscussPending = new Map<string, number>();
let smallDiscussLastLineAt = 0;

function maybeAiDiscussSpeak(pid: string, delayMs: number): void {
  // EW：綁定這一場討論的 phaseToken。舊版只查 phase 名稱，
  // 討論結束→投票→結算→新局又進 SMALL_DISCUSS 時，舊決策會落進新局；
  // 本人重連接回（aiTakeover 解除）後 AI 也還會替他講話。
  const token = getState().phaseToken;
  const rec = smallDiscussAi.get(pid) ?? { count: 0, lastAt: 0 };
  smallDiscussAi.set(pid, rec);
  if (rec.count >= SMALL_DISCUSS_AI_CAP || smallDiscussPending.has(pid)) return;
  const now = Date.now();
  const wait = Math.max(delayMs, rec.lastAt + SMALL_DISCUSS_AI_COOLDOWN_MS - now,
    smallDiscussLastLineAt + 1500 - now, 0);
  smallDiscussPending.set(pid, token);
  later(() => {
    guardAsync('ai-drive', (async () => {
      try {
        const cur = getState();
        if (cur.phase !== 'SMALL_DISCUSS' || cur.phaseToken !== token || !isAiDriven(cur, pid)) return;
        const seat = findSeatByPlayerId(cur, pid);
        if (!seat || seat.alive !== true) return;
        const r = smallDiscussAi.get(pid);
        if (!r || r !== rec || r.count >= SMALL_DISCUSS_AI_CAP) return;
        const decision = await aiDecide(cur, pid, 'small_discuss');
        const nowState = getState();
        if (nowState.phase !== 'SMALL_DISCUSS' || nowState.phaseToken !== token) return;
        if (!isAiDriven(nowState, pid)) return;
        if (smallDiscussAi.get(pid) !== rec) return;
        const seatNow = findSeatByPlayerId(nowState, pid);
        if (!seatNow || seatNow.alive !== true) return;
        r.count += 1;
        r.lastAt = Date.now();
        smallDiscussLastLineAt = Date.now();
        if (decision.speech) {
          const msg = pushAiSpeech(nowState, pid, decision.speech);
          maybeAiDiscussReplies(msg);
        }
      } finally {
        if (smallDiscussPending.get(pid) === token) smallDiscussPending.delete(pid);
      }
    })());
  }, wait);
}

/** 有人發言後：被點名（座位號／暱稱）的 AI 優先回覆（受上限與冷卻節流）。 */
function maybeAiDiscussReplies(msg: ChatMessage): void {
  const state = getState();
  if (state.phase !== 'SMALL_DISCUSS' || !msg.senderId) return;
  let slot = 0;
  for (const seat of livingPlayers(state)) {
    const pid = seat.playerId!;
    if (pid === msg.senderId || !isAiDriven(state, pid)) continue;
    const mentioned = new RegExp(`${seat.index}\\s*號`).test(msg.text)
      || (seat.nickname !== null && seat.nickname.length > 0 && msg.text.includes(seat.nickname));
    if (!mentioned) continue;
    maybeAiDiscussSpeak(pid, 1200 + slot * 1800 + Math.floor(Math.random() * 600));
    slot += 1;
  }
}

function driveAi(phase: Phase): void {
  const state = getState();
  if (!state.started) return;
  const token = state.phaseToken;

  const guard = (fn: () => void, ms: number) => later(() => {
    const cur = getState();
    if (cur.phaseToken !== token || cur.phase !== phase) return;
    fn();
  }, ms);

  // ---- 白天輪流發言／遺言：模型決定內容與是否用白天技能 ----
  if (phase === 'DAY_SPEECH' || phase === 'LAST_WORDS') {
    const speaker = state.currentSpeakerId;
    if (!isAiDriven(state, speaker)) return;
    guard(() => {
      guardAsync('ai-drive', (async () => {
        const cur = getState();
        const who = cur.currentSpeakerId;
        if (!who || !isAiDriven(cur, who)) return;
        const decision = await aiDecide(cur, who, phase === 'LAST_WORDS' ? 'last_words' : 'speech');
        const now = getState();
        if (now.phaseToken !== token || now.currentSpeakerId !== who) return;
        // 白天技能由模型在發言決策中一併決定（同一次呼叫，省額度）。
        if (phase === 'DAY_SPEECH' && decision.daySkill) {
          const skill = decision.daySkill;
          const targetId = seatIdByIndex(now, skill.targetSeat);
          if (skill.type === 'GHOST_TALK' && targetId) {
            now.ghostUsed[who] = true;
            now.ghostPair = [who, targetId];
            now.ghostChatOpen = true;
            broadcaster.broadcast();
          } else if (skill.type === 'KNIGHT_DUEL' && targetId) {
            engine.apply({ type: 'KNIGHT_DUEL', actorId: who, targetId });
            return; // 決鬥結算會換相位
          } else if (skill.type === 'WHITE_WOLF_EXPLODE') {
            engine.apply({ type: 'WHITE_WOLF_EXPLODE', actorId: who, targetId });
            return;
          } else if (skill.type === 'ELDER_SILENCE' && targetId) {
            engine.apply({ type: 'ELDER_SILENCE', actorId: who, targetId });
            // 禁言不換相位；照舊語意本輪發言到此為止，推進下一位。
            const after = getState();
            if (after.phaseToken === token && after.currentSpeakerId === who) {
              engine.apply({ type: 'SPEECH_NEXT' });
            }
            return;
          }
        }
        const text = decision.speech?.trim() ? decision.speech : '我先聽大家怎麼說。';
        pushAiSpeech(now, who, text);
        // 閱讀節奏：依字數停留，讓真人看完、整理想法再換下一位。
        const readMs = Math.min(14000, Math.max(5000, text.length * 220));
        later(() => {
          const cur2 = getState();
          if (cur2.phaseToken !== token || cur2.currentSpeakerId !== who) return;
          engine.apply({ type: cur2.phase === 'LAST_WORDS' ? 'LAST_WORDS_NEXT' : 'SPEECH_NEXT' });
        }, readMs);
      })());
    }, 900 + Math.floor(Math.random() * 900));
    return;
  }

  // ---- 投票（含 PK、輕量同時投票）：每位 AI 自己決定投誰或棄票 ----
  if (phase === 'DAY_VOTE' || phase === 'EXILE_PK') {
    const voters = livingPlayers(state)
      .map((s) => s.playerId!)
      // DH：翻牌白痴無投票權，AI 不用白跑一趟決策（也避免殘留票）。
      .filter((pid) => isAiDriven(state, pid) && !(pid in state.votes) && !state.idiotRevealed[pid]);
    voters.forEach((pid, i) => {
      guard(() => {
        guardAsync('ai-drive', (async () => {
          const cur = getState();
          if (pid in cur.votes) return;
          const decision = await aiDecide(cur, pid, 'vote');
          const now = getState();
          // DH：phaseToken 也要對——舊一輪投票的慢決策不可落進下一輪同名 DAY_VOTE。
          if (now.phase !== phase || now.phaseToken !== token || pid in now.votes) return;
          engine.apply(phase === 'EXILE_PK'
            ? { type: 'PK_VOTE', voterId: pid, targetId: seatIdByIndex(now, decision.voteSeat) }
            : { type: 'VOTE', voterId: pid, targetId: seatIdByIndex(now, decision.voteSeat) });
          engine.onActionComplete();
        })());
      }, 700 + i * 420);
    });
    return;
  }

  // ---- 獵人／狼王開槍：模型決定打誰或不開槍 ----
  if (phase === 'HUNTER_SHOOT') {
    const shooter = state.hunterPending;
    if (!isAiDriven(state, shooter)) return;
    guard(() => {
      guardAsync('ai-drive', (async () => {
        const cur = getState();
        if (cur.hunterPending !== shooter) return;
        const decision = await aiDecide(cur, shooter!, 'hunter');
        const now = getState();
        if (now.hunterPending !== shooter) return;
        engine.apply({ type: 'HUNTER_SHOOT', shooterId: shooter!, targetId: seatIdByIndex(now, decision.targetSeat) });
      })());
    }, 900);
    return;
  }

  // ---- V20 輕量夜晚：依步驟，AI 自己決定夜間行動（依序，後者看得到先前資訊）----
  if (phase === 'SMALL_NIGHT') {
    const actors = smallNightActors(state).filter((pid) => isAiDriven(state, pid));
    if (actors.length === 0) return;
    guard(() => {
      guardAsync('ai-drive', (async () => {
        for (const pid of actors) {
          const cur = getState();
          if (cur.phase !== 'SMALL_NIGHT' || cur.phaseToken !== token) return;
          if (!smallNightActors(cur).includes(pid)) continue;
          const decision = await aiDecide(cur, pid, 'small_night');
          const now = getState();
          if (now.phase !== 'SMALL_NIGHT' || now.phaseToken !== token) return;
          if (!smallNightActors(now).includes(pid)) continue;
          engine.apply({
            type: 'SMALL_NIGHT_ACTION', actorId: pid,
            action: (decision.action ?? 'skip') as never,
            targetId: seatIdByIndex(now, decision.targetSeat) ?? undefined,
            targetIds: (decision.targetSeats ?? []).map((n) => seatIdByIndex(now, n)).filter((x): x is string => x !== null),
            centerIndex: decision.centerIndex ?? undefined,
            centerIndexes: decision.centerIndexes ?? undefined,
          });
        }
      })());
    }, 800);
    return;
  }

  // ---- V20 輕量自由討論：AI 先各講一句開場，之後被點名才回（節流見上）----
  if (phase === 'SMALL_DISCUSS') {
    smallDiscussAi.clear();
    smallDiscussPending.clear();
    smallDiscussLastLineAt = 0;
    const ais = livingPlayers(state).map((s) => s.playerId!).filter((pid) => isAiDriven(state, pid));
    ais.forEach((pid, i) => {
      maybeAiDiscussSpeak(pid, 2000 + i * 6000 + Math.floor(Math.random() * 1000));
    });
    return;
  }

  // ---- 派對夜間行動：依序呼叫模型，狼隊後選者看得到隊友已選目標 ----
  const actors = livingPlayers(state)
    .map((s) => s.playerId!)
    .filter((pid) => isAiDriven(state, pid) && aiShouldActNow(state, pid));
  if (actors.length === 0) return;
  guard(() => {
    guardAsync('ai-drive', (async () => {
      for (const pid of actors) {
        const cur = getState();
        if (cur.phase !== phase || cur.phaseToken !== token) return;
        if (!aiShouldActNow(cur, pid)) continue;
        const seat = findSeatByPlayerId(cur, pid);
        const role = seat?.role;
        if (!role) continue;
        const decision = await aiDecide(cur, pid, 'night');
        const now = getState();
        if (now.phase !== phase || now.phaseToken !== token) return;
        if (!aiShouldActNow(now, pid)) continue;
        if (role === 'cupid') {
          const ids = (decision.targetSeats ?? [])
            .map((n) => seatIdByIndex(now, n)).filter((x): x is string => x !== null);
          if (ids.length >= 2) {
            engine.apply({ type: 'CUPID_LINK', actorId: pid, firstId: ids[0]!, secondId: ids[1]! });
            now.nightSubmitted[pid] = true;
            engine.onActionComplete();
          } else {
            now.nightSubmitted[pid] = true;
            engine.onActionComplete();
          }
          continue;
        }
        if (role === 'witch') {
          const action = decision.action === 'save' || decision.action === 'poison' ? decision.action : 'skip';
          engine.apply({
            type: 'NIGHT_ACTION', actorId: pid, role,
            targetId: action === 'skip' ? null : seatIdByIndex(now, decision.targetSeat),
            action,
          });
          engine.onActionComplete();
          continue;
        }
        engine.apply({
          type: 'NIGHT_ACTION', actorId: pid, role,
          targetId: decision.action === 'skip' ? null : seatIdByIndex(now, decision.targetSeat),
        });
        engine.onActionComplete();
      }
    })());
  }, 700);
}

// ---------------------------------------------------------------------------
// 全域計時器：閒置清空、WAITING 座位 TTL、關房後的延遲斷線
// ---------------------------------------------------------------------------

const seatTtlTimers = new Map<string, ReturnType<typeof setTimeout>>(); // key = playerId
let idleTimer: ReturnType<typeof setTimeout> | null = null;
let disconnectTimer: ReturnType<typeof setTimeout> | null = null;

function anySeatedOnline(): boolean {
  // V4 修正：AI 座位永遠 online，若計入會讓「20 分鐘閒置清空」永遠不觸發。
  // V16：online 旗標可能殘留（關分頁偵測延遲／殭屍連線），以是否真的有活連線為準，
  // 否則全員已離線房間永遠不閒置重置。
  // 誰是臥底/大富翁正在玩的人也算在線，否則狼人殺座位全離線時
  // 閒置清空會把小遊戲對局一起踢掉。
  return seatedPlayers(getState()).some(
    (s) => s.online && !isAiPlayer(s.playerId) && hasLiveSocket(s.playerId),
  ) || games.hasOnlineHuman();
}

function cancelIdleTimer(): void {
  if (idleTimer) { clearTimeout(idleTimer); idleTimer = null; }
}

function scheduleIdleTimer(): void {
  cancelIdleTimer();
  idleTimer = setTimeout(() => {
    idleTimer = null;
    try { if (!anySeatedOnline()) hardResetRoom('idle_reset'); }
    catch (err) { logError('idle-timer', err); }
  }, IDLE_RESET_MS);
}

function clearSeatTtl(playerId: string): void {
  const t = seatTtlTimers.get(playerId);
  if (t) { clearTimeout(t); seatTtlTimers.delete(playerId); }
}

/**
 * CV：等待／結算短暫斷線座位寬限到期釋放。
 * - 到期仍 offline 且仍在 WAITING／GAME_OVER：釋座＋後面號碼往前補齊＋主持移交
 *   （compactSeatsAfterExit 一併處理；主持多半已在斷線當下移交，這裡兜底）。
 * - 到期時對局進行中（對局中斷線、或寬限內被開進局的異常路徑）：不釋座，
 *   重排一輪，等回到 WAITING／GAME_OVER 再釋，避免離線座位永遠殘留大廳。
 * - 本人寬限內回來：finishAttach／同暱稱接回會 clearSeatTtl，不會誤釋。
 */
function scheduleSeatTtl(playerId: string): void {
  clearSeatTtl(playerId);
  const seat = findSeatByPlayerId(getState(), playerId);
  if (!seat || seat.online || seat.isAi === true) return;
  const timer = setTimeout(() => {
   try {
    seatTtlTimers.delete(playerId);
    const s = getState();
    const target = findSeatByPlayerId(s, playerId);
    if (!target || target.online) return;
    if (s.phase !== 'WAITING' && s.phase !== 'GAME_OVER') {
      scheduleSeatTtl(playerId); // 對局中保留座位，下一輪再檢查
      return;
    }
    const { index, isHost, nickname } = target;
    releaseSeat(target);
    compactSeatsAfterExit(s, index, isHost);
    ensureOnlineHost(s);
    if (!hasLiveSocket(playerId)) socketIds.delete(playerId);
    pushSystemLog(s, `${nickname ?? '有位玩家'} 離線逾時，座位已釋放。`);
    broadcaster.broadcast();
    maybeScheduleIdle();
   } catch (err) { logError('seat-ttl-timer', err); }
  }, WAITING_SEAT_TTL_MS);
  seatTtlTimers.set(playerId, timer);
}

function clearAllTimers(): void {
  cancelIdleTimer();
  for (const t of seatTtlTimers.values()) clearTimeout(t);
  seatTtlTimers.clear();
  if (disconnectTimer) { clearTimeout(disconnectTimer); disconnectTimer = null; }
  // AI 驅動與持麥寬限計時器也要清：先前 clearAiTimers 從未被呼叫，
  // 關房／閒置重置後舊 timer 仍存活，phaseToken 重置後可能與新局碰撞而重複驅動 AI。
  clearAiTimers();
  for (const t of speakerGraceTimers.values()) clearTimeout(t);
  speakerGraceTimers.clear();
  smallDiscussAi.clear();
  smallDiscussPending.clear();
}

/**
 * 無人在線且仍有入座者 → 排 idle；房間已空 → 取消先前排程，避免 TTL
 * 清掉最後一個座位後殘留的 idle 在稍晚誤觸 hardResetRoom 而作廢舊 session。
 */
function maybeScheduleIdle(): void {
  // V17：大廳全員下線座位已清空，也要排閒置重置作廢舊 session，避免舊 cookie 復活。
  // 小遊戲留有離線座位（對局中斷線保留）同樣要排，否則殭屍房永遠不清。
  if (!anySeatedOnline()
    && (seatedPlayers(getState()).length > 0 || games.hasAnySeat() || io.sockets.sockets.size === 0)) {
    scheduleIdleTimer();
  }
}

/** 關房／閒置清空：停止上帝、清所有計時器、作廢所有舊 JWT、重置狀態並公告。 */
function hardResetRoom(reason: 'host_closed' | 'idle_reset'): void {
  engine.stop();
  clearAllTimers();
  bumpSessionEpoch();
  clearRevokedSessions();
  resetAiMemory();
  resetState();
  games.resetAll();
  socketIds.clear();
  const message = reason === 'host_closed'
    ? '主持人已關閉房間，請重新登入'
    : '房間閒置過久已自動清空，請重新登入';
  broadcaster.sendRoomClosed(reason, message);
  // 讓 client 有時間收到 room_closed 並清 cookie，再切斷連線。
  disconnectTimer = setTimeout(() => {
    disconnectTimer = null;
    try {
      const ids = [...io.sockets.sockets.keys()];
      for (const id of ids) io.sockets.sockets.get(id)?.disconnect(true);
    } catch (err) { logError('disconnect-timer', err); }
  }, 200);
}

// 僅開發／驗收模式：重設記憶體房間與速率限制，讓每個驗收案例在乾淨狀態下跑。
// production 不存在此端點，不會影響正式部署。
if (!IS_PROD) {
  app.post('/api/test/reset', (_req, res) => {
    engine.stop();
    clearAllTimers();
    clearRevokedSessions();
    resetState();
    resetAiMemory();
    games.resetAll();
    resetBanForTest();
    socketIds.clear();
    res.status(200).json({ ok: true });
  });
}

function emitStateTo(socketId: string, playerId: string): void {
  broadcaster.sendTo(socketId, playerId);
}

const speakerGraceTimers = new Map<string, ReturnType<typeof setTimeout>>();

function cancelSpeakerGrace(playerId: string): void {
  const t = speakerGraceTimers.get(playerId);
  if (t) { clearTimeout(t); speakerGraceTimers.delete(playerId); }
}

function finishAttach(state: RoomState, playerId: string, socketId: string): void {
  cancelSpeakerGrace(playerId);
  ensureOnlineHost(state);
  addSocketId(playerId, socketId);
  clearSeatTtl(playerId as string);
  cancelIdleTimer();
}

/** 持麥者離線／登出：8 秒重連寬限，逾時自動換下一位，避免不限時發言永久卡住。 */
function scheduleSpeakerGrace(playerId: string): void {
  const state = getState();
  if (!((state.phase === 'DAY_SPEECH' || state.phase === 'LAST_WORDS')
    && state.currentSpeakerId === playerId)) return;
  cancelSpeakerGrace(playerId);
  const token = state.phaseToken;
  const timer = setTimeout(() => {
   try {
    speakerGraceTimers.delete(playerId);
    const cur = getState();
    if (cur.currentSpeakerId !== playerId) return;
    if (cur.phaseToken !== token) return;
    if (cur.phase !== 'DAY_SPEECH' && cur.phase !== 'LAST_WORDS') return;
    engine.apply({ type: cur.phase === 'LAST_WORDS' ? 'LAST_WORDS_NEXT' : 'SPEECH_NEXT' });
   } catch (err) { logError('speaker-grace-timer', err); }
  }, 8000);
  speakerGraceTimers.set(playerId, timer);
}

/**
 * V16：登出／主動離開的統一清理（/api/logout 與 leave_room 共用）。
 * - WAITING／GAME_OVER：直接釋放座位，暱稱立刻可重用。
 * - 遊戲進行中：座位保留供同暱稱重連接回（角色／票型不消失），但標離線。
 * - 一律作廢 session、清 socket 對應、主持移交給在線真人、切斷該 session 所有連線。
 * 舊版 logout 只清 cookie、leave_room 遊戲中被擋，已登出的主持人因此卡住房間。
 */
function detachPlayer(playerId: string): void {
  const state = getState();
  const seat = findSeatByPlayerId(state, playerId);
  if (seat) {
    if (state.phase === 'WAITING' || state.phase === 'GAME_OVER') {
      // V17：大廳退出直接離座，後面玩家號碼往前補齊；主持傳給後一位。
      const { index, isHost } = seat;
      releaseSeat(seat);
      compactSeatsAfterExit(state, index, isHost);
    } else {
      // V17：遊戲中離線座位保留，由 AI 接管並標示，本人回來接回。
      seat.online = false;
      seat.presence = 'hub';
      seat.aiTakeover = true;
      cancelSpeakerGrace(playerId);
      // CJ：講清楚是離開、座位保留、AI 接管，不要讓其他人猜他去哪了。
      pushSystemLog(state, `${seat.nickname ?? '有位玩家'} 離開，座位保留，暫由 AI 接管。`);
    }
  }
  revokeSession(playerId);
  socketIds.delete(playerId);
  // CV：大廳明確離開已釋座清計時；對局中保留座位則排 TTL，
  // 回到等待／結算後仍離線就釋放，不殘留殭屍座位（同暱稱寬限內仍可接回）。
  if (seat?.aiTakeover) scheduleSeatTtl(playerId);
  else clearSeatTtl(playerId);
  ensureOnlineHost(state, true); // 明確登出／離開：遊戲中也移交主持
  io.sockets.sockets.forEach((sock) => {
    if (sock.data.sessionId === playerId || sock.data.playerId === playerId) {
      sock.data.playerId = undefined;
      sock.data.sessionId = undefined;
      sock.data.sessionExp = undefined;
      sock.data.nickname = undefined;
      sock.disconnect(true);
    }
  });
  games.onDetach(playerId, true);
  broadcaster.broadcast();
  maybeScheduleIdle();
  if (seat?.aiTakeover) driveAi(state.phase);
}

/**
 * 入座／重連：區分錯誤碼供 join 回覆（Bug 9/10/11）。
 * 不再允許「用暱稱直接搶走別人的線上座位」。
 */
function attachSeat(playerId: string, nickname: string, socketId: string): AttachResult {
  let state = getState();

  // 1. 既有 session resume
  const seat = findSeatByPlayerId(state, playerId);
  if (seat) {
    // CJ：對局中從離線/AI 接管狀態回來才公告接回；一般刷新（本來就在線）不洗版。
    const wasTakenOver = seat.aiTakeover === true || !seat.online;
    seat.nickname = nickname;
    seat.online = true;
    seat.aiTakeover = false; // V17：本人回來，AI 接管結束
    if (wasTakenOver) { // CV：等待寬限內回來也公告接回原座位（與斷線公告成對）
      pushSystemLog(state, `${nickname} 已重新連線，接回座位。`);
    }

    finishAttach(state, playerId, socketId);
    return { ok: true };
  }

  // 1.5 已在誰是臥底/大富翁入座：登入只回遊戲選擇頁，不自動塞狼人殺座位，
  // 否則小遊戲對局中重連會同時佔兩邊、被別人開局拉進狼人殺。
  // cookie 遺失換新 session 時，同暱稱離線小遊戲座位比照狼人殺接回（remap 引用）；
  // 同暱稱小遊戲座位在線則拒絕，避免冒用他人暱稱。
  if (games.hasSeat(playerId)) {
    finishAttach(state, playerId, socketId);
    games.onReconnect(playerId);
    return { ok: true, hubOnly: true };
  }
  const miniSeat = games.seatByNickname(nickname);
  if (miniSeat && miniSeat.playerId !== playerId) {
    if (miniSeat.online && hasLiveSocket(miniSeat.playerId)) {
      return { ok: false, code: 'NICKNAME_TAKEN', message: '此暱稱已被使用，請換一個' };
    }
    games.remapPlayerId(miniSeat.playerId, playerId);
    finishAttach(state, playerId, socketId);
    games.onReconnect(playerId);
    return { ok: true, hubOnly: true };
  }

  // 2. 同暱稱座位：線上者拒絕；離線者視為本人重連，接手該座位
  const sameNick = findSeatByNickname(state, nickname);
  if (sameNick) {
    // online 旗標可能因關分頁偵測延遲而殘留；以是否真的還有活連線為準，
    // 避免「關掉分頁再登入」被誤判暱稱占用或遊戲進行中無法回來。
    if (sameNick.online && hasLiveSocket(sameNick.playerId)) {
      return { ok: false, code: 'NICKNAME_TAKEN', message: '此暱稱已被使用，請換一個' };
    }
    sameNick.online = false;
    // V4.1 修正：遊戲進行中**允許**同暱稱接回離線座位。
    // 原本禁止是為了防冒用，但實際造成「關掉分頁就永遠回不來、全場卡死」的嚴重問題；
    // 本遊戲是密碼門禁的私人房間，接回條件限「該座位離線」且暱稱完全相同。
    const oldPlayerId = sameNick.playerId;
    if (oldPlayerId) {
      clearSeatTtl(oldPlayerId);
      socketIds.delete(oldPlayerId);
      // V16：遊戲內引用（發言隊列／投票／夜間行動…）改寫到新 session，避免流程卡死。
      remapPlayerId(state, oldPlayerId, playerId);
    }
    const wasTakenOver = true; // 同暱稱接回必是離線座位（等待寬限／對局 AI 接管），公告接回
    sameNick.playerId = playerId;
    sameNick.nickname = nickname;
    sameNick.online = true;
    sameNick.presence = 'hub';
    sameNick.aiTakeover = false; // V17：本人同暱稱接回，AI 接管結束
    if (wasTakenOver) { // CV：等待寬限內回來也公告接回原座位（與斷線公告成對）
      pushSystemLog(state, `${nickname} 已重新連線，接回座位。`);
    }

    // 等待大廳接管：若已有其他在線真人，主持已移交給在線者，不搶回；
    // 無其他在線者（例如主持人登出後自己回來）則保留主持。遊戲中保留原主持身分，
    // 但 finishAttach 的 ensureOnlineHost 會在主持離線時已先移交給在線者。
    if ((state.phase === 'WAITING' || state.phase === 'GAME_OVER')
      && seatedPlayers(state).some((x) => x !== sameNick && x.online && x.isAi !== true)) {
      sameNick.isHost = false;
    }
    finishAttach(state, playerId, socketId);
    return { ok: true };
  }

  // 3. 全新玩家
  // GAME_OVER 且無真人在線（主持已離線）：自動回大廳清空，否則新玩家永遠進不來。
  if (state.phase === 'GAME_OVER' && !anySeatedOnline()) {
    engine.stop();
    resetAiMemory();
    resetState();
    state = getState();
  }
  if (state.phase !== 'WAITING') {
    // 層級修正：登入是遊戲室層，對局進行中也先進遊戲選擇頁，不入座；
    // 按狼人殺卡時（enter_wolf）才回「遊戲進行中」。
    return { ok: true, hubOnly: true };
  }
  const free = state.seats.find((s) => s.playerId === null);
  if (!free) {
    return { ok: false, code: 'SEAT_FULL', message: '座位已滿' };
  }
  const isFirst = seatedPlayers(state).length === 0; // 必須在設入前計算
  free.playerId = playerId;
  free.nickname = nickname;
  free.online = true;
  free.presence = 'hub';
  free.ready = false;
  free.isHost = isFirst;
  finishAttach(state, playerId, socketId);
  return { ok: true };
}

io.on('connection', (socket) => {
  // 綁定 socket 的 guard 捷徑：Socket.IO listener 第一參數是 payload，socket 由 closure 帶入。
  const g = (ev: string, fn: (ctx: any, data: any) => void) => withGuard(guardDeps, ev, fn)(socket);
  const setSession = (playerId: string, sessionId: string, nickname: string) => {
    socket.data.playerId = playerId;
    socket.data.sessionId = sessionId;
    socket.data.nickname = nickname;
  };

  // Socket.IO 的 ack 永遠是 listener 參數列中的「最後一個 function」。
  // 用戶端可能送 (ack)、(payload, ack) 或只送 payload；直接把第一參數當 ack 會在
  // 物件上呼叫 → TypeError → 未捕獲例外打掛整個 process（線上 502 的根因）。
  // 統一從參數列取出真正的 ack，並把其餘參數交還 listener。
  const splitArgs = (args: any[]): { payload: any; ack: ((r: any) => void) | undefined } => {
    const last = args[args.length - 1];
    const ack = typeof last === 'function' ? (last as (r: any) => void) : undefined;
    const payload = ack ? (args.length >= 2 ? args[0] : undefined) : args[0];
    return { payload, ack };
  };
  const replyAck = (ack: ((r: any) => void) | undefined, r: any): void => {
    if (typeof ack === 'function') { try { ack(r); } catch { /* 用戶端已斷線 */ } }
  };
  // 每個 listener 都包一層 try/catch：任何未預期錯誤只記 log，不讓整台服務崩潰。
  const on = (ev: string, fn: (...args: any[]) => void): void => {
    socket.on(ev as Parameters<typeof socket.on>[0], (...args: any[]) => {
      try { fn(...args); } catch (err) {
        logError(`socket:${ev}`, err); // 已攔截，服務繼續
      }
    });
  };

  // ---- join：cookie resume 為主；帶 password 的舊協定仍支援但前端不使用 ----
  on('join', (...args: any[]) => {
    const { payload, ack } = splitArgs(args);
    const reject = (code: string, message: string) => {
      socket.emit('join_failed', { code, message });
      replyAck(ack, { ok: false, error: { code, message } });
    };
    const accept = (pid: string, nick: string, resumed: boolean) => {
      const result = attachSeat(pid, nick, socket.id);
      if (!result.ok) {
        reject(result.code ?? 'SEAT_FULL', result.message ?? '無法加入房間');
        return;
      }
      setSession(pid, pid, nick);
      // DT：告知本人小遊戲入座狀態。非入座者不再收 uc/mp state，
      // 前端據此清掉離座/寬限逾時後殘留的小遊戲畫面。
      socket.emit('joined', { playerId: pid, nickname: nick, resumed, miniSeats: games.seatedGames(pid) });
      replyAck(ack, { ok: true });
      games.sendStatesTo(socket.id, pid);
      // 已入座者接下來的 broadcast 就包含自己，不再先單點送一份全量 state
      // （10 人依序加入先前共 65 份 state_update，含 10 份重複）。
      // hubOnly 且未入 socketIds 者（對局中新登入）仍需單點送，否則收不到。
      if (!socketIds.get(pid)?.has(socket.id)) emitStateTo(socket.id, pid);
      broadcaster.broadcast();
      cancelIdleTimer();
      clearSeatTtl(pid);
    };

    if (typeof payload?.nickname === 'string' && payload.nickname.length > 20) {
      reject('INVALID_INPUT', '暱稱不得超過 20 字');
      return;
    }
    // EP：長連線跨過 JWT 效期（12 小時）後再 join，不可憑 handshake 當下
    // 的舊驗證無限 resume；過期就清掉身分，走 NO_SESSION 回登入頁。
    if (socket.data.sessionId && socket.data.sessionExp !== undefined
      && Math.floor(Date.now() / 1000) >= socket.data.sessionExp) {
      socket.data.sessionId = undefined;
      socket.data.sessionExp = undefined;
      socket.data.nickname = undefined;
      socket.data.authenticated = false;
    }
    if (socket.data.sessionId && socket.data.nickname) {
      accept(socket.data.sessionId, socket.data.nickname, true);
      return;
    }
    if (typeof payload?.password === 'string') {
      // EP：舊協定 join 原本繞過 validatePayload——密碼長度無上限（整包
      // buffer 拿去 hash）、暱稱不合法還默默變「玩家」。比照 /api/login
      // 的邊界：密碼 ≤64、暱稱必須合法，否則 INVALID_INPUT 不記失敗次數。
      const checked = validatePayload('join', payload);
      const nickname = sanitizeNickname(payload.nickname);
      if (!checked.ok || !nickname) {
        reject('INVALID_INPUT', checked.reason ?? '暱稱不合法（1..20 字、不可含控制字元）');
        return;
      }
      const limIp = getClientIpFromSocket(socket);
      if (isBanned(limIp)) {
        socket.disconnect(true);
        return;
      }
      if (!verifyPassword(payload.password)) {
        // 密碼相關資訊絕不進 log 或回應；與 /api/login 共用同一組記數。
        if (noteFailedLogin(limIp)) {
          dropBannedSockets(limIp);
          persistBan(); // socket join 路徑也寫入永久名單
          return;
        }
        reject('BAD_PASSWORD', '密碼錯誤');
        return;
      }
      clearFailedLogins(limIp);
      const sessionId = crypto.randomUUID();
      accept(sessionId, nickname, false);
      return;
    }
    // 無 session、無 password：一律不放行
    reject('NO_SESSION', '尚未登入，請輸入密碼與暱稱');
  });

  on('request_state', () => {
    // V46：全量投影不便宜，per-player 節流防洗版（正常重連/刷新不受影響）。
    if (socket.data.playerId && !throttled(lastChatByPlayer, `state:${socket.data.playerId}`, 250)) {
      emitStateTo(socket.id, socket.data.playerId);
      // BE/DT：小遊戲 patch base 對不上也走這條；只全量校準本人有座位的那款。
      games.sendStatesTo(socket.id, socket.data.playerId);
    }
  });

  // 遊戲室層→狼人殺層：按狼人殺卡才入座；對局進行中在此擋下。
  on('enter_wolf', (...args: any[]) => {
    const { ack } = splitArgs(args);
    const pid = socket.data.playerId;
    const nick = socket.data.nickname;
    if (!pid || !nick) { replyAck(ack, { ok: false, error: { code: 'NO_SESSION', message: '尚未登入' } }); return; }
    const state = getState();
    const miniRooms = [
      [games.uc, '誰是臥底', () => games.ucLeave(pid)],
      [games.mp, '大富翁', () => games.mpLeave(pid)],
    ] as const;
    if (findSeatByPlayerId(state, pid)) {
      // 已有狼人殺座位但同時在小遊戲對局中（重連自動入座等舊狀態）：
      // 狼人殺還沒開局就釋放狼座擋下，維持同時只能在一款。
      if (state.phase === 'WAITING' || state.phase === 'GAME_OVER') {
        for (const [room, name] of miniRooms) {
          if (room.seats.some((x) => x.playerId === pid)
            && room.phase !== 'WAITING' && room.phase !== 'GAME_OVER') {
            const seat = findSeatByPlayerId(state, pid)!;
            const { index, isHost } = seat;
            releaseSeat(seat);
            compactSeatsAfterExit(state, index, isHost);
            clearSeatTtl(pid);
            broadcaster.broadcast();
            replyAck(ack, { ok: false, error: { code: 'GAME_IN_PROGRESS', message: `你正在${name}對局中，先打完再來` } });
            return;
          }
        }
      }
      replyAck(ack, { ok: true }); emitStateTo(socket.id, pid); return;
    }
    // 先確認狼人殺進得去，再離開小遊戲等待座位；順序反了進不去還丟座位。
    if (state.phase !== 'WAITING' && !(state.phase === 'GAME_OVER' && !anySeatedOnline())) {
      replyAck(ack, { ok: false, error: { code: 'GAME_IN_PROGRESS', message: '遊戲進行中' } });
      return;
    }
    // 同時只能在一款遊戲：臥底/大富翁對局中擋下，等待中自動離開該座位。
    for (const [room, name, leave] of miniRooms) {
      if (room.seats.some((x) => x.playerId === pid)) {
        if (room.phase !== 'WAITING' && room.phase !== 'GAME_OVER') {
          replyAck(ack, { ok: false, error: { code: 'GAME_IN_PROGRESS', message: `你正在${name}對局中，先打完再來` } });
          return;
        }
        leave();
      }
    }
    const result = attachSeat(pid, nick, socket.id);
    if (!result.ok || result.hubOnly) {
      replyAck(ack, { ok: false, error: { code: result.code ?? 'GAME_IN_PROGRESS', message: result.message ?? '遊戲進行中' } });
      return;
    }
    replyAck(ack, { ok: true });
    emitStateTo(socket.id, pid);
    broadcaster.broadcast();
  });

  // ---- 新增：關閉房間（主持人）----
  on('close_room', (...args: any[]) => {
    const { ack } = splitArgs(args);
    const state = getState();
    const playerId = socket.data.playerId;
    const me = playerId ? findSeatByPlayerId(state, playerId) : undefined;
    if (!me?.isHost) {
      replyAck(ack, { ok: false, error: { code: 'NOT_HOST', message: '僅主持人可關閉房間' } });
      return;
    }
    replyAck(ack, { ok: true });
    // V35 層級：關房只關狼人殺層。保留所有人登入與連線，清掉本局資料，
    // 廣播新狀態＋room_closed，前端回遊戲選擇頁，不回登入頁。
    engine.stop();
    clearAllTimers();
    resetAiMemory();
    resetState();
    broadcaster.broadcast();
    broadcaster.sendRoomClosed('host_closed', '主持人已關閉狼人殺房間');
  });

  // 狼人殺層離開：釋放座位、保留登入與連線，回遊戲選擇頁。
  on('leave_wolf', (...args: any[]) => {
    const { ack } = splitArgs(args);
    const playerId = socket.data.playerId;
    const state = getState();
    const seat = playerId ? findSeatByPlayerId(state, playerId) : undefined;
    if (seat && (state.phase === 'WAITING' || state.phase === 'GAME_OVER')) {
      const { index, isHost } = seat;
      releaseSeat(seat);
      compactSeatsAfterExit(state, index, isHost);
      clearSeatTtl(playerId as string);
    } else if (seat) {
      seat.presence = 'hub';
    }
    replyAck(ack, { ok: true });
    if (playerId) emitStateTo(socket.id, playerId);
    broadcaster.broadcast();
  });

  // ---- 個人離開／登出（任何階段）----
  // V16：遊戲中也允許離開（座位保留供同暱稱接回、主持移交在線者），
  // 不再因 PHASE_NOT_ALLOWED 讓已登出的人卡住房間。
  on('leave_room', (...args: any[]) => {
    const { ack } = splitArgs(args);
    const playerId = socket.data.playerId;
    replyAck(ack, { ok: true });
    if (playerId) detachPlayer(playerId);
    socket.data.playerId = undefined;
    socket.data.sessionId = undefined;
    socket.data.nickname = undefined;
  });

  // ---- 新增：主持人踢人（僅 WAITING）----
  on('kick_player', (...args: any[]) => {
    const { payload, ack } = splitArgs(args);
    const state = getState();
    const playerId = socket.data.playerId;
    const me = playerId ? findSeatByPlayerId(state, playerId) : undefined;
    if (!me?.isHost) {
      replyAck(ack, { ok: false, error: { code: 'NOT_HOST', message: '僅主持人可踢人' } });
      return;
    }
    if (state.phase !== 'WAITING') {
      replyAck(ack, { ok: false, error: { code: 'PHASE_NOT_ALLOWED', message: '遊戲進行中不開放踢人' } });
      return;
    }
    const targetId = payload?.playerId;
    if (typeof targetId !== 'string' || targetId.length === 0 || targetId.length > 64 || targetId === playerId) {
      replyAck(ack, { ok: false, error: { code: 'INVALID_TARGET', message: '目標不存在或不可踢除自己' } });
      return;
    }
    const target = findSeatByPlayerId(state, targetId);
    if (!target) {
      replyAck(ack, { ok: false, error: { code: 'INVALID_TARGET', message: '目標不存在' } });
      return;
    }
    const targetSessionId = targetId; // 座位 playerId 即該玩家的 sessionId
    const { index: kickIndex, isHost: kickWasHost, nickname: kickNick } = target;
    releaseSeat(target);
    if (state.phase === 'WAITING' || state.phase === 'GAME_OVER') compactSeatsAfterExit(state, kickIndex, kickWasHost);
    else ensureOnlineHost(state);
    clearSeatTtl(targetId);

    // DB：留在大廳的人也要知道誰被移出（比照小遊戲公告），不然座位默默消失。
    pushSystemLog(state, `${kickNick ?? '有位玩家'} 被主持人移出大廳。`);
    // V35 層級：被踢出狼人殺大廳，保留登入與連線，回遊戲選擇頁。
    const kickedMsg = '你已被主持人移出狼人殺大廳';
    io.sockets.sockets.forEach((s, id) => {
      if (s.data.sessionId === targetSessionId) broadcaster.sendKicked(id, kickedMsg);
    });
    broadcaster.broadcast();
    maybeScheduleIdle();
    replyAck(ack, { ok: true });
  });

  on('sit', g('sit', ({ playerId }, data) => {
    const state = getState();
    if (state.phase !== 'WAITING') { socket.emit('error', { code: 'PHASE_NOT_ALLOWED', message: '開局後不可更換座位' }); return; }
    const target = state.seats.find((s) => s.index === data.seatIndex);
    if (!target) { socket.emit('error', { code: 'INVALID_TARGET', message: '座位不存在' }); return; }
    if (target.playerId && target.playerId !== playerId) { socket.emit('error', { code: 'SEAT_FULL', message: '座位已滿' }); return; }
    const me = findSeatByPlayerId(state, playerId);
    const wasHost = me?.isHost === true;
    if (me) releaseSeat(me);
    target.playerId = playerId;
    target.nickname = socket.data.nickname ?? nicknameOf(state, playerId) ?? '玩家';
    target.online = true;
    target.ready = false;
    target.isAi = false; // V4：真人入座不得沿用上一個 AI 的標記
    target.aiTakeover = false;
    if (wasHost && !target.isHost) target.isHost = true; // Bug 7：主持人換座位不掉主持
    addSocketId(playerId, socket.id);
    clearSeatTtl(playerId as string);
    cancelIdleTimer();
    broadcaster.broadcast();
  }));

  on('stand', g('stand', ({ playerId }) => {
    const state = getState();
    if (state.phase !== 'WAITING') { socket.emit('error', { code: 'PHASE_NOT_ALLOWED', message: '開局後不可離座' }); return; }
    const me = findSeatByPlayerId(state, playerId);
    if (me) {
      const { index, isHost } = me;
      releaseSeat(me); // Bug 6：不清 socket.data.playerId，保留身分才能再 sit
      compactSeatsAfterExit(state, index, isHost); // V17：後面號碼往前補齊
    }
    broadcaster.broadcast();
    // 此人仍在線但未入座，保留 socket 對應才能收到後續 state_update；
    // 不因 stand 啟動 idle，離線殘留座位由 disconnect 的 idle 兜底。
  }));

  on('ready', g('ready', ({ playerId }, data) => {
    const state = getState();
    if (state.phase !== 'WAITING') return;
    const me = findSeatByPlayerId(state, playerId);
    if (!me || me.ready === data.ready) return; // V46：同值不重複廣播
    me.ready = data.ready;
    broadcaster.broadcast();
  }));

  on('claim_host', g('claim_host', ({ playerId }) => {
    const state = getState();
    if (state.phase !== 'WAITING') { socket.emit('error', { code: 'PHASE_NOT_ALLOWED', message: '僅等待階段可認領主持人' }); return; }
    const me = findSeatByPlayerId(state, playerId);
    if (!me) { socket.emit('error', { code: 'NOT_SEATED', message: '尚未入座' }); return; }
    const host = state.seats.find((s) => s.isHost);
    // Bug 8：無主持人，或主持人已離線，皆可接手（V16：online 旗標殘留但無活連線也算離線）
    if (host && host.online && hasLiveSocket(host.playerId)) {
      socket.emit('error', { code: 'NOT_HOST', message: '主持人仍在線，無法接手' }); return;
    }
    for (const s of state.seats) s.isHost = false;
    me.isHost = true;
    broadcaster.broadcast();
  }));

  on('set_config', g('set_config', ({ playerId }, data) => {
    const state = getState();
    if (state.phase !== 'WAITING') { socket.emit('error', { code: 'PHASE_NOT_ALLOWED', message: '開局後配置已凍結' }); return; }
    const me = findSeatByPlayerId(state, playerId);
    if (!me?.isHost) { socket.emit('error', { code: 'NOT_HOST', message: '僅主持人可修改配置' }); return; }
    const cfg = cloneConfig(data.config);
    if (!cfg) { socket.emit('error', { code: 'CONFIG_INVALID', message: '設定不合法' }); return; }
    cfg.sheriffEnabled = false; // Phase 1 強制關閉
    // V3 高階玩法：舊版前端可能不帶 soulSwap，缺省視為關閉。
    cfg.soulSwap = cfg.soulSwap === true;
    // V4：模式與輕量模式題目（舊版前端不帶 → 派對模式、題目空字串）。
    cfg.mode = cfg.mode === 'small' ? 'small' : 'standard';
    cfg.smallTopic = typeof cfg.smallTopic === 'string' ? cfg.smallTopic.slice(0, MAX_SMALL_TOPIC) : '';
    cfg.smallDiscussSeconds = clampSmallDiscussSeconds(cfg.smallDiscussSeconds);
    // DB：與現行草稿完全相同就不重廣播（連點／重送不放大流量）。
    if (JSON.stringify(cfg) === JSON.stringify(state.configDraft)) return;
    state.configDraft = cfg;
    broadcaster.broadcast();
  }));

  on('start_game', g('start_game', ({ playerId }) => {
    const state = getState();
    const me = findSeatByPlayerId(state, playerId);
    if (!me?.isHost) { socket.emit('error', { code: 'NOT_HOST', message: '僅主持人可開局' }); return; }
    const check = canStartGame(state);
    if (!check.ok) {
      socket.emit('error', { code: 'NOT_READY', message: check.reason ?? '尚不符合開局條件' });
      return;
    }
    resetAiMemory(); // 新的一局：清空上一局的 AI 推理記憶
    for (const s of seatedPlayers(state)) s.presence = 'wolf';
    engine.startFromWaiting(); // 自己做 config 快照、發牌、進 NIGHT_GUARD
  }));

  on('reset_game', g('reset_game', ({ playerId }) => {
    const state = getState();
    if (state.phase !== 'GAME_OVER') {
      socket.emit('error', { code: 'PHASE_NOT_ALLOWED', message: '僅遊戲結束後可回到等待大廳' }); return;
    }
    const me = findSeatByPlayerId(state, playerId);
    if (!me) { socket.emit('error', { code: 'NOT_SEATED', message: '尚未入座' }); return; }
    // CO：比照誰是臥底/大富翁僅主持人可重開。舊版任一入座者（甚至出局者）
    // 按「再來一局」就立刻清掉全場結算名單與聊天，別人還沒看完就沒了。
    // 主持人斷線時 GAME_OVER 座位寬限保留、主持立刻移交在線者，不會卡死。
    if (!me.isHost) { socket.emit('error', { code: 'NOT_HOST', message: '僅主持人可回大廳再開一局' }); return; }
    resetAiMemory(); // 回到大廳：清空 AI 推理記憶
    engine.apply({ type: 'RESET_GAME' });
  }));

  on('night_action', g('night_action', ({ playerId }, data) => {
    const state = getState();
    const actorSeat = findSeatByPlayerId(state, playerId);
    // V4 資安修正：已出局玩家不得再執行任何夜間技能（死者女巫仍可下毒、死者守衛仍可守人）。
    if (!actorSeat || actorSeat.alive !== true) {
      socket.emit('error', { code: 'PHASE_NOT_ALLOWED', message: '你已出局，無法行動' }); return;
    }
    // v3 獄卒：被關押者當夜所有夜間技能一律靜默忽略（不回錯誤、不執行 handler，
    // 避免洩漏被關押狀態）。仍標記已提交並觸發 onActionComplete，讓夜晚流程不被卡住。
    if (state.nightActions.jailTarget === playerId) {
      state.nightSubmitted[playerId] = true;
      engine.onActionComplete();
      return;
    }
    const role = actorSeat.role;
    if (!role || !roleCanAct(state.phase, role, state)) { // DG：帶 state，丘比特第 2 夜起正確拒絕
      socket.emit('error', { code: 'PHASE_NOT_ALLOWED', message: '目前不是你的夜間行動階段' }); return;
    }
    // 同一夜只能提交一次（防止女巫同夜先解毒再下毒；女巫兩瓶藥跨夜仍可各自使用）。
    if (state.nightSubmitted[playerId] === true) {
      socket.emit('error', role === 'witch'
        ? { code: 'WITCH_DOUBLE_USE', message: '同夜不可同時使用解藥與毒藥' }
        : { code: 'ALREADY_USED', message: '本夜已送出過行動' });
      return;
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
      // 註：這裡只檢查「該瓶藥是否已用過」。同夜不可雙用已由上面的
      // nightSubmitted 單次提交檢查擋下；舊版把「另一瓶藥用過」也當成同夜雙用，
      // 導致第 1 夜用解藥後，之後每一夜的毒藥都被誤擋（已修正）。
    }
    engine.apply({ type: 'NIGHT_ACTION', actorId: playerId, role, targetId: data.targetId ?? null, action: data.action });
    engine.onActionComplete();
  }));

  on('speak', g('speak', ({ playerId }, data) => {
    const state = getState();
    const allowed = assertSpeakAllowed(state, playerId);
    if (!allowed.ok) { socket.emit('error', { code: allowed.code!, message: allowed.message! }); return; }
    const now = Date.now();
    if (throttled(lastSpeakByPlayer, playerId, SPEECH_THROTTLE_MS)) return; // 靜默丟棄
    const msg: ChatMessage = {
      channel: 'public_speech', senderId: playerId, nickname: nicknameOf(state, playerId),
      text: data.text, ts: now,
    };
    pushMessage(state, msg);
    // AS 增量聊天：只送 message 增量（前端合併去重、重連 join 全量校準）。
    broadcaster.broadcastMessage(msg);
    // V20 輕量自由討論：被點名的 AI 會回覆（節流在 maybeAiDiscussReplies）。
    if (state.phase === 'SMALL_DISCUSS') maybeAiDiscussReplies(msg);
    // 注意：發言不推進輪次，只靠 end_speech 或逾時
  }));

  on('force_advance', g('force_advance', ({ playerId }) => {
    const state = getState();
    const me = findSeatByPlayerId(state, playerId);
    if (!me?.isHost) { socket.emit('error', { code: 'NOT_HOST', message: '僅主持人可強制換人' }); return; }
    if (state.phase !== 'DAY_SPEECH' && state.phase !== 'LAST_WORDS') {
      socket.emit('error', { code: 'PHASE_NOT_ALLOWED', message: '目前不是發言階段' }); return;
    }
    engine.apply({ type: state.phase === 'LAST_WORDS' ? 'LAST_WORDS_NEXT' : 'SPEECH_NEXT' });
  }));

  on('end_speech', g('end_speech', ({ playerId }) => {
    const state = getState();
    // DH：只在發言／遺言階段可結束。舊版只驗持麥者，決鬥／遺言後殘留的
    // currentSpeakerId 可在 CHECK_WIN／HUNTER_SHOOT 送 end_speech 跳階段。
    if (state.phase !== 'DAY_SPEECH' && state.phase !== 'LAST_WORDS') {
      socket.emit('error', { code: 'PHASE_NOT_ALLOWED', message: '目前不是發言階段' }); return;
    }
    if (state.currentSpeakerId !== playerId) {
      socket.emit('error', { code: 'NOT_YOUR_TURN', message: '不是你的發言輪次' }); return;
    }
    engine.apply({ type: state.phase === 'LAST_WORDS' ? 'LAST_WORDS_NEXT' : 'SPEECH_NEXT' });
  }));

  on('vote', g('vote', ({ playerId }, data) => {
    const state = getState();
    // V4 資安修正：投票只能在投票階段、且只有存活玩家可投；目標必須是存活玩家
    // （PK 時必須是候選人）。避免「全投已死者」讓當日無人出局、或假 id 卡遺言。
    if (state.phase !== 'DAY_VOTE' && state.phase !== 'EXILE_PK') {
      socket.emit('error', { code: 'PHASE_NOT_ALLOWED', message: '目前不是投票階段' }); return;
    }
    const voter = findSeatByPlayerId(state, playerId);
    if (!voter || voter.alive !== true) {
      socket.emit('error', { code: 'PHASE_NOT_ALLOWED', message: '你已出局，無法投票' }); return;
    }
    if (state.idiotRevealed[playerId]) {
      socket.emit('error', { code: 'PHASE_NOT_ALLOWED', message: '你已翻牌，失去投票權' }); return;
    }
    if (playerId in state.votes) {
      socket.emit('error', { code: 'ALREADY_VOTED', message: '已投票，送出後不可改票' }); return;
    }
    const targetId: string | null = data.targetId ?? null;
    if (targetId !== null) {
      const target = findSeatByPlayerId(state, targetId);
      if (!target || target.alive !== true) {
        socket.emit('error', { code: 'INVALID_TARGET', message: '只能投給存活玩家' }); return;
      }
      if (state.phase === 'EXILE_PK' && !state.pkCandidates.includes(targetId)) {
        socket.emit('error', { code: 'INVALID_TARGET', message: 'PK 只能投給候選人' }); return;
      }
    }
    const evt = state.phase === 'EXILE_PK' ? 'PK_VOTE' : 'VOTE';
    engine.apply({ type: evt, voterId: playerId, targetId } as any);
    engine.onActionComplete();
  }));

  // V20：玩家目前位置（遊戲室主頁 hub／狼人殺 wolf），供主頁卡片人數計算。
  on('set_presence', g('set_presence', ({ playerId }, data) => {
    const state = getState();
    const seat = findSeatByPlayerId(state, playerId);
    if (!seat) return;
    const loc = (['wolf', 'undercover', 'monopoly'] as const).includes(data.location) ? data.location : 'hub';
    if (seat.presence !== loc) {
      seat.presence = loc;
      broadcaster.broadcast();
    }
  }));

  // V20 輕量夜晚行動（真人）：驗證在 game transition，非法行動不標記已行動。
  // EW：補 ack。舊版無 ack，前端送出就鎖面板，行動被拒（步驟已逾時／
  // 目標不合法）時玩家只看到「已送出」卻無法重試。ack 以實際生效為準：
  // 已標記已行動、或步驟已推進（phaseToken 變）才算 ok。
  on('small_night_action', (...args: any[]) => {
    const { payload, ack } = splitArgs(args);
    const fail = (code: string, message: string) => {
      socket.emit('error', { code, message });
      replyAck(ack, { ok: false, error: { code, message } });
    };
    const checked = validatePayload('small_night_action', payload);
    if (!checked.ok) { fail('INVALID_INPUT', checked.reason ?? '輸入不合法'); return; }
    const playerId = socket.data.playerId;
    if (!playerId) { fail('NO_SESSION', '尚未加入房間'); return; }
    const state = getState();
    if (state.phase !== 'SMALL_NIGHT') {
      fail('PHASE_NOT_ALLOWED', '目前不是輕量夜晚階段'); return;
    }
    const data = checked.value ?? {};
    const tokenBefore = state.phaseToken;
    engine.apply({
      type: 'SMALL_NIGHT_ACTION', actorId: playerId, action: data.action,
      targetId: data.targetId ?? undefined, targetIds: data.targetIds,
      centerIndex: data.centerIndex, centerIndexes: data.centerIndexes,
    });
    const after = getState();
    if (after.phaseToken !== tokenBefore || after.smallActed[playerId] === true) {
      replyAck(ack, { ok: true });
    } else {
      fail('INVALID_ACTION', '行動不合法或已過期，請重新選擇');
    }
  });

  // V20 輕量討論：主持人提前結束進投票。EW：同補 ack。
  on('small_end_discussion', (...args: any[]) => {
    const { payload, ack } = splitArgs(args);
    const fail = (code: string, message: string) => {
      socket.emit('error', { code, message });
      replyAck(ack, { ok: false, error: { code, message } });
    };
    const checked = validatePayload('small_end_discussion', payload);
    if (!checked.ok) { fail('INVALID_INPUT', checked.reason ?? '輸入不合法'); return; }
    const playerId = socket.data.playerId;
    if (!playerId) { fail('NO_SESSION', '尚未加入房間'); return; }
    const state = getState();
    const me = findSeatByPlayerId(state, playerId);
    if (!me?.isHost) { fail('NOT_HOST', '僅主持人可結束討論'); return; }
    if (state.phase !== 'SMALL_DISCUSS') {
      fail('PHASE_NOT_ALLOWED', '目前不是討論階段'); return;
    }
    engine.apply({ type: 'SMALL_DISCUSS_END' });
    if (getState().phase === 'DAY_VOTE') replyAck(ack, { ok: true });
    else fail('PHASE_NOT_ALLOWED', '目前不是討論階段');
  });

  on('hunter_shoot', g('hunter_shoot', ({ playerId }, data) => {
    const state = getState();
    if (state.phase !== 'HUNTER_SHOOT' || state.hunterPending !== playerId) {
      socket.emit('error', { code: 'PHASE_NOT_ALLOWED', message: '目前不是你可開槍的時機' }); return;
    }
    engine.apply({ type: 'HUNTER_SHOOT', shooterId: playerId, targetId: data.targetId ?? null });
  }));

  on('chat_dead', g('chat_dead', ({ playerId }, data) => {
    const state = getState();
    const allowed = assertDeadChatAllowed(state, playerId);
    if (!allowed.ok) { socket.emit('error', { code: allowed.code!, message: allowed.message! }); return; }
    // V4 資安修正：死者頻道也要節流，避免單一死者洗版放大廣播。
    // DU：先權限後節流（被拒不消耗額度），且與幽靈頻道分開計。
    if (throttled(lastChatByPlayer, `dead:${playerId}`, 1000)) return;
    const msg: ChatMessage = {
      channel: 'dead_chat', senderId: playerId, nickname: nicknameOf(state, playerId),
      text: data.text, ts: Date.now(),
    };
    pushMessage(state, msg);
    // dead_chat 只送已出局者（由 broadcaster 依視角裁剪）；AS：只送增量。
    broadcaster.broadcastMessage(msg);
  }));

  // ---- 第二階段角色主動技能（5 個新事件）----
  // 這些事件都需要把 SkillAck 回給前端；withGuard 的 fn 只收 (ctx, data)，
  // 拿不到 listener 的第二個參數 ack，故改用直接 listener 並自行呼叫
  // validatePayload（白名單在 security.ts 已補齊，確實會生效），不改 withGuard 簽名。
  type SkillCtx = { state: RoomState; playerId: string; data: any };
  type SkillError = { code: string; message: string };
  const skillFailed = (ack: ((r: SkillAck) => void) | undefined, e: SkillError) => {
    replyAck(ack, { ok: false, error: { code: e.code, message: e.message } });
  };
  const skillHandler = (
    ev: string,
    payload: unknown,
    ack: ((r: SkillAck) => void) | undefined,
    verify: (ctx: SkillCtx) => SkillError | null,
    run: (ctx: SkillCtx) => void,
  ): void => {
    const checked = validatePayload(ev, payload);
    if (!checked.ok) {
      skillFailed(ack, { code: 'INVALID_INPUT', message: checked.reason ?? '輸入不合法' });
      return;
    }
    const playerId = socket.data.playerId;
    if (!playerId) {
      skillFailed(ack, { code: 'NO_SESSION', message: '尚未加入房間' });
      return;
    }
    const ctx: SkillCtx = { state: getState(), playerId, data: checked.value ?? {} };
    const err = verify(ctx);
    if (err) { skillFailed(ack, err); return; }
    run(ctx);
    replyAck(ack, { ok: true });
  };
  /** 角色不符／已出局 → NOT_YOUR_ROLE；階段不符 → PHASE_NOT_ALLOWED。 */
  const selfSeatAlive = (state: RoomState, playerId: string, role: string): SkillError | null => {
    const seat = findSeatByPlayerId(state, playerId);
    if (!seat || seat.role !== role) return { code: 'NOT_YOUR_ROLE', message: '你的角色無法使用此技能' };
    if (seat.alive !== true) return { code: 'NOT_YOUR_ROLE', message: '你目前已出局，無法使用技能' };
    return null;
  };
  /** 目標須為存活的他人。 */
  const livingOther = (state: RoomState, targetId: string, selfId: string): boolean => {
    if (targetId === selfId) return false;
    const seat = findSeatByPlayerId(state, targetId);
    return !!seat && seat.alive === true;
  };
  /** 目標是否存活（不排除自己；結算邏輯會自行忽略無效目標）。 */
  const livingSeat = (state: RoomState, targetId: string): boolean => {
    const seat = findSeatByPlayerId(state, targetId);
    return !!seat && seat.alive === true;
  };

  on('knight_duel', (...args: any[]) => {
    const { payload, ack } = splitArgs(args);
    skillHandler('knight_duel', payload, ack, ({ state, playerId, data }) => {
      const roleErr = selfSeatAlive(state, playerId, 'knight');
      if (roleErr) return roleErr;
      if (state.phase !== 'DAY_SPEECH') return { code: 'PHASE_NOT_ALLOWED', message: '僅白天發言階段可發起決鬥' };
      if (state.knightDuelUsed[playerId]) return { code: 'ALREADY_USED', message: '騎士決鬥每局僅能使用一次' };
      if (!livingOther(state, data.targetId, playerId)) return { code: 'INVALID_TARGET', message: '請選擇一名存活的其他玩家' };
      return null;
    }, ({ playerId, data }) => {
      engine.apply({ type: 'KNIGHT_DUEL', actorId: playerId, targetId: data.targetId });
    });
  });

  on('elder_silence', (...args: any[]) => {
    const { payload, ack } = splitArgs(args);
    skillHandler('elder_silence', payload, ack, ({ state, playerId, data }) => {
      const roleErr = selfSeatAlive(state, playerId, 'elder');
      if (roleErr) return roleErr;
      if (state.phase !== 'DAY_SPEECH') return { code: 'PHASE_NOT_ALLOWED', message: '僅白天發言階段可發起禁言' };
      if (state.elderSilenceUsed[playerId]) return { code: 'ALREADY_USED', message: '禁言技能每局僅能使用一次' };
      if (!livingOther(state, data.targetId, playerId)) return { code: 'INVALID_TARGET', message: '請選擇一名存活的其他玩家' };
      return null;
    }, ({ playerId, data }) => {
      engine.apply({ type: 'ELDER_SILENCE', actorId: playerId, targetId: data.targetId });
    });
  });

  on('white_wolf_explode', (...args: any[]) => {
    const { payload, ack } = splitArgs(args);
    skillHandler('white_wolf_explode', payload, ack, ({ state, playerId, data }) => {
      const roleErr = selfSeatAlive(state, playerId, 'white_wolf_king');
      if (roleErr) return roleErr;
      if (state.phase !== 'DAY_SPEECH' && state.phase !== 'DAY_VOTE') {
        return { code: 'PHASE_NOT_ALLOWED', message: '僅白天發言或投票階段可自爆' };
      }
      if (state.whiteWolfExploded) return { code: 'ALREADY_USED', message: '白狼王已自爆過' };
      const targetId: string | null = data.targetId ?? null;
      if (targetId !== null && !livingOther(state, targetId, playerId)) {
        return { code: 'INVALID_TARGET', message: '請選擇一名存活的其他玩家，或選擇不帶人' };
      }
      return null;
    }, ({ playerId, data }) => {
      engine.apply({ type: 'WHITE_WOLF_EXPLODE', actorId: playerId, targetId: data.targetId ?? null });
    });
  });

  on('cupid_link', (...args: any[]) => {
    const { payload, ack } = splitArgs(args);
    skillHandler('cupid_link', payload, ack, ({ state, playerId, data }) => {
      const roleErr = selfSeatAlive(state, playerId, 'cupid');
      if (roleErr) return roleErr;
      if (state.phase !== 'NIGHT_GUARD') return { code: 'PHASE_NOT_ALLOWED', message: '僅第一夜守衛階段可連結情侶' };
      if (state.round !== 1) return { code: 'PHASE_NOT_ALLOWED', message: '情侶僅能在第一夜連結' };
      if (state.lovers) return { code: 'ALREADY_USED', message: '本局情侶已連結' };
      const a: string = data.firstId;
      const b: string = data.secondId;
      if (a === b) return { code: 'INVALID_LOVERS', message: '兩名情侶必須為不同玩家' };
      // 契約「皆可為任意玩家」：只要求存活且不同，不額外排除丘比特自己
      // （game.ts 的 CUPID_LINK 結算亦未排除自己，驗證不比結算更嚴格）。
      if (!livingSeat(state, a) || !livingSeat(state, b)) {
        return { code: 'INVALID_TARGET', message: '兩名情侶都必須是存活的玩家' };
      }
      return null;
    }, ({ state, playerId, data }) => {
      engine.apply({ type: 'CUPID_LINK', actorId: playerId, firstId: data.firstId, secondId: data.secondId });
      // 讓 allActionsSubmitted 判定丘比特已完成，避免卡住 NIGHT_GUARD。
      state.nightSubmitted[playerId] = true;
      engine.onActionComplete();
    });
  });

  on('designate_substitute', (...args: any[]) => {
    const { payload, ack } = splitArgs(args);
    skillHandler('designate_substitute', payload, ack, ({ state, playerId, data }) => {
      const me = findSeatByPlayerId(state, playerId);
      if (!me?.isHost) return { code: 'NOT_HOST', message: '僅主持人可指定替補村民' };
      if (state.phase !== 'WAITING') return { code: 'PHASE_NOT_ALLOWED', message: '僅等待大廳可指定替補村民' };
      if (!findSeatByPlayerId(state, data.playerId)) return { code: 'INVALID_TARGET', message: '請選擇一位已入座玩家' };
      return null;
    }, ({ state, data }) => {
      // DB：重複指定同一人是 no-op，不重廣播。
      if (state.substituteId === data.playerId) return;
      // GameEvent 的 playerId 是「被指定者」。
      engine.apply({ type: 'DESIGNATE_SUBSTITUTE', playerId: data.playerId });
    });
  });

  // ---- v3：大廳聊天室（WAITING）----
  // chat_lobby 協定無 ack，沿用既有 `on + g` 組合：on 提供 try/catch，
  // g（withGuard）負責 validatePayload 白名單與 NO_SESSION 檢查。
  // ---- V3 第 20/21 項：主持人加入／移除 AI 陪玩 ----
  on('fill_ai', (...args: any[]) => {
    const { payload, ack } = splitArgs(args);
    const state = getState();
    const me = socket.data.playerId ? findSeatByPlayerId(state, socket.data.playerId) : undefined;
    if (!me?.isHost) {
      replyAck(ack, { ok: false, error: { code: 'NOT_HOST', message: '僅主持人可加入 AI' } });
      return;
    }
    if (state.phase !== 'WAITING') {
      replyAck(ack, { ok: false, error: { code: 'PHASE_NOT_ALLOWED', message: '僅等待大廳可加入 AI' } });
      return;
    }
    // V46 安全稽核：fill_ai 原本繞過 validatePayload，personaIds 無上限。
    const checkedFill = validatePayload('fill_ai', payload ?? {});
    if (!checkedFill.ok) {
      replyAck(ack, { ok: false, error: { code: 'INVALID_INPUT', message: checkedFill.reason ?? '輸入不合法' } });
      return;
    }
    const requested: string[] = checkedFill.value.personaIds;
    // 未指定就依序把 9 位角色補滿空位。
    const ids = requested.length > 0 ? requested : publicAiRoster().map((p) => p.id);
    // V4：輕量模式最多補到 4 人（3～4 人為該模式的合法範圍），派對模式補到 10 人。
    const aiMaxSeats = state.configDraft.mode === 'small' ? SMALL_MAX_PLAYERS : undefined;
    const added = fillWithAi(state, ids, aiMaxSeats);
    if (added === 0) {
      replyAck(ack, { ok: false, error: { code: 'INVALID_TARGET', message: '沒有可加入的 AI 或座位已滿' } });
      return;
    }
    // 加了 AI 後自動把板子人數對齊座位數，主持人不必再手動改配置就能開局。
    // 補齊規則：至少 1 狼、不可全狼（第 9 項）；其餘缺口補村民。
    const n = seatedPlayers(state).length;
    const cfg = state.configDraft;
    let total = configTotal(cfg);
    // V4：輕量模式由伺服端自動配牌，不需要也不應該調整角色草稿。
    if (cfg.mode !== 'small' && total < n) {
      const wolves = cfg.roles.filter((r) => ROLE_BY_ID[r.roleId]?.camp === 'wolf')
        .reduce((a, r) => a + r.count, 0);
      if (wolves === 0) {
        const w = cfg.roles.find((r) => r.roleId === 'werewolf');
        if (w) w.count += 1; else cfg.roles.push({ roleId: 'werewolf', count: 1 });
        total += 1;
      }
      const v = cfg.roles.find((r) => r.roleId === 'villager');
      const need = n - total;
      if (need > 0) {
        if (v) v.count += need; else cfg.roles.push({ roleId: 'villager', count: need });
      }
    }
    // 註：只在「人數不足」時自動補齊，不主動縮減既有配置。
    // 原因是 AI 可能分次加入，中途縮減會讓主持人已設好的板子被反覆改動；
    // 人數超出時由主持人自行調整（前端會提示總數不符）。
    broadcaster.broadcast();
    replyAck(ack, { ok: true });
  });

  on('clear_ai', (...args: any[]) => {
    const { ack } = splitArgs(args);
    const state = getState();
    const me = socket.data.playerId ? findSeatByPlayerId(state, socket.data.playerId) : undefined;
    if (!me?.isHost) {
      replyAck(ack, { ok: false, error: { code: 'NOT_HOST', message: '僅主持人可移除 AI' } });
      return;
    }
    if (state.phase !== 'WAITING') {
      replyAck(ack, { ok: false, error: { code: 'PHASE_NOT_ALLOWED', message: '僅等待大廳可移除 AI' } });
      return;
    }
    const removed = clearAiSeats(state);
    broadcaster.broadcast();
    replyAck(ack, removed > 0 ? { ok: true } : { ok: false, error: { code: 'INVALID_TARGET', message: '目前沒有 AI 座位' } });
  });

  on('chat_lobby', g('chat_lobby', ({ playerId }, data) => {
    const state = getState();
    const allowed = assertLobbyChatAllowed(state, playerId);
    if (!allowed.ok) {
      socket.emit('error', { code: allowed.code!, message: allowed.message! });
      return;
    }
    const now = Date.now();
    // 大廳聊天僅在 WAITING、遊戲發言僅在白天階段，兩者不會同時發生，
    // 故共用同一個節流旗標不會互相干擾。
    if (throttled(lastSpeakByPlayer, playerId, SPEECH_THROTTLE_MS)) return;
    const msg: ChatMessage = {
      channel: 'lobby_chat', senderId: playerId, nickname: nicknameOf(state, playerId),
      text: data.text, ts: now,
    };
    pushMessage(state, msg);
    // AS 增量聊天：只送 message 增量（前端合併去重、重連 join 全量校準）。
    broadcaster.broadcastMessage(msg);
  }));

  // ---- v3：幽靈私聊 ----
  // ghost_talk 有 ack，故用 on + splitArgs + skillHandler（不走 g，因 g 拿不到 ack）；
  // skillHandler 會自行跑 validatePayload 白名單，並統一回 SkillAck。
  on('ghost_talk', (...args: any[]) => {
    const { payload, ack } = splitArgs(args);
    skillHandler('ghost_talk', payload, ack, ({ state, playerId, data }) => {
      const roleErr = selfSeatAlive(state, playerId, 'ghost');
      if (roleErr) return roleErr;
      // 規則 6：白天非結算階段才可發起
      if (state.phase !== 'DAY_SPEECH' && state.phase !== 'LAST_WORDS' && state.phase !== 'DAY_VOTE') {
        return { code: 'PHASE_NOT_ALLOWED', message: '僅白天階段可發起幽靈對話' };
      }
      if (state.ghostUsed[playerId]) return { code: 'ALREADY_USED', message: '幽靈對話每局僅能使用一次' };
      if (state.ghostPair !== null) return { code: 'ALREADY_USED', message: '本局幽靈對話已建立' };
      const targetId: string = data.targetId;
      if (targetId === playerId) return { code: 'INVALID_TARGET', message: '不可指定自己' };
      const target = findSeatByPlayerId(state, targetId);
      if (!target || target.alive !== false) {
        return { code: 'INVALID_TARGET', message: '請選擇一名已出局的玩家' };
      }
      return null;
    }, ({ state, playerId, data }) => {
      const targetId: string = data.targetId;
      state.ghostUsed[playerId] = true;
      const pair: [string, string] = [playerId, targetId];
      state.ghostPair = pair;
      state.ghostChatOpen = true;
      // 刻意不 push 任何 system_log，避免洩漏幽靈與通靈對象。
      broadcaster.broadcast();
    });
  });

  // ghost_reply 協定無 ack，沿用 on + g（validatePayload + NO_SESSION）。
  on('ghost_reply', g('ghost_reply', ({ playerId }, data) => {
    const state = getState();
    const allowed = assertGhostChatAllowed(state, playerId);
    if (!allowed.ok) {
      socket.emit('error', { code: allowed.code!, message: allowed.message! });
      return;
    }
    if (throttled(lastChatByPlayer, `ghost:${playerId}`, 1000)) return; // DU：先權限後節流、頻道分開計
    const pair = state.ghostPair;
    if (!pair) return; // helper 已擋，此為防禦性檢查
    const msg: ChatMessage = {
      channel: 'ghost_chat', senderId: playerId, nickname: nicknameOf(state, playerId),
      text: data.text, ts: Date.now(), ghostViewers: pair,
    };
    pushMessage(state, msg);
    // AS 增量聊天：只送 message 增量（前端合併去重、重連 join 全量校準）。
    broadcaster.broadcastMessage(msg);
  }));

  // ---- 誰是臥底 / 大富翁 ----
  const mini = (fn: (pid: string, nick: string, payload: any) => unknown) => (...args: any[]) => {
    const { payload, ack } = splitArgs(args);
    const pid = socket.data.playerId;
    const nick = socket.data.nickname;
    if (!pid || !nick) { replyAck(ack, { ok: false, error: { code: 'NO_SESSION', message: '尚未登入' } }); return; }
    const result = fn(pid, nick, payload ?? {});
    if (result && typeof result === 'object' && 'ok' in (result as object)) replyAck(ack, result);
  };
  on('uc_enter', mini((pid, nick) => games.ucEnter(pid, nick, socket.id)));
  on('uc_leave', mini((pid) => games.ucLeave(pid)));
  on('uc_ready', mini((pid, _n, p) => games.ucReady(pid, p.ready === true)));
  on('uc_fill_ai', mini((pid) => games.ucFillAi(pid)));
  on('uc_clear_ai', mini((pid) => games.ucClearAi(pid)));
  on('uc_start', mini((pid) => games.ucStartGame(pid)));
  // DM：型別不對不可默默轉換——舊版 uc_vote 缺 targetId/型別錯會變成
  // 棄票並鎖定（送出不可改票），uc_describe 物件會變 "[object Object]" 當描述送出。
  on('uc_describe', mini((pid, _n, p) => games.ucDescribe(pid, typeof p.text === 'string' ? p.text : '')));
  on('uc_vote', mini((pid, _n, p) => games.ucVote(pid,
    typeof p.targetId === 'string' || p.targetId === null ? p.targetId : '__invalid_target__')));
  on('uc_chat', mini((pid, _n, p) => games.ucChat(pid, typeof p.text === 'string' ? p.text : '')));
  on('uc_kick', mini((pid, _n, p) => games.ucKick(pid, String(p.playerId ?? ''))));
  on('uc_close', mini((pid) => games.ucClose(pid)));
  on('uc_reset', mini((pid) => games.ucReset(pid)));
  on('mp_enter', mini((pid, nick) => games.mpEnter(pid, nick, socket.id)));
  on('mp_leave', mini((pid) => games.mpLeave(pid)));
  on('mp_ready', mini((pid, _n, p) => games.mpReady(pid, p.ready === true)));
  on('mp_fill_ai', mini((pid) => games.mpFillAi(pid)));
  on('mp_clear_ai', mini((pid) => games.mpClearAi(pid)));
  on('mp_set_speed', mini((pid, _n, p) => games.mpSetSpeed(pid, p.speed)));
  on('mp_start', mini((pid) => games.mpStartGame(pid)));
  on('mp_roll', mini((pid) => games.mpRollDice(pid)));
  on('mp_buy', mini((pid, _n, p) => games.mpBuyChoice(pid, p.buy === true)));
  on('mp_build', mini((pid, _n, p) => games.mpBuildHouse(pid, Number(p.tileIndex))));
  on('mp_end_turn', mini((pid) => games.mpEndTurn(pid)));
  on('mp_jail_choice', mini((pid, _n, p) => games.mpJail(pid, p.choice)));
  on('mp_chat', mini((pid, _n, p) => games.mpChat(pid, typeof p.text === 'string' ? p.text : ''))); // DU：型別不對不轉字串進聊天
  on('mp_kick', mini((pid, _n, p) => games.mpKick(pid, String(p.playerId ?? ''))));
  on('mp_close', mini((pid) => games.mpClose(pid)));
  on('mp_reset', mini((pid) => games.mpReset(pid)));

  on('heartbeat', () => {
    const state = getState();
    if (state.phase !== 'WAITING' || seatedPlayers(state).length === 0) return; // 遊戲中不增加保活流量
    state.lastActiveAt = Date.now();
    socket.emit('heartbeat_ack', { ts: Date.now() });
  });

  on('disconnect', () => {
    // connLimiter 自行在 middleware 內掛 disconnect 遞減，這裡不可再呼叫 onDisconnect。
    const playerId = socket.data.playerId;
    if (playerId) {
      const remaining = removeSocketId(playerId, socket.id);
      const state = getState();
      if (remaining > 0) {
        // 同一玩家還有其他分頁在線：不可標離線，也不可啟動持麥寬限／座位 TTL。
        const seat = findSeatByPlayerId(state, playerId);
        if (seat) seat.online = true;
        broadcaster.broadcast();
        return;
      }
      const seat = findSeatByPlayerId(state, playerId);
      if (seat && (state.phase === 'WAITING' || state.phase === 'GAME_OVER')) {
        // CV：等待／結算短暫斷線保留座位寬限（WAITING_SEAT_TTL_MS，預設 30 秒），
        // 重新整理／切 App／網路閃斷回來接回原座位號碼，不再一斷線就被補號擠掉。
        // 配合主持移交：主持斷線立刻交給在線真人（ensureOnlineHost），大廳不卡；
        // 原主持寬限內回來不搶回（已有在線主持時），無人在線才保留原主持。
        // 清 ready：離線座位不能被開進局（canStart 查真人 ready），回來要重新準備；
        // 主持不等寬限也可直接踢離線座位。明確離開／登出走 detachPlayer，仍立即釋座。
        const wasOnline = seat.online;
        seat.online = false;
        seat.ready = false;
        ensureOnlineHost(state);
        scheduleSeatTtl(playerId);
        if (wasOnline) {
          pushSystemLog(state, `${seat.nickname ?? '有位玩家'} 連線中斷，座位保留 ${Math.round(WAITING_SEAT_TTL_MS / 1000)} 秒。`);
        }
      }
      games.onDetach(playerId);
      if (seat && state.phase !== 'WAITING' && state.phase !== 'GAME_OVER') {
        // V17：遊戲進行中突然消失，帳號/座位留著，由 AI 操控並標示。
        const wasOnline = seat.online;
        seat.online = false;
        seat.aiTakeover = true;
        ensureOnlineHost(state);
        scheduleSeatTtl(playerId); // CV：對局中只重排檢查，回到大廳仍離線才釋座
        cancelSpeakerGrace(playerId);
        // CJ：斷線要公告（座位保留＋AI 接管），重複斷線事件不重複洗版。
        if (wasOnline) pushSystemLog(state, `${seat.nickname ?? '有位玩家'} 連線中斷，座位保留，暫由 AI 接管。`);
        driveAi(state.phase);
      }
    }
    maybeScheduleIdle();
    broadcaster.broadcast();
  });
});

// Express 錯誤處理（必須在所有 route 之後）：先前沒有這層，body 解析失敗
// （畸形 JSON／超過 16kb）與 sendFile 失敗走 Express 預設 HTML 錯誤頁，
// dev 還會把 stack 印給用戶端。改回固定 JSON、不洩漏細節；
// 用戶端錯誤（4xx）只記 warn（method+path，不含 query，避免敏感參數進 log），
// 伺服器錯誤記完整 stack。
app.use((err: unknown, req: import('express').Request, res: import('express').Response, next: import('express').NextFunction) => {
  const e = err as { status?: unknown; statusCode?: unknown; type?: unknown };
  const rawStatus = typeof e?.status === 'number' ? e.status
    : typeof e?.statusCode === 'number' ? e.statusCode : 500;
  const status = rawStatus >= 400 && rawStatus < 600 ? rawStatus : 500;
  if (res.headersSent) { next(err); return; }
  if (status < 500) {
    logWarn('http', `${req.method} ${sanitizeLogText(req.path, 200)} -> ${status}`);
    res.status(status).json({ code: status === 413 ? 'PAYLOAD_TOO_LARGE' : 'BAD_REQUEST', message: '請求格式不正確' });
    return;
  }
  logError('http', err);
  res.status(500).json({ code: 'INTERNAL', message: '伺服器錯誤' });
});

// 最後防線：單一 socket listener 的未預期例外不得讓整個 Node process 崩潰。
// 真正原因仍應修掉（見各 handler 的 safeAck），這裡只避免「一個惡意/畸形封包打掛全站」。
// BQ：改記完整 stack（脫敏後），否則線上出事只剩一句 message 無法定位。
process.on('uncaughtException', (err) => { logError('uncaughtException', err); });
process.on('unhandledRejection', (err) => { logError('unhandledRejection', err); });

// HTTP 層錯誤：listen 失敗（EADDRINUSE 等）要明確 log 並以非 0 結束，
// 讓平台知道啟動失敗、重啟，而不是掛著假裝活著；畸形請求（clientError）
// 只記代號並回 400 斷線，不把原始請求內容寫進 log。
httpServer.on('error', (err) => {
  logError('http-server', err);
  if (!httpServer.listening) process.exit(1);
});
httpServer.on('clientError', (err, socket) => {
  logWarn('http-clientError', `code=${(err as { code?: string }).code ?? 'unknown'}`);
  if (socket.writable) socket.end('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n');
  else socket.destroy();
});

// 優雅關機（Render 部署/重啟送 SIGTERM）：先讓 health 回 503 停止導流，
// 停上帝與計時器、斷開 socket、關 HTTP；5 秒未關完強制結束，避免卡住部署。
function gracefulShutdown(signal: string): void {
  if (shuttingDown) return;
  shuttingDown = true;
  logInfo('shutdown', `收到 ${signal}，開始優雅關機`);
  try { engine.stop(); } catch (err) { logError('shutdown', err); }
  try { clearAllTimers(); } catch (err) { logError('shutdown', err); }
  const force = setTimeout(() => process.exit(0), 5000);
  force.unref();
  try { io.disconnectSockets(true); } catch (err) { logError('shutdown', err); }
  httpServer.close(() => process.exit(0));
}
process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
process.on('SIGINT', () => gracefulShutdown('SIGINT'));

// 等永久黑名單載入 settle 後才 listen（見 banLoadPromise 註解）。
guardAsync('startup', banLoadPromise.then(() => {
  httpServer.listen(PORT, '0.0.0.0', () => {
    const addr = httpServer.address();
    const actualPort = addr && typeof addr === 'object' ? addr.port : PORT;
    // 測試 helper 靠這行解析實際埠，格式不可改。
    console.log(`[wolfgame] listening on 0.0.0.0:${actualPort} (${IS_PROD ? 'production' : 'development'}) ai_keys=${geminiKeyCount()}`);
    // 啟動自我檢測：打一次最小 Gemini 請求，只 log 成功/失敗原因（不 log 金鑰），
    // 避免 AI 全部走備援卻沒人發現。失敗原因由 gemini.ts 的 [ai] gemini fail 行顯示。
    if (geminiKeyCount() > 0) {
      void generateAiText('Reply with OK only.', 'ping', { maxOutputTokens: 256, thinkingBudget: 0 })
        .then((r) => logInfo('ai', `gemini ping ${r ? 'ok' : 'fail'}`))
        .catch(() => logWarn('ai', 'gemini ping fail'));
    }
  });
}));
