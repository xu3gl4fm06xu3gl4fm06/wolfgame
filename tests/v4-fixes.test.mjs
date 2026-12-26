// V4 修正清單回歸測試（純函式＋靜態檢查）：
// 真人不再被標記成 AI、開局／回大廳清空聊天、BGM 切背景暫停、
// 死亡／放逐全局提示、AI 求勝與欺騙 Prompt、UI 浮動靜音與大字。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { createInitialState, cloneConfig, releaseSeat } from '../dist/server/server/state.js';
import { transition } from '../dist/server/server/game.js';
import { DEFAULT_CONFIG } from '../dist/server/shared/constants.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => readFileSync(path.join(ROOT, rel), 'utf8');

function stateWithMessages(n = 5) {
  const s = createInitialState();
  s.configDraft = cloneConfig({
    ...DEFAULT_CONFIG,
    roles: [{ roleId: 'werewolf', count: 1 }, { roleId: 'villager', count: n - 1 }],
  });
  for (let i = 0; i < n; i += 1) {
    s.seats[i].playerId = `p${i + 1}`;
    s.seats[i].nickname = `玩家${i + 1}`;
    s.seats[i].ready = true;
  }
  s.messages = [
    { channel: 'lobby_chat', senderId: 'p1', nickname: '玩家1', text: '大廳聊天', ts: 1 },
    { channel: 'public_speech', senderId: 'p2', nickname: '玩家2', text: '上一局的發言', ts: 2 },
    { channel: 'dead_chat', senderId: 'p3', nickname: '玩家3', text: '上一局的死者頻道', ts: 3 },
    { channel: 'system_log', senderId: null, nickname: null, text: '上一局的公告', ts: 4 },
  ];
  return s;
}

test('V4F-1 真人接手 AI 座位時，AI 標記必須被清掉', () => {
  const s = createInitialState();
  s.seats[1].playerId = 'ai:midoriya_izuku';
  s.seats[1].nickname = '綠谷出久';
  s.seats[1].isAi = true;
  releaseSeat(s.seats[1]);
  assert.equal(s.seats[1].isAi, false, 'releaseSeat 必須清掉 isAi');
  // 真人坐進去（模擬 sit handler 的賦值）
  s.seats[1].playerId = 'human-1';
  s.seats[1].nickname = '真人';
  s.seats[1].isAi = false;
  assert.equal(s.seats[1].isAi, false);
  // 原始碼層：sit handler 也要主動清除
  const idx = read('server/index.ts');
  assert.ok(/target\.isAi = false/.test(idx), 'sit handler 需清掉 target.isAi');
});

test('V4F-2 開局清空所有聊天（不把上一局發言帶進新局）', () => {
  const s = stateWithMessages();
  transition(s, { type: 'START_GAME' });
  assert.equal(s.messages.some((m) => m.text === '上一局的發言'), false, '開局不得保留上一局發言');
  assert.equal(s.messages.some((m) => m.text === '上一局的死者頻道'), false, '開局不得保留死者頻道');
  assert.equal(s.messages.some((m) => m.channel === 'lobby_chat'), false, '開局不得保留大廳聊天');
  assert.equal(s.messages.some((m) => m.text === '上一局的公告'), false, '開局不得保留上一局公告');
  assert.ok(s.messages.some((m) => m.text.includes('遊戲開始')), '開局要重新寫入本局公告');
});

test('V4F-3 遊戲結束回到大廳時，聊天紀錄必須清空', () => {
  const s = stateWithMessages();
  s.started = true;
  s.phase = 'GAME_OVER';
  transition(s, { type: 'RESET_GAME' });
  assert.deepEqual(s.messages, [], 'RESET_GAME 後聊天紀錄應清空');
});

test('V4F-4 BGM：切到背景暫停、回前景恢復', () => {
  const bgm = read('src/bgm.ts');
  assert.ok(bgm.includes('visibilitychange'), '應監聽 visibilitychange');
  assert.ok(bgm.includes('pageHidden'), '應記錄分頁是否隱藏');
  assert.ok(/scene === 'none' \|\| muted \|\| pageHidden/.test(bgm), '隱藏時不得播放');
});

test('V4F-5 死亡／放逐／平安夜公告只進訊息流一次（V12）', () => {
  const game = read('src/views/Game.tsx');
  assert.ok(read('src/components/FeedList.tsx').includes('feed-system'), '公告在訊息流中央顯示（EE 共用 FeedList）');
  assert.equal(game.includes('announce-banner'), false, '不再重複紅條');
  const css = read('src/styles.css');
  assert.ok(css.includes('.feed-system'), '系統訊息樣式');
});

test('V4F-6 AI Prompt 要求求勝、欺騙、針對他人發言', () => {
  const ai = read('server/ai.ts');
  for (const key of ['非常想贏', '悍跳', '帶風向', '針對「別人剛剛說的話」', '立場前後一致']) {
    assert.ok(ai.includes(key), `AI 規則應包含「${key}」`);
  }
});

test('V4F-7 UI：靜音鈕整合進頁首、字級清楚、遊戲內不顯示標誌', () => {
  const css = read('src/styles.css');
  assert.ok(/\.view-head \{[^}]*display: flex/.test(css), '頁首應為單列 flex');
  assert.ok(/\.view-head-actions \{[^}]*display: flex/.test(css), '操作鈕在頁首右側');
  assert.ok(/body \{[^}]*font-weight: 450/.test(css), 'V6 全域字重 450，不再整頁粗體');
  assert.ok(/body \{[^}]*font-size: clamp\(1rem/.test(css), 'V6 字體 16px 起，避免手機過大擁擠');
  assert.ok(css.includes('h1, h2, h3, .panel-head h2, .pane-head h2 { font-weight: 750; }'), '標題保持層級但不整頁粗體');
  // 靜音鈕由 App 傳進各頁頁首，不再有獨立 topbar 佔一列
  const app = read('src/App.tsx');
  assert.ok(app.includes('muteButton={hubControls}') && app.includes('muteButton={wolfControls}'), 'App 應把靜音鈕傳給各頁');
  assert.equal(app.includes('className="topbar"'), false, '不得再有獨立 topbar 列');
  const lobby = read('src/views/Lobby.tsx');
  assert.equal(lobby.includes('Logo'), false, '大廳頁首不得再放標誌');
  const game = read('src/views/Game.tsx');
  assert.equal(game.includes('Logo'), false, '遊戲頁首不得放標誌');
  const entry = read('src/views/Entry.tsx');
  assert.ok(entry.includes('Logo'), '標誌只保留在登入頁');
});

test('V4F-8 上帝日誌降噪：不再逐位寫「換 X 發言」', () => {
  const game = read('server/game.ts');
  assert.equal(/pushSystemLog\(state, `換 \$\{nicknameOf/.test(game), false, '不得再寫換人發言雜訊');
});
