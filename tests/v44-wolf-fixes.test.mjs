// V44 狼人殺修復測試：連守/連關空一晚解除、熊存活鄰居環、毒藥無效目標不消耗、
// 投影不洩漏開槍者、死者技能旗標、女巫刀口時機、投票結算不卡死。
import test from 'node:test';
import assert from 'node:assert/strict';
import { transition, allActionsSubmitted } from '../dist/server/server/game.js';
import { createInitialState, projectStateFor, clearNightForNewRound } from '../dist/server/server/state.js';
import { ROLE_HANDLERS } from '../dist/server/server/roleHandlers.js';
import { DEFAULT_CONFIG } from '../dist/server/shared/constants.js';

function gameState(roleIds, opts = {}) {
  const s = createInitialState();
  s.config = structuredClone(DEFAULT_CONFIG);
  const counts = new Map();
  for (const r of roleIds) counts.set(r, (counts.get(r) ?? 0) + 1);
  s.config.roles = [...counts].map(([roleId, count]) => ({ roleId, count }));
  s.config.advanceWhenAllReady = opts.advanceWhenAllReady ?? false;
  s.started = true;
  s.phase = 'NIGHT_GUARD';
  s.round = 1;
  s.configDraft = structuredClone(s.config);
  s.seats.forEach((seat, i) => {
    if (i < roleIds.length) {
      seat.playerId = `p${i + 1}`;
      seat.nickname = `玩家${i + 1}`;
      seat.role = roleIds[i];
      seat.alive = true;
      seat.online = true;
      seat.ready = true;
    }
  });
  return s;
}

test('V44-W1 空守/空關一晚解除連守/連關限制', () => {
  const s = gameState(['guard', 'jailer', 'werewolf', 'villager', 'seer']);
  s.nightActions.guardTarget = 'p4';
  s.nightActions.jailTarget = 'p5';
  clearNightForNewRound(s);
  assert.equal(s.nightActions.lastGuardTarget, 'p4');
  assert.equal(s.nightActions.lastJailTarget, 'p5');
  // 空守/空關一晚
  clearNightForNewRound(s);
  assert.equal(s.nightActions.lastGuardTarget, null, '空守後不應永久封鎖');
  assert.equal(s.nightActions.lastJailTarget, null, '空關後不應永久封鎖');
  // 之後可再守同一人
  ROLE_HANDLERS.guard(s, 'p1', 'p4');
  assert.equal(s.nightActions.guardTarget, 'p4');
});

test('V44-W2 熊咆哮以存活鄰居環判定（5 人局邊緣座位）', () => {
  // 熊坐 5 號（最後一位），右鄰環繞到 1 號狼
  const s = gameState(['werewolf', 'villager', 'seer', 'villager', 'bear']);
  s.phase = 'NIGHT_SEER';
  transition(s, { type: 'NIGHT_TIMEOUT' }); // -> DAWN resolveDawn
  const log = s.messages.map((m) => m.text).join('\n');
  assert.match(log, /熊咆哮了/);
});

test('V44-W3 女巫毒藥目標無效不消耗', () => {
  const s = gameState(['witch', 'werewolf', 'villager', 'seer', 'villager']);
  s.phase = 'NIGHT_WITCH';
  transition(s, { type: 'NIGHT_ACTION', actorId: 'p1', role: 'witch', action: 'poison', targetId: 'p1' });
  assert.equal(s.nightActions.witchPoisonUsed, false, '毒自己不應消耗毒藥');
  assert.deepEqual(s.nightActions.poisonedVictims, []);
});

test('V44-W4 開槍者身分只給本人；死者技能旗標關閉；女巫刀口只在自己階段', () => {
  const s = gameState(['hunter', 'knight', 'witch', 'werewolf', 'villager']);
  s.phase = 'HUNTER_SHOOT';
  s.hunterPending = 'p1';
  assert.equal(projectStateFor(s, 'p1').hunterShooterId, 'p1');
  assert.equal(projectStateFor(s, 'p5').hunterShooterId, null, '他人不應看到開槍者身分');
  s.phase = 'DAY_SPEECH';
  s.seats[1].alive = false; // 騎士已死
  assert.equal(projectStateFor(s, 'p2').privateInfo.canDuel, false);
  assert.equal(projectStateFor(s, 'p2').privateInfo.skillAvailable, false);
  s.nightActions.wolfTarget = 'p5';
  s.phase = 'NIGHT_WOLF';
  assert.equal(projectStateFor(s, 'p3').privateInfo.witchVictimTonight, null, '狼人階段女巫不應看到刀口');
  s.phase = 'NIGHT_WITCH';
  assert.equal(projectStateFor(s, 'p3').privateInfo.witchVictimTonight, 'p5');
});

test('V44-W5 投票全員投完必結算（advanceWhenAllReady 關閉也不卡）；白痴不計分母', () => {
  const s = gameState(['idiot', 'werewolf', 'villager', 'seer', 'villager'], { advanceWhenAllReady: false });
  s.phase = 'DAY_VOTE';
  s.idiotRevealed = { p1: true };
  s.votes = { p2: 'p3', p3: 'p2', p4: 'p2', p5: 'p2' };
  assert.equal(allActionsSubmitted(s), true, '白痴不投也應湊滿');
  // 結算後清票
  transition(s, { type: 'VOTE_TIMEOUT' });
  assert.deepEqual(s.votes, {});
});

test('V44-W6 狼美人空提交保留舊魅惑', () => {
  const s = gameState(['wolf_beauty', 'villager', 'seer', 'villager', 'werewolf']);
  s.nightActions.beautyCharmTarget = 'p2';
  ROLE_HANDLERS.wolf_beauty(s, 'p1', null);
  assert.equal(s.nightActions.beautyCharmTarget, 'p2');
});
