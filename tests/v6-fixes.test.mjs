// V6：UI 對齊／空位／提示遮擋、聊天捲動、多分頁重連、AI 記憶與跨 AI 重複防護。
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
const ME2 = 'ai:bakugo_katsuki';

function makeState() {
  resetAiMemory();
  const s = createInitialState();
  const roles = ['villager', 'villager', 'werewolf', 'seer', 'witch'];
  s.config = cloneConfig({
    ...DEFAULT_CONFIG,
    roles: roles.map((r) => ({ roleId: r, count: 1 })),
  });
  s.configDraft = cloneConfig(s.config);
  s.started = true;
  s.round = 2;
  s.phase = 'DAY_SPEECH';
  const ids = [ME, ME2, 'p3', 'p4', 'p5'];
  roles.forEach((r, i) => {
    s.seats[i].playerId = ids[i];
    s.seats[i].nickname = i === 0 ? '綠谷出久' : i === 1 ? '爆豪勝己' : `玩家${i + 1}`;
    s.seats[i].role = r;
    s.seats[i].alive = true;
    s.seats[i].ready = true;
  });
  return s;
}

function say(s, sender, nick, text, ts) {
  s.messages.push({ channel: 'public_speech', senderId: sender, nickname: nick, text, ts });
}

test('V6-1 遊戲玩家列只列實際玩家，不顯示空位，也不以機器人圖示暴露 AI', () => {
  const game = read('src/views/Game.tsx');
  assert.ok(game.includes('state.seats.filter((s) => s.playerId !== null)'));
  assert.equal(game.includes('🤖'), false);
  const lobby = read('src/views/Lobby.tsx');
  assert.equal(lobby.includes('🤖'), false);
});

test('V6-2 提示浮在上方，不佔版面列；公告不遮住行動區中央', () => {
  const css = read('src/styles.css');
  assert.ok(/\.toast \{[^}]*position: fixed/.test(css));
  assert.ok(css.includes('.announce-overlay { align-items: flex-start;'));
  assert.ok(css.includes('font-weight: 450'));
  assert.equal(css.includes('body { font-size: clamp(17px'), false);
});

test('V6-3 聊天捲動（V15 改為在底部才自動捲、上滑不搶）', () => {
  const hook = read('src/useFeedScroll.ts');
  assert.ok(hook.includes('requestAnimationFrame'));
  assert.ok(hook.includes('el.scrollTop = el.scrollHeight'));
  // EE：捲動 hook 收斂到共用 FeedList，兩畫面都用它。
  assert.ok(read('src/components/FeedList.tsx').includes('useFeedScroll'), 'FeedList 捲動 hook');
  for (const rel of ['src/views/Game.tsx', 'src/views/Lobby.tsx']) {
    assert.ok(read(rel).includes('<FeedList'), rel);
  }
});

test('V6-4 多分頁與關分頁重連：以活連線為準，關一個分頁不標離線', () => {
  const server = read('server/index.ts');
  const broadcast = read('server/broadcast.ts');
  assert.ok(server.includes('Map<string, Set<string>>'));
  assert.ok(server.includes('hasLiveSocket(sameNick.playerId)'));
  assert.ok(server.includes('remaining > 0'));
  assert.ok(broadcast.includes('Map<string, Set<string>>'));
  assert.ok(broadcast.includes('for (const socketId of socketIds)'));
});

test('V6-5 BGM 快速切換場景有 transition guard，舊淡出回呼不重啟', () => {
  const bgm = read('src/bgm.ts');
  assert.ok(bgm.includes('transitionId'));
  assert.ok(bgm.includes('if (id !== transitionId) return;'));
  assert.ok(bgm.includes("hub: { url: '/audio/bgm-hub.mp3'"));
  assert.ok(bgm.includes("wolfGame: { url: '/audio/bgm-main.mp3'"));
});

test('V6-6 AI 記憶：聊天清空後新指控仍會更新懷疑分數', () => {
  const s = makeState();
  say(s, 'p3', '玩家3', '4 號很可疑', 1000);
  say(s, 'p5', '玩家5', '4 號有問題', 1001);
  aiVoteTarget(s, ME);
  const before = aiSuspicionSnapshot(ME).p4 ?? 0;
  assert.ok(before > 0);

  // 模擬開新局／回大廳清空聊天後，訊息總數比先前少。
  s.messages = [];
  say(s, 'p4', '玩家4', '3 號很可疑，他一直帶風向', 2000);
  say(s, 'p5', '玩家5', '3 號心虛，我投他', 2001);
  aiVoteTarget(s, ME);
  const snap = aiSuspicionSnapshot(ME);
  assert.ok((snap.p3 ?? 0) > 1, `清空後的新指控應被處理：${JSON.stringify(snap)}`);
});

test('V6-7 不同 AI 交替發言也不重複同一句備援台詞', async () => {
  const s = makeState();
  say(s, 'p3', '玩家3', '4 號很可疑', 3000);
  say(s, 'p5', '玩家5', '4 號有問題', 3001);
  const lines = [];
  for (let i = 0; i < 8; i += 1) {
    lines.push(await aiSpeakText(s, i % 2 === 0 ? ME : ME2));
  }
  assert.equal(new Set(lines).size, lines.length, `不得重複：${lines.join('／')}`);
});
