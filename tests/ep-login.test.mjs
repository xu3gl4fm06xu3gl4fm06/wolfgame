// EP 輪：登入/房間密碼稽核。
// 修：假 IP 字串進封鎖表、IP 寫法不同繞封鎖、未設 TRUST_PROXY 時 XFF
// 可偽造、封鎖名單滿了之後無限猜、login/logout 跨站 POST、重新登入
// 舊 session 不作廢、舊協定 join 繞過長度/暱稱驗證、JWT 欄位邊界。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash, randomUUID } from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import { io } from 'socket.io-client';
import {
  canonicalIp, resolveClientIp, trustMode, isCrossSiteRequest,
  noteFailedLogin, isBanned, loadBannedIps, bannedIpList, resetBanForTest,
  signSession, verifySession,
} from '../dist/server/server/security.js';
import { isValidIp } from '../dist/server/server/banStore.js';
import { spawnTestServer, waitFor, sleep } from './server-helper.mjs';

const read = (f) => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');

test('EP-1 isValidIp 嚴格判定：假 IP 字串不得進封鎖表', () => {
  for (const bad of ['....', '1:2:3', '999.999.999.999', 'dead:beef', 'a.b.c.d', '01.2.3.4', '', 'unknown']) {
    assert.equal(isValidIp(bad), false, bad);
  }
  for (const good of ['1.2.3.4', '2001:db8::1', '::1', '::ffff:1.2.3.4', 'fe80::1%eth0']) {
    assert.equal(isValidIp(good), true, good);
  }
});

test('EP-2 IP 正規化：換寫法不能繞失敗計數/封鎖', () => {
  assert.equal(canonicalIp('FE80::ABCD'), 'fe80::abcd');
  assert.equal(canonicalIp('::ffff:1.2.3.4'), '1.2.3.4');
  assert.equal(canonicalIp('::ffff:0102:0304'), '1.2.3.4');
  assert.equal(canonicalIp('fe80::1%eth0'), 'fe80::1');
  assert.equal(canonicalIp('999.1.1.1'), null);
  resetBanForTest();
  loadBannedIps(['FE80::ABCD', '::ffff:198.51.100.9', 'not-an-ip']);
  assert.deepEqual(bannedIpList(), ['198.51.100.9', 'fe80::abcd']);
  assert.equal(isBanned('fe80::abcd'), true, '小寫寫法也要命中');
  assert.equal(isBanned('198.51.100.9'), true, 'v4 寫法也要命中');
  // 失敗計數跨寫法共用：第 6 次（換寫法）照樣封
  resetBanForTest();
  for (let i = 0; i < 5; i += 1) assert.equal(noteFailedLogin('2001:DB8::5'), false);
  assert.equal(noteFailedLogin('2001:db8::5'), true, '換大小寫仍是同一 IP');
  resetBanForTest();
});

test('EP-3 TRUST_PROXY 未設定：非 Render 環境不信 XFF，Render 環境才信', () => {
  const prevT = process.env.TRUST_PROXY;
  const prevR = process.env.RENDER;
  try {
    delete process.env.TRUST_PROXY;
    delete process.env.RENDER;
    assert.equal(trustMode(), 'none');
    assert.equal(resolveClientIp({ 'x-forwarded-for': '9.9.9.9' }, '127.0.0.1'), '127.0.0.1',
      '自帶 XFF 不能換 IP 繞封鎖');
    process.env.RENDER = 'true';
    assert.equal(trustMode(), 'render');
    assert.equal(resolveClientIp({ 'x-forwarded-for': '9.9.9.9' }, '127.0.0.1'), '9.9.9.9');
    process.env.TRUST_PROXY = 'none';
    assert.equal(trustMode(), 'none', '明確設定優先於 Render 偵測');
  } finally {
    if (prevT === undefined) delete process.env.TRUST_PROXY; else process.env.TRUST_PROXY = prevT;
    if (prevR === undefined) delete process.env.RENDER; else process.env.RENDER = prevR;
  }
});

test('EP-4 封鎖名單滿了之後仍 fail-closed（不重置計數無限猜）', () => {
  resetBanForTest();
  const ips = Array.from({ length: 2000 }, (_, i) => `10.${(i >> 8) & 255}.${i & 255}.1`);
  loadBannedIps(ips);
  assert.equal(bannedIpList().length, 2000);
  const attacker = '203.0.113.200';
  for (let i = 0; i < 5; i += 1) assert.equal(noteFailedLogin(attacker), false);
  assert.equal(noteFailedLogin(attacker), true, '第 6 次照樣觸發切斷');
  assert.equal(noteFailedLogin(attacker), true, '第 7 次仍超限，不重置');
  assert.equal(isBanned(attacker), false, '進不了永久名單（已滿）但登入路徑被切');
  resetBanForTest();
});

test('EP-5 跨站 POST 判定：只擋 Sec-Fetch-Site: cross-site', () => {
  assert.equal(isCrossSiteRequest({ 'sec-fetch-site': 'cross-site' }), true);
  assert.equal(isCrossSiteRequest({ 'sec-fetch-site': 'same-origin' }), false);
  assert.equal(isCrossSiteRequest({ 'sec-fetch-site': 'same-site' }), false);
  assert.equal(isCrossSiteRequest({ 'sec-fetch-site': 'none' }), false);
  assert.equal(isCrossSiteRequest({}), false, '舊瀏覽器/非瀏覽器不帶標頭放行');
});

