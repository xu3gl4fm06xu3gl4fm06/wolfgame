// DG 夜晚階段／角色技能稽核：
// 1) transition 純函式層驗「角色對應夜間步驟」（AI/內部呼叫繞不過夜晚順序）
// 2) NIGHT_TIMEOUT / DAWN_DONE 誤送不跳階段
// 3) 技能進步前已用完者不再列入 nightActors（不卡 advanceWhenAllReady），
//    本步剛送出者仍保留；AI 同步不再做 skip_only 決策
// 4) 丘比特空行動（不連結）算完成；第 2 夜丘比特不可行動
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { transition, allActionsSubmitted } from '../dist/server/server/game.js';
import { createInitialState } from '../dist/server/server/state.js';
import { nightActors } from '../dist/server/server/roleHandlers.js';
import { aiShouldActNow } from '../dist/server/server/ai.js';
import { DEFAULT_CONFIG } from '../dist/server/shared/constants.js';

function gameState(roleIds, phase = 'NIGHT_GUARD') {
  const s = createInitialState();
  s.config = structuredClone(DEFAULT_CONFIG);
  const counts = new Map();
  for (const r of roleIds) counts.set(r, (counts.get(r) ?? 0) + 1);
  s.config.roles = [...counts].map(([roleId, count]) => ({ roleId, count }));
  s.config.advanceWhenAllReady = true;
  s.configDraft = structuredClone(s.config);
  s.started = true;
  s.phase = phase;
  s.round = 1;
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
const night = (s, actorId, role, targetId, action) =>
  transition(s, { type: 'NIGHT_ACTION', actorId, role, targetId, action });

test('DG-1 角色不對應夜間步驟：行動被忽略且不標記已提交，正確步驟仍可行動', () => {
  // 狼在守衛步先刀、守衛在狼人步守人、女巫在守衛步先下毒、預言家在女巫步查驗
  const s = gameState(['werewolf', 'guard', 'witch', 'seer', 'villager'], 'NIGHT_GUARD');
  night(s, 'p1', 'werewolf', 'p5');
  assert.equal(s.nightActions.wolfTarget, null, '狼不可在守衛步刀人');
  assert.equal(s.nightSubmitted.p1, undefined, '錯誤步驟不標記已提交');
  night(s, 'p3', 'witch', 'p5', 'poison');
  assert.deepEqual(s.nightActions.poisonedVictims, [], '女巫不可在刀口未定前下毒');
  assert.equal(s.nightActions.witchPoisonTarget, null, '不得殘留 __PENDING__');
  assert.equal(s.nightSubmitted.p3, undefined);
  s.phase = 'NIGHT_WOLF';
  night(s, 'p2', 'guard', 'p5');
  assert.equal(s.nightActions.guardTarget, null, '守衛不可在狼人步守人');
  night(s, 'p1', 'werewolf', 'p5');
  assert.equal(s.nightActions.wolfTarget, 'p5', '正確步驟狼可刀人');
  s.phase = 'NIGHT_WITCH';
  night(s, 'p4', 'seer', 'p1');
  assert.deepEqual(s.nightActions.seerResults, {}, '預言家不可在女巫步查驗');
  night(s, 'p3', 'witch', 'p5', 'save');
  assert.equal(s.nightActions.witchSaveTarget, 'p5', '正確步驟女巫可救');
  s.phase = 'NIGHT_SEER';
  night(s, 'p4', 'seer', 'p1');
  assert.equal(s.nightActions.seerResults.p4.camp, 'wolf', '正確步驟預言家可查驗');
  // 無夜間行動角色（村民/獵人/幽靈）在任何夜步送出都不算提交、不生效
  const g = gameState(['ghost', 'werewolf', 'villager', 'villager', 'villager'], 'NIGHT_GUARD');
  night(g, 'p1', 'ghost', null);
  assert.equal(g.nightSubmitted.p1, undefined, '幽靈無夜間行動，不標記');
});

test('DG-2 NIGHT_TIMEOUT / DAWN_DONE 誤送不跳階段', () => {
  for (const phase of ['WAITING', 'DAY_SPEECH', 'DAY_VOTE', 'GAME_OVER', 'SMALL_NIGHT']) {
    const s = gameState(['werewolf', 'seer', 'villager', 'villager', 'villager'], phase);
    const token = s.phaseToken;
    transition(s, { type: 'NIGHT_TIMEOUT' });
    assert.equal(s.phase, phase, `${phase} 誤送 NIGHT_TIMEOUT 不得跳階段`);
    assert.equal(s.phaseToken, token);
    transition(s, { type: 'DAWN_DONE' });
    assert.equal(s.phase, phase, `${phase} 誤送 DAWN_DONE 不得跳階段`);
  }
  const dawn = gameState(['werewolf', 'seer', 'villager', 'villager', 'villager'], 'DAWN');
  transition(dawn, { type: 'DAWN_DONE' });
  assert.equal(dawn.phase, 'DAY_SPEECH', 'DAWN 正常推進不受影響');
});

test('DG-3 技能進步前已用完者不卡夜晚；本步剛送出者仍算行動者', () => {
  // 偵探前幾夜用完：只等預言家，預言家送出即可提前推進
  const s = gameState(['seer', 'detective_villager', 'werewolf', 'villager', 'villager'], 'NIGHT_SEER');
  s.round = 2;
  s.detectiveUsed.p2 = true;
  assert.deepEqual(nightActors(s), ['p1'], '用完的偵探不列入行動者');
  assert.equal(aiShouldActNow(s, 'p2'), false, 'AI 偵探用完不再做決策');
  night(s, 'p1', 'seer', 'p3');
  assert.equal(allActionsSubmitted(s), true, '預言家送出後可提前推進，不等偵探');
  // 偵探本步剛查驗：submitted=true 仍列入，actors 不變空
  const fresh = gameState(['detective_villager', 'werewolf', 'villager', 'villager', 'villager'], 'NIGHT_SEER');
  night(fresh, 'p1', 'detective_villager', 'p2');
  assert.deepEqual(nightActors(fresh), ['p1'], '剛送出的偵探仍算行動者');
  assert.equal(allActionsSubmitted(fresh), true);
  // 雙丘比特：情侶已連結後第二名不卡守衛步
  const cupids = gameState(['cupid', 'cupid', 'guard', 'werewolf', 'villager'], 'NIGHT_GUARD');
  transition(cupids, { type: 'CUPID_LINK', actorId: 'p1', firstId: 'p4', secondId: 'p5' });
  cupids.nightSubmitted.p1 = true; // entry 層標記
  assert.deepEqual(nightActors(cupids).sort(), ['p1', 'p3'], '第二名丘比特不列入');
  assert.equal(aiShouldActNow(cupids, 'p2'), false);
  night(cupids, 'p3', 'guard', 'p5');
  assert.equal(allActionsSubmitted(cupids), true, '守衛送出後可推進，不等第二名丘比特');
  // 女巫兩瓶皆用完：不列入；只用完一瓶仍列入
  const witch = gameState(['witch', 'werewolf', 'villager', 'villager', 'villager'], 'NIGHT_WITCH');
  witch.nightActions.witchSaveUsed = true;
  assert.deepEqual(nightActors(witch), ['p1'], '還剩毒藥仍是行動者');
  witch.nightActions.witchPoisonUsed = true;
  assert.deepEqual(nightActors(witch), [], '兩瓶皆用完不列入（engine 快轉）');
  assert.equal(aiShouldActNow(witch, 'p1'), false);
});

test('DG-4 丘比特不連結＝空行動算完成；第 2 夜不可行動', () => {
  const s = gameState(['cupid', 'guard', 'werewolf', 'villager', 'villager'], 'NIGHT_GUARD');
  night(s, 'p1', 'cupid', null);
  assert.equal(s.lovers, null, '不連結不產生情侶');
  assert.equal(s.nightSubmitted.p1, true, '空行動算完成，不卡守衛步');
  night(s, 'p2', 'guard', 'p5');
  assert.equal(allActionsSubmitted(s), true);
  const later = gameState(['cupid', 'werewolf', 'villager', 'villager', 'villager'], 'NIGHT_GUARD');
  later.round = 2;
  night(later, 'p1', 'cupid', null);
  assert.equal(later.nightSubmitted.p1, undefined, '第 2 夜丘比特不可行動');
  assert.equal(nightActors(later).includes('p1'), false);
});

test('DG-5 夜晚面板：自己按鈕停用、丘比特有不連結按鈕（原始碼檢查）', () => {
  const src = readFileSync(new URL('../src/components/NightPanel.tsx', import.meta.url), 'utf8');
  assert.ok(src.includes('pid === self.playerId'), '自己目標停用');
  assert.ok(src.includes('不連結情侶'), '丘比特不連結按鈕存在');
  const manual = readFileSync(new URL('../src/content/manual.md', import.meta.url), 'utf8');
  assert.ok(!manual.includes('沒有「不連結」按鈕'), '說明書不得再寫沒有不連結按鈕');
  assert.ok(!manual.includes('該步可能等滿 30 秒'), '說明書不得再寫偵探用掉會等滿');
});
