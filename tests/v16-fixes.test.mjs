// V16 回歸：房間被已登出／斷線的主持人卡住。
// 主持登出（/api/logout）／斷線／遊戲中 leave_room 後：座位釋放或可同暱稱接回、
// 主持立刻移交在線真人、舊 session 失效；全員離線閒置自動重置。
// 密碼由 TEST_PASSWORD 注入，未設定整組 SKIP。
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
let nextPort = 38500 + randomInt(0, 400);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitFor(pred, timeoutMs = 3000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) { if (pred()) return true; await sleep(40); }
  return false;
}

async function startServer(timers = {}) {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const port = nextPort; nextPort += 1;
    const base = `http://127.0.0.1:${port}`;
    const proc = spawn(process.execPath, [SERVER], {
      cwd: ROOT,
      env: {
        ...process.env, NODE_ENV: 'development', PORT: String(port),
        JWT_SECRET: 'integration_test_secret_32chars_min', TEST_PASSWORD: '',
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
      try { const r = await fetch(`${base}/api/health`); if (r.status === 200) return { proc, base }; } catch { /* wait */ }
      await sleep(100);
    }
    try { proc.kill('SIGKILL'); } catch { /* ignore */ }
    if (!err.includes('EADDRINUSE')) throw new Error(`伺服器未啟動：${err}`);
  }
  throw new Error('伺服器未啟動（撞埠）');
}

function cleanup(proc, conns) {
  for (const c of conns) { try { c.socket.close(); } catch { /* ignore */ } }
  try { proc.kill('SIGKILL'); } catch { /* ignore */ }
}

async function login(base, nick, ip) {
  const r = await fetch(`${base}/api/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': ip, 'X-Forwarded-For': ip },
    body: JSON.stringify({ password: PW, nickname: nick }),
  });
  assert.equal(r.status, 200, `login(${nick}) HTTP ${r.status}`);
  return (r.headers.get('set-cookie') || '').split(';')[0];
}

function open(base, cookie, ip) {
  const extraHeaders = { 'CF-Connecting-IP': ip, 'X-Forwarded-For': ip };
  if (cookie) extraHeaders.Cookie = cookie;
  const socket = io(base, { transports: ['polling'], extraHeaders, reconnection: false, forceNew: true });
  const st = { socket, state: null, joined: null, joinFailed: null, disconnected: false };
  socket.on('state_update', (p) => { st.state = p; });
  socket.on('state_patch', (p) => { st.state = applyStatePatch(st.state, p); });
  socket.on('joined', (p) => { st.joined = p; });
  socket.on('join_failed', (p) => { st.joinFailed = p; });
  socket.on('disconnect', () => { st.disconnected = true; });
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(st), 4000);
    socket.on('connect', () => setTimeout(() => { clearTimeout(timer); resolve(st); }, 100));
    socket.on('connect_error', () => { clearTimeout(timer); resolve(st); });
  });
}

async function joinRoom(st) {
  st.socket.emit('join', {}, () => {});
  await waitFor(() => st.joined !== null || st.joinFailed !== null, 2500);
  return st;
}

async function seatPlayers(base, nicks, ipPrefix, conns) {
  const made = [];
  for (let i = 0; i < nicks.length; i += 1) {
    const ip = `${ipPrefix}.${i + 1}`;
    const cookie = await login(base, nicks[i], ip);
    const st = await open(base, cookie, ip);
    st.cookie = cookie; st.ip = ip;
    conns.push(st);
    await joinRoom(st);
    assert.ok(st.joined, `${nicks[i]} 應 joined（${JSON.stringify(st.joinFailed)}）`);
    made.push(st);
  }
  await waitFor(() => made.every((c) => c.state?.seats?.filter((s) => s.playerId).length === nicks.length), 2500);
  return made;
}

function emitWithAck(st, event, payload) {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(null), 2500);
    const cb = (r) => { clearTimeout(timer); resolve(r); };
    if (payload === undefined) st.socket.emit(event, cb);
    else st.socket.emit(event, payload, cb);
  });
}

const hostOf = (conns) => conns.find((c) => c.state?.self?.isHost);

test('V16-1 主持 /api/logout：座位釋放、主持移交在線者、同暱稱可重登、舊 cookie 失效', async (t) => {
  if (!PW) { t.skip('TEST_PASSWORD 未設定'); return; }
  const { proc, base } = await startServer();
  const conns = [];
  try {
    const made = await seatPlayers(base, ['主持甲', '朋友乙', '朋友丙'], '198.51.120', conns);
    const host = hostOf(made) || made[0];
    const hostNick = host.joined.nickname;
    const hostPid = host.state.self.playerId;
    const others = made.filter((c) => c !== host);

    const resp = await fetch(`${base}/api/logout`, {
      method: 'POST', headers: { Cookie: host.cookie, 'CF-Connecting-IP': host.ip },
    });
    assert.equal(resp.status, 200);

    // 座位釋放 + 主持移交給在線者（不等 TTL、不需 claim_host）
    const released = await waitFor(
      () => others.every((c) => !c.state?.seats.some((s) => s.playerId === hostPid)), 2500);
    assert.equal(released, true, '登出後主持座位應釋放');
    const moved = await waitFor(() => others.some((c) => c.state?.self?.isHost === true), 2500);
    assert.equal(moved, true, '主持應移交給在線真人');

    // 舊 cookie 已失效
    const oldSt = await open(base, host.cookie, host.ip);
    conns.push(oldSt);
    await joinRoom(oldSt);
    assert.equal(oldSt.joinFailed?.code, 'NO_SESSION', '登出後舊 session 應失效');

    // 同暱稱重新登入不再 NICKNAME_TAKEN
    const cookie2 = await login(base, hostNick, '198.51.120.21');
    const back = await open(base, cookie2, '198.51.120.21');
    conns.push(back);
    await joinRoom(back);
    assert.ok(back.joined, `同暱稱重登應成功（${JSON.stringify(back.joinFailed)}）`);
    assert.notEqual(back.joinFailed?.code, 'NICKNAME_TAKEN');
  } finally { cleanup(proc, conns); }
});

test('V16-2 主持斷線：主持立刻移交在線者，同暱稱新登入接回座位', async (t) => {
  if (!PW) { t.skip('TEST_PASSWORD 未設定'); return; }
  const { proc, base } = await startServer();
  const conns = [];
  try {
    const made = await seatPlayers(base, ['斷線主持', '在線乙', '在線丙'], '198.51.121', conns);
    const host = hostOf(made) || made[0];
    const hostNick = host.joined.nickname;
    const hostSeat = host.state.self.seatIndex;
    const others = made.filter((c) => c !== host);

    host.socket.close();
    const moved = await waitFor(() => others.some((c) => c.state?.self?.isHost === true), 2500);
    assert.equal(moved, true, '主持斷線後應立刻移交，不等 TTL／claim_host');

    const cookie2 = await login(base, hostNick, '198.51.121.21');
    const back = await open(base, cookie2, '198.51.121.21');
    conns.push(back);
    await joinRoom(back);
    assert.ok(back.joined, `同暱稱接回應成功（${JSON.stringify(back.joinFailed)}）`);
    // V17：大廳下線直接退出並補號，重登是新座位（排在最後），不再保留原座位
    await waitFor(() => back.state?.self?.seatIndex != null, 2500);
    assert.equal(back.state?.self?.seatIndex, 3, '大廳下線退出後重登應排在最後');
  } finally { cleanup(proc, conns); }
});

test('V16-3 遊戲中主持 leave_room：允許離開、主持移交、同暱稱接回原座位', async (t) => {
  if (!PW) { t.skip('TEST_PASSWORD 未設定'); return; }
  const { proc, base } = await startServer();
  const conns = [];
  try {
    const made = await seatPlayers(base, ['局主持', '局乙', '局丙', '局丁', '局戊'], '198.51.122', conns);
    const host = hostOf(made) || made[0];
    const hostNick = host.joined.nickname;
    const hostSeat = host.state.self.seatIndex;
    const others = made.filter((c) => c !== host);

    host.socket.emit('set_config', {
      config: {
        roles: [
          { roleId: 'werewolf', count: 1 }, { roleId: 'seer', count: 1 }, { roleId: 'villager', count: 3 },
        ],
        winCondition: 'slaughter_side', sheriffEnabled: false,
        speechSeconds: 30, voteSeconds: 30, nightSeconds: 30,
        guardWitchConflict: 'die', advanceWhenAllReady: false, lastWordsSeconds: 30,
      },
    });
    await sleep(150);
    for (const c of made) c.socket.emit('ready', { ready: true });
    await waitFor(() => made.every((c) => c.state?.canStart === true), 2500);
    host.socket.emit('start_game');
    const started = await waitFor(() => made[0].state?.phase && made[0].state.phase !== 'WAITING', 3000);
    assert.equal(started, true, '應開局');

    const ack = await emitWithAck(host, 'leave_room');
    assert.ok(ack, 'leave_room 應回 ack');
    assert.equal(ack.ok, true, '遊戲中離開應成功，不再 PHASE_NOT_ALLOWED');

    const moved = await waitFor(() => others.some((c) => c.state?.self?.isHost === true), 2500);
    assert.equal(moved, true, '遊戲中主持離開應移交在線真人');

    const cookie2 = await login(base, hostNick, '198.51.122.21');
    const back = await open(base, cookie2, '198.51.122.21');
    conns.push(back);
    await joinRoom(back);
    assert.ok(back.joined, `遊戲中同暱稱接回应成功（${JSON.stringify(back.joinFailed)}）`);
    await waitFor(() => back.state?.self?.seatIndex === hostSeat, 2500);
    assert.equal(back.state?.self?.seatIndex, hostSeat, '應接回原座位（含角色）');
    assert.ok(back.state?.self?.role, '接回後應保有原角色');
  } finally { cleanup(proc, conns); }
});

test('V16-4 全員離線（遊戲中）：閒置逾時自動重置，新登入是乾淨房間', async (t) => {
  if (!PW) { t.skip('TEST_PASSWORD 未設定'); return; }
  const { proc, base } = await startServer({ IDLE_RESET_MS: 400, WAITING_SEAT_TTL_MS: 60000 });
  const conns = [];
  try {
    const made = await seatPlayers(base, ['全離甲', '全離乙'], '198.51.123', conns);
    for (const c of made) c.socket.close();
    await sleep(900);
    const cookie = await login(base, '全離甲', '198.51.123.21');
    const back = await open(base, cookie, '198.51.123.21');
    conns.push(back);
    await joinRoom(back);
    assert.ok(back.joined, '重置後同暱稱應可登入');
    await waitFor(() => back.state !== null, 2500);
    const others = back.state.seats.filter((s) => s.playerId && s.playerId !== back.state.self.playerId);
    assert.equal(others.length, 0, '全員離線重置後不得殘留舊玩家');
    assert.equal(back.state.self.isHost, true, '新房間第一人為主持');
  } finally { cleanup(proc, conns); }
});
