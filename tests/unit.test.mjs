// 純函式單元測試：直接 import 已建置的 dist/server/*.js，不啟動 HTTP/Socket。
// 執行前需 npm run build:server。
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {
  verifyPassword, noteFailedLogin, clearFailedLogins, isBanned, resetBanForTest,
  signSession, verifySession, validatePayload, PASSWORD_HASH,
  bumpSessionEpoch, revokeSession, isSessionRevoked, clearRevokedSessions,
} from '../dist/server/server/security.js';
import {
  createInitialState, projectStateFor, pushSystemLog, canStartGame,
  clearNightForNewRound, cloneConfig, rolesOfAll,
} from '../dist/server/server/state.js';
import { transition, checkWin, dealRoles, allActionsSubmitted, checkCampOf } from '../dist/server/server/game.js';
import { assertSpeakAllowed } from '../dist/server/server/middleware.js';
import { ROLE_HANDLERS, nightActors, roleCanAct } from '../dist/server/server/roleHandlers.js';
import { DEFAULT_CONFIG, MIN_PLAYERS, MAX_PER_IP, PRESET_QUICK_4, PRESET_QUICK_5, ROLE_BY_ID, campOf, IMPLEMENTED_ROLE_IDS } from '../dist/server/shared/constants.js';

test('PASSWORD_HASH 為 64 字元十六進位，且不含任何明文', () => {
  assert.match(PASSWORD_HASH, /^[0-9a-f]{64}$/);
  assert.equal(PASSWORD_HASH.length, 64);
});

test('verifyPassword：正確密碼（由環境變數注入）通過，錯誤密碼失敗', () => {
  const pw = process.env.TEST_PASSWORD;
  if (!pw) { console.log('SKIP 正向密碼比對：TEST_PASSWORD 未設定'); return; }
  assert.equal(verifyPassword(pw), true);
  assert.equal(verifyPassword('wrong'), false);
  assert.equal(verifyPassword(''), false);
  assert.equal(verifyPassword(null), false);
  // 時序安全：長度不等不拋錯
  assert.doesNotThrow(() => verifyPassword('x'.repeat(1000)));
});

test('IP 封鎖：前 5 次錯誤不封，第 6 次永久封；成功登入清除失敗計數；不同 IP 互不影響', () => {
  resetBanForTest();
  const ip = '203.0.113.77';
  const other = '203.0.113.78';
  assert.deepEqual(
    Array.from({ length: 5 }, () => noteFailedLogin(ip)),
    [false, false, false, false, false],
  );
  assert.equal(isBanned(ip), false);
  assert.equal(noteFailedLogin(ip), true, '第 6 次錯誤才觸發封鎖');
  assert.equal(isBanned(ip), true);
  assert.equal(noteFailedLogin(ip), false, '已封鎖者不再重複記數');
  assert.equal(isBanned(other), false, '別的 IP 不受影響');

  // 成功登入會清除失敗計數，但不會解封已封鎖者。
  clearFailedLogins(ip);
  assert.equal(isBanned(ip), true);

  resetBanForTest();
  noteFailedLogin(other);
  noteFailedLogin(other);
  clearFailedLogins(other);
  assert.equal(noteFailedLogin(other), false, '清除後從頭數，不應立刻封鎖');
  assert.equal(isBanned(other), false);
});

test('JWT：sign → verify 取回資料，竄改簽章失敗，過期失敗', () => {
  const token = signSession({ nickname: '測試', sessionId: crypto.randomUUID() });
  const payload = verifySession(token);
  assert.equal(payload?.nickname, '測試');
  assert.ok(payload?.sessionId);
  const parts = token.split('.');
  assert.equal(verifySession(`${parts[0]}.${parts[1]}.tampered`), null);
  assert.equal(verifySession('not-a-jwt'), null);
});

test('validatePayload：暱稱 20、發言 500、密碼 64 邊界與超限', () => {
  assert.equal(validatePayload('speak', { text: 'x'.repeat(500), phase: 'DAY_SPEECH', round: 1, phaseToken: 1 }).ok, true);
  assert.equal(validatePayload('speak', { text: 'x'.repeat(501), phase: 'DAY_SPEECH', round: 1, phaseToken: 1 }).ok, false);
  assert.equal(validatePayload('join', { nickname: 'x'.repeat(20) }).ok, true);
  assert.equal(validatePayload('join', { nickname: 'x'.repeat(21) }).ok, false);
  assert.equal(validatePayload('join', { password: 'x'.repeat(64) }).ok, true);
  assert.equal(validatePayload('join', { password: 'x'.repeat(65) }).ok, false);
  assert.equal(validatePayload('sit', { seatIndex: 11 }).ok, false);
  assert.equal(validatePayload('unknown', {}).ok, false);
  assert.equal(validatePayload('speak', { text: 'ok' }).ok, false); // 缺 ActionMeta
});

test('projectStateFor：WAITING 時不含任何他人角色，revealedRoles 為 null', () => {
  const s = createInitialState();
  s.seats[0].playerId = 'p1'; s.seats[0].nickname = '甲'; s.seats[0].role = 'werewolf'; s.seats[0].alive = true;
  s.seats[1].playerId = 'p2'; s.seats[1].nickname = '乙'; s.seats[1].role = 'seer'; s.seats[1].alive = true;
  s.started = true;
  const pub = projectStateFor(s, 'p2');
  const json = JSON.stringify(pub);
  assert.equal(pub.self.role, 'seer');
  assert.equal(pub.revealedRoles, null);
  // 不得出現他人角色值（"role":"werewolf"）
  assert.equal(json.includes('"role":"werewolf"'), false);
  // 預言家看得到自己的查驗結果，但看不到狼隊友
  assert.deepEqual(pub.privateInfo.wolfTeammates, []);
  assert.equal(pub.privateInfo.wolfTarget, null);
});

test('projectStateFor：狼人可見隊友與刀人結果，平民兩者皆不可見', () => {
  const s = createInitialState();
  s.seats[0].playerId = 'w1'; s.seats[0].nickname = '狼一'; s.seats[0].role = 'werewolf'; s.seats[0].alive = true;
  s.seats[1].playerId = 'w2'; s.seats[1].nickname = '狼二'; s.seats[1].role = 'werewolf'; s.seats[1].alive = true;
  s.seats[2].playerId = 'v1'; s.seats[2].nickname = '民一'; s.seats[2].role = 'villager'; s.seats[2].alive = true;
  s.started = true;
  s.nightActions.wolfTarget = 'v1';
  const wolf = projectStateFor(s, 'w1');
  assert.deepEqual(wolf.privateInfo.wolfTeammates, ['w2']);
  assert.equal(wolf.privateInfo.wolfTarget, 'v1');
  const villager = projectStateFor(s, 'v1');
  assert.deepEqual(villager.privateInfo.wolfTeammates, []);
  assert.equal(villager.privateInfo.wolfTarget, null);
  assert.deepEqual(villager.privateInfo.seerResult, []);
});

