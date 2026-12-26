// V20 輕量模式（One Night 式，3～6 人）測試：
// 牌組組成＋中央 3 張、夜間順序與私有資訊、強盜／搗蛋鬼交換、獨狼／預言家查看、
// 自由討論轉換、同時投票結算（四種勝負＋平票全出局＋全員同票無人出局）、最終牌定陣營。
// 以 game transition 純函式直接測（socket 整合由 index 層另行驗證）。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import {
  DEFAULT_CONFIG, SMALL_MIN_PLAYERS, SMALL_MAX_PLAYERS, SMALL_CENTER_CARDS,
  SMALL_ONLY_ROLE_IDS, isSmallModeSize, smallDeckFor, clampSmallDiscussSeconds,
  ROLE_BY_ID,
} from '../dist/server/shared/constants.js';
import {
  createInitialState, canStartGame, projectStateFor, cloneConfig,
} from '../dist/server/server/state.js';
import { transition, setSmallDeckForTest, smallNightActors } from '../dist/server/server/game.js';
import { GodEngine } from '../dist/server/server/engine.js';
import { fillWithAi } from '../dist/server/server/ai.js';
import { AI_PERSONAS } from '../dist/server/server/aiPersonas.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/** 建一個輕量模式等待大廳狀態（n 人入座、全員準備）。 */
function smallLobby(n, cfg = {}) {
  const s = createInitialState();
  s.configDraft = cloneConfig({ ...DEFAULT_CONFIG, mode: 'small', smallTopic: '今天最想吐槽的事', ...cfg });
  for (let i = 0; i < n; i += 1) {
    s.seats[i].playerId = `p${i + 1}`;
    s.seats[i].nickname = `玩家${i + 1}`;
    s.seats[i].ready = true;
    s.seats[i].online = true;
  }
  s.seats[0].isHost = true;
  return s;
}

/** 以指定牌序開局：前 n 張發給 p1..pn，後 3 張為中央牌。 */
function startedSmall(n, deck, cfg = {}) {
  const s = smallLobby(n, cfg);
  setSmallDeckForTest(deck);
  try { transition(s, { type: 'START_GAME' }); } finally { setSmallDeckForTest(null); }
  return s;
}

function act(s, actorId, action, extra = {}) {
  transition(s, { type: 'SMALL_NIGHT_ACTION', actorId, action, ...extra });
}

function seatOf(s, pid) { return s.seats.find((x) => x.playerId === pid); }
function logsOf(s) { return s.messages.filter((m) => m.channel === 'system_log').map((m) => m.text); }

/** 夜間全部逾時跳過 → 自由討論 → 結束討論進投票。 */
function driveToVote(s) {
  let guard = 0;
  while (s.phase === 'SMALL_NIGHT' && guard < 10) {
    transition(s, { type: 'SMALL_NIGHT_TIMEOUT' });
    guard += 1;
  }
  assert.equal(s.phase, 'SMALL_DISCUSS', `夜晚結束應進自由討論，實際 ${s.phase}`);
  transition(s, { type: 'SMALL_DISCUSS_END' });
  assert.equal(s.phase, 'DAY_VOTE', `討論結束應進投票，實際 ${s.phase}`);
  return s;
}

function voteAll(s, votes) {
  for (const [voter, target] of Object.entries(votes)) {
    transition(s, { type: 'VOTE', voterId: voter, targetId: target });
  }
  transition(s, { type: 'VOTE_TIMEOUT' });
  return s;
}

// 常用牌序（4 人：W W S R T V V）
const DECK_DUAL_WOLF = ['werewolf', 'werewolf', 'seer', 'robber', 'troublemaker', 'villager', 'villager'];
const DECK_LONE_WOLF = ['werewolf', 'seer', 'robber', 'troublemaker', 'werewolf', 'villager', 'villager'];
// 3 人無狼在場（W W S R T V）：狼都在中央
const DECK_NO_WOLF_3 = ['seer', 'robber', 'troublemaker', 'werewolf', 'werewolf', 'villager'];

