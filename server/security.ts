// 第 14 節：安全防護集中模組。所有密碼相關邏輯只在此檔，禁止散落各處。
// 注意：本檔是全專案唯一允許出現 PASSWORD_HASH 的地方；密碼明文絕對不可出現在任何檔案。
import crypto from 'node:crypto';
import type { Request } from 'express';
import type { Socket } from 'socket.io';
import {
  MAX_ATTEMPTS,
  MAX_PER_IP,
  MAX_TOTAL,
  MAX_NICKNAME,
  MAX_MESSAGE,
  MAX_PASSWORD_INPUT,
  JWT_TTL_SECONDS,
  IMPLEMENTED_ROLE_IDS,
  MIN_PLAYERS,
  MAX_PLAYERS,
  MAX_SMALL_TOPIC,
} from '../shared/constants.js';
import type { GameConfig, Phase, RoleId } from '../shared/types.js';
import { isValidIp } from './banStore.js';

// SHA-256('驗證用字串') 的十六進位結果。由 Node crypto 與 OpenSSL 雙重交叉驗證。
export const PASSWORD_HASH = '489631a9175bf97ff589dd7003a1d1946c1d2d01fededd428325814df52da401';


const HASH_BYTES = Buffer.from(PASSWORD_HASH, 'hex');

// ---------------------------------------------------------------------------
// session epoch：每個 process 啟動隨機；關閉房間／閒置清空／重啟後舊 JWT 一律失效。
// ---------------------------------------------------------------------------
let sessionEpoch: string = crypto.randomBytes(16).toString('hex');

/** 作廢目前所有已簽發的 JWT（重設房間、伺服器重啟時呼叫）。 */
export function bumpSessionEpoch(): void {
  sessionEpoch = crypto.randomBytes(16).toString('hex');
}

// 被踢出的 sessionId 黑名單（給主持人踢人用）。
const revokedSessions = new Set<string>();

export function isSessionRevoked(sessionId: string): boolean {
  return revokedSessions.has(sessionId);
}

const MAX_REVOKED_SESSIONS = 5000;
export function revokeSession(sessionId: string): void {
  // DZ：無上限時反覆登入/登出可永久累積（JWT 12h 本就過期）。
  // 滿了淘汰最舊（Set 保留插入順序）；被淘汰的舊 session 多半已過期。
  if (!revokedSessions.has(sessionId) && revokedSessions.size >= MAX_REVOKED_SESSIONS) {
    const oldest = revokedSessions.values().next().value;
    if (oldest !== undefined) revokedSessions.delete(oldest);
  }
  revokedSessions.add(sessionId);
}

export function clearRevokedSessions(): void {
  revokedSessions.clear();
}

export function verifyPassword(input: string): boolean {
  if (typeof input !== 'string') return false;
  const candidate = crypto.createHash('sha256').update(input, 'utf8').digest();
  // 本機整合測試專用：非 production 且提供合法 SHA-256 雜湊時，
  // 以臨時密碼雜湊覆寫，讓 TEST_PASSWORD 整合測試不必使用正式密碼。
  // production（Render）一律忽略此環境變數，正式密碼行為不變。
  const override = process.env.NODE_ENV !== 'production'
    ? process.env.ROOM_PASSWORD_SHA256
    : undefined;
  const expected = override && /^[0-9a-f]{64}$/i.test(override)
    ? Buffer.from(override, 'hex')
    : HASH_BYTES;
  if (candidate.length !== expected.length) return false;
  return crypto.timingSafeEqual(candidate, expected);
}


// ---------- 14.2 登入失敗永久封鎖（IP ban） ----------
// 同一 IP 密碼錯誤「超過」MAX_ATTEMPTS（第 6 次）即永久列入黑名單。
// V3：黑名單由外部免費儲存（GitHub Contents API）跨重啟保存；本 process
// 另存一份 Set 供即時判定。被封鎖的 IP：
//   - 瀏覽器導覽（HTML）→ 回 no-store 的「已被封鎖」頁，重整／快取都躲不掉；
//   - 其餘 HTTP／Socket.IO handshake → 直接中止 TCP，不服務、不回狀態碼。
// 無 15 分鐘視窗、無 429、無 RATE_LIMITED。成功登入只清除失敗計數。

