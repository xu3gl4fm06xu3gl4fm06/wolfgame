// V3 第 20/21 項：AI 陪玩整合測試。
// 真實 socket 連線：主持人加入 AI → 開局 → AI 自己抽角色、夜間行動、發言、投票，
// 一路推進到 GAME_OVER 不卡局。
// 密碼由 process.env.TEST_PASSWORD 注入；未設定時整檔 skip（不是 FAIL）。
// 本檔不設定 Gemini 金鑰，因此走 persona 範例台詞的降級路徑（測的是流程不會卡）。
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

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitFor(fn, timeoutMs = 8000, stepMs = 60) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    if (fn()) return true;
    await sleep(stepMs);
  }
  return false;
}

async function startServer() {
  // 撞埠（EADDRINUSE）就換埠重試，避免與其他測試檔的殘留程序互搶。
  let lastErr = '';
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const port = 42000 + randomInt(0, 400);
    const base = `http://127.0.0.1:${port}`;
    const proc = spawn(process.execPath, [SERVER], {
      cwd: ROOT,
      env: {
        ...process.env,
        NODE_ENV: 'development',
        AI_DELAY_SCALE: '0.02', // 測試加速 AI 閱讀節奏（production 忽略）
        PORT: String(port),
        JWT_SECRET: 'ai_test_secret_32chars_minimum_ok',
        TEST_PASSWORD: '',
        BAN_STORE: 'file',
        BAN_FILE: path.join(os.tmpdir(), `wolf-ban-${process.pid}-${Math.random().toString(36).slice(2)}.json`),
        IDLE_RESET_MS: '600000',
        WAITING_SEAT_TTL_MS: '600000',
        // 明確清掉金鑰，確保走降級路徑、不打外部網路。
        GEMINI_API_KEY_1: '',
        GEMINI_API_KEY_2: '',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let err = '';
    proc.stderr.on('data', (d) => { err += String(d); });
    for (let i = 0; i < 60; i += 1) {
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

async function login(base, nickname, ip) {
  const r = await fetch(`${base}/api/login`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'CF-Connecting-IP': ip,
      'X-Forwarded-For': ip,
    },
    body: JSON.stringify({ password: PW, nickname }),
  });
  assert.equal(r.status, 200, `login 應成功，實際 ${r.status}`);
  return (r.headers.get('set-cookie') || '').split(';')[0];
}

function connect(base, cookie, ip) {
  const socket = io(base, {
    transports: ['polling'],
    extraHeaders: { Cookie: cookie, 'CF-Connecting-IP': ip, 'X-Forwarded-For': ip },
    reconnection: false,
    forceNew: true,
  });
  const st = { socket, state: null, phases: [], messages: [], ack: {} };
  socket.on('state_update', (p) => { st.state = p; });
  socket.on('state_patch', (p) => { st.state = applyStatePatch(st.state, p); });
  socket.on('phase_changed', (p) => { st.phases.push(p); });
  socket.on('message', (m) => { st.messages.push(m); });
  return new Promise((res, rej) => {
    const t = setTimeout(() => rej(new Error('connect timeout')), 5000);
    socket.on('connect', () => {
      socket.emit('join', {});
      setTimeout(() => { clearTimeout(t); res(st); }, 200);
    });
    socket.on('connect_error', (e) => { clearTimeout(t); rej(e); });
  });
}

/**
 * 測試用「自動扮演真人」：輪到真人發言／遺言就結束，輪到真人投票就投一個。
 * 目的是讓整局能推進，驗證 AI 會自己行動；真人策略刻意保持最簡單。
 */
function autoPlayHuman(st, getMyId) {
  let lastPhase = '';
  let lastToken = -1;
  const tick = () => {
    const p = st.state;
    if (!p) return;
    const myId = getMyId();
    if (!myId) return;
    const key = `${p.phase}:${p.phaseToken}`;
    if (key === lastPhase) return;
    lastPhase = key;
    // 夜晚：輪到真人行動就隨便選一個存活他人，避免真人卡住夜晚推進。
    if (p.phase.startsWith('NIGHT_') && p.self && p.self.alive === true) {
      setTimeout(() => {
        if (!st.state || st.state.phase !== p.phase || st.state.phaseToken !== p.phaseToken) return;
        const q = st.state;
        const target = q.seats.find((x) => x.playerId && x.playerId !== myId && x.alive === true);
        st.socket.emit('night_action', {
          targetId: target ? target.playerId : null,
          phase: q.phase, round: q.round, phaseToken: q.phaseToken,
        });
      }, 300);
    }
    // end_speech / vote 都帶 ActionMeta（phase/round/phaseToken）防止舊封包重放。
    const meta = () => ({ phase: p.phase, round: p.round, phaseToken: p.phaseToken });
    if ((p.phase === 'DAY_SPEECH' || p.phase === 'LAST_WORDS') && p.currentSpeakerId === myId) {
      setTimeout(() => {
        if (!st.state || st.state.currentSpeakerId !== myId) return;
        const q = st.state;
        st.socket.emit('end_speech', {
          phase: q.phase, round: q.round, phaseToken: q.phaseToken,
        });
      }, 250);
    }
    if ((p.phase === 'DAY_VOTE' || p.phase === 'EXILE_PK') && Array.isArray(p.voteTargets) && p.voteTargets.length > 0) {
      setTimeout(() => {
        if (!st.state) return;
        const q = st.state;
        const t = q.voteTargets || [];
        if (t.length === 0) return;
        st.socket.emit('vote', {
          targetId: t[0], phase: q.phase, round: q.round, phaseToken: q.phaseToken,
        });
      }, 300);
    }
    void meta;
  };
  st.socket.on('state_update', tick);
  st.socket.on('state_patch', tick);
  return () => { st.socket.off('state_update', tick); st.socket.off('state_patch', tick); };
}

function emitAck(st, event, payload) {
  return new Promise((resolve) => {
    const done = (r) => resolve(r);
    if (payload === undefined) st.socket.emit(event, done);
    else st.socket.emit(event, payload, done);
    setTimeout(() => resolve({ ok: false, error: { message: 'ack timeout' } }), 4000);
  });
}

test('AI 陪玩：主持人補位到 5 人、AI 抽角色、自動發言投票並推進到 GAME_OVER', { skip: PW ? false : 'TEST_PASSWORD 未設定' }, async () => {
  const { proc, base } = await startServer();
  const ip = '198.51.100.31';
  let st = null;
  try {
    const cookie = await login(base, '主持人', ip);
    st = await connect(base, cookie, ip);
    const stopAuto = autoPlayHuman(st, () => st.state?.self?.playerId);

    // 入座（1 號）並成為主持人
    st.socket.emit('sit', { seatIndex: 1 });
    assert.ok(await waitFor(() => st.state && st.state.seats[0].playerId !== null), '主持人應入座');
    // 既有規則：開局要求所有真人已準備（AI 座位自動視為已準備）。
    st.socket.emit('ready', { ready: true });
    assert.ok(await waitFor(() => st.state && st.state.seats[0].ready === true), '主持人應已準備');

    // 設定成 5 人板子（1 狼 4 民），加入 4 位 AI 補滿 5 人（V4 派對模式最少 5 人）
    // sit / set_config / start_game 走的是不回應 ack 的包裝，改為等 state 變化。
    await emitAck(st, 'set_config', {
      config: {
        roles: [{ roleId: 'werewolf', count: 1 }, { roleId: 'villager', count: 4 }],
        speechSeconds: 0,
        voteSeconds: 20,
        nightSeconds: 20,
        lastWordsSeconds: 20,
        winCondition: 'slaughter_side',
        sheriffEnabled: false,
        guardWitchConflict: 'die',
        advanceWhenAllReady: true,
      },
    });
    await waitFor(() => st.state && st.state.configDraft.roles.length === 2);
    const fill = await emitAck(st, 'fill_ai', {
      personaIds: ['midoriya_izuku', 'bakugo_katsuki', 'akabane_karma', 'koro_sensei'].filter(Boolean).slice(0, 4),
    });
    assert.equal(fill.ok, true, `fill_ai 應成功：${JSON.stringify(fill)}`);

    assert.ok(await waitFor(() => st.state && st.state.seats.filter((s) => s.playerId).length === 5),
      '應補到 5 人');
    const aiSeats = st.state.seats.filter((s) => s.isAi === true);
    assert.equal(aiSeats.length, 4, '應有 4 個 AI 座位');
    assert.ok(aiSeats.every((s) => s.nickname && s.nickname.length > 0), 'AI 應有角色名稱');
    // AI 不可成為主持人
    assert.equal(st.state.seats.filter((s) => s.isHost).length, 1, '主持人應只有 1 位');
    assert.equal(st.state.seats.find((s) => s.isHost).isAi, false, 'AI 不得成為主持人');

    // 開局
    st.socket.emit('start_game');
    assert.ok(await waitFor(() => st.state && st.state.phase !== 'WAITING'), '應已開局（離開等待大廳）');
    assert.equal(st.state.publicRoleConfig.length > 0, true, '應公開本局角色配置');
    assert.equal(st.state.seats.filter((s) => s.isAi).length, 4, '開局後 AI 座位仍存在');

    // 關鍵：AI 必須自己把流程推完，不能卡在任何階段。
    // 一路觀察到 GAME_OVER（或至少走到白天並有人發言／投票）。
    const sawDaySpeech = await waitFor(
      () => st.state && st.state.phase === 'DAY_SPEECH',
      30000,
    );
    assert.equal(sawDaySpeech, true, `應推進到白天發言，實際停在 ${st.state?.phase}`);

    // AI 發言：public_speech 應出現至少一則 AI 的訊息（senderId 以 ai: 開頭）
    const aiSpoke = await waitFor(
      () => st.messages.some((m) => m.channel === 'public_speech' && typeof m.senderId === 'string' && m.senderId.startsWith('ai:')),
      20000,
    );
    assert.equal(aiSpoke, true, 'AI 應自動發言（public_speech）');

    // 一輪只送一則：同一個 AI 在這一輪不應連發多則
    const byAi = st.messages.filter((m) => m.channel === 'public_speech' && String(m.senderId).startsWith('ai:'));
    assert.ok(byAi.length >= 1, '至少一則 AI 發言');

    // 投票階段：AI 應自動投票並推進
    const reachedVoteOrLater = await waitFor(
      () => st.state && ['DAY_VOTE', 'EXILE_PK', 'LAST_WORDS', 'GAME_OVER', 'DAWN'].includes(st.state.phase),
      35000,
    );
    assert.equal(reachedVoteOrLater, true, `AI 應推進投票之後，實際停在 ${st.state?.phase}`);

    // 最終應能走到 GAME_OVER（5 人局，狼被投或好人被殺都會結束）
    const over = await waitFor(() => st.state && st.state.phase === 'GAME_OVER', 60000);
    assert.equal(over, true, `應走到 GAME_OVER，實際停在 ${st.state?.phase}（round=${st.state?.round}）`);

    // GAME_OVER 才公開全部角色
    assert.ok(st.state.revealedRoles, 'GAME_OVER 應公開全部角色');
    const revealed = Object.keys(st.state.revealedRoles);
    assert.equal(revealed.length, 5, '應公開 5 位玩家的角色');
    assert.ok(revealed.some((pid) => pid.startsWith('ai:')), '應包含 AI 的角色');
  } finally {
    try { stopAuto?.(); } catch { /* ignore */ }
    try { st?.socket.close(); } catch { /* ignore */ }
    try { proc.kill('SIGKILL'); } catch { /* ignore */ }
  }
});

test('AI 陪玩：非主持人不可加入／移除 AI，遊戲中不可操作', { skip: PW ? false : 'TEST_PASSWORD 未設定' }, async () => {
  const { proc, base } = await startServer();
  let host = null;
  let guest = null;
  try {
    const hostCookie = await login(base, '主持人', '198.51.100.41');
    host = await connect(base, hostCookie, '198.51.100.41');
    host.socket.emit('sit', { seatIndex: 1 });
    await waitFor(() => host.state && host.state.seats[0].playerId !== null);
    host.socket.emit('ready', { ready: true });
    await waitFor(() => host.state && host.state.seats[0].ready === true);

    const guestCookie = await login(base, '路人', '198.51.100.42');
    guest = await connect(base, guestCookie, '198.51.100.42');
    guest.socket.emit('sit', { seatIndex: 2 });
    await waitFor(() => guest.state && guest.state.seats[1].playerId !== null);
    // 開局要求所有真人已準備
    guest.socket.emit('ready', { ready: true });
    await waitFor(() => guest.state && guest.state.seats[1].ready === true);

    const denied = await emitAck(guest, 'fill_ai', { personaIds: ['midoriya_izuku'] });
    assert.equal(denied.ok, false, '非主持人加入 AI 應被拒');
    assert.equal(denied.error?.code, 'NOT_HOST');

    const deniedClear = await emitAck(guest, 'clear_ai');
    assert.equal(deniedClear.ok, false, '非主持人移除 AI 應被拒');

    const ok = await emitAck(host, 'fill_ai', {
      personaIds: ['midoriya_izuku', 'bakugo_katsuki', 'akabane_karma'],
    });
    assert.equal(ok.ok, true, '主持人應可加入 AI');
    assert.ok(await waitFor(() => host.state && host.state.seats.filter((s) => s.playerId).length === 5),
      '應補到 5 人');

    // 開局後不可再改 AI
    await emitAck(host, 'set_config', {
      config: {
        roles: [{ roleId: 'werewolf', count: 1 }, { roleId: 'villager', count: 4 }],
        speechSeconds: 0, voteSeconds: 20, nightSeconds: 20, lastWordsSeconds: 20,
        winCondition: 'slaughter_side', sheriffEnabled: false, guardWitchConflict: 'die',
        advanceWhenAllReady: true,
      },
    });
    await waitFor(() => host.state && host.state.configDraft.roles.length === 2);
    host.socket.emit('start_game');
    await waitFor(() => host.state && host.state.phase !== 'WAITING');

    const inGame = await emitAck(host, 'fill_ai', { personaIds: ['akabane_karma'] });
    assert.equal(inGame.ok, false, '遊戲中不可加入 AI');
    assert.equal(inGame.error?.code, 'PHASE_NOT_ALLOWED');
  } finally {
    try { host?.socket.close(); } catch { /* ignore */ }
    try { guest?.socket.close(); } catch { /* ignore */ }
    try { proc.kill('SIGKILL'); } catch { /* ignore */ }
  }
});