test('SM-1 常數與牌組：3～6 人、牌組＝人數＋3、強盜/搗蛋鬼為輕量專用平民陣營', () => {
  assert.equal(SMALL_MIN_PLAYERS, 3);
  assert.equal(SMALL_MAX_PLAYERS, 6);
  assert.equal(SMALL_CENTER_CARDS, 3);
  assert.equal(isSmallModeSize(2), false);
  assert.equal(isSmallModeSize(3), true);
  assert.equal(isSmallModeSize(6), true);
  assert.equal(isSmallModeSize(7), false);
  for (let n = 3; n <= 6; n += 1) {
    const deck = smallDeckFor(n);
    assert.equal(deck.length, n + 3, `${n} 人牌組應為 ${n + 3} 張`);
    assert.equal(deck.filter((r) => r === 'werewolf').length, 2);
    assert.equal(deck.filter((r) => r === 'seer').length, 1);
    assert.equal(deck.filter((r) => r === 'robber').length, 1);
    assert.equal(deck.filter((r) => r === 'troublemaker').length, 1);
    assert.equal(deck.filter((r) => r === 'villager').length, n - 2);
  }
  assert.deepEqual(SMALL_ONLY_ROLE_IDS, ['robber', 'troublemaker']);
  assert.equal(ROLE_BY_ID.robber.name, '強盜');
  assert.equal(ROLE_BY_ID.robber.camp, 'villager');
  assert.equal(ROLE_BY_ID.troublemaker.name, '搗蛋鬼');
  assert.equal(ROLE_BY_ID.troublemaker.camp, 'villager');
  assert.equal(clampSmallDiscussSeconds(undefined), 180);
  assert.equal(clampSmallDiscussSeconds(10), 60);
  assert.equal(clampSmallDiscussSeconds(9999), 600);
  assert.equal(clampSmallDiscussSeconds(300), 300);
  assert.equal(DEFAULT_CONFIG.smallDiscussSeconds, 180);
});

test('SM-2 開局條件：輕量 3～6 人可開、2/7 人被擋；派對模式含強盜被擋', () => {
  assert.equal(canStartGame(smallLobby(2)).ok, false);
  assert.match(String(canStartGame(smallLobby(2)).reason), /3～6/);
  assert.equal(canStartGame(smallLobby(3)).ok, true, canStartGame(smallLobby(3)).reason);
  assert.equal(canStartGame(smallLobby(6)).ok, true, canStartGame(smallLobby(6)).reason);
  assert.equal(canStartGame(smallLobby(7)).ok, false);
  // 未準備被擋
  const notReady = smallLobby(3);
  notReady.seats[1].ready = false;
  assert.equal(canStartGame(notReady).ok, false);
  // 派對模式不可選強盜／搗蛋鬼
  const std = createInitialState();
  std.configDraft = cloneConfig({
    ...DEFAULT_CONFIG,
    roles: [
      { roleId: 'werewolf', count: 1 }, { roleId: 'robber', count: 1 },
      { roleId: 'villager', count: 3 },
    ],
  });
  for (let i = 0; i < 5; i += 1) {
    std.seats[i].playerId = `q${i + 1}`;
    std.seats[i].nickname = `一般${i + 1}`;
    std.seats[i].ready = true;
  }
  assert.equal(canStartGame(std).ok, false);
  assert.match(String(canStartGame(std).reason), /強盜.*輕量/);
});

