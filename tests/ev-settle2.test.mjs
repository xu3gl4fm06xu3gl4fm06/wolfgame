// EV（2026-12-26 第二十七輪）：結算/歷史稽核修正。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { transition } from '../dist/server/server/game.js';
import { createInitialState, projectStateFor, pushMessage } from '../dist/server/server/state.js';
import { DEFAULT_CONFIG } from '../dist/server/shared/constants.js';
import { createUcRoom, ucStart, ucProject } from '../dist/server/server/undercover.js';
import { createMpRoom, mpStart, mpProject, mpJailChoice } from '../dist/server/server/monopoly.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => readFileSync(path.join(ROOT, rel), 'utf8');

function mk(roleIds, phase = 'DAY_VOTE') {
  const s = createInitialState();
  s.config = structuredClone(DEFAULT_CONFIG);
  const counts = new Map();
  for (const r of roleIds) counts.set(r, (counts.get(r) ?? 0) + 1);
  s.config.roles = [...counts].map(([roleId, count]) => ({ roleId, count }));
  s.configDraft = structuredClone(s.config);
  s.started = true; s.phase = phase; s.round = 1;
  roleIds.forEach((role, i) => Object.assign(s.seats[i], {
    playerId: `p${i + 1}`, nickname: `玩家${i + 1}`, role, alive: true, online: true, ready: true,
  }));
  return s;
}
const seat = (pid, nickname, isHost = false) => ({
  index: 0, playerId: pid, nickname, isAi: false, isHost, online: true, ready: true,
});

test('EV-1 winner 結算前不投影（獵人開槍可翻盤，不提前公告）', () => {
  const s = mk(['werewolf', 'hunter'], 'DAWN');
  s.winner = 'wolf'; // markDead 已寫入，但遺言/開槍未跑
  assert.equal(projectStateFor(s, 'p1').winner, null);
  s.phase = 'GAME_OVER';
  assert.equal(projectStateFor(s, 'p1').winner, 'wolf');
});

test('EV-2 殉情不二次連鎖（說明書明定，稽核確認非 bug）', () => {
  const s = mk(['villager', 'wolf_beauty', 'villager', 'werewolf', 'villager'], 'DAY_VOTE');
  s.lovers = ['p1', 'p2'];
  s.nightActions.beautyCharmTarget = 'p3';
  s.votes = { p2: 'p1', p3: 'p1', p4: 'p1', p5: 'p1', p1: 'p4' };
  transition(s, { type: 'VOTE_TIMEOUT' });
  assert.equal(s.seats[0].alive, false);
  assert.equal(s.seats[1].alive, false, '情侶殉情');
  assert.equal(s.seats[2].alive, true, '殉情不再連鎖');
  assert.equal(s.nightActions.beautyCharmTarget, 'p3', '美人殉情死不觸發魅惑，標記保留');
});

test('EV-3 白狼自爆分勝負有遊戲結束公告、不寫立即入夜', () => {
  const s = mk(['white_wolf_king', 'villager', 'villager'], 'DAY_SPEECH');
  transition(s, { type: 'WHITE_WOLF_EXPLODE', actorId: 'p1', targetId: 'p2' });
  assert.equal(s.phase, 'GAME_OVER');
  const texts = s.messages.map((m) => m.text).join('\n');
  assert.ok(texts.includes('遊戲結束：好人陣營獲勝'));
  assert.ok(!texts.includes('立即入夜'));
});

test('EV-4 訊息上限：洗版不擠掉 system_log 公告', () => {
  const s = createInitialState();
  pushMessage(s, { channel: 'system_log', senderId: null, nickname: '系統', text: '放逐公告', ts: 1 });
  for (let i = 0; i < 1100; i++) {
    pushMessage(s, { channel: 'dead_chat', senderId: 'p1', nickname: 'x', text: `spam${i}`, ts: i });
  }
  assert.ok(s.messages.some((m) => m.text === '放逐公告'));
  assert.ok(s.messages.length <= 1000);
});

test('EV-5 小遊戲結算名字快照：贏家/臥底離座名字不變玩家', () => {
  const uc = createUcRoom();
  uc.seats = [seat('p1', '阿珍', true), seat('p2', 'Bob'), seat('p3', '阿華'), seat('p4', '小明')];
  ucStart(uc, () => 0.1);
  uc.phase = 'GAME_OVER';
  uc.seats = uc.seats.filter((x) => x.playerId !== 'p2');
  assert.equal(ucProject(uc, 'p1').nicknameByPlayerId.p2, 'Bob');

  const mp = createMpRoom();
  mp.seats = [seat('p1', '阿珍', true), seat('p2', 'Bob')];
  mpStart(mp, () => 0.1);
  mp.phase = 'GAME_OVER'; mp.winnerId = 'p2';
  mp.seats = mp.seats.filter((x) => x.playerId !== 'p2');
  assert.equal(mpProject(mp, 'p1').nicknameByPlayerId.p2, 'Bob');
});

test('EV-6 監獄付不起不先宣稱出獄前進', () => {
  const mp = createMpRoom();
  mp.seats = [seat('p1', '阿珍', true), seat('p2', 'Bob')];
  mpStart(mp, () => 0.1);
  const p = mp.players.p1;
  p.inJail = true; mp.pending = 'jail'; p.jailTurns = 2; p.money = 10; p.position = 8;
  const names = { p1: '阿珍', p2: 'Bob' };
  const events = mpJailChoice(mp, 'p1', 'roll', [1, 2], names, () => 0.1);
  assert.ok(!events.some((e) => e.includes('出獄並前進')), events.join('/'));
  assert.equal(p.bankrupt, true);
});

test('EV-7 前端：再來一局鎖可解、結算回 hub 不被拉回、斷線文案', () => {
  for (const f of ['src/views/Undercover.tsx', 'src/views/Monopoly.tsx', 'src/views/Game.tsx']) {
    const s = read(f);
    assert.ok(s.includes("if (state.phase !== 'GAME_OVER') setResetSent(false)")
      || s.includes("if (phase !== 'GAME_OVER') setResetSent(false)"), f);
  }
  assert.ok(read('src/views/Undercover.tsx').includes('ackErr'));
  assert.ok(read('src/views/Monopoly.tsx').includes('ackErr'));
  const app = read('src/App.tsx');
  assert.ok(app.includes("viewRef.current === 'hub' && p.phase === 'GAME_OVER'"));
  assert.ok(app.includes("view === 'game' && state.phase !== 'GAME_OVER'"));
});
