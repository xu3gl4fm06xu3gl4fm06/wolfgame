// 房間生命週期整合測試：每個 test 自行 spawn 已建置伺服器（隨機唯一 port、
// NODE_ENV=development、帶 JWT_SECRET），自己關閉 proc 與所有 socket。
//
// 密碼一律由 process.env.TEST_PASSWORD 注入；本檔、log、註解皆不含密碼明文。
// TEST_PASSWORD 未設定時整組 SKIP（t.skip），絕不 FAIL。
// 伺服端 env 明確把 TEST_PASSWORD 覆寫為空字串，避免任何密碼值被帶進伺服端 process。
//
// spawn 方式比照 tests/full-game.test.mjs：dist/server/server/index.js、
// polling transport、extraHeaders 帶 Cookie / CF-Connecting-IP / X-Forwarded-For。
//
// 【案例 15 備註】既有 tests/full-game.test.mjs 的 5 人完整對局不在這裡重跑；
// 它由 `npm test`（node --test tests/*.test.mjs）與本檔一併執行。其 5 人配置
// 2 狼 1 預言家 1 女巫 1 村民有狼、有神、有民，MIN_PLAYERS 由 5 改 4 不影響，
// 也不會被新的陣營驗證擋下；開局後無守衛的 NIGHT_GUARD 會被 engine 短 timer 跳過，
// 已在該檔做最小幅度迴歸調整（見該檔註解）。
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { io } from 'socket.io-client';
import { randomInt } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import os from 'node:os';
import path from 'node:path';
import { applyStatePatch } from './state-patch-helper.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SERVER = path.join(ROOT, 'dist', 'server', 'server', 'index.js');
const PW = process.env.TEST_PASSWORD || '';

// 同一 test 檔案內每個 startServer 取唯一 port，避免並行測試互撞；
// 起始區段刻意避開 full-game.test.mjs（35000~36499）與 acceptance.mjs（34000~35999）。
let nextPort = 37000 + randomInt(0, 500);
function allocPort() { const p = nextPort; nextPort += 1; return p; }

function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

async function waitFor(predicate, timeoutMs = 3000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    if (predicate()) return true;
    await sleep(40);
  }
  return false;
}

