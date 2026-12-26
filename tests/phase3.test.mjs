// 第三階段（v3）真實 socket 整合測試：spawn 已建置伺服器、以 socket.io-client 跑代表性流程。
// 依據 docs/phase3-rules.md（第 3、4、5、6、7 節）。
// 密碼一律由 process.env.TEST_PASSWORD 注入，本檔／log／註解皆不含密碼明文；
// TEST_PASSWORD 未設定時每個 test 各自 t.skip（SKIP 而非 FAIL）。
// spawn 比照 tests/full-game.test.mjs：dist/server/server/index.js、NODE_ENV=development、
// 隨機唯一 port、JWT_SECRET、polling + extraHeaders(Cookie, CF-Connecting-IP)。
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

// 39000 起遞增，避開其它測試檔的 port 區段。
let nextPort = 39000 + randomInt(0, 300);
function allocPort() { const p = nextPort; nextPort += 1; return p; }

function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

async function waitFor(predicate, timeoutMs = 5000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    if (predicate()) return true;
    await sleep(50);
  }
  return false;
}

async function startServer() {
  // 埠可能被前一個測試的殘留程序暫佔（EADDRINUSE），撞到就換埠重試。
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
        IDLE_RESET_MS: '60000',
        WAITING_SEAT_TTL_MS: '60000',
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

function cleanup(proc, sts) {
  for (const st of sts) { try { st.socket.close(); } catch { /* ignore */ } }
  try { proc.kill('SIGKILL'); } catch { /* ignore */ }
}

async function login(base, nick, ip) {
  const r = await fetch(`${base}/api/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': ip, 'X-Forwarded-For': ip },
    body: JSON.stringify({ password: PW, nickname: nick }),
  });
  assert.equal(r.status, 200, `login(${nick}) 應成功，實際 ${r.status}`);
  return (r.headers.get('set-cookie') || '').split(';')[0];
}

function connect(base, cookie, ip) {
  const socket = io(base, {
    transports: ['polling'],
    extraHeaders: { Cookie: cookie, 'CF-Connecting-IP': ip, 'X-Forwarded-For': ip },
    reconnection: false, forceNew: true,
  });
  const st = {
    socket, state: null, errors: [], phases: [], messages: [],
    joined: null, joinFailed: null, gameOver: null,
  };
  socket.on('state_update', (p) => { st.state = p; });
  socket.on('state_patch', (p) => { st.state = applyStatePatch(st.state, p); });
  socket.on('error', (p) => { st.errors.push(p); });
  socket.on('phase_changed', (p) => { st.phases.push(p); });
  socket.on('message', (m) => { st.messages.push(m); });
  socket.on('game_over', (p) => { st.gameOver = p; });
  socket.on('joined', (p) => { st.joined = p; });
  socket.on('join_failed', (p) => { st.joinFailed = p; });
  socket.on('room_closed', (p) => { st.roomClosed = p; });
  socket.on('kicked', (p) => { st.kicked = p; });
  return new Promise((res, rej) => {
    const t = setTimeout(() => rej(new Error('connect timeout')), 4000);
    socket.on('connect', () => {
      socket.emit('join', {});
      setTimeout(() => { clearTimeout(t); res(st); }, 250);
    });
    socket.on('connect_error', (e) => { clearTimeout(t); rej(e); });
  });
}

function meta(st) {
  return { phase: st.state.phase, round: st.state.round, phaseToken: st.state.phaseToken };
}

function emitAck(st, event, payload) {
  return new Promise((resolve) => {
    let done = false;
    const timer = setTimeout(() => { if (!done) { done = true; resolve(null); } }, 2500);
    const cb = (r) => { if (!done) { done = true; clearTimeout(timer); resolve(r); } };
    if (payload === undefined) st.socket.emit(event, cb);
    else st.socket.emit(event, payload, cb);
  });
}

async function seatPlayers(base, nicks, sts) {
  const made = [];
  for (let i = 0; i < nicks.length; i += 1) {
    const ip = `198.51.130.${i + 1}`;
    const cookie = await login(base, nicks[i], ip);
    const st = await connect(base, cookie, ip);
    sts.push(st);
    assert.ok(st.joined, `${nicks[i]} 應收到 joined（joinFailed=${JSON.stringify(st.joinFailed)}）`);
    made.push(st);
  }
  await waitFor(
    () => made.every((s) => s.state?.seats?.filter((x) => x.playerId).length === nicks.length),
    3000,
  );
  return made;
}

function config(roles, opts = {}) {
  return {
    roles,
    winCondition: opts.winCondition || 'slaughter_all',
    sheriffEnabled: false,
    speechSeconds: opts.speechSeconds ?? 1,
    voteSeconds: opts.voteSeconds ?? 1,
    nightSeconds: opts.nightSeconds ?? 2,
    guardWitchConflict: 'die',
    advanceWhenAllReady: opts.advanceWhenAllReady ?? true,
    lastWordsSeconds: 1,
  };
}

async function beginGame(sts, cfg) {
  const host = sts.find((s) => s.state?.self?.isHost) || sts[0];
  host.socket.emit('set_config', { config: cfg });
  await sleep(150);
  for (const st of sts) st.socket.emit('ready', { ready: true });
  const canStart = await waitFor(() => sts.every((s) => s.state?.canStart === true), 3000);
  assert.equal(canStart, true, `應可開局（reason=${host.state?.startBlockReason}）`);
  host.socket.emit('start_game');
  const left = await waitFor(() => sts[0].state?.phase && sts[0].state.phase !== 'WAITING', 4000);
  assert.equal(left, true, 'start_game 後應離開 WAITING');
  await waitFor(() => sts.every((s) => s.state?.self?.role), 3000);
  return host;
}

/** 依伺服端 privateInfo.canActNight / currentSpeakerId 等旗標推動流程。 */
async function drive(sts, opts = {}) {
  const maxTicks = opts.maxTicks ?? 160;
  const tickMs = opts.tickMs ?? 100;
  const until = opts.until || (() => false);
  for (let i = 0; i < maxTicks; i += 1) {
    if (until(sts)) return true;
    for (const st of sts) {
      if (!st.state || st.state.self.alive === false) continue;
      const ph = st.state.phase;
      const m = meta(st);
      const nightPhases = ['NIGHT_JAIL', 'NIGHT_GUARD', 'NIGHT_WOLF', 'NIGHT_WITCH', 'NIGHT_SEER'];
      if (nightPhases.includes(ph)) {
        if (!st.state.privateInfo.canActNight) continue;
        const targetId = opts.nightTarget ? opts.nightTarget(st) : null;
        st.socket.emit('night_action', {
          targetId,
          action: ph === 'NIGHT_WITCH' ? 'skip' : undefined,
          ...m,
        });
      } else if (ph === 'DAY_SPEECH' || ph === 'LAST_WORDS') {
        if (st.state.currentSpeakerId === st.state.self.playerId && opts.autoEndSpeech !== false) {
          st.socket.emit('end_speech', { ...m });
        }
      } else if (ph === 'DAY_VOTE' || ph === 'EXILE_PK') {
        const targetId = opts.voteTarget
          ? opts.voteTarget(st)
          : (st.state.voteTargets?.[0] ?? st.state.pkCandidates?.[0] ?? null);
        st.socket.emit('vote', { targetId, ...m });
      } else if (ph === 'HUNTER_SHOOT') {
        if (st.state.hunterShooterId === st.state.self.playerId) {
          st.socket.emit('hunter_shoot', { targetId: null, ...m });
        }
      }
    }
    await sleep(tickMs);
  }
  return until(sts);
}

// ---------------------------------------------------------------------------
// 局 1：發言可多則（第 3 節）+ 0 秒不限時（第 4 節）
// ---------------------------------------------------------------------------
test('phase3 局 1：同一持麥者可連續送出多則發言（不限總則數），0 秒不自動換人', async (t) => {
  if (!PW) { t.skip('TEST_PASSWORD 未設定，第三階段整合測試略過'); return; }
  const { proc, base } = await startServer();
  const sts = [];
  try {
    const S = await seatPlayers(base, ['多則甲', '多則乙', '多則丙', '多則丁', '多則戊'], sts);
    // speechSeconds=0 → 不限時，DAY_SPEECH 不設逾時 timer
    await beginGame(S, config([
      { roleId: 'werewolf', count: 1 }, { roleId: 'seer', count: 1 },
      { roleId: 'villager', count: 3 },
    ], { speechSeconds: 0, nightSeconds: 2 }));

    const reached = await drive(S, {
      maxTicks: 100,
      autoEndSpeech: false, // 不主動結束發言，驗證 0 秒不自動換人
      until: (all) => all.some((s) => s.state?.phase === 'DAY_SPEECH'),
    });
    assert.equal(reached, true, '應推進到 DAY_SPEECH');
    const any = S.find((s) => s.state?.phase === 'DAY_SPEECH');
    assert.equal(any.state.speechUnlimited, true, 'speechSeconds=0 應標記 speechUnlimited');
    assert.equal(any.state.deadline, 0, '0 秒應為 deadline=0（不限時）');

    const speakerPid = any.state.currentSpeakerId;
    const speaker = S.find((s) => s.state.self.playerId === speakerPid);
    assert.ok(speaker, '應有持麥者');

    // 第一則發言
    speaker.socket.emit('speak', { text: '第一則發言', ...meta(speaker) });
    await waitFor(() => speaker.state?.messages?.some((m) => m.channel === 'public_speech' && m.text === '第一則發言'), 2500);
    // 節流 2 秒後再送第二則（伺服端保留 SPEECH_THROTTLE_MS 但不限總則數）
    await sleep(2150);
    speaker.socket.emit('speak', { text: '第二則發言', ...meta(speaker) });
    await waitFor(() => speaker.state?.messages?.some((m) => m.channel === 'public_speech' && m.text === '第二則發言'), 2500);

    const mine = speaker.state.messages.filter((m) => m.channel === 'public_speech' && m.senderId === speakerPid);
    assert.ok(mine.length >= 2, `同一輪應可送出多則發言，實際 ${mine.length} 則`);
    assert.ok(mine.some((m) => m.text === '第一則發言'));
    assert.ok(mine.some((m) => m.text === '第二則發言'));
    // 0 秒期間持麥者不應被逾時換掉
    assert.equal(speaker.state.currentSpeakerId, speakerPid, '0 秒不應自動換人');

    // 「結束發言」仍立即換下一位
    speaker.socket.emit('end_speech', { ...meta(speaker) });
    await waitFor(() => speaker.state?.currentSpeakerId !== speakerPid, 2500);
    assert.notEqual(speaker.state.currentSpeakerId, speakerPid, 'end_speech 應立即換人');
  } finally {
    cleanup(proc, sts);
  }
});

// ---------------------------------------------------------------------------
// 局 2：大廳聊天室（第 7 節）
// ---------------------------------------------------------------------------
test('phase3 局 2：WAITING 大廳聊天全體可見，開局後清空且不帶進對局', async (t) => {
  if (!PW) { t.skip('TEST_PASSWORD 未設定，第三階段整合測試略過'); return; }
  const { proc, base } = await startServer();
  const sts = [];
  try {
    const S = await seatPlayers(base, ['大廳甲', '大廳乙', '大廳丙', '大廳丁', '大廳戊'], sts);
    const [A, B] = S;
    A.socket.emit('chat_lobby', { text: '等待時閒聊一' });
    B.socket.emit('chat_lobby', { text: '等待時閒聊二' });
    const seen = await waitFor(
      () => S.every((s) => s.state?.messages?.filter((m) => m.channel === 'lobby_chat').length >= 2),
      3000,
    );
    assert.equal(seen, true, 'WAITING 時全體應看到兩則大廳聊天');
    assert.ok(
      A.state.messages.some((m) => m.channel === 'lobby_chat' && m.text === '等待時閒聊二'),
      '應看到別人發的大廳訊息',
    );

    // 開局後 lobby_chat 應清空
    await beginGame(S, config([
      { roleId: 'werewolf', count: 1 }, { roleId: 'seer', count: 1 },
      { roleId: 'villager', count: 3 },
    ], { nightSeconds: 2 }));
    const cleared = await waitFor(
      () => S.every((s) => !s.state?.messages?.some((m) => m.channel === 'lobby_chat')),
      3000,
    );
    assert.equal(cleared, true, '開局後不得殘留 lobby_chat 訊息');

    // 開局後再送 chat_lobby 應被拒（assertLobbyChatAllowed 僅 WAITING）
    const before = A.errors.length;
    A.socket.emit('chat_lobby', { text: '遊戲中偷發大廳' });
    await sleep(250);
    assert.ok(
      A.errors.slice(before).length > 0,
      '遊戲中 chat_lobby 應被伺服端拒絕',
    );
  } finally {
    cleanup(proc, sts);
  }
});

// ---------------------------------------------------------------------------
// 局 3：幽靈私聊視角裁剪（第 6 節）
// ---------------------------------------------------------------------------
test('phase3 局 3：幽靈喚醒一名死者，ghost_chat 只有兩人看得到', async (t) => {
  if (!PW) { t.skip('TEST_PASSWORD 未設定，第三階段整合測試略過'); return; }
  const { proc, base } = await startServer();
  const sts = [];
  try {
    const S = await seatPlayers(base, ['幽靈甲', '幽靈乙', '幽靈丙', '幽靈丁', '幽靈戊'], sts);
    // 1 狼 + 4 非狼（含幽靈），屠城規則合法
    await beginGame(S, config([
      { roleId: 'ghost', count: 1 }, { roleId: 'werewolf', count: 1 },
      { roleId: 'seer', count: 1 }, { roleId: 'villager', count: 2 },
    ], { nightSeconds: 2 }));

    const ghostSt = S.find((s) => s.state.self.role === 'ghost');
    const wolfSt = S.find((s) => s.state.self.role === 'werewolf');
    assert.ok(ghostSt && wolfSt, '應發出幽靈與狼人');
    const ghostPid = ghostSt.state.self.playerId;
    // 選一個非幽靈、非狼的存活者當狼刀目標（製造死者）
    const victimSt = S.find((s) => s !== ghostSt && s !== wolfSt);
    const victimPid = victimSt.state.self.playerId;

    // 第一夜讓狼刀指定目標，推進到白天；其餘夜相位提交空行動加速。
    const reachedDay = await drive(S, {
      maxTicks: 180,
      nightTarget: (st) => (st.state.phase === 'NIGHT_WOLF' ? victimPid : null),
      until: (all) => all.some((s) => ['LAST_WORDS', 'DAY_SPEECH', 'DAY_VOTE'].includes(s.state?.phase)),
    });
    assert.equal(reachedDay, true, '應推進到白天階段');
    const any = S.find((s) => ['LAST_WORDS', 'DAY_SPEECH', 'DAY_VOTE'].includes(s.state?.phase));
    const deadSeat = any.state.seats.find((seat) => seat.alive === false);
    assert.ok(deadSeat?.playerId, '應有出局玩家可供幽靈喚醒');
    const deadPid = deadSeat.playerId;
    const deadSt = S.find((s) => s.state.self.playerId === deadPid);
    assert.ok(deadSt, '死者分頁仍應連線');

    // 幽靈發起一次性私聊
    const ack = await emitAck(ghostSt, 'ghost_talk', { targetId: deadPid });
    assert.equal(ack?.ok, true, `ghost_talk 應成功：${JSON.stringify(ack)}`);
    const linked = await waitFor(() => ghostSt.state?.privateInfo?.ghostChatForMe === true, 2500);
    assert.equal(linked, true, '幽靈應看到私聊已建立');
    assert.equal(ghostSt.state.privateInfo.ghostPartnerId, deadPid);
    assert.equal(deadSt.state?.privateInfo?.ghostChatForMe, true, '被喚醒死者應看到');

    // 兩人互傳 ghost_reply
    ghostSt.socket.emit('ghost_reply', { text: '幽靈問候' });
    await sleep(150);
    deadSt.socket.emit('ghost_reply', { text: '死者回話' });
    const delivered = await waitFor(
      () => ghostSt.state?.messages?.some((m) => m.channel === 'ghost_chat' && m.text === '死者回話')
        && deadSt.state?.messages?.some((m) => m.channel === 'ghost_chat' && m.text === '幽靈問候'),
      3000,
    );
    assert.equal(delivered, true, '幽靈與死者都應收到對方訊息');

    // 其餘三人（含存活者與上帝日誌）不得看到任何 ghost_chat
    for (const st of S) {
      if (st === ghostSt || st === deadSt) continue;
      assert.equal(
        st.state?.messages?.some((m) => m.channel === 'ghost_chat'), false,
        `${st.joined?.nickname} 不得看到幽靈私聊`,
      );
      assert.equal(st.state?.privateInfo?.ghostChatForMe, false, '非會話成員旗標應為 false');
    }
    // 一次性：用過後不可再發起
    const second = await emitAck(ghostSt, 'ghost_talk', { targetId: deadPid });
    assert.equal(second?.ok, false, '幽靈對話每局僅能使用一次');
    assert.equal(second?.error?.code, 'ALREADY_USED');
  } finally {
    cleanup(proc, sts);
  }
});

// ---------------------------------------------------------------------------
// 局 4：獄卒局（第 5 節）
// ---------------------------------------------------------------------------
test('phase3 局 4：獄卒 NIGHT_JAIL 關押、目標僅本人可見、被關押者免疫狼刀', async (t) => {
  if (!PW) { t.skip('TEST_PASSWORD 未設定，第三階段整合測試略過'); return; }
  const { proc, base } = await startServer();
  const sts = [];
  try {
    const S = await seatPlayers(base, ['獄卒甲', '獄卒乙', '獄卒丙', '獄卒丁', '獄卒戊'], sts);
    await beginGame(S, config([
      { roleId: 'jailer', count: 1 }, { roleId: 'werewolf', count: 1 },
      { roleId: 'seer', count: 1 }, { roleId: 'villager', count: 2 },
    ], { nightSeconds: 3 }));

    const jailerSt = S.find((s) => s.state.self.role === 'jailer');
    const wolfSt = S.find((s) => s.state.self.role === 'werewolf');
    assert.ok(jailerSt && wolfSt, '應發出獄卒與狼人');
    const jailerPid = jailerSt.state.self.playerId;
    // 找一個非獄卒、非狼的存活者當關押對象
    const targetSt = S.find((s) => s !== jailerSt && s !== wolfSt);
    const targetPid = targetSt.state.self.playerId;

    // 開局第一個夜相位應為 NIGHT_JAIL（置於所有夜相位之前）
    const atJail = await waitFor(() => jailerSt.state?.phase === 'NIGHT_JAIL', 4000);
    assert.equal(atJail, true, `開局應進 NIGHT_JAIL（目前 ${jailerSt.state?.phase}）`);
    assert.equal(jailerSt.state.privateInfo.canActNight, true, '獄卒在 NIGHT_JAIL 應可行動');

    jailerSt.socket.emit('night_action', { targetId: targetPid, ...meta(jailerSt) });
    const jailed = await waitFor(
      () => jailerSt.state?.privateInfo?.jailTarget === targetPid,
      2500,
    );
    assert.equal(jailed, true, '獄卒應看到自己的關押對象');
    // 其它人（含狼）都看不到 jailTarget
    for (const st of S) {
      if (st === jailerSt) continue;
      assert.equal(st.state?.privateInfo?.jailTarget, null, '關押對象僅獄卒本人可見');
    }

    // 狼刀被關押者 → 應免疫（當夜不死）。其餘夜相位提交空行動加速。
    const reachedDawn = await drive(S, {
      maxTicks: 180,
      nightTarget: (st) => (st.state.phase === 'NIGHT_WOLF' ? targetPid : null),
      until: (all) => all.some((s) => s.state?.phase === 'DAWN' || s.state?.phase === 'DAY_SPEECH' || s.state?.phase === 'LAST_WORDS'),
    });
    assert.equal(reachedDawn, true, '應推進到天亮／白天');
    const any = S.find((s) => ['DAWN', 'DAY_SPEECH', 'LAST_WORDS'].includes(s.state?.phase));
    const targetSeat = any.state.seats.find((seat) => seat.playerId === targetPid);
    assert.equal(targetSeat?.alive, true, '被關押者應免疫狼刀（仍存活）');
  } finally {
    cleanup(proc, sts);
  }
});
