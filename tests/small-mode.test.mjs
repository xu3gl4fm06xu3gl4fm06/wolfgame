// V4 輕量模式（3～4 人）測試：常數、開局條件、配牌、單次投票勝負、資訊不洩漏。
// 純函式為主，最後一個案例用真實 socket 跑完整一局。
// 密碼一律由 process.env.TEST_PASSWORD 注入，本檔／log 皆不含密碼明文。
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { io } from 'socket.io-client';
import { randomInt } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import os from 'node:os';
import path from 'node:path';
import {
  DEFAULT_CONFIG, SMALL_MIN_PLAYERS, SMALL_MAX_PLAYERS, SMALL_WOLF_CHOICES,
  isSmallModeSize, pickSmallWolfCount, MIN_PLAYERS, MAX_SMALL_TOPIC,
} from '../dist/server/shared/constants.js';
import {
  createInitialState, canStartGame, projectStateFor, cloneConfig,
} from '../dist/server/server/state.js';
import {
  transition, dealSmallRoles, setSmallWolfRngForTest,
} from '../dist/server/server/game.js';
import { fillWithAi } from '../dist/server/server/ai.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SERVER = path.join(ROOT, 'dist', 'server', 'server', 'index.js');
const PW = process.env.TEST_PASSWORD || '';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function withEnv(value, fn) {
  const prev = process.env.SMALL_WOLF_COUNT;
  if (value === null) delete process.env.SMALL_WOLF_COUNT;
  else process.env.SMALL_WOLF_COUNT = String(value);
  try { return fn(); } finally {
    if (prev === undefined) delete process.env.SMALL_WOLF_COUNT;
    else process.env.SMALL_WOLF_COUNT = prev;
  }
}

/** 建一個輕量模式等待大廳狀態（n 人入座、全員準備）。 */
function smallLobby(n) {
  const s = createInitialState();
  s.configDraft = cloneConfig({ ...DEFAULT_CONFIG, mode: 'small', smallTopic: '今天最想吐槽的事' });
  for (let i = 0; i < n; i += 1) {
    s.seats[i].playerId = `p${i + 1}`;
    s.seats[i].nickname = `玩家${i + 1}`;
    s.seats[i].ready = true;
  }
  return s;
}

/** 直接開局並回傳「座位 index → playerId」對照。 */
function startedSmall(n, wolfCount) {
  const s = smallLobby(n);
  withEnv(wolfCount, () => transition(s, { type: 'START_GAME' }));
  return s;
}

function seatOf(s, playerId) {
  return s.seats.find((x) => x.playerId === playerId);
}

test('SM-1 輕量模式常數：3 人 0/2 狼、4 人 0/2/3 狼，且永不剛好 1 狼', () => {
  assert.equal(SMALL_MIN_PLAYERS, 3);
  assert.equal(SMALL_MAX_PLAYERS, 4);
  assert.deepEqual(SMALL_WOLF_CHOICES[3], [0, 2]);
  assert.deepEqual(SMALL_WOLF_CHOICES[4], [0, 2, 3]);
  for (const n of [3, 4]) {
    for (const w of SMALL_WOLF_CHOICES[n]) assert.notEqual(w, 1, `${n} 人局不得出現 1 狼`);
  }
  assert.equal(isSmallModeSize(2), false);
  assert.equal(isSmallModeSize(3), true);
  assert.equal(isSmallModeSize(4), true);
  assert.equal(isSmallModeSize(5), false);
  // 抽取邊界（均勻分布）
  assert.equal(pickSmallWolfCount(3, 0), 0);
  assert.equal(pickSmallWolfCount(3, 0.49), 0);
  assert.equal(pickSmallWolfCount(3, 0.5), 2);
  assert.equal(pickSmallWolfCount(3, 0.999), 2);
  assert.equal(pickSmallWolfCount(4, 0), 0);
  assert.equal(pickSmallWolfCount(4, 0.34), 2);
  assert.equal(pickSmallWolfCount(4, 0.67), 3);
  assert.equal(pickSmallWolfCount(4, 1), 3, '超出範圍應夾住，不得 undefined');
  assert.equal(pickSmallWolfCount(9, 0.5), 0, '人數不合法回 0（呼叫端會先擋）');
});

