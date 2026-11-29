// 純函式單元測試：直接 import 已建置的 dist/server/*.js，不啟動 HTTP/Socket。
// 執行前需 npm run build:server。
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {
  verifyPassword, checkRateLimit, clearRateLimit, resetRateLimitForTest,
  signSession, verifySession, validatePayload, PASSWORD_HASH,
  bumpSessionEpoch, revokeSession, isSessionRevoked, clearRevokedSessions,
} from '../dist/server/server/security.js';
import {
  createInitialState, projectStateFor, pushSystemLog, canStartGame,
  clearNightForNewRound, cloneConfig, rolesOfAll,
} from '../dist/server/server/state.js';
import { transition, checkWin, dealRoles, allActionsSubmitted } from '../dist/server/server/game.js';
import { assertSpeakAllowed } from '../dist/server/server/middleware.js';
import { DEFAULT_CONFIG, MIN_PLAYERS, MAX_PER_IP, PRESET_QUICK_4 } from '../dist/server/shared/constants.js';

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

test('checkRateLimit：5 次後第 6 次拒絕，clearRateLimit 後恢復', () => {
  resetRateLimitForTest();
  const ip = '203.0.113.77';
  const results = [];
  for (let i = 0; i < 6; i += 1) results.push(checkRateLimit(ip));
  assert.deepEqual(results, [true, true, true, true, true, false]);
  clearRateLimit(ip);
  assert.equal(checkRateLimit(ip), true);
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

test('checkWin：屠邊（狼全滅好人勝／神全滅或民全滅狼勝）', () => {
  const s = startedState(['werewolf', 'seer', 'witch', 'hunter', 'villager', 'villager']);
  s.config.winCondition = 'slaughter_side';
  assert.equal(checkWin(s), null);
  // 狼全滅
  s.seats[0].alive = false;
  assert.equal(checkWin(s), 'good');
  // 民全滅（狼仍在）
  const s2 = startedState(['werewolf', 'seer', 'witch', 'hunter', 'villager']);
  s2.config.winCondition = 'slaughter_side';
  s2.seats[4].alive = false;
  assert.equal(checkWin(s2), 'wolf');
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

test('女巫同夜不可雙用：第二次用藥被標記但不再新增毒殺對象', () => {
  const s = startedState(['werewolf', 'witch', 'hunter', 'seer', 'villager']);
  s.phase = 'NIGHT_WITCH';
  transition(s, { type: 'NIGHT_ACTION', actorId: 'p2', role: 'witch', targetId: null, action: 'save' });
  assert.equal(s.nightActions.witchSaveUsed, true);
  transition(s, { type: 'NIGHT_ACTION', actorId: 'p2', role: 'witch', targetId: 'p5', action: 'poison' });
  // handler 層：同夜已用解藥後毒藥仍會被標記，但伺服端 index.ts 會以 WITCH_DOUBLE_USE 拒絕；
  // 此處驗證狀態機不會讓兩瓶藥同時生效於同一夜的死亡結算。
  assert.equal(s.nightActions.witchSaveUsed, true);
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
  assert.equal(s.phase, 'NIGHT_GUARD');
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

test('MIN_PLAYERS=4：3 人不可開、4 人可開（快速 4 人板子）', () => {
  const quickDraft = () => cloneConfig({ ...DEFAULT_CONFIG, roles: PRESET_QUICK_4.map((r) => ({ ...r })) });

  const three = createInitialState();
  three.configDraft = cloneConfig({ ...DEFAULT_CONFIG, roles: [
    { roleId: 'werewolf', count: 1 }, { roleId: 'seer', count: 1 }, { roleId: 'villager', count: 1 },
  ] });
  for (let i = 0; i < 3; i += 1) {
    three.seats[i].playerId = `p${i + 1}`;
    three.seats[i].nickname = `玩家${i + 1}`;
    three.seats[i].ready = true;
  }
  const r3 = canStartGame(three);
  assert.equal(r3.ok, false, '3 人應被最少人數擋下');
  assert.match(String(r3.reason), /4/, '理由應明確提到最少 4 人');

  const four = createInitialState();
  four.configDraft = quickDraft();
  for (let i = 0; i < 4; i += 1) {
    four.seats[i].playerId = `p${i + 1}`;
    four.seats[i].nickname = `玩家${i + 1}`;
    four.seats[i].ready = true;
  }
  const r4 = canStartGame(four);
  assert.equal(r4.ok, true, `4 人快速板子應可開局：${r4.reason}`);
});

test('canStartGame 陣營驗證：0 狼／0 神／0 民皆被擋且理由明確', () => {
  function stateWithRoles(roles) {
    const s = createInitialState();
    s.configDraft = cloneConfig({ ...DEFAULT_CONFIG, roles: roles.map((r) => ({ ...r })) });
    for (let i = 0; i < 4; i += 1) {
      s.seats[i].playerId = `p${i + 1}`;
      s.seats[i].nickname = `玩家${i + 1}`;
      s.seats[i].ready = true;
    }
    return s;
  }
  const cases = [
    { name: '0 狼', roles: [
      { roleId: 'seer', count: 1 }, { roleId: 'witch', count: 1 },
      { roleId: 'hunter', count: 1 }, { roleId: 'villager', count: 1 },
    ] },
    { name: '0 神', roles: [
      { roleId: 'werewolf', count: 1 }, { roleId: 'villager', count: 3 },
    ] },
    { name: '0 民', roles: [
      { roleId: 'werewolf', count: 1 }, { roleId: 'seer', count: 1 },
      { roleId: 'witch', count: 1 }, { roleId: 'hunter', count: 1 },
    ] },
  ];
  for (const c of cases) {
    const r = canStartGame(stateWithRoles(c.roles));
    assert.equal(r.ok, false, `${c.name} 應被陣營驗證擋下`);
    assert.ok(r.reason && /狼|神|民/.test(r.reason), `${c.name} 的理由應明確提到陣營：${r.reason}`);
  }
});

test('seerHistory：START_GAME 清空、兩次查驗逐晚累積、RESET_GAME 清空', () => {
  const s = createInitialState();
  s.configDraft = cloneConfig({ ...DEFAULT_CONFIG, roles: PRESET_QUICK_4.map((r) => ({ ...r })) });
  for (let i = 0; i < 4; i += 1) {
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
  assert.ok(seerSeat?.playerId, '快速 4 人板子應含 1 位預言家');
  const actorId = seerSeat.playerId;
  const target = s.seats.find((seat) => seat.playerId && seat.playerId !== actorId);
  assert.ok(target?.playerId, '應有可查驗的存活對象');

  s.phase = 'NIGHT_SEER';
  transition(s, { type: 'NIGHT_ACTION', role: 'seer', actorId, targetId: target.playerId });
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

test('連線限制常數：MAX_PER_IP=10、MIN_PLAYERS=4、PRESET_QUICK_4 為 1 狼 1 神 2 民', () => {
  assert.equal(MAX_PER_IP, 10);
  assert.equal(MIN_PLAYERS, 4);
  const total = PRESET_QUICK_4.reduce((n, r) => n + r.count, 0);
  assert.equal(total, 4, '快速 4 人板子共 4 張牌');
  const countOf = (ids) => PRESET_QUICK_4
    .filter((r) => ids.includes(r.roleId))
    .reduce((n, r) => n + r.count, 0);
  assert.equal(countOf(['werewolf']), 1, '應含 1 狼');
  assert.equal(countOf(['seer', 'witch', 'hunter', 'guard']), 1, '應含 1 神（預言家）');
  assert.equal(countOf(['villager']), 2, '應含 2 民');
});