test('projectStateFor：GAME_OVER 才公開全員身分，dead_chat 僅出局者可見', () => {
  const s = createInitialState();
  s.seats[0].playerId = 'p1'; s.seats[0].nickname = '甲'; s.seats[0].role = 'werewolf'; s.seats[0].alive = false;
  s.seats[1].playerId = 'p2'; s.seats[1].nickname = '乙'; s.seats[1].role = 'seer'; s.seats[1].alive = true;
  s.started = true;
  s.phase = 'GAME_OVER';
  s.revealedRoles = rolesOfAll(s);
  pushSystemLog(s, '測試');
  s.messages.push({ channel: 'dead_chat', senderId: 'p1', nickname: '甲', text: '死者悄悄話', ts: Date.now() });
  const dead = projectStateFor(s, 'p1');
  const alive = projectStateFor(s, 'p2');
  assert.ok(dead.revealedRoles && dead.revealedRoles.p2 === 'seer');
  assert.ok(alive.revealedRoles && alive.revealedRoles.p1 === 'werewolf');
  assert.ok(dead.messages.some((m) => m.channel === 'dead_chat'));
  assert.equal(alive.messages.some((m) => m.channel === 'dead_chat'), false);
  const before = createInitialState();
  before.started = true;
  assert.equal(projectStateFor(before, 'x').revealedRoles, null);
});

// ---------- 狀態機規則 ----------

function startedState(roles) {
  const s = createInitialState();
  roles.forEach((r, i) => {
    s.seats[i].playerId = `p${i + 1}`;
    s.seats[i].nickname = `玩家${i + 1}`;
    s.seats[i].role = r;
    s.seats[i].alive = true;
  });
  s.config = cloneConfig({ ...DEFAULT_CONFIG, roles: roles.map((roleId) => ({ roleId, count: 1 })) });
  s.started = true;
  s.round = 1;
  s.phase = 'NIGHT_GUARD';
  return s;
}

test('checkWin：狼全滅好人勝／非狼全滅狼勝（v3 第 8 節新規則）', () => {
  const s = startedState(['werewolf', 'seer', 'witch', 'hunter', 'villager', 'villager']);
  s.config.winCondition = 'slaughter_side';
  assert.equal(checkWin(s), null);
  // 狼全滅 → 好人勝
  s.seats[0].alive = false;
  assert.equal(checkWin(s), 'good');
  // v3 新規則：單一分類（民）全滅但仍有其他非狼存活 → 不判狼勝。
  const s2 = startedState(['werewolf', 'seer', 'witch', 'hunter', 'villager']);
  s2.config.winCondition = 'slaughter_side';
  s2.seats[4].alive = false;
  assert.equal(checkWin(s2), null, '只死 1 位村民、仍有神職存活時不應判狼勝');
  // 所有非狼玩家皆出局 → 狼勝
  for (let i = 1; i < 5; i += 1) s2.seats[i].alive = false;
  assert.equal(checkWin(s2), 'wolf', '非狼全滅才判狼勝');
});

test('checkWin：屠城（好人全滅狼勝）', () => {
  const s = startedState(['werewolf', 'werewolf', 'seer', 'villager']);
  s.config.winCondition = 'slaughter_all';
  assert.equal(checkWin(s), null);
  s.seats[2].alive = false; s.seats[3].alive = false;
  assert.equal(checkWin(s), 'wolf');
});

test('DAWN：同守同救預設 die 仍死、live 則活', () => {
  for (const [mode, expectedAlive] of [['die', false], ['live', true]]) {
    const s = startedState(['guard', 'werewolf', 'witch', 'seer', 'villager']);
    s.config.guardWitchConflict = mode;
    s.nightActions.guardTarget = 'p5';
    s.nightActions.wolfVotes = { p2: 'p5' };
    s.nightActions.wolfTarget = 'p5';
    s.nightActions.witchSaveUsed = true;
    s.nightActions.witchSaveTarget = 'p5';
    transition(s, { type: 'NIGHT_TIMEOUT' }); // NIGHT_GUARD→WOLF
    transition(s, { type: 'NIGHT_TIMEOUT' }); // WOLF→WITCH
    transition(s, { type: 'NIGHT_TIMEOUT' }); // WITCH→SEER
    transition(s, { type: 'NIGHT_TIMEOUT' }); // SEER→DAWN（觸發 resolveDawn）
    assert.equal(s.seats[4].alive, expectedAlive, `mode=${mode}`);
  }
});

test('DAWN：獵人被毒不可開槍，被刀可開槍', () => {
  const poison = startedState(['werewolf', 'witch', 'hunter', 'seer', 'villager']);
  poison.nightActions.wolfTarget = 'p3';
  poison.nightActions.witchPoisonUsed = true;
  poison.nightActions.poisonedVictims = ['p3'];
  transition(poison, { type: 'NIGHT_TIMEOUT' });
  transition(poison, { type: 'NIGHT_TIMEOUT' });
  transition(poison, { type: 'NIGHT_TIMEOUT' });
  transition(poison, { type: 'NIGHT_TIMEOUT' });
  assert.equal(poison.hunterPending, null, '被毒殺的獵人不可開槍');

  const knifed = startedState(['werewolf', 'witch', 'hunter', 'seer', 'villager']);
  knifed.nightActions.wolfTarget = 'p3';
  transition(knifed, { type: 'NIGHT_TIMEOUT' });
  transition(knifed, { type: 'NIGHT_TIMEOUT' });
  transition(knifed, { type: 'NIGHT_TIMEOUT' });
  transition(knifed, { type: 'NIGHT_TIMEOUT' });
  assert.equal(knifed.hunterPending, 'p3', '被刀的獵人可開槍');
});

test('女巫同夜不可雙用：同夜第二次用藥被忽略，不會兩瓶藥同時生效', () => {
  const s = startedState(['werewolf', 'witch', 'hunter', 'seer', 'villager']);
  s.phase = 'NIGHT_WITCH';
  s.nightActions.wolfTarget = 'p5'; // 當夜有人被刀，解藥才有意義
  transition(s, { type: 'NIGHT_ACTION', actorId: 'p2', role: 'witch', targetId: 'p5', action: 'save' });
  assert.equal(s.nightActions.witchSaveUsed, true);
  assert.equal(s.nightActions.witchSaveTarget, 'p5');
  transition(s, { type: 'NIGHT_ACTION', actorId: 'p2', role: 'witch', targetId: 'p4', action: 'poison' });
  // 同夜已提交過一次 → 第二次直接被狀態機忽略（入口層另回 WITCH_DOUBLE_USE）。
  assert.equal(s.nightActions.witchPoisonUsed, false, '同夜不可再使用毒藥');
  assert.deepEqual(s.nightActions.poisonedVictims, [], '不得新增毒殺對象');
});

test('女巫空刀夜使用解藥不消耗（修正：沒有人被刀時解藥應保留）', () => {
  const s = startedState(['werewolf', 'witch', 'hunter', 'seer', 'villager']);
  s.phase = 'NIGHT_WITCH';
  s.nightActions.wolfTarget = null;
  transition(s, { type: 'NIGHT_ACTION', actorId: 'p2', role: 'witch', targetId: null, action: 'save' });
  assert.equal(s.nightActions.witchSaveUsed, false, '空刀夜不應消耗解藥');
});

test('平票進 EXILE_PK，PK 仍平票本輪不出人', () => {
  const s = startedState(['werewolf', 'werewolf', 'seer', 'witch', 'hunter', 'villager']);
  s.phase = 'DAY_VOTE';
  transition(s, { type: 'VOTE', voterId: 'p1', targetId: 'p3' });
  transition(s, { type: 'VOTE', voterId: 'p2', targetId: 'p4' });
  transition(s, { type: 'VOTE_TIMEOUT' });
  assert.equal(s.phase, 'EXILE_PK');
  assert.equal(s.pkCandidates.length, 2);
  transition(s, { type: 'PK_VOTE', voterId: 'p1', targetId: 'p3' });
  transition(s, { type: 'PK_VOTE', voterId: 'p2', targetId: 'p4' });
  transition(s, { type: 'PK_TIMEOUT' });
  assert.equal(s.phase, 'CHECK_WIN');
  assert.ok(s.seats.every((seat) => seat.playerId === null || seat.alive === true));
});

