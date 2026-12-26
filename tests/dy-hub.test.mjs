// DY hub 摘要收斂：未入座者只收人數摘要，不收座位/配置/流程/結算角色，
// phase_changed/speaker_changed/game_over 也只給入座者。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import {
  createInitialState, projectStateFor, pushMessage, getState, resetState, setHubCountsProvider,
} from '../dist/server/server/state.js';
import { createBroadcaster } from '../dist/server/server/broadcast.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (f) => readFileSync(path.join(ROOT, f), 'utf8');

function richState() {
  const s = createInitialState();
  Object.assign(s.seats[0], {
    playerId: 'p1', nickname: '甲主持', online: true, ready: true,
    role: 'werewolf', alive: true, isHost: true, presence: 'wolf',
  });
  Object.assign(s.seats[1], {
    playerId: 'p2', nickname: '乙玩家', online: true, ready: true,
    role: 'seer', alive: false, presence: 'wolf',
  });
  s.phase = 'NIGHT_WOLF';
  s.round = 3;
  s.phaseToken = 42;
  s.deadline = 999999;
  s.configDraft.smallTopic = '秘密題目';
  s.configDraft.speechSeconds = 17;
  s.speechQueue = ['p1', 'p2'];
  s.currentSpeakerId = 'p1';
  s.votes = { p1: 'p2' };
  s.pkCandidates = ['p2'];
  s.winner = 'wolf';
  s.revealedRoles = { p1: 'werewolf', p2: 'seer' };
  s.sheriffId = 'p1';
  s.idiotRevealed = { p2: true };
  s.silencedThisDay = 'p2';
  s.crowCurseForVote = 'p1';
  s.substituteId = 'p2';
  s.lovers = ['p1', 'p2'];
  s.publicRoleConfig = [{ roleId: 'werewolf', name: '狼人', count: 1 }];
  s.soulSwapCount = 2;
  s.smallFinalCenter = ['werewolf'];
  s.history = [{ ts: 1, phase: 'NIGHT_WOLF', text: '流程紀錄' }];
  pushMessage(s, { channel: 'public_speech', senderId: 'p1', nickname: '甲主持', text: '我是預言家', ts: 1 });
  return s;
}

test('DY-1 未入座摘要：只剩人數/是否對局中，房內內容全中性化', () => {
  setHubCountsProvider(() => ({
    ucLobbyWaitingCount: 2, ucInGame: false, mpLobbyWaitingCount: 0, mpInGame: true,
  }));
  try {
    const s = richState();
    const hub = projectStateFor(s, 'hub1');
    assert.equal(hub.wolfInGame, true);
    assert.equal(hub.wolfLobbyWaitingCount, 0, '對局中等待人數恆 0');
    assert.equal(hub.ucLobbyWaitingCount, 2, '小遊戲人數摘要照給');
    assert.equal(hub.mpInGame, true);
    assert.equal(hub.phase, 'GAME_OVER', 'phase 粗化，不洩夜晚步驟');
    assert.equal(hub.deadline, 0);
    assert.equal(hub.round, 0);
    assert.deepEqual(hub.seats, []);
    assert.deepEqual(hub.messages, []);
    assert.deepEqual(hub.history, []);
    assert.deepEqual(hub.nicknameByPlayerId, {});
    assert.equal(hub.revealedRoles, null, '結算角色表不給 hub');
    assert.equal(hub.winner, null);
    assert.equal(hub.smallFinalCenter, null);
    assert.equal(hub.config, null);
    assert.notEqual(hub.configDraft.smallTopic, '秘密題目', '草稿不外洩');
    assert.notEqual(hub.configDraft.speechSeconds, 17);
    assert.deepEqual(hub.aiRoster, []);
    assert.equal(hub.canStart, false);
    assert.equal(hub.startBlockReason, null, '未準備人數不外洩');
    assert.equal(hub.self.seatIndex, null);
    const wire = JSON.stringify(hub);
    for (const leak of ['甲主持', '乙玩家', '秘密題目', '我是預言家', '流程紀錄', 'werewolf', '"p1"', '"p2"']) {
      assert.ok(!wire.includes(leak), `摘要不應含 ${leak}`);
    }
    // 入座者照常完整投影
    const seated = projectStateFor(s, 'p1');
    assert.equal(seated.phase, 'NIGHT_WOLF');
    assert.equal(seated.wolfInGame, true);
    assert.equal(seated.seats[0].nickname, '甲主持');
    assert.equal(seated.messages.length, 1);
  } finally {
    setHubCountsProvider(() => ({
      ucLobbyWaitingCount: 0, ucInGame: false, mpLobbyWaitingCount: 0, mpInGame: false,
    }));
  }
});

test('DY-2 等待中摘要：人數照算（只算 wolf presence 其他真人），phase=WAITING', () => {
  const s = richState();
  s.phase = 'WAITING';
  s.seats[1].presence = 'hub';
  const hub = projectStateFor(s, 'hub1');
  assert.equal(hub.phase, 'WAITING');
  assert.equal(hub.wolfInGame, false);
  assert.equal(hub.wolfLobbyWaitingCount, 1, '只有甲在狼人殺大廳');
  s.seats[1].presence = 'wolf';
  assert.equal(projectStateFor(s, 'hub1').wolfLobbyWaitingCount, 2);
  s.seats[1].online = false;
  assert.equal(projectStateFor(s, 'hub1').wolfLobbyWaitingCount, 1, '離線不計');
});

test('DY-3 結算摘要：revealedRoles/winner 不給未入座者，入座者照常', () => {
  const s = richState();
  s.phase = 'GAME_OVER';
  const hub = projectStateFor(s, 'hub1');
  assert.equal(hub.wolfInGame, true, '結算中卡片仍顯示對局進行中（比照 uc/mp）');
  assert.equal(hub.revealedRoles, null);
  assert.equal(hub.winner, null);
  const seated = projectStateFor(s, 'p2');
  assert.deepEqual(seated.revealedRoles, { p1: 'werewolf', p2: 'seer' });
  assert.equal(seated.winner, 'wolf');
});

test('DY-4 廣播事件：phase/speaker/game_over 只給入座者', () => {
  const s = resetState();
  Object.assign(s.seats[0], { playerId: 'p1', nickname: '甲', online: true, presence: 'wolf' });
  const emitted = [];
  const io = { to: (sid) => ({ emit: (ev, payload) => emitted.push([sid, ev, payload]) }), emit: () => {} };
  const bc = createBroadcaster(io, () => new Map([
    ['p1', new Set(['s-seated'])],
    ['hub1', new Set(['s-hub'])],
  ]));
  bc.sendPhaseChanged('NIGHT_WOLF', 123);
  bc.sendSpeakerChanged('p1', '甲', 456);
  bc.sendGameOver('wolf', { p1: 'werewolf' });
  assert.deepEqual(emitted.map(([sid, ev]) => [sid, ev]), [
    ['s-seated', 'phase_changed'],
    ['s-seated', 'speaker_changed'],
    ['s-seated', 'game_over'],
  ], 'hub 連線零對局事件');
  assert.equal(getState(), s);
  resetState();
});

test('DY-5 前端 hub 卡以 wolfInGame 為準（摘要 phase 已粗化）', () => {
  assert.ok(read('src/views/GameHub.tsx').includes('state.wolfInGame'),
    'GameHub 不可只靠粗化後的 phase 判對局中');
});
