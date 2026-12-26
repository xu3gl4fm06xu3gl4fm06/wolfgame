// V3 高階玩法「靈魂互換」測試。
// 前半：純函式（直接 import dist，不啟伺服器）——機率表、每晚抽取、角色重分配、
//       「跟人不跟角色／跟角色不跟人」的搬移、公開訊息不含角色名。
// 後半：真實 socket 對局——主持人開啟後，第 2 夜前確實會發動並出現在公開公告。
// 執行前需 npm run build:server。socket 部分需要 process.env.TEST_PASSWORD，未設定時整段 skip。
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { io } from 'socket.io-client';
import { randomInt } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import os from 'node:os';
import path from 'node:path';

import { createInitialState, projectStateFor } from '../dist/server/server/state.js';
import {
  transition, applySoulSwap, soulSwapRollSucceeds, setSoulSwapRngForTest,
} from '../dist/server/server/game.js';
import { DEFAULT_CONFIG, soulSwapChancePct, campOf } from '../dist/server/shared/constants.js';
import { applyStatePatch } from './state-patch-helper.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SERVER = path.join(ROOT, 'dist', 'server', 'server', 'index.js');
const PW = process.env.TEST_PASSWORD || '';

function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

// ---------------------------------------------------------------------------
// 測試用小工具
// ---------------------------------------------------------------------------

/** 把扁平角色陣列聚合成 GameConfig.roles。 */
function countRoles(roleList) {
  const map = new Map();
  for (const r of roleList) map.set(r, (map.get(r) ?? 0) + 1);
  return [...map.entries()].map(([roleId, count]) => ({ roleId, count }));
}

/** 建立一個「白天剛結束、準備進下一夜」的狀態。roleList[i] 給第 i+1 號座位。 */
function makeGame(roleList, opts = {}) {
  const s = createInitialState();
  s.started = true;
  s.phase = 'CHECK_WIN';
  s.round = opts.round ?? 1;
  s.dayPhaseDoneThisRound = true;
  s.config = { ...structuredClone(DEFAULT_CONFIG), roles: countRoles(roleList), soulSwap: opts.soulSwap ?? true };
  roleList.forEach((role, i) => {
    const seat = s.seats[i];
    seat.playerId = `p${i + 1}`;
    seat.nickname = `P${i + 1}`;
    seat.online = true;
    seat.ready = true;
    seat.role = role;
    seat.alive = true;
  });
  s.seats[0].isHost = true;
  return s;
}

const rolesOfLiving = (s) => s.seats.filter((x) => x.playerId && x.alive === true).map((x) => x.role);

/** 觸發一次「白天結束 → 下一夜」（會走到 startNewRound，內含靈魂互換抽取）。 */
function finishDay(s) {
  s.phase = 'CHECK_WIN';
  s.dayPhaseDoneThisRound = true;
  transition(s, { type: 'CHECK_WIN_DONE' });
}

const holderOf = (s, role) => s.seats.find((x) => x.playerId && x.role === role)?.playerId ?? null;

// ---------------------------------------------------------------------------
// 1. 機率表
// ---------------------------------------------------------------------------

test('SW-1 靈魂互換機率：第 1 次 50%、每次 +5%、上限 100%', () => {
  assert.equal(soulSwapChancePct(1), 50);
  assert.equal(soulSwapChancePct(2), 55);
  assert.equal(soulSwapChancePct(3), 60);
  assert.equal(soulSwapChancePct(4), 65);
  assert.equal(soulSwapChancePct(10), 95);
  assert.equal(soulSwapChancePct(11), 100);
  assert.equal(soulSwapChancePct(12), 100, '超過 100% 必須夾住，不可出現 >100');
  assert.equal(soulSwapChancePct(0), 50, '非法索引退回第 1 次的 50%');
  assert.equal(soulSwapChancePct(-5), 50);
});

