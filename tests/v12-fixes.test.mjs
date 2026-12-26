// V12：聊天室式大廳／遊戲——訊息佔滿、操作浮在下面、公告只出現一次。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => readFileSync(path.join(ROOT, rel), 'utf8');

test('V12-1 遊戲＝聊天室：頂部一行狀態、玩家頭像列、訊息流、底部操作區', () => {
  const game = read('src/views/Game.tsx');
  assert.ok(game.includes('chatroom-head'), '頂部一行狀態');
  assert.ok(game.includes('role-chip'), '自己角色在頂部');
  assert.ok(game.includes('player-strip') && game.includes('player-chip'), '玩家頭像列');
  assert.ok(game.includes('<FeedList'), '訊息流主體（EE 共用 FeedList）');
  assert.ok(read('src/components/FeedList.tsx').includes('className="feed"'), 'FeedList 訊息流容器');
  assert.ok(game.includes('action-dock'), '底部浮動操作區');
  assert.ok(game.indexOf('<FeedList') < game.indexOf('action-dock'), '訊息在操作區上方');
  assert.equal(game.includes('game-grid'), false, '不再三欄擠壓');
});

test('V12-2 公告只出現一次：無紅條、無 toast 重複', () => {
  const game = read('src/views/Game.tsx');
  assert.equal(game.includes('announce-banner'), false);
  assert.equal(game.includes('className="toast"'), false);
  assert.ok(read('src/components/FeedList.tsx').includes('feed-system'), '公告併入訊息流（EE 共用 FeedList）');
  const app = read('src/App.tsx');
  assert.equal(app.includes("if (m.channel === 'system_log') showToast"), false, '系統公告不再跳 toast');
  assert.equal(app.includes('現在輪到 ${p.nickname} 發言'), false, '輪到誰不再跳 toast');
});

test('V12-3 投票／開槍／技能直接點玩家頭像', () => {
  const game = read('src/views/Game.tsx');
  assert.ok(game.includes('stripSelectable') && game.includes('stripClick'));
  assert.ok(game.includes('點上方玩家投票放逐'));
  assert.ok(game.includes('is-selectable'), '可點玩家明顯標示');
});

test('V12-4 大廳同理：聊天佔滿、設定收合在底部操作區', () => {
  const lobby = read('src/views/Lobby.tsx');
  assert.ok(lobby.includes('chatroom') && lobby.includes('player-strip'));
  assert.ok(lobby.includes('<FeedList'), '大廳訊息流（EE 共用 FeedList）');
  assert.ok(lobby.includes('showSettings') && lobby.includes('dock-sheet'), '設定可收合展開');
  assert.equal(lobby.includes('lobby-grid'), false, '不再三塊擠壓');
  const css = read('src/styles.css');
  assert.ok(/\.feed \{[^}]*flex: 1/.test(css), '訊息流佔主要畫面');
  assert.ok(css.includes('.player-chip:not(:disabled):active'), '玩家卡按下反饋');
});

test('V12.1 手機頂欄與玩家卡不擠不溢出', () => {
  const css = read('src/styles.css');
  assert.ok(css.includes('.chatroom-head .theme-btn { font-size: 0;'), '手機主題鈕只留圖示');
  assert.ok(css.includes('.chatroom-head .manual-btn { display: none; }'), '手機大廳頂欄不塞說明鈕（設定裡仍可開）');
  assert.ok(css.includes('.player-strip { align-items: stretch; }'), '玩家卡等高');
  const lobby = read('src/views/Lobby.tsx');
  assert.equal(lobby.includes('主持・'), false, '主持與準備分兩行，不溢出卡片');
  assert.ok(lobby.includes('back-label'), '手機回遊戲室只留箭頭');
});
