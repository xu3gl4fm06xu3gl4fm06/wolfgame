// 大富翁規則測試：棋盤、租金、買地蓋房、卡片、監獄、破產、結算。
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MP_BOARD, MP_CHANCE_CARDS, MP_FATE_CARDS, mpRent, mpCanBuild,
} from '../dist/server/shared/monopolyBoard.js';
import {
  createMpRoom, mpStart, mpRoll, mpBuy, mpBuild, mpBuildableTiles,
  mpEndTurn, mpJailChoice, mpPay, mpNetWorth, mpCurrentId,
} from '../dist/server/server/monopoly.js';

function room(n = 2, speed = 'standard') {
  const r = createMpRoom();
  r.speed = speed;
  for (let i = 1; i <= n; i += 1) {
    r.seats.push({ index: i, playerId: `p${i}`, nickname: `玩家${i}`, isAi: false, isHost: i === 1, online: true, ready: true });
  }
  mpStart(r, () => 0.5);
  return r;
}
const names = { p1: '玩家1', p2: '玩家2', p3: '玩家3' };

test('MP-1 棋盤 32 格、機會/命運各至少 12 張', () => {
  assert.equal(MP_BOARD.length, 32);
  assert.ok(MP_CHANCE_CARDS.length >= 12);
  assert.ok(MP_FATE_CARDS.length >= 12);
  assert.equal(MP_BOARD[0].kind, 'start');
  assert.equal(MP_BOARD[10].kind, 'jail');
  assert.equal(MP_BOARD[30].kind, 'go_jail');
});

test('MP-2 租金：同色組加倍、房子倍率、車站加倍、公用事業依點數', () => {
  const tea1 = MP_BOARD[1]; const tea2 = MP_BOARD[3];
  assert.equal(mpRent(tea1, 'p1', { 1: 'p1' }, {}, 7), tea1.rent);
  assert.equal(mpRent(tea1, 'p1', { 1: 'p1', 3: 'p1' }, {}, 7), tea1.rent * 2);
  assert.equal(mpRent(tea1, 'p1', { 1: 'p1', 3: 'p1' }, { 1: 1 }, 7), tea1.rent * 5);
  assert.equal(mpRent(tea1, 'p1', { 1: 'p1', 3: 'p1' }, { 1: 5 }, 7), tea1.rent * 110);
  const st = MP_BOARD[5];
  assert.equal(mpRent(st, 'p1', { 5: 'p1' }, {}, 7), 250);
  assert.equal(mpRent(st, 'p1', { 5: 'p1', 15: 'p1' }, {}, 7), 500);
  assert.equal(mpRent(st, 'p1', { 5: 'p1', 15: 'p1', 25: 'p1' }, {}, 7), 1000);
  const util = MP_BOARD[12];
  assert.equal(mpRent(util, 'p1', { 12: 'p1' }, {}, 8), 320);
  assert.equal(mpRent(util, 'p1', { 12: 'p1', 28: 'p1' }, {}, 8), 800);
  void tea2;
});

test('MP-3 擲骰移動買地、經過起點領薪水', () => {
  const r = room(2);
  const startMoney = r.players.p1.money;
  mpRoll(r, 'p1', [1, 2], names, () => 0.5); // 到 3 茶園斜坡
  assert.equal(r.players.p1.position, 3);
  assert.equal(r.pending, 'buy');
  mpBuy(r, 'p1', true, names);
  assert.equal(r.owners[3], 'p1');
  assert.equal(r.players.p1.money, startMoney - MP_BOARD[3].price);
  r.players.p1.position = 30;
  r.pending = 'roll';
  mpRoll(r, 'p1', [2, 3], names, () => 0.5); // 30+5 經過起點到 3（自己的地）
  assert.equal(r.players.p1.position, 3);
  assert.ok(r.players.p1.money >= startMoney - MP_BOARD[3].price + 2000);
});

test('MP-4 集齊色組才可蓋房，蓋房扣錢', () => {
  const r = room(2);
  r.owners[1] = 'p1';
  assert.equal(mpCanBuild(MP_BOARD[1], 'p1', r.owners), false);
  assert.deepEqual(mpBuildableTiles(r, 'p1'), []);
  r.owners[3] = 'p1';
  assert.equal(mpCanBuild(MP_BOARD[1], 'p1', r.owners), true);
  const before = r.players.p1.money;
  r.pending = 'build';
  const events = mpBuild(r, 'p1', 1, names);
  assert.ok(events.length > 0);
  assert.equal(r.houses[1], 1);
  assert.equal(r.players.p1.money, before - MP_BOARD[1].houseCost);
});

test('MP-5 踩到別人的地付租金', () => {
  const r = room(2);
  r.owners[3] = 'p2';
  const m1 = r.players.p1.money; const m2 = r.players.p2.money;
  mpRoll(r, 'p1', [1, 2], names, () => 0.5);
  assert.equal(r.players.p1.money, m1 - MP_BOARD[3].rent);
  assert.equal(r.players.p2.money, m2 + MP_BOARD[3].rent);
});

