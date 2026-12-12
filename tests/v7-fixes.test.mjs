// V7：AI 深度實測修正 + UI 實色去描邊回歸測試（純函式，不打外部 API）。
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
  aiNightTarget, aiVoteTarget, aiSpeakText, aiWitchAction, aiDaySkill, resetAiMemory,
} from '../dist/server/server/ai.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => readFileSync(path.join(ROOT, rel), 'utf8');

function makeState(specs, { phase = 'DAY_SPEECH', round = 2 } = {}) {
  resetAiMemory();
  const s = createInitialState();
  s.config = cloneConfig({
    ...DEFAULT_CONFIG,
    roles: specs.map((x) => ({ roleId: x.role, count: 1 })),
  });
  s.configDraft = cloneConfig(s.config);
  s.started = true;
  s.round = round;
  s.phase = phase;
  specs.forEach((x, i) => {
    s.seats[i].playerId = x.id;
    s.seats[i].nickname = x.nick;
    s.seats[i].role = x.role;
    s.seats[i].alive = x.alive !== false;
    s.seats[i].ready = true;
    s.seats[i].isAi = x.id.startsWith('ai:');
  });
  return s;
}
function say(s, sender, nick, text) {
  s.messages.push({ channel: 'public_speech', senderId: sender, nickname: nick, text, ts: Date.now() + s.messages.length });
}

test('V7-1 守衛不連守同一人', () => {
  const s = makeState([
    { id: 'ai:midoriya_izuku', nick: '綠谷出久', role: 'guard' },
    { id: 'p2', nick: '玩家2', role: 'seer' },
    { id: 'p3', nick: '玩家3', role: 'werewolf' },
    { id: 'p4', nick: '玩家4', role: 'villager' },
    { id: 'p5', nick: '玩家5', role: 'villager' },
  ], { phase: 'NIGHT_GUARD' });
  say(s, 'p2', '玩家2', '我是預言家，3 號是狼');
  s.nightActions.lastGuardTarget = 'p2';
  const target = aiNightTarget(s, 'ai:midoriya_izuku');
  assert.notEqual(target, 'p2', '不可連守上一晚同一人');
});

test('V7-2 狼隊 AI 協調同一個刀人目標，且優先跳神職者', () => {
  const s = makeState([
    { id: 'ai:midoriya_izuku', nick: '綠谷出久', role: 'werewolf' },
    { id: 'ai:bakugo_katsuki', nick: '爆豪勝己', role: 'werewolf' },
    { id: 'p3', nick: '玩家3', role: 'seer' },
    { id: 'p4', nick: '玩家4', role: 'villager' },
    { id: 'p5', nick: '玩家5', role: 'villager' },
    { id: 'p6', nick: '玩家6', role: 'witch' },
  ], { phase: 'NIGHT_WOLF' });
  say(s, 'p3', '玩家3', '我是預言家，4 號是好人');
  const a = aiNightTarget(s, 'ai:midoriya_izuku');
  const b = aiNightTarget(s, 'ai:bakugo_katsuki');
  assert.equal(a, b, '狼隊應協調同一目標');
  assert.equal(a, 'p3', '應優先刀公開跳預言家的人');
});

test('V7-3 女巫毒藥只毒被多人指控者，不毒跳神職者', () => {
  const s = makeState([
    { id: 'ai:midoriya_izuku', nick: '綠谷出久', role: 'witch' },
    { id: 'p2', nick: '玩家2', role: 'seer' },
    { id: 'p3', nick: '玩家3', role: 'werewolf' },
    { id: 'p4', nick: '玩家4', role: 'villager' },
    { id: 'p5', nick: '玩家5', role: 'villager' },
  ], { phase: 'NIGHT_WITCH' });
  say(s, 'p2', '玩家2', '我查到 3 號是狼');
  say(s, 'p4', '玩家4', '3 號很可疑，我投他');
  say(s, 'p5', '玩家5', '3 號心虛，先投他');
  const d = aiWitchAction(s, 'ai:midoriya_izuku');
  assert.equal(d.action, 'poison');
  assert.equal(d.targetId, 'p3');
  // 沒人被指控時不亂毒
  const s2 = makeState([
    { id: 'ai:midoriya_izuku', nick: '綠谷出久', role: 'witch' },
    { id: 'p2', nick: '玩家2', role: 'seer' },
    { id: 'p3', nick: '玩家3', role: 'werewolf' },
    { id: 'p4', nick: '玩家4', role: 'villager' },
  ], { phase: 'NIGHT_WITCH' });
  assert.equal(aiWitchAction(s2, 'ai:midoriya_izuku').action, 'skip');
});