test('SM-3 發牌：中央 3 張、初始牌記錄、進 SMALL_NIGHT wolf 步、公開資訊不洩漏牌面', () => {
  const s = startedSmall(4, DECK_DUAL_WOLF);
  assert.equal(s.phase, 'SMALL_NIGHT');
  assert.equal(s.smallNightStep, 'wolf');
  assert.deepEqual(s.centerCards, ['troublemaker', 'villager', 'villager']);
  assert.deepEqual(s.smallInitialRoles, { p1: 'werewolf', p2: 'werewolf', p3: 'seer', p4: 'robber' });
  assert.ok(s.seats.slice(0, 4).every((x) => x.alive === true));
  // 牌組組成公開（固定組成），但不含誰拿到什麼
  const comp = Object.fromEntries(s.publicRoleConfig.map((r) => [r.roleId, r.count]));
  assert.deepEqual(comp, { werewolf: 2, seer: 1, robber: 1, troublemaker: 1, villager: 2 });
  // 雙狼互認資訊（私有）
  assert.ok(s.smallNightInfo.p1.some((x) => x.includes('另一名狼人是 2 號')));
  assert.ok(s.smallNightInfo.p2.some((x) => x.includes('另一名狼人是 1 號')));
  assert.deepEqual(s.smallNightInfo.p3, []);
  // 公開投影：中央張數 3、牌面未公開、self 顯示初始牌、他人無 role
  const pub = projectStateFor(s, 'p3');
  assert.equal(pub.mode, 'small');
  assert.equal(pub.smallNightStep, 'wolf');
  assert.equal(pub.smallCenterCount, 3);
  assert.equal(pub.smallFinalCenter, null, '結算前不得公開中央牌面');
  assert.equal(pub.self.role, 'seer');
  assert.equal(pub.privateInfo.smallInitialRole, 'seer');
  assert.equal(pub.privateInfo.smallCanAct, false, 'wolf 步預言家不可行動');
  for (const seat of pub.seats) assert.equal('role' in seat, false);
  assert.equal(JSON.stringify(pub).includes('centerCards'), false);
  assert.equal(JSON.stringify(pub).includes('smallInitialRoles'), false);
  // 狼的投影：smallCanAct true、wolfTeammates 仍為空（互認走私有文字）
  const wolfPub = projectStateFor(s, 'p1');
  assert.equal(wolfPub.privateInfo.smallCanAct, true);
  assert.deepEqual(wolfPub.privateInfo.wolfTeammates, []);
  assert.ok(wolfPub.privateInfo.smallNightInfo.some((x) => x.includes('2 號')));
  // system_log 不含任何角色名／私有資訊
  for (const line of logsOf(s)) {
    for (const name of ['狼人', '預言家', '強盜', '搗蛋鬼', '村民']) {
      assert.equal(line.includes(name), false, `開局公告不得含角色名：${line}`);
    }
  }
});

test('SM-4 夜間順序 wolf→seer→robber→troublemaker，無行動者自動跳步', () => {
  // 預言家在中央：wolf → robber → troublemaker → 討論
  const s = startedSmall(4, ['werewolf', 'werewolf', 'robber', 'troublemaker', 'seer', 'villager', 'villager']);
  assert.equal(s.smallNightStep, 'wolf');
  assert.deepEqual(smallNightActors(s).sort(), ['p1', 'p2']);
  act(s, 'p1', 'skip');
  assert.equal(s.smallNightStep, 'wolf', '雙狼未全確認前不得進下一步');
  act(s, 'p2', 'skip');
  assert.equal(s.smallNightStep, 'robber', '預言家在中央應自動跳過 seer 步');
  act(s, 'p3', 'skip');
  assert.equal(s.smallNightStep, 'troublemaker');
  act(s, 'p4', 'skip');
  assert.equal(s.phase, 'SMALL_DISCUSS');
  assert.equal(s.smallNightStep, 'done');
  assert.ok(logsOf(s).some((x) => x.includes('天亮了') && x.includes('自由討論')));

  // 無狼在場：直接從 seer 步開始
  const noWolf = startedSmall(3, DECK_NO_WOLF_3);
  assert.equal(noWolf.phase, 'SMALL_NIGHT');
  assert.equal(noWolf.smallNightStep, 'seer', '無狼在場應跳過 wolf 步');
  assert.deepEqual(noWolf.smallNightInfo.p1, [], '無狼時不寫互認資訊');
});

