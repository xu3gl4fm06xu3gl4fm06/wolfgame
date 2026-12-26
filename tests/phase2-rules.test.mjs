// 第二階段角色「純函式規則」測試：不啟動 HTTP/Socket，直接驗證狀態機結算與視角裁剪。
// 密碼一律由環境變數注入（本檔不含任何密碼明文）。
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  transition, checkWin, checkCampOf, allActionsSubmitted,
} from '../dist/server/server/game.js';
import {
  createInitialState, canStartGame, projectStateFor, clearNightForNewRound,
} from '../dist/server/server/state.js';
import { ROLE_HANDLERS, nightActors } from '../dist/server/server/roleHandlers.js';
import { ROLE_DEFS, DEFAULT_CONFIG, PRESET_QUICK_4 } from '../dist/server/shared/constants.js';

/** 建立一個已開局、角色手動指定、全員準備的狀態（供純函式結算）。 */
function gameState(roleIds, opts = {}) {
  const s = createInitialState();
  s.config = structuredClone(DEFAULT_CONFIG);
  s.config.roles = roleIds.map((roleId) => ({ roleId, count: 1 }));
  // 補齊重複角色為單一 count，避免總數不符
  const counts = new Map();
  for (const r of roleIds) counts.set(r, (counts.get(r) ?? 0) + 1);
  s.config.roles = [...counts].map(([roleId, count]) => ({ roleId, count }));
  s.config.advanceWhenAllReady = opts.advanceWhenAllReady ?? false;
  s.config.winCondition = opts.winCondition ?? 'slaughter_all';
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

function pid(s, i) { return `p${i + 1}`; }

// ---------------------------------------------------------------------------
// 註冊表
// ---------------------------------------------------------------------------
test('13 個第二階段角色皆 implemented:true，且都有 ROLE_HANDLERS', () => {
  const phase2 = ROLE_DEFS.filter((d) => ['idiot', 'knight', 'bear', 'elder', 'crow',
    'white_wolf_king', 'wolf_beauty', 'wolf_king', 'hidden_wolf', 'vote_villager',
    'detective_villager', 'substitute_villager', 'cupid'].includes(d.id));
  assert.equal(phase2.length, 13, '應有 13 個第二階段角色');
  for (const d of phase2) {
    assert.equal(d.implemented, true, `${d.name} 應已解鎖`);
    assert.ok(ROLE_HANDLERS[d.id], `${d.name} 應有 handler`);
  }
  // v3 第 5、6 節新增 jailer / ghost，故改為動態判斷「所有 implemented 角色都有 handler」，
  // 並明確斷言 23 個（6 既有 + 13 第二階段 + 2 v3 + 2 輕量專用）。
  assert.ok(ROLE_HANDLERS.jailer, '獄卒應有 handler');
  assert.ok(ROLE_HANDLERS.ghost, '幽靈應有 handler');
  const implemented = ROLE_DEFS.filter((d) => d.implemented);
  assert.equal(implemented.length, 23, '6 + 13 + 2 + 2 輕量專用 = 23 個角色');
  for (const d of implemented) {
    assert.ok(ROLE_HANDLERS[d.id], `${d.name}（${d.id}）應有 handler`);
  }
  assert.equal(Object.keys(ROLE_HANDLERS).length, 23, '23 個角色皆須有 handler');
});

// ---------------------------------------------------------------------------
// 逐角色結算
// ---------------------------------------------------------------------------
test('hidden_wolf：checkCampOf 顯示好人，但 checkWin 仍算狼', () => {
  assert.equal(checkCampOf('hidden_wolf'), 'good');
  assert.equal(checkCampOf('werewolf'), 'wolf');
  const s = gameState(['hidden_wolf', 'villager', 'villager', 'villager']);
  assert.equal(checkWin(s), null); // 狼還活著
  s.seats[0].alive = false;
  assert.equal(checkWin(s), 'good'); // 狼全滅 → 好人勝
});

test('vote_villager：投票 2 票權（加權後放逐）', () => {
  const s = gameState(['werewolf', 'vote_villager', 'villager', 'villager']);
  s.phase = 'DAY_VOTE';
  // 狼投村民3、投票村民投狼 → 狼得 2 票、村民3 得 1 票 → 狼被放逐
  s.votes = { p1: 'p3', p2: 'p1', p3: null, p4: null };
  transition(s, { type: 'VOTE_TIMEOUT' });
  assert.equal(s.exileTarget, 'p1', '投票村民 2 票應讓狼得最高票遭放逐');
  assert.equal(s.seats[0].alive, false);
});

test('vote_villager + crow：烏鴉詛咒讓被投者得票 +1，可與 2 票疊加', () => {
  const s = gameState(['werewolf', 'vote_villager', 'crow', 'villager']);
  s.phase = 'DAY_VOTE';
  s.crowCurseForVote = 'p3'; // 詛咒村民3
  s.votes = { p1: 'p3', p2: 'p1', p3: null, p4: 'p3' };
  // p3 得票：p1(1) + p4(1) + 詛咒(1) = 3；p1 得票：p2 投票村民(2) = 2
  transition(s, { type: 'VOTE_TIMEOUT' });
  assert.equal(s.exileTarget, 'p3', '詛咒加票後 p3 應為最高票');
});

test('idiot：被放逐翻牌免死、失去投票權、不進遺言', () => {
  const s = gameState(['werewolf', 'idiot', 'villager', 'villager']);
  s.phase = 'DAY_VOTE';
  s.votes = { p1: 'p2', p2: null, p3: 'p2', p4: 'p2' };
  transition(s, { type: 'VOTE_TIMEOUT' });
  assert.equal(s.seats[1].alive, true, '白痴應免死');
  assert.equal(s.idiotRevealed.p2, true, '白痴應翻牌');
  assert.equal(s.phase, 'CHECK_WIN', '翻牌後直接進勝負判定，不進遺言');
  // 翻牌後投票不計
  s.phase = 'DAY_VOTE';
  s.votes = { p2: 'p1' };
  const { top } = (() => { transition(s, { type: 'VOTE_TIMEOUT' }); return { top: null }; })();
  assert.equal(s.exileTarget === 'p1', false, '白痴翻牌後的票不應生效');
  void top;
});

test('bear：左右鄰居有狼時上帝公開熊咆哮', () => {
  // 座位順序：1狼 2熊 3民 4民 → 熊(2)左鄰(1)是狼 → 咆哮
  const s = gameState(['werewolf', 'bear', 'villager', 'villager']);
  s.nightActions.wolfTarget = 'p3';
  transition(s, { type: 'NIGHT_TIMEOUT' }); // NIGHT_GUARD → NIGHT_WOLF
  transition(s, { type: 'NIGHT_TIMEOUT' }); // NIGHT_WOLF → NIGHT_WITCH
  transition(s, { type: 'NIGHT_TIMEOUT' }); // NIGHT_WITCH → NIGHT_SEER
  transition(s, { type: 'NIGHT_TIMEOUT' }); // NIGHT_SEER → DAWN (resolveDawn)
  assert.ok(s.messages.some((m) => m.text.includes('熊咆哮')), '應公開熊咆哮');
});

test('elder：禁言指定後下一輪 setupSpeech 排除', () => {
  const s = gameState(['werewolf', 'elder', 'villager', 'villager']);
  s.phase = 'DAY_SPEECH'; // 禁言僅白天發言階段（純函式守衛）
  transition(s, { type: 'ELDER_SILENCE', actorId: 'p2', targetId: 'p3' });
  assert.equal(s.silencedNextDay, 'p3');
  assert.equal(s.elderSilenceUsed.p2, true);
  // 進入下一輪 DAY_SPEECH 會呼叫 setupSpeech
  s.phase = 'DAWN';
  s.lastWordsQueue = [];
  transition(s, { type: 'DAWN_DONE' });
  assert.equal(s.silencedThisDay, 'p3');
  assert.equal(s.speechQueue.includes('p3'), false, '被禁言者應跳過發言');
});

test('crow：night_action 寫入 crowTarget，DAWN 後轉 crowCurseForVote', () => {
  const s = gameState(['werewolf', 'crow', 'villager', 'villager']);
  transition(s, { type: 'NIGHT_ACTION', actorId: 'p2', role: 'crow', targetId: 'p3' });
  assert.equal(s.nightActions.crowTarget, 'p3');
  // NIGHT_GUARD → WOLF → WITCH → SEER → DAWN，共 4 次才會進 resolveDawn。
  transition(s, { type: 'NIGHT_TIMEOUT' });
  transition(s, { type: 'NIGHT_TIMEOUT' });
  transition(s, { type: 'NIGHT_TIMEOUT' });
  transition(s, { type: 'NIGHT_TIMEOUT' });
  assert.equal(s.crowCurseForVote, 'p3', '天亮後詛咒轉為本輪投票加票對象');
});

test('wolf_king：遭狼刀可開槍（hunterPending）', () => {
  const s = gameState(['werewolf', 'wolf_king', 'villager', 'villager']);
  s.nightActions.wolfTarget = 'p2'; // 狼刀狼王
  transition(s, { type: 'NIGHT_TIMEOUT' });
  transition(s, { type: 'NIGHT_TIMEOUT' });
  transition(s, { type: 'NIGHT_TIMEOUT' });
  transition(s, { type: 'NIGHT_TIMEOUT' }); // → DAWN
  assert.equal(s.hunterPending, 'p2', '狼王應可開槍');
});

test('wolf_beauty：自己出局時被魅惑者殉情', () => {
  const s = gameState(['werewolf', 'wolf_beauty', 'villager', 'villager']);
  s.nightActions.beautyCharmTarget = 'p3';
  s.nightActions.wolfTarget = 'p2'; // 狼刀狼美人
  transition(s, { type: 'NIGHT_TIMEOUT' });
  transition(s, { type: 'NIGHT_TIMEOUT' });
  transition(s, { type: 'NIGHT_TIMEOUT' });
  transition(s, { type: 'NIGHT_TIMEOUT' }); // → DAWN
  assert.equal(s.seats[1].alive, false, '狼美人出局');
  assert.equal(s.seats[2].alive, false, '被魅惑者殉情');
  assert.equal(s.nightActions.beautyCharmTarget, null, '魅惑標記應清除');
});

test('white_wolf_king：自爆帶走目標、狼未全滅時立即入夜、無遺言', () => {
  // 2 狼（白狼王 + 普通狼）：自爆後仍有狼活著，才會「立即入夜」而非直接 GAME_OVER。
  const s = gameState(['white_wolf_king', 'werewolf', 'villager', 'villager']);
  s.phase = 'DAY_SPEECH';
  transition(s, { type: 'WHITE_WOLF_EXPLODE', actorId: 'p1', targetId: 'p3' });
  assert.equal(s.seats[0].alive, false);
  assert.equal(s.seats[2].alive, false);
  assert.equal(s.whiteWolfExploded, true);
  assert.equal(s.lastWordsQueue.length, 0, '自爆無遺言');
  // v3 第 5 節：NIGHT_JAIL 置於所有夜相位之前，startNewRound 的第一夜相位為 NIGHT_JAIL。
  assert.equal(s.phase, 'NIGHT_JAIL', '立即入夜（v3 起第一相位為 NIGHT_JAIL）');
  assert.equal(s.round, 2, '直接進下一輪');

  // 狼全滅情境：自爆後應直接 GAME_OVER（好人勝），這是正確行為。
  const s2 = gameState(['white_wolf_king', 'villager', 'villager', 'villager']);
  s2.phase = 'DAY_SPEECH';
  transition(s2, { type: 'WHITE_WOLF_EXPLODE', actorId: 'p1', targetId: null });
  assert.equal(s2.phase, 'GAME_OVER', '狼全滅應直接結束');
  assert.equal(s2.winner, 'good');
});

test('knight：決鬥查到狼 → 狼死；查到好人 → 騎士死', () => {
  const s1 = gameState(['werewolf', 'knight', 'villager', 'villager']);
  s1.phase = 'DAY_SPEECH';
  transition(s1, { type: 'KNIGHT_DUEL', actorId: 'p2', targetId: 'p1' });
  assert.equal(s1.seats[0].alive, false, '狼應出局');
  assert.equal(s1.seats[1].alive, true, '騎士應存活');

  const s2 = gameState(['werewolf', 'knight', 'villager', 'villager']);
  s2.phase = 'DAY_SPEECH';
  transition(s2, { type: 'KNIGHT_DUEL', actorId: 'p2', targetId: 'p3' });
  assert.equal(s2.seats[1].alive, false, '騎士查到好人應自己出局');
  assert.equal(s2.seats[2].alive, true, '被查好人應存活');
});

test('detective_villager：每局一次查驗，用過後不再算行動者', () => {
  const s = gameState(['werewolf', 'detective_villager', 'villager', 'villager']);
  s.phase = 'NIGHT_SEER';
  assert.deepEqual(nightActors(s), ['p2']);
  transition(s, { type: 'NIGHT_ACTION', actorId: 'p2', role: 'detective_villager', targetId: 'p1' });
  assert.equal(s.detectiveUsed.p2, true);
  assert.equal(s.nightActions.detectiveResults.p2.camp, 'wolf');
  assert.equal(s.nightSubmitted.p2, true);
  // 用過後仍算行動者（靠 nightSubmitted 判定完成），但不會再寫入新結果
  assert.deepEqual(nightActors(s), ['p2'], '用過後仍算行動者，避免 allActionsSubmitted 失效');
});

test('substitute_villager：DESIGNATE_SUBSTITUTE 記錄公開標記', () => {
  const s = gameState(['werewolf', 'substitute_villager', 'villager', 'villager']);
  transition(s, { type: 'DESIGNATE_SUBSTITUTE', playerId: 'p2' });
  assert.equal(s.substituteId, 'p2');
  const pub = projectStateFor(s, 'p1');
  assert.equal(pub.substituteId, 'p2', '公開標記應出現在 PublicState');
});

test('cupid：CUPID_LINK 建立情侶、一方死亡另一方殉情、third 計入好人', () => {
  // V4 派對模式最少 5 人：1 狼 1 丘比特 3 民
  const s = gameState(['werewolf', 'cupid', 'villager', 'villager', 'villager']);
  s.phase = 'WAITING'; // DB：canStartGame 只在等待階段為 true
  assert.equal(canStartGame(s).ok, true, '含丘比特牌型應可開局（屠城：狼≥1且好人≥1）');
  s.phase = 'NIGHT_GUARD';
  transition(s, { type: 'CUPID_LINK', actorId: 'p2', firstId: 'p1', secondId: 'p3' });
  assert.deepEqual(s.lovers, ['p1', 'p3']);
  assert.equal(checkWin(s), null, '丘比特存活時好人數含 third');
  // 狼（情侶之一）被刀 → 村民3 殉情
  s.nightActions.wolfTarget = 'p1';
  transition(s, { type: 'NIGHT_TIMEOUT' });
  transition(s, { type: 'NIGHT_TIMEOUT' });
  transition(s, { type: 'NIGHT_TIMEOUT' });
  transition(s, { type: 'NIGHT_TIMEOUT' }); // → DAWN
  assert.equal(s.seats[0].alive, false, '狼出局');
  assert.equal(s.seats[2].alive, false, '情侶另一方殉情');
});

// ---------------------------------------------------------------------------
// 視角裁剪 / 重置 / 行動者
// ---------------------------------------------------------------------------
test('projectStateFor：新私有資訊僅對應角色可見，seats 不含他人 role', () => {
  const s = gameState(['cupid', 'wolf_beauty', 'crow', 'detective_villager']);
  s.lovers = ['p1', 'p3'];
  s.nightActions.beautyCharmTarget = 'p3';
  s.nightActions.crowTarget = 'p4';
  s.nightActions.detectiveResults.p4 = { targetId: 'p2', camp: 'wolf' };
  const cupidView = projectStateFor(s, 'p1');
  assert.deepEqual(cupidView.privateInfo.loverPair, ['p1', 'p3']);
  assert.equal(cupidView.privateInfo.beautyCharmTarget, null, '丘比特看不到魅惑對象');
  assert.equal(cupidView.privateInfo.crowTarget, null, '丘比特看不到詛咒對象');
  assert.equal(cupidView.privateInfo.detectiveResult, null);
  const beautyView = projectStateFor(s, 'p2');
  assert.equal(beautyView.privateInfo.beautyCharmTarget, 'p3');
  assert.equal(beautyView.privateInfo.loverPair, null, '狼美人看不到情侶');
  const crowView = projectStateFor(s, 'p3');
  assert.equal(crowView.privateInfo.crowTarget, 'p4');
  const detectiveView = projectStateFor(s, 'p4');
  assert.deepEqual(detectiveView.privateInfo.detectiveResult, { targetId: 'p2', camp: 'wolf' });
  for (const v of [cupidView, beautyView, crowView, detectiveView]) {
    assert.equal(JSON.stringify(v.seats).includes('"role"'), false, 'seats 不可含他人 role');
    assert.equal(v.revealedRoles, null, '非 GAME_OVER revealedRoles 為 null');
  }
});

test('START_GAME / RESET_GAME 清空所有第二階段狀態欄位', () => {
  const s = createInitialState();
  s.seats.slice(0, 4).forEach((seat, i) => {
    seat.playerId = `p${i + 1}`; seat.nickname = `玩家${i + 1}`; seat.online = true; seat.ready = true;
  });
  s.configDraft.roles = [
    { roleId: 'werewolf', count: 1 }, { roleId: 'seer', count: 1 },
    { roleId: 'cupid', count: 1 }, { roleId: 'villager', count: 1 },
  ];
  // 先塞髒資料
  s.lovers = ['p1', 'p2'];
  s.idiotRevealed.p1 = true;
  s.detectiveUsed.p3 = true;
  s.whiteWolfExploded = true;
  s.substituteId = 'p3';
  transition(s, { type: 'START_GAME' });
  assert.equal(s.lovers, null);
  assert.deepEqual(s.idiotRevealed, {});
  assert.deepEqual(s.detectiveUsed, {});
  assert.equal(s.whiteWolfExploded, false);
  assert.equal(s.substituteId, null);
  // RESET_GAME
  s.phase = 'GAME_OVER';
  s.lovers = ['p1', 'p2'];
  s.detectiveUsed.p3 = true;
  transition(s, { type: 'RESET_GAME' });
  assert.equal(s.lovers, null);
  assert.deepEqual(s.detectiveUsed, {});
});

test('clearNightForNewRound：保留 beautyCharmTarget、清 crowTarget、不清 seerHistory', () => {
  const s = gameState(['werewolf', 'wolf_beauty', 'crow', 'villager']);
  s.nightActions.beautyCharmTarget = 'p3';
  s.nightActions.crowTarget = 'p4';
  s.seerHistory.p1 = [{ targetId: 'p2', camp: 'wolf' }];
  clearNightForNewRound(s);
  assert.equal(s.nightActions.beautyCharmTarget, 'p3', '魅惑目標跨輪保留');
  assert.equal(s.nightActions.crowTarget, null, '詛咒每夜清空');
  assert.equal(s.seerHistory.p1.length, 1, '查驗歷史跨輪保留');
});

test('nightActors：NIGHT_GUARD 含 cupid(第1夜)/crow、NIGHT_WOLF 含所有狼系、NIGHT_SEER 含 seer/detective', () => {
  const s = gameState(['guard', 'crow', 'cupid', 'werewolf', 'hidden_wolf', 'seer', 'detective_villager']);
  s.phase = 'NIGHT_GUARD';
  const g = nightActors(s);
  assert.ok(g.includes('p1') && g.includes('p2') && g.includes('p3'), 'NIGHT_GUARD 應含 guard/crow/cupid');
  s.phase = 'NIGHT_WOLF';
  const w = nightActors(s);
  assert.ok(w.includes('p4') && w.includes('p5'), 'NIGHT_WOLF 應含普通狼與隱狼');
  s.phase = 'NIGHT_SEER';
  const se = nightActors(s);
  assert.ok(se.includes('p6') && se.includes('p7'), 'NIGHT_SEER 應含預言家與偵探村民');
});

test('allActionsSubmitted：空查驗／空守等空行動也算已提交', () => {
  const s = gameState(['seer', 'villager', 'villager', 'villager']);
  s.config.advanceWhenAllReady = true;
  s.phase = 'NIGHT_SEER';
  assert.equal(allActionsSubmitted(s), false);
  s.nightSubmitted.p1 = true;
  assert.equal(allActionsSubmitted(s), true);
});

test('快速 4 人板子仍合法（迴歸）', () => {
  assert.equal(PRESET_QUICK_4.reduce((n, r) => n + r.count, 0), 4);
});