test('SM-2 開局條件：輕量模式 3～4 人可開、5 人被擋；派對模式 4 人被擋、5 人可開', () => {
  assert.equal(canStartGame(smallLobby(2)).ok, false);
  assert.match(String(canStartGame(smallLobby(2)).reason), /3～4/);
  assert.equal(canStartGame(smallLobby(3)).ok, true, `3 人應可開：${canStartGame(smallLobby(3)).reason}`);
  assert.equal(canStartGame(smallLobby(4)).ok, true, `4 人應可開：${canStartGame(smallLobby(4)).reason}`);
  const five = smallLobby(5);
  assert.equal(canStartGame(five).ok, false, '輕量模式 5 人應被擋');
  assert.match(String(canStartGame(five).reason), /派對模式/);

  // 派對模式（V4 起最少 5 人）
  const std4 = createInitialState();
  std4.configDraft = cloneConfig({
    ...DEFAULT_CONFIG,
    roles: [{ roleId: 'werewolf', count: 1 }, { roleId: 'seer', count: 1 }, { roleId: 'villager', count: 2 }],
  });
  for (let i = 0; i < 4; i += 1) {
    std4.seats[i].playerId = `p${i + 1}`;
    std4.seats[i].nickname = `玩家${i + 1}`;
    std4.seats[i].ready = true;
  }
  assert.equal(canStartGame(std4).ok, false);
  assert.match(String(canStartGame(std4).reason), new RegExp(String(MIN_PLAYERS)));
});

test('SM-3 輕量模式配牌：只有村民／狼人，狼數符合規定且其餘皆村民', () => {
  for (const [n, wolves] of [[3, 0], [3, 2], [4, 0], [4, 2], [4, 3]]) {
    const s = smallLobby(n);
    withEnv(wolves, () => dealSmallRoles(s));
    assert.equal(s.smallWolfCount, wolves);
    const roles = s.seats.slice(0, n).map((x) => x.role);
    assert.equal(roles.filter((r) => r === 'werewolf').length, wolves, `${n} 人/${wolves} 狼`);
    assert.equal(roles.filter((r) => r === 'villager').length, n - wolves);
    assert.ok(roles.every((r) => r === 'werewolf' || r === 'villager'), '不得出現其他角色');
  }
  // 測試用隨機注入：0 → 第一個允許值、0.999 → 最後一個允許值
  const a = smallLobby(4);
  setSmallWolfRngForTest(() => 0);
  try { dealSmallRoles(a); } finally { setSmallWolfRngForTest(null); }
  assert.equal(a.smallWolfCount, 0);
  const b = smallLobby(4);
  setSmallWolfRngForTest(() => 0.999);
  try { dealSmallRoles(b); } finally { setSmallWolfRngForTest(null); }
  assert.equal(b.smallWolfCount, 3);
});

test('SM-4 開局流程：沒有夜晚，直接進白天輪麥；公開資訊不含角色數量', () => {
  const s = startedSmall(3, 2);
  assert.equal(s.phase, 'DAY_SPEECH', '輕量模式開局應直接進白天發言');
  assert.equal(s.round, 1);
  assert.equal(s.speechQueue.length, 3);
  assert.equal(s.currentSpeakerId, 'p1');
  assert.deepEqual(s.publicRoleConfig, [], '不得公開板子組成（否則狼數一公開就沒推理空間）');
  const logs = s.messages.filter((m) => m.channel === 'system_log').map((m) => m.text);
  assert.ok(logs.some((x) => x.includes('輕量模式')), '應有輕量模式開局公告');
  assert.ok(logs.some((x) => x.includes('討論題目')), '應公告主持人設定的題目');
  for (const x of logs) {
    assert.equal(/[0-9０-９]+\s*(隻)?狼/.test(x), false, `公告不得出現狼數：${x}`);
  }
  // 公開狀態：沒有狼數欄位，也沒有任何 playerId→role
  const pub = projectStateFor(s, 'p1');
  assert.equal(pub.mode, 'small');
  assert.equal(pub.smallTopic, '今天最想吐槽的事');
  assert.equal(JSON.stringify(pub).includes('smallWolfCount'), false, '不得洩漏狼數欄位');
  for (const seat of pub.seats) assert.equal('role' in seat, false);
});

