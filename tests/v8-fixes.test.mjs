// V8：AI 結構化認知／計畫／證據發言回歸測試（無外部 API）。
process.env.GEMINI_API_KEY_1 = '';
process.env.GEMINI_API_KEY_2 = '';

import test from 'node:test';
import assert from 'node:assert/strict';
import { createInitialState, cloneConfig } from '../dist/server/server/state.js';
import { DEFAULT_CONFIG } from '../dist/server/shared/constants.js';
import {
  aiSpeakText, aiVoteTarget, aiCognitionSnapshot, resetAiMemory, setAiModelForTest,
} from '../dist/server/server/ai.js';

function makeState(specs, { phase = 'DAY_SPEECH', round = 2 } = {}) {
  resetAiMemory();
  const s = createInitialState();
  s.config = cloneConfig({ ...DEFAULT_CONFIG, roles: specs.map((x) => ({ roleId: x.role, count: 1 })) });
  s.configDraft = cloneConfig(s.config);
  s.started = true; s.round = round; s.phase = phase;
  specs.forEach((x, i) => {
    s.seats[i].playerId = x.id; s.seats[i].nickname = x.nick; s.seats[i].role = x.role;
    s.seats[i].alive = x.alive !== false; s.seats[i].ready = true; s.seats[i].isAi = x.id.startsWith('ai:');
  });
  return s;
}
function say(s, sender, nick, text) {
  s.messages.push({ channel: 'public_speech', senderId: sender, nickname: nick, text, ts: Date.now() + s.messages.length });
}
function log(s, text) {
  s.messages.push({ channel: 'system_log', senderId: null, nickname: null, text, ts: Date.now() + s.messages.length });
}

test('V8-1 認知抓矛盾與票型，不洩漏他人角色', () => {
  const s = makeState([
    { id: 'ai:midoriya_izuku', nick: '綠谷出久', role: 'villager' },
    { id: 'p2', nick: '阿哲', role: 'werewolf' },
    { id: 'p3', nick: '玩家3', role: 'seer' },
    { id: 'p4', nick: '玩家4', role: 'villager' },
    { id: 'p5', nick: '玩家5', role: 'witch' },
  ]);
  say(s, 'p2', '阿哲', '我是預言家，我查了 3 號，他是好人');
  say(s, 'p2', '阿哲', '等一下我改口，我沒查，剛剛是試反應');
  log(s, '第 1 輪投票結果：2號→3號、3號→2號、4號→2號、5號→2號。');
  const snap = aiCognitionSnapshot(s, 'ai:midoriya_izuku');
  const top = snap.beliefs[0];
  assert.ok(top.seat.includes('2 號'), `最可疑應為改口的 2 號：${JSON.stringify(snap.beliefs)}`);
  assert.ok(top.reasons.some((r) => r.includes('改口')), '理由應指出矛盾');
  assert.equal(JSON.stringify(snap.beliefs).includes('werewolf'), false, '不得洩漏角色 id');
  assert.equal(snap.plan.stanceTargetId, 'p2');
});

test('V8-2 備援發言引用原話、提出質疑、明確表態且投票一致', async () => {
  const s = makeState([
    { id: 'ai:bakugo_katsuki', nick: '爆豪勝己', role: 'villager' },
    { id: 'p2', nick: '阿哲', role: 'werewolf' },
    { id: 'p3', nick: '玩家3', role: 'seer' },
    { id: 'p4', nick: '玩家4', role: 'villager' },
    { id: 'p5', nick: '玩家5', role: 'witch' },
  ]);
  say(s, 'p2', '阿哲', '我是預言家，我查了 3 號，他是好人');
  say(s, 'p2', '阿哲', '我改口，我沒查，剛剛想試反應');
  say(s, 'p4', '玩家4', '2 號你跳了又改口，我投 2 號');
  const line = await aiSpeakText(s, 'ai:bakugo_katsuki');
  assert.ok(line.includes('「'), `應引用原話：${line}`);
  assert.ok(/？|講清楚|交代|解釋/.test(line), `應提出質疑：${line}`);
  const stance = [...line.matchAll(/投\s*(\d+)\s*號/g)].at(-1);
  assert.ok(stance, `應明確表態投幾號：${line}`);
  s.phase = 'DAY_VOTE';
  assert.equal(aiVoteTarget(s, 'ai:bakugo_katsuki'), `p${stance[1]}`, '發言與投票一致');
});

