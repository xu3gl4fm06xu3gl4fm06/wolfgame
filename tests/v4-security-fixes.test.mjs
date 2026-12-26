// V4 資安修正回歸測試：IP 信任、死者行動、女巫跨夜、獵人、投票目標、訪客洩漏、
// 座位接管、強制換人、斷線自動換人、AI 閒置、訊息上限、安全標頭。
// 密碼一律由 process.env.TEST_PASSWORD 注入；本檔不含密碼明文。
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { io } from 'socket.io-client';
import { randomInt } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import os from 'node:os';
import path from 'node:path';
import { createInitialState, cloneConfig, pushMessage } from '../dist/server/server/state.js';
import { transition, allActionsSubmitted } from '../dist/server/server/game.js';
import { clearNightForNewRound } from '../dist/server/server/state.js';
import { validatePayload, resolveClientIp } from '../dist/server/server/security.js';
import { DEFAULT_CONFIG } from '../dist/server/shared/constants.js';
import { applyStatePatch } from './state-patch-helper.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SERVER = path.join(ROOT, 'dist', 'server', 'server', 'index.js');
const PW = process.env.TEST_PASSWORD || '';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function base(roles, phase, round = 1) {
  const s = createInitialState();
  s.config = cloneConfig({ ...DEFAULT_CONFIG, roles });
  s.started = true; s.phase = phase; s.round = round;
  for (const r of roles) for (let k = 0; k < r.count; k += 1) {
    const seat = s.seats.find((x) => x.playerId === null);
    seat.playerId = `p${seat.index}`; seat.nickname = `P${seat.index}`; seat.role = r.roleId; seat.alive = true;
  }
  return s;
}

test('V4S-1 IP 信任模式：render 取最右邊、none 完全忽略標頭、非法值不採用', () => {
  const prev = process.env.TRUST_PROXY;
  try {
    process.env.TRUST_PROXY = 'render';
    assert.equal(resolveClientIp({ 'x-forwarded-for': '1.2.3.4, 198.51.100.7' }, '10.0.0.1'), '198.51.100.7', '取最右邊（代理附加）');
    assert.equal(resolveClientIp({ 'x-forwarded-for': 'not-an-ip' }, '10.0.0.1'), '10.0.0.1', '非法值退回連線來源');
    assert.equal(resolveClientIp({ 'cf-connecting-ip': '203.0.113.9' }, '10.0.0.1'), '10.0.0.1', 'render 模式不採信 CF 標頭');
    process.env.TRUST_PROXY = 'cloudflare';
    assert.equal(resolveClientIp({ 'cf-connecting-ip': '203.0.113.9' }, '10.0.0.1'), '203.0.113.9', 'cloudflare 模式採信 CF 標頭');
    process.env.TRUST_PROXY = 'none';
    assert.equal(resolveClientIp({ 'cf-connecting-ip': '203.0.113.9', 'x-forwarded-for': '203.0.113.9' }, '10.0.0.1'), '10.0.0.1', 'none 模式忽略所有標頭');
  } finally {
    if (prev === undefined) delete process.env.TRUST_PROXY; else process.env.TRUST_PROXY = prev;
  }
});

test('V4S-2 已出局玩家不得執行夜間技能（死者女巫下毒無效）', () => {
  const s = base([{ roleId: 'werewolf', count: 1 }, { roleId: 'witch', count: 1 }, { roleId: 'villager', count: 3 }], 'NIGHT_WITCH');
  const witch = s.seats.find((x) => x.role === 'witch');
  witch.alive = false;
  const target = s.seats.find((x) => x.role === 'villager');
  transition(s, { type: 'NIGHT_ACTION', actorId: witch.playerId, role: 'witch', targetId: target.playerId, action: 'poison' });
  assert.deepEqual(s.nightActions.poisonedVictims, [], '死者不得下毒');
});