test('EP-6 JWT 欄位邊界：正常簽發通過，異常 exp/iat/暱稱拒絕', () => {
  const token = signSession({ nickname: '測試', sessionId: randomUUID() });
  const payload = verifySession(token);
  assert.equal(payload?.nickname, '測試');
  assert.ok(Number.isInteger(payload?.exp), '回傳 exp 供 join 效期檢查');
  // 簽章正確但暱稱含控制字元（正常簽發不可能產生）→ 拒絕
  const bad = signSession({ nickname: '壞\n暱稱', sessionId: randomUUID() });
  assert.equal(verifySession(bad), null);
  const longNick = signSession({ nickname: 'x'.repeat(21), sessionId: randomUUID() });
  assert.equal(verifySession(longNick), null);
});

test('EP-7 登入端點/舊協定 join/Entry 源碼守門', () => {
  const idx = read('server/index.ts');
  assert.ok(idx.includes('isCrossSiteRequest(req.headers)'), 'login/logout 跨站檢查');
  assert.ok(idx.includes('session 輪替'), '重新登入作廢舊 session');
  assert.ok(idx.includes("validatePayload('join', payload)"), '舊協定 join 走長度驗證');
  assert.ok(!idx.includes("sanitizeNickname(payload.nickname) ?? '玩家'"), '暱稱不合法不再默默變玩家');
  assert.ok(idx.includes('sessionExp'), 'join 驗 JWT 效期');
  const entry = read('src/views/Entry.tsx');
  assert.ok(entry.includes('autoCapitalize="off"'), '手機鍵盤不自動大寫暱稱/密碼');
});

const PW = `ep-${randomUUID()}`;
test('EP-8 整合：跨站 login 403、重新登入舊 cookie 失效、舊協定 join 驗證', async () => {
  const { proc, base } = await spawnTestServer({
    env: {
      JWT_SECRET: `ep-secret-${randomUUID()}`,
      ROOM_PASSWORD_SHA256: createHash('sha256').update(PW).digest('hex'),
      BAN_STORE: 'file',
      BAN_FILE: path.join(os.tmpdir(), `wolf-ban-ep-${process.pid}.json`),
      IDLE_RESET_MS: '600000', WAITING_SEAT_TTL_MS: '600000',
      GEMINI_API_KEY_1: '', GEMINI_API_KEY_2: '',
    },
  });
  const ip = '198.51.100.77';
  const login = (nick, extraHeaders = {}, cookie) => fetch(`${base}/api/login`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json', 'X-Forwarded-For': ip, ...extraHeaders,
      ...(cookie ? { Cookie: cookie } : {}),
    },
    body: JSON.stringify({ password: PW, nickname: nick }),
  });
  const cookieOf = (r) => (r.headers.get('set-cookie') || '').split(';')[0];
  const sockets = [];
  try {
    // 跨站 POST 直接 403，不發 cookie
    const cross = await login('跨站', { 'Sec-Fetch-Site': 'cross-site' });
    assert.equal(cross.status, 403);
    assert.ok(!cross.headers.get('set-cookie'), '跨站不得拿到 session cookie');

    const r1 = await login('第一');
    assert.equal(r1.status, 200);
    assert.ok((r1.headers.get('cache-control') || '').includes('no-store'), 'login 回應 no-store');
    const cookie1 = cookieOf(r1);
    assert.ok(cookie1.includes('wolf_session='));

    // 帶舊 cookie 重新登入（換暱稱）→ 舊 session 作廢
    const r2 = await login('第二', {}, cookie1);
    assert.equal(r2.status, 200);
    const cookie2 = cookieOf(r2);
    assert.notEqual(cookie2, cookie1);

    const joinWith = (cookie) => new Promise((resolve) => {
      const s = io(base, {
        transports: ['websocket'], reconnection: false, forceNew: true,
        extraHeaders: { Cookie: cookie, 'X-Forwarded-For': ip },
      });
      sockets.push(s);
      const done = (v) => { s.close(); resolve(v); };
      s.on('connect', () => s.emit('join', {}));
      s.on('joined', () => done('joined'));
      s.on('join_failed', (p) => done(p.code));
      setTimeout(() => done('timeout'), 5000);
    });
    assert.equal(await joinWith(cookie1), 'NO_SESSION', '舊 cookie 重新登入後失效');
    assert.equal(await joinWith(cookie2), 'joined', '新 cookie 正常入房');

    // 舊協定 join：密碼超長/暱稱不合法 → INVALID_INPUT（不默默變玩家）
    const legacyJoin = (payload) => new Promise((resolve) => {
      const s = io(base, {
        transports: ['websocket'], reconnection: false, forceNew: true,
        extraHeaders: { 'X-Forwarded-For': '198.51.100.78' },
      });
      sockets.push(s);
      const done = (v) => { s.close(); resolve(v); };
      s.on('connect', () => s.emit('join', payload));
      s.on('joined', () => done('joined'));
      s.on('join_failed', (p) => done(p.code));
      setTimeout(() => done('timeout'), 5000);
    });
    assert.equal(await legacyJoin({ password: 'x'.repeat(65), nickname: '舊協定' }), 'INVALID_INPUT');
    assert.equal(await legacyJoin({ password: PW, nickname: '壞\n暱稱' }), 'INVALID_INPUT');
    assert.equal(await legacyJoin({ password: PW, nickname: '舊協定' }), 'joined', '合法舊協定仍可入房');
    await sleep(50);
  } finally {
    for (const s of sockets) { try { s.close(); } catch { /* ignore */ } }
    try { proc.kill('SIGKILL'); } catch { /* ignore */ }
  }
});