test('SW-2 抽取判定邊界：0% 一定不中、100% 一定中', () => {
  for (let i = 0; i < 50; i += 1) {
    assert.equal(soulSwapRollSucceeds(0), false);
    assert.equal(soulSwapRollSucceeds(100), true);
  }
});

// ---------------------------------------------------------------------------
// 2. 每晚都抽，機率逐次 +5%
// ---------------------------------------------------------------------------

test('SW-3 從第 2 夜起每晚抽一次，實際使用的機率依序為 50、55、60、65', () => {
  const seen = [];
  setSoulSwapRngForTest((pct) => { seen.push(pct); return false; }); // 全部不觸發
  try {
    const s = makeGame(['werewolf', 'seer', 'witch', 'villager']);
    for (let i = 0; i < 4; i += 1) finishDay(s);
    assert.deepEqual(seen, [50, 55, 60, 65]);
    assert.equal(s.round, 5, '四次白天結束後應在第 5 輪');
    assert.equal(s.soulSwapCount, 0, '全部沒抽中，計數器應為 0');
  } finally {
    setSoulSwapRngForTest(null);
  }
});

test('SW-4 未開啟靈魂互換時完全不做任何抽取', () => {
  const seen = [];
  setSoulSwapRngForTest((pct) => { seen.push(pct); return true; });
  try {
    const s = makeGame(['werewolf', 'seer', 'witch', 'villager'], { soulSwap: false });
    for (let i = 0; i < 3; i += 1) finishDay(s);
    assert.deepEqual(seen, [], '關閉時不得呼叫抽取');
    assert.equal(s.soulSwapCount, 0);
    assert.equal(s.round, 4);
  } finally {
    setSoulSwapRngForTest(null);
  }
});

test('SW-5 第 1 夜（開局）不抽，第一次抽取發生在進入第 2 夜前', () => {
  const seen = [];
  setSoulSwapRngForTest((pct) => { seen.push(pct); return false; });
  try {
    const s = makeGame(['werewolf', 'seer', 'witch', 'villager']);
    assert.equal(s.round, 1);
    assert.deepEqual(seen, [], '開局階段不應抽取');
    finishDay(s);
    assert.equal(s.round, 2);
    assert.deepEqual(seen, [50], '第 2 夜前應抽一次 50%');
  } finally {
    setSoulSwapRngForTest(null);
  }
});

// ---------------------------------------------------------------------------
// 3. 換了什麼：存活玩家重分配、集合不變、死者不動
// ---------------------------------------------------------------------------

test('SW-6 抽中後存活玩家全部換到不同角色，角色集合與狼數不變，出局者角色凍結', () => {
  setSoulSwapRngForTest(() => true);
  try {
    const roles = ['werewolf', 'seer', 'witch', 'villager', 'hunter'];
    const s = makeGame(roles);
    s.seats[4].alive = false; // 5 號（獵人）已出局
    const beforeLiving = rolesOfLiving(s).slice().sort();
    const beforeWolves = rolesOfLiving(s).filter((r) => campOf(r) === 'wolf').length;

    assert.equal(applySoulSwap(s), true);

    const afterLiving = rolesOfLiving(s);
    assert.deepEqual(afterLiving.slice().sort(), beforeLiving, '存活玩家的角色多重集合必須完全不變');
    assert.equal(afterLiving.filter((r) => campOf(r) === 'wolf').length, beforeWolves, '狼的存活數量不可改變');
    assert.equal(s.seats[4].role, 'hunter', '已出局者的角色不得被改寫');
    assert.equal(s.soulSwapCount, 1);
    // 5 個存活玩家、角色互異 → 應全部換到不同角色
    let changed = 0;
    for (let i = 0; i < 4; i += 1) if (s.seats[i].role !== roles[i]) changed += 1;
    assert.equal(changed, 4, '4 位存活玩家都應換到不同角色');
  } finally {
    setSoulSwapRngForTest(null);
  }
});