test('SM-5 夜間驗證：非該步角色、重複行動、步驟不符的行動一律拒絕且不標記已行動', () => {
  const s = startedSmall(4, DECK_DUAL_WOLF);
  act(s, 'p3', 'seer_peek_player', { targetId: 'p1' }); // 預言家在 wolf 步行動
  assert.equal(s.smallActed.p3, undefined);
  act(s, 'p1', 'robber_swap', { targetId: 'p3' }); // 狼做強盜行動
  assert.equal(s.smallActed.p1, undefined);
  act(s, 'p1', 'wolf_peek_center', { centerIndex: 0 }); // 雙狼不可看中央牌
  assert.equal(s.smallActed.p1, undefined, '雙狼看中央牌應被拒絕');
  act(s, 'p1', 'skip');
  assert.equal(s.smallActed.p1, true);
  act(s, 'p1', 'skip'); // 重複行動
  assert.equal(s.smallNightStep, 'wolf', '重複行動不得推進步驟');
  act(s, 'p2', 'skip');
  assert.equal(s.smallNightStep, 'seer');
  // 預言家非法目標：自己、中央索引重複／越界
  act(s, 'p3', 'seer_peek_player', { targetId: 'p3' });
  assert.equal(s.smallActed.p3, undefined);
  act(s, 'p3', 'seer_peek_center', { centerIndexes: [1, 1] });
  assert.equal(s.smallActed.p3, undefined);
  act(s, 'p3', 'seer_peek_center', { centerIndexes: [0, 3] });
  assert.equal(s.smallActed.p3, undefined);
  act(s, 'p3', 'skip');
  assert.equal(s.smallNightStep, 'robber');
});

test('SM-6 獨狼看中央牌、預言家兩種查法，資訊私有且不進 system_log', () => {
  const s = startedSmall(4, DECK_LONE_WOLF);
  assert.ok(s.smallNightInfo.p1.some((x) => x.includes('獨狼')));
  act(s, 'p1', 'wolf_peek_center', { centerIndex: 0 });
  assert.ok(s.smallNightInfo.p1.some((x) => x.includes('中央牌第 1 張是「狼人」')));
  assert.equal(s.smallNightStep, 'seer');
  // 預言家看玩家
  act(s, 'p2', 'seer_peek_player', { targetId: 'p1' });
  assert.ok(s.smallNightInfo.p2.some((x) => x.includes('1 號') && x.includes('狼人')));
  assert.equal(s.smallNightStep, 'robber');
  // 私有資訊不進 system_log、也不出現在別人的投影
  for (const line of logsOf(s)) {
    assert.equal(line.includes('中央牌第'), false);
    assert.equal(line.includes('獨狼'), false);
  }
  assert.deepEqual(projectStateFor(s, 'p3').privateInfo.smallNightInfo, []);

  // 預言家看兩張中央牌
  const s2 = startedSmall(4, DECK_LONE_WOLF);
  act(s2, 'p1', 'skip');
  act(s2, 'p2', 'seer_peek_center', { centerIndexes: [0, 2] });
  assert.ok(s2.smallNightInfo.p2.some((x) => x.includes('第 1 張「狼人」') && x.includes('第 3 張「村民」')));
});

