// AI 真模型路徑 mock 上游稽核：假金鑰 + stub fetch，不打外部 API。
// 驗證解析/備援/pace/冷卻/log 可見/API 用量計數。
process.env.GEMINI_API_KEY_1 = 'fake-key-1';
process.env.GEMINI_API_KEY_2 = 'fake-key-2';

import test from 'node:test';
import assert from 'node:assert/strict';
import { generateAiText, extractJsonObject, setGeminiTimingForTest } from '../dist/server/server/gemini.js';
import {
  aiDecide, setAiModelForTest, getAiUsageStats, resetAiUsageStats, resetAiMemory,
} from '../dist/server/server/ai.js';
import { gameAiDecideJson, setGameAiModelForTest, gameAiFallbackCount } from '../dist/server/server/gameAi.js';
import { ucDescribeValid } from '../dist/server/server/undercover.js';
import { createInitialState, cloneConfig } from '../dist/server/server/state.js';
import { DEFAULT_CONFIG } from '../dist/server/shared/constants.js';

const realFetch = globalThis.fetch;
const realWarn = console.warn;
let logs = [];
console.warn = (...a) => logs.push(a.join(' '));

function resp(status, body, headers = {}) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: (h) => headers[h.toLowerCase()] ?? null },
    json: async () => body,
  };
}
const okText = (t, finish = 'STOP') => resp(200, {
  candidates: [{ content: { parts: [{ text: t }] }, finishReason: finish }],
});

/** handler(n, key) 回 Response 或 throw；回傳 {result, calls:[{key,at}]} */
async function upstream(handler, opts = { json: true }) {
  logs = [];
  setGeminiTimingForTest({ paceMs: 40, retry429Ms: 30, timeoutMs: 1000, cooldown429Ms: 5000, cooldownConfigMs: 5000 });
  const calls = [];
  globalThis.fetch = async (url, init) => {
    calls.push({ key: init.headers['x-goog-api-key'], at: Date.now() });
    return handler(calls.length, init.headers['x-goog-api-key']);
  };
  const result = await generateAiText('sys', 'user', opts);
  return { result, calls };
}
function restore() {
  globalThis.fetch = realFetch;
  setGeminiTimingForTest(null);
}

test('AT-1 正常/thought 過濾/空回應/拒答 finish/壞 body/400 不重試', async () => {
  let r = await upstream(() => okText('{"a":1}'));
  assert.equal(r.result, '{"a":1}');
  assert.equal(r.calls.length, 1);

  r = await upstream(() => resp(200, {
    candidates: [{ content: { parts: [{ text: '思考內容', thought: true }, { text: '{"a":2}' }] }, finishReason: 'STOP' }],
  }));
  assert.equal(r.result, '{"a":2}', 'thought part 不可混入輸出');

  r = await upstream(() => resp(200, { promptFeedback: { blockReason: 'SAFETY' } }));
  assert.equal(r.result, null);
  assert.ok(logs.some((l) => l.includes('empty_response')), logs.join('|'));

  r = await upstream(() => resp(200, { candidates: [{ content: { parts: [] }, finishReason: 'SAFETY' }] }));
  assert.equal(r.result, null);
  assert.ok(logs.some((l) => l.includes('finish=SAFETY')), logs.join('|'));

  r = await upstream(() => ({ ok: true, status: 200, headers: { get: () => null }, json: async () => { throw new Error('bad'); } }));
  assert.equal(r.result, null);
  assert.ok(logs.some((l) => l.includes('bad_response_json')));

  r = await upstream(() => resp(400, { error: { message: 'bad' } }));
  assert.equal(r.result, null);
  assert.equal(r.calls.length, 1, '400 不重試、不換 key');
  restore();
});

test('AT-2 401 換備援 key；全失效進冷卻，之後決策零呼叫', async () => {
  let r = await upstream((n) => (n === 1 ? resp(401, {}) : okText('{"a":3}')));
  assert.equal(r.result, '{"a":3}');
  assert.deepEqual(r.calls.map((c) => c.key), ['fake-key-1', 'fake-key-2']);

  r = await upstream(() => resp(403, {}));
  assert.equal(r.result, null);
  assert.equal(r.calls.length, 2, '兩把都試過');
  assert.ok(logs.some((l) => l.includes('cooldown reason=auth')), logs.join('|'));

  // 冷卻中：不打網路、直接 null、log 看得到原因
  logs = [];
  let fetches = 0;
  globalThis.fetch = async () => { fetches += 1; return okText('{"a":9}'); };
  const during = await generateAiText('sys', 'user', { json: true });
  assert.equal(during, null);
  assert.equal(fetches, 0, '冷卻中不可再打上游');
  assert.ok(logs.some((l) => l.includes('cooldown_auth')), logs.join('|'));
  restore();
});