test('SW-7 只有 1 位存活玩家時不發動（回傳 false，不計次）', () => {
  setSoulSwapRngForTest(() => true);
  try {
    const s = makeGame(['werewolf', 'villager']);
    s.seats[1].alive = false;
    const before = s.seats[0].role;
    assert.equal(applySoulSwap(s), false);
    assert.equal(s.seats[0].role, before);
    assert.equal(s.soulSwapCount, 0);
  } finally {
    setSoulSwapRngForTest(null);
  }
});

// ---------------------------------------------------------------------------
// 4. 跟人不跟角色 / 跟角色不跟人
// ---------------------------------------------------------------------------

test('SW-8 他人造成的效果跟人留下；角色資源跟角色轉移', () => {
  setSoulSwapRngForTest(() => true);
  try {
    const roles = [
      'werewolf', 'seer', 'detective_villager', 'knight', 'elder',
      'ghost', 'witch', 'villager', 'hunter', 'crow',
    ];
    const s = makeGame(roles);

    // 「跟人」的效果：全部掛在玩家身上，互換後必須原封不動
    s.idiotRevealed = { p1: true };
    s.lovers = ['p1', 'p2'];
    s.beautyCharmTarget = 'p3';
    s.silencedNextDay = 'p4';
    s.silencedThisDay = 'p5';
    s.substituteId = 'p1';
    s.ghostPair = ['p1', 'p2'];
    s.crowCurseForVote = 'p7';

    // 「跟角色」的資源：掛在目前持有該角色的玩家身上
    s.seerHistory = { p2: [{ targetId: 'p1', camp: 'wolf' }] };
    s.detectiveUsed = { p3: true };
    s.knightDuelUsed = { p4: true };
    s.elderSilenceUsed = { p5: true };
    s.ghostUsed = { p6: true };

    const ok = applySoulSwap(s);
    assert.equal(ok, true);

    // 人身上的效果：完全不動
    assert.deepEqual(s.idiotRevealed, { p1: true });
    assert.deepEqual(s.lovers, ['p1', 'p2']);
    assert.equal(s.beautyCharmTarget, 'p3');
    assert.equal(s.silencedNextDay, 'p4');
    assert.equal(s.silencedThisDay, 'p5');
    assert.equal(s.substituteId, 'p1');
    assert.deepEqual(s.ghostPair, ['p1', 'p2']);
    assert.equal(s.crowCurseForVote, 'p7');

    // 角色資源：每一份都只能存在於「換完之後持有該角色的人」身上
    const checkMoved = (rec, role, expectedValue) => {
      const holder = holderOf(s, role);
      assert.ok(holder, `${role} 應該還有持有者`);
      assert.deepEqual(Object.keys(rec), [holder], `${role} 的資源應跟著角色落到 ${holder}`);
      assert.deepEqual(rec[holder], expectedValue);
    };
    checkMoved(s.seerHistory, 'seer', [{ targetId: 'p1', camp: 'wolf' }]);
    checkMoved(s.detectiveUsed, 'detective_villager', true);
    checkMoved(s.knightDuelUsed, 'knight', true);
    checkMoved(s.elderSilenceUsed, 'elder', true);
    checkMoved(s.ghostUsed, 'ghost', true);
  } finally {
    setSoulSwapRngForTest(null);
  }
});

test('SW-9 互換後視角裁剪正確：新角色只看得到自己的私有資訊', () => {
  setSoulSwapRngForTest(() => true);
  try {
    const s = makeGame(['werewolf', 'seer', 'witch', 'villager', 'hunter']);
    applySoulSwap(s);
    const wolves = s.seats.filter((x) => x.playerId && campOf(x.role) === 'wolf').map((x) => x.playerId);
    assert.equal(wolves.length, 1, '1 狼的板子換完還是 1 狼');

    const wolfPid = wolves[0];
    const wolfView = projectStateFor(s, wolfPid);
    assert.equal(wolfView.self.role, 'werewolf');
    assert.deepEqual(wolfView.privateInfo.wolfTeammates, [], '唯一的一隻狼沒有隊友');

    for (const seat of s.seats) {
      const pid = seat.playerId;
      if (!pid || pid === wolfPid) continue;
      const view = projectStateFor(s, pid);
      assert.deepEqual(view.privateInfo.wolfTeammates, [], `${pid} 不是狼，不該看到狼隊友`);
      if (seat.role !== 'seer') {
        assert.deepEqual(view.privateInfo.seerHistory, [], `${pid} 不是預言家，不該看到查驗歷史`);
      }
    }
  } finally {
    setSoulSwapRngForTest(null);
  }
});

