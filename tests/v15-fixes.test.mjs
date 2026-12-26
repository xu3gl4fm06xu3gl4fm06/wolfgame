// V15：淺色協調、間距、訊息捲動、AI 早期不武斷。
process.env.GEMINI_API_KEY_1 = '';
process.env.GEMINI_API_KEY_2 = '';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createInitialState, cloneConfig } from '../dist/server/server/state.js';
import { DEFAULT_CONFIG } from '../dist/server/shared/constants.js';
import { aiSpeakText, aiCognitionSnapshot, resetAiMemory } from '../dist/server/server/ai.js';

const css = readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8');
const game = readFileSync(new URL('../src/views/Game.tsx', import.meta.url), 'utf8');
const lobby = readFileSync(new URL('../src/views/Lobby.tsx', import.meta.url), 'utf8');
const hook = readFileSync(new URL('../src/useFeedScroll.ts', import.meta.url), 'utf8');

test('V15-1 淺色主題頂欄/選取/場景不再是深色塊', () => {
  for (const id of ['silver-moon', 'stamp', 'lavender', 'milk-tea']) {
    const block = css.match(new RegExp(`data-theme='${id}'\\] \\{([\\s\\S]*?)\\n\\}`))[1];
    const head = block.match(/--bg-head:(#[0-9a-f]+)/)[1];
    const lum = [1, 3, 5].map((i) => parseInt(head.slice(i, i + 2), 16)).reduce((a, b) => a + b, 0) / 3;
    assert.ok(lum > 170, `${id} 頂欄應為淺色：${head}`);
    assert.ok(block.includes('--scene-sky:'), `${id} 應有淺色場景`);
    assert.ok(!/--selected-bg:#(16|17|2c|4a)/.test(block), `${id} 選取底不應近黑`);
  }
});

test('V15-2 間距遮擋：角色條可換行、tag 不被 logo 壓、標題截斷保護', () => {
  assert.ok(css.includes('.flag-row { flex-wrap: wrap;'));
  assert.ok(css.includes('.game-card-tag { max-width: calc(100% - 130px);'));
  assert.ok(css.includes('.chatroom-status strong { overflow: hidden; text-overflow: ellipsis;'));
  assert.ok(css.includes('.game-card-body { padding-top: 44px; }'));
});

test('V15-3 上滑閱讀不搶捲動，有新訊息提示，自己送出才捲', () => {
  assert.ok(hook.includes('nearBottomRef'));
  assert.ok(hook.includes('setHasNew(true)'));
  assert.ok(hook.includes('mine || nearBottomRef.current'));
  // EE：訊息流收斂到共用 FeedList，捲動 hook 與新訊息提示在該元件。
  const feedList = readFileSync(new URL('../src/components/FeedList.tsx', import.meta.url), 'utf8');
  assert.ok(feedList.includes('useFeedScroll'));
  assert.ok(feedList.includes('有新訊息'));
  for (const src of [game, lobby]) {
    assert.ok(src.includes('<FeedList'));
    assert.ok(!src.includes('el.scrollTop = el.scrollHeight'));
  }
});

function makeState(round = 1) {
  resetAiMemory();
  const specs = [
    { id: 'ai:midoriya_izuku', nick: '綠谷', role: 'villager' },
    { id: 'p2', nick: '阿哲', role: 'werewolf' },
    { id: 'p3', nick: '玩家3', role: 'seer' },
    { id: 'p4', nick: '玩家4', role: 'villager' },
    { id: 'p5', nick: '玩家5', role: 'witch' },
  ];
  const s = createInitialState();
  s.config = cloneConfig({ ...DEFAULT_CONFIG, roles: specs.map((x) => ({ roleId: x.role, count: 1 })) });
  s.configDraft = cloneConfig(s.config);
  s.started = true; s.round = round; s.phase = 'DAY_SPEECH';
  specs.forEach((x, i) => {
    s.seats[i].playerId = x.id; s.seats[i].nickname = x.nick; s.seats[i].role = x.role;
    s.seats[i].alive = true; s.seats[i].ready = true; s.seats[i].isAi = x.id.startsWith('ai:');
  });
  return s;
}

test('V15-4 AI 第一輪情報不足不武斷、無嵌套轉述', async () => {
  const s = makeState(1);
  s.messages.push({ channel: 'public_speech', senderId: 'p2', nickname: '阿哲', text: '3 號剛說「9號說『8號說我怪』」我先聽聽', ts: 1 });
  const snap = aiCognitionSnapshot(s, 'ai:midoriya_izuku');
  assert.equal(snap.plan.confidence, 'low');
  const line = await aiSpeakText(s, 'ai:midoriya_izuku');
  assert.ok(/不敢斷定|沒把握|不下結論|情報還不夠|暫定|還沒想好/.test(line), `早期應不確定：${line}`);
  assert.ok(!/一定是狼|就是狼|不用猜|鐵狼/.test(line), `不得武斷：${line}`);
  assert.ok(!line.includes('『'), `不得嵌套轉述：${line}`);
  assert.ok(line.length < 140, `發言不應過長：${line}`);
});
