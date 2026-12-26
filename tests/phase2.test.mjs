// 第二階段角色整合測試：spawn 真實伺服器、以 socket.io-client 跑代表性牌型。
// 密碼一律由 process.env.TEST_PASSWORD 注入，本檔／log／註解皆不含密碼明文；
// TEST_PASSWORD 未設定時每個 test 各自 t.skip（SKIP 而非 FAIL）。
// spawn 方式比照 tests/full-game.test.mjs：dist/server/server/index.js、
// NODE_ENV=development、隨機唯一 port、JWT_SECRET、polling + extraHeaders(Cookie, CF-Connecting-IP)。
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

// 38000 起遞增，避開 full-game(36500~)、room-lifecycle(37000~)、acceptance(34000~)。
let nextPort = 38000 + randomInt(0, 300);
function allocPort() { const p = nextPort; nextPort += 1; return p; }

function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

async function waitFor(predicate, timeoutMs = 4000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    if (predicate()) return true;
    await sleep(50);
  }
  return false;
}

async function startServer() {
  // port 碰撞（EADDRINUSE）換下一個 port 重試，避免殘留 listener 造成假失敗。
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const port = allocPort();
    const base = `http://127.0.0.1:${port}`;
    const proc = spawn(process.execPath, [SERVER], {
      cwd: ROOT,
      env: {
        ...process.env,
        NODE_ENV: 'development',
        PORT: String(port),
        JWT_SECRET: 'phase2_test_secret_at_least_32_chars',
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
      if (/EADDRINUSE/.test(err)) break;
      try {
        const r = await fetch(`${base}/api/health`);
        if (r.status === 200) return { proc, base };
      } catch { /* 尚未起來 */ }
      await sleep(100);
    }
    try { proc.kill('SIGKILL'); } catch { /* ignore */ }
    if (!/EADDRINUSE/.test(err)) throw new Error(`伺服器未啟動：${err}`);
  }
  throw new Error('無法取得可用測試埠（連續 5 次 EADDRINUSE）');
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
  const st = { socket, state: null, errors: [], phases: [], messages: [], joined: null, joinFailed: null, gameOver: null };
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

/** 依序 login + connect + join，並等待所有客戶端都收到已發牌／已入座的 state。 */
async function seatPlayers(base, nicks, sts) {
  const made = [];
  for (let i = 0; i < nicks.length; i += 1) {
    const ip = `198.51.120.${i + 1}`;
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
    winCondition: opts.winCondition || 'slaughter_side',
    sheriffEnabled: false,
    speechSeconds: opts.speechSeconds ?? 1,
    voteSeconds: opts.voteSeconds ?? 1,
    nightSeconds: opts.nightSeconds ?? 2,
    guardWitchConflict: 'die',
    advanceWhenAllReady: opts.advanceWhenAllReady ?? true,
    lastWordsSeconds: 1,
  };
}

/** 全員 ready 後由主持開局，等到離開 WAITING 且所有人都收到自己的角色。 */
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

/**
 * 推動流程：讓每個客戶端依伺服端給的 privateInfo.canActNight / currentSpeakerId /
 * voteTargets 等公開旗標提交合法空行動，直到 until(sts) 成立。
 * 客戶端不自行推導權限，完全照伺服端 state 行動。
 */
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
      if (['NIGHT_GUARD', 'NIGHT_WOLF', 'NIGHT_WITCH', 'NIGHT_SEER'].includes(ph)) {
        if (!st.state.privateInfo.canActNight) continue;
        const targetId = opts.nightTarget ? opts.nightTarget(st) : null;
        st.socket.emit('night_action', {
          targetId,
          action: ph === 'NIGHT_WITCH' ? 'skip' : undefined,
          ...m,
        });
      } else if (ph === 'DAY_SPEECH' || ph === 'LAST_WORDS') {
        if (st.state.currentSpeakerId === st.state.self.playerId) st.socket.emit('end_speech', { ...m });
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
// 局 1：含 hidden_wolf + seer —— 預言家查隱狼顯示好人
// ---------------------------------------------------------------------------
test('phase2 局 1：隱狼被預言家查驗顯示好人（seerResult / seerHistory 一致）', async (t) => {
  if (!PW) { t.skip('TEST_PASSWORD 未設定，第二階段整合測試略過'); return; }
  const { proc, base } = await startServer();
  const sts = [];
  try {
    const S = await seatPlayers(base, ['隱狼局甲', '隱狼局乙', '隱狼局丙', '隱狼局丁', '隱狼局戊'], sts);
    // 1 狼(hidden_wolf) 1 神(seer) 3 民 → 5 人局（V4 派對模式最少 5 人）
    await beginGame(S, config([
      { roleId: 'hidden_wolf', count: 1 },
      { roleId: 'seer', count: 1 },
      { roleId: 'villager', count: 3 },
    ], { nightSeconds: 3 }));

    const seerSt = S.find((s) => s.state.self.role === 'seer');
    const hiddenSt = S.find((s) => s.state.self.role === 'hidden_wolf');
    assert.ok(seerSt && hiddenSt, '應同時發出預言家與隱狼');
    const hiddenPid = hiddenSt.state.self.playerId;

    // NIGHT_GUARD 無守衛／烏鴉／丘比特 → 30ms 快轉；讓狼系在 NIGHT_WOLF 提交空刀提前推進。
    await waitFor(() => hiddenSt.state?.phase === 'NIGHT_WOLF', 5000);
    hiddenSt.socket.emit('night_action', { targetId: null, ...meta(hiddenSt) });

    // 等 NIGHT_SEER，讓預言家查驗隱狼。
    const reachedSeer = await waitFor(() => seerSt.state?.phase === 'NIGHT_SEER', 6000);
    assert.equal(reachedSeer, true, `應推進到 NIGHT_SEER（目前 ${seerSt.state?.phase}）`);
    seerSt.socket.emit('night_action', { targetId: hiddenPid, ...meta(seerSt) });

    const gotResult = await waitFor(
      () => (seerSt.state?.privateInfo?.seerResult?.length ?? 0) > 0
        || (seerSt.state?.privateInfo?.seerHistory?.length ?? 0) > 0,
      3000,
    );
    assert.equal(gotResult, true, '預言家應收到查驗結果');
    const result = seerSt.state.privateInfo.seerResult?.[0]
      ?? seerSt.state.privateInfo.seerHistory.at(-1);
    assert.equal(result.targetId, hiddenPid, '查驗對象應為隱狼');
    assert.equal(result.camp, 'good', '隱狼查驗結果必須顯示好人');
    // 隱狼仍看得見狼隊友（規則：互見不特例）
    assert.ok(Array.isArray(hiddenSt.state.privateInfo.wolfTeammates));
  } finally {
    cleanup(proc, sts);
  }
});

// ---------------------------------------------------------------------------
// 局 2：含 vote_villager / crow / idiot —— 烏鴉詛咒公開、投票加權、白痴翻牌免死
// ---------------------------------------------------------------------------
test('phase2 局 2：烏鴉詛咒、投票村民 2 票權、白痴被放逐翻牌免死', async (t) => {
  if (!PW) { t.skip('TEST_PASSWORD 未設定，第二階段整合測試略過'); return; }
  const { proc, base } = await startServer();
  const sts = [];
  try {
    const S = await seatPlayers(base, ['加權甲', '加權乙', '加權丙', '加權丁', '加權戊'], sts);
    // 1 狼 2 神(crow+idiot) 2 民(vote_villager+villager) → 屠邊合法 5 人局
    await beginGame(S, config([
      { roleId: 'vote_villager', count: 1 },
      { roleId: 'crow', count: 1 },
      { roleId: 'idiot', count: 1 },
      { roleId: 'werewolf', count: 1 },
      { roleId: 'villager', count: 1 },
    ], { nightSeconds: 2 }));

    const crowSt = S.find((s) => s.state.self.role === 'crow');
    const idiotSt = S.find((s) => s.state.self.role === 'idiot');
    const voteSt = S.find((s) => s.state.self.role === 'vote_villager');
    assert.ok(crowSt && idiotSt && voteSt, '應發出投票村民／烏鴉／白痴');
    const idiotPid = idiotSt.state.self.playerId;

    // 第一夜 NIGHT_GUARD：烏鴉詛咒「白痴」。
    // v3 起開局首相位為 NIGHT_JAIL（無獄卒局 30ms 快轉），故以伺服端給的
    // privateInfo.canActNight 判定烏鴉真正可行動的時機，不寫死單一相位。
    const reachedCrowTurn = await waitFor(
      () => crowSt.state?.privateInfo?.canActNight === true
        && ['NIGHT_JAIL', 'NIGHT_GUARD'].includes(crowSt.state?.phase),
      5000,
    );
    assert.equal(reachedCrowTurn, true, '烏鴉應輪到 NIGHT_GUARD 行動');
    crowSt.socket.emit('night_action', { targetId: idiotPid, ...meta(crowSt) });

    // 狼提交空刀（平安夜，避免死者干擾投票），其它夜晚階段靠 drive 快轉。
    await drive(S, {
      maxTicks: 90,
      until: (all) => all.some((s) => s.state?.phase === 'DAY_VOTE' || s.state?.phase === 'EXILE_PK'),
    });
    const anySt = S.find((s) => s.state?.phase === 'DAY_VOTE' || s.state?.phase === 'EXILE_PK') || S[0];
    assert.equal(
      anySt.state.crowCurseForVote, idiotPid,
      '天亮後烏鴉詛咒應轉為公開的 crowCurseForVote',
    );

    // 全員投白痴：驗證白痴翻牌免死 + 票數含投票村民 2 票權與烏鴉 +1。
    await drive(S, {
      maxTicks: 80,
      voteTarget: () => idiotPid,
      until: (all) => all.some((s) => s.state?.idiotRevealed?.[idiotPid] === true),
    });
    const flagSt = S.find((s) => s.state?.idiotRevealed?.[idiotPid] === true) || S[0];
    assert.equal(flagSt.state.idiotRevealed[idiotPid], true, '白痴被放逐應翻牌');
    assert.equal(idiotSt.state.self.alive, true, '白痴翻牌後仍存活');
    assert.equal(
      flagSt.state.lastWordsQueue.includes(idiotPid), false,
      '白痴翻牌免死，不進遺言佇列',
    );

    // 放逐訊息的票數應 ≥ 6（5 人各 1 票 + 投票村民加權 1 + 烏鴉加票 1 = 7；
    // 無任何加權時最多 5 票），藉此證明伺服端 tallyVotes 加權確實生效。
    const exileLog = flagSt.state.messages.find((m) => /遭放逐/.test(m.text));
    assert.ok(exileLog, '應有放逐 system_log');
    const voteNum = Number((exileLog.text.match(/以 (\d+) 票/) || [])[1] ?? 0);
    assert.ok(
      voteNum >= 6,
      `放逐票數應含 2 票權／烏鴉加票，實際 ${voteNum} 票（log=${exileLog.text}）`,
    );
  } finally {
    cleanup(proc, sts);
  }
});

// ---------------------------------------------------------------------------
// 局 3：含 cupid（third）+ 狼/神/民 —— 可開局、cupid_link、情侶殉情、不卡局
// ---------------------------------------------------------------------------
test('phase2 局 3：丘比特牌型可開局、情侶連結、一方出局另一方殉情、流程不卡', async (t) => {
  if (!PW) { t.skip('TEST_PASSWORD 未設定，第二階段整合測試略過'); return; }
  const { proc, base } = await startServer();
  const sts = [];
  try {
    const S = await seatPlayers(base, ['情侶甲', '情侶乙', '情侶丙', '情侶丁', '情侶戊'], sts);
    // 1 狼 1 神 2 民 1 第三方 → 5 人局（V4 派對模式最少 5 人）
    await beginGame(S, config([
      { roleId: 'cupid', count: 1 },
      { roleId: 'werewolf', count: 1 },
      { roleId: 'seer', count: 1 },
      { roleId: 'villager', count: 2 },
    ], { nightSeconds: 3 }));

    const cupidSt = S.find((s) => s.state.self.role === 'cupid');
    assert.ok(cupidSt, '應發出丘比特');
    const cupidPid = cupidSt.state.self.playerId;
    const other = S.find((s) => s !== cupidSt);
    const partnerPid = other.state.self.playerId;

    // 第一夜 NIGHT_GUARD：丘比特用新事件連結情侶（含自己，規則允許）。
    // v3 起開局首相位為 NIGHT_JAIL（無獄卒局 30ms 快轉）；cupid_link 伺服端僅接受
    // phase==='NIGHT_GUARD' && round===1，故以 canActNight（丘比特在 NIGHT_GUARD 才為 true）
    // 精準等到可發起時機，避免寫死相位被 30ms 快轉視窗影響。
    const reachedCupidTurn = await waitFor(
      () => cupidSt.state?.phase === 'NIGHT_GUARD'
        && cupidSt.state?.privateInfo?.canActNight === true,
      5000,
    );
    assert.equal(reachedCupidTurn, true, '丘比特應輪到第 1 夜 NIGHT_GUARD 行動');
    const ack = await emitAck(cupidSt, 'cupid_link', { firstId: cupidPid, secondId: partnerPid });
    assert.equal(ack?.ok, true, `cupid_link 應成功：${JSON.stringify(ack)}`);

    const linked = await waitFor(
      () => S.some((s) => s.state?.hasLovers === true),
      3000,
    );
    assert.equal(linked, true, 'hasLovers 應公開為 true');
    assert.deepEqual(cupidSt.state.privateInfo.loverPair?.length, 2, '僅丘比特看得到情侶對象');
    assert.equal(
      other.state.privateInfo.loverPair, null,
      '非丘比特不得看到情侶對象',
    );

    // 第一夜讓狼刀丘比特本人 → 伴侶殉情；之後持續推動到 GAME_OVER 或至少第 2 輪。
    const loversDead = await drive(S, {
      maxTicks: 200,
      nightTarget: (st) => (st.state.phase === 'NIGHT_WOLF' ? cupidPid : null),
      until: (all) => {
        const s = all.find((x) => x.state?.seats?.find((seat) => seat.playerId === cupidPid)?.alive === false);
        if (!s) return false;
        const partnerSeat = s.state.seats.find((seat) => seat.playerId === partnerPid);
        return partnerSeat?.alive === false;
      },
    });
    assert.equal(loversDead, true, '情侶一方出局，另一方應殉情（alive=false）');

    // 不卡局：繼續推動到 GAME_OVER 或 round ≥ 2（第三輪以前不應停滯）。
    const progressed = await drive(S, {
      maxTicks: 220,
      until: (all) => all.some((s) => s.state?.phase === 'GAME_OVER' || (s.state?.round ?? 0) >= 2),
    });
    assert.equal(progressed, true, '流程應持續推進（GAME_OVER 或至少第 2 輪），不得卡局');
  } finally {
    cleanup(proc, sts);
  }
});
