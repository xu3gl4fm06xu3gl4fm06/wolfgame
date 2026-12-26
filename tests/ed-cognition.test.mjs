// ED 輪：AI cognition 增量聚合。
// 舊版每個 AI 每次決策全量重掃 messages（1000 則 9 AI 一輪約 200ms，DZ 量測）；
// 改全場共用 raw 聚合 append 增量 ingest，per-AI 只做評分。
// 本檔驗：append 不重建、截斷重建不重複計分、座位變更失效、重置不吃舊局、
// 認知語意（矛盾/對跳/票型/未回答質疑）與舊版一致、長局成本守門。
process.env.GEMINI_API_KEY_1 = '';
process.env.GEMINI_API_KEY_2 = '';

import test from 'node:test';
import assert from 'node:assert/strict';
import { createInitialState, cloneConfig, pushMessage } from '../dist/server/server/state.js';
import { DEFAULT_CONFIG } from '../dist/server/shared/constants.js';
import {
  aiCognitionSnapshot, aiCognitionCacheStats, aiSuspicionSnapshot,
  aiDecide, resetAiMemory, setAiModelForTest, resetAiUsageStats,
} from '../dist/server/server/ai.js';

const ME = 'ai:midoriya_izuku';
const ROLES = ['villager', 'werewolf', 'seer', 'witch', 'villager', 'villager'];

function makeState(roles = ROLES) {
  resetAiMemory();
  resetAiUsageStats();
  setAiModelForTest(null);
  const s = createInitialState();
  s.config = cloneConfig({ ...DEFAULT_CONFIG, roles: roles.map((r) => ({ roleId: r, count: 1 })) });
  s.configDraft = cloneConfig(s.config);
  s.started = true;
  s.round = 2;
  s.phase = 'DAY_SPEECH';
  roles.forEach((r, i) => {
    s.seats[i].playerId = i === 0 ? ME : `p${i + 1}`;
    s.seats[i].nickname = i === 0 ? '綠谷出久' : `玩家${i + 1}`;
    s.seats[i].role = r;
    s.seats[i].alive = true;
    s.seats[i].ready = true;
    s.seats[i].online = true;
  });
  return s;
}
function say(s, sender, text, ts) {
  pushMessage(s, { channel: 'public_speech', senderId: sender, nickname: sender, text, ts });
}

test('ED-1 append 走增量：generation 不變、新指控即時反映、懷疑不重複計', () => {
  const s = makeState();
  say(s, 'p2', '3 號很可疑，我投 3 號', 1);
  aiCognitionSnapshot(s, ME);
  const gen1 = aiCognitionCacheStats().generation;
  const susp1 = aiSuspicionSnapshot(ME).p3;
  assert.ok(susp1 > 0);

  // 無新訊息重複決策：不重建、懷疑分不變（舊版靠 processedKeys，這裡靠游標）
  aiCognitionSnapshot(s, ME);
  aiCognitionSnapshot(s, ME);
  assert.equal(aiCognitionCacheStats().generation, gen1);
  assert.equal(aiSuspicionSnapshot(ME).p3, susp1, '重複 snapshot 不應重複計分');

  // append 新指控：仍同 generation，認知即時更新
  say(s, 'p4', '3 號說法矛盾，我也投 3 號', 2);
  const snap = aiCognitionSnapshot(s, ME);
  assert.equal(aiCognitionCacheStats().generation, gen1, 'append 不應整份重建');
  const b3 = snap.beliefs.find((b) => b.seat.startsWith('3 號'));
  assert.ok(b3.reasons.some((r) => r.includes('2 號') && r.includes('4 號')), `兩名指控者都在：${b3.reasons}`);
  assert.ok(aiSuspicionSnapshot(ME).p3 > susp1, '新指控者應再加懷疑');
});

