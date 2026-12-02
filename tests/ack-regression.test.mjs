// 回歸測試：畸形 socket 事件不得讓伺服端 process 崩潰。
// 背景：線上 01:33 曾因 close_room handler 把 payload 物件當 ack 呼叫，
// 拋出 TypeError → 未捕獲例外 → Node 崩潰 → Render 重啟 → 全站 502。
// 密碼由 process.env.TEST_PASSWORD 注入，本檔不含密碼明文。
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

function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }
async function waitFor(fn, ms = 5000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { if (fn()) return true; await sleep(60); }
  return false;
}

async function startServer() {
  const port = 40000 + randomInt(0, 400);
  const base = `http://127.0.0.1:${port}`;
  const proc = spawn(process.execPath, [SERVER], {
    cwd: ROOT,
    env: { ...process.env, NODE_ENV: 'development', PORT: String(port), JWT_SECRET: 'ack_regression_secret_32chars', TEST_PASSWORD: '',
        BAN_STORE: 'file',
        BAN_FILE: path.join(os.tmpdir(), `wolf-ban-${process.pid}-${Math.random().toString(36).slice(2)}.json`), IDLE_RESET_MS: '60000', WAITING_SEAT_TTL_MS: '60000' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let stderr = '';
  let exited = false;
  proc.stderr.on('data', (d) => { stderr += String(d); });
  proc.stdout.on('data', (d) => { stderr += String(d); });
  proc.on('exit', () => { exited = true; });
  for (let i = 0; i < 50; i += 1) {
    try { const r = await fetch(`${base}/api/health`); if (r.status === 200) return { proc, base, getStderr: () => stderr, isExited: () => exited }; } catch { /* 尚未起來 */ }
    await sleep(100);
  }
  proc.kill('SIGKILL');
  throw new Error(`伺服器未啟動：${stderr}`);
}

async function login(base, nick) {
  const r = await fetch(`${base}/api/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': `10.9.${randomInt(0, 250)}.${randomInt(1, 250)}` },
    body: JSON.stringify({ password: PW, nickname: nick }),
  });
  assert.equal(r.status, 200, `login 應成功，實際 ${r.status}`);
  return (r.headers.get('set-cookie') || '').split(';')[0];
}

function connect(base, cookie) {
  const socket = io(base, { transports: ['polling'], extraHeaders: { Cookie: cookie, 'CF-Connecting-IP': cookie.slice(-8) }, reconnection: false, forceNew: true });
  const st = { socket, joined: null, errors: [], connected: false };
  socket.on('connect', () => { st.connected = true; });
  socket.on('joined', (p) => { st.joined = p; });
  socket.on('error', (p) => { st.errors.push(p); });
  return st;
}

function emit(st, event, ...args) {
  return new Promise((resolve) => {
    let done = false;
    const fin = (v) => { if (!done) { done = true; resolve(v); } };
    st.socket.emit(event, ...args, fin);
    setTimeout(() => fin({ timeout: true }), 2500);
  });
}

test('畸形 payload 事件不得讓伺服端崩潰（close_room / leave_room / kick_player / 技能事件）', { skip: !PW && '需要 TEST_PASSWORD' }, async (t) => {
  const { proc, base, getStderr, isExited } = await startServer();
  const sockets = [];
  try {
    const cookie = await login(base, '畸形測試員');
    const st = connect(base, cookie);
    sockets.push(st);
    await waitFor(() => st.connected, 8000);
    assert.ok(st.connected, '應連上伺服器');
    await emit(st, 'join', {});
    await waitFor(() => st.joined !== null, 5000);
    assert.ok(st.joined, '應 join 成功');

    // 關鍵：這些事件原本只宣告 (ack)，用戶端送 (payload, ack) 時會把物件當 function 呼叫。
    const attacks = [
      ['close_room', { evil: 'payload' }],
      ['leave_room', { evil: 'payload' }],
      ['kick_player', { playerId: 'nonexistent' }],
      ['knight_duel', { targetId: 'nonexistent' }],
      ['elder_silence', { targetId: 'nonexistent' }],
      ['white_wolf_explode', {}],
      ['cupid_link', { firstId: 'x', secondId: 'y' }],
      ['designate_substitute', { playerId: 'x' }],
      // 完全不帶 ack 的事件也不可崩潰
      ['join', { nickname: 'x' }],
      ['request_state', { junk: 1 }],
      ['heartbeat', { junk: 1 }],
    ];
    for (const [ev, payload] of attacks) {
      // 同時測「帶 payload + ack」與「只帶 payload 不帶 ack」兩種形式
      await emit(st, ev, payload, () => {});
      st.socket.emit(ev, payload);
    }
    // 也測原本正常形式（只帶 ack）
    await emit(st, 'close_room');

    await sleep(600);
    assert.equal(isExited(), false, '伺服端 process 不得結束');
    const after = await fetch(`${base}/api/health`);
    assert.equal(after.status, 200, '攻擊後 /api/health 仍須 200');
    const log = getStderr();
    assert.ok(!/TypeError: ack is not a function/.test(log), '不得再出現 ack is not a function');
    assert.ok(!/Node\.js v/.test(log), '不得出現 Node 崩潰堆疊');
  } finally {
    for (const s of sockets) { try { s.socket.close(); } catch {} }
    try { proc.kill('SIGKILL'); } catch {}
  }
});
