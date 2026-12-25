// V50 規則完整性稽核：對照說明書（src/content/manual.md）逐角色邊界案例。
// 分兩類：(A) 真 bug 修復後應符合說明書；(B) 現行行為記錄（與說明書衝突或
// 說明書未定義者標「現行／待裁示」，只鎖定現況供裁示，不代表認可）。
import test from 'node:test';
import assert from 'node:assert/strict';
import { transition, checkWin, allActionsSubmitted } from '../dist/server/server/game.js';
import { createInitialState, canStartGame, clearNightForNewRound } from '../dist/server/server/state.js';
import { DEFAULT_CONFIG } from '../dist/server/shared/constants.js';

function gameState(roleIds, phase = 'NIGHT_GUARD') {
  const s = createInitialState();
  s.config = structuredClone(DEFAULT_CONFIG);
  const counts = new Map();
  for (const r of roleIds) counts.set(r, (counts.get(r) ?? 0) + 1);
  s.config.roles = [...counts].map(([roleId, count]) => ({ roleId, count }));
  s.config.advanceWhenAllReady = false;
  s.started = true;
  s.phase = phase;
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
const alive = (s, i) => s.seats[i].alive;
function dawn(s) { s.phase = 'NIGHT_SEER'; transition(s, { type: 'NIGHT_TIMEOUT' }); }
function night(s, actorId, role, targetId, action) {
  transition(s, { type: 'NIGHT_ACTION', actorId, role, targetId, action });
}

// ---------------------------------------------------------------------------
// A. 真 bug 修復
// ---------------------------------------------------------------------------
test('A1 狼美人魅惑＝狼隊最終刀口，不是她自己的票（說明書：不能刀 A 魅惑 B）', () => {
  const s = gameState(['wolf_beauty', 'werewolf', 'werewolf', 'villager', 'villager'], 'NIGHT_WOLF');
  night(s, 'p1', 'wolf_beauty', 'p4'); // 美人投 p4
  night(s, 'p2', 'werewolf', 'p5');
  night(s, 'p3', 'werewolf', 'p5'); // 多數刀 p5
  assert.equal(s.nightActions.wolfTarget, 'p5');
  assert.equal(s.nightActions.beautyCharmTarget, 'p5', '魅惑應跟隨最終刀口 p5');
  // 美人棄票：保留舊魅惑（V44 現行），不被隊友刀口改寫
  const s2 = gameState(['wolf_beauty', 'werewolf', 'villager', 'villager', 'villager'], 'NIGHT_WOLF');
  s2.nightActions.beautyCharmTarget = 'p3';
  night(s2, 'p1', 'wolf_beauty', null);
  night(s2, 'p2', 'werewolf', 'p4');
  assert.equal(s2.nightActions.beautyCharmTarget, 'p3', '棄票保留舊魅惑');
  // 美人被關押：技能忽略，隊友刀口不得改寫魅惑
  const s3 = gameState(['wolf_beauty', 'werewolf', 'villager', 'villager', 'villager'], 'NIGHT_WOLF');
  s3.nightActions.beautyCharmTarget = 'p3';
  s3.nightActions.jailTarget = 'p1';
  night(s3, 'p1', 'wolf_beauty', 'p4');
  night(s3, 'p2', 'werewolf', 'p4');
  assert.equal(s3.nightActions.beautyCharmTarget, 'p3', '被關押時魅惑不更新');
});

test('A2 白狼王自爆：情侶／魅惑殉情照常連鎖（說明書無自爆例外）', () => {
  // 自爆者是情侶之一 → 另一半殉情；目標是狼美人 → 被魅惑者殉情
  const s = gameState(
    ['white_wolf_king', 'werewolf', 'wolf_beauty', 'villager', 'villager', 'villager'], 'DAY_SPEECH');
  s.lovers = ['p1', 'p5'];
  s.nightActions.beautyCharmTarget = 'p6';
  transition(s, { type: 'WHITE_WOLF_EXPLODE', actorId: 'p1', targetId: 'p3' });
  assert.equal(alive(s, 0), false);
  assert.equal(alive(s, 4), false, '自爆者的情侶應殉情');
  assert.equal(alive(s, 2), false, '被帶走的狼美人出局');
  assert.equal(alive(s, 5), false, '狼美人出局，被魅惑者應殉情');
  assert.equal(s.hunterPending, null, '自爆連鎖不產生開槍');
  assert.deepEqual(s.lastWordsQueue, [], '自爆無遺言');
});

test('A3 獵人不可在遺言階段提前開槍（須等 HUNTER_SHOOT）', () => {
  const s = gameState(['hunter', 'werewolf', 'villager', 'villager', 'villager'], 'LAST_WORDS');
  s.hunterPending = 'p1';
  s.lastWordsQueue = ['p1'];
  transition(s, { type: 'HUNTER_SHOOT', shooterId: 'p1', targetId: 'p2' });
  assert.equal(alive(s, 1), true, '提前開槍應被忽略');
  assert.equal(s.hunterPending, 'p1', '開槍機會保留');
  assert.equal(s.phase, 'LAST_WORDS');
  transition(s, { type: 'HUNTER_TIMEOUT' });
  assert.equal(s.hunterPending, 'p1', '提前逾時事件應被忽略');
  // 正常階段可開槍
  s.phase = 'HUNTER_SHOOT';
  transition(s, { type: 'HUNTER_SHOOT', shooterId: 'p1', targetId: 'p2' });
  assert.equal(alive(s, 1), false);
});

test('A4 投票送出後鎖定：不可改票（DAY_VOTE 與 PK 皆然）', () => {
  const s = gameState(['werewolf', 'villager', 'villager', 'villager', 'villager'], 'DAY_VOTE');
  transition(s, { type: 'VOTE', voterId: 'p2', targetId: 'p1' });
  transition(s, { type: 'VOTE', voterId: 'p2', targetId: 'p3' });
  assert.equal(s.votes.p2, 'p1', '改票應被忽略');
  transition(s, { type: 'VOTE', voterId: 'p3', targetId: null }); // 棄票也算送出
  transition(s, { type: 'VOTE', voterId: 'p3', targetId: 'p1' });
  assert.equal(s.votes.p3, null, '棄票後不可改投');
  const pk = gameState(['werewolf', 'villager', 'villager', 'villager', 'villager'], 'EXILE_PK');
  pk.pkCandidates = ['p1', 'p3'];
  transition(pk, { type: 'PK_VOTE', voterId: 'p2', targetId: 'p1' });
  transition(pk, { type: 'PK_VOTE', voterId: 'p2', targetId: 'p3' });
  assert.equal(pk.votes.p2, 'p1', 'PK 改票應被忽略');
});

test('A5 白天技能純函式守衛：角色／階段／一次性／自傷目標', () => {
  // 村民冒充騎士決鬥
  const s = gameState(['villager', 'werewolf', 'villager', 'villager', 'villager'], 'DAY_SPEECH');
  transition(s, { type: 'KNIGHT_DUEL', actorId: 'p1', targetId: 'p2' });
  assert.equal(alive(s, 1), true, '非騎士不可決鬥');
  assert.equal(s.phase, 'DAY_SPEECH');
  // 騎士在投票階段決鬥
  const s2 = gameState(['knight', 'werewolf', 'villager', 'villager', 'villager'], 'DAY_VOTE');
  transition(s2, { type: 'KNIGHT_DUEL', actorId: 'p1', targetId: 'p2' });
  assert.equal(alive(s2, 1), true, '投票階段不可決鬥');
  assert.equal(s2.knightDuelUsed.p1, undefined, '不消耗次數');
  // 騎士決鬥自己
  const s3 = gameState(['knight', 'werewolf', 'villager', 'villager', 'villager'], 'DAY_SPEECH');
  transition(s3, { type: 'KNIGHT_DUEL', actorId: 'p1', targetId: 'p1' });
  assert.equal(alive(s3, 0), true, '不可決鬥自己');
  // 長老二次禁言／冒充
  const s4 = gameState(['elder', 'werewolf', 'villager', 'villager', 'villager'], 'DAY_SPEECH');
  transition(s4, { type: 'ELDER_SILENCE', actorId: 'p1', targetId: 'p3' });
  transition(s4, { type: 'ELDER_SILENCE', actorId: 'p1', targetId: 'p4' });
  assert.equal(s4.silencedNextDay, 'p3', '禁言每局一次，第二次忽略');
  transition(s4, { type: 'ELDER_SILENCE', actorId: 'p2', targetId: 'p4' });
  assert.equal(s4.silencedNextDay, 'p3', '非長老不可禁言');
  // 非白狼王自爆／PK 階段自爆／自爆帶自己
  const s5 = gameState(['werewolf', 'villager', 'villager', 'villager', 'villager'], 'DAY_SPEECH');
  transition(s5, { type: 'WHITE_WOLF_EXPLODE', actorId: 'p1', targetId: 'p2' });
  assert.equal(alive(s5, 0), true, '普通狼不可自爆');
  const s6 = gameState(['white_wolf_king', 'werewolf', 'villager', 'villager', 'villager'], 'EXILE_PK');
  transition(s6, { type: 'WHITE_WOLF_EXPLODE', actorId: 'p1', targetId: 'p3' });
  assert.equal(alive(s6, 0), true, 'PK 階段不可自爆（說明書：發言或投票階段）');
  const s7 = gameState(['white_wolf_king', 'werewolf', 'villager', 'villager', 'villager'], 'DAY_SPEECH');
  transition(s7, { type: 'WHITE_WOLF_EXPLODE', actorId: 'p1', targetId: 'p1' });
  assert.equal(alive(s7, 0), true, '自爆目標不可為自己，整事件忽略');
  // 丘比特：第 2 夜重連／冒充／已連後重連
  const s8 = gameState(['cupid', 'werewolf', 'villager', 'villager', 'villager'], 'NIGHT_GUARD');
  s8.round = 2;
  transition(s8, { type: 'CUPID_LINK', actorId: 'p1', firstId: 'p2', secondId: 'p3' });
  assert.equal(s8.lovers, null, '丘比特僅第 1 夜');
  const s9 = gameState(['cupid', 'werewolf', 'villager', 'villager', 'villager'], 'NIGHT_GUARD');
  transition(s9, { type: 'CUPID_LINK', actorId: 'p2', firstId: 'p3', secondId: 'p4' });
  assert.equal(s9.lovers, null, '非丘比特不可牽情侶');
  transition(s9, { type: 'CUPID_LINK', actorId: 'p1', firstId: 'p1', secondId: 'p3' });
  assert.deepEqual(s9.lovers, ['p1', 'p3'], '丘比特可把自己連成情侶');
  transition(s9, { type: 'CUPID_LINK', actorId: 'p1', firstId: 'p4', secondId: 'p5' });
  assert.deepEqual(s9.lovers, ['p1', 'p3'], '情侶不可重連覆蓋');
});

test('A6 開局配置上限伺服器把關：神職／丘比特每種 ≤2、不可重複條目', () => {
  function lobby(roles, n) {
    const s = createInitialState();
    s.seats.slice(0, n).forEach((seat, i) => {
      seat.playerId = `p${i + 1}`; seat.nickname = `玩家${i + 1}`;
      seat.online = true; seat.ready = true;
    });
    s.configDraft.roles = roles;
    return s;
  }
  const threeSeers = lobby(
    [{ roleId: 'werewolf', count: 1 }, { roleId: 'seer', count: 3 }, { roleId: 'villager', count: 1 }], 5);
  assert.equal(canStartGame(threeSeers).ok, false, '預言家 3 張超過上限 2');
  const dup = lobby(
    [{ roleId: 'werewolf', count: 1 }, { roleId: 'werewolf', count: 1 }, { roleId: 'villager', count: 3 }], 5);
  assert.equal(canStartGame(dup).ok, false, '重複角色條目不合法');
  const ok = lobby(
    [{ roleId: 'werewolf', count: 1 }, { roleId: 'seer', count: 2 }, { roleId: 'villager', count: 2 }], 5);
  assert.equal(canStartGame(ok).ok, true, '雙預言家合法（歡樂板）');
});

// ---------------------------------------------------------------------------
// B. 現行行為記錄（待裁示／說明書未定義）
// ---------------------------------------------------------------------------
test('B1 現行／待裁示：熊以「存活鄰居環」判定（說明書寫相鄰座位、死者空位不外找）', () => {
  // 熊 5 號、狼 1 號：存活環繞 → 咆哮（V44 刻意設計）
  const s = gameState(['werewolf', 'villager', 'seer', 'villager', 'bear']);
  dawn(s);
  assert.ok(s.messages.some((m) => m.text.includes('熊咆哮了')));
  // 熊 3 號、左鄰 2 號已死、狼在 1 號：存活環往外找到狼 → 咆哮
  const s2 = gameState(['werewolf', 'villager', 'bear', 'villager', 'villager']);
  s2.seats[1].alive = false;
  dawn(s2);
  assert.ok(s2.messages.some((m) => m.text.includes('熊咆哮了')), '現行：死鄰居會往外找');
  // 雙熊：只公告一次（以第一隻存活熊判定）
  const s3 = gameState(['bear', 'villager', 'villager', 'bear', 'werewolf']);
  dawn(s3);
  const bearLines = s3.messages.filter((m) => m.text.includes('熊咆哮') || m.text.includes('熊沒有'));
  assert.equal(bearLines.length, 1, '現行：雙熊只公告一句');
});

test('B2 現行／待裁示：守衛／獄卒連選同一人，空一晚後第三晚可再選（說明書寫一直選一直無效）', () => {
  const s = gameState(['guard', 'werewolf', 'villager', 'villager', 'villager'], 'NIGHT_GUARD');
  night(s, 'p1', 'guard', 'p3');
  assert.equal(s.nightActions.guardTarget, 'p3');
  clearNightForNewRound(s); s.nightSubmitted = {};
  night(s, 'p1', 'guard', 'p3');
  assert.equal(s.nightActions.guardTarget, null, '連守視為空守');
  clearNightForNewRound(s); s.nightSubmitted = {};
  night(s, 'p1', 'guard', 'p3');
  assert.equal(s.nightActions.guardTarget, 'p3', '現行：空守一晚解除限制');
});

test('B3 勝負邊界：1狼1民不判、1狼1神判狼勝、1狼1丘比特／投票村民不判', () => {
  const mk = (roles) => {
    const s = gameState(roles, 'DAY_VOTE');
    s.seats.forEach((seat, i) => { if (i >= 2) seat.alive = false; });
    return s;
  };
  assert.equal(checkWin(mk(['werewolf', 'villager', 'villager'])), null, '1狼1民照常進行');
  assert.equal(checkWin(mk(['werewolf', 'seer', 'villager'])), 'wolf', '1狼1神直接狼勝');
  assert.equal(checkWin(mk(['werewolf', 'cupid', 'villager'])), null, '1狼1丘比特不判');
  assert.equal(checkWin(mk(['werewolf', 'vote_villager', 'villager'])), null, '1狼1投票村民不判');
  assert.equal(checkWin(mk(['werewolf', 'idiot', 'villager'])), 'wolf', '翻牌白痴仍是神職');
  const pending = mk(['werewolf', 'hunter', 'villager']);
  pending.hunterPending = 'p2';
  assert.equal(checkWin(pending), null, '開槍未結算前延後判定');
  const words = mk(['werewolf', 'seer', 'villager']);
  words.lastWordsQueue = ['p3'];
  assert.equal(checkWin(words), null, '遺言未完前延後判定');
});

test('B4 PK／平票：詛咒與投票村民在 PK 同樣生效、PK 平票不出人、全棄票不出人', () => {
  const s = gameState(['werewolf', 'vote_villager', 'villager', 'villager', 'villager'], 'DAY_VOTE');
  s.votes = { p1: 'p3', p2: 'p4', p3: 'p4', p4: 'p3', p5: null }; // p3=2, p4=3? p2 兩票+p3 一票=3
  transition(s, { type: 'VOTE_TIMEOUT' });
  assert.equal(s.exileTarget, 'p4');
  const pk = gameState(['werewolf', 'vote_villager', 'crow', 'villager', 'villager'], 'EXILE_PK');
  pk.pkCandidates = ['p1', 'p4'];
  pk.crowCurseForVote = 'p4';
  pk.votes = { p1: 'p4', p2: 'p1', p3: null, p4: 'p1', p5: null };
  // p1: p2(2)+p4(1)=3；p4: p1(1)+詛咒(1)=2 → p1 放逐
  transition(pk, { type: 'PK_TIMEOUT' });
  assert.equal(pk.exileTarget, 'p1', 'PK 計票含投票村民 2 票與詛咒 +1');
  const tie = gameState(['werewolf', 'villager', 'villager', 'villager', 'villager'], 'EXILE_PK');
  tie.pkCandidates = ['p1', 'p3'];
  tie.votes = { p1: 'p3', p2: 'p1', p3: 'p1', p4: 'p3', p5: null };
  transition(tie, { type: 'PK_TIMEOUT' });
  assert.equal(tie.exileTarget, null, 'PK 平票不出人');
  assert.equal(tie.phase, 'CHECK_WIN');
  const abstain = gameState(['werewolf', 'villager', 'villager', 'villager', 'villager'], 'DAY_VOTE');
  abstain.crowCurseForVote = 'p3';
  abstain.votes = { p1: null, p2: null, p3: null, p4: null, p5: null };
  transition(abstain, { type: 'VOTE_TIMEOUT' });
  assert.equal(abstain.exileTarget, null, '全棄票不出人，詛咒無票不加');
});

test('B5 同夜多技能：同守同救死、單守／單救活、刀毒同人獵人不開槍、雙滅判好人勝', () => {
  const base = () => gameState(['werewolf', 'guard', 'witch', 'hunter', 'villager']);
  const both = base();
  both.nightActions.wolfTarget = 'p5';
  both.nightActions.guardTarget = 'p5';
  both.nightActions.witchSaveUsed = true;
  both.nightActions.witchSaveTarget = 'p5';
  dawn(both);
  assert.equal(alive(both, 4), false, '同守同救仍死亡');
  const guardOnly = base();
  guardOnly.nightActions.wolfTarget = 'p5';
  guardOnly.nightActions.guardTarget = 'p5';
  dawn(guardOnly);
  assert.equal(alive(guardOnly, 4), true);
  const saveOnly = base();
  saveOnly.nightActions.wolfTarget = 'p5';
  saveOnly.nightActions.witchSaveUsed = true;
  saveOnly.nightActions.witchSaveTarget = 'p5';
  dawn(saveOnly);
  assert.equal(alive(saveOnly, 4), true);
  // 刀＋毒同打獵人：現行以毒優先，獵人不開槍（待裁示）
  const knifePoison = base();
  knifePoison.nightActions.wolfTarget = 'p4';
  knifePoison.nightActions.poisonedVictims = ['p4'];
  dawn(knifePoison);
  assert.equal(alive(knifePoison, 3), false);
  assert.equal(knifePoison.hunterPending, null, '現行：刀毒同人視為毒死，不開槍');
  // 同夜狼刀最後好人＋毒死最後狼：現行判好人勝（狼全滅優先）
  const mutual = gameState(['werewolf', 'witch', 'villager', 'villager', 'villager']);
  mutual.seats[2].alive = false; mutual.seats[3].alive = false;
  mutual.nightActions.wolfTarget = 'p5';
  mutual.nightActions.poisonedVictims = ['p1'];
  dawn(mutual);
  assert.equal(mutual.winner, 'good', '現行：同夜雙滅判好人勝');
});

test('B6 獄卒交互：關押免疫狼刀但不免疫毒、被關技能忽略、女巫救被關者浪費解藥（現行）', () => {
  const s = gameState(['jailer', 'werewolf', 'witch', 'seer', 'villager']);
  s.nightActions.jailTarget = 'p5';
  s.nightActions.wolfTarget = 'p5';
  dawn(s);
  assert.equal(alive(s, 4), true, '被關押免疫狼刀');
  const poisoned = gameState(['jailer', 'werewolf', 'witch', 'seer', 'villager']);
  poisoned.nightActions.jailTarget = 'p5';
  poisoned.nightActions.poisonedVictims = ['p5'];
  dawn(poisoned);
  assert.equal(alive(poisoned, 4), false, '毒藥可毒死被關押者');
  // 被關預言家查驗無結果；被關女巫藥不消耗；被關偵探次數不消耗
  const jailedSeer = gameState(['jailer', 'werewolf', 'seer', 'villager', 'villager'], 'NIGHT_SEER');
  jailedSeer.nightActions.jailTarget = 'p3';
  night(jailedSeer, 'p3', 'seer', 'p2');
  assert.equal(jailedSeer.nightActions.seerResults.p3, undefined);
  assert.equal(jailedSeer.nightSubmitted.p3, true, '被關仍算已提交不卡局');
  const jailedWitch = gameState(['jailer', 'werewolf', 'witch', 'villager', 'villager'], 'NIGHT_WITCH');
  jailedWitch.nightActions.jailTarget = 'p3';
  jailedWitch.nightActions.wolfTarget = 'p4';
  night(jailedWitch, 'p3', 'witch', 'p4', 'poison');
  assert.equal(jailedWitch.nightActions.witchPoisonUsed, false, '被關女巫毒藥不消耗');
  const jailedDet = gameState(['jailer', 'werewolf', 'detective_villager', 'villager', 'villager'], 'NIGHT_SEER');
  jailedDet.nightActions.jailTarget = 'p3';
  night(jailedDet, 'p3', 'detective_villager', 'p2');
  assert.equal(jailedDet.detectiveUsed.p3, undefined, '被關偵探次數保留');
  // 女巫救被關押的刀口：現行消耗解藥（人本來就不會死）
  const waste = gameState(['jailer', 'werewolf', 'witch', 'villager', 'villager'], 'NIGHT_WITCH');
  waste.nightActions.jailTarget = 'p4';
  waste.nightActions.wolfTarget = 'p4';
  night(waste, 'p3', 'witch', null, 'save');
  assert.equal(waste.nightActions.witchSaveUsed, true, '現行：救被關者消耗解藥');
});

test('B7 殉情不二次連鎖：情侶是狼美人、魅惑者是情侶', () => {
  // p3 與狼美人 p2 是情侶，美人魅惑 p4；p3 死 → p2 殉情，p4 不跟著死
  const s = gameState(['werewolf', 'wolf_beauty', 'villager', 'villager', 'villager']);
  s.lovers = ['p2', 'p3'];
  s.nightActions.beautyCharmTarget = 'p4';
  s.nightActions.wolfTarget = 'p3';
  dawn(s);
  assert.equal(alive(s, 2), false);
  assert.equal(alive(s, 1), false, '情侶殉情');
  assert.equal(alive(s, 3), true, '現行：殉情死不再連鎖魅惑');
  // 美人死 → 魅惑者 p3 殉情，p3 的情侶 p4 不跟著死
  const s2 = gameState(['werewolf', 'wolf_beauty', 'villager', 'villager', 'villager']);
  s2.lovers = ['p3', 'p4'];
  s2.nightActions.beautyCharmTarget = 'p3';
  s2.nightActions.wolfTarget = 'p2';
  dawn(s2);
  assert.equal(alive(s2, 2), false, '魅惑殉情');
  assert.equal(alive(s2, 3), true, '現行：魅惑殉情不再連鎖情侶');
});

test('B8 開槍連鎖：獵人射狼王→狼王可再開槍；決鬥狼王可開槍；白痴第二次放逐死', () => {
  const s = gameState(['hunter', 'wolf_king', 'werewolf', 'villager', 'villager'], 'HUNTER_SHOOT');
  s.seats[0].alive = false;
  s.hunterPending = 'p1';
  transition(s, { type: 'HUNTER_SHOOT', shooterId: 'p1', targetId: 'p2' });
  assert.equal(s.hunterPending, 'p2', '現行：被獵人射死的狼王可開槍');
  const duel = gameState(['knight', 'wolf_king', 'werewolf', 'villager', 'villager'], 'DAY_SPEECH');
  transition(duel, { type: 'KNIGHT_DUEL', actorId: 'p1', targetId: 'p2' });
  assert.equal(duel.hunterPending, 'p2', '現行：決鬥死的狼王可開槍');
  transition(duel, { type: 'CHECK_WIN_DONE' });
  assert.equal(duel.phase, 'HUNTER_SHOOT', '決鬥後先開槍再判勝負／入夜');
  const idiot = gameState(['werewolf', 'idiot', 'villager', 'villager', 'villager'], 'DAY_VOTE');
  idiot.idiotRevealed = { p2: true };
  idiot.votes = { p1: 'p2', p3: 'p2', p4: 'p2', p5: null };
  transition(idiot, { type: 'VOTE_TIMEOUT' });
  assert.equal(alive(idiot, 1), false, '白痴第二次被放逐死亡');
  assert.equal(idiot.phase, 'LAST_WORDS');
});

test('B9 現行／待裁示：同角色多張共用單一狀態（雙守／雙女巫／雙烏鴉／雙長老／雙獄卒）', () => {
  const guards = gameState(['guard', 'guard', 'werewolf', 'villager', 'villager'], 'NIGHT_GUARD');
  night(guards, 'p1', 'guard', 'p4');
  night(guards, 'p2', 'guard', 'p5');
  assert.equal(guards.nightActions.guardTarget, 'p5', '現行：雙守衛只認最後提交者');
  const witches = gameState(['witch', 'witch', 'werewolf', 'villager', 'villager'], 'NIGHT_WITCH');
  witches.nightActions.wolfTarget = 'p4';
  night(witches, 'p1', 'witch', null, 'save');
  assert.equal(witches.nightActions.witchSaveUsed, true);
  night(witches, 'p2', 'witch', 'p5', 'poison');
  assert.deepEqual(witches.nightActions.poisonedVictims, ['p5'], '解毒各一瓶全域共用，毒藥仍可用');
  const witches2 = gameState(['witch', 'witch', 'werewolf', 'villager', 'villager'], 'NIGHT_WITCH');
  night(witches2, 'p1', 'witch', 'p4', 'poison');
  clearNightForNewRound(witches2); witches2.nightSubmitted = {}; witches2.phase = 'NIGHT_WITCH';
  night(witches2, 'p2', 'witch', 'p5', 'poison');
  assert.deepEqual(witches2.nightActions.poisonedVictims, [], '現行：第二名女巫無毒藥可用');
  const crows = gameState(['crow', 'crow', 'werewolf', 'villager', 'villager'], 'NIGHT_GUARD');
  night(crows, 'p1', 'crow', 'p4');
  night(crows, 'p2', 'crow', 'p5');
  assert.equal(crows.nightActions.crowTarget, 'p5', '現行：雙烏鴉只認最後詛咒');
  const elders = gameState(['elder', 'elder', 'werewolf', 'villager', 'villager'], 'DAY_SPEECH');
  transition(elders, { type: 'ELDER_SILENCE', actorId: 'p1', targetId: 'p4' });
  transition(elders, { type: 'ELDER_SILENCE', actorId: 'p2', targetId: 'p5' });
  assert.equal(elders.silencedNextDay, 'p5', '現行：雙長老禁言只認最後指定');
  const jailers = gameState(['jailer', 'jailer', 'werewolf', 'villager', 'villager'], 'NIGHT_JAIL');
  night(jailers, 'p1', 'jailer', 'p4');
  night(jailers, 'p2', 'jailer', 'p5');
  assert.equal(jailers.nightActions.jailTarget, 'p5', '現行：雙獄卒只關最後指定者');
});

test('B10 查驗與藥水邊界：隱狼顯示好人、偵探跳過消耗次數、女巫自救／空救不耗藥', () => {
  const s = gameState(['seer', 'hidden_wolf', 'detective_villager', 'villager', 'villager'], 'NIGHT_SEER');
  night(s, 'p1', 'seer', 'p2');
  assert.equal(s.nightActions.seerResults.p1.camp, 'good', '隱狼查驗顯示好人');
  night(s, 'p3', 'detective_villager', null);
  assert.equal(s.detectiveUsed.p3, true, '現行：偵探選不查驗也消耗次數');
  const witch = gameState(['witch', 'werewolf', 'villager', 'villager', 'villager'], 'NIGHT_WITCH');
  witch.nightActions.wolfTarget = 'p1'; // 狼刀女巫本人
  night(witch, 'p1', 'witch', null, 'save');
  assert.equal(witch.nightActions.witchSaveTarget, 'p1', '女巫可自救');
  const noKnife = gameState(['witch', 'werewolf', 'villager', 'villager', 'villager'], 'NIGHT_WITCH');
  night(noKnife, 'p1', 'witch', null, 'save');
  assert.equal(noKnife.nightActions.witchSaveUsed, false, '空刀救人不耗解藥');
  // 預言家查當夜將死者：查驗在死亡結算前，結果照常記錄
  const dying = gameState(['seer', 'werewolf', 'villager', 'villager', 'villager'], 'NIGHT_SEER');
  dying.nightActions.wolfTarget = 'p3';
  night(dying, 'p1', 'seer', 'p3');
  assert.equal(dying.nightActions.seerResults.p1.targetId, 'p3');
  dawn(dying);
  assert.equal(alive(dying, 2), false);
  assert.equal(dying.seerHistory.p1.length, 1, '查驗歷史保留');
});

test('B11 狼隊投票邊界：平票隨機其一、獨狼不可自刀、可刀隊友', () => {
  const s = gameState(['werewolf', 'werewolf', 'villager', 'villager', 'villager'], 'NIGHT_WOLF');
  night(s, 'p1', 'werewolf', 'p3');
  night(s, 'p2', 'werewolf', 'p4');
  assert.ok(['p3', 'p4'].includes(s.nightActions.wolfTarget), '平票隨機選一');
  const solo = gameState(['werewolf', 'villager', 'villager', 'villager', 'villager'], 'NIGHT_WOLF');
  night(solo, 'p1', 'werewolf', 'p1');
  assert.equal(solo.nightActions.wolfTarget, null, '現行：獨狼自刀視為空刀');
  const team = gameState(['werewolf', 'werewolf', 'villager', 'villager', 'villager'], 'NIGHT_WOLF');
  night(team, 'p1', 'werewolf', 'p2');
  night(team, 'p2', 'werewolf', 'p3');
  assert.ok(['p2', 'p3'].includes(team.nightActions.wolfTarget), '可投刀隊友');
});

test('B12 烏鴉／禁言目標當夜死亡：詛咒與禁言自動失效', () => {
  const s = gameState(['crow', 'werewolf', 'villager', 'villager', 'villager']);
  s.nightActions.crowTarget = 'p3';
  s.nightActions.wolfTarget = 'p3';
  dawn(s);
  assert.equal(s.crowCurseForVote, null, '被詛咒者已死不公告加票');
  const elder = gameState(['elder', 'werewolf', 'villager', 'villager', 'villager'], 'DAWN');
  elder.silencedNextDay = 'p3';
  elder.seats[2].alive = false;
  transition(elder, { type: 'DAWN_DONE' });
  assert.equal(elder.silencedThisDay, null, '被禁言者已死不公告');
  assert.equal(elder.phase, 'DAY_SPEECH');
});

test('B13 騎士決鬥當天不投票；翻牌白痴不計投票分母', () => {
  const s = gameState(['knight', 'werewolf', 'werewolf', 'villager', 'villager'], 'DAY_SPEECH');
  s.dayPhaseDoneThisRound = true;
  transition(s, { type: 'KNIGHT_DUEL', actorId: 'p1', targetId: 'p2' });
  assert.equal(s.phase, 'CHECK_WIN');
  transition(s, { type: 'CHECK_WIN_DONE' });
  assert.equal(s.phase, 'NIGHT_JAIL', '決鬥後直接入夜，不投票');
  const vote = gameState(['idiot', 'werewolf', 'villager', 'villager', 'villager'], 'DAY_VOTE');
  vote.idiotRevealed = { p1: true };
  vote.votes = { p2: 'p3', p3: 'p2', p4: 'p2', p5: 'p2' };
  assert.equal(allActionsSubmitted(vote), true, '白痴不投也湊滿');
});
