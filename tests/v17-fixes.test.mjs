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

import { readFileSync } from 'node:fs';
import { applyStatePatch } from './state-patch-helper.mjs';

test('V17-1 版權聲明只在遊戲選擇頁面最下面，遊戲裡不放，分遊戲歸屬', () => {
  const app = readFileSync(path.join(ROOT, 'src/App.tsx'), 'utf8');
  const hub = readFileSync(path.join(ROOT, 'src/views/GameHub.tsx'), 'utf8');
  const game = readFileSync(path.join(ROOT, 'src/views/Game.tsx'), 'utf8');
  const lobby = readFileSync(path.join(ROOT, 'src/views/Lobby.tsx'), 'utf8');
  const cr = readFileSync(path.join(ROOT, 'src/content/copyright.md'), 'utf8');
  assert.equal(app.includes('app-copyright'), false, '不得有第二個版權入口');
  assert.equal(app.includes("view !== 'hub'"), false, '遊戲內不再放版權');
  assert.ok(hub.includes('>版權聲明<'), '遊戲室底部有唯一版權入口');
  assert.equal(game.includes('版權'), false);
  assert.equal(lobby.includes('版權'), false);
  for (const k of ['## 遊戲室版權聲明', '## 狼人殺版權聲明', '## 誰是臥底、大富翁與即將推出遊戲版權聲明']) {
    assert.ok(cr.includes(k), `版權聲明應分清楚 ${k}`);
  }
});

test('V17-2 大廳主持下線：直接退出、後面號碼往前補齊、主持傳給後一位', async (t) => {
  if (!PW) { t.skip('TEST_PASSWORD 未設定'); return; }
  const { proc, base } = await startServer();
  const conns = [];
  try {
    const made = await seatPlayers(base, ['甲主持', '乙玩家', '丙玩家', '丁玩家'], '198.51.130', conns);
    const host = hostOf(made) || made[0];
    const others = made.filter((c) => c !== host);
    host.socket.close();
    const ok = await waitFor(() => others.every((c) => {
      const seated = c.state?.seats.filter((s) => s.playerId) ?? [];
      return seated.length === 3 && seated.map((s) => s.index).join(',') === '1,2,3';
    }), 3000);
    assert.equal(ok, true, '下線後座位應連續補號 1,2,3');
    // 主持傳給後一位（原 2 號乙玩家，補號後 1 號）
    const yi = made[1];
    await waitFor(() => yi.state?.self?.isHost === true, 2000);
    assert.equal(yi.state?.self?.isHost, true, '主持應傳給後一位替補玩家');
    assert.equal(yi.state?.self?.seatIndex, 1, '乙玩家號碼往前補到 1');
    assert.equal(made[3].state?.self?.seatIndex, 3, '丁玩家補到 3');
  } finally { cleanup(proc, conns); }
});

test('V17-3 遊戲中玩家消失：座位保留 AI 接管標示，本人回來接回', async (t) => {
  if (!PW) { t.skip('TEST_PASSWORD 未設定'); return; }
  const { proc, base } = await startServer();
  const conns = [];
  try {
    const made = await seatPlayers(base, ['局甲', '局乙', '局丙', '局丁', '局戊'], '198.51.131', conns);
    const host = hostOf(made) || made[0];
    host.socket.emit('set_config', {
      config: {
        roles: [{ roleId: 'werewolf', count: 1 }, { roleId: 'seer', count: 1 }, { roleId: 'villager', count: 3 }],
        winCondition: 'slaughter_side', sheriffEnabled: false,
        speechSeconds: 30, voteSeconds: 30, nightSeconds: 30,
        guardWitchConflict: 'die', advanceWhenAllReady: false, lastWordsSeconds: 30,
      },
    });
    await sleep(150);
    for (const c of made) c.socket.emit('ready', { ready: true });
    await waitFor(() => made.every((c) => c.state?.canStart === true), 2500);
    host.socket.emit('start_game');
    await waitFor(() => made[0].state?.phase && made[0].state.phase !== 'WAITING', 3000);

    const victim = made[2];
    const victimNick = victim.joined.nickname;
    const victimSeat = victim.state.self.seatIndex;
    victim.socket.close();
    const taken = await waitFor(() => made[0].state?.seats.some(
      (s) => s.index === victimSeat && s.aiTakeover === true && s.nickname === victimNick), 3000);
    assert.equal(taken, true, '遊戲中消失應保留座位並標示 AI 接管');

    const cookie2 = await login(base, victimNick, '198.51.131.21');
    const back = await open(base, cookie2, '198.51.131.21');
    conns.push(back);
    await joinRoom(back);
    assert.ok(back.joined, '本人應可接回');
    const cleared = await waitFor(() => made[0].state?.seats.some(
      (s) => s.index === victimSeat && s.aiTakeover === false && s.online === true), 3000);
    assert.equal(cleared, true, '本人回來後 AI 接管標示應清除');
    assert.equal(back.state?.self?.seatIndex, victimSeat);
  } finally { cleanup(proc, conns); }
});