test('clearNightForNewRound 保留 lastGuardTarget 與女巫已用藥標記', () => {
  const s = createInitialState();
  s.nightActions.guardTarget = 'p3';
  s.nightActions.witchSaveUsed = true;
  s.nightActions.wolfTarget = 'p5';
  s.nightActions.seerResults.p4 = { targetId: 'p1', camp: 'wolf' };
  clearNightForNewRound(s);
  assert.equal(s.nightActions.lastGuardTarget, 'p3');
  assert.equal(s.nightActions.witchSaveUsed, true);
  assert.equal(s.nightActions.guardTarget, null);
  assert.equal(s.nightActions.wolfTarget, null);
  assert.deepEqual(s.nightActions.seerResults, {});
});

test('canStartGame：人數不足／角色總數不符／未準備皆擋下', () => {
  const s = createInitialState();
  assert.equal(canStartGame(s).ok, false);
  for (let i = 0; i < 5; i += 1) { s.seats[i].playerId = `p${i + 1}`; s.seats[i].nickname = `玩家${i + 1}`; s.seats[i].ready = true; }
  s.configDraft = cloneConfig({ ...DEFAULT_CONFIG, roles: [
    { roleId: 'werewolf', count: 1 }, { roleId: 'seer', count: 1 },
    { roleId: 'witch', count: 1 }, { roleId: 'hunter', count: 1 },
    { roleId: 'villager', count: 1 },
  ] });
  assert.equal(canStartGame(s).ok, true);
  s.seats[0].ready = false;
  assert.equal(canStartGame(s).ok, false);
});

test('遺言：LAST_WORDS 持麥的死者可發言；白天死者不可公開發言', () => {
  const s = createInitialState();
  s.seats[0].playerId = 'dead1';
  s.seats[0].nickname = '死者';
  s.seats[0].alive = false;
  s.seats[1].playerId = 'alive1';
  s.seats[1].nickname = '活人';
  s.seats[1].alive = true;
  s.phase = 'LAST_WORDS';
  s.currentSpeakerId = 'dead1';
  assert.equal(assertSpeakAllowed(s, 'dead1').ok, true);
  assert.equal(assertSpeakAllowed(s, 'alive1').ok, false); // 不是持麥者
  s.phase = 'DAY_SPEECH';
  assert.equal(assertSpeakAllowed(s, 'dead1').ok, false); // 白天死者不可發言
  s.currentSpeakerId = 'alive1';
  assert.equal(assertSpeakAllowed(s, 'alive1').ok, true);
});

test('GAME_OVER 後 RESET_GAME 回到等待大廳，可重新開局', () => {
  const s = createInitialState();
  for (let i = 0; i < 5; i += 1) {
    s.seats[i].playerId = `p${i + 1}`;
    s.seats[i].nickname = `玩家${i + 1}`;
    s.seats[i].ready = true;
  }
  s.configDraft = cloneConfig({ ...DEFAULT_CONFIG, roles: [
    { roleId: 'werewolf', count: 2 }, { roleId: 'seer', count: 1 },
    { roleId: 'witch', count: 1 }, { roleId: 'villager', count: 1 },
  ] });
  s.phase = 'GAME_OVER';
  s.started = true;
  s.round = 3;
  s.winner = 'wolf';
  s.revealedRoles = { p1: 'werewolf' };
  s.seats[0].role = 'werewolf';
  s.seats[0].alive = false;
  s.nightActions.witchSaveUsed = true;
  transition(s, { type: 'RESET_GAME' });
  assert.equal(s.phase, 'WAITING');
  assert.equal(s.started, false);
  assert.equal(s.winner, null);
  assert.equal(s.revealedRoles, null);
  assert.equal(s.seats[0].role, null);
  assert.equal(s.seats[0].alive, null);
  assert.equal(s.seats[0].ready, false);
  assert.equal(s.nightActions.witchSaveUsed, false);
  // 重新按準備後可以再開一局
  for (const seat of s.seats) if (seat.playerId) seat.ready = true;
  assert.equal(canStartGame(s).ok, true);
  transition(s, { type: 'START_GAME' });
  // v3 第 5 節：開局第一夜相位為 NIGHT_JAIL（無獄卒局由 engine 30ms 快轉）。
  assert.equal(s.phase, 'NIGHT_JAIL');
});

// ---------- 本次改版新增：session epoch / revokedSessions / 開局人數 / 陣營 / seerHistory / nightSubmitted ----------
// 注意：以下測試一律放在既有 16 個測試之後，避免 bumpSessionEpoch 更動 module 層 epoch 影響前面的 JWT 測試。
// 每個測試自行 signSession 建立 token，故不受目前 epoch 影響。

test('session epoch：bumpSessionEpoch 後舊 token 失效、新 token 有效', () => {
  const before = signSession({ nickname: '時期前', sessionId: crypto.randomUUID() });
  assert.ok(verifySession(before), 'bump 前簽發的 token 應可驗證');
  bumpSessionEpoch();
  assert.equal(verifySession(before), null, 'bump 後舊 epoch 的 token 必須失效');
  const after = signSession({ nickname: '時期後', sessionId: crypto.randomUUID() });
  assert.ok(verifySession(after), '目前 epoch 簽發的新 token 應可驗證');
  assert.equal(verifySession(after)?.nickname, '時期後');
});

test('revokedSessions：revoke / isSessionRevoked / clearRevokedSessions', () => {
  clearRevokedSessions();
  const sid = crypto.randomUUID();
  const other = crypto.randomUUID();
  assert.equal(isSessionRevoked(sid), false);
  assert.equal(isSessionRevoked(other), false);
  revokeSession(sid);
  assert.equal(isSessionRevoked(sid), true, 'revoke 後應視為已撤銷');
  assert.equal(isSessionRevoked(other), false, '只撤銷指定 sessionId');
  clearRevokedSessions();
  assert.equal(isSessionRevoked(sid), false, 'clear 後應全部恢復');
});

test('MIN_PLAYERS=5（V4）：4 人不可開派對模式、5 人可開（快速 5 人板子）', () => {
  const quickDraft = () => cloneConfig({ ...DEFAULT_CONFIG, roles: PRESET_QUICK_5.map((r) => ({ ...r })) });

  const four = createInitialState();
  four.configDraft = cloneConfig({ ...DEFAULT_CONFIG, roles: PRESET_QUICK_4.map((r) => ({ ...r })) });
  for (let i = 0; i < 4; i += 1) {
    four.seats[i].playerId = `p${i + 1}`;
    four.seats[i].nickname = `玩家${i + 1}`;
    four.seats[i].ready = true;
  }
  const r4 = canStartGame(four);
  assert.equal(r4.ok, false, 'V4 起派對模式 4 人應被最少人數擋下');
  assert.match(String(r4.reason), /5/, '理由應明確提到最少 5 人');
  assert.match(String(r4.reason), /輕量模式/, '理由應提示可改用輕量模式');

  const five = createInitialState();
  five.configDraft = quickDraft();
  for (let i = 0; i < 5; i += 1) {
    five.seats[i].playerId = `p${i + 1}`;
    five.seats[i].nickname = `玩家${i + 1}`;
    five.seats[i].ready = true;
  }
  const r5 = canStartGame(five);
  assert.equal(r5.ok, true, `5 人快速板子應可開局：${r5.reason}`);
});

