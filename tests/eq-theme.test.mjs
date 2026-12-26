// EQ 主題/聖誕 UI 深挖：對比度、雪花層級、帽子裁切、favicon 季節切換。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (f) => readFileSync(path.join(root, f), 'utf8');
const css = read('src/styles.css');

function blockOf(name) {
  const start = css.indexOf(`:root[data-theme='${name}']`);
  assert.ok(start >= 0, `應有 ${name} 主題區塊`);
  return css.slice(start, css.indexOf('}', start));
}
function tokensOf(block) {
  return Object.fromEntries([...block.matchAll(/(--[a-z0-9-]+)\s*:\s*(#[0-9a-fA-F]{6})/g)].map((m) => [m[1], m[2]]));
}
function lum(hex) {
  const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((x) => (x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4));
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
}
function ratio(a, b) {
  const [la, lb] = [lum(a), lum(b)];
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

const THEME_IDS = ['ink-moon', 'black-red', 'violet-fog', 'forest-hunt',
  'silver-moon', 'stamp', 'lavender', 'milk-tea', 'christmas'];
const PAIRS = [
  ['--ink', '--panel'], ['--ink', '--panel-2'], ['--ink-soft', '--panel'],
  ['--body-muted', '--bg-deep'], ['--placeholder', '--panel'],
  ['--on-primary', '--primary'], ['--on-primary', '--primary-hover'],
  ['--on-danger', '--danger'], ['--on-good', '--good'], ['--on-god', '--god'],
  ['--link', '--panel'], ['--warn', '--panel'], ['--danger', '--panel'],
  ['--good', '--panel'], ['--mist', '--panel'],
  ['--selected-text', '--selected-bg'],
  ['--on-danger-soft', '--danger-soft'], ['--on-warn-soft', '--warn-soft'],
  ['--head-text', '--bg-head'],
];

test('EQ-1 九個主題（含聖誕）文字配對對比全 >= 4.5（含 hover 與 god 徽章）', () => {
  for (const id of THEME_IDS) {
    const t = tokensOf(blockOf(id));
    for (const [fg, bg] of PAIRS) {
      assert.ok(t[fg] && t[bg], `${id} 缺 ${fg}/${bg}`);
      assert.ok(ratio(t[fg], t[bg]) >= 4.5, `${id} ${fg} on ${bg} = ${ratio(t[fg], t[bg]).toFixed(2)} < 4.5`);
    }
  }
  // 聖誕 god 是金色，白字只有 1.68，徽章必須用 --on-god 深字
  assert.ok(css.includes('.flag-host, .camp-god { background: var(--god); color: var(--on-god); }'),
    'god 徽章文字色應走 --on-god');
});

test('EQ-2 雪花在 toast/modal 之下、xmas 變數有 :root 預設（非聖誕不變黑）', () => {
  const snow = css.match(/\.xmas-snow\s*\{[^}]*z-index:\s*(\d+)/);
  assert.ok(snow && Number(snow[1]) < 70, '雪花 z-index 應低於 toast(70)/modal(95)');
  assert.ok(/\.xmas-snow\s*\{[^}]*pointer-events:\s*none/.test(css), '雪花不擋操作');
  const mapStart = css.indexOf('--night: var(--bg-head)');
  const rootBlock = css.slice(mapStart, css.indexOf('}', mapStart));
  for (const v of ['--xmas-red', '--xmas-gold', '--xmas-snow', '--xmas-pine']) {
    assert.ok(rootBlock.includes(`${v}:`), `:root 應有 ${v} 預設值`);
  }
});

test('EQ-3 聖誕帽不被 viewBox 上緣裁切（帽高 42*scale <= translateY）', () => {
  const files = ['src/components/RoleAvatar.tsx', 'src/components/Icons.tsx',
    'src/components/Logo.tsx', 'src/components/RoomLogo.tsx', 'src/views/GameHub.tsx'];
  for (const f of files) {
    for (const m of read(f).matchAll(/SantaHat transform="translate\([\d.]+ ([\d.]+)\)[^"]*scale\(([\d.]+)\)"/g)) {
      const y = Number(m[1]); const scale = Number(m[2]);
      assert.ok(42 * scale <= y + 1, `${f} 帽子 top=${(y - 42 * scale).toFixed(1)} 被裁切`);
    }
  }
});

test('EQ-4 favicon 跟季節開關走、畫面不出現「聖誕限定」字樣', () => {
  const main = read('src/main.tsx');
  assert.ok(main.includes("isChristmasSeason() ? '/favicon.svg?v=42' : '/favicon-classic.svg?v=42'"),
    'main 應依季節切 favicon');
  assert.ok(!read('src/theme.ts').includes("name: '聖誕限定'"), '主題名不應含聖誕限定');
  assert.ok(read('index.html').includes('<title>遊戲室</title>'), '分頁標題只寫遊戲室');
});