test('V4S-3 女巫跨夜用藥：第 1 夜解藥、第 2 夜毒藥都要能用', () => {
  const s = base([{ roleId: 'werewolf', count: 1 }, { roleId: 'witch', count: 1 }, { roleId: 'villager', count: 3 }], 'NIGHT_WITCH', 1);
  const witch = s.seats.find((x) => x.role === 'witch');
  const victim = s.seats.find((x) => x.role === 'villager');
  s.nightActions.wolfTarget = victim.playerId;
  transition(s, { type: 'NIGHT_ACTION', actorId: witch.playerId, role: 'witch', targetId: victim.playerId, action: 'save' });
  assert.equal(s.nightActions.witchSaveUsed, true);
  // 下一夜
  clearNightForNewRound(s);
  s.phase = 'NIGHT_WITCH'; s.round = 2;
  const target2 = s.seats.filter((x) => x.role === 'villager')[1];
  transition(s, { type: 'NIGHT_ACTION', actorId: witch.playerId, role: 'witch', targetId: target2.playerId, action: 'poison' });
  assert.equal(s.nightActions.witchPoisonUsed, true, '解藥用過後，下一夜仍可使用毒藥');
  assert.deepEqual(s.nightActions.poisonedVictims, [target2.playerId]);
});

test('V4S-4 獵人開槍不會被其他事件提前結算', () => {
  const s = base([{ roleId: 'werewolf', count: 1 }, { roleId: 'hunter', count: 1 }, { roleId: 'villager', count: 3 }], 'HUNTER_SHOOT');
  s.hunterPending = 'p2';
  assert.equal(allActionsSubmitted(s), false, 'HUNTER_SHOOT 不可因其他事件提前完成');
});

test('V4S-5 投票目標必須存活：投已死者無效', () => {
  const s = base([{ roleId: 'werewolf', count: 1 }, { roleId: 'seer', count: 1 }, { roleId: 'villager', count: 3 }], 'DAY_VOTE');
  const dead = s.seats.find((x) => x.role === 'villager');
  dead.alive = false;
  const voters = s.seats.filter((x) => x.alive === true);
  for (const v of voters) transition(s, { type: 'VOTE', voterId: v.playerId, targetId: dead.playerId });
  assert.equal(Object.keys(s.votes).length, 0, '投已死者的票不得記錄');
  transition(s, { type: 'VOTE_TIMEOUT' });
  assert.equal(s.exileTarget, null, '不得放逐已出局玩家');
});

test('V4S-6 設定驗證：角色陣列上限、重複 roleId、force_advance 白名單', () => {
  const cfg = { ...structuredClone(DEFAULT_CONFIG), roles: [{ roleId: 'werewolf', count: 1 }] };
  assert.equal(validatePayload('set_config', { config: cfg }).ok, true);
  const dup = { ...cfg, roles: [{ roleId: 'werewolf', count: 1 }, { roleId: 'werewolf', count: 1 }] };
  assert.equal(validatePayload('set_config', { config: dup }).ok, false, '重複 roleId 應被拒');
  const many = { ...cfg, roles: Array.from({ length: 30 }, (_, i) => ({ roleId: 'villager', count: i === 0 ? 1 : 0 })) };
  assert.equal(validatePayload('set_config', { config: many }).ok, false, '角色陣列過長應被拒');
  assert.equal(validatePayload('force_advance', {}).ok, true);
});

test('V4S-7 訊息陣列有上限（避免長局無限成長）', () => {
  const s = createInitialState();
  for (let i = 0; i < 1200; i += 1) {
    pushMessage(s, { channel: 'public_speech', senderId: 'p1', nickname: 'P1', text: `m${i}`, ts: Date.now() });
  }
  assert.equal(s.messages.length, 1000);
  assert.equal(s.messages.at(-1).text, 'm1199');
});

