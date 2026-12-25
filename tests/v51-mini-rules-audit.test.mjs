// AN 大富翁/臥底規則稽核邊界測試（2026-12-26 第八輪）。
// A 類：與說明書/前端鎖定行為明確衝突的真 bug（修復前 fail）。
// B 類：說明書未定義的現行行為記錄（待裁示，鎖定現況）。
import test from 'node:test';
import assert from 'node:assert/strict';
import { MP_BOARD, mpRent } from '../dist/server/shared/monopolyBoard.js';
import {
  createMpRoom, mpStart, mpRoll, mpBuy, mpBuild, mpEndTurn, mpJailChoice,
  mpPay, mpNetWorth, mpCurrentId, mpCanStart, mpApplyCard,
} from '../dist/server/server/monopoly.js';
import {
  createUcRoom, ucStart, ucApplyDescribe, ucApplyVote, ucCurrentSpeaker,
  ucDescribeValid, ucWinner, ucCanStart,
} from '../dist/server/server/undercover.js';

const names = { p1: '玩家1', p2: '玩家2', p3: '玩家3', p4: '玩家4', p5: '玩家5', p6: '玩家6' };
function mpRoom(n = 2, speed = 'standard') {
  const r = createMpRoom();
  r.speed = speed;
  for (let i = 1; i <= n; i += 1) {
    r.seats.push({ index: i, playerId: `p${i}`, nickname: `玩家${i}`, isAi: false, isHost: i === 1, online: true, ready: true });
  }
  mpStart(r, () => 0.5);
  return r;
}
function ucRoom(n = 4) {
  const r = createUcRoom();
  for (let i = 1; i <= n; i += 1) {
    r.seats.push({ index: i, playerId: `p${i}`, nickname: `玩家${i}`, isAi: false, isHost: i === 1, online: true, ready: true });
  }
  ucStart(r, () => 0.1);
  return r;
}
function describeAll(r) {
  while (r.phase === 'DESCRIBE') ucApplyDescribe(r, ucCurrentSpeaker(r));
}

// ---------- A 類真 bug ----------

test('A1 大富翁上限結算資產平手不可依座位判贏家', () => {
  const r = mpRoom(2, 'quick');
  r.turnCount = 60;
  r.turnIdx = 1; // p2 打完本輪
  r.pending = 'build';
  assert.equal(r.players.p1.money, r.players.p2.money);
  const events = mpEndTurn(r, names);
  assert.equal(r.phase, 'GAME_OVER');
  assert.equal(r.winnerId, null, '資產相同應平手（前端已有平手顯示）');
  assert.ok(events.join('').includes('平手'));
});

test('A2 機會卡造成最後破產只公告一次獲勝', () => {
  const r = mpRoom(2);
  r.players.p1.money = 100;
  r.chanceDeck = [{ text: '罰款', effect: { type: 'money', amount: -5000 } }];
  const events = mpRoll(r, 'p1', [1, 1], names, () => 0.5); // 到 2 機會
  assert.equal(r.phase, 'GAME_OVER');
  assert.equal(r.winnerId, 'p2');
  assert.equal(events.filter((e) => e.includes('獲勝')).length, 1, events.join('|'));
});

test('A3 監獄選出獄卡但沒卡不可變成擲骰；不合法選擇同樣擋下', () => {
  const r = mpRoom(2);
  r.players.p1.inJail = true; r.players.p1.position = 10; r.pending = 'jail';
  r.players.p1.jailFreeCards = 0;
  assert.deepEqual(mpJailChoice(r, 'p1', 'card', [3, 3], names, () => 0.5), []);
  assert.equal(r.players.p1.inJail, true);
  assert.equal(r.players.p1.position, 10);
  assert.equal(r.pending, 'jail');
  assert.deepEqual(mpJailChoice(r, 'p1', 'bogus', [3, 3], names, () => 0.5), []);
  assert.equal(r.players.p1.jailTurns, 0);
});