const failedLogins = new Map<string, number>();
const bannedIps = new Set<string>();
/** 防資源耗盡：偽造標頭可產生大量「IP」，兩張表都必須有上限。 */
const MAX_FAILED_ENTRIES = 5000;
const MAX_BANNED_IPS = 2000;

/**
 * EP：IP 正規化。同一來源用不同寫法（IPv6 大小寫、::ffff:1.2.3.4 與
 * 1.2.3.4、zone id）進來時必須是同一個封鎖/計數 key，否則換寫法就
 * 繞過失敗計數與永久封鎖。非法值回 null。
 */
export function canonicalIp(ip: unknown): string | null {
  if (typeof ip !== 'string') return null;
  let v = ip.trim().toLowerCase().split('%')[0]!;
  if (!isValidIp(v)) return null;
  if (v.startsWith('::ffff:')) {
    const rest = v.slice('::ffff:'.length);
    if (isValidIp(rest) && rest.includes('.')) return rest; // ::ffff:1.2.3.4
    const m = rest.match(/^([0-9a-f]{1,4}):([0-9a-f]{1,4})$/); // ::ffff:0102:0304
    if (m) {
      const hi = parseInt(m[1]!, 16); const lo = parseInt(m[2]!, 16);
      return `${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`;
    }
  }
  return v;
}

export function isBanned(ip: string): boolean {
  const c = canonicalIp(ip);
  return c !== null && bannedIps.has(c);
}

/** 載入外部永久名單（啟動時呼叫）；與既有記憶體名單聯集，不清除任何既有封鎖。 */
export function loadBannedIps(ips: string[]): void {
  for (const ip of ips) {
    if (bannedIps.size >= MAX_BANNED_IPS) break;
    const c = canonicalIp(ip); // EP：舊名單的寫法也要正規化，否則對不上現行判定
    if (c) bannedIps.add(c);
  }
}

/** 目前完整黑名單（供寫回外部儲存）。 */
export function bannedIpList(): string[] {
  return [...bannedIps].sort();
}

/** 記錄一次密碼錯誤；錯誤次數「超過」MAX_ATTEMPTS（第 6 次）時封鎖，回傳是否剛觸發。 */
export function noteFailedLogin(rawIp: string): boolean {
  const ip = canonicalIp(rawIp);
  // 只接受合法 IP 字面值；非法值直接忽略，不寫入任何表或永久名單。
  if (!ip) return false;
  if (bannedIps.has(ip)) return false;
  const count = (failedLogins.get(ip) ?? 0) + 1;
  if (count > MAX_ATTEMPTS) {
    if (bannedIps.size < MAX_BANNED_IPS) {
      bannedIps.add(ip);
      failedLogins.delete(ip);
      return true;
    }
    // EP：名單已滿（2000）時舊版把計數刪掉回 false，等於新攻擊者每 6 次
    // 就重置、可以無限猜。改保留超限計數並回 true：本次連線照樣被切斷，
    // 之後每次錯誤也都超限被切（進不了永久名單，但登入路徑 fail-closed）。
    failedLogins.set(ip, count);
    return true;
  }
  // 上限保護：新 key 才需要淘汰最舊的一筆（Map 保留插入順序）；
  // 既有 key 更新不該誤淘汰別人。
  if (!failedLogins.has(ip) && failedLogins.size >= MAX_FAILED_ENTRIES) {
    const oldest = failedLogins.keys().next().value;
    if (oldest !== undefined) failedLogins.delete(oldest);
  }
  failedLogins.set(ip, count);
  return false;
}

/** 成功登入：清除該 IP 的失敗計數（不影響已封鎖者）。 */
export function clearFailedLogins(ip: string): void {
  const c = canonicalIp(ip);
  if (c) failedLogins.delete(c);
}

/** 僅供開發／驗收重設；production 不暴露此端點。 */
export function resetBanForTest(): void {
  failedLogins.clear();
  bannedIps.clear();
}