test('SM-5 單次投票：投出狼人 → 好人勝；投出村民 → 狼人勝；結束後公開全部身分', () => {
  // 2 狼 1 民：投狼 → 好人勝
  const good = startedSmall(3, 2);
  const wolfSeat = good.seats.find((x) => x.role === 'werewolf');
  good.votes = { p1: wolfSeat.playerId, p2: wolfSeat.playerId, p3: wolfSeat.playerId };
  transition(good, { type: 'VOTE_TIMEOUT' });
  assert.equal(good.phase, 'GAME_OVER');
  assert.equal(good.winner, 'good');
  assert.ok(good.revealedRoles, 'GAME_OVER 應公開全部角色');

  // 2 狼 1 民：投村民 → 狼人勝
  const wolfWin = startedSmall(3, 2);
  const villagerSeat = wolfWin.seats.find((x) => x.role === 'villager');
  wolfWin.votes = { p1: villagerSeat.playerId, p2: villagerSeat.playerId, p3: villagerSeat.playerId };
  transition(wolfWin, { type: 'VOTE_TIMEOUT' });
  assert.equal(wolfWin.winner, 'wolf');
  assert.equal(wolfWin.phase, 'GAME_OVER');
});

test('SM-6 0 狼局（和平村）：沒放逐任何人 → 好人勝；放逐好人 → 平手（無人獲勝）', () => {
  const peace = startedSmall(3, 0);
  assert.equal(peace.smallWolfCount, 0);
  peace.votes = { p1: null, p2: null, p3: null };
  transition(peace, { type: 'VOTE_TIMEOUT' });
  assert.equal(peace.phase, 'GAME_OVER');
  assert.equal(peace.winner, 'good', '全員棄票且沒有狼 → 和平村成立');

  const framed = startedSmall(3, 0);
  framed.votes = { p1: 'p2', p2: 'p2', p3: 'p2' };
  transition(framed, { type: 'VOTE_TIMEOUT' });
  assert.equal(framed.phase, 'GAME_OVER');
  assert.equal(framed.winner, 'draw', '沒有狼卻放逐好人 → 平手');
  const logs = framed.messages.filter((m) => m.channel === 'system_log').map((m) => m.text);
  assert.ok(logs.some((x) => x.includes('和平村破裂')), '應說明和平村破裂');
});

test('SM-7 平票不放逐、也不進 PK（輕量模式只有一次投票）', () => {
  const tie = startedSmall(3, 2);
  tie.votes = { p1: 'p2', p2: 'p3', p3: 'p1' };
  transition(tie, { type: 'VOTE_TIMEOUT' });
  assert.equal(tie.phase, 'GAME_OVER', '平票應直接結束，不進 EXILE_PK');
  assert.equal(tie.winner, 'wolf', '有狼但沒放逐任何人 → 狼人勝');
  assert.equal(tie.pkCandidates.length, 0, '不應建立 PK 候選人');
});

test('SM-8 輕量模式狼人互不相認：privateInfo.wolfTeammates 一律為空', () => {
  const s = startedSmall(4, 2);
  const wolves = s.seats.filter((x) => x.role === 'werewolf');
  assert.equal(wolves.length, 2);
  for (const w of wolves) {
    const pub = projectStateFor(s, w.playerId);
    assert.deepEqual(pub.privateInfo.wolfTeammates, [], '輕量模式不得看見狼隊友');
  }
  // 派對模式仍看得到（回歸）
  const std = createInitialState();
  std.config = cloneConfig({ ...DEFAULT_CONFIG, roles: [{ roleId: 'werewolf', count: 2 }, { roleId: 'villager', count: 3 }] });
  std.started = true;
  std.phase = 'NIGHT_WOLF';
  std.round = 1;
  std.seats.forEach((seat, i) => {
    if (i < 5) {
      seat.playerId = `q${i + 1}`;
      seat.nickname = `一般${i + 1}`;
      seat.role = i < 2 ? 'werewolf' : 'villager';
      seat.alive = true;
    }
  });
  assert.equal(projectStateFor(std, 'q1').privateInfo.wolfTeammates.length, 1, '派對模式狼仍互見');
});