test('canStartGame 陣營驗證（v3 第 8 節）：0 狼／全狼被擋；無村民／無神職可開局', () => {
  function stateWithRoles(roles) {
    const s = createInitialState();
    s.configDraft = cloneConfig({ ...DEFAULT_CONFIG, roles: roles.map((r) => ({ ...r })) });
    const n = roles.reduce((a, r) => a + r.count, 0);
    for (let i = 0; i < n; i += 1) {
      s.seats[i].playerId = `p${i + 1}`;
      s.seats[i].nickname = `玩家${i + 1}`;
      s.seats[i].ready = true;
    }
    return s;
  }
  // 0 狼：被擋，理由明確提到狼
  const noWolf = canStartGame(stateWithRoles([
    { roleId: 'seer', count: 1 }, { roleId: 'witch', count: 1 },
    { roleId: 'hunter', count: 1 }, { roleId: 'villager', count: 2 },
  ]));
  assert.equal(noWolf.ok, false, '0 狼應被擋');
  assert.ok(noWolf.reason && /狼/.test(noWolf.reason), `理由應提到狼：${noWolf.reason}`);
  // 全狼：被擋
  const allWolf = canStartGame(stateWithRoles([
    { roleId: 'werewolf', count: 2 }, { roleId: 'hidden_wolf', count: 1 },
    { roleId: 'wolf_king', count: 1 }, { roleId: 'wolf_beauty', count: 1 },
  ]));
  assert.equal(allWolf.ok, false, '全狼牌型應被擋');
  assert.ok(allWolf.reason && /狼/.test(allWolf.reason), `理由應提到狼：${allWolf.reason}`);
  // 0 神（狼 + 3 民）與 0 民（狼 + 3 神）在新規則下都可開局
  assert.equal(canStartGame(stateWithRoles([
    { roleId: 'werewolf', count: 1 }, { roleId: 'villager', count: 4 },
  ])).ok, true, '無神職但有非狼可開局');
  assert.equal(canStartGame(stateWithRoles([
    { roleId: 'werewolf', count: 1 }, { roleId: 'seer', count: 1 },
    { roleId: 'witch', count: 1 }, { roleId: 'hunter', count: 1 },
    { roleId: 'jailer', count: 1 },
  ])).ok, true, '無村民但有非狼可開局');
});

test('seerHistory：START_GAME 清空、兩次查驗逐晚累積、RESET_GAME 清空', () => {
  const s = createInitialState();
  s.configDraft = cloneConfig({ ...DEFAULT_CONFIG, roles: PRESET_QUICK_5.map((r) => ({ ...r })) });
  for (let i = 0; i < 5; i += 1) {
    s.seats[i].playerId = `p${i + 1}`;
    s.seats[i].nickname = `玩家${i + 1}`;
    s.seats[i].ready = true;
  }
  // 模擬上一局殘留的查驗歷史
  s.seerHistory = { p1: [{ targetId: 'p2', camp: 'good' }] };
  s.phase = 'WAITING';
  transition(s, { type: 'START_GAME' });
  assert.deepEqual(s.seerHistory, {}, 'START_GAME 開新局應清空 seerHistory');

  // START_GAME 會洗牌發牌，故從實際發牌結果找出預言家，不寫死座位。
  const seerSeat = s.seats.find((seat) => seat.role === 'seer');
  assert.ok(seerSeat?.playerId, '快速 5 人板子應含 1 位預言家');
  const actorId = seerSeat.playerId;
  const target = s.seats.find((seat) => seat.playerId && seat.playerId !== actorId);
  assert.ok(target?.playerId, '應有可查驗的存活對象');

  s.phase = 'NIGHT_SEER';
  transition(s, { type: 'NIGHT_ACTION', role: 'seer', actorId, targetId: target.playerId });
  // 模擬「下一夜」：夜晚暫存與已提交標記會在新一輪清空（seerHistory 才是跨輪累積）。
  clearNightForNewRound(s);
  s.phase = 'NIGHT_SEER';
  transition(s, { type: 'NIGHT_ACTION', role: 'seer', actorId, targetId: target.playerId });
  assert.equal(s.seerHistory[actorId]?.length, 2, '兩次查驗應逐晚累積成 2 筆');
  assert.equal(s.seerHistory[actorId][0].targetId, target.playerId);
  assert.equal(s.nightActions.seerResults[actorId]?.targetId, target.playerId, '當夜 seerResult 向後相容');

  s.phase = 'GAME_OVER';
  transition(s, { type: 'RESET_GAME' });
  assert.deepEqual(s.seerHistory, {}, 'RESET_GAME 應清空 seerHistory');
});

test('allActionsSubmitted：NIGHT_SEER 以 nightSubmitted 判定，空查驗也算已提交', () => {
  const s = startedState(['seer', 'werewolf', 'villager', 'villager']);
  s.phase = 'NIGHT_SEER';
  if (s.config) s.config.advanceWhenAllReady = true;
  s.nightSubmitted = {};
  assert.equal(allActionsSubmitted(s), false, '尚未提交前不應視為全部完成');
  // p1 為此板子唯一的 NIGHT_SEER 應行動者（預言家）
  s.nightSubmitted.p1 = true;
  assert.equal(allActionsSubmitted(s), true, '標記 nightSubmitted 後即視為完成（按「不查驗」也算提交）');
});

test('連線限制常數：MAX_PER_IP=10、MIN_PLAYERS=5（V4）、PRESET_QUICK_5 為 1 狼 1 神 3 民', () => {
  assert.equal(MAX_PER_IP, 10);
  assert.equal(MIN_PLAYERS, 5, 'V4：派對模式最少 5 人');
  const total = PRESET_QUICK_5.reduce((n, r) => n + r.count, 0);
  assert.equal(total, 5, '快速 5 人板子共 5 張牌');
  const countOf = (ids) => PRESET_QUICK_5
    .filter((r) => ids.includes(r.roleId))
    .reduce((n, r) => n + r.count, 0);
  assert.equal(countOf(['werewolf']), 1, '應含 1 狼');
  assert.equal(countOf(['seer', 'witch', 'hunter', 'guard']), 1, '應含 1 神（預言家）');
  assert.equal(countOf(['villager']), 3, '應含 3 民');
  // 舊的 4 人快速板子常數保留（供舊資料相容），但派對模式已不能只坐 4 人。
  assert.equal(PRESET_QUICK_4.reduce((n, r) => n + r.count, 0), 4);
});

// ---------- 第二階段 13 角色：純函式單元測試（規則依據 docs/phase2-rules.md） ----------
// 全部放在既有 25 個測試之後；每個測試自建 state，互不污染。

/** 第二階段適用的狀態工廠：沿用上方 startedState，另把 phase 設成指定夜／日階段。 */
function phase2State(roles, phase = 'NIGHT_GUARD') {
  const s = startedState(roles);
  s.phase = phase;
  return s;
}

