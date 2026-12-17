// V20 Bug 1：派對模式存活恰 2 人、1 狼＋1 神職直接判狼勝（避免 1:1 僵局）。
import test from 'node:test';
import assert from 'node:assert/strict';
import { createInitialState, cloneConfig } from '../dist/server/server/state.js';
import { DEFAULT_CONFIG } from '../dist/server/shared/constants.js';
import { checkWin, transition } from '../dist/server/server/game.js';

function makeState(entries, { mode = 'standard', phase = 'DAY_VOTE' } = {}) {
  const s = createInitialState();
  s.config = cloneConfig({ ...DEFAULT_CONFIG, mode });
  s.configDraft = cloneConfig(s.config);
  s.started = true;
  s.round = 3;
  s.phase = phase;
  entries.forEach(([role, alive], i) => {
    s.seats[i].playerId = `p${i + 1}`;
    s.seats[i].nickname = `玩家${i + 1}`;
    s.seats[i].role = role;
    s.seats[i].alive = alive;
    s.seats[i].online = true;
    s.seats[i].ready = true;
  });
  return s;
}

test('V20-W1 1 神職 1 狼（存活恰 2 人）判狼勝', () => {
  const s = makeState([['seer', true], ['werewolf', true], ['villager', false], ['witch', false], ['villager', false]]);
  assert.equal(checkWin(s), 'wolf');
  const s2 = makeState([['hunter', true], ['wolf_king', true], ['villager', false]]);
  assert.equal(checkWin(s2), 'wolf');
});

test('V20-W2 1 村民 1 狼、1 丘比特 1 狼不擴大判勝', () => {
  const s = makeState([['villager', true], ['werewolf', true], ['seer', false]]);
  assert.equal(checkWin(s), null, '1 民 1 狼維持現有規則，不直接判');
  const s2 = makeState([['cupid', true], ['werewolf', true], ['seer', false]]);
  assert.equal(checkWin(s2), null, '丘比特 camp=third，不算神職');
});

test('V20-W3 正常局面不誤判：2 神 1 狼、1 神 1 民 1 狼皆未結束', () => {
  const s = makeState([['seer', true], ['witch', true], ['werewolf', true], ['villager', false]]);
  assert.equal(checkWin(s), null);
  const s2 = makeState([['seer', true], ['villager', true], ['werewolf', true]]);
  assert.equal(checkWin(s2), null);
});

test('V20-W4 獵人開槍待處理時延後判定，連鎖跑完後才判', () => {
  // 存活 1 神（預言家）＋1 狼，但剛出局的獵人還沒開槍 → 先不判。
  const s = makeState(
    [['seer', true], ['werewolf', true], ['hunter', false], ['villager', false]],
    { phase: 'CHECK_WIN' },
  );
  s.hunterPending = 'p3';
  s.dayPhaseDoneThisRound = true;
  assert.equal(checkWin(s), null, 'hunterPending 存在時延後 1 神 1 狼判定');
  // CHECK_WIN_DONE 應先導向開槍階段，而不是跳過開槍直接下一輪／結束。
  transition(s, { type: 'CHECK_WIN_DONE' });
  assert.equal(s.phase, 'HUNTER_SHOOT');
  assert.equal(s.winner, null);
  // 獵人選擇不開槍 → 回 CHECK_WIN → 此時判狼勝並結束。
  transition(s, { type: 'HUNTER_SHOOT', targetId: null });
  assert.equal(s.phase, 'CHECK_WIN');
  assert.equal(checkWin(s), 'wolf');
  transition(s, { type: 'CHECK_WIN_DONE' });
  assert.equal(s.phase, 'GAME_OVER');
  assert.equal(s.winner, 'wolf');
});

test('V20-W5 獵人開槍打死狼 → 好人勝（延後判定不吃掉翻盤）', () => {
  const s = makeState(
    [['seer', true], ['werewolf', true], ['hunter', false]],
    { phase: 'HUNTER_SHOOT' },
  );
  s.hunterPending = 'p3';
  s.dayPhaseDoneThisRound = true;
  transition(s, { type: 'HUNTER_SHOOT', targetId: 'p2' });
  assert.equal(s.phase, 'CHECK_WIN');
  transition(s, { type: 'CHECK_WIN_DONE' });
  assert.equal(s.phase, 'GAME_OVER');
  assert.equal(s.winner, 'good');
});

test('V20-W6 既有判定不受影響：狼全滅好人勝、非狼全滅狼勝；輕量模式不套用', () => {
  const good = makeState([['seer', true], ['werewolf', false], ['villager', true]]);
  assert.equal(checkWin(good), 'good');
  const wolf = makeState([['werewolf', true], ['seer', false], ['villager', false]]);
  assert.equal(checkWin(wolf), 'wolf');
  const small = makeState([['seer', true], ['werewolf', true]], { mode: 'small', phase: 'SMALL_DISCUSS' });
  assert.equal(checkWin(small), null, '輕量模式勝負只在投票結算判定');
});
