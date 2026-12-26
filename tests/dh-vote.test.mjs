// DH 投票／遺言／警長稽核：階段守衛、殘留持麥者、翻牌白痴投票、警長未開放防禦。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { transition, allActionsSubmitted } from '../dist/server/server/game.js';
import { createInitialState, projectStateFor } from '../dist/server/server/state.js';
import { DEFAULT_CONFIG } from '../dist/server/shared/constants.js';

function mk(roleIds, phase = 'DAY_VOTE') {
  const s = createInitialState();
  s.config = structuredClone(DEFAULT_CONFIG);
  const counts = new Map();
  for (const r of roleIds) counts.set(r, (counts.get(r) ?? 0) + 1);
  s.config.roles = [...counts].map(([roleId, count]) => ({ roleId, count }));
  s.configDraft = structuredClone(s.config);
  s.started = true;
  s.phase = phase;
  s.round = 1;
  roleIds.forEach((role, i) => {
    Object.assign(s.seats[i], {
      playerId: `p${i + 1}`, nickname: `玩家${i + 1}`, role,
      alive: true, online: true, ready: true,
    });
  });
  return s;
}

test('DH-1 殘留持麥者不能跳階段：決鬥／遺言後 SPEECH_NEXT 無效', () => {
  // 騎士是最後一位發言者，決鬥後進 CHECK_WIN；舊版送 SPEECH_NEXT 會直接進 DAY_VOTE 多投一輪。
  const s = mk(['villager', 'werewolf', 'villager', 'knight'], 'DAY_SPEECH');
  s.speechQueue = ['p1', 'p2', 'p3', 'p4'];
  s.speakerIndex = 3;
  s.currentSpeakerId = 'p4';
  s.dayPhaseDoneThisRound = true;
  transition(s, { type: 'KNIGHT_DUEL', actorId: 'p4', targetId: 'p1' });
  assert.equal(s.phase, 'CHECK_WIN');
  assert.equal(s.currentSpeakerId, null, '決鬥後不殘留持麥者');
  transition(s, { type: 'SPEECH_NEXT' });
  assert.equal(s.phase, 'CHECK_WIN', 'CHECK_WIN 階段 SPEECH_NEXT 必須無效');

  // 獵人遺言結束進開槍；舊版殘留持麥者可跳過開槍進投票。
  const h = mk(['werewolf', 'hunter', 'villager', 'villager'], 'LAST_WORDS');
  h.seats[1].alive = false;
  h.lastWordsQueue = ['p2'];
  h.currentSpeakerId = 'p2';
  h.hunterPending = 'p2';
  h.speechQueue = ['p1', 'p3', 'p4'];
  h.speakerIndex = 2;
  transition(h, { type: 'LAST_WORDS_NEXT' });
  assert.equal(h.phase, 'HUNTER_SHOOT');
  assert.equal(h.currentSpeakerId, null, '遺言結束清持麥者');
  transition(h, { type: 'SPEECH_NEXT' });
  assert.equal(h.phase, 'HUNTER_SHOOT', '開槍階段 SPEECH_NEXT 必須無效');
  assert.equal(h.hunterPending, 'p2', '開槍機會不被跳過');
});

test('DH-2 逾時／推進事件階段守衛：錯階段一律忽略', () => {
  const cases = [
    ['DAY_SPEECH', { type: 'VOTE_TIMEOUT' }],
    ['DAY_VOTE', { type: 'PK_TIMEOUT' }],
    ['DAY_VOTE', { type: 'LAST_WORDS_NEXT' }],
    ['DAY_VOTE', { type: 'CHECK_WIN_DONE' }],
    ['WAITING', { type: 'SHERIFF_DONE' }],
    ['DAY_VOTE', { type: 'SPEECH_NEXT' }],
    ['LAST_WORDS', { type: 'SPEECH_NEXT' }],
  ];
  for (const [phase, ev] of cases) {
    const s = mk(['werewolf', 'villager', 'villager', 'villager'], phase);
    s.votes = { p1: 'p2', p2: 'p1', p3: 'p1', p4: 'p1' };
    s.pkCandidates = ['p1', 'p2'];
    s.lastWordsQueue = ['p2'];
    s.currentSpeakerId = 'p1';
    const token = s.phaseToken;
    transition(s, ev);
    assert.equal(s.phase, phase, `${ev.type} 在 ${phase} 不得跳階段`);
    assert.equal(s.phaseToken, token, `${ev.type} 在 ${phase} 不得動 phaseToken`);
  }
  // 正確階段仍可推進（守衛不誤傷正常流程）。
  const ok = mk(['werewolf', 'villager', 'villager'], 'EXILE_PK');
  ok.pkCandidates = ['p1', 'p2'];
  ok.votes = { p1: 'p2', p2: 'p1', p3: 'p1' };
  transition(ok, { type: 'PK_TIMEOUT' });
  assert.equal(ok.phase, 'LAST_WORDS', 'PK 正確階段照常結算');
});

