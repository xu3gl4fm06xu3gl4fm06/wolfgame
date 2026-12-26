// DA 輪：AI 發言品質（防帶風向/引用/立場一致）mock 情境測試。
// 舊版量到的問題：混合指控+保人整則誤判、提問/引述算指控、同人喊五次懷疑 +10、
// 模型編造引文直接放行、嘴上投 2 號欄位填 4 號、notes 覆寫後立場消失。
process.env.GEMINI_API_KEY_1 = '';
process.env.GEMINI_API_KEY_2 = '';

import test from 'node:test';
import assert from 'node:assert/strict';
import { createInitialState, cloneConfig } from '../dist/server/server/state.js';
import { DEFAULT_CONFIG } from '../dist/server/shared/constants.js';
import {
  aiDecide, buildAiContext, setAiModelForTest, resetAiMemory,
  resetAiUsageStats, getAiUsageStats, aiCognitionSnapshot, aiSuspicionSnapshot,
} from '../dist/server/server/ai.js';

const ME = 'ai:midoriya_izuku';

function makeState(roles, { mode = 'standard', round = 2, phase = 'DAY_SPEECH' } = {}) {
  resetAiMemory();
  resetAiUsageStats();
  setAiModelForTest(null);
  const s = createInitialState();
  s.config = cloneConfig({ ...DEFAULT_CONFIG, mode, roles: roles.map((r) => ({ roleId: r, count: 1 })) });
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
  return s;
}
function say(s, sender, text, ts) {
  s.messages.push({ channel: 'public_speech', senderId: sender, nickname: sender, text, ts });
}

test('DA-1 混合指控+保人逐座位歸屬；提問與引述不算指控', () => {
  const s = makeState(['villager', 'werewolf', 'seer', 'witch', 'villager', 'villager']);
  say(s, 'p2', '5 號不是狼，但 6 號很可疑，我投 6 號', 1);
  say(s, 'p4', '你覺得 5 號是狼嗎？', 2);
  say(s, 'p3', '他剛說「6 號是狼」，我不信這種帶法', 3);
  const beliefs = aiCognitionSnapshot(s, ME).beliefs;
  const b5 = beliefs.find((b) => b.seat.startsWith('5 號'));
  const b6 = beliefs.find((b) => b.seat.startsWith('6 號'));
  assert.ok(b6.reasons.some((r) => r.includes('2 號') && r.includes('指控')), `6 號應被 2 號指控：${b6.reasons}`);
  assert.ok(!b6.reasons.some((r) => r.includes('保過')), `6 號不應被當保過：${b6.reasons}`);
  assert.ok(!b6.reasons.some((r) => r.includes('3 號')), `引述不算 3 號指控：${b6.reasons}`);
  assert.ok(b5.reasons.some((r) => r.includes('保過')), `5 號應被保：${b5.reasons}`);
  assert.ok(!b5.reasons.some((r) => r.includes('指控')), `提問不算指控 5 號：${b5.reasons}`);
  assert.ok(b6.score > b5.score, '被指控者分數應高於被保者');
});

test('DA-2 同一人重複指控邊際遞減，不再喊五次 +10', () => {
  const s = makeState(['villager', 'werewolf', 'seer', 'witch', 'villager', 'villager']);
  for (let i = 0; i < 5; i += 1) say(s, 'p2', '3 號很可疑，我投 3 號', i + 1);
  aiCognitionSnapshot(s, ME); // 觸發 updateSuspicion
  const snap = aiSuspicionSnapshot(ME);
  assert.ok(snap.p3 < 4, `同人喊五次懷疑應邊際遞減（舊版約 10）：${snap.p3}`);
  assert.ok(snap.p3 > 0, '指控仍應提高懷疑');
});

test('DA-3 編造引文觸發一次修正重呼叫；真引文直接放行', async () => {
  const s = makeState(['villager', 'werewolf', 'seer', 'witch', 'villager']);
  say(s, 'p2', '我昨晚沒動，什麼都不知道', 1);
  let calls = 0;
  setAiModelForTest(async (system, user) => {
    calls += 1;
    if (calls === 1) {
      return JSON.stringify({ speech: '2 號你剛說「我夜裡刀了 3 號」，我這輪投 2 號。', intendedVoteSeat: 2, notes: 'n' });
    }
    assert.ok(user.includes('公開對話裡不存在'), '重呼叫應指出假引文');
    return JSON.stringify({ speech: '2 號你說「我昨晚沒動」，可是票型對不上，我這輪投 2 號。', intendedVoteSeat: 2, notes: 'n' });
  });
  const d = await aiDecide(s, ME, 'speech');
  assert.equal(calls, 2, '假引文應重呼叫一次');
  assert.ok(d.speech.includes('「我昨晚沒動」'), `修正後應是真引文：${d.speech}`);
  assert.equal(getAiUsageStats().qualityRetries, 1);

  // 真引文不重呼叫
  const s2 = makeState(['villager', 'werewolf', 'seer', 'witch', 'villager']);
  say(s2, 'p2', '我昨晚沒動，什麼都不知道', 1);
  let calls2 = 0;
  setAiModelForTest(async () => {
    calls2 += 1;
    return JSON.stringify({ speech: '2 號你說「我昨晚沒動」，先講清楚，我暫定投 2 號。', intendedVoteSeat: 2, notes: 'n' });
  });
  const d2 = await aiDecide(s2, ME, 'speech');
  assert.equal(calls2, 1, '真引文不應重呼叫');
  assert.equal(d2.source, 'model');
  setAiModelForTest(null);
});