test('V8-3 被質疑時回應質疑點，不換話題', async () => {
  const s = makeState([
    { id: 'ai:koro_sensei', nick: '殺老師', role: 'villager' },
    { id: 'p2', nick: '阿哲', role: 'werewolf' },
    { id: 'p3', nick: '玩家3', role: 'seer' },
    { id: 'p4', nick: '玩家4', role: 'villager' },
  ]);
  say(s, 'p2', '阿哲', '1 號你昨晚到底做了什麼？為什麼一直不表態？');
  const line = await aiSpeakText(s, 'ai:koro_sensei');
  assert.ok(line.includes('阿哲') || line.includes('2 號'), `應回應質疑者：${line}`);
  assert.ok(/？|交代|身分/.test(line), `應反問或交代：${line}`);
});

test('V8-4 狼人被鎖定時悍跳且說法一致', async () => {
  const s = makeState([
    { id: 'ai:akabane_karma', nick: '赤羽業', role: 'werewolf' },
    { id: 'p2', nick: '玩家2', role: 'seer' },
    { id: 'p3', nick: '玩家3', role: 'villager' },
    { id: 'p4', nick: '玩家4', role: 'villager' },
    { id: 'p5', nick: '玩家5', role: 'witch' },
    { id: 'p6', nick: '玩家6', role: 'werewolf' },
  ]);
  say(s, 'p2', '玩家2', '1 號很可疑，我投 1 號');
  say(s, 'p3', '玩家3', '1 號心虛，先投 1 號');
  say(s, 'p4', '玩家4', '1 號有問題，票 1 號');
  const first = await aiSpeakText(s, 'ai:akabane_karma');
  assert.ok(first.includes('預言家'), `被鎖定狼人應悍跳：${first}`);
  const target = [...first.matchAll(/投\s*(\d+)\s*號/g)].at(-1)?.[1];
  const second = await aiSpeakText(s, 'ai:akabane_karma');
  assert.ok(second.includes('預言家') || second.includes(`${target} 號`), `悍跳說法應一致：${second}`);
  s.phase = 'DAY_VOTE';
  assert.notEqual(aiVoteTarget(s, 'ai:akabane_karma'), 'p6', '狼人不投隊友');
});

test('V8-5 同局連續發言不重複且多數有證據與立場', async () => {
  const s = makeState([
    { id: 'ai:midoriya_izuku', nick: '綠谷出久', role: 'villager' },
    { id: 'ai:bakugo_katsuki', nick: '爆豪勝己', role: 'werewolf' },
    { id: 'p3', nick: '玩家3', role: 'seer' },
    { id: 'p4', nick: '玩家4', role: 'villager' },
    { id: 'p5', nick: '玩家5', role: 'witch' },
    { id: 'p6', nick: '玩家6', role: 'villager' },
  ]);
  say(s, 'p3', '玩家3', '我是預言家，2 號我查過是好人');
  say(s, 'p4', '玩家4', '6 號一直保 2 號，你們是不是同隊？');
  log(s, '第 1 輪投票結果：3號→6號、4號→6號、5號→2號、6號→4號。');
  // V20：發言由模型決定，用 mock 模型回傳帶證據與立場的句子（避免備援隨機造成 flaky）
  let call = 0;
  setAiModelForTest(async () => {
    call += 1;
    return JSON.stringify({
      speech: `第 ${call} 次盤：4 號說「6 號一直保 2 號」，票型也對得上，我先投 6 號，6 號你解釋一下。`,
      intendedVoteSeat: 6, daySkill: null, notes: `mock ${call}`,
    });
  });
  const lines = [];
  for (let i = 0; i < 8; i++) {
    const who = i % 2 === 0 ? 'ai:midoriya_izuku' : 'ai:bakugo_katsuki';
    const seat = s.seats.find((x) => x.playerId === who);
    const line = await aiSpeakText(s, who);
    lines.push(line);
    say(s, who, seat.nickname, line);
  }
  assert.equal(new Set(lines).size, lines.length, `不得完全重複：${lines.join('／')}`);
  const withEvidence = lines.filter((x) => x.includes('「') || /票|查|出局|指控|判斷/.test(x)).length;
  const withStance = lines.filter((x) => /投\s*\d+\s*號/.test(x)).length;
  assert.ok(withEvidence >= 6, `多數應引用證據：${lines.join('／')}`);
  assert.ok(withStance >= 6, `多數應明確表態：${lines.join('／')}`);
  setAiModelForTest(null);
});