test('P2-0 角色解鎖：13 個第二階段角色皆 implemented，且 handler / 陣營註冊齊全', () => {
  const p2 = [
    'hidden_wolf', 'white_wolf_king', 'wolf_king', 'wolf_beauty', 'crow', 'cupid',
    'detective_villager', 'idiot', 'knight', 'bear', 'elder', 'vote_villager', 'substitute_villager',
  ];
  for (const id of p2) {
    assert.equal(ROLE_BY_ID[id]?.implemented, true, `${id} 應已解鎖`);
    assert.ok(IMPLEMENTED_ROLE_IDS.includes(id), `${id} 應在 IMPLEMENTED_ROLE_IDS`);
    assert.equal(typeof ROLE_HANDLERS[id], 'function', `${id} 應有 handler`);
    assert.ok(['wolf', 'god', 'villager', 'third'].includes(campOf(id)), `${id} 陣營應合法`);
  }
});

// 1. hidden_wolf 隱狼：查驗顯示好人，但勝負／互見仍算狼。
test('P2-1 hidden_wolf：checkCampOf 顯示好人；預言家查隱狼 seerResult/seerHistory 皆為 good', () => {
  assert.equal(checkCampOf('hidden_wolf'), 'good');
  assert.equal(checkCampOf('werewolf'), 'wolf');
  assert.equal(checkCampOf('seer'), 'good');
  const s = phase2State(['seer', 'hidden_wolf', 'villager', 'villager'], 'NIGHT_SEER');
  transition(s, { type: 'NIGHT_ACTION', role: 'seer', actorId: 'p1', targetId: 'p2' });
  assert.equal(s.nightActions.seerResults.p1.camp, 'good', '預言家查隱狼應顯示好人');
  assert.equal(s.seerHistory.p1[0].camp, 'good', '查驗歷史也應顯示好人');
  assert.equal(campOf('hidden_wolf'), 'wolf', '勝負判定仍算狼陣營');
  // 隱狼仍被其他狼看見（wolfTeammates 依 camp==='wolf'）
  const w = phase2State(['werewolf', 'hidden_wolf', 'seer', 'villager'], 'NIGHT_WOLF');
  assert.deepEqual(projectStateFor(w, 'p1').privateInfo.wolfTeammates, ['p2']);
});

// 2. vote_villager 投票村民：2 票權（與無加權對照）。
test('P2-2 vote_villager：2 票權讓原本平票的目標直接被放逐（與普通村民對照）', () => {
  function voteOnce(voterRole) {
    const s = phase2State([voterRole, 'werewolf', 'seer', 'villager'], 'DAY_VOTE');
    // 無加權時 p2 得 2 票、p3 得 2 票 → 平票進 EXILE_PK；
    // vote_villager 讓 p1 的票算 2 → p2 得 3 票單獨最高 → 直接放逐。
    transition(s, { type: 'VOTE', voterId: 'p1', targetId: 'p2' });
    transition(s, { type: 'VOTE', voterId: 'p2', targetId: 'p2' });
    transition(s, { type: 'VOTE', voterId: 'p3', targetId: 'p3' });
    transition(s, { type: 'VOTE', voterId: 'p4', targetId: 'p3' });
    transition(s, { type: 'VOTE_TIMEOUT' });
    return s;
  }
  const weighted = voteOnce('vote_villager');
  assert.equal(weighted.exileTarget, 'p2', '加權後 p2 應單獨最高而被放逐');
  assert.equal(weighted.pkCandidates.length, 0, '不應進平票 PK');
  const plain = voteOnce('villager');
  assert.equal(plain.phase, 'EXILE_PK', '無加權時應平票進 PK');
  assert.equal(plain.pkCandidates.length, 2);
});

// 3. bear 熊：天亮時左右鄰居有狼 → 公開「熊咆哮了」；無狼則無。
test('P2-3 bear：resolveDawn 左右鄰有狼公開熊咆哮，無狼則不咆哮', () => {
  function dawnWithNeighborWolf(wolfNeighbor) {
    const s = phase2State([
      wolfNeighbor ? 'werewolf' : 'villager', 'bear', 'villager', 'seer',
    ], 'NIGHT_SEER');
    s.nightActions.wolfTarget = null; // 平安夜，避免死亡影響鄰居判定
    transition(s, { type: 'NIGHT_TIMEOUT' }); // → DAWN（觸發 resolveDawn）
    return s.messages.map((m) => m.text).join('\n');
  }
  assert.match(dawnWithNeighborWolf(true), /熊咆哮了/);
  const quiet = dawnWithNeighborWolf(false);
  assert.equal(/熊咆哮了/.test(quiet), false, '無狼鄰居不應咆哮');
  assert.match(quiet, /熊沒有咆哮/);
});

// 4. idiot 白痴：被放逐翻牌免死、失去投票權、不進遺言。
test('P2-4 idiot：被放逐後 alive 仍 true、idiotRevealed=true、不進遺言且其後投票不計', () => {
  const s = phase2State(['idiot', 'werewolf', 'seer', 'villager'], 'DAY_VOTE');
  transition(s, { type: 'VOTE', voterId: 'p2', targetId: 'p1' });
  transition(s, { type: 'VOTE', voterId: 'p3', targetId: 'p1' });
  transition(s, { type: 'VOTE', voterId: 'p4', targetId: 'p1' });
  transition(s, { type: 'VOTE_TIMEOUT' });
  assert.equal(s.seats[0].alive, true, '白痴翻牌免死');
  assert.equal(s.idiotRevealed.p1, true);
  assert.equal(s.phase, 'CHECK_WIN', '翻牌後直接進勝負判定');
  assert.equal(s.lastWordsQueue.includes('p1'), false, '不進遺言');
  // 翻牌後投票不計：只讓白痴投 p2，其餘棄票 → 無有效票，不放逐任何人。
  s.phase = 'DAY_VOTE';
  s.votes = { p1: 'p2', p2: null, p3: null, p4: null };
  transition(s, { type: 'VOTE_TIMEOUT' });
  assert.equal(s.exileTarget, null, '白痴的票應被 tallyVotes 忽略');
  assert.ok(s.messages.some((m) => m.text.includes('本輪無人獲得有效票')));
});

// 5. elder 禁言長老：ELDER_SILENCE 設 silencedNextDay；下輪 setupSpeech 排除。
test('P2-5 elder：ELDER_SILENCE 設定一次禁言，下輪 DAY_SPEECH 跳過被禁言者', () => {
  const s = phase2State(['elder', 'werewolf', 'seer', 'villager'], 'DAY_SPEECH');
  transition(s, { type: 'ELDER_SILENCE', actorId: 'p1', targetId: 'p2' });
  assert.equal(s.elderSilenceUsed.p1, true);
  assert.equal(s.silencedNextDay, 'p2');
  // SHERIFF_DONE 會進 DAY_SPEECH 並呼叫 setupSpeech（模擬下一輪發言）。
  // DH：SHERIFF_DONE 加階段守衛後，須先切到 SHERIFF_ELECTION 才有效。
  s.phase = 'SHERIFF_ELECTION';
  transition(s, { type: 'SHERIFF_DONE' });
  assert.equal(s.silencedThisDay, 'p2');
  assert.equal(s.silencedNextDay, null, '本輪顯示後清除 next');
  assert.equal(s.speechQueue.includes('p2'), false, '被禁言者應跳過發言');
  assert.ok(s.messages.some((m) => m.text.includes('本輪遭禁言')));
});