test('V7-4 發言表態投誰，投票就投誰', async () => {
  const s = makeState([
    { id: 'ai:midoriya_izuku', nick: '綠谷出久', role: 'villager' },
    { id: 'p2', nick: '玩家2', role: 'werewolf' },
    { id: 'p3', nick: '玩家3', role: 'seer' },
    { id: 'p4', nick: '玩家4', role: 'villager' },
    { id: 'p5', nick: '玩家5', role: 'villager' },
  ]);
  say(s, 'p3', '玩家3', '2 號很可疑，他整輪都在附和');
  say(s, 'p4', '玩家4', '2 號有問題，我投他');
  say(s, 'p5', '玩家5', '2 號心虛，先處理他');
  const line = await aiSpeakText(s, 'ai:midoriya_izuku');
  const m = line.match(/投\s*(\d+)\s*號/);
  s.phase = 'DAY_VOTE';
  const vote = aiVoteTarget(s, 'ai:midoriya_izuku');
  if (m) {
    const seat = s.seats.find((x) => x.index === Number(m[1]));
    assert.equal(vote, seat.playerId, `發言說投 ${m[1]} 號就應投他：${line}`);
  }
});

test('V7-5 AI 白天技能：騎士/長老/幽靈/白狼王有證據才用', () => {
  const knight = makeState([
    { id: 'ai:midoriya_izuku', nick: '綠谷出久', role: 'knight' },
    { id: 'p2', nick: '玩家2', role: 'werewolf' },
    { id: 'p3', nick: '玩家3', role: 'seer' },
    { id: 'p4', nick: '玩家4', role: 'villager' },
    { id: 'p5', nick: '玩家5', role: 'villager' },
  ]);
  say(knight, 'p3', '玩家3', '2 號是狼，我查到了');
  say(knight, 'p4', '玩家4', '2 號很可疑');
  say(knight, 'p5', '玩家5', '2 號心虛，投他');
  assert.equal(aiDaySkill(knight, 'ai:midoriya_izuku')?.type, 'KNIGHT_DUEL');

  const ghost = makeState([
    { id: 'ai:midoriya_izuku', nick: '綠谷出久', role: 'ghost' },
    { id: 'p2', nick: '玩家2', role: 'werewolf', alive: false },
    { id: 'p3', nick: '玩家3', role: 'seer' },
    { id: 'p4', nick: '玩家4', role: 'villager' },
  ]);
  assert.equal(aiDaySkill(ghost, 'ai:midoriya_izuku')?.type, 'GHOST_TALK');

  const quiet = makeState([
    { id: 'ai:midoriya_izuku', nick: '綠谷出久', role: 'knight' },
    { id: 'p2', nick: '玩家2', role: 'werewolf' },
    { id: 'p3', nick: '玩家3', role: 'seer' },
    { id: 'p4', nick: '玩家4', role: 'villager' },
  ], { round: 1 });
  assert.equal(aiDaySkill(quiet, 'ai:midoriya_izuku'), null, '沒證據不亂用一次性技能');
});

test('V7-6 UI 實色填滿、去描邊（V7 層）', () => {
  const css = read('src/styles.css');
  const v7 = css.slice(css.indexOf('V7 重新設計'));
  assert.ok(v7.includes('--paper: #f3ead2'), '紙色面板');
  assert.ok(v7.includes('--marigold: #f2b33d'), '月亮黃主行動');
  assert.ok(v7.includes('border: none !important'), '卡片按鈕去描邊');
  assert.ok(/\.btn-primary \{ background: var\(--marigold\)/.test(v7), '主按鈕實色填滿');
  assert.ok(/\.panel, \.pane \{[^}]*background: var\(--paper\)/.test(v7), '面板實色填滿');
  assert.equal(/border:\s*1px solid/.test(v7), false, 'V7 層不得再用 1px 描邊包卡片');
});
