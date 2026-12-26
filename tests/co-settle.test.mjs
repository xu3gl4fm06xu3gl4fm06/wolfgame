// CO（2026-12-26 第十七輪）：結算/再來一局流程稽核修正。
// 實拍基準：三款結算主持/非主持、390x844＋360x640，截圖在 goals/goal-8/hidden_files/co-shots。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { assertLobbyChatAllowed } from '../dist/server/server/middleware.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => readFileSync(path.join(ROOT, rel), 'utf8');

test('CO-1 狼人殺再來一局僅主持人、回遊戲室不 reset 全場', () => {
  const server = read('server/index.ts');
  const reset = server.slice(server.indexOf("on('reset_game'"), server.indexOf("on('night_action'"));
  assert.ok(reset.includes('!me.isHost') && reset.includes('僅主持人可回大廳再開一局'));
  const game = read('src/views/Game.tsx');
  assert.ok(!game.includes('backToLobby(); onBackToHub()'), '回遊戲室不可順手清全場結算');
  assert.ok(game.includes('onClick={onBackToHub}>回遊戲室'));
  assert.ok(game.includes('等主持人「{hostSeat?.nickname'), '非主持看得到在等誰');
  assert.ok(game.includes('disabled={resetSent}'), '連點鎖');
});

test('CO-2 狼人殺結算可聊天、過期公告列不佔位、身分標在玩家卡', () => {
  assert.equal(assertLobbyChatAllowed({ phase: 'GAME_OVER', seats: [{ playerId: 'p1' }] }, 'p1').ok, true);
  assert.equal(assertLobbyChatAllowed({ phase: 'WAITING', seats: [{ playerId: 'p1' }] }, 'p1').ok, true);
  assert.equal(assertLobbyChatAllowed({ phase: 'DAY_VOTE', seats: [{ playerId: 'p1' }] }, 'p1').ok, false);
  const game = read('src/views/Game.tsx');
  assert.ok(game.includes('結算聊天…') && game.includes("emit('chat_lobby'"));
  assert.ok(game.includes('!isGameOver && (state.mode'), '結算藏跳過發言/加票等過期旗標');
  assert.ok(game.includes('reveal-camp-'), '結算名單陣營色');
  const state = read('server/state.ts');
  assert.ok(state.includes("s.phase === 'WAITING' || s.phase === 'GAME_OVER'"), '投影放行結算聊天');
});

test('CO-3 小遊戲非主持等主持提示＋連點鎖、臥底結算全員標身分', () => {
  const uc = read('src/views/Undercover.tsx');
  assert.ok(uc.includes('等主持人「{hostSeat?.nickname'));
  assert.ok(uc.includes('disabled={resetSent}'));
  assert.ok(uc.includes("state.phase === 'GAME_OVER' && state.finalReveal"), '存活者也標臥底/平民');
  const mp = read('src/views/Monopoly.tsx');
  assert.ok(mp.includes('等主持人「{hostSeat?.nickname'));
  assert.ok(mp.includes('disabled={resetSent}'));
  assert.ok(mp.includes('findIndex((x) => x.worth === worth'), '同資產並列名次');
});
