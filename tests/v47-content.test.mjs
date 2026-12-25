// V47 內容/效能稽核測試：小遊戲 AI 共用判斷原則注入、誰是臥底票型公開、
// 靜態快取分級、說明書按需載入（不進首屏 bundle）。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { gameAiDecideJson, setGameAiModelForTest, MINI_AI_PRINCIPLES } from '../dist/server/server/gameAi.js';
import { createUcRoom, ucStart, ucApplyDescribe, ucApplyVote, ucCurrentSpeaker } from '../dist/server/server/undercover.js';

test('V47-1 小遊戲 AI system 含防帶風向/立場一致/引用證據原則', async () => {
  let seenSystem = '';
  setGameAiModelForTest(async (system) => { seenSystem = system; return '{"ok":true}'; });
  try {
    await gameAiDecideJson('undercover', 'ai:x', '規則', '情境');
    assert.ok(seenSystem.includes(MINI_AI_PRINCIPLES));
    for (const kw of ['不要被帶風向', '立場前後一致', '引用具體證據', '不要複述別人']) {
      assert.ok(seenSystem.includes(kw), kw);
    }
    await gameAiDecideJson('monopoly', 'ai:x', '規則', '情境');
    assert.ok(seenSystem.includes('不要被帶風向'), '大富翁同樣注入');
  } finally {
    setGameAiModelForTest(null);
  }
});

test('V47-2 誰是臥底結算後保留完整票型供公開', () => {
  const r = createUcRoom();
  for (let i = 1; i <= 4; i += 1) {
    r.seats.push({ index: i, playerId: `p${i}`, nickname: `玩家${i}`, isAi: false, isHost: i === 1, online: true, ready: true });
  }
  ucStart(r, () => 0.1);
  while (r.phase === 'DESCRIBE') ucApplyDescribe(r, ucCurrentSpeaker(r));
  ucApplyVote(r, 'p1', 'p2'); ucApplyVote(r, 'p2', 'p1');
  ucApplyVote(r, 'p3', 'p2');
  const out = ucApplyVote(r, 'p4', 'p2');
  assert.equal(out.kind, 'eliminated');
  assert.deepEqual(r.lastVotes, { p1: 'p2', p2: 'p1', p3: 'p2', p4: 'p2' });
});

test('V47-3 靜態快取分級與說明書按需載入', () => {
  const index = readFileSync(new URL('../server/index.ts', import.meta.url), 'utf8');
  assert.ok(index.includes("max-age=31536000, immutable"), 'hashed assets immutable');
  assert.ok(index.includes('max-age=604800'), 'BGM 7 天快取');
  assert.ok(index.includes("'no-cache'"), 'index.html no-cache');
  for (const view of ['../src/App.tsx', '../src/views/Lobby.tsx', '../src/views/Undercover.tsx', '../src/views/Monopoly.tsx']) {
    const src = readFileSync(new URL(view, import.meta.url), 'utf8');
    assert.ok(!/^import .*\.md\?raw/m.test(src), `${view} 不可靜態 import 說明書`);
    assert.ok(src.includes("import('"), `${view} 應動態 import 說明書`);
  }
});