// ---------------------------------------------------------------------------
// 5. 公開訊息不得洩漏角色
// ---------------------------------------------------------------------------

test('SW-10 公開公告只說「發生互換」，不含任何角色名或誰換到什麼', () => {
  setSoulSwapRngForTest(() => true);
  try {
    const s = makeGame(['werewolf', 'seer', 'witch', 'villager']);
    applySoulSwap(s);
    const logs = s.messages.filter((m) => m.channel === 'system_log').map((m) => m.text);
    const last = logs[logs.length - 1];
    assert.ok(last.includes('靈魂互換'), `應有一則靈魂互換公告，實際：${last}`);
    for (const name of ['狼人', '預言家', '女巫', '守衛', '獄卒', '幽靈', '騎士', '長老', '獵人', '白痴']) {
      assert.equal(last.includes(name), false, `公告不得出現角色名「${name}」`);
    }
    // 不得洩漏「誰換到什麼」：公告不應包含任何玩家暱稱
    for (const seat of s.seats) {
      if (!seat.nickname) continue;
      assert.equal(last.includes(seat.nickname), false, `公告不得出現玩家暱稱「${seat.nickname}」`);
    }
  } finally {
    setSoulSwapRngForTest(null);
  }
});

test('SW-11 一局只會發動一次：抽中後之後的夜晚不再抽取，角色也不再變', () => {
  const seen = [];
  setSoulSwapRngForTest((pct) => { seen.push(pct); return true; }); // 永遠會中
  try {
    const s = makeGame(['werewolf', 'seer', 'witch', 'villager']);
    finishDay(s); // 第 2 夜：50%，抽中
    assert.equal(s.soulSwapCount, 1);
    assert.deepEqual(seen, [50], '第 2 夜抽一次 50%');
    const afterFirst = rolesOfLiving(s).slice().sort();

    for (let i = 0; i < 3; i += 1) finishDay(s);
    assert.deepEqual(seen, [50], '抽中後之後的夜晚不得再呼叫抽取');
    assert.equal(s.soulSwapCount, 1, '一局最多一次');
    assert.deepEqual(rolesOfLiving(s).slice().sort(), afterFirst, '之後的角色不得再變動');
    assert.equal(s.round, 5);
  } finally {
    setSoulSwapRngForTest(null);
  }
});

test('SW-11b applySoulSwap 本身也拒絕第二次（防任何呼叫端繞過）', () => {
  setSoulSwapRngForTest(() => true);
  try {
    const s = makeGame(['werewolf', 'seer', 'witch', 'villager']);
    assert.equal(applySoulSwap(s), true);
    const snapshot = s.seats.map((x) => x.role);
    assert.equal(applySoulSwap(s), false, '第二次必須回傳 false');
    assert.deepEqual(s.seats.map((x) => x.role), snapshot, '角色不得再被改動');
    assert.equal(s.soulSwapCount, 1);
  } finally {
    setSoulSwapRngForTest(null);
  }
});

// ---------------------------------------------------------------------------
// 6. 真實 socket 對局：主持人開啟後，第 2 夜前確實發動
// ---------------------------------------------------------------------------

let portSeq = 0;
const PORT_BASE = 45000 + randomInt(0, 400);

