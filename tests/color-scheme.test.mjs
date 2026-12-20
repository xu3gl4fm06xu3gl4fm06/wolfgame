// color-scheme 靜態檢查：index.html 不得只有 dark（手機瀏覽器會對淺色主題套 auto-dark）。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (f) => readFileSync(path.join(root, f), 'utf8');

test('CS-1 index.html color-scheme 不是只有 dark', () => {
  const html = read('index.html');
  const m = html.match(/<meta name="color-scheme" content="([^"]*)"/);
  assert.ok(m, '應有 color-scheme meta');
  assert.notEqual(m[1].trim(), 'dark');
  assert.ok(m[1].includes('light'), 'color-scheme 應包含 light');
});

test('CS-2 applyTheme 同步更新 meta color-scheme 為當前 mode', () => {
  const theme = read('src/theme.ts');
  assert.ok(theme.includes('meta[name="color-scheme"]'), 'applyTheme 應找到 color-scheme meta');
  assert.ok(/meta\.content\s*=\s*theme\.mode/.test(theme), 'applyTheme 應把 meta content 設為 theme.mode');
});