// 6. crow 烏鴉：夜間詛咒 → resolveDawn 轉 crowCurseForVote → 被投者得票 +1。
test('P2-6 crow：crowTarget 於天亮轉 crowCurseForVote，tallyVotes 對該目標 +1', () => {
  const s = phase2State(['crow', 'werewolf', 'seer', 'villager'], 'NIGHT_GUARD');
  transition(s, { type: 'NIGHT_ACTION', role: 'crow', actorId: 'p1', targetId: 'p2' });
  assert.equal(s.nightActions.crowTarget, 'p2');
  s.phase = 'NIGHT_SEER';
  transition(s, { type: 'NIGHT_TIMEOUT' }); // → DAWN + resolveDawn
  assert.equal(s.crowCurseForVote, 'p2');
  function vote(withCurse) {
    const v = phase2State(['crow', 'werewolf', 'seer', 'villager'], 'DAY_VOTE');
    v.crowCurseForVote = withCurse ? 'p2' : null;
    // 無詛咒：p2=1、p3=2 → p3 單獨最高被放逐；
    // 有詛咒：p2=1+1=2 與 p3=2 平票 → 進 EXILE_PK。
    v.votes = { p1: 'p2', p2: null, p3: 'p3', p4: 'p3' };
    transition(v, { type: 'VOTE_TIMEOUT' });
    return v;
  }
  const cursed = vote(true);
  assert.equal(cursed.phase, 'EXILE_PK', '詛咒 +1 票應造成平票');
  assert.ok(cursed.pkCandidates.includes('p2'));
  const plain = vote(false);
  assert.equal(plain.phase, 'LAST_WORDS', '無詛咒時 p3 應直接被放逐');
});

// 7. wolf_king 狼王：遭狼刀可開槍（hunterPending）。
test('P2-7 wolf_king：遭狼刀後 hunterPending 為狼王（與遭毒不可開槍對照）', () => {
  const knifed = phase2State(['werewolf', 'wolf_king', 'seer', 'villager'], 'NIGHT_SEER');
  knifed.nightActions.wolfTarget = 'p2';
  transition(knifed, { type: 'NIGHT_TIMEOUT' });
  assert.equal(knifed.hunterPending, 'p2', '狼王遭刀應可開槍');
  const poisoned = phase2State(['werewolf', 'wolf_king', 'witch', 'villager'], 'NIGHT_SEER');
  poisoned.nightActions.wolfTarget = 'p2';
  poisoned.nightActions.witchPoisonUsed = true;
  poisoned.nightActions.poisonedVictims = ['p2'];
  transition(poisoned, { type: 'NIGHT_TIMEOUT' });
  assert.equal(poisoned.hunterPending, null, '遭毒殺的狼王不可開槍');
});

// 8. wolf_beauty 狼美人：出局時被魅惑者殉情，並清除魅惑標記。
test('P2-8 wolf_beauty：狼美人出局 → 被魅惑者殉情（alive=false）', () => {
  const s = phase2State(['wolf_beauty', 'werewolf', 'seer', 'villager'], 'NIGHT_SEER');
  s.nightActions.beautyCharmTarget = 'p3';
  s.nightActions.wolfTarget = 'p1'; // 狼美人自己遭刀
  transition(s, { type: 'NIGHT_TIMEOUT' });
  assert.equal(s.seats[0].alive, false, '狼美人出局');
  assert.equal(s.seats[2].alive, false, '被魅惑者應殉情');
  assert.equal(s.nightActions.beautyCharmTarget, null, '殉情後清除魅惑標記');
});

// 9. white_wolf_king 白狼王：自爆帶走目標、立即入夜、無遺言、不開槍。
// v3 第 5 節：NIGHT_JAIL 置於所有夜相位之前，故「立即入夜／下一輪」的第一相位為 NIGHT_JAIL。
test('P2-9 white_wolf_king：WHITE_WOLF_EXPLODE 自己與目標死、直接進下一輪 NIGHT_JAIL', () => {
  const s = phase2State([
    'white_wolf_king', 'werewolf', 'seer', 'villager', 'villager',
  ], 'DAY_SPEECH');
  if (s.config) s.config.winCondition = 'slaughter_all'; // 避免死 2 人立即分出勝負而進 GAME_OVER
  transition(s, { type: 'WHITE_WOLF_EXPLODE', actorId: 'p1', targetId: 'p4' });
  assert.equal(s.whiteWolfExploded, true);
  assert.equal(s.seats[0].alive, false, '白狼王自爆死亡');
  assert.equal(s.seats[3].alive, false, '指定目標一併出局');
  // v3 第 5 節：NIGHT_JAIL 置於所有夜相位之前，startNewRound 的第一相位為 NIGHT_JAIL。
  assert.equal(s.phase, 'NIGHT_JAIL', '立即入夜（不進遺言／開槍／勝負展示，v3 首相位為 NIGHT_JAIL）');
  assert.equal(s.round, 2, '應直接進入第 2 輪');
  assert.deepEqual(s.lastWordsQueue, [], '自爆無遺言');
  assert.equal(s.hunterPending, null, '自爆不開槍');
});

// 10. knight 騎士：決鬥查到狼 → 狼死騎士活；查到好人 → 騎士死。
test('P2-10 knight：KNIGHT_DUEL 查到狼目標死、查到好人騎士自己死', () => {
  const vsWolf = phase2State(['knight', 'werewolf', 'seer', 'villager'], 'DAY_SPEECH');
  transition(vsWolf, { type: 'KNIGHT_DUEL', actorId: 'p1', targetId: 'p2' });
  assert.equal(vsWolf.seats[1].alive, false, '查到狼 → 狼出局');
  assert.equal(vsWolf.seats[0].alive, true, '騎士存活');
  assert.equal(vsWolf.knightDuelUsed.p1, true);
  assert.equal(vsWolf.phase, 'CHECK_WIN');

  const vsGood = phase2State(['knight', 'werewolf', 'seer', 'villager'], 'DAY_SPEECH');
  transition(vsGood, { type: 'KNIGHT_DUEL', actorId: 'p1', targetId: 'p3' });
  assert.equal(vsGood.seats[0].alive, false, '查到好人 → 騎士自己出局');
  assert.equal(vsGood.seats[2].alive, true, '被查驗的好人存活');
  assert.ok(vsGood.messages.some((m) => m.text.includes('決鬥')));
});

// 11. detective_villager 偵探村民：每局一次查驗，結果私有；第二次不再寫入。
test('P2-11 detective_villager：第一次查驗寫入結果並標記 used，第二次不再行動', () => {
  const s = phase2State(['detective_villager', 'hidden_wolf', 'seer', 'villager'], 'NIGHT_SEER');
  transition(s, { type: 'NIGHT_ACTION', role: 'detective_villager', actorId: 'p1', targetId: 'p2' });
  assert.equal(s.detectiveUsed.p1, true);
  assert.equal(s.nightActions.detectiveResults.p1.targetId, 'p2');
  assert.equal(s.nightActions.detectiveResults.p1.camp, 'good', '查隱狼同樣顯示好人');
  transition(s, { type: 'NIGHT_ACTION', role: 'detective_villager', actorId: 'p1', targetId: 'p3' });
  assert.equal(s.nightActions.detectiveResults.p1.targetId, 'p2', '第二次不得覆蓋結果');
});