// ---------- 真實 IP（Cloudflare 代理後必須用 CF-Connecting-IP） ----------

function firstIp(value: string | string[] | undefined): string | null {
  if (typeof value === 'string' && value.trim()) return value.split(',')[0]!.trim();
  if (Array.isArray(value) && value.length && value[0]) return value[0].split(',')[0]!.trim();
  return null;
}

// 三層入口（express / socket.io handshake / 原始 IncomingMessage）共用同一套 IP 判定，
// 否則優先順序不一致會讓封鎖漏接。
//
// V4 資安修正：不再無條件採信客戶端自帶的 CF-Connecting-IP / X-Forwarded-For。
// 攻擊者只要每次換一個標頭值，就能永遠到不了第 6 次錯誤、完全繞過永久封鎖，
// 甚至反過來把任意 IP 打進黑名單。改為依部署環境只信任「代理附加的那一跳」：
//   TRUST_PROXY=render：取 X-Forwarded-For 最右邊的合法 IP（由平台代理附加）；
//   TRUST_PROXY=cloudflare：只信 CF-Connecting-IP（Cloudflare 會覆寫此標頭）；
//   TRUST_PROXY=none：一律用 TCP 連線來源（remoteAddress）。
// EP：未設定時舊版預設 render——只要部署不在 Render 代理後（自架/換平台
// 忘了設），任何人自帶 X-Forwarded-For 就能換 IP 繞封鎖、或把別人 IP
// 打進永久黑名單。改為：明確設定優先；未設定但偵測到 Render 環境
// （平台自動注入 RENDER=true）才用 render；其餘一律 none（fail-closed）。
// 取不到合法 IP 時一律退回 remoteAddress，避免偽造字串進入封鎖名單。
export type TrustMode = 'none' | 'render' | 'cloudflare';

export function trustMode(): TrustMode {
  const v = String(process.env.TRUST_PROXY ?? '').trim().toLowerCase();
  if (v === 'none' || v === 'off' || v === '0') return 'none';
  if (v === 'cloudflare' || v === 'cf') return 'cloudflare';
  if (v === 'render') return 'render';
  return process.env.RENDER ? 'render' : 'none';
}

function validIpOrNull(value: string | null | undefined): string | null {
  return canonicalIp(value ?? '');
}

function lastValidForwarded(headers: Record<string, string | string[] | undefined>): string | null {
  const raw = headers['x-forwarded-for'];
  const list = Array.isArray(raw) ? raw.join(',') : (raw ?? '');
  const parts = String(list).split(',').map((x) => x.trim()).filter(Boolean);
  for (let i = parts.length - 1; i >= 0; i -= 1) {
    const ip = validIpOrNull(parts[i]);
    if (ip) return ip;
  }
  return null;
}

/** 測試／診斷用：直接以標頭與連線來源解析目前信任模式下採用的 IP。 */
export function resolveClientIp(headers: Record<string, string | string[] | undefined>, fallback?: string): string {
  return ipFrom(headers, fallback);
}

function ipFrom(headers: Record<string, string | string[] | undefined>, fallback?: string): string {
  const mode = trustMode();
  const remote = validIpOrNull(fallback) ?? 'unknown';
  if (mode === 'none') return remote;
  if (mode === 'cloudflare') {
    const cf = validIpOrNull(firstIp(headers['cf-connecting-ip']));
    if (cf) return cf;
  }
  // render / cloudflare 後備：取最右邊（最靠近伺服器）的合法值。
  return lastValidForwarded(headers) ?? remote;
}

export function getClientIpFromRequest(req: Request): string {
  return ipFrom(req.headers as Record<string, string | string[] | undefined>, req.socket?.remoteAddress);
}

export function getClientIpFromSocket(socket: Socket): string {
  return ipFrom(
    socket.handshake.headers as Record<string, string | string[] | undefined>,
    socket.handshake.address,
  );
}

/** 原始 HTTP／upgrade 請求（express 之前的 TCP 層、engine.io allowRequest）用。 */
export function getClientIpFromRaw(req: {
  headers: Record<string, string | string[] | undefined>;
  socket?: { remoteAddress?: string };
}): string {
  return ipFrom(req.headers, req.socket?.remoteAddress);
}

