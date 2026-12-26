// V4.1 回歸測試：遊戲進行中「關掉分頁」後，用同暱稱重新登入要能接回原座位與角色。
// 這是實際線上遇到的嚴重 bug：舊版在 GAME 中禁止同暱稱接管，導致玩家永遠回不了房間。
import test from 'node:test';
import assert from 'node:assert/strict';
import { io } from 'socket.io-client';
import { randomInt } from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import { applyStatePatch } from './state-patch-helper.mjs';
import { spawnTestServer } from './server-helper.mjs';

const PW = process.env.TEST_PASSWORD || '';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function startServer() {
  return spawnTestServer({ env: {
        NODE_ENV: 'development',
        JWT_SECRET: 'reconnect_test_secret_32chars_ok',
        TEST_PASSWORD: '',
        BAN_STORE: 'file',
        BAN_FILE: path.join(os.tmpdir(), `wolf-ban-${process.pid}-${Math.random().toString(36).slice(2)}.json`),
        IDLE_RESET_MS: '600000',
        WAITING_SEAT_TTL_MS: '600000',
        GEMINI_API_KEY_1: '',
        GEMINI_API_KEY_2: '',
      } });
}

async function login(base, nick, ip) {
  const r = await fetch(`${base}/api/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': ip, 'X-Forwarded-For': ip },
    body: JSON.stringify({ password: PW, nickname: nick }),
  });
  assert.equal(r.status, 200, `login 應成功：${r.status}`);
  return String(r.headers.getSetCookie?.()[0] ?? r.headers.get('set-cookie')).split(';')[0];
}

function connect(base, cookie, ip) {
  return new Promise((res, rej) => {
    const socket = io(base, {
      transports: ['polling'],
      extraHeaders: { Cookie: cookie, 'CF-Connecting-IP': ip, 'X-Forwarded-For': ip },
      reconnection: false,
    });
    const st = { socket, state: null, joined: false, joinFailed: null };
    const t = setTimeout(() => rej(new Error('connect timeout')), 20000);
    socket.on('state_update', (p) => { st.state = p; });
  socket.on('state_patch', (p) => { st.state = applyStatePatch(st.state, p); });
    socket.on('joined', () => { st.joined = true; });
    socket.on('join_failed', (p) => { st.joinFailed = p; });
    socket.on('connect', () => {
      socket.emit('join', {});
      setTimeout(() => { clearTimeout(t); res(st); }, 350);
    });
    socket.on('connect_error', (e) => { clearTimeout(t); rej(e); });
  });
}

async function waitFor(fn, timeoutMs, stepMs = 80) {
  timeoutMs = Math.max(timeoutMs ?? 20000, 20000); // BF：全套並行忙碌時事件可能遲到數秒，逾時下限 20 秒（條件成立即回，不拖慢）
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    if (fn()) return true;
    await sleep(stepMs);
  }
  return false;
}

test('遊戲中關掉分頁後，同暱稱重新登入可接回原座位與角色；陌生人仍被擋', async (t) => {
  if (!PW) { t.skip('TEST_PASSWORD 未設定，整合測試略過'); return; }
  const { proc, base } = await startServer();
  const sockets = [];
  try {
    const nicks = ['重連甲', '重連乙', '重連丙', '重連丁', '重連戊'];
    const ips = ['198.51.100.241', '198.51.100.242', '198.51.100.243', '198.51.100.244', '198.51.100.245'];
    for (let i = 0; i < nicks.length; i += 1) {
      const st = await connect(base, await login(base, nicks[i], ips[i]), ips[i]);
      sockets.push(st);
      st.socket.emit('sit', { seatIndex: i + 1 });
      st.socket.emit('ready', { ready: true });
      await sleep(120);
    }
    const host = sockets[0];
    assert.ok(await waitFor(() => host.state?.seats.filter((s) => s.playerId).length === 5, 5000), '五人應入座');
    host.socket.emit('set_config', {
      config: {
        roles: [
          { roleId: 'werewolf', count: 1 }, { roleId: 'seer', count: 1 },
          { roleId: 'witch', count: 1 }, { roleId: 'hunter', count: 1 },
          { roleId: 'villager', count: 1 },
        ],
        winCondition: 'slaughter_side', sheriffEnabled: false,
        speechSeconds: 60, voteSeconds: 60, nightSeconds: 60,
        guardWitchConflict: 'die', advanceWhenAllReady: false, lastWordsSeconds: 60,
      },
    });
    await sleep(250);
    assert.ok(await waitFor(() => host.state?.canStart === true, 5000), `應可開局：${host.state?.startBlockReason}`);
    host.socket.emit('start_game');
    assert.ok(await waitFor(() => host.state?.phase !== 'WAITING', 5000), '應已開局');

    // 乙關掉分頁（斷線），記下他的角色與座位
    const b = sockets[1];
    const bRole = b.state.self.role;
    const bSeat = b.state.self.seatIndex;
    assert.ok(bRole, '乙開局時應有角色');
    b.socket.close();
    sockets.splice(1, 1);
    assert.ok(await waitFor(() => host.state?.seats.find((s) => s.index === bSeat)?.online === false, 5000),
      '乙的座位應標記離線');

    // 同暱稱重新登入（新 cookie、新 session）→ 應接回同一座位與角色
    const b2 = await connect(base, await login(base, '重連乙', '198.51.100.250'), '198.51.100.250');
    sockets.push(b2);
    assert.equal(b2.joinFailed, null, `同暱稱應可接回：${JSON.stringify(b2.joinFailed)}`);
    assert.equal(b2.joined, true, '應收到 joined');
    assert.equal(b2.state.self.seatIndex, bSeat, '應回到原本座位');
    assert.equal(b2.state.self.role, bRole, '角色必須保留');
    assert.equal(b2.state.phase, host.state.phase, '應回到同一局');

    // 陌生人（不同暱稱）仍不可加入進行中的遊戲
    const stranger = await connect(base, await login(base, '陌生人', '198.51.100.251'), '198.51.100.251');
    sockets.push(stranger);
    // V32 層級：陌生人登入先進遊戲選擇頁，但不得入座；enter_wolf 被擋。
    assert.equal(stranger.joined, true, '陌生人應進遊戲選擇頁');
    assert.equal(stranger.state?.seats?.some((s) => s.nickname === '陌生人'), false, '陌生人不得入座');
    const enterAck = await new Promise((res) => { stranger.socket.emit('enter_wolf', {}, res); setTimeout(() => res(null), 15000); });
    assert.equal(enterAck?.ok, false);
    assert.equal(enterAck?.error?.code, 'GAME_IN_PROGRESS');
  } finally {
    for (const s of sockets) { try { s.socket.close(); } catch { /* ignore */ } }
    try { proc.kill('SIGKILL'); } catch { /* ignore */ }
  }
});