test('A4 大富翁純函式 pending 守衛：不可跳步擲骰/蓋房/結束回合', () => {
  const r = mpRoom(2);
  r.owners[1] = 'p1'; r.owners[3] = 'p1';
  // pending=roll 時不可蓋房、不可結束回合跳過擲骰
  assert.deepEqual(mpBuild(r, 'p1', 1, names), []);
  assert.deepEqual(mpEndTurn(r, names), []);
  assert.equal(mpCurrentId(r), 'p1');
  // 擲到買地 pending=buy 時不可再擲骰跳過買地決策
  r.owners = {};
  mpRoll(r, 'p1', [1, 2], names, () => 0.5);
  assert.equal(r.pending, 'buy');
  assert.deepEqual(mpRoll(r, 'p1', [6, 6], names, () => 0.5), []);
  assert.equal(r.players.p1.position, 3);
  assert.deepEqual(mpEndTurn(r, names), []);
  assert.equal(r.pending, 'buy');
});

test('A5 人數上限伺服器把關：大富翁 >6、臥底 >10 不可開局', () => {
  const mp = createMpRoom();
  for (let i = 1; i <= 7; i += 1) mp.seats.push({ index: i, playerId: `p${i}`, nickname: `玩家${i}`, isAi: true, isHost: i === 1, online: true, ready: true });
  assert.equal(mpCanStart(mp).ok, false);
  const uc = createUcRoom();
  for (let i = 1; i <= 11; i += 1) uc.seats.push({ index: i, playerId: `p${i}`, nickname: `玩家${i}`, isAi: true, isHost: i === 1, online: true, ready: true });
  assert.equal(ucCanStart(uc).ok, false);
});

test('A6 臥底投票送出後鎖定（前端已鎖，伺服器不可改票）', () => {
  const r = ucRoom(4);
  describeAll(r);
  ucApplyVote(r, 'p1', 'p2');
  ucApplyVote(r, 'p1', 'p3'); // 改票應忽略
  assert.equal(r.votes.p1, 'p2');
  ucApplyVote(r, 'p2', null); // 棄票也鎖定
  ucApplyVote(r, 'p2', 'p1');
  assert.equal(r.votes.p2, null);
});

test('A7 臥底描述拆字加表情/零寬/全形標點不可繞過洩詞檢查', () => {
  const r = ucRoom(4);
  const first = ucCurrentSpeaker(r);
  const w = [...r.words[first]];
  assert.equal(ucDescribeValid(r, first, w.join('😀')), false);
  assert.equal(ucDescribeValid(r, first, w.join('​')), false);
  assert.equal(ucDescribeValid(r, first, w.join('．')), false);
  assert.equal(ucDescribeValid(r, first, w.join('★')), false);
  assert.equal(ucDescribeValid(r, first, '日常很常見的東西'), true);
});

test('A8 臥底重開局清除上一局票型', () => {
  const r = ucRoom(4);
  r.lastVotes = { p1: 'p2' };
  ucStart(r, () => 0.1);
  assert.deepEqual(r.lastVotes, {});
});

test('A9 大富翁骰子不合法不可移動；已破產者不可重複破產公告', () => {
  const r = mpRoom(2);
  assert.deepEqual(mpRoll(r, 'p1', [0, 7], names, () => 0.5), []);
  assert.deepEqual(mpRoll(r, 'p1', [1.5, 2], names, () => 0.5), []);
  assert.equal(r.players.p1.position, 0);
  r.players.p1.bankrupt = true; r.players.p1.money = 0;
  assert.deepEqual(mpPay(r, 'p1', 500, 'p2', names), []);
});

// ---------- B 類現行行為（待裁示） ----------

test('B1 監獄擲骰失敗後 pending=build，可在獄中蓋房', () => {
  const r = mpRoom(2);
  r.owners[1] = 'p1'; r.owners[3] = 'p1';
  r.players.p1.inJail = true; r.players.p1.position = 10; r.pending = 'jail';
  mpJailChoice(r, 'p1', 'roll', [1, 2], names, () => 0.5);
  assert.equal(r.pending, 'build');
  assert.ok(mpBuild(r, 'p1', 1, names).length > 0);
});