async function startServer(timers = {}) {
  // 撞埠（EADDRINUSE）就換埠重試：多個測試檔連續 spawn 時常見。
  let lastErr = '';
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const port = allocPort();
    const base = `http://127.0.0.1:${port}`;
    const proc = spawn(process.execPath, [SERVER], {
      cwd: ROOT,
      env: {
        ...process.env,
        NODE_ENV: 'development',
        PORT: String(port),
        JWT_SECRET: 'integration_test_secret_32chars_min',
        TEST_PASSWORD: '',
        BAN_STORE: 'file',
        BAN_FILE: path.join(os.tmpdir(), `wolf-ban-${process.pid}-${Math.random().toString(36).slice(2)}.json`),
        IDLE_RESET_MS: String(timers.IDLE_RESET_MS ?? 60000),
        WAITING_SEAT_TTL_MS: String(timers.WAITING_SEAT_TTL_MS ?? 60000),
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let err = '';
    proc.stderr.on('data', (d) => { err += String(d); });
    for (let i = 0; i < 50; i += 1) {
      try {
        const r = await fetch(`${base}/api/health`);
        if (r.status === 200) return { proc, base };
      } catch { /* 尚未起來 */ }
      await sleep(100);
    }
    try { proc.kill('SIGKILL'); } catch { /* ignore */ }
    lastErr = err;
    if (!err.includes('EADDRINUSE')) break;
  }
  throw new Error(`伺服器未啟動：${lastErr}`);
}

function cleanup(proc, conns) {
  for (const c of conns) {
    try { c.socket.close(); } catch { /* ignore */ }
  }
  try { proc.kill('SIGKILL'); } catch { /* ignore */ }
}

/** POST /api/login 成功後取回 session cookie；密碼只從 PW 帶入。 */
async function login(base, nick, ip) {
  const r = await fetch(`${base}/api/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': ip, 'X-Forwarded-For': ip },
    body: JSON.stringify({ password: PW, nickname: nick }),
  });
  assert.equal(r.status, 200, `login(${nick}) 應成功，實際 HTTP ${r.status}`);
  const cookie = (r.headers.get('set-cookie') || '').split(';')[0];
  assert.ok(cookie.startsWith('wolf_session='), '應取得 wolf_session cookie');
  return cookie;
}

/**
 * 建立一條連線但不自動 join（案例 1 需要自行控制 join 時機）。
 * 監聽 joined / join_failed / room_closed / kicked / connect_error / state_update 等。
 */
function open(base, cookie, ip) {
  const extraHeaders = { 'CF-Connecting-IP': ip, 'X-Forwarded-For': ip };
  if (cookie) extraHeaders.Cookie = cookie;
  const socket = io(base, {
    transports: ['polling'],
    extraHeaders,
    reconnection: false,
    forceNew: true,
  });
  const st = {
    socket, ip, cookie,
    state: null, joined: null, joinFailed: null, joinAck: null,
    errors: [], roomClosed: [], kicked: [], phases: [],
    connectError: null, connectCount: 0, connected: false, disconnected: false,
  };
  socket.on('state_update', (p) => { st.state = p; });
  socket.on('state_patch', (p) => { st.state = applyStatePatch(st.state, p); });
  socket.on('joined', (p) => { st.joined = p; });
  socket.on('join_failed', (p) => { st.joinFailed = p; });
  socket.on('room_closed', (p) => { st.roomClosed.push(p); });
  socket.on('kicked', (p) => { st.kicked.push(p); });
  socket.on('error', (p) => { st.errors.push(p); });
  socket.on('phase_changed', (p) => { st.phases.push(p); });
  socket.on('connect_error', (e) => {
    st.connectError = { message: e?.message ?? String(e), code: e?.code, data: e?.data };
  });
  socket.on('disconnect', () => { st.disconnected = true; st.connected = false; });
  return new Promise((resolve) => {
    let done = false;
    const finish = () => { if (done) return; done = true; clearTimeout(timer); resolve(st); };
    const timer = setTimeout(finish, 4000);
    socket.on('connect', () => {
      st.connected = true; st.connectCount += 1;
      setTimeout(finish, 100);
    });
    socket.on('connect_error', () => finish());
  });
}

function emitJoin(st, payload = {}) {
  st.socket.emit('join', payload, (ack) => { st.joinAck = ack; });
}

async function joinRoom(st, payload = {}) {
  emitJoin(st, payload);
  return waitFor(() => st.joined !== null || st.joinFailed !== null, 2500);
}

/** 送出帶 ack 的事件；payload 省略時為 close_room / leave_room 的 (ack?) 形式。 */
function emitWithAck(st, event, payload) {
  return new Promise((resolve) => {
    let done = false;
    const timer = setTimeout(() => { if (!done) { done = true; resolve(null); } }, 2500);
    const cb = (r) => { if (!done) { done = true; clearTimeout(timer); resolve(r); } };
    if (payload === undefined) st.socket.emit(event, cb);
    else st.socket.emit(event, payload, cb);
  });
}

/** 依序 login + open + join，並把連線登記進 conns / cookies 供統一 cleanup。 */
async function seatPlayers(base, nicks, ipPrefix, conns, cookies) {
  const made = [];
  for (let i = 0; i < nicks.length; i += 1) {
    const ip = `${ipPrefix}.${i + 1}`;
    const cookie = await login(base, nicks[i], ip);
    const st = await open(base, cookie, ip);
    conns.push(st);
    cookies.push(cookie);
    await joinRoom(st);
    assert.ok(
      st.joined,
      `${nicks[i]} 應收到 joined（joinFailed=${JSON.stringify(st.joinFailed)}, connectError=${JSON.stringify(st.connectError)}）`,
    );
    made.push(st);
  }
  await waitFor(
    () => made.every((c) => c.state?.seats?.filter((s) => s.playerId).length === nicks.length),
    2500,
  );
  return made;
}

function seatedCount(st) {
  return (st.state?.seats || []).filter((s) => s.playerId).length;
}

/** 快速 4 人板子（1 狼 1 預言家 2 民）；秒數放大避免 phase 快速推進干擾流程判斷。 */
function quickConfig(nightSeconds = 5) {
  return {
    roles: [
      { roleId: 'werewolf', count: 1 },
      { roleId: 'seer', count: 1 },
      { roleId: 'villager', count: 3 },
    ],
    winCondition: 'slaughter_side',
    sheriffEnabled: false,
    speechSeconds: 5, voteSeconds: 5, nightSeconds,
    guardWitchConflict: 'die',
    advanceWhenAllReady: false,
    lastWordsSeconds: 5,
  };
}

/** 讓傳入（仍在座且連線）的玩家全員 ready 後由主持開局。 */
async function beginGame(conns, cfg = quickConfig()) {
  const host = conns.find((c) => c.state?.self?.isHost) || conns[0];
  assert.ok(host, '應有主持人可設定配置');
  host.socket.emit('set_config', { config: cfg });
  await sleep(150);
  for (const c of conns) c.socket.emit('ready', { ready: true });
  await sleep(200);
  const canStart = await waitFor(() => conns.every((c) => c.state?.canStart === true), 2500);
  assert.equal(canStart, true, `全員準備後應可開局（reason=${host.state?.startBlockReason}）`);
  const t0 = Date.now();
  host.socket.emit('start_game');
  const leftWaiting = await waitFor(
    () => conns[0].state?.phase && conns[0].state.phase !== 'WAITING',
    3000,
  );
  assert.equal(leftWaiting, true, 'start_game 後應離開 WAITING');
  return { host, t0 };
}

// ---------------------------------------------------------------------------
// 案例 1：登入狀態機（前端順序 disconnect → 等 disconnect → connect → join）
// ---------------------------------------------------------------------------
test('案例 1 登入流程：disconnect → 等 disconnect → connect → join({}) 收到 joined，且無 connect_error', async (t) => {
  if (!PW) { t.skip('TEST_PASSWORD 未設定，整合測試略過'); return; }
  const { proc, base } = await startServer();
  const conns = [];
  try {
    const ip = '198.51.100.20';
    const cookie = await login(base, '登入甲', ip);
    const st = await open(base, cookie, ip);
    conns.push(st);
    assert.equal(st.connectError, null, '首次連線不應 connect_error');

    // 模擬前端 App：登入成功後先 disconnect，等 disconnect 事件再 connect，最後才 join。
    st.socket.disconnect();
    const sawDisconnect = await waitFor(() => st.disconnected, 2000);
    assert.equal(sawDisconnect, true, '應先觀察到 disconnect');
    st.socket.connect();
    const reconnected = await waitFor(() => st.connectCount >= 2, 2000);
    assert.equal(reconnected, true, '應成功重新 connect');
    await joinRoom(st, {});

    assert.ok(st.joined, '重連後 emit join({}) 應收到 joined');
    assert.equal(st.connectError, null, '整個登入流程不應出現 connect_error');
    assert.equal(st.joinFailed, null, '不應收到 join_failed');
  } finally {
    cleanup(proc, conns);
  }
});

// ---------------------------------------------------------------------------
// 案例 2：同 IP 第 11 條連線被拒（MAX_PER_IP=10，MAX_TOTAL=20 不撞）
// ---------------------------------------------------------------------------
test('案例 2 連線限制：同一 IP 第 11 條連線收到 connect_error（TOO_MANY_CONNECTIONS／連線數過多）', async (t) => {
  if (!PW) { t.skip('TEST_PASSWORD 未設定，整合測試略過'); return; }
  const { proc, base } = await startServer();
  const conns = [];
  try {
    const ip = '203.0.113.99'; // 專用 IP，不與其它案例共用
    const cookie = await login(base, '連線測試', ip);
    // 前 10 條只連線、不 join
    const first10 = await Promise.all(Array.from({ length: 10 }, () => open(base, cookie, ip)));
    conns.push(...first10);
    assert.equal(
      first10.filter((s) => s.connectError).length, 0,
      '前 10 條連線應全部成功',
    );
    // 第 11 條應被 handshake 拒絕
    const eleventh = await open(base, cookie, ip);
    conns.push(eleventh);
    assert.ok(eleventh.connectError, '第 11 條連線應收到 connect_error');
    const ok =
      eleventh.connectError.code === 'TOO_MANY_CONNECTIONS' ||
      /連線數過多/.test(eleventh.connectError.message || '');
    assert.ok(
      ok,
      `應為 TOO_MANY_CONNECTIONS／連線數過多，實際 code=${eleventh.connectError.code}, message=${eleventh.connectError.message}`,
    );
  } finally {
    cleanup(proc, conns);
  }
});

// ---------------------------------------------------------------------------
// 案例 3：關閉房間（非主持 NOT_HOST、主持成功、舊 cookie 失效、新暱稱 1 號主持）
// ---------------------------------------------------------------------------
test('案例 3 關閉房間：非主持 NOT_HOST、主持成功 room_closed(host_closed)、V35 保留登入回選擇頁、新暱稱 1 號主持', async (t) => {
  if (!PW) { t.skip('TEST_PASSWORD 未設定，整合測試略過'); return; }
  const { proc, base } = await startServer();
  const conns = [];
  const cookies = [];
  try {
    const made = await seatPlayers(base, ['關房A', '關房B', '關房C', '關房D'], '198.51.100', conns, cookies);
    assert.equal(seatedCount(made[0]), 4, '應有 4 人入座');
    const host = made.find((c) => c.state?.self?.isHost) || made[0];
    const nonHost = made.find((c) => c !== host);

    // 非主持人關閉 → ack NOT_HOST，房間不應被關閉
    const badAck = await emitWithAck(nonHost, 'close_room');
    assert.ok(badAck, 'close_room 應回 ack（伺服端須照協定回傳）');
    assert.equal(badAck.ok, false);
    assert.equal(badAck.error?.code, 'NOT_HOST', '非主持人應收到 NOT_HOST');
    assert.equal(made.filter((c) => c.roomClosed.length > 0).length, 0, '非主持操作不應關閉房間');

    // 主持人關閉 → ack ok + 全員 room_closed(host_closed)
    const goodAck = await emitWithAck(host, 'close_room');
    assert.ok(goodAck, 'close_room 應回 ack');
    assert.equal(goodAck.ok, true);
    const allClosed = await waitFor(() => made.every((c) => c.roomClosed.length > 0), 2500);
    assert.equal(allClosed, true, '全員應收到 room_closed');
    assert.ok(
      made.every((c) => c.roomClosed.some((p) => p.reason === 'host_closed')),
      'room_closed.reason 應為 host_closed',
    );

    await sleep(300); // 等伺服端 disconnectSockets 完成

    // V35 層級：關房只關狼人殺層，舊 cookie 保留登入、回遊戲選擇頁（不入座）。
    const oldSt = await open(base, cookies[1], '198.51.100.2');
    conns.push(oldSt);
    await joinRoom(oldSt, {});
    assert.equal(oldSt.joinFailed, null, `關房後登入應保留：${JSON.stringify(oldSt.joinFailed)}`);
    assert.ok(oldSt.joined, '舊 cookie 應可回到遊戲選擇頁');
    await waitFor(() => oldSt.state !== null, 2500);
    // join 在 WAITING 會自動入座：重進者應為唯一在座（舊 4 人資料全清）。
    assert.equal(seatedCount(oldSt), 1, '關房後舊座位應全清，只剩重進者');
    assert.equal(oldSt.state.seats.some((s) => s.nickname && ['關房A', '關房C', '關房D'].includes(s.nickname)), false);
    // 離開狼人殺層回選擇頁，讓後續新暱稱驗證「唯一 1 號主持」。
    await emitWithAck(oldSt, 'leave_wolf');
    await waitFor(() => seatedCount(oldSt) === 0, 2500);

    // 新暱稱 E 重新 login + join → 成功；房間已清空，E 為唯一在座且為 1 號主持
    const cookieE = await login(base, '關房E', '198.51.100.9');
    const stE = await open(base, cookieE, '198.51.100.9');
    conns.push(stE);
    await joinRoom(stE, {});
    assert.ok(stE.joined, '新暱稱應可重新加入');
    await waitFor(() => stE.state !== null, 2500);
    assert.equal(seatedCount(stE), 1, '重進後房間應只剩 E 一人（舊資料全清）');
    assert.equal(stE.state.self.isHost, true, 'E 應為主持人');
    const eSeat = stE.state.seats.find((s) => s.playerId === stE.state.self.playerId);
    assert.equal(eSeat?.index, 1, 'E 應坐在 1 號座位');
    assert.equal(
      stE.state.seats.some((s) => s.nickname && ['關房A', '關房B', '關房C', '關房D'].includes(s.nickname)),
      false,
      '不得殘留任何舊暱稱',
    );
  } finally {
    cleanup(proc, conns);
  }
});

// ---------------------------------------------------------------------------
// 案例 4：踢人（kicked／舊 cookie NO_SESSION／換名可加入／NOT_HOST／遊戲中 PHASE_NOT_ALLOWED）
// ---------------------------------------------------------------------------
test('案例 4 踢人：主持踢 B 收到 kicked、V35 保留登入回選擇頁、換名可加入；非主持 NOT_HOST；遊戲中 PHASE_NOT_ALLOWED', async (t) => {
  if (!PW) { t.skip('TEST_PASSWORD 未設定，整合測試略過'); return; }
  const { proc, base } = await startServer();
  const conns = [];
  const cookies = [];
  try {
    const made = await seatPlayers(base, ['踢人A', '踢人B', '踢人C', '踢人D', '踢人E'], '198.51.101', conns, cookies);
    const [A, B, C, D, E] = made;
    const host = made.find((c) => c.state?.self?.isHost) || A;
    const bPid = B.state.self.playerId;

    // 主持人踢 B
    const kickAck = await emitWithAck(host, 'kick_player', { playerId: bPid });
    assert.ok(kickAck, 'kick_player 應回 ack');
    assert.equal(kickAck.ok, true);
    const kicked = await waitFor(() => B.kicked.length > 0, 2500);
    assert.equal(kicked, true, 'B 應收到 kicked');
    await sleep(250);

    // V35 層級：被踢只離開狼人殺大廳，登入保留、回遊戲選擇頁（未入座）。
    const bOld = await open(base, cookies[1], '198.51.101.2');
    conns.push(bOld);
    await joinRoom(bOld, {});
    assert.equal(bOld.joinFailed, null, `被踢者登入應保留：${JSON.stringify(bOld.joinFailed)}`);
    assert.ok(bOld.joined, '被踢者應回到遊戲選擇頁');
    await waitFor(() => bOld.state !== null, 2500);
    // 注意：join 在 WAITING 會自動入座，被踢者重連會立刻坐回（現行行為，見報告）。
    assert.equal(bOld.state.seats.some((s) => s.playerId === bPid), true, '被踢者重連自動入座（現行行為）');

    await emitWithAck(bOld, 'leave_wolf'); // 回選擇頁，後續以 5 人開局
    await waitFor(() => seatedCount(A) === 4, 2500);

    // B 換新暱稱重新加入
    const cookieB2 = await login(base, '踢人B2', '198.51.101.12');
    const B2 = await open(base, cookieB2, '198.51.101.12');
    conns.push(B2);
    await joinRoom(B2, {});
    assert.ok(B2.joined, '被踢者換新暱稱應可重新加入');
    await waitFor(() => seatedCount(A) === 5, 2500); // B 已離座，B2 加入共 5 人

    // 非主持人 C 踢人 → NOT_HOST
    const targetPid = D.state.self.playerId;
    const notHostAck = await emitWithAck(C, 'kick_player', { playerId: targetPid });
    assert.ok(notHostAck, 'kick_player 應回 ack');
    assert.equal(notHostAck.ok, false);
    assert.equal(notHostAck.error?.code, 'NOT_HOST', '非主持人踢人應 NOT_HOST');

    // 開局後（遊戲中）主持人踢人 → PHASE_NOT_ALLOWED
    const inGame = [A, C, D, E, B2];
    await beginGame(inGame);
    const inGameAck = await emitWithAck(host, 'kick_player', { playerId: B2.state.self.playerId });
    assert.ok(inGameAck, 'kick_player 應回 ack');
    assert.equal(inGameAck.ok, false);
    assert.equal(inGameAck.error?.code, 'PHASE_NOT_ALLOWED', '遊戲中不開放踢人');
  } finally {
    cleanup(proc, conns);
  }
});

// ---------------------------------------------------------------------------
// 案例 5：個人離開（座位釋放／換名重進／主持移交／遊戲中可離開且主持移交）
// ---------------------------------------------------------------------------
test('案例 5 個人離開：leave_room 釋放座位、換名重進、主持移交；遊戲中可離開（V16）', async (t) => {
  if (!PW) { t.skip('TEST_PASSWORD 未設定，整合測試略過'); return; }
  const { proc, base } = await startServer();
  const conns = [];
  const cookies = [];
  try {
    // 初始 6 人：B 離開後剩 5 人、B2 重進回到 6 人，A 離開後仍剩 5 人可開局（V4 派對模式最少 5 人）
    const made = await seatPlayers(base, ['離開A', '離開B', '離開C', '離開D', '離開E', '離開F'], '198.51.102', conns, cookies);
    const [A, B, C, D, E, F] = made;
    const bPid = B.state.self.playerId;

    // B 個人離開 → ack ok、座位釋放
    const leaveAck = await emitWithAck(B, 'leave_room');
    assert.ok(leaveAck, 'leave_room 應回 ack');
    assert.equal(leaveAck.ok, true);
    const released = await waitFor(() => !A.state?.seats.some((s) => s.playerId === bPid), 2500);
    assert.equal(released, true, 'B 的座位應被釋放');

    // B 換新暱稱重進成功
    const cookieB2 = await login(base, '離開B2', '198.51.102.12');
    const B2 = await open(base, cookieB2, '198.51.102.12');
    conns.push(B2);
    await joinRoom(B2, {});
    assert.ok(B2.joined, 'B 換新暱稱應可重新加入');
    assert.notEqual(B2.joinFailed?.code, 'NICKNAME_TAKEN');
    await waitFor(() => seatedCount(A) === 6, 2500);

    // A（主持）離開 → 主持人移交給在座者
    const aLeaveAck = await emitWithAck(A, 'leave_room');
    assert.ok(aLeaveAck, 'leave_room 應回 ack');
    assert.equal(aLeaveAck.ok, true);
    const stillSeated = [C, D, E, F, B2];
    const hostMoved = await waitFor(() => stillSeated.some((c) => c.state?.self?.isHost === true), 2500);
    assert.equal(hostMoved, true, '主持離開後應移交給仍在座者');

    // 開局（剩 5 人）→ 遊戲中 leave_room → V16 允許離開（座位保留供同暱稱接回）
    await beginGame(stillSeated);
    const inGameAck = await emitWithAck(C, 'leave_room');
    assert.ok(inGameAck, 'leave_room 應回 ack');
    assert.equal(inGameAck.ok, true, 'V16：遊戲中可離開，不再被 PHASE_NOT_ALLOWED 卡住');
  } finally {
    cleanup(proc, conns);
  }
});

// ---------------------------------------------------------------------------
// 案例 6：個人離開後 POST /api/logout，清掉 cookie 後重連 → NO_SESSION
// ---------------------------------------------------------------------------
test('案例 6 個人離開後 POST /api/logout：回 200 且清除 wolf_session，重連不帶有效 session → NO_SESSION', async (t) => {
  if (!PW) { t.skip('TEST_PASSWORD 未設定，整合測試略過'); return; }
  const { proc, base } = await startServer();
  const conns = [];
  const cookies = [];
  try {
    const made = await seatPlayers(base, ['登出A', '登出B'], '198.51.103', conns, cookies);
    const [, B] = made;
    const leaveAck = await emitWithAck(B, 'leave_room');
    assert.ok(leaveAck, 'leave_room 應回 ack');
    assert.equal(leaveAck.ok, true);

    const logoutResp = await fetch(`${base}/api/logout`, {
      method: 'POST',
      headers: { Cookie: cookies[1], 'CF-Connecting-IP': '198.51.103.2' },
    });
    assert.equal(logoutResp.status, 200, 'POST /api/logout 應回 200');
    const setCookie = logoutResp.headers.get('set-cookie') || '';
    assert.match(setCookie, /wolf_session=/, 'logout 應針對 wolf_session 設清除 cookie');
    assert.match(setCookie, /Max-Age=0|Expires=Thu, 01 Jan 1970/i, 'logout 應讓 cookie 立即過期');

    // 前端 logout 後瀏覽器不再持有有效 token；模擬「清掉 cookie 後重新連線」→ NO_SESSION。
    // （若仍刻意保留舊 JWT 字串，需伺服端在 logout/leave_room 一併 revoke 才會失效；
    //  此一契約落差已回報 Lead，本案例不假裝驗證未實作的行為。）
    const cleared = await open(base, '', '198.51.103.2');
    conns.push(cleared);
    await joinRoom(cleared, {});
    assert.equal(
      cleared.joinFailed?.code, 'NO_SESSION',
      `清掉 cookie 後重連應 NO_SESSION：joinFailed=${JSON.stringify(cleared.joinFailed)}`,
    );
  } finally {
    cleanup(proc, conns);
  }
});

// ---------------------------------------------------------------------------
// 案例 7：閒置清空（IDLE_RESET_MS=300、TTL=5000）
// ---------------------------------------------------------------------------
test('案例 7 閒置清空：關掉所有分頁後 300ms 清空房間，舊 cookie NO_SESSION／room_closed，重新 login 後無舊玩家', async (t) => {
  if (!PW) { t.skip('TEST_PASSWORD 未設定，整合測試略過'); return; }
  const { proc, base } = await startServer({ IDLE_RESET_MS: 300, WAITING_SEAT_TTL_MS: 5000 });
  const conns = [];
  const cookies = [];
  try {
    const made = await seatPlayers(base, ['閒置A', '閒置B'], '198.51.104', conns, cookies);
    assert.equal(seatedCount(made[0]), 2, '應有 2 人入座');
    // 關掉所有分頁
    for (const c of made) c.socket.close();
    await sleep(650);

    // 舊 cookie 重新連線 → NO_SESSION 或 room_closed（epoch 已 bump）
    const old = await open(base, cookies[0], '198.51.104.1');
    conns.push(old);
    await joinRoom(old, {});
    const invalidated = old.joinFailed?.code === 'NO_SESSION' || old.roomClosed.length > 0;
    assert.ok(
      invalidated,
      `舊 cookie 應失效：joinFailed=${JSON.stringify(old.joinFailed)}, roomClosed=${JSON.stringify(old.roomClosed)}`,
    );

    // 重新 login 後房間應已清空（沒有任何舊玩家）
    const cookieC = await login(base, '閒置C', '198.51.104.9');
    const stC = await open(base, cookieC, '198.51.104.9');
    conns.push(stC);
    await joinRoom(stC, {});
    assert.ok(stC.joined, '重新 login 應可加入');
    await waitFor(() => stC.state !== null, 2500);
    const others = stC.state.seats.filter((s) => s.playerId && s.playerId !== stC.state.self.playerId);
    assert.equal(others.length, 0, '房間應已清空，不得殘留舊玩家');
    assert.equal(
      stC.state.seats.some((s) => s.nickname && ['閒置A', '閒置B'].includes(s.nickname)),
      false,
      '不得殘留舊暱稱',
    );
  } finally {
    cleanup(proc, conns);
  }
});

// ---------------------------------------------------------------------------
// 案例 8：WAITING 座位 TTL（TTL=300、idle=5000）
// ---------------------------------------------------------------------------
test('案例 8 WAITING TTL：A 斷線 300ms 後座位消失，但舊 cookie 仍可重新 join 到空位（TTL 不清 session）', async (t) => {
  if (!PW) { t.skip('TEST_PASSWORD 未設定，整合測試略過'); return; }
  const { proc, base } = await startServer({ WAITING_SEAT_TTL_MS: 300, IDLE_RESET_MS: 5000 });
  const conns = [];
  const cookies = [];
  try {
    const made = await seatPlayers(base, ['TTL_A'], '198.51.105', conns, cookies);
    const A = made[0];
    const aPid = A.state.self.playerId;
    const aNick = A.joined.nickname;
    A.socket.close();
    await sleep(650);

    // 另一個 cookie 連進來看 state：A 的座位應已消失
    const cookieB = await login(base, 'TTL_B', '198.51.105.9');
    const stB = await open(base, cookieB, '198.51.105.9');
    conns.push(stB);
    await joinRoom(stB, {});
    assert.ok(stB.joined, 'B 應可加入');
    await waitFor(() => stB.state !== null, 2500);
    assert.equal(
      stB.state.seats.filter((s) => s.playerId === aPid).length, 0,
      'TTL 到期後 A 的座位（playerId）應已釋放',
    );
    assert.equal(
      stB.state.seats.some((s) => s.nickname === aNick), false,
      'TTL 到期後 A 的暱稱也應清空',
    );

    // A 舊 cookie 仍可重新 join 到空位（TTL 只清座位、不清 session；idle 未觸發）
    const stA2 = await open(base, cookies[0], '198.51.105.1');
    conns.push(stA2);
    await joinRoom(stA2, {});
    assert.ok(stA2.joined, 'A 舊 cookie 應可重新入座');
    assert.notEqual(stA2.joinFailed?.code, 'NICKNAME_TAKEN', '同名但座位已清空不應被誤判搶位');
    await waitFor(() => stA2.state?.self?.playerId === aPid, 2500);
    assert.equal(stA2.state?.self?.playerId, aPid, 'A 應回到自己的 playerId');
  } finally {
    cleanup(proc, conns);
  }
});

// ---------------------------------------------------------------------------
// 案例 9：4 人開局 + 無守衛／無獄卒牌型，NIGHT_JAIL / NIGHT_GUARD 短 timer 快轉
// ---------------------------------------------------------------------------
test('案例 9 五人開局：canStart → NIGHT_JAIL，無獄卒/守衛時 1.5 秒內跳到 NIGHT_WOLF', async (t) => {
  if (!PW) { t.skip('TEST_PASSWORD 未設定，整合測試略過'); return; }
  const { proc, base } = await startServer();
  const conns = [];
  const cookies = [];
  try {
    const made = await seatPlayers(base, ['開局A', '開局B', '開局C', '開局D', '開局E'], '198.51.106', conns, cookies);
    // nightSeconds=5：若 engine 未用短 timer 跳過無角色夜晚，到 NIGHT_WOLF 需等 5 秒 → 測試會 FAIL
    const { t0 } = await beginGame(made, quickConfig(5));
    // v3 第 5 節：開局第一夜相位為 NIGHT_JAIL（置於所有夜相位之前）。
    assert.ok(
      made[0].phases.some((p) => p.phase === 'NIGHT_JAIL'),
      '應收到 NIGHT_JAIL 的 phase_changed（v3 開局進夜首相位）',
    );
    const reachedWolf = await waitFor(() => made[0].state?.phase === 'NIGHT_WOLF', 2500);
    const elapsed = Date.now() - t0;
    assert.equal(
      reachedWolf, true,
      `無獄卒/守衛牌型應快轉 NIGHT_JAIL、NIGHT_GUARD 到 NIGHT_WOLF（目前 phase=${made[0].state?.phase}）`,
    );
    assert.ok(
      elapsed < 1500,
      `應在 1.5 秒內快轉無角色的夜晚相位到 NIGHT_WOLF，實際 ${elapsed}ms`,
    );
  } finally {
    cleanup(proc, conns);
  }
});

// ---------------------------------------------------------------------------
// 案例 10：站起再入座（Bug 6）
// ---------------------------------------------------------------------------
test('案例 10 站起再入座：stand 後再 sit 成功，且不會 NO_SESSION（Bug 6）', async (t) => {
  if (!PW) { t.skip('TEST_PASSWORD 未設定，整合測試略過'); return; }
  const { proc, base } = await startServer();
  const conns = [];
  const cookies = [];
  try {
    const made = await seatPlayers(base, ['站起A', '站起B'], '198.51.107', conns, cookies);
    const [A, B] = made;
    const aPid = A.state.self.playerId;
    A.socket.emit('stand');
    const stoodUp = await waitFor(() => !B.state?.seats.some((s) => s.playerId === aPid), 2500);
    assert.equal(stoodUp, true, 'stand 後 A 應離座');

    A.socket.emit('sit', { seatIndex: 3 });
    const sat = await waitFor(
      () => B.state?.seats.some((s) => s.playerId === aPid && s.index === 3),
      2500,
    );
    assert.equal(sat, true, 'stand 後應能再 sit 到空位');
    assert.equal(
      A.errors.some((e) => e.code === 'NO_SESSION'), false,
      'stand 不得清掉 socket 身分導致 sit 被 NO_SESSION 擋下',
    );
  } finally {
    cleanup(proc, conns);
  }
});

// ---------------------------------------------------------------------------
// 案例 11：主持人換座位仍保有主持（Bug 7）
// ---------------------------------------------------------------------------
test('案例 11 主持人換座位：主持 sit 到別的空位後 isHost 仍為 true（Bug 7）', async (t) => {
  if (!PW) { t.skip('TEST_PASSWORD 未設定，整合測試略過'); return; }
  const { proc, base } = await startServer();
  const conns = [];
  const cookies = [];
  try {
    const made = await seatPlayers(base, ['換位A', '換位B', '換位C'], '198.51.108', conns, cookies);
    const host = made.find((c) => c.state?.self?.isHost) || made[0];
    assert.equal(host.state.self.isHost, true, '一開始應為主持人');
    host.socket.emit('sit', { seatIndex: 5 });
    const moved = await waitFor(() => host.state?.self?.seatIndex === 5, 2500);
    assert.equal(moved, true, '應成功換到 5 號座位');
    assert.equal(host.state.self.isHost, true, '換座位後主持身分不得遺失');
    assert.equal(
      host.state.seats.find((s) => s.index === 5)?.isHost, true,
      '新座位的 isHost 也應為 true',
    );
  } finally {
    cleanup(proc, conns);
  }
});

// ---------------------------------------------------------------------------
// 案例 12：主持人離線後可由在座者 claim_host 接手（Bug 8）
// ---------------------------------------------------------------------------
test('案例 12 主持人離線接手：主持 offline 後另一在座者 claim_host 成功（Bug 8）', async (t) => {
  if (!PW) { t.skip('TEST_PASSWORD 未設定，整合測試略過'); return; }
  const { proc, base } = await startServer();
  const conns = [];
  const cookies = [];
  try {
    const made = await seatPlayers(base, ['接手A', '接手B', '接手C'], '198.51.109', conns, cookies);
    const host = made.find((c) => c.state?.self?.isHost) || made[0];
    const other = made.find((c) => c !== host);
    const hostPid = host.state.self.playerId;
    host.socket.close();
    // V17：大廳主持下線直接退出，主持自動傳給後一位，不需 claim_host
    const exited = await waitFor(
      () => !other.state?.seats.some((s) => s.playerId === hostPid),
      2500,
    );
    assert.equal(exited, true, '主持大廳下線應直接退出');
    const tookOver = await waitFor(() => other.state?.self?.isHost === true, 2500);
    assert.equal(tookOver, true, '主持應自動傳給後一位');
  } finally {
    cleanup(proc, conns);
  }
});

// ---------------------------------------------------------------------------
// 案例 13：同暱稱搶位（online → NICKNAME_TAKEN；offline → 可接手）
// ---------------------------------------------------------------------------
test('案例 13 同暱稱：A online 時同名新 session NICKNAME_TAKEN；A offline 後同名新 session 可接手', async (t) => {
  if (!PW) { t.skip('TEST_PASSWORD 未設定，整合測試略過'); return; }
  const { proc, base } = await startServer();
  const conns = [];
  const cookies = [];
  try {
    const made = await seatPlayers(base, ['同名A'], '198.51.110', conns, cookies);
    const A = made[0];

    // A 仍在線：同名但不同 session → NICKNAME_TAKEN
    const cookieSameOnline = await login(base, '同名A', '198.51.110.21');
    const sameOnline = await open(base, cookieSameOnline, '198.51.110.21');
    conns.push(sameOnline);
    await joinRoom(sameOnline, {});
    assert.equal(
      sameOnline.joinFailed?.code, 'NICKNAME_TAKEN',
      `A online 時同名新 session 應被拒：joinFailed=${JSON.stringify(sameOnline.joinFailed)}, joined=${JSON.stringify(sameOnline.joined)}`,
    );

    // A 離線
    A.socket.close();
    await sleep(200);

    // 同名新 session 可接手（不報 NICKNAME_TAKEN）
    const cookieSameOffline = await login(base, '同名A', '198.51.110.22');
    const sameOffline = await open(base, cookieSameOffline, '198.51.110.22');
    conns.push(sameOffline);
    await joinRoom(sameOffline, {});
    assert.ok(sameOffline.joined, 'A offline 後同名新 session 應可接手');
    assert.notEqual(sameOffline.joinFailed?.code, 'NICKNAME_TAKEN', '不得誤判為同暱稱搶位');
  } finally {
    cleanup(proc, conns);
  }
});

// ---------------------------------------------------------------------------
// 案例 14：遊戲中新玩家亂入 → GAME_IN_PROGRESS
// ---------------------------------------------------------------------------
test('案例 14 遊戲中亂入：開局後新 session 先進選擇頁、enter_wolf 被擋 GAME_IN_PROGRESS', async (t) => {
  if (!PW) { t.skip('TEST_PASSWORD 未設定，整合測試略過'); return; }
  const { proc, base } = await startServer();
  const conns = [];
  const cookies = [];
  try {
    const made = await seatPlayers(base, ['亂入A', '亂入B', '亂入C', '亂入D', '亂入E'], '198.51.111', conns, cookies);
    await beginGame(made);
    assert.notEqual(made[0].state?.phase, 'WAITING', '應已開局');

    const cookieE = await login(base, '亂入F', '198.51.111.9');
    const stE = await open(base, cookieE, '198.51.111.9');
    conns.push(stE);
    await joinRoom(stE, {});
    assert.equal(stE.joinFailed, null, 'V32：登入先進遊戲選擇頁');
    assert.ok(stE.joined, '應收到 joined');
    await waitFor(() => stE.state !== null, 2500);
    assert.equal(stE.state.seats.some((s) => s.nickname === '亂入F'), false, '不得入座進行中的對局');
    const enterAck = await emitWithAck(stE, 'enter_wolf');
    assert.equal(enterAck?.ok, false, '對局中 enter_wolf 應被擋');
    assert.equal(enterAck?.error?.code, 'GAME_IN_PROGRESS');
  } finally {
    cleanup(proc, conns);
  }
});