test('DA-4 重呼叫後仍假引文：剝引號降格歸納，不走備援', async () => {
  const s = makeState(['villager', 'werewolf', 'seer', 'witch', 'villager']);
  say(s, 'p2', '我昨晚沒動', 1);
  setAiModelForTest(async () => JSON.stringify({
    speech: '2 號你剛說「我夜裡刀了 3 號」，我這輪投 2 號。', intendedVoteSeat: 2, notes: 'n',
  }));
  const d = await aiDecide(s, ME, 'speech');
  assert.equal(d.source, 'model', '不應整則走備援');
  assert.ok(!d.speech.includes('「我夜裡刀了'), `假引文引號應剝掉：${d.speech}`);
  assert.equal(getAiUsageStats().qualityRepairs, 1);
  setAiModelForTest(null);
});

test('DA-5 公開表態優先於 intendedVoteSeat 欄位，立場帳本進下次上下文', async () => {
  const s = makeState(['villager', 'werewolf', 'seer', 'witch', 'villager']);
  say(s, 'p2', '我昨晚沒動，什麼都不知道', 1);
  setAiModelForTest(async () => JSON.stringify({
    speech: '2 號說法對不上，我這輪投 2 號。', intendedVoteSeat: 4, notes: '投4',
  }));
  const d = await aiDecide(s, ME, 'speech');
  assert.equal(d.intendedVoteSeat, 2, '嘴上投 2 號，帳本就記 2 號');
  // notes 被下一輪覆寫，帳本仍在
  setAiModelForTest(async () => JSON.stringify({
    speech: '先聽大家講，我還沒決定。', intendedVoteSeat: null, notes: '重新想',
  }));
  await aiDecide(s, ME, 'speech');
  const { user } = buildAiContext(s, ME, 'vote');
  assert.ok(user.includes('立場帳本'), '投票上下文應含立場帳本');
  assert.ok(user.includes('上次公開立場') && user.includes('2 號'), `帳本應記投 2 號：${user.slice(user.indexOf('立場帳本'), user.indexOf('立場帳本') + 300)}`);
  assert.ok(user.includes('不要無聲翻盤'));
  setAiModelForTest(null);
});

test('DA-6 逐字重複自己上一句觸發修正重呼叫', async () => {
  const s = makeState(['villager', 'werewolf', 'seer', 'witch', 'villager']);
  say(s, 'p2', '我昨晚沒動', 1);
  const line = '2 號說法對不上，我這輪投 2 號。';
  let calls = 0;
  setAiModelForTest(async () => {
    calls += 1;
    if (calls <= 2) return JSON.stringify({ speech: line, intendedVoteSeat: 2, notes: 'n' });
    return JSON.stringify({ speech: '我還是盯 2 號，他昨晚的說法跟票型對不起來。', intendedVoteSeat: 2, notes: 'n' });
  });
  await aiDecide(s, ME, 'speech'); // 第一次正常
  const d = await aiDecide(s, ME, 'speech'); // 第二次逐字重複 → 重呼叫修正
  assert.equal(calls, 3, `重複應多呼叫一次修正：${calls}`);
  assert.notEqual(d.speech, line);
  setAiModelForTest(null);
});

test('DA-7 small_discuss 模型表態也記 intendedVoteSeat 與帳本', async () => {
  const s = makeState(['villager', 'werewolf', 'seer', 'robber'], { mode: 'small', phase: 'SMALL_DISCUSS', round: 1 });
  s.smallInitialRoles = { [ME]: 'villager', p2: 'werewolf', p3: 'seer', p4: 'robber' };
  s.smallNightInfo = { [ME]: [] };
  setAiModelForTest(async () => JSON.stringify({
    speech: '我是村民，2 號報的身分對不上，我暫定投 2 號。', notes: '盯2',
  }));
  const d = await aiDecide(s, ME, 'small_discuss');
  assert.equal(d.intendedVoteSeat, 2, '輕量討論表態應解析投票意向（舊版丟棄）');
  const { user } = buildAiContext(s, ME, 'vote');
  assert.ok(user.includes('立場帳本') && user.includes('2 號'));
  setAiModelForTest(null);
});