test('SM-7 強盜交換看新牌、搗蛋鬼交換不看；初始牌不變、self.role 仍顯示初始牌', () => {
  // p1 狼 p2 狼 p3 預言家 p4 強盜；中央搗蛋鬼/村民/村民（搗蛋鬼不在場）
  const s = startedSmall(4, DECK_DUAL_WOLF);
  act(s, 'p1', 'skip'); act(s, 'p2', 'skip'); act(s, 'p3', 'skip');
  assert.equal(s.smallNightStep, 'robber');
  act(s, 'p4', 'robber_swap', { targetId: 'p1' });
  assert.equal(seatOf(s, 'p4').role, 'werewolf', '強盜換到狼牌');
  assert.equal(seatOf(s, 'p1').role, 'robber', '原狼被換走強盜牌');
  assert.equal(s.smallInitialRoles.p4, 'robber');
  assert.equal(s.smallInitialRoles.p1, 'werewolf');
  assert.ok(s.smallNightInfo.p4.some((x) => x.includes('新牌是「狼人」')));
  assert.equal(s.phase, 'SMALL_DISCUSS', '搗蛋鬼在中央，夜晚應結束');
  // 討論時 self.role 顯示初始牌，不洩漏最終牌
  assert.equal(projectStateFor(s, 'p4').self.role, 'robber');
  assert.equal(projectStateFor(s, 'p1').self.role, 'werewolf');

  // 搗蛋鬼交換另外兩人，自己不看
  const t = startedSmall(4, DECK_LONE_WOLF); // p1 狼 p2 預 p3 強 p4 搗
  act(t, 'p1', 'skip'); act(t, 'p2', 'skip'); act(t, 'p3', 'skip');
  assert.equal(t.smallNightStep, 'troublemaker');
  act(t, 'p4', 'troublemaker_swap', { targetIds: ['p4', 'p1'] }); // 含自己 → 拒絕
  assert.equal(t.smallActed.p4, undefined);
  act(t, 'p4', 'troublemaker_swap', { targetIds: ['p1', 'p2'] });
  assert.equal(seatOf(t, 'p1').role, 'seer');
  assert.equal(seatOf(t, 'p2').role, 'werewolf');
  const info = t.smallNightInfo.p4.join('\n');
  assert.ok(info.includes('交換了 1 號') && info.includes('不知道'));
  assert.equal(info.includes('狼人'), false, '搗蛋鬼資訊不得透露牌面');
  assert.equal(info.includes('預言家'), false);
  assert.equal(t.phase, 'SMALL_DISCUSS');
});

test('SM-8 夜間逾時視為跳過、討論秒數夾範圍、engine 計時', () => {
  const s = startedSmall(4, DECK_DUAL_WOLF, { smallDiscussSeconds: 9999 });
  assert.equal(s.config.smallDiscussSeconds, 600, '開局應把討論秒數夾進 60～600');
  transition(s, { type: 'SMALL_NIGHT_TIMEOUT' }); // wolf 步逾時
  assert.equal(s.smallNightStep, 'seer');
  assert.ok(s.smallNightInfo.p1.some((x) => x.includes('視為跳過')));
  driveToVote(s);
  assert.ok(logsOf(s).some((x) => x.includes('自由討論 600 秒')));

  // engine：SMALL_NIGHT 用 nightSeconds、SMALL_DISCUSS 用 smallDiscussSeconds
  const e = startedSmall(4, DECK_DUAL_WOLF, { nightSeconds: 30, smallDiscussSeconds: 120 });
  const yourTurn = [];
  const engine = new GodEngine({
    getState: () => e,
    broadcast: () => {},
    sendPhaseChanged: () => {},
    sendSpeakerChanged: () => {},
    sendYourTurn: (pid) => yourTurn.push(pid),
    sendGameOver: () => {},
  });
  try {
    const before = Date.now();
    engine.enterPhase('SMALL_NIGHT');
    assert.ok(Math.abs(e.deadline - before - 30000) < 2000, `夜間 deadline 應約 30 秒後：${e.deadline - before}`);
    assert.deepEqual(yourTurn.sort(), ['p1', 'p2'], 'your_turn 只送當前步驟行動者');
    engine.apply({ type: 'SMALL_NIGHT_TIMEOUT' });
    engine.apply({ type: 'SMALL_NIGHT_TIMEOUT' });
    engine.apply({ type: 'SMALL_NIGHT_TIMEOUT' });
    assert.equal(e.phase, 'SMALL_DISCUSS');
    const beforeDiscuss = Date.now();
    assert.ok(Math.abs(e.deadline - beforeDiscuss - 120000) < 2000, '討論 deadline 應約 120 秒後');
    engine.apply({ type: 'SMALL_DISCUSS_END' });
    assert.equal(e.phase, 'DAY_VOTE');
  } finally {
    engine.stop();
  }
});

