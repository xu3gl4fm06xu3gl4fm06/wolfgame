// EW 輕量模式稽核：
// 1) 強盜換到狼牌後備援討論／投票依新牌（不再公開跳強盜）
// 2) 預言家親眼看到兩狼在中央 → 備援棄票（和平村）；查到狼優先投狼
// 3) 備援夜間行動不再全 skip（獨狼看中央／強盜換牌／搗蛋鬼換牌）
// 4) small_night_action／small_end_discussion 補 ack（被拒可重試）
// 5) AI 自由討論綁 phaseToken，舊局決策不落進新局（靜態檢查）
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import crypto from 'node:crypto';
import os from 'node:os';
import { io } from 'socket.io-client';
import { DEFAULT_CONFIG } from '../dist/server/shared/constants.js';
import { createInitialState, cloneConfig } from '../dist/server/server/state.js';
import { transition, setSmallDeckForTest } from '../dist/server/server/game.js';
import { aiDecide, setAiModelForTest, resetAiMemory } from '../dist/server/server/ai.js';
import { applyStatePatch } from './state-patch-helper.mjs';
import { spawnTestServer, waitFor } from './server-helper.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function lobby(ids) {
  const s = createInitialState();
  s.configDraft = cloneConfig({ ...DEFAULT_CONFIG, mode: 'small' });
  ids.forEach((id, i) => {
    s.seats[i].playerId = id;
    s.seats[i].nickname = `玩家${i + 1}`;
    s.seats[i].ready = true;
    s.seats[i].online = true;
  });
  s.seats[0].isHost = true;
  return s;
}
function start(s, deck) {
  setSmallDeckForTest(deck);
  try { transition(s, { type: 'START_GAME' }); } finally { setSmallDeckForTest(null); }
  return s;
}
const act = (s, actorId, action, extra = {}) =>
  transition(s, { type: 'SMALL_NIGHT_ACTION', actorId, action, ...extra });

test('EW-1 強盜換到狼牌：備援討論不跳強盜、投票不投自己', async () => {
  resetAiMemory();
  setAiModelForTest(async () => null);
  try {
    const s = start(lobby(['p1', 'p2', 'ai_robber', 'p4']),
      ['werewolf', 'seer', 'robber', 'troublemaker', 'werewolf', 'villager', 'villager']);
    act(s, 'p1', 'skip');
    act(s, 'p2', 'seer_peek_player', { targetId: 'p4' });
    act(s, 'ai_robber', 'robber_swap', { targetId: 'p1' }); // 換到狼牌
    act(s, 'p4', 'skip');
    assert.equal(s.phase, 'SMALL_DISCUSS');
    assert.equal(s.seats[2].role, 'werewolf');
    const d = await aiDecide(s, 'ai_robber', 'small_discuss');
    assert.equal(d.source, 'fallback');
    assert.ok(!String(d.speech).includes('我是強盜'), `換到狼牌不可公開跳強盜：${d.speech}`);
    transition(s, { type: 'SMALL_DISCUSS_END' });
    const v = await aiDecide(s, 'ai_robber', 'vote');
    assert.notEqual(v.voteSeat, 3, '不可投自己');
    assert.notEqual(v.voteSeat, null, '狼陣營不棄票');
  } finally { setAiModelForTest(null); }
});

test('EW-2 預言家看到兩狼在中央備援棄票；查到狼優先投狼', async () => {
  resetAiMemory();
  setAiModelForTest(async () => null);
  try {
    // 3 人無狼在場：預言家看兩張中央牌（兩狼）
    const s = start(lobby(['ai_seer', 'p2', 'p3']),
      ['seer', 'robber', 'troublemaker', 'werewolf', 'werewolf', 'villager']);
    act(s, 'ai_seer', 'seer_peek_center', { centerIndexes: [0, 1] });
    act(s, 'p2', 'skip');
    act(s, 'p3', 'skip');
    assert.equal(s.phase, 'SMALL_DISCUSS');
    transition(s, { type: 'SMALL_DISCUSS_END' });
    const v = await aiDecide(s, 'ai_seer', 'vote');
    assert.equal(v.voteSeat, null, '兩狼都在中央應棄票保和平村');

    // 查到狼：即使討論表態投別人，投票也要改投查到的狼
    resetAiMemory();
    const s2 = start(lobby(['p1', 'ai_seer2', 'p3', 'p4']),
      ['werewolf', 'seer', 'robber', 'troublemaker', 'werewolf', 'villager', 'villager']);
    act(s2, 'p1', 'skip');
    act(s2, 'ai_seer2', 'seer_peek_player', { targetId: 'p1' });
    act(s2, 'p3', 'skip');
    act(s2, 'p4', 'skip');
    transition(s2, { type: 'SMALL_DISCUSS_END' });
    const v2 = await aiDecide(s2, 'ai_seer2', 'vote');
    assert.equal(v2.voteSeat, 1, '應投查到的狼（1 號）');
  } finally { setAiModelForTest(null); }
});