test('ED-2 1000 則截斷重建：視窗語意、已消化發言不重複計分', () => {
  const s = makeState();
  say(s, 'p2', '我是預言家，我查到 3 號是狼', 1);
  for (let i = 0; i < 998; i += 1) say(s, `p${2 + (i % 5)}`, '先聽大家怎麼說，情報還不夠', i + 2);
  aiCognitionSnapshot(s, ME);
  const gen1 = aiCognitionCacheStats().generation;
  const suspBefore = { ...aiSuspicionSnapshot(ME) };

  // 再推 2 則 system_log 觸發截斷（首則跳預言家被擠出視窗），本身不帶指控
  pushMessage(s, { channel: 'system_log', senderId: null, nickname: null, text: '天亮了', ts: 2000 });
  pushMessage(s, { channel: 'system_log', senderId: null, nickname: null, text: '請發言', ts: 2001 });
  assert.equal(s.messages.length, 1000);
  const snap = aiCognitionSnapshot(s, ME);
  assert.ok(aiCognitionCacheStats().generation > gen1, '截斷應重建聚合');
  const b2 = snap.beliefs.find((b) => b.seat.startsWith('2 號'));
  assert.equal(b2.claimedRole, null, '被擠出視窗的跳身分不應殘留（舊版視窗語意）');
  assert.deepEqual({ ...aiSuspicionSnapshot(ME) }, suspBefore, '重建後已消化發言不可重複計分');
});

test('ED-3 座位暱稱變更使聚合失效，暱稱指控重新解析', () => {
  const s = makeState();
  say(s, 'p2', '阿強很可疑，我投他', 1);
  let snap = aiCognitionSnapshot(s, ME);
  const gen1 = aiCognitionCacheStats().generation;
  let b3 = snap.beliefs.find((b) => b.seat.startsWith('3 號'));
  assert.ok(!b3.reasons.some((r) => r.includes('指控')), '暱稱還沒對上時不算指控 3 號');

  s.seats[2].nickname = '阿強';
  snap = aiCognitionSnapshot(s, ME);
  assert.ok(aiCognitionCacheStats().generation > gen1, '座位簽名改變應重建');
  b3 = snap.beliefs.find((b) => b.seat.startsWith('3 號'));
  assert.ok(b3.reasons.some((r) => r.includes('指控')), `暱稱對上後應算指控：${b3.reasons}`);
});

test('ED-4 重置後不吃上一局：messages 換掉＋resetAiMemory', () => {
  const s = makeState();
  say(s, 'p2', '我是預言家，我查到 3 號是狼', 1);
  aiCognitionSnapshot(s, ME);
  resetAiMemory();
  s.messages = [];
  const snap = aiCognitionSnapshot(s, ME);
  assert.ok(snap.beliefs.every((b) => b.claimedRole === null
    && !b.reasons.some((r) => r.includes('指控') || r.includes('對跳') || r.includes('改口'))),
  '新局不應殘留上一局認知');
  assert.deepEqual(aiSuspicionSnapshot(ME), {}, '懷疑分數應清空');
});

test('ED-5 認知語意等價：矛盾、對跳、票型、未回答質疑', () => {
  const s = makeState();
  say(s, 'p2', '我是預言家，我查了 3 號是狼，我投 3 號', 1);
  say(s, 'p3', '我是預言家，我查到 2 號是狼，我投 2 號', 2);
  say(s, 'p2', '我改口，剛剛是試反應，我沒查', 3);
  pushMessage(s, {
    channel: 'system_log', senderId: null, nickname: null,
    text: '第 1 輪投票結果：2號→3號、3號→2號、4號→3號、5號→3號、6號→3號', ts: 4,
  });
  say(s, 'p4', '1 號，你昨晚做了什麼？為什麼都不講？', 5);
  const snap = aiCognitionSnapshot(s, ME);
  const b2 = snap.beliefs.find((b) => b.seat.startsWith('2 號'));
  const b3 = snap.beliefs.find((b) => b.seat.startsWith('3 號'));
  assert.ok(b2.reasons.some((r) => r.includes('改口')), `矛盾應偵測：${b2.reasons}`);
  assert.ok(b2.reasons.some((r) => r.includes('對跳預言家')), `對跳應偵測：${b2.reasons}`);
  assert.ok(b3.reasons.some((r) => r.includes('吃到 4 票')), `票型應計入：${b3.reasons}`);
  assert.equal(snap.plan.strategy, 'defend', '被點名質疑未回答應先回應');
  assert.equal(snap.plan.targetId, 'p4');
});