test('AT-3 429：Retry-After 長不立即重試並冷卻；短退避重試；兩次失敗冷卻', async () => {
  let r = await upstream(() => resp(429, {}, { 'retry-after': '120' }));
  assert.equal(r.result, null);
  assert.equal(r.calls.length, 1, 'Retry-After 120s 不可 6 秒後硬重試');
  assert.ok(logs.some((l) => l.includes('cooldown reason=http_429')), logs.join('|'));

  r = await upstream((n) => (n === 1 ? resp(429, {}, { 'retry-after': '0' }) : okText('{"a":4}')));
  assert.equal(r.result, '{"a":4}');
  assert.equal(r.calls.length, 2);
  assert.ok(r.calls.every((c) => c.key === 'fake-key-1'), '429 同 key 重試，不換 key 燒額度');

  r = await upstream(() => resp(429, {}));
  assert.equal(r.result, null);
  assert.equal(r.calls.length, 2, '最多重試一次');
  assert.ok(logs.some((l) => l.includes('cooldown reason=http_429')));

  logs = [];
  let fetches = 0;
  globalThis.fetch = async () => { fetches += 1; return okText('{}'); };
  assert.equal(await generateAiText('sys', 'user', { json: true }), null);
  assert.equal(fetches, 0, '429 冷卻中零呼叫，fallback 立即接手不卡 9.5 秒');
  restore();
});

test('AT-4 網路錯誤/逾時重試一次；500 同 key 重試；404 冷卻', async () => {
  let r = await upstream((n) => {
    if (n === 1) throw new Error('fetch failed');
    return okText('{"a":5}');
  });
  assert.equal(r.result, '{"a":5}');
  assert.equal(r.calls.length, 2);

  r = await upstream(() => { throw new DOMException('timed out', 'TimeoutError'); });
  assert.equal(r.result, null);
  assert.equal(r.calls.length, 2, '逾時只重試一次');
  assert.ok(logs.some((l) => l.includes('network_or_timeout')));

  r = await upstream((n) => (n === 1 ? resp(500, {}) : okText('{"a":6}')));
  assert.equal(r.result, '{"a":6}');
  assert.ok(r.calls.every((c) => c.key === 'fake-key-1'));

  r = await upstream(() => resp(404, {}));
  assert.equal(r.result, null);
  assert.equal(r.calls.length, 1);
  assert.ok(logs.some((l) => l.includes('cooldown reason=http_404')), logs.join('|'));
  restore();
});

test('AT-5 pace 串行節流：並行呼叫間隔不小於 paceMs', async () => {
  logs = [];
  setGeminiTimingForTest({ paceMs: 120, retry429Ms: 30, cooldown429Ms: 5000, cooldownConfigMs: 5000 });
  const ats = [];
  globalThis.fetch = async () => { ats.push(Date.now()); return okText('{"a":1}'); };
  await Promise.all([
    generateAiText('s', 'u', { json: true }),
    generateAiText('s', 'u', { json: true }),
    generateAiText('s', 'u', { json: true }),
  ]);
  assert.equal(ats.length, 3);
  assert.ok(ats[1] - ats[0] >= 110, `間隔 ${ats[1] - ats[0]}ms`);
  assert.ok(ats[2] - ats[1] >= 110, `間隔 ${ats[2] - ats[1]}ms`);
  restore();
});

test('AT-6 extractJsonObject：fence/前後廢話/字串內括號/壞 JSON', () => {
  assert.deepEqual(extractJsonObject('{"a":1}'), { a: 1 });
  assert.deepEqual(extractJsonObject('好的：\n```json\n{"a":1}\n```'), { a: 1 });
  assert.deepEqual(extractJsonObject('{"a":1} 希望有幫助 :) }'), { a: 1 }, 'JSON 後含 } 的廢話不可弄壞解析');
  assert.deepEqual(extractJsonObject('{"speech":"他說{你好}，還笑"}'), { speech: '他說{你好}，還笑' });
  assert.equal(extractJsonObject('抱歉，我不能協助。'), null);
  assert.equal(extractJsonObject('{"a":}'), null);
  assert.equal(extractJsonObject('{"a":1,'), null, '截斷 JSON 回 null 走備援');
  assert.equal(extractJsonObject(''), null);
});

