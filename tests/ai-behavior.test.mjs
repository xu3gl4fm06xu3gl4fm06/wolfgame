// V4 第三輪：AI 行為測試（純函式，不啟動伺服器、不打外部 API）。
// 驗證：知道自己的角色能力、依公開發言改變懷疑與投票、不重複同一句話、
// 派對模式狼人不投隊友、預言家依查驗投票、程式不把「誰是 AI」餵給模型。
process.env.GEMINI_API_KEY_1 = '';
process.env.GEMINI_API_KEY_2 = '';

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { createInitialState, cloneConfig } from '../dist/server/server/state.js';
import { DEFAULT_CONFIG } from '../dist/server/shared/constants.js';
import {
  aiSpeakText, aiVoteTarget, resetAiMemory, aiSuspicionSnapshot,
} from '../dist/server/server/ai.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => readFileSync(path.join(ROOT, rel), 'utf8');

const ME = 'ai:midoriya_izuku';

function makeState(roles, { mode = 'standard', round = 2, phase = 'DAY_SPEECH' } = {}) {
  resetAiMemory();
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
  });
  return s;
}

function say(s, sender, nick, text) {
  s.messages.push({ channel: 'public_speech', senderId: sender, nickname: nick, text, ts: Date.now() });
}

test('AB-1 AI 發言不重複：同一局連續 8 次發言，每句都不一樣', async () => {
  const s = makeState(['villager', 'werewolf', 'seer', 'witch', 'villager']);
  say(s, 'p2', '玩家2', '我覺得 3 號很可疑，他一直不講話');
  say(s, 'p4', '玩家4', '3 號的回應很心虛，我也覺得他有問題');
  const lines = [];
  for (let i = 0; i < 8; i += 1) lines.push(await aiSpeakText(s, ME));
  assert.equal(new Set(lines).size, lines.length, `不得重複：${lines.join('／')}`);
  for (const line of lines) {
    assert.ok(line.length >= 8, `每則發言都要有內容：${line}`);
    assert.equal(line.includes('AI'), false, '不得自稱 AI');
  }
});

test('AB-2 依公開指控改變懷疑與投票（不是固定投同一人）', async () => {
  // 全場都在指 3 號 → AI 應該投 3 號
  const a = makeState(['villager', 'werewolf', 'seer', 'witch', 'villager']);
  say(a, 'p2', '玩家2', '3 號很可疑，他整輪都在附和');
  say(a, 'p4', '玩家4', '我也覺得 3 號有問題，票他');
  say(a, 'p5', '玩家5', '3 號心虛，先投他');
  const aVotes = Array.from({ length: 5 }, () => aiVoteTarget(a, ME));
  assert.ok(aVotes.filter((v) => v === 'p3').length >= 4, `應集中投 3 號：${aVotes}`);

  // 換成大家都在指 2 號 → AI 的票應該跟著改
  const b = makeState(['villager', 'werewolf', 'seer', 'witch', 'villager']);
  say(b, 'p3', '玩家3', '2 號的說法前後矛盾，很可疑');
  say(b, 'p4', '玩家4', '2 號在帶風向，我投他');
  say(b, 'p5', '玩家5', '2 號有問題，先處理他');
  const bVotes = Array.from({ length: 5 }, () => aiVoteTarget(b, ME));
  assert.ok(bVotes.filter((v) => v === 'p2').length >= 4, `應改投 2 號：${bVotes}`);
});

test('AB-3 派對模式的狼人不投自己的狼隊友', () => {
  const s = makeState(['werewolf', 'werewolf', 'seer', 'witch', 'villager']);
  const votes = Array.from({ length: 20 }, () => aiVoteTarget(s, ME));
  assert.equal(votes.includes('p2'), false, `狼人不得投狼隊友：${votes}`);
});

test('AB-4 預言家依自己的查驗結果投票', () => {
  const s = makeState(['seer', 'werewolf', 'villager', 'villager', 'villager']);
  s.seerHistory[ME] = [{ targetId: 'p4', camp: 'wolf' }];
  const votes = Array.from({ length: 6 }, () => aiVoteTarget(s, ME));
  assert.ok(votes.filter((v) => v === 'p4').length >= 5, `應投查到的狼：${votes}`);
  // 查驗到好人 → 不該投他
  const s2 = makeState(['seer', 'werewolf', 'villager', 'villager', 'villager']);
  s2.seerHistory[ME] = [{ targetId: 'p3', camp: 'good' }];
  const votes2 = Array.from({ length: 10 }, () => aiVoteTarget(s2, ME));
  assert.equal(votes2.includes('p3'), false, `不該投查過的好人：${votes2}`);
});

test('AB-5 AI 不知道誰是 AI：提示與程式不得使用 ai: 前綴或 AI 名單', () => {
  const ai = read('server/ai.ts');
  // 局面摘要只用暱稱與座位號，不看 playerId 是否為 ai:
  const brief = ai.slice(ai.indexOf('function gameBrief'), ai.indexOf('const STRATEGY_RULES'));
  assert.equal(brief.includes('isAiPlayer'), false, '不得用 isAiPlayer 判斷誰是 AI');
  assert.equal(brief.includes('ai:'), false, '不得把 ai: 前綴寫進提示');
  assert.ok(ai.includes('你不知道誰是 AI'), '提示要明確說不知道誰是 AI');
  assert.ok(ai.includes('其他所有人都可能是狼人'), '要把其他人都當成潛在狼人');
});

test('AB-6 提示包含角色與能力說明（不是只有名字）', () => {
  const ai = read('server/ai.ts');
  assert.ok(ai.includes('function roleAbility'), '應有角色能力摘要');
  assert.ok(ai.includes('def.desc') || ai.includes('ROLE_BY_ID[role].desc'), '能力說明要取自角色註冊表');
  assert.ok(ai.includes('【你的角色與能力】'), '提示要標明角色與能力');
  assert.ok(ai.includes('【你的私有資訊】'), '提示要帶合法私有資訊');
});

test('AB-7 有重複防護與記憶，避免一直講同一句', () => {
  const ai = read('server/ai.ts');
  assert.ok(ai.includes('function isRepeated'), '應有重複判斷');
  assert.ok(ai.includes('function remember'), '應記錄說過的話');
  assert.ok(ai.includes('你之前說過的話（不要重複'), '提示要列出自己說過的話');
  assert.ok(ai.includes('resetAiMemory'), '開新局要清空記憶');
});

test('AB-8 備援句會用到角色能力（預言家查到狼會講出來）', async () => {
  const s = makeState(['seer', 'werewolf', 'villager', 'villager', 'villager']);
  s.seerHistory[ME] = [{ targetId: 'p2', camp: 'wolf' }];
  const line = await aiSpeakText(s, ME);
  assert.ok(line.includes('狼'), `預言家備援句應提到查到的狼：${line}`);
  assert.ok(line.includes('2 號'), `應指出查驗到的座位：${line}`);
});

test('AB-9 懷疑分數只從公開訊息累積（不會偷看角色）', () => {
  const s = makeState(['villager', 'werewolf', 'seer', 'witch', 'villager']);
  say(s, 'p2', '玩家2', '4 號很可疑');
  aiVoteTarget(s, ME); // 觸發讀取公開訊息
  const snap = aiSuspicionSnapshot(ME);
  assert.ok((snap.p4 ?? 0) > 0, '被公開指出的 4 號應提高懷疑');
  assert.equal(Object.keys(snap).includes('p3'), true, '其他玩家也應有基礎分數');
});
