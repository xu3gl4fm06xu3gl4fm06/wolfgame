// V20 AI 大腦重做：aiDecide 統一決策接口測試（mock 模型，不打外部 API）。
process.env.GEMINI_API_KEY_1 = '';
process.env.GEMINI_API_KEY_2 = '';

import test from 'node:test';
import assert from 'node:assert/strict';
import { createInitialState, cloneConfig } from '../dist/server/server/state.js';
import { DEFAULT_CONFIG } from '../dist/server/shared/constants.js';
import {
  aiDecide, buildAiContext, setAiModelForTest,
  getAiUsageStats, resetAiUsageStats, resetAiMemory,
} from '../dist/server/server/ai.js';

const ME = 'ai:midoriya_izuku';

function makeState(roles, { mode = 'standard', round = 2, phase = 'DAY_SPEECH' } = {}) {
  resetAiMemory();
  resetAiUsageStats();
  setAiModelForTest(null);
  const s = createInitialState();
  s.config = cloneConfig({
    ...DEFAULT_CONFIG,
    mode,
    roles: roles.map((r) => ({ roleId: r, count: 1 })),
  });
  s.configDraft = cloneConfig(s.config);
  s.started = true;
  s.round = round;
  s.phase = phase;
  roles.forEach((r, i) => {
    s.seats[i].playerId = i === 0 ? ME : `p${i + 1}`;
    s.seats[i].nickname = i === 0 ? '綠谷出久' : `玩家${i + 1}`;
    s.seats[i].role = r;
    s.seats[i].alive = true;
    s.seats[i].ready = true;
    s.seats[i].online = true;
  });
  const NAMES = { villager: '村民', werewolf: '狼人', seer: '預言家', witch: '女巫', knight: '騎士', guard: '守衛', cupid: '丘比特', hunter: '獵人', robber: '強盜', troublemaker: '搗蛋鬼' };
  s.publicRoleConfig = roles.map((r) => ({ roleId: r, name: NAMES[r] ?? r, count: 1 }));
  return s;
}

function say(s, sender, nick, text) {
  s.messages.push({ channel: 'public_speech', senderId: sender, nickname: nick, text, ts: Date.now() });
}

test('AD-1 speech 決策解析、intendedVoteSeat/daySkill 附帶、notes 保存且下次上下文含 notes', async () => {
  const s = makeState(['knight', 'werewolf', 'seer', 'witch', 'villager']);
  s.speechQueue = [ME, 'p2', 'p3', 'p4', 'p5'];
  say(s, 'p2', '玩家2', '我昨晚沒動，什麼都不知道');
  let seenOpts = null;
  setAiModelForTest(async (system, user, opts) => {
    seenOpts = opts;
    assert.ok(system.includes('只輸出一個 JSON 物件'), 'system 應要求只輸出 JSON');
    assert.ok(user.includes('【合法選項'), 'user 應含合法選項清單');
    assert.ok(user.includes('KNIGHT_DUEL'), '騎士應看到決鬥選項');
    return JSON.stringify({
      speech: '2 號你說沒動，可是剛剛又說有聽到聲音，這兩句對不起來，先講清楚。',
      intendedVoteSeat: 2,
      daySkill: null,
      notes: '懷疑 2 號：說法矛盾；我是騎士，決鬥先留著。',
    });
  });
  const d = await aiDecide(s, ME, 'speech');
  assert.equal(d.source, 'model');
  assert.ok(d.speech.includes('2 號'));
  assert.equal(d.intendedVoteSeat, 2);
  assert.equal(d.daySkill, null);
  assert.ok(d.notes.includes('懷疑 2 號'));
  assert.deepEqual(seenOpts, { maxOutputTokens: 1536, thinkingBudget: 256 });

  const ctx = buildAiContext(s, ME, 'vote');
  assert.ok(ctx.user.includes('懷疑 2 號：說法矛盾'), '下次上下文應含自己先前的 notes');
  setAiModelForTest(null);
});

test('AD-2 最後一位發言：上下文明寫最後一位、已聽完所有人', () => {
  const s = makeState(['villager', 'werewolf', 'seer', 'witch', 'villager']);
  s.speechQueue = ['p2', 'p3', 'p4', 'p5', ME];
  s.speakerIndex = 4;
  s.currentSpeakerId = ME;
  const { user } = buildAiContext(s, ME, 'speech');
  assert.ok(user.includes('你是第 5 位／共 5 位'), user.slice(user.indexOf('發言順序'), user.indexOf('發言順序') + 200));
  assert.ok(user.includes('你是最後一位'));
  assert.ok(user.includes('已聽完所有人'));
  assert.ok(user.includes('不可說要等別人講完'));
});