// ---------- 14.2 JWT（Node 內建 crypto 自實作 HS256，不引入新依賴） ----------

const DEV_SECRET = crypto.randomBytes(32).toString('hex');

function jwtSecret(): string {
  const fromEnv = process.env.JWT_SECRET;
  if (fromEnv && fromEnv.length >= 16) return fromEnv;
  if (process.env.NODE_ENV === 'production') {
    throw new Error('JWT_SECRET 未設定或長度不足 16 字元：production 模式拒絕啟動');
  }
  // 開發模式：當次隨機，重啟即失效（可接受）。
  return DEV_SECRET;
}

function b64url(buf: Buffer): string {
  return buf.toString('base64url');
}

export interface SessionPayload { nickname: string; sessionId: string; exp?: number }

/**
 * EP：跨站 POST 防護（login/logout CSRF 的第二道；第一道是 SameSite=Lax
 * ＋login 需 JSON content-type）。只認瀏覽器自己標的 Sec-Fetch-Site:
 * cross-site 才擋——同源 fetch 是 same-origin、舊瀏覽器/非瀏覽器不帶
 * 此標頭一律放行，不會誤傷正常登入（不比對 Origin/Host，避免代理
 * host 不一致時把真人鎖在門外）。
 */
export function isCrossSiteRequest(headers: Record<string, string | string[] | undefined>): boolean {
  const v = headers['sec-fetch-site'];
  const site = (Array.isArray(v) ? v[0] : v)?.trim().toLowerCase();
  return site === 'cross-site';
}

export function signSession(payload: SessionPayload): string {
  const header = b64url(Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' }), 'utf8'));
  const now = Math.floor(Date.now() / 1000);
  const body = b64url(Buffer.from(JSON.stringify({
    nickname: payload.nickname,
    sessionId: payload.sessionId,
    epoch: sessionEpoch,
    iat: now,
    exp: now + JWT_TTL_SECONDS,
  }), 'utf8'));
  const sig = crypto.createHmac('sha256', jwtSecret()).update(`${header}.${body}`).digest('base64url');
  return `${header}.${body}.${sig}`;
}

export function verifySession(token: string): SessionPayload | null {
  if (typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [header, body, sig] = parts as [string, string, string];
  const expected = crypto.createHmac('sha256', jwtSecret()).update(`${header}.${body}`).digest();
  let actual: Buffer;
  try { actual = Buffer.from(sig, 'base64url'); } catch { return null; }
  if (actual.length !== expected.length || !crypto.timingSafeEqual(actual, expected)) return null;
  try {
    const data = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as Record<string, unknown>;
    const now = Math.floor(Date.now() / 1000);
    // EP：欄位邊界全驗。舊版只驗型別——簽章正確但 exp/iat 異常（未來
    // iat、超長效期）或暱稱/sessionId 超長的 token 也放行，後續座位與
    // 廣播就帶著異常值跑。正常簽發一律符合以下邊界。
    if (!Number.isInteger(data.exp) || now >= (data.exp as number)) return null;
    if (!Number.isInteger(data.iat) || (data.iat as number) > now + 300) return null;
    if ((data.exp as number) - (data.iat as number) > JWT_TTL_SECONDS + 300) return null;
    if (typeof data.nickname !== 'string' || sanitizeNickname(data.nickname) !== data.nickname) return null;
    if (typeof data.sessionId !== 'string' || data.sessionId.length < 1 || data.sessionId.length > 64) return null;
    // 缺 epoch 或與目前 epoch 不符 → 舊／外來 JWT 一律視為無效。
    if (typeof data.epoch !== 'string' || data.epoch !== sessionEpoch) return null;
    return { nickname: data.nickname, sessionId: data.sessionId, exp: data.exp as number };
  } catch { return null; }
}

export function parseCookie(header: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!header) return out;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx < 0) continue;
    const key = part.slice(0, idx).trim();
    if (!key) continue;
    try { out[key] = decodeURIComponent(part.slice(idx + 1).trim()); } catch { out[key] = part.slice(idx + 1).trim(); }
  }
  return out;
}