test('SM-9 投票結算：狼出局好人勝／村民出局狼勝／無人出局且有狼存活狼勝', () => {
  const good = voteAll(driveToVote(startedSmall(4, DECK_DUAL_WOLF)),
    { p1: 'p2', p2: 'p1', p3: 'p1', p4: 'p1' });
  assert.equal(good.phase, 'GAME_OVER');
  assert.equal(good.winner, 'good');
  assert.equal(seatOf(good, 'p1').alive, false);
  assert.deepEqual(good.revealedRoles, { p1: 'werewolf', p2: 'werewolf', p3: 'seer', p4: 'robber' });
  const pub = projectStateFor(good, 'p3');
  assert.deepEqual(pub.smallFinalCenter, ['troublemaker', 'villager', 'villager'], 'GAME_OVER 公開中央牌');
  assert.ok(logsOf(good).some((x) => x.includes('中央牌是：搗蛋鬼、村民、村民')));

  const wolfWin = voteAll(driveToVote(startedSmall(4, DECK_DUAL_WOLF)),
    { p1: 'p3', p2: 'p3', p3: 'p1', p4: 'p3' });
  assert.equal(wolfWin.winner, 'wolf', '投出預言家、狼存活 → 狼勝');

  const abstain = voteAll(driveToVote(startedSmall(4, DECK_DUAL_WOLF)),
    { p1: null, p2: null, p3: null, p4: null });
  assert.equal(abstain.winner, 'wolf', '全棄票但有狼存活 → 狼勝');
  assert.ok(abstain.seats.slice(0, 4).every((x) => x.alive === true), '全棄票無人出局');
});

test('SM-10 投票結算：無狼和平村好人勝／無狼卻投出好人平手', () => {
  const peace = voteAll(driveToVote(startedSmall(3, DECK_NO_WOLF_3)),
    { p1: null, p2: null, p3: null });
  assert.equal(peace.winner, 'good', '場上無狼＋無人出局 → 和平村好人勝');

  const framed = voteAll(driveToVote(startedSmall(3, DECK_NO_WOLF_3)),
    { p1: 'p2', p2: 'p2', p3: 'p2' });
  assert.equal(framed.winner, 'draw', '場上無狼卻有人出局 → 平手');
  assert.ok(logsOf(framed).some((x) => x.includes('和平村破裂')));
});

test('SM-11 投票結算：平票最高者全數出局／全員各 1 票無人出局', () => {
  // p1、p3 各 2 票平票 → 兩人一起出局，含狼 → 好人勝
  const tie = voteAll(driveToVote(startedSmall(4, DECK_DUAL_WOLF)),
    { p1: 'p3', p2: 'p3', p3: 'p1', p4: 'p1' });
  assert.equal(seatOf(tie, 'p1').alive, false);
  assert.equal(seatOf(tie, 'p3').alive, false);
  assert.equal(tie.winner, 'good', '平票出局者含狼 → 好人勝');

  // 全員各得恰好 1 票 → 無人出局（有狼存活 → 狼勝）
  const eachOne = voteAll(driveToVote(startedSmall(4, DECK_DUAL_WOLF)),
    { p1: 'p2', p2: 'p3', p3: 'p4', p4: 'p1' });
  assert.ok(eachOne.seats.slice(0, 4).every((x) => x.alive === true), '全員各 1 票無人出局');
  assert.equal(eachOne.winner, 'wolf');
  assert.ok(logsOf(eachOne).some((x) => x.includes('全員各得 1 票')));
});