test('AD-3 vote：棄票 null 合法；投死人／投自己不合法 → fallback', async () => {
  const s = makeState(['villager', 'werewolf', 'seer', 'witch', 'villager'], { phase: 'DAY_VOTE' });
  setAiModelForTest(async () => JSON.stringify({ voteSeat: null, notes: '情報不足先棄票' }));
  let d = await aiDecide(s, ME, 'vote');
  assert.equal(d.source, 'model');
  assert.equal(d.voteSeat, null);

  s.seats[4].alive = false; // 5 號已出局
  setAiModelForTest(async () => JSON.stringify({ voteSeat: 5 }));
  d = await aiDecide(s, ME, 'vote');
  assert.equal(d.source, 'fallback', '投死人應 fallback');
  assert.ok(d.voteSeat === null || [2, 3, 4].includes(d.voteSeat), `fallback 票應合法：${d.voteSeat}`);

  setAiModelForTest(async () => JSON.stringify({ voteSeat: 1 })); // 投自己
  d = await aiDecide(s, ME, 'vote');
  assert.equal(d.source, 'fallback', '投自己應 fallback');

  const stats = getAiUsageStats();
  assert.equal(stats.calls, 3);
  assert.equal(stats.fallbacks, 2);
  assert.equal(stats.fallbackReasons.invalid_decision, 2);
  assert.equal(stats.byType.vote, 3);
  setAiModelForTest(null);
});

test('AD-4 night 狼決策：上下文含狼隊友與隊友已選刀人目標，決策解析正確', async () => {
  const s = makeState(['werewolf', 'werewolf', 'seer', 'witch', 'villager'], { phase: 'NIGHT_WOLF' });
  s.nightActions.wolfVotes = { p2: 'p3' };
  let seenUser = '';
  setAiModelForTest(async (system, user, opts) => {
    seenUser = user;
    assert.deepEqual(opts, { maxOutputTokens: 1024, thinkingBudget: 128 });
    return JSON.stringify({ action: 'kill', targetSeat: 3, notes: '跟隊友刀 3 號，他像神職' });
  });
  const d = await aiDecide(s, ME, 'night');
  assert.equal(d.source, 'model');
  assert.equal(d.action, 'kill');
  assert.equal(d.targetSeat, 3);
  assert.ok(seenUser.includes('你的狼隊友是 2 號'), '應知道狼隊友');
  assert.ok(seenUser.includes('已選刀 3 號'), '應看到隊友已選的刀人目標');
  assert.ok(!seenUser.includes('action："kill"，targetSeat 可選 2 號'), '合法刀人目標不應含狼隊友');
  setAiModelForTest(null);
});

test('AD-5 上下文不洩漏他人角色：私有資訊段不含他人角色對應', () => {
  const s = makeState(['villager', 'werewolf', 'seer', 'witch', 'villager']);
  // 規則簡報會列角色配置名稱（公開板子），所以檢查「座位↔角色」對應不出現：
  const { system, user } = buildAiContext(s, ME, 'speech');
  const privStart = user.indexOf('【你的私有資訊');
  const privEnd = user.indexOf('【存活玩家】');
  const priv = user.slice(privStart, privEnd);
  assert.ok(!priv.includes('預言家'), `私有資訊段不應提他人角色：${priv}`);
  assert.ok(!priv.includes('狼隊友'), '村民不應知道狼隊友');
  for (const line of user.split('\n')) {
    assert.ok(!(/3\s*號/.test(line) && line.includes('預言家')), `不得出現 3 號=預言家：${line}`);
    assert.ok(!(/2\s*號/.test(line) && line.includes('狼人') && !line.includes('×')), `不得出現 2 號=狼人：${line}`);
    assert.ok(!(/4\s*號/.test(line) && line.includes('女巫') && !line.includes('×')), `不得出現 4 號=女巫：${line}`);
  }
  assert.ok(!system.includes('我的英雄學院'), 'system 不得寫作品名');
});

