// 鍵盤／輸入體驗迴歸測試（BW 稽核）：
// 手機鍵盤彈出 dock 不被蓋、IME 組字 Enter 不誤送、enterKeyHint、長訊息字數提示。
// 實機量測（headless Chrome CDP，390×844）見
// ~/workspace/goals/goal-8/hidden_files/2026-12-26-bw-input.md
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (f) => readFileSync(path.join(root, f), 'utf8');

test('INPUT-1 鍵盤彈出 dock 跟著上來：interactive-widget＋visualViewport --app-h', () => {
  assert.ok(read('index.html').includes('interactive-widget=resizes-content'),
    'Chrome Android 鍵盤要縮 layout viewport，dock 才不會被蓋');
  const ux = read('src/inputUx.ts');
  assert.ok(ux.includes('visualViewport'), 'iOS Safari 要靠 visualViewport');
  assert.ok(ux.includes("setProperty('--app-h'"), '可見高度寫進 --app-h');
  assert.ok(ux.includes('scale > 1.01'), '雙指縮放不是鍵盤，不能縮 app');
  assert.ok(ux.includes('innerHeight - vvHeight < 80'), '網址列小變化交給 dvh');
  assert.ok(read('src/main.tsx').includes('installViewportHeight()'), '啟動時安裝');
  assert.ok(read('src/styles.css').includes('.app-root { height: var(--app-h, 100dvh); }'),
    'app-root 高度吃 --app-h，沒鍵盤時維持 100dvh');
});

test('INPUT-2 IME 組字 Enter 選字不誤送（全部聊天表單＋登入）', () => {
  const ux = read('src/inputUx.ts');
  assert.ok(ux.includes('isComposing') && ux.includes('keyCode === 229'), '組字中 Enter 要擋');
  assert.ok(ux.includes('Date.now() - endedAt.current < 80'),
    'Safari compositionend 先於 keydown，選字那一下的送出要擋');
  for (const f of ['src/views/Lobby.tsx', 'src/views/Game.tsx', 'src/views/Undercover.tsx',
    'src/views/Monopoly.tsx', 'src/views/Entry.tsx']) {
    const s = read(f);
    assert.ok(s.includes('useImeGuard()'), `${f} 要用 ime guard`);
    assert.ok(s.includes('ime.shouldBlockSubmit()'), `${f} submit 要檢查 guard`);
    assert.ok(s.includes('onCompositionStart={ime.onCompositionStart}'), `${f} 輸入框要接 composition`);
  }
  // Game 有 speak／dead／ghost 三個送出路徑都要擋
  const game = read('src/views/Game.tsx');
  assert.equal(game.split('ime.shouldBlockSubmit()').length - 1, 4, 'Game 四個表單都要擋（含結算聊天）');
});

test('INPUT-3 enterKeyHint／自動填入：聊天顯示傳送鍵、暱稱 Enter 跳密碼欄', () => {
  const ux = read('src/inputUx.ts');
  assert.ok(ux.includes("enterKeyHint: 'send'"), '聊天鍵盤要顯示傳送');
  assert.ok(ux.includes("autoComplete: 'off'") && ux.includes('spellCheck: false'),
    '聊天不要自動填入與拼字紅線');
  for (const f of ['src/views/Lobby.tsx', 'src/views/Game.tsx', 'src/views/Undercover.tsx', 'src/views/Monopoly.tsx']) {
    assert.ok(read(f).includes('{...chatInputProps}'), `${f} 聊天框要套 chatInputProps`);
  }
  const entry = read('src/views/Entry.tsx');
  assert.ok(entry.includes('enterKeyHint="next"') && entry.includes('enterKeyHint="go"'),
    '登入暱稱 next、密碼 go');
  assert.ok(entry.includes("getElementById('entry-password')?.focus()"),
    '暱稱欄 Enter 跳密碼欄，不要拿空密碼送出登入');
  const cfg = read('src/components/ConfigPanel.tsx');
  assert.ok(cfg.includes('inputMode="numeric"'), '發言秒數要數字鍵盤');
});

test('INPUT-4 長訊息接近上限有字數提示（貼上被截斷看得出來）', () => {
  assert.ok(read('src/views/Lobby.tsx').includes('char-count'), '大廳聊天字數提示');
  assert.ok(read('src/views/Game.tsx').includes('char-count'), '發言字數提示');
  assert.ok(read('src/views/Undercover.tsx').includes('char-count'), '臥底字數提示');
  assert.ok(read('src/views/Monopoly.tsx').includes('char-count'), '大富翁字數提示');
  const css = read('src/styles.css');
  assert.ok(css.includes('.char-count {') && css.includes('position: absolute'),
    '字數提示浮動不佔版面');
});

test('INPUT-5 快速連送不被伺服器節流靜默丟棄（前端佇列排隊送）', () => {
  const ux = read('src/inputUx.ts');
  assert.ok(ux.includes('useQueuedSend'), '要有送出佇列');
  assert.ok(read('src/views/Lobby.tsx').includes('useQueuedSend(2050)'), '大廳 2 秒節流');
  const game = read('src/views/Game.tsx');
  assert.ok(game.includes('useQueuedSend(2050)') && game.includes('useQueuedSend(1050)'),
    '發言 2 秒、出局／幽靈 1 秒');
  assert.ok(read('src/views/Undercover.tsx').includes('useQueuedSend(1050)'), '臥底聊天 1 秒');
  assert.ok(read('src/views/Monopoly.tsx').includes('useQueuedSend(1050)'), '大富翁聊天 1 秒');
});