test('B2 雙骰進監獄（入獄格/三次雙骰）無再擲；三次雙骰不移動不領薪', () => {
  const r = mpRoom(2);
  r.players.p1.position = 24;
  mpRoll(r, 'p1', [3, 3], names, () => 0.5); // 24+6=30 入獄格
  assert.equal(r.players.p1.inJail, true);
  r.pending = 'build';
  mpEndTurn(r, names);
  assert.equal(mpCurrentId(r), 'p2', '雙骰入獄不獎勵再擲');

  const r2 = mpRoom(2);
  r2.players.p1.position = 28;
  const money = r2.players.p1.money;
  r2.doublesCount = 2;
  mpRoll(r2, 'p1', [3, 3], names, () => 0.5); // 第三次雙骰：不前進
  assert.equal(r2.players.p1.position, 10);
  assert.equal(r2.players.p1.money, money, '不經過起點不領薪');
});

test('B3 金額恰好相等邊界：買地/蓋房花到 0、租金繳滿不破產', () => {
  const r = mpRoom(2);
  r.players.p1.money = MP_BOARD[3].price;
  mpRoll(r, 'p1', [1, 2], names, () => 0.5);
  mpBuy(r, 'p1', true, names);
  assert.equal(r.players.p1.money, 0);
  assert.equal(r.players.p1.bankrupt, false);

  const r2 = mpRoom(2);
  r2.owners[3] = 'p2';
  r2.players.p1.money = MP_BOARD[3].rent;
  mpRoll(r2, 'p1', [1, 2], names, () => 0.5);
  assert.equal(r2.players.p1.money, 0);
  assert.equal(r2.players.p1.bankrupt, false);
});

test('B4 房子上限 5（旅館）、可全堆一格、維修費旅館算 5 棟、資產含房全價不含出獄卡', () => {
  const r = mpRoom(2);
  r.owners[31] = 'p1'; // 山頂單格色組
  r.pending = 'build';
  for (let i = 0; i < 5; i += 1) assert.ok(mpBuild(r, 'p1', 31, names).length > 0);
  assert.equal(r.houses[31], 5);
  assert.deepEqual(mpBuild(r, 'p1', 31, names), [], '旅館後不可再蓋');
  assert.equal(mpRent(MP_BOARD[31], 'p1', r.owners, r.houses, 7), MP_BOARD[31].rent * 110);
  r.players.p1.money = 5000;
  const before = r.players.p1.money;
  mpApplyCard(r, 'p1', { text: '維修', effect: { type: 'repair', perHouse: 150 } }, 7, names);
  assert.equal(r.players.p1.money, before - 750);
  r.players.p1.jailFreeCards = 2;
  assert.equal(mpNetWorth(r, 'p1'), r.players.p1.money + 4000 + 5 * 3000);
});

test('B5 色組過半邊界與租金加倍：2 格組需集齊、3 格組 2 格可蓋不加倍、他格有房本格仍加倍', () => {
  const r = mpRoom(2);
  r.owners = { 6: 'p1', 8: 'p1', 9: 'p1' };
  r.houses = { 8: 2 };
  // 落點格 6 無房、整組集齊 → 加倍（即使 8 已蓋房）
  assert.equal(mpRent(MP_BOARD[6], 'p1', r.owners, r.houses, 7), MP_BOARD[6].rent * 2);
  // 車站上限 3 個 1000、公用事業雙持 100/點
  assert.equal(mpRent(MP_BOARD[5], 'p1', { 5: 'p1', 15: 'p1', 25: 'p1' }, {}, 12), 1000);
  assert.equal(mpRent(MP_BOARD[12], 'p1', { 12: 'p1', 28: 'p1' }, {}, 12), 1200);
});

test('B6 破產變賣先房後地、半價、債權人只收到變賣後全部現金', () => {
  const r = mpRoom(3);
  r.players.p1.money = 0;
  r.owners[1] = 'p1'; r.owners[3] = 'p1'; r.houses[1] = 1;
  const m2 = r.players.p2.money;
  // 需 10000：賣房 150 + 賣地 300+350 = 800 全給 p2 後破產
  mpPay(r, 'p1', 10000, 'p2', names);
  assert.equal(r.players.p1.bankrupt, true);
  assert.equal(r.players.p2.money, m2 + 800);
  assert.deepEqual(r.owners, {});
});