test('DH-3 翻牌白痴投票不記錄、votedCount 不超過分母', () => {
  const s = mk(['idiot', 'werewolf', 'villager', 'villager'], 'DAY_VOTE');
  s.idiotRevealed = { p1: true };
  transition(s, { type: 'VOTE', voterId: 'p1', targetId: 'p2' });
  assert.deepEqual(s.votes, {}, '白痴的票不記錄');
  transition(s, { type: 'VOTE', voterId: 'p2', targetId: 'p3' });
  transition(s, { type: 'VOTE', voterId: 'p3', targetId: 'p2' });
  assert.equal(projectStateFor(s, 'p2').votedCount, 2);
  assert.equal(allActionsSubmitted(s), false, 'p4 未投不可結算');
  transition(s, { type: 'VOTE', voterId: 'p4', targetId: null });
  assert.equal(allActionsSubmitted(s), true, '白痴不計分母，其餘投完即結算');

  const pk = mk(['idiot', 'werewolf', 'villager', 'villager'], 'EXILE_PK');
  pk.idiotRevealed = { p1: true };
  pk.pkCandidates = ['p2', 'p3'];
  transition(pk, { type: 'PK_VOTE', voterId: 'p1', targetId: 'p2' });
  assert.deepEqual(pk.votes, {}, 'PK 白痴的票同樣不記錄');

  // 投影防禦：即使 votes 裡有殘留白痴／死者票，votedCount 也不灌水。
  const stale = mk(['idiot', 'werewolf', 'villager', 'villager'], 'DAY_VOTE');
  stale.idiotRevealed = { p1: true };
  stale.seats[3].alive = false;
  stale.votes = { p1: 'p2', p2: 'p3', p4: 'p2' };
  assert.equal(projectStateFor(stale, 'p2').votedCount, 1, '只計有投票權者');
});

test('DH-4 計票忽略投給已出局者的殘留票', () => {
  const s = mk(['werewolf', 'villager', 'villager', 'villager'], 'DAY_VOTE');
  s.seats[1].alive = false; // p2 已出局
  s.votes = { p1: 'p2', p3: 'p2', p4: null };
  transition(s, { type: 'VOTE_TIMEOUT' });
  assert.equal(s.exileTarget, null, '投死者的票不計，無人放逐');
  assert.equal(s.phase, 'CHECK_WIN');
});

test('DH-5 警長未開放：開局強制關閉、清 sheriffId、回大廳也清', () => {
  const s = mk(['werewolf', 'villager', 'villager', 'villager'], 'WAITING');
  s.started = false;
  s.configDraft.sheriffEnabled = true; // 繞過 set_config／canStartGame 的殘留值
  s.sheriffId = 'p2';
  transition(s, { type: 'START_GAME' });
  assert.equal(s.config.sheriffEnabled, false, '開局快照強制關閉警長');
  assert.equal(s.sheriffId, null, '開局清 sheriffId');
  assert.equal(s.phase, 'NIGHT_JAIL');

  const over = mk(['werewolf', 'villager', 'villager'], 'GAME_OVER');
  over.sheriffId = 'p1';
  over.currentSpeakerId = 'p1';
  transition(over, { type: 'RESET_GAME' });
  assert.equal(over.phase, 'WAITING');
  assert.equal(over.sheriffId, null, '回大廳清 sheriffId');
  assert.equal(over.currentSpeakerId, null);
});

test('DH-6 入口層守衛（原始碼）：end_speech 驗階段、投票驗白痴／重投、AI 投票 token', () => {
  const idx = fs.readFileSync(new URL('../server/index.ts', import.meta.url), 'utf8');
  const endSpeech = idx.slice(idx.indexOf("on('end_speech'"), idx.indexOf("on('vote'"));
  assert.ok(endSpeech.includes("state.phase !== 'DAY_SPEECH' && state.phase !== 'LAST_WORDS'"),
    'end_speech 必須驗階段，不只驗持麥者');
  const vote = idx.slice(idx.indexOf("on('vote'"), idx.indexOf("on('set_presence'"));
  assert.ok(vote.includes('state.idiotRevealed[playerId]'), '投票入口擋翻牌白痴');
  assert.ok(vote.includes('ALREADY_VOTED'), '重投要有明確錯誤回饋');
  assert.ok(idx.includes('now.phaseToken !== token || pid in now.votes'),
    'AI 投票決策回來要驗 phaseToken，舊輪慢決策不落進新一輪');
  assert.ok(idx.includes('!state.idiotRevealed[pid]'), 'AI 投票名單排除翻牌白痴');
});
