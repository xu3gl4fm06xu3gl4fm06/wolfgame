// DN 大富翁深挖（2026-12-26 第二十一輪）：租金/蓋房/卡片/破產邊界。
import test from 'node:test';
import assert from 'node:assert/strict';
import { MP_BOARD, mpRent } from '../dist/server/shared/monopolyBoard.js';
import {
  createMpRoom, mpStart, mpRoll, mpBuy, mpBuild, mpBuildableTiles,
  mpEndTurn, mpJailChoice, mpPay, mpApplyCard, mpMoveAndResolve, mpCanStart,
} from '../dist/server/server/monopoly.js';

const names = { p1: '玩家1', p2: '玩家2', p3: '玩家3' };
function room(n = 2, speed = 'standard') {
  const r = createMpRoom();
  r.speed = speed;
  for (let i = 1; i <= n; i += 1) {
    r.seats.push({ index: i, playerId: `p${i}`, nickname: `玩家${i}`, isAi: false, isHost: i === 1, online: true, ready: true });
  }
  mpStart(r, () => 0.5);
  return r;
}

test('DN-1 監獄擲骰骰面不合法不可出獄/移動/蹲回合（比照 mpRoll 守衛）', () => {
  for (const dice of [[0, 0], [7, 7], [1.5, 1.5], [Number.NaN, Number.NaN], [-1, -1]]) {
    const r = room();
    r.players.p1.inJail = true; r.players.p1.position = 10; r.pending = 'jail';
    assert.deepEqual(mpJailChoice(r, 'p1', 'roll', dice, names, () => 0.5), [], `dice=${dice}`);
    assert.equal(r.players.p1.inJail, true);
    assert.equal(r.players.p1.position, 10);
    assert.equal(r.players.p1.jailTurns, 0);
    assert.equal(r.pending, 'jail');
    assert.equal(r.lastDice, null);
  }
  // 付費/用卡不擲骰，骰面參數不合法不影響（伺服器一律有給，這裡只驗不誤擋）
  const r = room();
  r.players.p1.inJail = true; r.players.p1.position = 10; r.pending = 'jail';
  assert.ok(mpJailChoice(r, 'p1', 'pay', [0, 0], names, () => 0.5).length > 0);
  assert.equal(r.players.p1.inJail, false);
});

test('DN-2 mpPay 金額守衛：NaN/Infinity/小數/付給破產者/付給自己不動錢', () => {
  for (const amt of [Number.NaN, Number.POSITIVE_INFINITY, 100.5]) {
    const r = room();
    assert.deepEqual(mpPay(r, 'p1', amt, 'p2', names), [], `amt=${amt}`);
    assert.equal(r.players.p1.money, 15000);
    assert.equal(r.players.p2.money, 15000);
    assert.equal(r.players.p1.bankrupt, false);
  }
  const r = room();
  r.players.p2.bankrupt = true; r.players.p2.money = 0;
  assert.deepEqual(mpPay(r, 'p1', 500, 'p2', names), [], '債權人已破產，租金免收（比照落點分支）');
  assert.equal(r.players.p1.money, 15000);
  assert.equal(r.players.p2.money, 0, '破產者不可再累積現金');
  const r2 = room();
  r2.players.p1.money = 100;
  assert.deepEqual(mpPay(r2, 'p1', 500, 'p1', names), []);
  assert.equal(r2.players.p1.bankrupt, false);
  assert.equal(r2.players.p1.money, 100);
});

test('DN-3 破產實付公告：租金全額公告後要明說債權人實際收到多少', () => {
  const r = room();
  r.owners[31] = 'p2'; r.houses[31] = 5; // 旅館租金 350*110=38500
  r.players.p1.money = 100; r.players.p1.position = 28;
  const events = mpRoll(r, 'p1', [1, 2], names, () => 0.5);
  assert.equal(r.players.p2.money, 15100, '債權人只收到 100');
  assert.ok(events.some((e) => e.includes('實際') && e.includes('100')), events.join('|'));
  // pay_each 第二位只收到部分也要明說
  const r2 = room(3);
  r2.players.p1.money = 250;
  const ev2 = mpApplyCard(r2, 'p1', { text: '請客', effect: { type: 'pay_each', amount: 200 } }, 7, names);
  assert.equal(r2.players.p3.money, 15050);
  assert.ok(ev2.some((e) => e.includes('實際') && e.includes('50')), ev2.join('|'));
  // 全額付清不加實付公告（不洗版）
  const r3 = room();
  const ev3 = mpPay(r3, 'p1', 500, 'p2', names);
  assert.ok(!ev3.some((e) => e.includes('實際')));
});