// ---------- 真實 socket 測試 ----------
async function startServer(env = {}) {
  let lastErr = '';
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const port = 43000 + randomInt(0, 400);
    const baseUrl = `http://127.0.0.1:${port}`;
    const proc = spawn(process.execPath, [SERVER], {
      cwd: ROOT,
      env: {
        ...process.env,
        NODE_ENV: 'development', // 臨時密碼雜湊覆寫僅非 production 生效
        AI_DELAY_SCALE: '0.02', // 持麥者斷線由 AI 接管發言，縮短閱讀停留
        PORT: String(port),
        JWT_SECRET: 'v4_security_test_secret_32chars_ok',
        TEST_PASSWORD: '',
        BAN_STORE: 'file',
        BAN_FILE: path.join(os.tmpdir(), `v4-sec-${process.pid}-${randomInt(1e9)}.json`),
        TRUST_PROXY: 'render',
        IDLE_RESET_MS: '600000',
        WAITING_SEAT_TTL_MS: '600000',
        ...env,
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let err = '';
    proc.stderr.on('data', (d) => { err += String(d); });
    for (let i = 0; i < 60; i += 1) {
      try { const r = await fetch(`${baseUrl}/api/health`); if (r.status === 200) return { proc, base: baseUrl }; } catch { /* 尚未起來 */ }
      await sleep(100);
    }
    try { proc.kill('SIGKILL'); } catch { /* ignore */ }
    lastErr = err;
    if (!err.includes('EADDRINUSE')) break;
  }
  throw new Error(`伺服器未啟動：${lastErr}`);
}

async function login(baseUrl, nick, ip) {
  const r = await fetch(`${baseUrl}/api/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': ip, 'X-Forwarded-For': ip },
    body: JSON.stringify({ password: PW, nickname: nick }),
  });
  return { status: r.status, cookie: String(r.headers.getSetCookie?.()[0] ?? r.headers.get('set-cookie')).split(';')[0] };
}

function connect(baseUrl, cookie, ip) {
  return new Promise((res) => {
    const s = io(baseUrl, { transports: ['polling'], reconnection: false, forceNew: true, extraHeaders: cookie ? { Cookie: cookie, 'CF-Connecting-IP': ip } : { 'CF-Connecting-IP': ip } });
    const st = { s, state: null, phases: [], speakers: [], gameover: null, joined: null, joinFailed: null, errors: [], roomClosed: false };
    s.on('state_update', (p) => { st.state = p; });
    s.on('state_patch', (p) => { st.state = applyStatePatch(st.state, p); });
    s.on('phase_changed', (p) => st.phases.push(p.phase));
    s.on('speaker_changed', (p) => st.speakers.push(p.nickname));
    s.on('game_over', (p) => { st.gameover = p; });
    s.on('joined', (p) => { st.joined = p; });
    s.on('join_failed', (p) => { st.joinFailed = p; });
    s.on('error', (p) => st.errors.push(p?.code));
    s.on('room_closed', () => { st.roomClosed = true; });
    s.on('connect', () => { if (cookie) s.emit('join', {}); setTimeout(() => res(st), 350); });
  });
}

const waitFor = async (fn, ms) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { if (fn()) return true; await sleep(80); } return false; };

test('V4S-8 未登入訪客收不到任何對局事件（phase／speaker／game_over）', { skip: PW ? false : 'TEST_PASSWORD 未設定' }, async () => {
  const { proc, base: b } = await startServer();
  const sts = [];
  try {
    const ips = ['198.51.100.11', '198.51.100.12', '198.51.100.13', '198.51.100.14'];
    const A = await connect(b, (await login(b, '訪A', ips[0])).cookie, ips[0]);
    const B = await connect(b, (await login(b, '訪B', ips[1])).cookie, ips[1]);
    const C = await connect(b, (await login(b, '訪C', ips[2])).cookie, ips[2]);
    sts.push(A, B, C);
    const V = await connect(b, null, ips[3]); // 未登入
    sts.push(V);
    for (const [st, seat] of [[A, 1], [B, 2], [C, 3]]) { st.s.emit('sit', { seatIndex: seat }); await sleep(120); }
    A.s.emit('set_config', { config: { roles: [], mode: 'small', smallTopic: '', winCondition: 'slaughter_all', sheriffEnabled: false, speechSeconds: 1, voteSeconds: 1, nightSeconds: 1, guardWitchConflict: 'die', advanceWhenAllReady: true, lastWordsSeconds: 1, soulSwap: false } });
    await sleep(250);
    for (const st of [A, B, C]) st.s.emit('ready', { ready: true });
    await waitFor(() => A.state?.canStart === true, 3000);
    A.s.emit('start_game');
    await waitFor(() => A.state?.phase === 'DAY_VOTE', 8000);
    const target = A.state?.voteTargets?.[0];
    for (const st of [A, B, C]) st.s.emit('vote', { targetId: target, phase: st.state.phase, round: st.state.round, phaseToken: st.state.phaseToken });
    await waitFor(() => A.state?.phase === 'GAME_OVER', 6000);
    await sleep(400);
    assert.ok(A.phases.length > 0, '玩家應收到 phase_changed');
    assert.deepEqual(V.phases, [], '未登入訪客不得收到 phase_changed');
    assert.deepEqual(V.speakers, [], '未登入訪客不得收到 speaker_changed');
    assert.equal(V.gameover, null, '未登入訪客不得收到 game_over');
  } finally {
    for (const st of sts) { try { st.s.close(); } catch { /* ignore */ } }
    try { proc.kill('SIGKILL'); } catch { /* ignore */ }
  }
});

test('V4S-9 遊戲中同暱稱可接回離線座位（V4.1 修正：關分頁不再永久鎖死）', { skip: PW ? false : 'TEST_PASSWORD 未設定' }, async () => {
  const { proc, base: b } = await startServer();
  const sts = [];
  try {
    const ips = ['198.51.100.21', '198.51.100.22', '198.51.100.23'];
    const cA = (await login(b, '接A', ips[0])).cookie;
    const A = await connect(b, cA, ips[0]);
    const B = await connect(b, (await login(b, '接B', ips[1])).cookie, ips[1]);
    const C = await connect(b, (await login(b, '接C', ips[2])).cookie, ips[2]);
    sts.push(A, B, C);
    for (const [st, seat] of [[A, 1], [B, 2], [C, 3]]) { st.s.emit('sit', { seatIndex: seat }); await sleep(120); }
    A.s.emit('set_config', { config: { roles: [], mode: 'small', smallTopic: '', winCondition: 'slaughter_all', sheriffEnabled: false, speechSeconds: 1, voteSeconds: 1, nightSeconds: 1, guardWitchConflict: 'die', advanceWhenAllReady: true, lastWordsSeconds: 1, soulSwap: false } });
    await sleep(250);
    for (const st of [A, B, C]) st.s.emit('ready', { ready: true });
    await waitFor(() => A.state?.canStart === true, 3000);
    A.s.emit('start_game');
    await waitFor(() => ['SMALL_DISCUSS','DAY_SPEECH'].includes(A.state?.phase), 5000);
    const hostRole = A.state.self.role;
    A.s.close(); // 主持人在遊戲中關掉分頁
    await sleep(600);
    // 同暱稱重新登入：應接回原座位、原角色，且主持人身分保留
    const X = await connect(b, (await login(b, '接A', '198.51.100.24')).cookie, '198.51.100.24');
    sts.push(X);
    await sleep(500);
    assert.equal(X.joinFailed, null, `同暱稱應可接回：${JSON.stringify(X.joinFailed)}`);
    assert.equal(X.state.self.seatIndex, 1, '應回到原本座位');
    assert.equal(X.state.self.role, hostRole, '角色必須保留');
    assert.equal(X.state.self.isHost, true, '遊戲中接回應保留主持人');
    // 陌生人仍不得加入進行中的遊戲
    const Y = await connect(b, (await login(b, '路人丁', '198.51.100.25')).cookie, '198.51.100.25');
    sts.push(Y);
    await sleep(300);
    // V32 層級：陌生人登入先進遊戲選擇頁（joined），但不得入座狼人殺對局。
    assert.equal(Y.joinFailed, null, '陌生人應進遊戲選擇頁而非被 join 擋下');
    assert.equal(Y.state?.seats?.some((s) => s.nickname === '路人丁'), false, '陌生人不得入座進行中的對局');
    const enterAck = await new Promise((res) => { Y.s.emit('enter_wolf', {}, res); setTimeout(() => res(null), 2000); });
    assert.equal(enterAck?.ok, false, '對局中 enter_wolf 應被擋');
    assert.equal(enterAck?.error?.code, 'GAME_IN_PROGRESS');
  } finally {
    for (const st of sts) { try { st.s.close(); } catch { /* ignore */ } }
    try { proc.kill('SIGKILL'); } catch { /* ignore */ }
  }
});

test('V4S-10 持麥者斷線 8 秒後自動換人（不會永久卡局）', { skip: PW ? false : 'TEST_PASSWORD 未設定' }, async () => {
  const { proc, base: b } = await startServer();
  const sts = [];
  try {
    // 派對模式 5 人才有輪流發言持麥者（輕量是自由討論、無持麥）。
    const nicks = ['卡A', '卡B', '卡C', '卡D', '卡E'];
    for (let i = 0; i < 5; i += 1) {
      const ip = `198.51.100.${31 + i}`;
      sts.push(await connect(b, (await login(b, nicks[i], ip)).cookie, ip));
    }
    for (let i = 0; i < 5; i += 1) { sts[i].s.emit('sit', { seatIndex: i + 1 }); await sleep(120); }
    sts[0].s.emit('set_config', { config: { roles: [{ roleId: 'werewolf', count: 1 }, { roleId: 'villager', count: 4 }], mode: 'standard', winCondition: 'slaughter_side', sheriffEnabled: false, speechSeconds: 0, voteSeconds: 30, nightSeconds: 1, guardWitchConflict: 'die', advanceWhenAllReady: true, lastWordsSeconds: 5, soulSwap: false } });
    await sleep(250);
    for (const st of sts) st.s.emit('ready', { ready: true });
    await waitFor(() => sts[0].state?.canStart === true, 3000);
    sts[0].s.emit('start_game');
    const reached = await waitFor(() => sts.some((st) => st.state?.phase === 'DAY_SPEECH' && st.state?.currentSpeakerId), 15000);
    assert.equal(reached, true, `應到白天發言，實際 ${sts[0].state?.phase}`);
    const speakerId = sts.find((st) => st.state?.currentSpeakerId)?.state.currentSpeakerId;
    const speakerSt = sts.find((st) => st.state?.self?.playerId === speakerId);
    assert.ok(speakerSt, '持麥者應為真人座位');
    const observer = sts.find((st) => st !== speakerSt);
    speakerSt.s.close(); // 持麥者斷線
    const advanced = await waitFor(
      () => observer.state?.phase !== 'DAY_SPEECH' || observer.state?.currentSpeakerId !== speakerId,
      15000,
    );
    assert.equal(advanced, true, `斷線 8 秒後應自動換人（目前 ${observer.state?.currentSpeakerId}）`);
  } finally {
    for (const st of sts) { try { st.s.close(); } catch { /* ignore */ } }
    try { proc.kill('SIGKILL'); } catch { /* ignore */ }
  }
});

test('V4S-11 AI 座位不會讓閒置清空永遠失效', { skip: PW ? false : 'TEST_PASSWORD 未設定' }, async () => {
  const { proc, base: b } = await startServer({ IDLE_RESET_MS: '800' });
  let A = null;
  let V = null;
  try {
    V = await connect(b, null, '198.51.100.42'); // 未入座的連線，用來觀察 room_closed
    A = await connect(b, (await login(b, '閒A', '198.51.100.41')).cookie, '198.51.100.41');
    A.s.emit('sit', { seatIndex: 1 });
    await sleep(200);
    A.s.emit('ready', { ready: true });
    const fill = await new Promise((res) => { A.s.emit('fill_ai', { personaIds: ['midoriya_izuku'] }, res); setTimeout(() => res(null), 2000); });
    assert.equal(fill?.ok, true);
    await sleep(200);
    A.s.close(); // 真人離開，只剩 AI
    const cleared = await waitFor(() => V.roomClosed === true, 8000);
    assert.equal(cleared, true, '只剩 AI 座位時也應觸發閒置清空');
  } finally {
    try { A?.s.close(); } catch { /* ignore */ }
    try { V?.s.close(); } catch { /* ignore */ }
    try { proc.kill('SIGKILL'); } catch { /* ignore */ }
  }
});

test('V4S-12 全站安全標頭存在（CSP／nosniff／X-Frame／Referrer）', { skip: PW ? false : 'TEST_PASSWORD 未設定' }, async () => {
  const { proc, base: b } = await startServer();
  try {
    const r = await fetch(b + '/');
    assert.ok(r.headers.get('content-security-policy'), '應有 CSP');
    assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(r.headers.get('x-frame-options'), 'DENY');
    assert.equal(r.headers.get('referrer-policy'), 'no-referrer');
  } finally {
    try { proc.kill('SIGKILL'); } catch { /* ignore */ }
  }
});
