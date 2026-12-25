// V42 聖誕節季節限定：強制主題、選擇 UI 隱藏、聖誕 BGM、舊版保留。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (f) => readFileSync(path.join(root, f), 'utf8');

test('V42-1 季節開關為 christmas，applyTheme 強制聖誕且不覆寫使用者選擇', () => {
  const theme = read('src/theme.ts');
  assert.ok(theme.includes("SEASONAL_THEME: 'christmas' | null = 'christmas'"), '季節開關應開啟');
  const seasonal = theme.slice(theme.indexOf('if (isChristmasSeason())'), theme.indexOf('const theme = themeById(id);'));
  assert.ok(seasonal.includes('CHRISTMAS_THEME.id'), '季節模式應套聖誕主題');
  assert.ok(!seasonal.includes('localStorage.setItem'), '季節模式不得覆寫使用者原本的主題選擇');
  // 舊 8 主題定義保留，季節結束可恢復
  for (const id of ['ink-moon', 'black-red', 'violet-fog', 'forest-hunt', 'silver-moon', 'stamp', 'lavender', 'milk-tea']) {
    assert.ok(theme.includes(`id: '${id}'`), `舊主題 ${id} 應保留`);
  }
});

test('V42-2 主題選擇 UI 在季節模式隱藏（不能選）', () => {
  const picker = read('src/components/ThemePicker.tsx');
  assert.ok(picker.includes('isChristmasSeason()) return null'), 'ThemePicker 季節模式應隱藏');
});

test('V42-3 聖誕色票 token 齊全（對照 ink-moon，不缺 token 露舊色）', () => {
  const css = read('src/styles.css');
  const blockOf = (name) => {
    const start = css.indexOf(`:root[data-theme='${name}']`);
    assert.ok(start >= 0, `應有 ${name} 主題區塊`);
    return css.slice(start, css.indexOf('}', start));
  };
  const tokensOf = (block) => new Set([...block.matchAll(/(--[a-z0-9-]+)\s*:/g)].map((m) => m[1]));
  const base = tokensOf(blockOf('ink-moon'));
  const xmas = tokensOf(blockOf('christmas'));
  for (const t of base) assert.ok(xmas.has(t), `聖誕主題缺 token ${t}`);
  assert.ok(blockOf('christmas').includes('color-scheme: dark'), '聖誕主題 color-scheme 應為 dark');
});

test('V42-4 聖誕 BGM 三首存在、舊 BGM 保留、bgm.ts 依季節切換', () => {
  for (const f of ['bgm-hub-xmas.mp3', 'bgm-party-lobby-xmas.mp3', 'bgm-main-xmas.mp3',
    'bgm-hub.mp3', 'bgm-party-lobby.mp3', 'bgm-main.mp3']) {
    const full = path.join(root, 'public/audio', f);
    assert.ok(existsSync(full) && statSync(full).size > 100_000, `${f} 應存在且非空`);
  }
  const bgm = read('src/bgm.ts');
  assert.ok(bgm.includes('isChristmasSeason() ? CHRISTMAS_TRACKS : CLASSIC_TRACKS'), 'BGM 應依季節開關切換');
  assert.ok(bgm.includes("hub: { url: '/audio/bgm-hub-xmas.mp3'"), '選擇頁聖誕曲');
  assert.ok(bgm.includes("wolfLobby: { url: '/audio/bgm-party-lobby-xmas.mp3'"), '大廳聖誕曲');
  assert.ok(bgm.includes("wolfGame: { url: '/audio/bgm-main-xmas.mp3'"), '對局聖誕曲');
  assert.ok(bgm.includes("hub: { url: '/audio/bgm-hub.mp3'"), '舊選擇頁曲保留');
});

test('V42-5 版權聲明同步聖誕曲目與 CC BY 4.0，舊曲目資訊保留', () => {
  const cr = read('src/content/copyright.md');
  for (const name of ['We Wish You a Merry Christmas', 'Jingle Bells', 'Deck the Halls B',
    'Kevin MacLeod', 'CC BY 4.0', 'Carefree', '恐怖BGM', 'EigHt']) {
    assert.ok(cr.includes(name), `版權聲明應有 ${name}`);
  }
});

test('V42-6 favicon 聖誕版＋快取版號遞增、分頁標題只寫遊戲室、舊 favicon 保留', () => {
  const html = read('index.html');
  assert.ok(html.includes('/favicon.svg?v=42'), 'favicon 應帶新快取版號');
  assert.ok(html.includes('<title>遊戲室</title>'), '分頁標題只寫遊戲室');
  assert.ok(existsSync(path.join(root, 'public/favicon-classic.svg')), '舊 favicon 應保留');
});

test('V42-7 飄雪不擋操作且尊重 prefers-reduced-motion', () => {
  const css = read('src/styles.css');
  assert.ok(/\.xmas-snow\s*\{[^}]*pointer-events:\s*none/.test(css), '飄雪不得擋操作');
  assert.ok(css.includes('@media (prefers-reduced-motion: reduce)'), '應有 reduced-motion 停用');
  const app = read('src/App.tsx');
  assert.ok(app.includes('<Snowfall />'), 'App 應渲染飄雪');
});