// ---------- 14.3 WebSocket 連線數限制 ----------

export function createConnLimiter(getTotalConnections: () => number): {
  middleware: (socket: Socket, next: (err?: Error) => void) => void;
  onDisconnect: (ip: string) => void;
  total: () => number;
} {
  const perIp = new Map<string, number>();
  return {
    middleware(socket, next) {
      const ip = getClientIpFromSocket(socket);
      if (getTotalConnections() >= MAX_TOTAL) {
        next(Object.assign(new Error('伺服器已滿'), { code: 'SERVER_FULL' as const }));
        return;
      }
      const current = perIp.get(ip) ?? 0;
      if (current >= MAX_PER_IP) {
        next(Object.assign(new Error('連線數過多'), { code: 'TOO_MANY_CONNECTIONS' as const }));
        return;
      }
      perIp.set(ip, current + 1);
      socket.data.connIp = ip;
      // perIp 只靠這裡的 disconnect 遞減，避免與入口層重複扣減。
      socket.on('disconnect', () => {
        const n = perIp.get(ip) ?? 0;
        if (n <= 1) perIp.delete(ip); else perIp.set(ip, n - 1);
      });
      next();
    },
    // 向後相容：入口層已移除對它的呼叫，保留成 no-op 以免重複遞減。
    onDisconnect(_ip: string) { /* no-op：由 middleware 的 disconnect 統一遞減 */ },
    total() { return [...perIp.values()].reduce((a, b) => a + b, 0); },
  };
}

// ---------- 14.4 輸入長度／型別白名單 ----------

const PHASES: Phase[] = [
  'WAITING', 'NIGHT_JAIL', 'NIGHT_GUARD', 'NIGHT_WOLF', 'NIGHT_WITCH', 'NIGHT_SEER', 'DAWN',
  'SHERIFF_ELECTION', 'DAY_SPEECH', 'DAY_VOTE', 'EXILE_PK', 'LAST_WORDS',
  'HUNTER_SHOOT', 'CHECK_WIN', 'GAME_OVER', 'SMALL_NIGHT', 'SMALL_DISCUSS',
];

function isObj(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}
function isStr(v: unknown, max: number): boolean {
  return typeof v === 'string' && v.length <= max;
}
/** DU：聊天/發言文字清理。trim 後不可空；擋控制字元（含換行偽造公告）、
 *  bidi 覆寫與零寬字元（顯示欺騙），比照暱稱/討論題目。合法回清理後文字。 */