test('EW-3 備援夜間行動：獨狼看中央、強盜換牌、搗蛋鬼換兩人', async () => {
  resetAiMemory();
  setAiModelForTest(async () => null);
  try {
    const s = start(lobby(['ai_w', 'p2', 'ai_r', 'ai_t']),
      ['werewolf', 'seer', 'robber', 'troublemaker', 'werewolf', 'villager', 'villager']);
    const dw = await aiDecide(s, 'ai_w', 'small_night');
    assert.equal(dw.action, 'wolf_peek_center');
    assert.ok(Number.isInteger(dw.centerIndex) && dw.centerIndex >= 0 && dw.centerIndex <= 2);
    act(s, 'ai_w', 'skip');
    act(s, 'p2', 'skip');
    const dr = await aiDecide(s, 'ai_r', 'small_night');
    assert.equal(dr.action, 'robber_swap');
    assert.ok([1, 2, 4].includes(dr.targetSeat), `強盜目標須為他人：${dr.targetSeat}`);
    act(s, 'ai_r', 'skip');
    const dt = await aiDecide(s, 'ai_t', 'small_night');
    assert.equal(dt.action, 'troublemaker_swap');
    assert.equal(dt.targetSeats.length, 2);
    assert.notEqual(dt.targetSeats[0], dt.targetSeats[1]);
    assert.ok(dt.targetSeats.every((n) => [1, 2, 3].includes(n)), '搗蛋鬼只能換另外兩人');
  } finally { setAiModelForTest(null); }
});

test('EW-4 初始狼被強盜換走：備援仍照狼演（不知情），不棄票', async () => {
  resetAiMemory();
  setAiModelForTest(async () => null);
  try {
    const s = start(lobby(['ai_w', 'p2', 'p3', 'p4']),
      ['werewolf', 'seer', 'robber', 'troublemaker', 'werewolf', 'villager', 'villager']);
    act(s, 'ai_w', 'skip');
    act(s, 'p2', 'skip');
    act(s, 'p3', 'robber_swap', { targetId: 'ai_w' }); // ai_w 最終牌變強盜（好人），本人不知
    act(s, 'p4', 'skip');
    assert.equal(s.seats[0].role, 'robber');
    transition(s, { type: 'SMALL_DISCUSS_END' });
    const v = await aiDecide(s, 'ai_w', 'vote');
    assert.notEqual(v.voteSeat, null, '不知情的初始狼不應棄票');
    assert.notEqual(v.voteSeat, 1, '不可投自己');
  } finally { setAiModelForTest(null); }
});