test('AD-6 JSON 不合法／模型無回應 → fallback 且 stats 計數', async () => {
  const s = makeState(['villager', 'werewolf', 'seer', 'witch', 'villager'], { phase: 'DAY_VOTE' });
  setAiModelForTest(async () => '我覺得投 2 號好了（不是 JSON）');
  let d = await aiDecide(s, ME, 'vote');
  assert.equal(d.source, 'fallback');
  assert.ok(d.voteSeat === null || [2, 3, 4, 5].includes(d.voteSeat));

  setAiModelForTest(async () => null);
  d = await aiDecide(s, ME, 'vote');
  assert.equal(d.source, 'fallback');

  setAiModelForTest(async () => { throw new Error('boom'); });
  d = await aiDecide(s, ME, 'vote');
  assert.equal(d.source, 'fallback');

  // code fence 包住的 JSON 要能解析
  setAiModelForTest(async () => '```json\n{"voteSeat":2,"notes":"投2"}\n```');
  d = await aiDecide(s, ME, 'vote');
  assert.equal(d.source, 'model');
  assert.equal(d.voteSeat, 2);

  const stats = getAiUsageStats();
  assert.equal(stats.calls, 4);
  assert.equal(stats.fallbacks, 3);
  assert.equal(stats.fallbackReasons.parse_error, 1);
  assert.equal(stats.fallbackReasons.no_model, 1);
  assert.equal(stats.fallbackReasons.model_error, 1);
  setAiModelForTest(null);
});

test('AD-7 small_night 強盜決策解析與輕量規則上下文', async () => {
  const s = makeState(['robber', 'werewolf', 'seer', 'villager'], { mode: 'small', phase: 'SMALL_NIGHT', round: 1 });
  s.smallInitialRoles = { [ME]: 'robber', p2: 'werewolf', p3: 'seer', p4: 'villager' };
  s.smallNightStep = 'robber';
  s.smallNightInfo = { [ME]: [] };
  s.centerCards = ['werewolf', 'troublemaker', 'villager'];
  let seenUser = '';
  setAiModelForTest(async (system, user) => {
    seenUser = user;
    return JSON.stringify({ action: 'robber_swap', targetSeat: 3, notes: '換 3 號，看他是什麼' });
  });
  const d = await aiDecide(s, ME, 'small_night');
  assert.equal(d.source, 'model');
  assert.equal(d.action, 'robber_swap');
  assert.equal(d.targetSeat, 3);
  assert.ok(seenUser.includes('強盜'), '上下文應含強盜');
  assert.ok(seenUser.includes('中央'), '上下文應含輕量中央牌規則');
  assert.ok(seenUser.includes('最終牌'), '上下文應說明最終牌面定陣營');
  // 不可洩漏中央牌內容與他人初始牌
  assert.ok(!seenUser.includes('中央牌是'), '不得洩漏中央牌面');

  // 搗蛋鬼兩人交換
  const s2 = makeState(['troublemaker', 'werewolf', 'seer', 'robber', 'villager'], { mode: 'small', phase: 'SMALL_NIGHT', round: 1 });
  s2.smallInitialRoles = { [ME]: 'troublemaker', p2: 'werewolf', p3: 'seer', p4: 'robber', p5: 'villager' };
  s2.smallNightStep = 'troublemaker';
  s2.smallNightInfo = { [ME]: [] };
  setAiModelForTest(async () => JSON.stringify({ action: 'troublemaker_swap', targetSeats: [2, 5] }));
  const d2 = await aiDecide(s2, ME, 'small_night');
  assert.equal(d2.source, 'model');
  assert.deepEqual(d2.targetSeats, [2, 5]);

  // 預言家看兩張中央牌；重複索引不合法 → fallback 合法查看
  const s3 = makeState(['seer', 'werewolf', 'robber', 'villager'], { mode: 'small', phase: 'SMALL_NIGHT', round: 1 });
  s3.smallInitialRoles = { [ME]: 'seer', p2: 'werewolf', p3: 'robber', p4: 'villager' };
  s3.smallNightStep = 'seer';
  s3.smallNightInfo = { [ME]: [] };
  setAiModelForTest(async () => JSON.stringify({ action: 'seer_peek_center', centerIndexes: [0, 2] }));
  const d3 = await aiDecide(s3, ME, 'small_night');
  assert.equal(d3.source, 'model');
  assert.deepEqual(d3.centerIndexes, [0, 2]);
  setAiModelForTest(async () => JSON.stringify({ action: 'seer_peek_center', centerIndexes: [1, 1] }));
  const d4 = await aiDecide(s3, ME, 'small_night');
  assert.equal(d4.source, 'fallback');
  assert.ok(['seer_peek_player', 'seer_peek_center'].includes(d4.action));
  setAiModelForTest(null);
});