async function spawnOnPort(port) {
  const base = `http://127.0.0.1:${port}`;
  const proc = spawn(process.execPath, [SERVER], {
    cwd: ROOT,
    env: {
      ...process.env,
      NODE_ENV: 'development',
      AI_DELAY_SCALE: '0.02',
      PORT: String(port),
      JWT_SECRET: 'soulswap_test_secret_32chars_min',
      TEST_PASSWORD: '',
      BAN_STORE: 'file',
      BAN_FILE: path.join(os.tmpdir(), `wolf-ban-${process.pid}-${Math.random().toString(36).slice(2)}.json`),
      IDLE_RESET_MS: '600000',
      WAITING_SEAT_TTL_MS: '600000',
      // 強制每次抽取都中，才能穩定驗證「第 2 夜前一定換」。
      SOUL_SWAP_ROLL: 'always',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let err = '';
  let exited = false;
  proc.stderr.on('data', (d) => { err += String(d); });
  proc.on('exit', () => { exited = true; });
  for (let i = 0; i < 60; i += 1) {
    if (exited && /EADDRINUSE/.test(err)) { try { proc.kill('SIGKILL'); } catch { /* 已結束 */ } return { collision: true }; }
    try {
      const r = await fetch(`${base}/api/health`);
      if (r.status === 200) return { proc, base };
    } catch { /* 尚未起來 */ }
    await sleep(100);
  }
  try { proc.kill('SIGKILL'); } catch { /* 已結束 */ }
  throw new Error(`伺服器未啟動：${err}`);
}

async function startServer() {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const r = await spawnOnPort(PORT_BASE + (portSeq++ % 100));
    if (!r.collision) return { proc: r.proc, base: r.base };
  }
  throw new Error('無法取得可用測試埠（連續 5 次 EADDRINUSE）');
}

async function login(base, nick, ip) {
  const r = await fetch(`${base}/api/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': ip },
    body: JSON.stringify({ password: PW, nickname: nick }),
  });
  assert.equal(r.status, 200, `login ${nick} 失敗`);
  return (r.headers.get('set-cookie') || '').split(';')[0];
}

function connect(base, cookie, ip) {
  const socket = io(base, {
    transports: ['polling'],
    extraHeaders: { Cookie: cookie, 'CF-Connecting-IP': ip, 'X-Forwarded-For': ip },
    reconnection: false, forceNew: true,
  });
  const st = { socket, state: null, errors: [] };
  socket.on('state_update', (p) => { st.state = p; });
  socket.on('state_patch', (p) => { st.state = applyStatePatch(st.state, p); });
  socket.on('error', (p) => { st.errors.push(p); });
  return new Promise((res, rej) => {
    const t = setTimeout(() => rej(new Error('connect timeout')), 4000);
    socket.on('connect', () => {
      socket.emit('join', {});
      setTimeout(() => { clearTimeout(t); res(st); }, 250);
    });
    socket.on('connect_error', (e) => { clearTimeout(t); rej(e); });
  });
}

async function waitFor(fn, timeoutMs, stepMs = 80) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    if (fn()) return true;
    await sleep(stepMs);
  }
  return false;
}

test('SW-12 真實對局：主持人開啟靈魂互換後，第 2 夜前會發動並出現在公開公告', async (t) => {
  if (!PW) { t.skip('TEST_PASSWORD 未設定，真實對局略過'); return; }
  const { proc, base } = await startServer();
  const sockets = [];
  try {
    const nicks = ['甲', '乙', '丙', '丁', '戊'];
    const ips = ['198.51.100.201', '198.51.100.202', '198.51.100.203', '198.51.100.204', '198.51.100.205'];
    for (let i = 0; i < nicks.length; i += 1) {
      sockets.push(await connect(base, await login(base, nicks[i], ips[i]), ips[i]));
    }
    await sleep(300);
    const host = sockets.find((s) => s.state?.self?.isHost) || sockets[0];
    assert.ok(host, '應有主持人');

    // 5 人局：1 狼 1 預言家 1 女巫 2 村民（V4 派對模式最少 5 人）；秒數壓到 1 秒，靠逾時自動推進。
    host.socket.emit('set_config', {
      config: {
        roles: [
          { roleId: 'werewolf', count: 1 },
          { roleId: 'seer', count: 1 },
          { roleId: 'witch', count: 1 },
          { roleId: 'villager', count: 2 },
        ],
        winCondition: 'slaughter_side',
        sheriffEnabled: false,
        speechSeconds: 1, voteSeconds: 1, nightSeconds: 1,
        guardWitchConflict: 'die', advanceWhenAllReady: false,
        lastWordsSeconds: 1,
        soulSwap: true,
      },
    });
    await sleep(300);
    assert.equal(host.state?.configDraft?.soulSwap, true, '主持人開啟後 configDraft.soulSwap 應為 true');

    for (const s of sockets) s.socket.emit('ready', { ready: true });
    await waitFor(() => host.state?.canStart === true, 6000);
    assert.equal(host.state.canStart, true, `應可開局：${host.state.startBlockReason}`);

    host.socket.emit('start_game');
    await waitFor(() => host.state?.phase && host.state.phase !== 'WAITING', 6000);

    // 投票不限時（V33）：真人要自己投票/結束發言/夜間空操作，流程才會推進。
    const drive = setInterval(() => {
      for (const s of sockets) {
        const st = s.state;
        if (!st?.self?.alive) continue;
        const meta = { phase: st.phase, round: st.round, phaseToken: st.phaseToken };
        if (st.phase === 'DAY_VOTE' || st.phase === 'EXILE_PK') {
          // 投村民確保第 1 輪不結束（狼被投出會 GAME_OVER，撐不到第 2 夜互換）。
          const villager = sockets.find((x) => x.state?.self?.role === 'villager' && x.state?.self?.alive);
          const target = villager && st.voteTargets?.includes(villager.state.self.playerId)
            ? villager.state.self.playerId
            : st.voteTargets?.[0] ?? st.pkCandidates?.[0] ?? null;
          s.socket.emit('vote', { targetId: target, ...meta });
        } else if ((st.phase === 'DAY_SPEECH' || st.phase === 'LAST_WORDS') && st.currentSpeakerId === st.self.playerId) {
          s.socket.emit('end_speech', { ...meta });
        } else if (st.phase?.startsWith('NIGHT_')) {
          s.socket.emit('night_action', { targetId: null, action: 'skip', ...meta });
        } else if (st.phase === 'HUNTER_SHOOT' && st.hunterShooterId === st.self.playerId) {
          s.socket.emit('hunter_shoot', { targetId: null, ...meta });
        }
      }
    }, 150);
    let swapped;
    try {
      swapped = await waitFor(() => (host.state?.soulSwapCount ?? 0) > 0, 40000);
    } finally { clearInterval(drive); }
    assert.equal(swapped, true, `應在第 2 夜前發動靈魂互換（目前第 ${host.state?.round} 輪、phase=${host.state?.phase}）`);
    assert.ok(host.state.round >= 2, '互換後應已進入第 2 輪以上');

    const logs = host.state.messages.filter((m) => m.channel === 'system_log').map((m) => m.text);
    assert.ok(logs.some((x) => x.includes('靈魂互換')), '公開公告應出現靈魂互換訊息');

    // 公開狀態不得洩漏他人角色：seats 仍然沒有 role 欄位。
    for (const seat of host.state.seats) {
      assert.equal('role' in seat, false, 'PublicSeat 不得包含 role');
    }
    // 每個玩家自己的角色仍由 self.role 送達（5 人各拿到一個角色）。
    const rolesSeen = sockets.map((s) => s.state?.self?.role).filter(Boolean);
    assert.equal(rolesSeen.length, 5, '五位玩家都應看得到自己的新角色');
    assert.deepEqual(rolesSeen.slice().sort(), ['seer', 'villager', 'villager', 'werewolf', 'witch'].sort());
  } finally {
    for (const s of sockets) { try { s.socket.close(); } catch { /* 已關閉 */ } }
    try { proc.kill('SIGKILL'); } catch { /* 已結束 */ }
  }
});
