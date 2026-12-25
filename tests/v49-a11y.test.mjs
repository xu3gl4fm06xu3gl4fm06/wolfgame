// 無障礙修正迴歸測試：鍵盤 focus 可見、dialog 焦點管理、aria-label、
// 觸控目標、200% 字體、prefers-reduced-motion。
// 實機量測（headless Chrome CDP，390×844）見
// ~/workspace/goals/goal-8/hidden_files/2026-12-26-ab-a11y.md
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (f) => readFileSync(path.join(root, f), 'utf8');

test('A11Y-1 focus 環在 primary 底色按鈕上也看得見（雙環），且涵蓋連結/summary/捲動區', () => {
  const css = read('src/styles.css');
  const block = css.slice(css.indexOf('無障礙修正（鍵盤 focus 可見'));
  assert.ok(block.includes('a:focus-visible, summary:focus-visible, [tabindex]:focus-visible'),
    'focus-visible 應涵蓋 a / summary / [tabindex]');
  assert.ok(block.includes('box-shadow: 0 0 0 2px var(--bg-deep'),
    '應有內圈深色隔開 primary 底色，否則同色環看不見');
  assert.ok(block.includes('0 0 0 5px var(--primary'), '外圈 primary');
  assert.ok(css.includes('@media (forced-colors: active)'), '高對比模式應有 Highlight 外框');
});

test('A11Y-2 dialog 焦點管理：移入、Tab 困住、Esc、還原（說明書＋踢人 modal）', () => {
  const hook = read('src/useDialogFocus.ts');
  assert.ok(hook.includes("e.key === 'Escape'"), 'Esc 關閉');
  assert.ok(hook.includes('previouslyFocused.focus()'), '關閉還原焦點');
  assert.ok(hook.includes('items[items.length - 1].focus()'), 'Shift+Tab 困住');
  const doc = read('src/components/DocOverlay.tsx');
  assert.ok(doc.includes('useDialogFocus(overlayRef, onClose)'), '說明書套用焦點管理');
  assert.ok(doc.includes('aria-modal="true"'), '說明書 aria-modal');
  assert.ok(doc.includes('tabIndex={0} role="region"'), '說明書內容可鍵盤捲動');
  const lobby = read('src/views/Lobby.tsx');
  assert.ok(lobby.includes('useDialogFocus(kickModalRef'), '踢人 modal 套用焦點管理');
  assert.ok(lobby.includes("e.key === 'Escape') setShowSettings(false)"), '設定 sheet Esc 可關');
});

test('A11Y-3 聊天/發言輸入框都有 aria-label（不只 placeholder）', () => {
  const cases = [
    ['src/views/Lobby.tsx', 'aria-label="大廳聊天訊息"'],
    ['src/views/Game.tsx', 'aria-label="你的發言"'],
    ['src/views/Game.tsx', 'aria-label="自由討論訊息"'],
    ['src/views/Game.tsx', 'aria-label="出局玩家頻道訊息"'],
    ['src/views/Game.tsx', 'aria-label="幽靈私聊訊息"'],
    ['src/views/Undercover.tsx', 'aria-label="描述你的詞"'],
    ['src/views/Undercover.tsx', 'aria-label="聊天訊息"'],
    ['src/views/Monopoly.tsx', 'aria-label="聊天訊息"'],
  ];
  for (const [f, needle] of cases) assert.ok(read(f).includes(needle), `${f} 應有 ${needle}`);
});

test('A11Y-4 同名按鈕有可區分的 accessible name、切換鈕有 aria-pressed/expanded', () => {
  const cfg = read('src/components/ConfigPanel.tsx');
  assert.ok(cfg.includes('aria-label={`減少${def?.name'), 'stepper 減少要帶角色名');
  assert.ok(cfg.includes('aria-label={`增加${def?.name'), 'stepper 增加要帶角色名');
  assert.ok(cfg.includes('aria-label={`刪除預設「${p.name}」`}'), '刪除預設要帶預設名');
  assert.ok(cfg.includes('aria-pressed={!small}') && cfg.includes('aria-pressed={small}'), '模式切換 aria-pressed');
  assert.ok(read('src/components/AiPanel.tsx').includes('aria-pressed={on}'), 'AI chip aria-pressed');
  assert.ok(read('src/views/Game.tsx').includes('aria-expanded={ghostOpen}'), '幽靈私聊 aria-expanded');
  const mini = read('src/components/MiniShell.tsx');
  assert.ok(mini.includes('role="group" aria-label="玩家列表"'), 'player-strip aria-label 需要 role 才生效');
  assert.ok(read('src/views/Monopoly.tsx').includes('role="img" aria-label={`骰子 ${value} 點`}'),
    '骰子 aria-label 需要 role="img"');
});

test('A11Y-5 登入錯誤 role=alert、autocomplete 正確；通知是真的 button', () => {
  const entry = read('src/views/Entry.tsx');
  assert.ok(entry.includes('role="alert"'), '登入錯誤要即時朗讀');
  assert.ok(entry.includes('autoComplete="current-password"'), '密碼 autocomplete');
  assert.ok(entry.includes('autoComplete="nickname"'), '暱稱 autocomplete');
  assert.ok(read('src/App.tsx').includes('<button type="button" className="toast"'), 'toast 可鍵盤關閉');
  assert.ok(read('src/views/GameHub.tsx').includes('<button type="button" className="hub-notice"'),
    'hub 通知可鍵盤關閉');
});

test('A11Y-6 觸控目標下限：小按鈕/icon/版權連結/滑桿/踢出鈕', () => {
  const css = read('src/styles.css');
  const tail = css.slice(css.indexOf('無障礙修正（鍵盤 focus 可見'));
  for (const needle of [
    '.btn-small { min-height: 44px; }',
    '.btn-tiny { min-height: 40px; }',
    '.btn-back-hub { min-width: 44px; }',
    '.chip-kick::after',
    'inset: -6px',
    '.bgm-slider {\n  height: 28px;',
    '.chatroom-head .icon-btn { width: 40px; height: 40px; }',
  ]) assert.ok(tail.includes(needle), `應有 ${needle}`);
});

test('A11Y-7 字級用 rem 跟隨使用者字體設定；200% 時頂欄換行、玩家卡變寬', () => {
  const css = read('src/styles.css');
  assert.ok(!/font-size:[^;]*\bpx/.test(css), '不應再有 px 字級（200% 放大會被吃掉）');
  assert.ok(css.includes('.chatroom-head, .hub-head { flex-wrap: wrap; }'), '頂欄 200% 換行不截斷標題');
  assert.ok(css.includes('clamp(3.625rem, calc((100% - 40px) / 6), 7.5rem)'), '玩家卡寬度跟字體走');
});

test('A11Y-8 prefers-reduced-motion：全域動畫停用＋飄雪隱藏（既有行為不可退步）', () => {
  const css = read('src/styles.css');
  assert.ok(css.includes('@media (prefers-reduced-motion: reduce)'), '應有 reduced-motion 區塊');
  assert.ok(css.includes('animation-duration: 0.01ms !important'), '全域動畫近乎停用');
  assert.ok(css.includes('.xmas-snow { display: none; }'), '飄雪在 reduced-motion 隱藏');
  assert.ok(read('src/components/Christmas.tsx').includes('aria-hidden="true"'), '裝飾對輔助科技隱藏');
});