export function sanitizeChatText(raw: unknown, max: number): string | null {
  if (typeof raw !== 'string' || raw.length > max) return null;
  if (/[\u0000-\u001F\u007F\u200B-\u200D\u202A-\u202E\u2066-\u2069\uFEFF]/.test(raw)) return null;
  const text = raw.trim();
  return text.length > 0 ? text : null;
}
function isMetaOk(d: Record<string, unknown>): boolean {
  return typeof d.phase === 'string' && PHASES.includes(d.phase as Phase)
    && Number.isInteger(d.round) && (d.round as number) >= 0
    && Number.isInteger(d.phaseToken) && (d.phaseToken as number) >= 0;
}
function isConfigOk(c: unknown): boolean {
  if (!isObj(c)) return false;
  if (!Array.isArray(c.roles)) return false;
  // V4 資安修正：角色陣列長度與重複 roleId 都要限制，避免巨型 config 被反覆廣播。
  if (c.roles.length > IMPLEMENTED_ROLE_IDS.length) return false;
  const seenRoles = new Set<string>();
  for (const r of c.roles) {
    if (!isObj(r) || typeof r.roleId !== 'string') return false;
    if (seenRoles.has(r.roleId)) return false;
    seenRoles.add(r.roleId);
    if (!Number.isInteger(r.count)) return false;
    if (!IMPLEMENTED_ROLE_IDS.includes(r.roleId as RoleId)) return false;
    if ((r.count as number) < 0 || (r.count as number) > 10) return false;
  }
  if (c.winCondition !== 'slaughter_side' && c.winCondition !== 'slaughter_all') return false;
  if (typeof c.sheriffEnabled !== 'boolean') return false;
  if (c.guardWitchConflict !== 'die' && c.guardWitchConflict !== 'live') return false;
  if (typeof c.advanceWhenAllReady !== 'boolean') return false;
  // V3 高階玩法：soulSwap 允許省略（舊前端快取），有帶就必須是布林值。
  if (c.soulSwap !== undefined && typeof c.soulSwap !== 'boolean') return false;
  // V4：mode／smallTopic 允許省略（舊前端快取），有帶就必須合法。
  if (c.mode !== undefined && c.mode !== 'standard' && c.mode !== 'small') return false;
  // DB：討論題目比照暱稱擋控制字元／bidi／零寬，避免公告與題目顯示偽造。
  if (c.smallTopic !== undefined && (typeof c.smallTopic !== 'string' || c.smallTopic.length > MAX_SMALL_TOPIC
    || /[\u0000-\u001F\u007F\u200B-\u200D\u202A-\u202E\u2066-\u2069\uFEFF]/.test(c.smallTopic))) return false;
  // DB：秒數一律整數（UI 本來就 trunc）。舊版接受 0.5 秒這類小數，
  // 倒數顯示與實際 deadline 對不起來，也繞過「至少 1 秒」的下限語意。
  if (c.smallDiscussSeconds !== undefined
    && (!Number.isInteger(c.smallDiscussSeconds)
      || (c.smallDiscussSeconds as number) < 60 || (c.smallDiscussSeconds as number) > 600)) return false;
  // v3：speechSeconds 允許 0（不限時，DAY_SPEECH 不設 timer）；其餘秒數維持 1..3600，避免卡局。
  const speech = c.speechSeconds;
  if (!Number.isInteger(speech) || (speech as number) < 0 || (speech as number) > 3600) return false;
  for (const k of ['voteSeconds', 'nightSeconds', 'lastWordsSeconds']) {
    const n = c[k];
    if (!Number.isInteger(n) || (n as number) < 1 || (n as number) > 3600) return false;
  }
  return true;
}

/** 第二階段技能事件的 id 參數：1..64 字元非空字串。 */
function isIdStr(v: unknown): boolean {
  return typeof v === 'string' && v.length >= 1 && v.length <= 64;
}

