// CC（2026-12-26 第十五輪）：投票/PK/夜晚/遺言/結算手機 UX 稽核修正。
// 實拍基準：10 人局、390x844＋360x640，截圖在 goals/goal-8/hidden_files/cc-shots。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => readFileSync(path.join(ROOT, rel), 'utf8');

test('CC-1 PK 候選看得到：提示點名、卡片標記、玩家列自動捲到候選', () => {
  const game = read('src/views/Game.tsx');
  assert.ok(game.includes('PK 候選：${pkNames}'), 'dock 提示點名候選人');
  assert.ok(game.includes("'PK 候選'"), '候選卡 flag');
  assert.ok(game.includes('is-pk-candidate'));
  assert.ok(game.includes('stripRef') && game.includes('data-pid'), '進 PK 自動捲玩家列');
  const css = read('src/styles.css');
  assert.ok(css.includes('.player-chip.is-pk-candidate'));
});

test('CC-2 投票提示：點了就送出、已投票有分母、翻牌白痴不給投票 UI', () => {
  const game = read('src/views/Game.tsx');
  assert.ok(game.includes('點玩家就送出，不能改票'));
  assert.ok(game.includes('已投票 {state.votedCount}/{eligibleVoters} 人'));
  assert.ok(game.includes('iAmIdiotRevealed') && game.includes('你已翻牌，失去投票權'));
  assert.ok(game.includes('玩家列可左右滑'), '10 人局提示玩家列可滑');
});

test('CC-3 遺言階段文案與高亮：遺言中 flag、結束遺言、出局不灰掉發言者', () => {
  const game = read('src/views/Game.tsx');
  assert.ok(game.includes('輪到你發表遺言'));
  assert.ok(game.includes("'遺言中'"));
  assert.ok(game.includes("'結束遺言'"));
  const css = read('src/styles.css');
  assert.ok(css.includes('.player-chip.is-dead.is-speaking { opacity: 1; filter: none; }'));
});

test('CC-4 夜晚/結算不壓死訊息流：公告列上限、確認鈕 sticky、結算名單放大', () => {
  const css = read('src/styles.css');
  assert.ok(css.includes('.flag-row { max-height: 84px;'));
  assert.ok(css.includes('.action-dock .night-panel .night-actions'));
  assert.ok(css.includes('.dock-over .reveal-list { max-height: 34dvh; }'));
  assert.ok(css.includes('.dock-over .over-actions'));
  const night = read('src/components/NightPanel.tsx');
  assert.ok(night.includes('點了立即使用，沒有確認步驟'), '女巫毒藥即點即用要講明');
  const game = read('src/views/Game.tsx');
  assert.ok(game.includes('輪到你夜間行動') && game.includes('夜晚行動中，等待其他玩家'));
});