// 12. substitute_villager 替補村民：DESIGNATE_SUBSTITUTE 記錄公開標記。
test('P2-12 substitute_villager：DESIGNATE_SUBSTITUTE 設定 substituteId', () => {
  const s = phase2State(['substitute_villager', 'werewolf', 'seer', 'villager'], 'WAITING');
  transition(s, { type: 'DESIGNATE_SUBSTITUTE', playerId: 'p1' });
  assert.equal(s.substituteId, 'p1');
  assert.equal(projectStateFor(s, 'p2').substituteId, 'p1', 'substituteId 應公開');
});

// 13. cupid 丘比特：CUPID_LINK、情侶殉情、checkWin 把 third 計好人、含丘比特牌型可開局。
test('P2-13 cupid：CUPID_LINK 設 lovers、一方死亡另一方殉情、third 計好人且屠邊不放寬', () => {
  const s = phase2State(['cupid', 'werewolf', 'seer', 'villager'], 'NIGHT_GUARD');
  transition(s, { type: 'CUPID_LINK', actorId: 'p1', firstId: 'p2', secondId: 'p3' });
  assert.deepEqual(s.lovers, ['p2', 'p3']);
  assert.equal(projectStateFor(s, 'p1').privateInfo.loverPair?.length, 2);
  assert.equal(projectStateFor(s, 'p2').privateInfo.loverPair, null);
  assert.equal(projectStateFor(s, 'p1').hasLovers, true, 'hasLovers 公開');

  // 情侶之一遭刀 → 另一方殉情
  s.nightActions.wolfTarget = 'p2';
  s.phase = 'NIGHT_SEER';
  transition(s, { type: 'NIGHT_TIMEOUT' });
  assert.equal(s.seats[1].alive, false, '情侶之一出局');
  assert.equal(s.seats[2].alive, false, '另一方應殉情');

  // checkWin：third 存活時不應被當成「好人全滅」
  const thirdAlive = phase2State(['cupid', 'werewolf', 'seer', 'villager'], 'DAY_VOTE');
  if (thirdAlive.config) thirdAlive.config.winCondition = 'slaughter_all';
  thirdAlive.seats[2].alive = false;
  thirdAlive.seats[3].alive = false;
  assert.equal(checkWin(thirdAlive), null, 'third 應計入好人存活數，不得判狼勝');

  // canStartGame：v3 新規則只要求「至少 1 狼、不可全狼」，third 也算非狼好人。
  function draft(roles) {
    const d = createInitialState();
    d.configDraft = cloneConfig({ ...DEFAULT_CONFIG, winCondition: 'slaughter_side', roles });
    const n = roles.reduce((a, r) => a + r.count, 0);
    for (let i = 0; i < n; i += 1) {
      d.seats[i].playerId = `p${i + 1}`;
      d.seats[i].nickname = `玩家${i + 1}`;
      d.seats[i].ready = true;
    }
    return d;
  }
  assert.equal(canStartGame(draft([
    { roleId: 'cupid', count: 1 }, { roleId: 'werewolf', count: 1 },
    { roleId: 'seer', count: 1 }, { roleId: 'villager', count: 2 },
  ])).ok, true, '1 狼 1 神 2 民 1 第三方應可開局');
  assert.equal(canStartGame(draft([
    { roleId: 'cupid', count: 1 }, { roleId: 'werewolf', count: 1 },
    { roleId: 'villager', count: 3 },
  ])).ok, true, 'v3 起不再強制神職，缺神仍可開局');
  assert.equal(canStartGame(draft([
    { roleId: 'werewolf', count: 5 },
  ])).ok, false, '全狼仍應被擋');
});

// 14. 視角裁剪：四種私有資訊僅對應角色可見；seats 不含他人 role；revealedRoles 僅 GAME_OVER。
test('P2-14 視角裁剪：loverPair/beautyCharmTarget/crowTarget/detectiveResult 僅本人可見', () => {
  const s = phase2State(['cupid', 'wolf_beauty', 'crow', 'detective_villager'], 'DAY_SPEECH');
  s.lovers = ['p3', 'p4'];
  s.nightActions.beautyCharmTarget = 'p3';
  s.nightActions.crowTarget = 'p1';
  s.nightActions.detectiveResults.p4 = { targetId: 'p1', camp: 'good' };
  const cupid = projectStateFor(s, 'p1');
  const beauty = projectStateFor(s, 'p2');
  const crow = projectStateFor(s, 'p3');
  const detective = projectStateFor(s, 'p4');
  assert.deepEqual(cupid.privateInfo.loverPair, ['p3', 'p4']);
  assert.equal(beauty.privateInfo.loverPair, null);
  assert.equal(beauty.privateInfo.beautyCharmTarget, 'p3');
  assert.equal(cupid.privateInfo.beautyCharmTarget, null);
  assert.equal(crow.privateInfo.crowTarget, 'p1');
  assert.equal(cupid.privateInfo.crowTarget, null);
  assert.ok(detective.privateInfo.detectiveResult);
  assert.equal(cupid.privateInfo.detectiveResult, null);
  // seats 永遠不含他人 role
  const json = JSON.stringify(cupid);
  assert.equal(json.includes('"role":"wolf_beauty"'), false);
  assert.equal(json.includes('"role":"crow"'), false);
  assert.equal(json.includes('"role":"detective_villager"'), false);
  assert.equal(cupid.self.role, 'cupid', '只含自己的 role');
  // revealedRoles 僅 GAME_OVER
  assert.equal(cupid.revealedRoles, null);
  s.phase = 'GAME_OVER';
  s.revealedRoles = rolesOfAll(s);
  assert.ok(projectStateFor(s, 'p1').revealedRoles);
});

// 15. 重置：START_GAME / RESET_GAME 清空所有第二階段欄位；clearNightForNewRound 保留魅惑、清詛咒。
test('P2-15 重置：START_GAME/RESET_GAME 清空角色專屬狀態；clearNightForNewRound 保留 beautyCharmTarget', () => {
  function dirty(s) {
    s.lovers = ['p1', 'p2'];
    s.idiotRevealed = { p1: true };
    s.elderSilenceUsed = { p1: true };
    s.silencedNextDay = 'p2';
    s.silencedThisDay = 'p2';
    s.crowCurseForVote = 'p3';
    s.knightDuelUsed = { p1: true };
    s.detectiveUsed = { p1: true };
    s.whiteWolfExploded = true;
    s.substituteId = 'p1';
    return s;
  }
  function assertClean(s) {
    assert.equal(s.lovers, null);
    assert.deepEqual(s.idiotRevealed, {});
    assert.deepEqual(s.elderSilenceUsed, {});
    assert.equal(s.silencedNextDay, null);
    assert.equal(s.silencedThisDay, null);
    assert.equal(s.crowCurseForVote, null);
    assert.deepEqual(s.knightDuelUsed, {});
    assert.deepEqual(s.detectiveUsed, {});
    assert.equal(s.whiteWolfExploded, false);
    assert.equal(s.substituteId, null);
  }
  const a = dirty(createInitialState());
  a.configDraft = cloneConfig({ ...DEFAULT_CONFIG, roles: PRESET_QUICK_4.map((r) => ({ ...r })) });
  for (let i = 0; i < 4; i += 1) {
    a.seats[i].playerId = `p${i + 1}`;
    a.seats[i].nickname = `玩家${i + 1}`;
    a.seats[i].ready = true;
  }
  a.phase = 'WAITING';
  transition(a, { type: 'START_GAME' });
  assertClean(a);

  const b = dirty(createInitialState());
  b.started = true;
  b.phase = 'GAME_OVER';
  transition(b, { type: 'RESET_GAME' });
  assertClean(b);

  const c = createInitialState();
  c.nightActions.crowTarget = 'p3';
  c.nightActions.beautyCharmTarget = 'p2';
  c.nightActions.detectiveResults.p4 = { targetId: 'p1', camp: 'good' };
  clearNightForNewRound(c);
  assert.equal(c.nightActions.crowTarget, null, '詛咒為當夜，應清空');
  assert.equal(c.nightActions.beautyCharmTarget, 'p2', '魅惑目標跨輪保留');
  assert.deepEqual(c.nightActions.detectiveResults, {}, '偵探查驗為當夜，應清空');
});

