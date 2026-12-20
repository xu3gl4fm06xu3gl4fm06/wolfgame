// V9 多主題：深色/淺色各四種、預設深色、localStorage 記憶、面板分兩區塊、BGM 旁。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => readFileSync(path.join(ROOT, rel), 'utf8');

test('V9-1 主題清單：深色與淺色各至少四種，名稱繁中', () => {
  const theme = read('src/theme.ts');
  const dark = [...theme.matchAll(/mode: 'dark'/g)].length;
  const light = [...theme.matchAll(/mode: 'light'/g)].length;
  assert.ok(dark >= 4, `深色主題應至少 4 種，目前 ${dark}`);
  assert.ok(light >= 4, `淺色主題應至少 4 種，目前 ${light}`);
  for (const name of ['墨藍月夜', '黑紅夜幕', '深紫夜霧', '森夜獵場', '冷月銀藍', '黑白紅印章', '紫霧粉霞', '奶茶紙面']) {
    assert.ok(theme.includes(name), `應有主題「${name}」`);
  }
});

test('V9-2 預設深色主題，選擇存 localStorage 並以 data-theme 切換', () => {
  const theme = read('src/theme.ts');
  assert.ok(theme.includes("DEFAULT_THEME = 'ink-moon'"), '預設應為深色墨藍月夜');
  assert.ok(/id: 'ink-moon'[^}]*mode: 'dark'/.test(theme), '預設主題應屬深色模式');
  assert.ok(theme.includes('localStorage'), '應記住選擇');
  assert.ok(theme.includes('dataset.theme'), '應以 data-theme 切換');
  const main = read('src/main.tsx');
  assert.ok(main.includes('applyTheme(storedThemeId())'), '渲染前應套用記住的主題');
});

test('V9-3 每種主題在 styles.css 都有 data-theme 色票區塊', () => {
  const css = read('src/styles.css');
  const theme = read('src/theme.ts');
  const ids = [...theme.matchAll(/id: '([a-z-]+)'/g)].map((m) => m[1]);
  assert.ok(ids.length >= 8);
  for (const id of ids) {
    assert.ok(css.includes(`data-theme='${id}'`), `styles.css 應有 ${id} 色票`);
  }
  // 深色主題面板是深色、淺色主題面板是淺色（抽查 panel token 明度方向）
  assert.ok(css.includes('--panel:#182f47'), '墨藍月夜面板應為深色');
  assert.ok(/data-theme='silver-moon'[\s\S]*?--panel:#ffffff/.test(css), '冷月銀藍面板應為淺色');
});

test('V9-4 選擇面板分深色模式/淺色模式兩區塊，色票卡與選中標記', () => {
  const picker = read('src/components/ThemePicker.tsx');
  assert.ok(picker.includes('深色模式') && picker.includes('淺色模式'), '面板應分兩區塊');
  assert.ok(picker.includes('theme-swatches'), '每張卡應顯示色票');
  assert.ok(picker.includes('aria-pressed'), '選中狀態應可被輔助科技讀到');
  assert.ok(picker.includes('Escape'), '應可按 ESC 關閉');
  assert.ok(picker.includes('aria-haspopup="dialog"'), '主題按鈕應宣告開啟對話框');
});

test('V9-5 主題按鈕在 BGM 按鈕旁（V10 改自繪圖示＋音量控制）', () => {
  const app = read('src/App.tsx');
  const pickerAt = app.indexOf('<ThemePicker />');
  const muteAt = app.indexOf('<BgmControl label=');
  assert.ok(pickerAt > -1 && muteAt > pickerAt, '主題選擇應在 BGM 按鈕旁');
  assert.ok(app.includes('<BgmControl label="網站 BGM" />') && app.includes('<BgmControl label="狼人殺 BGM" />'), 'BGM 依層級標示');
  const entry = read('src/views/Entry.tsx');
  assert.ok(entry.includes('entry-topbar'), '登入頁最上面應有主題控制列');
});

test('V9-6 新 LOGO：幾何狼頭＋大暴牙，顏色走主題變數，favicon 同步', () => {
  const logo = read('src/components/Logo.tsx');
  assert.ok(logo.includes('var(--logo-disc)'), 'LOGO 顏色應隨主題適配');
  assert.ok(logo.includes('M67 102 L83 98 L74 123 Z'), '應保留垂出下巴外的大暴牙（收進圓盤內）');
  const favicon = read('public/favicon.svg');
  assert.ok(favicon.includes('M64 30 L94 47 L64 64 L34 47 Z'), 'favicon 應為遊戲室骰子標誌');
});