test('AD-8 併發上限 2 與呼叫次數 stats', async () => {
  const s = makeState(['villager', 'werewolf', 'seer', 'witch', 'villager', 'villager'], { phase: 'DAY_VOTE' });
  let active = 0;
  let maxActive = 0;
  setAiModelForTest(async () => {
    active += 1;
    maxActive = Math.max(maxActive, active);
    await new Promise((r) => setTimeout(r, 30));
    active -= 1;
    return JSON.stringify({ voteSeat: null });
  });
  const voters = [ME, 'p2', 'p3', 'p4', 'p5'];
  const results = await Promise.all(voters.map((pid) => aiDecide(s, pid, 'vote')));
  assert.ok(results.every((d) => d.source === 'model' && d.voteSeat === null));
  assert.ok(maxActive <= 2, `併發不得超過 2，實際 ${maxActive}`);
  const stats = getAiUsageStats();
  assert.equal(stats.calls, 5);
  assert.equal(stats.byType.vote, 5);
  assert.equal(stats.fallbacks, 0);
  setAiModelForTest(null);
});

test('AD-9 女巫 save 合法性、守衛連守不合法、丘比特兩人、獵人不開槍、small_discuss 沉默', async () => {
  // 女巫：今晚 3 號被刀，save 合法且 targetSeat 正規化為被刀者
  const w = makeState(['witch', 'werewolf', 'seer', 'villager', 'villager'], { phase: 'NIGHT_WITCH' });
  w.nightActions.wolfTarget = 'p3';
  setAiModelForTest(async () => JSON.stringify({ action: 'save', targetSeat: null }));
  let d = await aiDecide(w, ME, 'night');
  assert.equal(d.source, 'model');
  assert.equal(d.action, 'save');
  assert.equal(d.targetSeat, 3);
  // 解藥用掉後 save 不合法 → fallback
  w.nightActions.witchSaveUsed = true;
  d = await aiDecide(w, ME, 'night');
  assert.equal(d.source, 'fallback');
  assert.notEqual(d.action, 'save');

  // 守衛連守上一晚的人 → fallback
  const g = makeState(['guard', 'werewolf', 'seer', 'villager', 'villager'], { phase: 'NIGHT_GUARD' });
  g.nightActions.lastGuardTarget = 'p3';
  setAiModelForTest(async () => JSON.stringify({ action: 'guard', targetSeat: 3 }));
  d = await aiDecide(g, ME, 'night');
  assert.equal(d.source, 'fallback');
  assert.ok(d.action === 'skip' || d.targetSeat !== 3);

  // 丘比特第一夜連結兩人（含自己合法）
  const c = makeState(['cupid', 'werewolf', 'seer', 'villager', 'villager'], { phase: 'NIGHT_GUARD', round: 1 });
  setAiModelForTest(async () => JSON.stringify({ action: 'link', targetSeats: [1, 4] }));
  d = await aiDecide(c, ME, 'night');
  assert.equal(d.source, 'model');
  assert.deepEqual(d.targetSeats, [1, 4]);

  // 獵人不開槍
  const h = makeState(['hunter', 'werewolf', 'seer', 'villager', 'villager'], { phase: 'HUNTER_SHOOT' });
  h.seats[0].alive = false;
  setAiModelForTest(async () => JSON.stringify({ targetSeat: null, notes: '沒把握不開' }));
  d = await aiDecide(h, ME, 'hunter');
  assert.equal(d.source, 'model');
  assert.equal(d.targetSeat, null);

  // small_discuss 沉默合法；fallback 會表態討論（舊版全場沉默，輕量等於沒討論）
  const sd = makeState(['villager', 'werewolf', 'seer', 'robber'], { mode: 'small', phase: 'SMALL_DISCUSS', round: 1 });
  sd.smallInitialRoles = { [ME]: 'villager', p2: 'werewolf', p3: 'seer', p4: 'robber' };
  sd.smallNightInfo = { [ME]: [] };
  setAiModelForTest(async () => JSON.stringify({ speech: null, notes: '先聽' }));
  d = await aiDecide(sd, ME, 'small_discuss');
  assert.equal(d.source, 'model');
  assert.equal(d.speech, null);
  setAiModelForTest(async () => null);
  d = await aiDecide(sd, ME, 'small_discuss');
  assert.equal(d.source, 'fallback');
  assert.ok(d.speech && d.speech.length >= 8, `備援應表態討論：${d.speech}`);
  setAiModelForTest(null);
});