function makeState() {
  resetAiMemory();
  resetAiUsageStats();
  const s = createInitialState();
  const roles = ['villager', 'werewolf', 'seer', 'witch', 'villager'];
  s.config = cloneConfig({ ...DEFAULT_CONFIG, roles: roles.map((r) => ({ roleId: r, count: 1 })) });
  s.configDraft = cloneConfig(s.config);
  s.started = true;
  s.round = 2;
  s.phase = 'DAY_SPEECH';
  roles.forEach((r, i) => {
    s.seats[i].playerId = i === 0 ? 'ai:midoriya_izuku' : `p${i + 1}`;
    s.seats[i].nickname = `玩家${i + 1}`;
    s.seats[i].role = r;
    s.seats[i].alive = true;
    s.seats[i].ready = true;
    s.seats[i].online = true;
  });
  s.publicRoleConfig = roles.map((r) => ({ roleId: r, name: r, count: 1 }));
  return s;
}

test('AT-7 aiDecide 用量：parse 重試計入 modelCalls；拒答/零寬/超長走對路', async () => {
  const s = makeState();
  logs = [];
  let n = 0;
  setAiModelForTest(async () => {
    n += 1;
    return n === 1 ? '{"speech":}' : JSON.stringify({ speech: '2號說法前後矛盾，先講清楚。', intendedVoteSeat: 2, notes: 'n' });
  });
  let d = await aiDecide(s, 'ai:midoriya_izuku', 'speech');
  assert.equal(d.source, 'model');
  let stats = getAiUsageStats();
  assert.equal(stats.calls, 1, '決策數 1');
  assert.equal(stats.modelCalls, 2, '實際模型呼叫 2（含 parse 重試），用量不可少計');

  setAiModelForTest(async () => '抱歉，我不能協助這個請求。');
  d = await aiDecide(s, 'ai:midoriya_izuku', 'speech');
  assert.equal(d.source, 'fallback');
  assert.ok(d.speech && d.speech.length > 0, '備援發言不可空白');
  stats = getAiUsageStats();
  assert.equal(stats.fallbackReasons.parse_error, 1);
  assert.ok(logs.some((l) => l.includes('fallback type=speech reason=parse_error')), logs.join('|'));

  setAiModelForTest(async () => JSON.stringify({ speech: '​‌‍﻿', notes: '' }));
  d = await aiDecide(s, 'ai:midoriya_izuku', 'speech');
  assert.equal(d.source, 'fallback', '零寬字元-only 發言視同無效，不可送出空白訊息');
  assert.ok(d.speech.trim().length > 0);

  setAiModelForTest(async () => JSON.stringify({ speech: '狼'.repeat(100000), notes: 'x'.repeat(100000) }));
  d = await aiDecide(s, 'ai:midoriya_izuku', 'speech');
  assert.equal(d.source, 'model');
  assert.ok(d.speech.length <= 200, `超長發言截斷：${d.speech.length}`);
  assert.ok(d.notes.length <= 400, `超長 notes 截斷：${d.notes.length}`);
  setAiModelForTest(null);
});

test('AT-8 gameAi：JSON 後廢話可解析；拒答備援計數+log；臥底零寬描述無效', async () => {
  logs = [];
  setGameAiModelForTest(async () => '{"describe":"圓圓的","notes":"n"} 希望有幫助 :) }');
  let r = await gameAiDecideJson('undercover', 'ai:x', 'rules', 'situation');
  assert.deepEqual(r, { describe: '圓圓的', notes: 'n' });

  const before = gameAiFallbackCount();
  setGameAiModelForTest(async () => '抱歉，我無法完成。');
  r = await gameAiDecideJson('undercover', 'ai:x', 'rules', 'situation');
  assert.equal(r, null);
  assert.equal(gameAiFallbackCount() - before, 1);
  assert.ok(logs.some((l) => l.includes('[game-ai] fallback game=undercover reason=parse_error')), logs.join('|'));
  setGameAiModelForTest(null);

  const room = { words: { p1: '蘋果' } };
  assert.equal(ucDescribeValid(room, 'p1', '​‌‍'), false, '零寬-only 描述無效');
  assert.equal(ucDescribeValid(room, 'p1', '？？？'), false, '標點-only 描述無效');
  assert.equal(ucDescribeValid(room, 'p1', '圓圓紅紅的'), true);
  console.warn = realWarn;
});