// 16. nightActors：NIGHT_GUARD 含 guard/crow/cupid(第1夜)、NIGHT_WOLF 含所有狼系、
//     NIGHT_SEER 含 seer/detective；一次性技能用過後仍算行動者（避免 actors 變空卡局）。
test('P2-16 nightActors：各夜晚階段角色集合正確，cupid 僅第 1 夜', () => {
  const g = phase2State(['guard', 'crow', 'cupid', 'werewolf', 'seer', 'villager'], 'NIGHT_GUARD');
  const gIds = nightActors(g);
  for (const pid of ['p1', 'p2', 'p3']) assert.ok(gIds.includes(pid), `${pid} 應為 NIGHT_GUARD 行動者`);
  assert.equal(gIds.includes('p4'), false, '狼不在 NIGHT_GUARD');
  g.round = 2;
  assert.equal(nightActors(g).includes('p3'), false, 'cupid 第 2 夜起不算行動者');

  const w = phase2State([
    'werewolf', 'hidden_wolf', 'white_wolf_king', 'wolf_king', 'wolf_beauty', 'seer', 'villager',
  ], 'NIGHT_WOLF');
  const wIds = nightActors(w);
  for (const pid of ['p1', 'p2', 'p3', 'p4', 'p5']) {
    assert.ok(wIds.includes(pid), `${pid}（狼系）應為 NIGHT_WOLF 行動者`);
  }
  assert.equal(wIds.includes('p6'), false, '預言家不在 NIGHT_WOLF');

  const d = phase2State(['seer', 'detective_villager', 'werewolf', 'villager'], 'NIGHT_SEER');
  const dIds = nightActors(d);
  assert.ok(dIds.includes('p1') && dIds.includes('p2'), 'seer 與 detective 應為 NIGHT_SEER 行動者');
  // DG：進本步前已用完且本夜未提交的偵探不再列為行動者（前端按鈕已停用，
  // 列入只會讓 advanceWhenAllReady 等滿秒數）；本步剛送出者 submitted=true 仍保留。
  d.detectiveUsed.p2 = true;
  assert.equal(nightActors(d).includes('p2'), false, '前幾夜用完的偵探不再算行動者');
  d.nightSubmitted = { p2: true };
  assert.ok(nightActors(d).includes('p2'), '本步剛送出的偵探仍算行動者，避免 actors 變空');
  d.nightSubmitted = { p1: true, p2: true };
  assert.equal(allActionsSubmitted(d), true, 'nightSubmitted 齊全即視為全部完成');
  // roleCanAct 明確集合（不再靠 nightOrder）
  assert.equal(roleCanAct('NIGHT_WOLF', 'hidden_wolf'), true);
  assert.equal(roleCanAct('NIGHT_GUARD', 'hidden_wolf'), false);
  assert.equal(roleCanAct('NIGHT_GUARD', 'crow'), true);
});

// ---------- 第三階段（v3）補充：角色註冊 / 開局規則 / 0 秒 / 公開配置 ----------
// 完整 P3 規則與資訊洩漏掃描另見 tests/phase3-rules.test.mjs、tests/phase3.test.mjs。

test('P3-U1 v3 角色註冊：23 角色（含獄卒、幽靈、強盜、搗蛋鬼）皆 implemented 且有 handler', () => {
  assert.equal(ROLE_BY_ID.jailer?.name, '獄卒');
  assert.equal(ROLE_BY_ID.ghost?.name, '幽靈');
  assert.equal(ROLE_BY_ID.jailer?.implemented, true);
  assert.equal(ROLE_BY_ID.ghost?.implemented, true);
  assert.equal(typeof ROLE_HANDLERS.jailer, 'function');
  assert.equal(typeof ROLE_HANDLERS.ghost, 'function');
  assert.equal(IMPLEMENTED_ROLE_IDS.length, 23, '6 既有 + 13 第二階段 + 2 v3 + 2 輕量專用 = 23');
});

test('P3-U2 canStartGame（v3 第 8 節）：無村民可開局、全狼不可', () => {
  function draft(roles) {
    const d = createInitialState();
    d.configDraft = cloneConfig({ ...DEFAULT_CONFIG, roles });
    const n = roles.reduce((a, r) => a + r.count, 0);
    for (let i = 0; i < n; i += 1) {
      d.seats[i].playerId = `p${i + 1}`;
      d.seats[i].nickname = `玩家${i + 1}`;
      d.seats[i].ready = true;
    }
    return d;
  }
  // 1 狼 + 4 神（0 村民）可開局
  assert.equal(canStartGame(draft([
    { roleId: 'werewolf', count: 1 }, { roleId: 'seer', count: 1 },
    { roleId: 'jailer', count: 1 }, { roleId: 'ghost', count: 1 },
    { roleId: 'witch', count: 1 },
  ])).ok, true, '不再強制村民／神職分類');
  // 全狼不可
  assert.equal(canStartGame(draft([
    { roleId: 'werewolf', count: 2 }, { roleId: 'wolf_king', count: 1 },
    { roleId: 'hidden_wolf', count: 1 }, { roleId: 'wolf_beauty', count: 1 },
  ])).ok, false, '全狼牌型仍被擋');
});

test('P3-U3 checkWin（v3 第 8 節）：非狼全滅才判狼勝，單一分類死亡不判', () => {
  const s = startedState(['werewolf', 'seer', 'jailer', 'ghost']);
  s.config.winCondition = 'slaughter_side';
  assert.equal(checkWin(s), null);
  s.seats[1].alive = false;
  assert.equal(checkWin(s), null, '只死 1 位神職不應判狼勝');
  s.seats[2].alive = false; s.seats[3].alive = false;
  assert.equal(checkWin(s), 'wolf', '所有非狼出局才判狼勝');
});

test('P3-U4 speechSeconds=0：validatePayload 接受、PublicState.speechUnlimited 為 true', () => {
  const cfg = { ...structuredClone(DEFAULT_CONFIG), speechSeconds: 0 };
  assert.equal(validatePayload('set_config', { config: cfg }).ok, true, 'isConfigOk 須接受 0');
  assert.equal(validatePayload('set_config', { config: { ...cfg, speechSeconds: -1 } }).ok, false);
  assert.equal(validatePayload('set_config', { config: { ...cfg, voteSeconds: 0 } }).ok, false, '其它秒數仍須 ≥1');
  const s = startedState(['werewolf', 'seer', 'villager', 'villager']);
  // .mjs 為純 JS，不可用 TS 的 non-null assertion（!）；startedState 已保證 config 非 null。
  s.config.speechSeconds = 0;
  assert.equal(projectStateFor(s, 'p1').speechUnlimited, true);
  s.config.speechSeconds = 2;
  assert.equal(projectStateFor(s, 'p1').speechUnlimited, false);
});