test('SM-9 輕量模式狀態重置：RESET_GAME 清掉狼數，回到等待大廳', () => {
  const s = startedSmall(3, 2);
  s.phase = 'GAME_OVER';
  transition(s, { type: 'RESET_GAME' });
  assert.equal(s.smallWolfCount, 0);
  assert.equal(s.winner, null);
  assert.equal(s.phase, 'WAITING');
});

test('SM-10 輕量模式的 AI 補位上限為 4 人（派對模式仍是 10 人）', () => {
  const s = createInitialState();
  s.seats[0].playerId = 'human1';
  s.seats[0].nickname = '真人';
  s.seats[0].ready = true;
  const added = fillWithAi(s, ['midoriya_izuku', 'bakugo_katsuki', 'akabane_karma', 'koro_sensei', 'shiota_nagisa'], 4);
  assert.equal(added, 3, '1 真人 + 3 AI = 4 人後停止');
  assert.equal(s.seats.filter((x) => x.playerId).length, 4);
});

test('SM-11 靜態檢查：前端有模式切換、輕量模式提示與題目輸入，且不含密碼明文', async () => {
  const { readFileSync } = await import('node:fs');
  const panel = readFileSync(path.join(ROOT, 'src/components/ConfigPanel.tsx'), 'utf8');
  assert.ok(panel.includes("mode: 'small'"), 'ConfigPanel 應有輕量模式切換');
  assert.ok(panel.includes('輕量模式（3～4 人）'), '應有輕量模式按鈕文案');
  assert.ok(panel.includes('small-topic'), '應有討論題目輸入');
  assert.ok(panel.includes('PRESET_QUICK_5'), '派對模式快速板子應改為 5 人');
  const game = readFileSync(path.join(ROOT, 'src/views/Game.tsx'), 'utf8');
  assert.ok(game.includes('輕量模式：沒有夜晚'), '對局頁應提示輕量模式規則');
  const lobby = readFileSync(path.join(ROOT, 'src/views/Lobby.tsx'), 'utf8');
  assert.ok(lobby.includes('輕量模式') && lobby.includes('3～4 人'), '大廳應顯示模式');
  // 明文密碼掃描（僅檢查本輪新增的檔案）
  const pwMark = 'Ces' + 'ium'; // 拆開寫，避免本檔自我命中
  for (const rel of ['src/components/ConfigPanel.tsx', 'server/game.ts', 'shared/constants.ts']) {
    const txt = readFileSync(path.join(ROOT, rel), 'utf8');
    assert.equal(txt.includes(pwMark), false, `${rel} 不得含密碼明文`);
  }
});