test('SM-12 最終牌定陣營：狼被強盜換走後，投強盜（現為狼）好人勝、投原狼狼勝', () => {
  function robberStoleWolf() {
    const s = startedSmall(4, DECK_DUAL_WOLF);
    act(s, 'p1', 'skip'); act(s, 'p2', 'skip'); act(s, 'p3', 'skip');
    act(s, 'p4', 'robber_swap', { targetId: 'p1' }); // p4 現為狼、p1 現為強盜
    assert.equal(s.phase, 'SMALL_DISCUSS');
    transition(s, { type: 'SMALL_DISCUSS_END' });
    return s;
  }
  const good = voteAll(robberStoleWolf(), { p1: 'p4', p2: 'p4', p3: 'p4', p4: 'p3' });
  assert.equal(good.winner, 'good', '投出最終牌為狼的強盜 → 好人勝');
  assert.equal(good.revealedRoles.p4, 'werewolf');
  assert.equal(good.revealedRoles.p1, 'robber');

  const wolfWin = voteAll(robberStoleWolf(), { p1: 'p3', p2: 'p1', p3: 'p1', p4: 'p1' });
  assert.equal(wolfWin.winner, 'wolf', '投出最終牌為強盜的原狼、真狼存活 → 狼勝');
});

test('SM-13 RESET 清空輕量欄位；AI 補位上限 6 人', () => {
  const s = voteAll(driveToVote(startedSmall(4, DECK_DUAL_WOLF)),
    { p1: 'p2', p2: 'p1', p3: 'p1', p4: 'p1' });
  assert.equal(s.phase, 'GAME_OVER');
  transition(s, { type: 'RESET_GAME' });
  assert.equal(s.phase, 'WAITING');
  assert.deepEqual(s.centerCards, []);
  assert.deepEqual(s.smallInitialRoles, {});
  assert.deepEqual(s.smallNightInfo, {});
  assert.deepEqual(s.smallActed, {});
  assert.equal(s.smallNightStep, 'done');

  const lobby = createInitialState();
  lobby.seats[0].playerId = 'human1';
  lobby.seats[0].nickname = '真人';
  lobby.seats[0].ready = true;
  const added = fillWithAi(lobby, AI_PERSONAS.map((p) => p.id), SMALL_MAX_PLAYERS);
  assert.equal(added, 5, '1 真人 + 5 AI = 6 人後停止');
  assert.equal(lobby.seats.filter((x) => x.playerId).length, 6);
});

test('SM-14 靜態檢查：UI 有輕量夜間/討論/秒數選擇，派對角色庫過濾輕量角色，說明書同步', () => {
  const read = (rel) => readFileSync(path.join(ROOT, rel), 'utf8');
  const panel = read('src/components/ConfigPanel.tsx');
  assert.ok(panel.includes('輕量模式（3～6 人）'));
  assert.ok(panel.includes('small-discuss-seconds'), '應有討論秒數選擇');
  assert.ok(panel.includes('SMALL_ONLY_ROLE_IDS'), '派對角色庫應過濾強盜/搗蛋鬼');
  const game = read('src/views/Game.tsx');
  assert.ok(game.includes("emitWithAck(typedSocket, 'small_night_action'"), '對局頁應送夜間行動（EW：帶 ack）');
  assert.ok(game.includes("emitWithAck(typedSocket, 'small_end_discussion'"), '主持人應可結束討論（EW：帶 ack）');
  assert.ok(game.includes('SMALL_DISCUSS') && game.includes('自由討論'));
  assert.ok(game.includes('smallFinalCenter'), '結算應顯示中央牌');
  const night = read('src/components/SmallNightPanel.tsx');
  for (const a of ['wolf_peek_center', 'seer_peek_player', 'seer_peek_center', 'robber_swap', 'troublemaker_swap']) {
    assert.ok(night.includes(a), `夜間面板應有 ${a}`);
  }
  const lobby = read('src/views/Lobby.tsx');
  assert.ok(lobby.includes('3～6 人'));
  const avatar = read('src/components/RoleAvatar.tsx');
  assert.ok(/^  robber:/m.test(avatar) && /^  troublemaker:/m.test(avatar), '強盜/搗蛋鬼應有自繪立繪');
  const manual = read('src/content/manual.md');
  assert.ok(manual.includes('## 4. 輕量模式（3～6 人・One Night 式）'));
  assert.ok(manual.includes('中央牌') && manual.includes('強盜') && manual.includes('搗蛋鬼'));
  assert.equal(manual.includes('沒有夜晚'), false, '說明書不得殘留舊輕量規則');
});
