// CU（2026-12-26 第十八輪）：狼人殺說明書對局中可開。
// 之前只有大廳（頂欄＋設定）與誰是臥底／大富翁（MiniShell 頂欄）有入口，
// 狼人殺對局中（Game）沒有；頂欄加同款書本圖示鈕，手機版只放行對局中這顆。
// 實拍基準：10 人局投票／發言、主持與非主持、390x844＋360x640＋320x568，
// 截圖在 goals/goal-8/hidden_files/cu-shots。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => readFileSync(path.join(ROOT, rel), 'utf8');

test('CU-1 對局中頂欄有說明書入口，開的是同一份狼人殺說明書', () => {
  const game = read('src/views/Game.tsx');
  assert.ok(game.includes('manual-btn manual-btn-ingame'), '頂欄說明書鈕（ingame 專屬 class）');
  assert.ok(game.includes('aria-label="遊玩說明"'), '無障礙標籤與大廳／小遊戲一致');
  assert.ok(game.includes("import('../content/manual.md?raw')"), '載入同一份 manual.md');
  assert.ok(game.includes('LazyDocOverlay'), '走既有 lazy overlay（拆 chunk、不進首屏）');
  assert.ok(game.includes('title="遊戲說明書"'), '標題與大廳一致');
});

test('CU-2 手機版只放行對局中那顆，大廳頂欄維持隱藏（設定裡仍可開）', () => {
  const css = read('src/styles.css');
  assert.ok(css.includes('.chatroom-head .manual-btn { display: none; }'), '大廳手機頂欄不塞說明鈕（原規則保留）');
  assert.ok(css.includes('.chatroom-head .manual-btn-ingame { display: inline-flex; }'), '對局中手機也要按得到');
  // 放行規則必須在隱藏規則之後，同特異度靠順序取勝。
  assert.ok(
    css.indexOf('.chatroom-head .manual-btn-ingame') > css.indexOf('.chatroom-head .manual-btn { display: none; }'),
    '放行規則在隱藏規則之後',
  );
});

test('CU-3 入口不擋操作：不進 dock、不浮在訊息流上，開關不碰對局狀態', () => {
  const game = read('src/views/Game.tsx');
  // 按鈕在頂欄 view-head-actions 內（mute 之後、關房之前），不在 action-dock。
  const head = game.slice(game.indexOf('view-head-actions'), game.indexOf('</header>'));
  assert.ok(head.includes('manual-btn-ingame'), '入口在頂欄');
  assert.equal(game.slice(game.indexOf('action-dock')).includes('manual-btn'), false, 'dock 操作區不放說明鈕');
  // 開關只切本地 showManual，不送 socket、不改 phaseToken 相關鎖。
  assert.ok(game.includes('onClick={() => setShowManual(true)}'));
  assert.ok(game.includes('onClose={() => setShowManual(false)}'));
});

test('CU-4 頂欄多一顆鈕不換行吃訊息流；說明書文案同步新入口', () => {
  const css = read('src/styles.css');
  assert.ok(css.includes('.view-game .chatroom-head { flex-wrap: nowrap; }'), '對局頂欄手機單列');
  assert.ok(css.includes('.view-game .chatroom-status strong'), '狀態兩行小字、階段一行');
  const manual = read('src/content/manual.md');
  assert.ok(manual.includes('等待大廳、對局中、結算都能看'), '說明書寫明對局中可開');
  assert.equal(manual.includes('對局中打不開'), false, '舊文案不得殘留');
  // 角色名在極窄寬收起時，aria-label 仍報身分。
  const game = read('src/views/Game.tsx');
  assert.ok(game.includes('你的身分：${self.role ? ROLE_BY_ID[self.role].name'));
});