test('ED-6 假引文檢查走聚合串接：真引文放行、假引文重呼叫', async () => {
  const s = makeState();
  for (let i = 0; i < 200; i += 1) say(s, `p${2 + (i % 5)}`, '先聽大家怎麼說', i + 1);
  say(s, 'p2', '我昨晚守了 3 號', 201);
  let calls = 0;
  setAiModelForTest(async () => {
    calls += 1;
    return JSON.stringify({ speech: '2 號你說「我昨晚守了 3 號」，我暫定投 2 號。', intendedVoteSeat: 2, notes: 'n' });
  });
  const d = await aiDecide(s, ME, 'speech');
  assert.equal(calls, 1, '真引文不應重呼叫');
  assert.equal(d.source, 'model');
  setAiModelForTest(null);
});

test('ED-8 增量 ingest 與全量重建結果等價', () => {
  const s = makeState();
  const texts = [
    '3 號很可疑，我投 3 號', '5 號不是狼，但 6 號有問題，我保 5 號',
    '我是預言家，我查到 2 號是狼', '你覺得 4 號是狼嗎？',
    '我昨晚沒動，什麼都不知道', '我改口，剛剛試反應', '我投 6 號，6 號護航太明顯',
    '他說「3 號是狼」，我不信', '我是女巫，我昨晚救了 5 號', '我投 2 號',
  ];
  for (let i = 0; i < 300; i += 1) {
    if (i % 60 === 59) {
      pushMessage(s, {
        channel: 'system_log', senderId: null, nickname: null,
        text: '第 1 輪投票結果：2號→3號、3號→2號、4號→3號', ts: i,
      });
    } else {
      say(s, `p${2 + (i % 5)}`, texts[i % texts.length], i);
    }
    if (i % 50 === 49) aiCognitionSnapshot(s, ME); // 分段增量消化
  }
  const incremental = aiCognitionSnapshot(s, ME);
  const gen = aiCognitionCacheStats().generation;
  // 改暱稱再改回來：兩次強制全量重建，最終座位狀態與增量版相同
  s.seats[5].nickname = '暫時暱稱';
  aiCognitionSnapshot(s, ME);
  s.seats[5].nickname = '玩家6';
  const rebuilt = aiCognitionSnapshot(s, ME);
  assert.ok(aiCognitionCacheStats().generation > gen, '應真的重建過');
  assert.deepEqual(rebuilt.beliefs, incremental.beliefs, '增量與重建的 beliefs 應一致');
  assert.deepEqual(rebuilt.plan, incremental.plan, '增量與重建的 plan 應一致');
});

test('ED-7 長局成本守門：1000 則、6 AI snapshot 一輪 < 20ms', () => {
  const s = makeState();
  const texts = ['3 號很可疑，我投 3 號', '5 號不是狼，但 6 號有問題', '我是預言家，我查到 2 號是狼'];
  for (let i = 0; i < 1000; i += 1) {
    say(s, i % 6 === 0 ? ME : `p${2 + (i % 5)}`, texts[i % texts.length], i + 1);
  }
  const ids = [ME, 'p2', 'p3', 'p4', 'p5', 'p6'];
  for (const id of ids) aiCognitionSnapshot(s, id); // 暖機＋首次 ingest
  const t0 = performance.now();
  for (const id of ids) aiCognitionSnapshot(s, id);
  const ms = performance.now() - t0;
  assert.ok(ms < 20, `6 AI snapshot ${ms.toFixed(2)}ms（舊版全量重掃約百 ms 級）`);
});
