// V9 細節修正：間距與對齊節奏（登入頁輸入框/按鈕不再黏在一起，全站同節奏）。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const css = readFileSync(path.join(ROOT, 'src/styles.css'), 'utf8');
// 只看最後的間距稽核區塊，避免被舊覆蓋規則誤判。
const audit = css.slice(css.indexOf('V9 細節修正：間距與對齊稽核'));

test('V9S-1 間距 token 節奏存在（6/8/12/16）', () => {
  assert.ok(audit.length > 0, '應有間距稽核區塊');
  for (const decl of ['--space-1: 6px', '--space-2: 8px', '--space-3: 12px', '--space-4: 16px']) {
    assert.ok(audit.includes(decl), `應定義 ${decl}`);
  }
});

test('V9S-2 登入頁：標籤 6px、欄位組 14px、輸入框到主按鈕 16px、按鈕間 12px', () => {
  assert.ok(/\.entry-card \.field-label \{ margin: 0 0 var\(--space-1\)/.test(audit));
  assert.ok(/\.entry-card \.text-input \{[^}]*margin: 0 0 14px/.test(audit), '輸入框下方應留 14px');
  assert.ok(/\.entry-card \.btn-primary \{ margin-top: 2px/.test(audit), '主按鈕再加 2px，合計 16px');
  assert.ok(/\.entry-card \.entry-manual-btn \{ margin-top: var\(--space-3\)/.test(audit), '兩顆按鈕間 12px');
  assert.ok(/\.entry-error \{[^}]*margin: 0 0 14px/.test(audit), '錯誤訊息與按鈕間距一致');
});

test('V9S-3 同列控制同高度：輸入框/聊天送出/目標按鈕 48px，主按鈕 52px', () => {
  assert.ok(/\.text-input \{[^}]*min-height: 48px/.test(audit));
  assert.ok(/\.chat-form \.btn \{ min-height: 48px/.test(audit));
  assert.ok(/\.btn-target \{ min-height: 48px/.test(audit));
  assert.ok(/\.entry-card \.btn-block \{[^}]*min-height: 52px/.test(audit));
  assert.ok(/\.pane-actions \.btn-block, \.start-box \.btn-block \{[^}]*min-height: 52px/.test(audit));
});

test('V9S-4 全站區塊間距統一：面板內距 16、列間距 8、行動面板 gap 12', () => {
  assert.ok(/\.panel \{ padding: var\(--space-4\)/.test(audit));
  assert.ok(/\.roster \{ padding: var\(--space-3\); gap: var\(--space-2\)/.test(audit));
  assert.ok(/\.target-grid, \.vote-grid \{[^}]*gap: var\(--space-2\)[^}]*margin: 0/.test(audit));
  assert.ok(/\.night-panel, \.speech-panel/.test(audit) && audit.includes('gap: var(--space-3)'));
  assert.ok(/\.theme-section \+ \.theme-section \{ margin-top: var\(--space-4\)/.test(audit));
  assert.ok(/\.chat-line, \.log-row \{[^}]*margin: 0 0 var\(--space-2\)/.test(audit));
});