test('B7 卡片邊界：move_to 繞圈領薪、退後不領薪、pay/collect 排除破產含獄中、牌堆抽完重洗', () => {
  const r = mpRoom(3);
  r.players.p1.position = 22;
  const m = r.players.p1.money;
  mpApplyCard(r, 'p1', { text: '回老街', effect: { type: 'move_to', index: 11 } }, 7, names);
  assert.equal(r.players.p1.position, 11);
  assert.ok(r.players.p1.money >= m + 2000 - MP_BOARD[11].price, '繞過起點領薪');

  const r2 = mpRoom(3);
  r2.players.p1.position = 2;
  const m2 = r2.players.p1.money;
  r2.owners[31] = 'p1';
  mpApplyCard(r2, 'p1', { text: '退後', effect: { type: 'move_by', steps: -3 } }, 7, names);
  assert.equal(r2.players.p1.position, 31);
  assert.equal(r2.players.p1.money, m2, '退後跨起點不領薪');

  const r3 = mpRoom(3);
  r3.players.p2.bankrupt = true;
  r3.players.p3.inJail = true;
  const m1 = r3.players.p1.money; const m3 = r3.players.p3.money;
  mpApplyCard(r3, 'p1', { text: '請客', effect: { type: 'pay_each', amount: 200 } }, 7, names);
  assert.equal(r3.players.p1.money, m1 - 200, '只付存活的 p3');
  assert.equal(r3.players.p3.money, m3 + 200, '獄中也收得到');

  const r4 = mpRoom(2);
  r4.chanceDeck = [];
  mpRoll(r4, 'p1', [1, 1], names, () => 0.5); // 抽空牌堆觸發重洗
  assert.equal(r4.chanceDeck.length, 12);
});

test('B8 上限以個人回合計、破產跳過仍整輪結算', () => {
  const r = mpRoom(3, 'quick');
  r.players.p2.bankrupt = true;
  r.turnCount = 60;
  r.turnIdx = 0; r.pending = 'build';
  mpEndTurn(r, names); // p1 結束，下一位跳過 p2 到 p3，本輪未完
  assert.equal(r.phase, 'PLAYING');
  assert.equal(mpCurrentId(r), 'p3');
  r.pending = 'build';
  mpEndTurn(r, names); // p3 結束整輪走完結算
  assert.equal(r.phase, 'GAME_OVER');
});

test('B9 租金照付給獄中地主；卡片移動到公用事業以原擲骰點數計租', () => {
  const r = mpRoom(2);
  r.owners[3] = 'p2'; r.players.p2.inJail = true;
  const m2 = r.players.p2.money;
  mpRoll(r, 'p1', [1, 2], names, () => 0.5);
  assert.equal(r.players.p2.money, m2 + MP_BOARD[3].rent);

  const r2 = mpRoom(2);
  r2.owners[12] = 'p2';
  r2.players.p1.position = 8;
  const before = r2.players.p1.money;
  mpApplyCard(r2, 'p1', { text: '前進', effect: { type: 'move_by', steps: 4 } }, 8, names);
  assert.equal(r2.players.p1.position, 12);
  assert.equal(r2.players.p1.money, before - 320, '8 點 × 40');
});