test('EW-5 AI 討論綁 phaseToken、輕量事件 ack（靜態檢查）', () => {
  const index = readFileSync(path.join(ROOT, 'server/index.ts'), 'utf8');
  const discuss = index.slice(index.indexOf('function maybeAiDiscussSpeak'),
    index.indexOf('function maybeAiDiscussReplies'));
  assert.match(discuss, /phaseToken !== token/, '討論決策須綁 phaseToken');
  assert.match(discuss, /smallDiscussAi\.get\(pid\) !== rec/, '舊局 rec 不可沿用');
  assert.match(discuss, /isAiDriven\(nowState, pid\)/, '本人接回後 AI 不可代講');
  assert.match(index, /on\('small_night_action', \(\.\.\.args/);
  assert.match(index, /on\('small_end_discussion', \(\.\.\.args/);
  const types = readFileSync(path.join(ROOT, 'shared/types.ts'), 'utf8');
  assert.match(types, /small_night_action: \(p: SmallNightActionPayload, ack\?/);
  assert.match(types, /small_end_discussion: \(ack\?/);
  const panel = readFileSync(path.join(ROOT, 'src/components/SmallNightPanel.tsx'), 'utf8');
  assert.match(panel, /setSentKey\(\(cur\) => \(cur === stepKey \? null : cur\)\)/, 'ack 失敗須解鎖面板');
  const game = readFileSync(path.join(ROOT, 'src/views/Game.tsx'), 'utf8');
  assert.match(game, /emitWithAck\(typedSocket, 'small_night_action'/);
  assert.match(game, /emitWithAck\(typedSocket, 'small_end_discussion'/);
});

test('EW-6 socket ack：非法夜間行動回 ok:false、合法回 ok:true、主持結束討論 ack', async () => {
  const pw = 'ew-light-pw';
  const { proc, base } = await spawnTestServer({ env: {
    NODE_ENV: 'development', JWT_SECRET: 'ew-test-secret-0123456789abcdef',
    ROOM_PASSWORD_SHA256: crypto.createHash('sha256').update(pw).digest('hex'),
    BAN_STORE: 'file',
    BAN_FILE: path.join(os.tmpdir(), `wolf-ban-ew-${process.pid}-${Math.random().toString(36).slice(2)}.json`),
    IDLE_RESET_MS: '600000', WAITING_SEAT_TTL_MS: '600000',
    GEMINI_API_KEY_1: '', GEMINI_API_KEY_2: '',
  } });
  const players = [];
  const ack = (st, ev, payload) => new Promise((res, rej) => {
    const to = setTimeout(() => rej(new Error(`ack timeout: ${ev}`)), 15000);
    const done = (r) => { clearTimeout(to); res(r); };
    if (payload === undefined) st.s.emit(ev, done); else st.s.emit(ev, payload, done);
  });
  try {
    for (let i = 0; i < 3; i += 1) {
      const ip = `198.51.130.${i + 1}`;
      const r = await fetch(`${base}/api/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': ip, 'X-Forwarded-For': ip },
        body: JSON.stringify({ password: pw, nickname: `輕量${i + 1}` }),
      });
      assert.equal(r.status, 200);
      const cookie = String(r.headers.getSetCookie()[0]).split(';')[0];
      const s = io(base, {
        transports: ['polling'],
        extraHeaders: { Cookie: cookie, 'CF-Connecting-IP': ip, 'X-Forwarded-For': ip },
        reconnection: false, forceNew: true,
      });
      const st = { s, state: null };
      s.on('state_update', (p) => { st.state = p; });
      s.on('state_patch', (p) => { st.state = applyStatePatch(st.state, p); });
      await new Promise((res, rej) => {
        const to = setTimeout(() => rej(new Error('join timeout')), 20000);
        s.on('connect', () => s.emit('join', {}));
        s.on('joined', () => { clearTimeout(to); res(); });
        s.on('connect_error', (e) => { clearTimeout(to); rej(e); });
      });
      players.push(st);
    }
    await waitFor(() => players.every((p) => p.state !== null), { label: '全員 state' });
    const host = players.find((p) => p.state.self.isHost) ?? players[0];
    host.s.emit('set_config', {
      config: {
        roles: [{ roleId: 'villager', count: 3 }], mode: 'small',
        smallTopic: '', smallDiscussSeconds: 60,
        winCondition: 'slaughter_side', sheriffEnabled: false,
        speechSeconds: 60, voteSeconds: 60, nightSeconds: 30,
        guardWitchConflict: 'die', advanceWhenAllReady: true,
        lastWordsSeconds: 30, soulSwap: false,
      },
    });
    await sleep(300);
    for (const p of players) p.s.emit('ready', { ready: true });
    await waitFor(() => host.state?.canStart === true, { label: '可開局' });
    host.s.emit('start_game');
    await waitFor(() => players[0].state?.phase === 'SMALL_NIGHT', { label: '進輕量夜晚' });

    // 非行動者送行動 → ack ok:false（舊版無 ack，前端鎖死）
    const actor = players.find((p) => p.state.privateInfo.smallCanAct);
    const nonActor = players.find((p) => !p.state.privateInfo.smallCanAct);
    assert.ok(actor && nonActor, '應有一名行動者與非行動者');
    const bad = await ack(nonActor, 'small_night_action', { action: 'skip' });
    assert.equal(bad.ok, false, `非行動者應被拒：${JSON.stringify(bad)}`);
    const good = await ack(actor, 'small_night_action', { action: 'skip' });
    assert.equal(good.ok, true, `合法行動應 ok：${JSON.stringify(good)}`);

    // 其餘夜間步驟全 skip 到討論
    for (let i = 0; i < 60 && players[0].state?.phase === 'SMALL_NIGHT'; i += 1) {
      for (const p of players) {
        if (p.state?.phase === 'SMALL_NIGHT' && p.state.privateInfo.smallCanAct) {
          await ack(p, 'small_night_action', { action: 'skip' });
        }
      }
      await sleep(120);
    }
    await waitFor(() => players[0].state?.phase === 'SMALL_DISCUSS', { label: '進自由討論' });

    // 非主持結束討論 → ok:false；主持 → ok:true 進投票
    const nonHost = players.find((p) => !p.state.self.isHost);
    const denied = await ack(nonHost, 'small_end_discussion');
    assert.equal(denied.ok, false);
    const ended = await ack(host, 'small_end_discussion');
    assert.equal(ended.ok, true, `主持結束討論應 ok：${JSON.stringify(ended)}`);
    await waitFor(() => players[0].state?.phase === 'DAY_VOTE', { label: '進投票' });
  } finally {
    for (const p of players) { try { p.s.close(); } catch { /* ignore */ } }
    try { proc.kill('SIGKILL'); } catch { /* ignore */ }
  }
});