// ---------------------------------------------------------------------------
// 真實 socket：3 人輕量模式完整一局（開局 → 討論 → 投票 → GAME_OVER）
// ---------------------------------------------------------------------------
async function startServer() {
  let lastErr = '';
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const port = 45000 + randomInt(0, 400);
    const base = `http://127.0.0.1:${port}`;
    const proc = spawn(process.execPath, [SERVER], {
      cwd: ROOT,
      env: {
        ...process.env,
        NODE_ENV: 'development',
        PORT: String(port),
        JWT_SECRET: 'small_mode_test_secret_32chars_ok',
        TEST_PASSWORD: '',
        BAN_STORE: 'file',
        BAN_FILE: path.join(os.tmpdir(), `wolf-ban-${process.pid}-${Math.random().toString(36).slice(2)}.json`),
        IDLE_RESET_MS: '600000',
        WAITING_SEAT_TTL_MS: '600000',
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

async function login(base, nick, ip) {
  const r = await fetch(`${base}/api/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': ip, 'X-Forwarded-For': ip },
    body: JSON.stringify({ password: PW, nickname: nick }),
  });
  assert.equal(r.status, 200, `login 應成功：${r.status}`);
  const setCookie = r.headers.getSetCookie?.() ?? [r.headers.get('set-cookie')];
  return String(setCookie[0]).split(';')[0];
}

function connect(base, cookie, ip) {
  return new Promise((res, rej) => {
    const socket = io(base, {
      transports: ['polling'],
      extraHeaders: { Cookie: cookie, 'CF-Connecting-IP': ip, 'X-Forwarded-For': ip },
      reconnection: false,
    });
    const st = { socket, state: null, phases: [] };
    const t = setTimeout(() => rej(new Error('connect timeout')), 6000);
    socket.on('state_update', (p) => { st.state = p; });
    socket.on('phase_changed', (p) => { st.phases.push(p); });
    socket.on('connect', () => {
      socket.emit('join', {});
      setTimeout(() => { clearTimeout(t); res(st); }, 300);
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

test('SM-12 真實對局：3 人輕量模式沒有夜晚，投票一次就結束並公開身分', async (t) => {
  if (!PW) { t.skip('TEST_PASSWORD 未設定，真實對局略過'); return; }
  const { proc, base } = await startServer();
  const sockets = [];
  try {
    const nicks = ['少人甲', '少人乙', '少人丙'];
    const ips = ['198.51.100.231', '198.51.100.232', '198.51.100.233'];
    for (let i = 0; i < nicks.length; i += 1) {
      sockets.push(await connect(base, await login(base, nicks[i], ips[i]), ips[i]));
    }
    await sleep(300);
    const host = sockets.find((s) => s.state?.self?.isHost) || sockets[0];
    assert.ok(host, '應有主持人');

    host.socket.emit('set_config', {
      config: {
        ...structuredClone(DEFAULT_CONFIG),
        mode: 'small',
        smallTopic: '今天早餐吃什麼',
        roles: [],
        speechSeconds: 1, voteSeconds: 1, nightSeconds: 1, lastWordsSeconds: 1,
        advanceWhenAllReady: false,
      },
    });
    await sleep(300);
    assert.equal(host.state?.configDraft?.mode, 'small', '主持人切換輕量模式應生效');
    assert.equal(host.state?.configDraft?.smallTopic, '今天早餐吃什麼');

    for (const s of sockets) s.socket.emit('ready', { ready: true });
    await waitFor(() => host.state?.canStart === true, 6000);
    assert.equal(host.state.canStart, true, `應可開局：${host.state.startBlockReason}`);

    host.socket.emit('start_game');
    const started = await waitFor(() => host.state?.phase === 'DAY_SPEECH', 6000);
    assert.equal(started, true, `開局應直接進白天發言，實際 ${host.state?.phase}`);
    assert.equal(host.state.mode, 'small');
    assert.equal(host.state.smallTopic, '今天早餐吃什麼');

    // 全程不得出現任何夜晚相位
    const nightSeen = sockets.some((s) => s.phases.some((p) => String(p.phase).startsWith('NIGHT_')));
    assert.equal(nightSeen, false, '輕量模式不得出現夜晚相位');
    assert.equal(sockets.some((s) => s.state?.phase?.startsWith('NIGHT_')), false);

    // 三位玩家都結束發言 → 進投票 → 全投同一人 → 結束
    await waitFor(() => host.state?.phase === 'DAY_VOTE', 8000);
    assert.equal(host.state.phase, 'DAY_VOTE', `應進投票，實際 ${host.state.phase}`);
    const target = host.state.voteTargets?.[0];
    assert.ok(target, '應有可投對象');
    for (const s of sockets) {
      s.socket.emit('vote', {
        targetId: target,
        phase: s.state.phase, round: s.state.round, phaseToken: s.state.phaseToken,
      });
    }
    const over = await waitFor(() => host.state?.phase === 'GAME_OVER', 8000);
    assert.equal(over, true, `應結束並進 GAME_OVER，實際 ${host.state?.phase}`);
    assert.ok(host.state.revealedRoles, 'GAME_OVER 應公開全部角色');
    assert.equal(Object.keys(host.state.revealedRoles).length, 3);
    assert.ok(['wolf', 'good', 'draw'].includes(host.state.winner), `勝負應為合法值：${host.state.winner}`);
    assert.equal(host.state.smallWolfCount, undefined, '公開狀態不得有狼數欄位');
  } finally {
    for (const s of sockets) { try { s.socket.close(); } catch { /* 已關閉 */ } }
    try { proc.kill('SIGKILL'); } catch { /* 已結束 */ }
  }
});

// MAX_SMALL_TOPIC 需被使用，避免未使用匯入被誤刪
test('SM-13 題目長度上限 80 字（前後端共用常數）', () => {
  assert.equal(MAX_SMALL_TOPIC, 80);
  const cfg = { ...structuredClone(DEFAULT_CONFIG), smallTopic: 'x'.repeat(80) };
  assert.equal(cfg.smallTopic.length, MAX_SMALL_TOPIC);
});
