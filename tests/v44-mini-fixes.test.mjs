// V44 小遊戲修復測試：入座順序不丟座位、主持離線移交、無真人在線暫停 AI、
// 同暱稱接回座位 remap、監獄非法選擇、回座釋放狼人殺等待座位。
import test from 'node:test';
import assert from 'node:assert/strict';
import { GamesManager, setMiniAiDelayScale } from '../dist/server/server/games.js';
import { setGameAiModelForTest } from '../dist/server/server/gameAi.js';

setMiniAiDelayScale(0);
setGameAiModelForTest(async () => JSON.stringify({
  describe: '日常很常見的東西', voteSeat: null, buy: false, buildTile: null, choice: 'roll', notes: '',
}));

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function manager() {
  const socketIds = new Map();
  const released = [];
  const gm = new GamesManager({
    io: { to: () => ({ emit() {} }) },
    getSocketIds: () => socketIds,
    addSocketId: (pid, sid) => {
      if (!socketIds.has(pid)) socketIds.set(pid, new Set());
      socketIds.get(pid).add(sid);
    },
    wolfInGameSeated: () => false,
    releaseWolfSeat: (pid) => released.push(pid),
    broadcastWolf: () => {},
  });
  return { gm, socketIds, released };
}

function seat(playerId, nickname, extra = {}) {
  return {
    index: 0, playerId, nickname, isAi: false, isHost: false, online: true, ready: true, ...extra,
  };
}

test('V44-1 進不去的小遊戲不先踢掉原本等待座位', () => {
  const { gm } = manager();
  assert.equal(gm.mpEnter('p1', '玩家1', 's1').ok, true);
  // 誰是臥底對局進行中
  gm.uc.seats = [seat('a', '甲', { isHost: true }), seat('b', '乙'), seat('c', '丙'), seat('d', '丁')];
  gm.uc.phase = 'DESCRIBE';
  const r = gm.ucEnter('p1', '玩家1', 's1');
  assert.equal(r.ok, false);
  assert.ok(gm.mp.seats.some((s) => s.playerId === 'p1'), '大富翁等待座位應保留');
});

test('V44-2 主持人對局中離開，主持移交在線真人且可重開', () => {
  const { gm } = manager();
  for (let i = 1; i <= 4; i += 1) gm.ucEnter(`p${i}`, `玩家${i}`, `s${i}`);
  for (let i = 1; i <= 4; i += 1) gm.ucReady(`p${i}`, true);
  assert.equal(gm.ucStartGame('p1').ok, true);
  gm.ucLeave('p1'); // 主持對局中離開
  const host = gm.uc.seats.find((s) => s.isHost);
  assert.ok(host && host.playerId !== 'p1' && host.online, '主持應移交在線真人');
  gm.uc.phase = 'GAME_OVER';
  assert.equal(gm.ucReset(host.playerId).ok, true, '新主持可重開，不卡死');
});

test('V44-3 全真人離線暫停 AI 驅動，本人回來恢復', async () => {
  const { gm } = manager();
  gm.mpEnter('p1', '玩家1', 's1');
  gm.mpFillAi('p1');
  gm.mpReady('p1', true);
  assert.equal(gm.mpStartGame('p1').ok, true);
  // 輪到 AI（order 第二位起都是 AI）
  gm.mp.turnIdx = 1;
  gm.mp.pending = 'roll';
  gm.mpLeave('p1'); // 唯一真人離開
  await sleep(300);
  assert.equal(gm.mp.lastDice, null, '無真人在線 AI 不應空轉擲骰');
  assert.equal(gm.mp.pending, 'roll');
  // 本人回來：AI 繼續推進到真人回合或至少擲出骰子
  gm.mpEnter('p1', '玩家1', 's1');
  for (let i = 0; i < 50 && gm.mp.lastDice === null && gm.mp.order[gm.mp.turnIdx] !== 'p1'; i += 1) {
    await sleep(50);
  }
  assert.ok(gm.mp.lastDice !== null || gm.mp.order[gm.mp.turnIdx] === 'p1', '回來後 AI 應恢復驅動');
});

test('V44-4 同暱稱接回：remap 小遊戲所有 playerId 引用', () => {
  const { gm } = manager();
  gm.uc.seats = [seat('old', '阿明', { isHost: true, online: false }), seat('b', '乙'), seat('c', '丙'), seat('d', '丁')];
  gm.uc.phase = 'VOTE';
  gm.uc.words = { old: '貓', b: '貓', c: '貓', d: '老虎' };
  gm.uc.undercoverIds = new Set(['d']);
  gm.uc.aliveIds = new Set(['old', 'b', 'c', 'd']);
  gm.uc.votes = { b: 'old', old: 'd' };
  gm.uc.notes = { old: '筆記' };
  gm.mp.seats = [seat('old', '阿明', { isHost: true, online: false }), seat('b', '乙')];
  gm.mp.order = ['old', 'b'];
  gm.mp.players = {
    old: { playerId: 'old', money: 100, position: 0, inJail: false, jailTurns: 0, jailFreeCards: 0, bankrupt: false },
    b: { playerId: 'b', money: 100, position: 0, inJail: false, jailTurns: 0, jailFreeCards: 0, bankrupt: false },
  };
  gm.mp.owners = { 1: 'old' };
  assert.equal(gm.seatByNickname('阿明')?.playerId, 'old');
  gm.remapPlayerId('old', 'new');
  assert.equal(gm.hasSeat('new'), true);
  assert.equal(gm.hasSeat('old'), false);
  assert.equal(gm.uc.words.new, '貓');
  assert.equal(gm.uc.votes.b, 'new');
  assert.equal(gm.uc.votes.new, 'd');
  assert.ok(gm.uc.aliveIds.has('new'));
  assert.equal(gm.mp.players.new.playerId, 'new');
  assert.deepEqual(gm.mp.order, ['new', 'b']);
  assert.equal(gm.mp.owners[1], 'new');
});

test('V44-5 監獄非法選擇被拒，不當成擲骰', () => {
  const { gm } = manager();
  gm.mpEnter('p1', '玩家1', 's1');
  gm.mpEnter('p2', '玩家2', 's2');
  gm.mpReady('p1', true); gm.mpReady('p2', true);
  assert.equal(gm.mpStartGame('p1').ok, true);
  gm.mp.players.p1.inJail = true;
  gm.mp.pending = 'jail';
  const r = gm.mpJail('p1', 'whatever');
  assert.equal(r.ok, false);
  assert.equal(gm.mp.pending, 'jail');
  assert.equal(gm.mp.lastDice, null);
});

test('V44-6 回到小遊戲座位會釋放狼人殺等待座位；hasOnlineHuman 需活連線', () => {
  const { gm, socketIds, released } = manager();
  gm.ucEnter('p1', '玩家1', 's1');
  released.length = 0;
  gm.ucEnter('p1', '玩家1', 's1'); // existing seat resume
  assert.deepEqual(released, ['p1']);
  assert.equal(gm.hasOnlineHuman(), true);
  socketIds.delete('p1');
  assert.equal(gm.hasOnlineHuman(), false, 'online 旗標殘留但無活連線不算在線');
  assert.equal(gm.hasAnySeat(), true);
});