test('MP-6 入獄：付費出獄、雙骰出獄、蹲滿三回合強制付費', () => {
  const r = room(2);
  r.players.p1.inJail = true; r.players.p1.position = 10; r.pending = 'jail';
  const m = r.players.p1.money;
  mpJailChoice(r, 'p1', 'pay', [1, 2], names, () => 0.5);
  assert.equal(r.players.p1.inJail, false);
  assert.equal(r.players.p1.money, m - 500);
  assert.equal(r.pending, 'roll');

  r.players.p1.inJail = true; r.players.p1.position = 10; r.pending = 'jail'; r.players.p1.jailTurns = 0;
  mpJailChoice(r, 'p1', 'roll', [3, 3], names, () => 0.5);
  assert.equal(r.players.p1.inJail, false);
  assert.equal(r.players.p1.position, 16);

  r.players.p1.inJail = true; r.players.p1.position = 10; r.pending = 'jail'; r.players.p1.jailTurns = 2;
  mpJailChoice(r, 'p1', 'roll', [1, 2], names, () => 0.5);
  assert.equal(r.players.p1.inJail, false);
  assert.equal(r.players.p1.position, 13);
});

test('MP-7 連續三次雙骰進監獄；雙骰結束回合再擲', () => {
  const r = room(2);
  mpRoll(r, 'p1', [1, 1], names, () => 0.5);
  r.pending = 'build';
  mpEndTurn(r, names);
  assert.equal(mpCurrentId(r), 'p1');
  assert.equal(r.pending, 'roll');
  mpRoll(r, 'p1', [2, 2], names, () => 0.5);
  r.pending = 'build';
  mpEndTurn(r, names);
  mpRoll(r, 'p1', [3, 3], names, () => 0.5);
  assert.equal(r.players.p1.inJail, true);
  assert.equal(r.players.p1.position, 10);
});

test('MP-8 付不出錢變賣資產，仍不夠破產；最後存活者勝', () => {
  const r = room(2);
  r.players.p1.money = 100;
  r.owners[31] = 'p1'; // 山頂別墅 4000，半價 2000
  mpPay(r, 'p1', 1000, 'p2', names);
  assert.equal(r.players.p1.bankrupt, false);
  assert.equal(r.owners[31], undefined);
  r.players.p1.money = 50;
  mpPay(r, 'p1', 5000, 'p2', names);
  assert.equal(r.players.p1.bankrupt, true);
  r.pending = 'build';
  mpEndTurn(r, names);
  assert.equal(r.phase, 'GAME_OVER');
  assert.equal(r.winnerId, 'p2');
});

test('MP-9 回合上限整輪走完才依資產結算（後座位不少打一回合）', () => {
  const r = room(2, 'quick');
  r.turnCount = 59;
  r.players.p2.money += 5000;
  r.pending = 'build';
  mpEndTurn(r, names); // p1 打完第 60 回合，p2 還沒打，不可結算
  assert.equal(r.phase, 'PLAYING');
  assert.equal(mpCurrentId(r), 'p2');
  r.pending = 'build';
  mpEndTurn(r, names); // 整輪走完才結算
  assert.equal(r.phase, 'GAME_OVER');
  assert.equal(r.winnerId, 'p2');
  assert.ok(mpNetWorth(r, 'p2') > mpNetWorth(r, 'p1'));
});

test('MP-11 持有色組過半可蓋房、未過半不可；山頂價格與蓋房費', () => {
  const r = room(2);
  r.owners[6] = 'p1'; // 港灣 1/3
  assert.equal(mpCanBuild(MP_BOARD[6], 'p1', r.owners), false);
  r.owners[8] = 'p1'; // 港灣 2/3 過半
  assert.equal(mpCanBuild(MP_BOARD[6], 'p1', r.owners), true);
  // 租金加倍仍需集齊整組（2/3 不加倍）
  assert.equal(mpRent(MP_BOARD[6], 'p1', r.owners, {}, 7), MP_BOARD[6].rent);
  r.owners[9] = 'p1';
  assert.equal(mpRent(MP_BOARD[6], 'p1', r.owners, {}, 7), MP_BOARD[6].rent * 2);
  assert.equal(MP_BOARD[31].price, 4000);
  assert.equal(MP_BOARD[31].houseCost, 3000);
  assert.equal(mpCanBuild(MP_BOARD[31], 'p1', { 31: 'p1' }), true);
});

test('MP-10 機會卡移動與金錢效果', () => {
  const r = room(2);
  r.chanceDeck = [{ text: '領錢', effect: { type: 'money', amount: 1500 } }];
  const m = r.players.p1.money;
  mpRoll(r, 'p1', [1, 1], names, () => 0.5); // 到 2 機會
  assert.equal(r.players.p1.money, m + 1500);
});