/** 所有 socket 事件參數統一過這關；回 {ok:false,reason} 時直接丟棄。 */
export function validatePayload(event: string, data: unknown): { ok: boolean; value?: any; reason?: string } {
  const d: Record<string, unknown> = isObj(data) ? data : {};
  switch (event) {
    case 'join': {
      if (d.nickname !== undefined && !isStr(d.nickname, MAX_NICKNAME)) return { ok: false, reason: '暱稱長度不合法' };
      if (d.password !== undefined && !isStr(d.password, MAX_PASSWORD_INPUT)) return { ok: false, reason: '密碼輸入長度不合法' };
      return { ok: true, value: d };
    }
    case 'sit': {
      if (!Number.isInteger(d.seatIndex) || (d.seatIndex as number) < 1 || (d.seatIndex as number) > 10) {
        return { ok: false, reason: '座位號必須為 1..10' };
      }
      return { ok: true, value: d };
    }
    case 'ready': {
      if (typeof d.ready !== 'boolean') return { ok: false, reason: 'ready 必須為布林值' };
      return { ok: true, value: d };
    }
    case 'force_advance': {
      return { ok: true, value: d };
    }
    case 'set_config': {
      if (!isConfigOk(d.config)) return { ok: false, reason: '設定結構不合法' };
      return { ok: true, value: d };
    }
    case 'night_action': {
      if (!isMetaOk(d)) return { ok: false, reason: '缺少或錯誤的 phase/round/phaseToken' };
      if (d.targetId !== null && d.targetId !== undefined && typeof d.targetId !== 'string') return { ok: false, reason: 'targetId 型別不合法' };
      if (d.action !== undefined && d.action !== 'save' && d.action !== 'poison' && d.action !== 'skip') return { ok: false, reason: 'action 不合法' };
      return { ok: true, value: d };
    }
    case 'speak': {
      if (!isMetaOk(d)) return { ok: false, reason: '缺少或錯誤的 phase/round/phaseToken' };
      const text = sanitizeChatText(d.text, MAX_MESSAGE);
      if (text === null) return { ok: false, reason: '發言不可空白或含控制字元（上限 500 字）' };
      return { ok: true, value: { ...d, text } };
    }
    case 'end_speech': {
      if (!isMetaOk(d)) return { ok: false, reason: '缺少或錯誤的 phase/round/phaseToken' };
      return { ok: true, value: d };
    }
    case 'vote': {
      if (!isMetaOk(d)) return { ok: false, reason: '缺少或錯誤的 phase/round/phaseToken' };
      if (d.targetId !== null && d.targetId !== undefined && typeof d.targetId !== 'string') return { ok: false, reason: 'targetId 型別不合法' };
      return { ok: true, value: d };
    }
    case 'hunter_shoot': {
      if (!isMetaOk(d)) return { ok: false, reason: '缺少或錯誤的 phase/round/phaseToken' };
      if (d.targetId !== null && d.targetId !== undefined && typeof d.targetId !== 'string') return { ok: false, reason: 'targetId 型別不合法' };
      return { ok: true, value: d };
    }
    case 'chat_dead': {
      const text = sanitizeChatText(d.text, MAX_MESSAGE);
      if (text === null) return { ok: false, reason: '訊息不可空白或含控制字元（上限 500 字）' };
      return { ok: true, value: { ...d, text } };
    }
    // ---- 第三階段（v3）：大廳聊天／幽靈私聊／幽靈發起 ----
    // 白名單務必齊全，漏了會被「未知事件」靜默丟棄（既有的 stand/reset_game 踩過）。
    case 'chat_lobby': {
      const text = sanitizeChatText(d.text, MAX_MESSAGE);
      if (text === null) return { ok: false, reason: '訊息不可空白或含控制字元（上限 500 字）' };
      return { ok: true, value: { ...d, text } };
    }
    case 'ghost_talk': {
      // 指定一名已出局玩家的 playerId（角色／階段／目標存活性由 index.ts 的 skillHandler 驗證）。
      if (!isIdStr(d.targetId)) {
        return { ok: false, reason: 'targetId 必須為 1..64 字元的非空字串' };
      }
      return { ok: true, value: d };
    }
    case 'ghost_reply': {
      const text = sanitizeChatText(d.text, MAX_MESSAGE);
      if (text === null) return { ok: false, reason: '訊息不可空白或含控制字元（上限 500 字）' };
      return { ok: true, value: { ...d, text } };
    }
    case 'set_presence': {
      if (!['hub', 'wolf', 'undercover', 'monopoly'].includes(d.location as string)) return { ok: false, reason: 'location 不合法' };
      return { ok: true, value: d };
    }
    case 'small_night_action': {
      const actions = ['wolf_peek_center', 'seer_peek_player', 'seer_peek_center', 'robber_swap', 'troublemaker_swap', 'skip'];
      if (typeof d.action !== 'string' || !actions.includes(d.action)) return { ok: false, reason: 'action 不合法' };
      if (d.targetId !== undefined && d.targetId !== null && !isIdStr(d.targetId)) return { ok: false, reason: 'targetId 不合法' };
      if (d.targetIds !== undefined && (!Array.isArray(d.targetIds) || d.targetIds.length > 2 || !d.targetIds.every((x) => isIdStr(x)))) {
        return { ok: false, reason: 'targetIds 不合法' };
      }
      const idxOk = (v: unknown) => Number.isInteger(v) && (v as number) >= 0 && (v as number) <= 2;
      if (d.centerIndex !== undefined && d.centerIndex !== null && !idxOk(d.centerIndex)) return { ok: false, reason: 'centerIndex 不合法' };
      if (d.centerIndexes !== undefined && (!Array.isArray(d.centerIndexes) || d.centerIndexes.length > 2 || !d.centerIndexes.every(idxOk))) {
        return { ok: false, reason: 'centerIndexes 不合法' };
      }
      return { ok: true, value: d };
    }
    case 'small_end_discussion': {
      return { ok: true, value: d };
    }
    case 'fill_ai': {
      const ids = d.personaIds;
      if (ids === undefined) return { ok: true, value: { personaIds: [] } };
      if (!Array.isArray(ids)) return { ok: false, reason: 'personaIds 必須為陣列' };
      if (ids.length > 9) return { ok: false, reason: 'AI 最多 9 位' };
      for (const id of ids) {
        if (typeof id !== 'string' || id.length === 0 || id.length > 64) {
          return { ok: false, reason: 'personaId 必須為 1..64 字元的非空字串' };
        }
      }
      return { ok: true, value: { personaIds: ids as string[] } };
    }
    case 'clear_ai':
    case 'stand':
    case 'claim_host':
    case 'start_game':
    case 'reset_game':
    case 'close_room':
    case 'leave_room':
    case 'heartbeat':
    case 'request_state':
      return { ok: true, value: d };
    case 'kick_player': {
      const pid = d.playerId;
      if (typeof pid !== 'string' || pid.length === 0 || pid.length > 64) {
        return { ok: false, reason: 'playerId 必須為 1..64 字元的非空字串' };
      }
      return { ok: true, value: d };
    }
    // ---- 第二階段角色主動技能：白名單務必齊全，漏了會被「未知事件」靜默丟棄 ----
    case 'knight_duel':
    case 'elder_silence': {
      if (!isIdStr(d.targetId)) {
        return { ok: false, reason: 'targetId 必須為 1..64 字元的非空字串' };
      }
      return { ok: true, value: d };
    }
    case 'white_wolf_explode': {
      // 自爆可不帶人（null／省略），或帶一名 1..64 字元的目標。
      const t = d.targetId ?? null;
      if (t !== null && !isIdStr(t)) {
        return { ok: false, reason: 'targetId 必須為 null 或 1..64 字元的非空字串' };
      }
      return { ok: true, value: d };
    }
    case 'cupid_link': {
      if (!isIdStr(d.firstId) || !isIdStr(d.secondId)) {
        return { ok: false, reason: 'firstId 與 secondId 必須為 1..64 字元的非空字串' };
      }
      return { ok: true, value: d };
    }
    case 'designate_substitute': {
      if (!isIdStr(d.playerId)) {
        return { ok: false, reason: 'playerId 必須為 1..64 字元的非空字串' };
      }
      return { ok: true, value: d };
    }
    default:
      return { ok: false, reason: `未知事件：${event}` };
  }
}

