// 第三階段（v3）純函式規則測試 + 資訊洩漏原始碼掃描。
// 依據：docs/phase3-rules.md（唯一規則契約）；既有 docs/phase2-rules.md 除覆寫外仍有效。
// 密碼一律由 process.env.TEST_PASSWORD 注入，本檔／log／註解皆不含密碼明文。
// 注意：本檔部分測試直接讀 server/*.ts 原始碼做靜態掃描（契約 2.4 明確要求），
// 以及讀 server/game.ts 的 pushSystemLog 字串；其餘皆為 dist/server/*.js 的純函式驗證。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import {
  transition, checkWin,
} from '../dist/server/server/game.js';
import {
  createInitialState, canStartGame, projectStateFor, clearNightForNewRound,
  cloneConfig, pushMessage, getJailedTarget, isJailed,
} from '../dist/server/server/state.js';
import { ROLE_HANDLERS, nightActors } from '../dist/server/server/roleHandlers.js';
import { validatePayload } from '../dist/server/server/security.js';
import { ROLE_DEFS, DEFAULT_CONFIG, ROLE_BY_ID } from '../dist/server/shared/constants.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const serverFile = (name) => path.join(ROOT, 'server', name);

/** 建立已開局、角色手動指定、全員準備的狀態（純函式結算用）。 */
function gameState(roleIds, opts = {}) {
  const s = createInitialState();
  const counts = new Map();
  for (const r of roleIds) counts.set(r, (counts.get(r) ?? 0) + 1);
  s.config = structuredClone(DEFAULT_CONFIG);
  s.config.roles = [...counts].map(([roleId, count]) => ({ roleId, count }));
  s.config.advanceWhenAllReady = opts.advanceWhenAllReady ?? false;
  s.config.winCondition = opts.winCondition ?? 'slaughter_all';
  s.config.speechSeconds = opts.speechSeconds ?? 1;
  s.started = true;
  s.phase = opts.phase ?? 'NIGHT_GUARD';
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

/** 建立 WAITING 大廳、N 人入座全準備、指定 configDraft 的狀態。 */
function lobbyDraft(roles, n = roles.reduce((a, r) => a + r.count, 0)) {
  const s = createInitialState();
  s.configDraft = cloneConfig({ ...DEFAULT_CONFIG, roles });
  for (let i = 0; i < n; i += 1) {
    s.seats[i].playerId = `p${i + 1}`;
    s.seats[i].nickname = `玩家${i + 1}`;
    s.seats[i].ready = true;
  }
  return s;
}

// ---------------------------------------------------------------------------
// 1. 角色註冊（23 個角色，含 2 輕量專用）
// ---------------------------------------------------------------------------
test('P3-1 v3 角色註冊：共 23 角色（19 既有 + 獄卒 + 幽靈 + 強盜 + 搗蛋鬼）且皆有 handler', () => {
  assert.equal(ROLE_DEFS.length, 23, '6 + 13 + 2 + 2 輕量專用 = 23 個角色');
  assert.equal(ROLE_BY_ID.jailer?.name, '獄卒');
  assert.equal(ROLE_BY_ID.jailer?.camp, 'god');
  assert.equal(ROLE_BY_ID.jailer?.implemented, true);
  assert.equal(ROLE_BY_ID.ghost?.name, '幽靈');
  assert.equal(ROLE_BY_ID.ghost?.camp, 'god');
  assert.equal(ROLE_BY_ID.ghost?.implemented, true);
  assert.equal(typeof ROLE_HANDLERS.jailer, 'function');
  assert.equal(typeof ROLE_HANDLERS.ghost, 'function');
  assert.equal(Object.keys(ROLE_HANDLERS).length, 23, '23 個角色皆須有 handler');
});

// ---------------------------------------------------------------------------
// 2. 獄卒（第 5 節）
// ---------------------------------------------------------------------------
test('P3-2 獄卒：NIGHT_JAIL 關押寫入 jailTarget，空關合法，目標僅獄卒本人可見', () => {
  const s = gameState(['jailer', 'werewolf', 'seer', 'villager'], { phase: 'NIGHT_JAIL' });
  assert.ok(nightActors(s).includes('p1'), 'NIGHT_JAIL 僅獄卒為行動者');
  assert.equal(nightActors(s).includes('p2'), false, '狼不在 NIGHT_JAIL');
  transition(s, { type: 'NIGHT_ACTION', role: 'jailer', actorId: 'p1', targetId: 'p2' });
  assert.equal(s.nightActions.jailTarget, 'p2');
  assert.equal(getJailedTarget(s), 'p2');
  assert.equal(isJailed(s, 'p2'), true);
  assert.equal(isJailed(s, 'p1'), false);
  assert.equal(projectStateFor(s, 'p1').privateInfo.jailTarget, 'p2', '僅獄卒看得到關押對象');
  assert.equal(projectStateFor(s, 'p2').privateInfo.jailTarget, null);
  assert.equal(projectStateFor(s, 'p3').privateInfo.jailTarget, null);
  // 空關合法（模擬下一夜重新提交：同一夜只能提交一次）
  s.nightSubmitted = {};
  transition(s, { type: 'NIGHT_ACTION', role: 'jailer', actorId: 'p1', targetId: null });
  assert.equal(s.nightActions.jailTarget, null);
});

test('P3-3 獄卒：不可連續兩晚關同一人；clearNightForNewRound 保留 lastJailTarget', () => {
  const s = gameState(['jailer', 'werewolf', 'seer', 'villager'], { phase: 'NIGHT_JAIL' });
  transition(s, { type: 'NIGHT_ACTION', role: 'jailer', actorId: 'p1', targetId: 'p2' });
  assert.equal(s.nightActions.jailTarget, 'p2');
  // 進下一輪：lastJailTarget 記住 p2
  clearNightForNewRound(s);
  assert.equal(s.nightActions.jailTarget, null);
  assert.equal(s.nightActions.lastJailTarget, 'p2', '上一夜關押對象須跨輪保留');
  assert.equal(projectStateFor(s, 'p1').privateInfo.jailLastTarget, 'p2');
  // 再關同一人 → 視為空關
  transition(s, { type: 'NIGHT_ACTION', role: 'jailer', actorId: 'p1', targetId: 'p2' });
  assert.equal(s.nightActions.jailTarget, null, '不可連關同一人');
  // 換人之後可正常關押（同一夜只能提交一次，這裡清掉已提交標記模擬重新提交）
  s.nightSubmitted = {};
  transition(s, { type: 'NIGHT_ACTION', role: 'jailer', actorId: 'p1', targetId: 'p3' });
  assert.equal(s.nightActions.jailTarget, 'p3');
});

test('P3-4 獄卒：被關押者免疫狼刀（resolveDawn 不列入當夜死者）', () => {
  // 被關押者同時是狼刀目標 → 當夜不應死亡
  const jailed = gameState(['jailer', 'werewolf', 'seer', 'villager'], { phase: 'NIGHT_SEER' });
  jailed.nightActions.jailTarget = 'p3';
  jailed.nightActions.wolfTarget = 'p3';
  transition(jailed, { type: 'NIGHT_TIMEOUT' }); // → DAWN + resolveDawn
  assert.equal(jailed.seats[2].alive, true, '被關押者應免疫狼刀');
  assert.equal(jailed.killedTonight.includes('p3'), false);

  // 對照：未被關押時同一目標會死
  const free = gameState(['jailer', 'werewolf', 'seer', 'villager'], { phase: 'NIGHT_SEER' });
  free.nightActions.wolfTarget = 'p3';
  transition(free, { type: 'NIGHT_TIMEOUT' });
  assert.equal(free.seats[2].alive, false, '未關押時狼刀應生效');
});

test('P3-5 獄卒：被關押者女巫毒藥仍可毒死（防禦只擋攻擊不擋毒）', () => {
  const s = gameState(['jailer', 'werewolf', 'witch', 'villager'], { phase: 'NIGHT_SEER' });
  s.nightActions.jailTarget = 'p4';
  s.nightActions.witchPoisonUsed = true;
  s.nightActions.poisonedVictims = ['p4'];
  transition(s, { type: 'NIGHT_TIMEOUT' });
  assert.equal(s.seats[3].alive, false, '毒藥仍可毒死被關押者');
});

// ---------------------------------------------------------------------------
// 3. 本局角色配置公開（第 1 節）
// ---------------------------------------------------------------------------
test('P3-6 publicRoleConfig：開局產生具體角色名+數量，不含任何 playerId→role 對應', () => {
  const s = lobbyDraft([
    { roleId: 'werewolf', count: 1 }, { roleId: 'seer', count: 1 },
    { roleId: 'jailer', count: 1 }, { roleId: 'ghost', count: 1 },
    { roleId: 'villager', count: 1 },
  ]);
  assert.equal(canStartGame(s).ok, true);
  transition(s, { type: 'START_GAME' });
  assert.ok(Array.isArray(s.publicRoleConfig), 'START_GAME 應產生 publicRoleConfig');
  assert.equal(s.publicRoleConfig.length, 5, '5 種角色各 1 張');
  for (const r of s.publicRoleConfig) {
    assert.deepEqual(Object.keys(r).sort(), ['count', 'name', 'roleId'], '每個項目只有板子組成欄位');
    assert.ok(r.count > 0);
    assert.equal(r.name, ROLE_BY_ID[r.roleId]?.name, `應為具體角色名：${r.roleId}`);
  }
  // 不含 playerId → role 對應（不可推斷誰拿到什麼）
  const json = JSON.stringify(s.publicRoleConfig);
  assert.equal(json.includes('playerId'), false);
  assert.equal(json.includes('p1'), false);
  assert.equal(json.includes('revealedRoles'), false);
  // 全體可見
  for (const pid of ['p1', 'p2', 'p3', 'p4', 'p5']) {
    const pub = projectStateFor(s, pid);
    assert.equal(pub.publicRoleConfig.length, 5, `${pid} 應看得到公開板子`);
    assert.equal(pub.revealedRoles, null, '開局中 revealedRoles 必為 null');
  }
  // GAME_OVER / RESET_GAME 後清空
  s.phase = 'GAME_OVER';
  transition(s, { type: 'RESET_GAME' });
  assert.deepEqual(s.publicRoleConfig, [], '回大廳應清空 publicRoleConfig');
});

test('P3-7 publicRoleConfig：開局後清空大廳聊天訊息（不帶進對局）', () => {
  const s = lobbyDraft([{ roleId: 'werewolf', count: 1 }, { roleId: 'villager', count: 3 }]);
  pushMessage(s, { channel: 'lobby_chat', senderId: 'p1', nickname: '玩家1', text: '等待時閒聊', ts: Date.now() });
  assert.equal(s.messages.some((m) => m.channel === 'lobby_chat'), true);
  transition(s, { type: 'START_GAME' });
  assert.equal(
    s.messages.some((m) => m.channel === 'lobby_chat'), false,
    '開局須清空 lobby_chat，不帶進對局',
  );
});

// ---------------------------------------------------------------------------
// 4. 開局陣營規則放寬（第 8 節）
// ---------------------------------------------------------------------------
test('P3-8 canStartGame：至少 1 狼、不可全狼；無村民／無神職皆可開局', () => {
  // 0 村民（1 狼 + 3 神）可開局
  assert.equal(canStartGame(lobbyDraft([
    { roleId: 'werewolf', count: 1 }, { roleId: 'seer', count: 1 },
    { roleId: 'witch', count: 1 }, { roleId: 'jailer', count: 1 },
    { roleId: 'ghost', count: 1 },
  ])).ok, true, '0 村民仍可開局');
  // 0 神職（1 狼 + 4 民）可開局
  assert.equal(canStartGame(lobbyDraft([
    { roleId: 'werewolf', count: 1 }, { roleId: 'villager', count: 4 },
  ])).ok, true, '0 神職仍可開局');
  // 第三方算非狼（1 狼 + 1 幽靈 + 2 丘比特 + 1 民）可開局
  assert.equal(canStartGame(lobbyDraft([
    { roleId: 'werewolf', count: 1 }, { roleId: 'ghost', count: 1 },
    { roleId: 'cupid', count: 2 }, { roleId: 'villager', count: 1 },
  ])).ok, true, 'god/third 皆算非狼');
  // 0 狼被擋
  const noWolf = canStartGame(lobbyDraft([
    { roleId: 'seer', count: 2 }, { roleId: 'villager', count: 3 },
  ]));
  assert.equal(noWolf.ok, false);
  assert.match(String(noWolf.reason), /狼/);
  // 全狼被擋
  const allWolf = canStartGame(lobbyDraft([
    { roleId: 'werewolf', count: 2 }, { roleId: 'hidden_wolf', count: 1 },
    { roleId: 'wolf_king', count: 1 }, { roleId: 'wolf_beauty', count: 1 },
  ]));
  assert.equal(allWolf.ok, false);
  assert.match(String(allWolf.reason), /狼/);
});

test('P3-9 checkWin 新規則：狼全滅好人勝；非狼全滅狼勝；單一分類死不判勝負', () => {
  // slaughter_side：只死 1 村民，仍有神職存活 → 不判狼勝
  const side = gameState(['werewolf', 'seer', 'witch', 'villager'], { winCondition: 'slaughter_side' });
  side.seats[3].alive = false;
  assert.equal(checkWin(side), null, '屠邊不再要求一定有村民，單一村民死不判狼勝');
  // 所有非狼皆死 → 狼勝
  side.seats[1].alive = false; side.seats[2].alive = false;
  assert.equal(checkWin(side), 'wolf');
  // 狼全死 → 好人勝
  const goodWin = gameState(['werewolf', 'seer', 'witch', 'villager'], { winCondition: 'slaughter_side' });
  goodWin.seats[0].alive = false;
  assert.equal(checkWin(goodWin), 'good');

  // slaughter_all：非狼全死 → 狼勝
  const all = gameState(['werewolf', 'ghost', 'jailer', 'cupid'], { winCondition: 'slaughter_all' });
  assert.equal(checkWin(all), null);
  for (let i = 1; i < 4; i += 1) all.seats[i].alive = false;
  assert.equal(checkWin(all), 'wolf', 'third / god / villager 任一非狼全死即狼勝');
});

// ---------------------------------------------------------------------------
// 5. 發言秒數 0 = 不限時（第 4 節）
// ---------------------------------------------------------------------------
test('P3-10 speechSeconds=0：validatePayload 接受、speechUnlimited 為 true、engine 不設 timer', () => {
  const cfg = { ...structuredClone(DEFAULT_CONFIG), speechSeconds: 0 };
  assert.equal(validatePayload('set_config', { config: cfg }).ok, true, 'isConfigOk 須接受 0');
  assert.equal(validatePayload('set_config', { config: { ...cfg, speechSeconds: -1 } }).ok, false, '負數仍拒絕');
  assert.equal(validatePayload('set_config', { config: { ...cfg, voteSeconds: 0 } }).ok, false, '其它秒數仍須 ≥1');
  const s = gameState(['werewolf', 'seer', 'villager', 'villager'], { speechSeconds: 0, phase: 'DAY_SPEECH' });
  assert.equal(projectStateFor(s, 'p1').speechUnlimited, true, 'PublicState.speechUnlimited 應為 true');
  assert.equal(projectStateFor(s, 'p2').speechUnlimited, true);
  const explicit = gameState(['werewolf', 'seer', 'villager', 'villager'], { speechSeconds: 2, phase: 'DAY_SPEECH' });
  assert.equal(projectStateFor(explicit, 'p1').speechUnlimited, false);
  // engine.ts 原始碼：0 秒必須不設 timer（明確 ===0 判斷，或既有 secs<=0 防線皆可）。
  const engineSrc = readFileSync(serverFile('engine.ts'), 'utf8');
  assert.ok(
    /speechSeconds\s*===\s*0|secs\s*<=\s*0|secs\s*===\s*0/.test(engineSrc),
    'engine.enterPhase 須讓 speechSeconds=0 不設 timer',
  );
  assert.match(engineSrc, /NIGHT_JAIL/, 'engine 須納入 NIGHT_JAIL 相位');
});

// ---------------------------------------------------------------------------
// 6. 幽靈私聊與大廳聊天的視角裁剪（第 6、7 節）
// ---------------------------------------------------------------------------
test('P3-11 ghost_chat 兩人裁剪：只有幽靈與被喚醒死者看得到，其餘存活者／死者／上帝日誌皆看不到', () => {
  const s = gameState(['ghost', 'werewolf', 'seer', 'villager'], { phase: 'DAY_SPEECH' });
  // p3（預言家）已出局，作為被喚醒的死者
  s.seats[2].alive = false;
  s.ghostPair = ['p1', 'p3'];
  s.ghostChatOpen = true;
  s.ghostUsed.p1 = true;
  pushMessage(s, {
    channel: 'ghost_chat', senderId: 'p1', nickname: '玩家1',
    text: '只有兩人看得到', ts: Date.now(), ghostViewers: ['p1', 'p3'],
  });
  const ghost = projectStateFor(s, 'p1');
  const deadPartner = projectStateFor(s, 'p3');
  const livingOther = projectStateFor(s, 'p2');
  const deadOther = projectStateFor(s, 'p4');
  assert.ok(ghost.messages.some((m) => m.channel === 'ghost_chat'), '幽靈本人應看到');
  assert.ok(deadPartner.messages.some((m) => m.channel === 'ghost_chat'), '被喚醒死者應看到');
  assert.equal(livingOther.messages.some((m) => m.channel === 'ghost_chat'), false, '其他存活者不得看到');
  // 另一位死者（非會話對象）也看不到
  s.seats[3].alive = false;
  assert.equal(projectStateFor(s, 'p4').messages.some((m) => m.channel === 'ghost_chat'), false, '其他死者不得看到');
  void deadOther;
  // privateInfo 裁剪
  assert.equal(ghost.privateInfo.ghostChatForMe, true);
  assert.equal(ghost.privateInfo.ghostPartnerId, 'p3');
  assert.equal(deadPartner.privateInfo.ghostChatForMe, true);
  assert.equal(deadPartner.privateInfo.ghostPartnerId, 'p1');
  assert.equal(livingOther.privateInfo.ghostChatForMe, false);
  assert.equal(livingOther.privateInfo.ghostPartnerId, null);
  assert.equal(ghost.privateInfo.ghostAvailable, false, '用過後不可再發起');
});

test('P3-12 lobby_chat 僅 WAITING 全體可見；開局後不再出現在裁剪結果', () => {
  const s = lobbyDraft([{ roleId: 'werewolf', count: 1 }, { roleId: 'villager', count: 3 }]);
  pushMessage(s, { channel: 'lobby_chat', senderId: 'p1', nickname: '玩家1', text: '大廳閒聊', ts: Date.now() });
  for (const pid of ['p1', 'p2', 'p3', 'p4']) {
    assert.ok(
      projectStateFor(s, pid).messages.some((m) => m.channel === 'lobby_chat'),
      `WAITING 時 ${pid} 應看到大廳聊天`,
    );
  }
  s.phase = 'DAY_SPEECH';
  s.started = true;
  assert.equal(
    projectStateFor(s, 'p1').messages.some((m) => m.channel === 'lobby_chat'), false,
    '非 WAITING 不得看到 lobby_chat',
  );
});

test('P3-13 原三頻道隔離仍有效：dead_chat 僅出局者、system_log/public_speech 全體', () => {
  const s = gameState(['werewolf', 'seer', 'villager', 'villager'], { phase: 'DAY_SPEECH' });
  s.seats[2].alive = false;
  pushMessage(s, { channel: 'dead_chat', senderId: 'p3', nickname: '玩家3', text: '死者頻道', ts: Date.now() });
  pushMessage(s, { channel: 'public_speech', senderId: 'p1', nickname: '玩家1', text: '公開發言', ts: Date.now() });
  assert.equal(projectStateFor(s, 'p1').messages.some((m) => m.channel === 'dead_chat'), false);
  assert.ok(projectStateFor(s, 'p3').messages.some((m) => m.channel === 'dead_chat'));
  assert.ok(projectStateFor(s, 'p1').messages.some((m) => m.channel === 'public_speech'));
});

// ---------------------------------------------------------------------------
// 7. 資訊洩漏掃描（契約 2.4）：真的讀 server/game.ts 內容
// ---------------------------------------------------------------------------
test('P3-14 資訊洩漏掃描：server/game.ts 所有 pushSystemLog 字串不含角色名／技能名／已完成查驗／發起者暱稱', () => {
  const src = readFileSync(serverFile('game.ts'), 'utf8');
  // 抓出所有 pushSystemLog(state, <字串>) 的第一個字串引數（單引號／雙引號／反引號模板）。
  const re = /pushSystemLog\(\s*state\s*,\s*(['"`])([\s\S]*?)\1\s*\)/g;
  const logs = [];
  let m;
  while ((m = re.exec(src)) !== null) logs.push(m[2]);
  assert.ok(logs.length > 0, '應至少抓到一則 system_log 字串（掃描 regex 是否失效？）');

  // 全部具體角色名（ROLE_DEFS.name）一律不得出現在全體可見的 system_log。
  const roleNames = ROLE_DEFS.map((r) => r.name);
  // 合法勝負宣告中的「狼人陣營／好人陣營／狼陣營」是**陣營名稱**，不是角色身分，
  // 掃描角色名前先把它們遮罩掉，避免誤報（仍會攔「預言家」「白狼王」等具體角色名）。
  const maskCampLabels = (text) => text
    .replace(/狼人陣營|好人陣營|狼陣營/g, '〇陣營');
  // 明確禁止的洩漏詞（依 docs/phase3-rules.md 2.1 / 2.2）。
  // 「主持人指定…為替補」屬公開的主持人動作、非角色名，不列入黑名單
  // （game-owner 亦已把該句改為不 push）。
  const forbidden = [
    '已完成查驗', '查驗', '發起決鬥', '決鬥結果：查驗',
    '被魅惑者', '被關押者', '烏鴉的詛咒', '禁言長老指定',
    '可開槍帶走一人', '翻牌：白痴',
    '關押', '魅惑', '詛咒生效', '通靈', '喚醒', '殉情',
    '進入階段', '輪夜晚開始', '回到等待大廳',
    'event.actorId', // 點名技能發起者（合法 log 只會用 exiled / currentSpeakerId / seat.nickname）
  ];
  const offenders = [];
  for (const log of logs) {
    const masked = maskCampLabels(log);
    for (const word of roleNames) {
      if (masked.includes(word)) offenders.push({ log: log.slice(0, 120), word });
    }
    for (const word of forbidden) {
      if (log.includes(word)) offenders.push({ log: log.slice(0, 120), word });
    }
  }
  assert.deepEqual(
    offenders, [],
    `system_log 疑似洩漏角色／技能／發起者：\n${offenders.map((o) => `  「${o.log}」含「${o.word}」`).join('\n')}`,
  );
  // 降噪：不得出現「進入階段…」等流程雜訊（2.3）。
  assert.equal(src.includes('進入階段：'), false, '不得再 push「進入階段」流程雜訊');
  assert.equal(src.includes('輪夜晚開始'), false, '不得再 push「第 N 輪夜晚開始」流程雜訊');
});

test('P3-15 資訊洩漏掃描：system_log 字串不得內嵌任何 roleId 字面值', () => {
  const src = readFileSync(serverFile('game.ts'), 'utf8');
  const re = /pushSystemLog\(\s*state\s*,\s*(['"`])([\s\S]*?)\1\s*\)/g;
  const logs = [];
  let m;
  while ((m = re.exec(src)) !== null) logs.push(m[2]);
  const roleIds = ROLE_DEFS.map((r) => r.id);
  for (const log of logs) {
    for (const id of roleIds) {
      assert.equal(
        log.includes(`'${id}'`) || log.includes(`"${id}"`), false,
        `system_log 不得內嵌 roleId「${id}」：${log.slice(0, 120)}`,
      );
    }
  }
});

// ---------------------------------------------------------------------------
// 8. NIGHT_JAIL 相位與 nightActors（第 5 節）
// ---------------------------------------------------------------------------
test('P3-16 NIGHT_JAIL 相位：無獄卒局由 nightActors 空集合跳過，有獄卒局僅獄卒行動', () => {
  const noJailer = gameState(['werewolf', 'seer', 'villager', 'villager'], { phase: 'NIGHT_JAIL' });
  assert.deepEqual(nightActors(noJailer), [], '無獄卒時 NIGHT_JAIL 應無行動者（engine 30ms 快轉）');
  const withJailer = gameState(['jailer', 'werewolf', 'seer', 'villager'], { phase: 'NIGHT_JAIL' });
  assert.deepEqual(nightActors(withJailer), ['p1'], '僅獄卒為 NIGHT_JAIL 行動者');
  // 其它夜相位角色集合不受影響
  withJailer.phase = 'NIGHT_WOLF';
  assert.ok(nightActors(withJailer).includes('p2'), '狼仍為 NIGHT_WOLF 行動者');
});

test('P3-17 幽靈：無夜間行動、一次性旗標由伺服端狀態管理', () => {
  const s = gameState(['ghost', 'werewolf', 'seer', 'villager'], { phase: 'NIGHT_GUARD' });
  assert.equal(nightActors(s).includes('p1'), false, '幽靈無夜間行動');
  assert.equal(projectStateFor(s, 'p1').privateInfo.ghostAvailable, true, '未用過時可發起');
  s.ghostUsed.p1 = true;
  assert.equal(projectStateFor(s, 'p1').privateInfo.ghostAvailable, false, '用過後不可再發起');
  assert.equal(projectStateFor(s, 'p2').privateInfo.ghostAvailable, false, '非幽靈不可發起');
  // 空送一次 night_action 不應崩潰（handler 存在）
  assert.doesNotThrow(() => transition(s, { type: 'NIGHT_ACTION', role: 'ghost', actorId: 'p1', targetId: null }));
});

// ---------------------------------------------------------------------------
// 9. 降噪後的 system_log 仍保留必要公開資訊（不因修正而全清空）
// ---------------------------------------------------------------------------
test('P3-18 降噪後仍保留會影響全體的狀態變化字串（天亮死訊／放逐／勝負／熊咆哮不指名）', () => {
  const src = readFileSync(serverFile('game.ts'), 'utf8');
  // 這些字串不含角色名、不含發起者，屬契約 2.3 允許保留的公開資訊。
  const allowed = ['天亮了', '遭放逐', '遊戲結束', '熊咆哮了', '熊沒有咆哮', '遊戲開始'];
  for (const phrase of allowed) {
    assert.ok(src.includes(phrase), `應保留「${phrase}」這類不指名角色的公開資訊`);
  }
});
