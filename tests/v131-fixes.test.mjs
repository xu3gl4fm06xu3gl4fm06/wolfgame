// V13.1：放大截圖自檢的細節修正。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const read = (f) => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');

test('V13.1-1 手機玩家列 6 張滿版不切半張', () => {
  const css = read('src/styles.css');
  assert.ok(css.includes('flex: 0 0 calc((100% - 40px) / 6)'));
});
test('V13.1-2 氣泡時間浮動、說明固定兩行', () => {
  const css = read('src/styles.css');
  assert.ok(css.includes('.feed-time { float: right;'));
  assert.ok(css.includes('.game-card-desc > span { display: block; }'));
  const hub = read('src/views/GameHub.tsx');
  assert.ok(hub.includes('<span>真人＋AI 陪玩，5～10 人派對局。</span>'));
});
test('V13.1-3 狼人殺 LOGO 殘月移到頭頂不壓耳朵；favicon 為遊戲室標誌', () => {
  const s = read('src/components/Logo.tsx');
  assert.ok(s.includes('cx="64" cy="14"'));
  assert.equal(s.includes('cx="94" cy="26"'), false);
  assert.ok(read('public/favicon.svg').includes('M64 30 L94 47 L64 64 L34 47 Z'));
});