test('DN-4 出獄卡牌堆完整性：持有中重洗不複製，用掉/破產後回棄牌堆可再抽', () => {
  const r = room();
  // 機會牌堆只剩出獄卡，棄牌堆放一張領錢卡
  r.chanceDeck = [{ text: '出獄卡', effect: { type: 'jail_free' } }];
  r.chanceDiscard = [{ text: '領錢', effect: { type: 'money', amount: 100 } }];
  mpRoll(r, 'p1', [1, 1], names, () => 0.5); // 到 2 機會，抽到出獄卡
  assert.equal(r.players.p1.jailFreeCards, 1);
  // 牌堆抽完重洗棄牌堆：不可再洗出第二張出獄卡
  r.players.p1.position = 0; r.pending = 'roll'; r.doublesCount = 0;
  const moneyBefore = r.players.p1.money;
  mpRoll(r, 'p1', [1, 1], names, () => 0.5);
  assert.equal(r.players.p1.jailFreeCards, 1, '持有中不可複製出獄卡');
  assert.equal(r.players.p1.money, moneyBefore + 100, '重洗的是棄牌堆領錢卡');
  // 用掉出獄卡後回棄牌堆，之後重洗可再抽到
  r.players.p1.inJail = true; r.players.p1.position = 10; r.pending = 'jail';
  mpJailChoice(r, 'p1', 'card', [1, 2], names, () => 0.5);
  assert.equal(r.players.p1.jailFreeCards, 0);
  assert.ok(r.chanceDiscard.some((c) => c.effect.type === 'jail_free'), '用掉的出獄卡回棄牌堆');
  // 破產者持有的出獄卡回棄牌堆、張數歸零
  const r2 = room(3);
  r2.chanceDeck = [{ text: '出獄卡', effect: { type: 'jail_free' } }];
  r2.chanceDiscard = [];
  mpRoll(r2, 'p1', [1, 1], names, () => 0.5);
  assert.equal(r2.players.p1.jailFreeCards, 1);
  r2.players.p1.money = 0;
  mpPay(r2, 'p1', 5000, 'p2', names);
  assert.equal(r2.players.p1.bankrupt, true);
  assert.equal(r2.players.p1.jailFreeCards, 0);
  assert.ok(r2.chanceDiscard.some((c) => c.effect.type === 'jail_free'), '破產出獄卡回棄牌堆');
});

test('DN-5 卡片/移動不合法輸入不崩潰不污染金錢', () => {
  const r = room(3);
  assert.deepEqual(mpMoveAndResolve(r, 'p1', Number.NaN, 7, names, () => 0.5), []);
  assert.deepEqual(mpMoveAndResolve(r, 'p1', 1.5, 7, names, () => 0.5), []);
  assert.equal(r.players.p1.position, 0);
  const ev = mpApplyCard(r, 'p1', { text: '壞卡', effect: { type: 'money', amount: Number.NaN } }, 7, names);
  assert.equal(r.players.p1.money, 15000);
  assert.equal(r.pending, 'build', '壞卡也要能結束回合，不卡死');
  void ev;
  const r2 = room(3);
  mpApplyCard(r2, 'p1', { text: '壞卡', effect: { type: 'move_to', index: 99 } }, 7, names);
  assert.equal(r2.players.p1.position, 0);
  assert.equal(r2.pending, 'build');
  // 公用事業租金骰點守衛：負數/NaN 不可變負租金或 NaN
  assert.ok(mpRent(MP_BOARD[12], 'p2', { 12: 'p2' }, {}, -5) >= 0);
  assert.ok(Number.isFinite(mpRent(MP_BOARD[12], 'p2', { 12: 'p2' }, {}, Number.NaN)));
});

test('DN-6 買地公告誠實：想買但現金不足/已被買下不可寫「不買」', () => {
  const r = room();
  mpRoll(r, 'p1', [1, 2], names, () => 0.5); // pending buy 茶園斜坡
  r.players.p1.money = 10;
  const ev = mpBuy(r, 'p1', true, names);
  assert.ok(!ev.join('').includes('不買「'), ev.join('|'));
  assert.ok(ev.join('').includes('現金不足'), ev.join('|'));
  assert.equal(r.owners[3], undefined);
  assert.equal(r.pending, 'build');
  const r2 = room();
  mpRoll(r2, 'p1', [1, 2], names, () => 0.5);
  r2.owners[3] = 'p2';
  const ev2 = mpBuy(r2, 'p1', true, names);
  assert.ok(!ev2.join('').includes('不買「'), ev2.join('|'));
  assert.equal(r2.owners[3], 'p2');
  // 真的選不買照舊
  const r3 = room();
  mpRoll(r3, 'p1', [1, 2], names, () => 0.5);
  assert.ok(mpBuy(r3, 'p1', false, names).join('').includes('不買'));
});

test('DN-7 開局守衛：重複 playerId/不合法 speed 不可開局；破產者不可蓋房清單', () => {
  const r = createMpRoom();
  r.seats.push(
    { index: 1, playerId: 'p1', nickname: 'A', isAi: false, isHost: true, online: true, ready: true },
    { index: 2, playerId: 'p1', nickname: 'B', isAi: false, isHost: false, online: true, ready: true },
  );
  assert.equal(mpCanStart(r).ok, false, '重複 playerId');
  r.seats[1].playerId = 'p2';
  r.speed = 'bogus';
  assert.equal(mpCanStart(r).ok, false, 'speed 不合法');
  r.speed = 'quick';
  assert.equal(mpCanStart(r).ok, true);
  const r2 = room();
  r2.owners[1] = 'p1'; r2.owners[3] = 'p1';
  r2.players.p1.bankrupt = true; r2.players.p1.money = 99999;
  assert.deepEqual(mpBuildableTiles(r2, 'p1'), [], '破產者即使有錢（不可達狀態）也不可蓋房');
  r2.pending = 'build';
  assert.deepEqual(mpBuild(r2, 'p1', 1, names), []);
});