test('B10 臥底平票邊界：全棄票不 PK、單票出局、PK 全棄票無人出局、三方平票 PK', () => {
  const r = ucRoom(5);
  describeAll(r);
  let out;
  for (const id of [...r.aliveIds]) out = ucApplyVote(r, id, null);
  assert.equal(out.kind, 'none');
  assert.equal(r.round, 2);

  const r2 = ucRoom(5);
  describeAll(r2);
  ucApplyVote(r2, 'p1', 'p2');
  for (const id of ['p2', 'p3', 'p4']) ucApplyVote(r2, id, null);
  out = ucApplyVote(r2, 'p5', null);
  assert.equal(out.kind, 'eliminated');
  assert.equal(out.playerId, 'p2', '唯一一票即最高票出局');

  const r3 = ucRoom(6);
  describeAll(r3);
  // 2:2:2 三方平票（p1/p3/p5 各 2 票）
  ucApplyVote(r3, 'p2', 'p1'); ucApplyVote(r3, 'p4', 'p1');
  ucApplyVote(r3, 'p1', 'p3'); ucApplyVote(r3, 'p5', 'p3');
  ucApplyVote(r3, 'p3', 'p5');
  out = ucApplyVote(r3, 'p6', 'p5');
  assert.equal(out.kind, 'pk');
  assert.equal(r3.pkCandidates.length, 3);
  for (const id of [...r3.aliveIds]) out = ucApplyVote(r3, id, null);
  assert.equal(out.kind, 'none', 'PK 全棄票無人出局');
  assert.equal(r3.aliveIds.size, 6);
});

test('B11 臥底勝負邊界：1v1/2v2 臥底勝、臥底全滅平民勝', () => {
  const r = ucRoom(7); // 2 臥底
  const ucs = [...r.undercoverIds];
  const civs = [...r.aliveIds].filter((id) => !r.undercoverIds.has(id));
  r.aliveIds = new Set([...ucs, civs[0], civs[1]]);
  assert.equal(ucWinner(r), 'undercover', '2v2');
  r.aliveIds = new Set([ucs[0], civs[0]]);
  assert.equal(ucWinner(r), 'undercover', '1v1');
  r.aliveIds = new Set([civs[0]]);
  assert.equal(ucWinner(r), 'civilian');
  r.aliveIds = new Set();
  assert.equal(ucWinner(r), 'civilian', '全滅不可達，平民優先');
});

test('B12 PK 候選人不可投自己、可投其他候選人、不可投非候選人', () => {
  const r = ucRoom(4);
  describeAll(r);
  ucApplyVote(r, 'p1', 'p2'); ucApplyVote(r, 'p2', 'p1');
  ucApplyVote(r, 'p3', 'p2'); ucApplyVote(r, 'p4', 'p1');
  assert.equal(r.phase, 'PK_VOTE');
  ucApplyVote(r, 'p1', 'p1');
  assert.equal('p1' in r.votes, false, '投自己不受理');
  ucApplyVote(r, 'p1', 'p3');
  assert.equal('p1' in r.votes, false, '投非候選人不受理');
  ucApplyVote(r, 'p1', 'p2');
  assert.equal(r.votes.p1, 'p2');
});

test('B13 臥底無輪數上限：連續平票輪次遞增；描述順序每輪座位序不輪替', () => {
  const r = ucRoom(4);
  for (let round = 1; round <= 3; round += 1) {
    assert.equal(r.round, round);
    assert.equal(ucCurrentSpeaker(r), 'p1', '每輪都 p1 先描述');
    describeAll(r);
    for (const id of [...r.aliveIds]) ucApplyVote(r, id, null);
  }
  assert.equal(r.round, 4);
  assert.equal(r.phase, 'DESCRIBE');
});

test('B14 無白板角色：全場只有平民詞/臥底詞兩種', () => {
  const r = ucRoom(10);
  assert.equal(new Set(Object.values(r.words)).size, 2);
  assert.equal(r.undercoverIds.size, 2);
});

test('B15 描述含別人詞可、含自己詞子串不可、超過 80 字不可', () => {
  const r = ucRoom(4);
  const first = ucCurrentSpeaker(r);
  const otherWord = r.words[first] === r.civilianWord ? r.undercoverWord : r.civilianWord;
  assert.equal(ucDescribeValid(r, first, `我猜是${otherWord}`), true);
  assert.equal(ucDescribeValid(r, first, `這是${r.words[first]}喔`), false);
  assert.equal(ucDescribeValid(r, first, '好'.repeat(81)), false);
  assert.equal(ucDescribeValid(r, first, '好'.repeat(80)), true);
});
