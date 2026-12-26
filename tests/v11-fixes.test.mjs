// V11：遊戲室、訊息永遠可見、全站按下反饋、無分頁藏訊息。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => readFileSync(path.join(ROOT, rel), 'utf8');

test('V11-1 登入先進遊戲室，狼人殺卡含 LOGO，其他卡即將推出可按有反饋', () => {
  const app = read('src/App.tsx');
  assert.ok(app.includes("'hub'"), 'App 應有 hub 視圖');
  assert.ok(app.includes('GameHub'), 'App 應渲染遊戲室');
  assert.ok(app.includes('enteredWolf'), '點狼人殺卡才進大廳');
  const hub = read('src/views/GameHub.tsx');
  assert.ok(hub.includes('遊戲室'));
  assert.ok(hub.includes('game-card-wolf') && hub.includes('<Logo'), '狼人殺卡放自繪狼頭頭像');
  assert.ok(hub.includes('即將推出'), '其他遊戲卡寫即將推出');
  for (const name of ['骰子王', '你畫我猜', '拆彈專家']) {
    assert.equal(hub.includes(name), false, `即將推出卡不寫遊戲名字：${name}`);
  }
  assert.ok(hub.includes('is-shaking') && hub.includes('hub-notice'), '即將推出卡按了有搖晃＋提示');
  assert.equal(hub.includes('disabled'), false, '即將推出卡不可 disabled（要能按出反饋）');
  const css = read('src/styles.css');
  assert.ok(css.includes('scroll-snap-type: y'), '遊戲卡上下滑動吸附');
});

test('V11-2 大廳與遊戲不用分頁藏訊息，聊天固定底部同屏', () => {
  for (const f of ['src/views/Lobby.tsx', 'src/views/Game.tsx']) {
    const s = read(f);
    assert.equal(s.includes('mobile-tabs'), false, `${f} 不應有手機分頁`);
    assert.equal(s.includes('dock-tab'), false, `${f} 不應有訊息分頁切換`);
  }
  const game = read('src/views/Game.tsx');
  assert.ok(game.includes("m.channel === 'system_log'"), '上帝公告併入同一條訊息流');
  assert.ok(game.includes('composer'), '發言輸入框在訊息流底部');
  assert.ok(read('src/components/FeedList.tsx').includes('chat-mine'), '自己訊息有明顯標示（EE 共用 FeedList）');
  const css = read('src/styles.css');
  assert.ok(/\.feed \{[^}]*flex: 1/.test(css), 'V12 訊息流佔滿主要畫面');
});

test('V11-3 全站所有按鈕都有按下反饋', () => {
  const css = read('src/styles.css');
  assert.ok(css.includes('button:not(:disabled):active'), '所有按鈕 active 反饋');
  assert.ok(css.includes('.game-card:not(:disabled):active'), '遊戲卡按下反饋');
  assert.ok(css.includes('.theme-card:not(:disabled):active'), '主題卡按下反饋');
  assert.ok(css.includes("input[type='checkbox']:active"), '開關按下反饋');
});

test('V11-4 回遊戲室路徑清楚：大廳可回、結束可回', () => {
  assert.ok(read('src/views/Lobby.tsx').includes('onBackToHub'));
  const game = read('src/views/Game.tsx');
  assert.ok(game.includes('回遊戲室') && game.includes('再來一局'));
  assert.ok(read('src/views/Entry.tsx').includes('遊戲室'));
});