/** 暱稱清理：去頭尾空白；含控制字元／換行／bidi 覆寫／零寬字元者回 null（防公告偽造與顯示欺騙）。 */
export function sanitizeNickname(raw: unknown): string | null {
  if (typeof raw !== 'string' || raw.length > MAX_NICKNAME) return null;
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001F\u007F\u200B-\u200D\u202A-\u202E\u2066-\u2069\uFEFF]/.test(raw)) return null;
  const nick = raw.trim();
  return nick.length > 0 ? nick : null;
}

export function validateLoginBody(body: unknown): { ok: boolean; value?: { password: string; nickname: string }; reason?: string } {
  if (!isObj(body)) return { ok: false, reason: '請求格式不合法' };
  if (!isStr(body.password, MAX_PASSWORD_INPUT)) return { ok: false, reason: '密碼輸入長度不合法' };
  const nickname = sanitizeNickname(body.nickname);
  if (!nickname) return { ok: false, reason: '暱稱不合法（1..20 字、不可含控制字元）' };
  return { ok: true, value: { password: body.password as string, nickname } };
}

export function assertConfigTotal(config: GameConfig, seated: number): { ok: boolean; reason: string | null } {
  const total = config.roles.reduce((s, r) => s + r.count, 0);
  if (total !== seated) return { ok: false, reason: `角色總數 ${total} 與入座人數 ${seated} 不符` };
  if (seated < MIN_PLAYERS || seated > MAX_PLAYERS) {
    return { ok: false, reason: `入座人數必須介於 ${MIN_PLAYERS} 到 ${MAX_PLAYERS} 人` };
  }
  return { ok: true, reason: null };
}
