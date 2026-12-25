// 誰是臥底規則測試：臥底數、描述驗證、投票/PK/平票、勝負、詞不洩漏。
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createUcRoom, ucStart, ucApplyDescribe, ucApplyVote, ucCurrentSpeaker,
  ucDescribeValid, ucProject, ucUndercoverCount, ucWinner,
} from '../dist/server/server/undercover.js';
import { UC_WORD_PAIRS } from '../dist/server/server/undercoverWords.js';

function room(n) {
  const r = createUcRoom();
  for (let i = 1; i <= n; i += 1) {
    r.seats.push({ index: i, playerId: `p${i}`, nickname: `玩家${i}`, isAi: false, isHost: i === 1, online: true, ready: true });
  }
  return r;
}
function describeAll(r) {
  while (r.phase === 'DESCRIBE') ucApplyDescribe(r, ucCurrentSpeaker(r));
}

test('UC-1 詞庫 80 組、詞彙全庫不重複、無同義/子集壞詞對', () => {
  assert.equal(UC_WORD_PAIRS.length, 80);
  assert.equal(new Set(UC_WORD_PAIRS.map((p) => p.join('/'))).size, UC_WORD_PAIRS.length);
  const words = UC_WORD_PAIRS.flat();
  assert.equal(new Set(words).size, words.length, '同一個詞不可出現在多組');
  for (const [a, b] of UC_WORD_PAIRS) {
    assert.notEqual(a, b);
    assert.ok(!a.includes(b) && !b.includes(a), `${a}/${b} 不可互為子字串`);
  }
  // 2026-12-26 稽核換掉的同義/子集/只差大小詞對不可回來
  const banned = ['珍珠奶茶/波霸奶茶', '牛肉麵/牛肉湯麵', '滷肉飯/肉燥飯', '小籠包/湯包',
    '火鍋/麻辣鍋', '燒烤/串燒', '咖啡/拿鐵', '毛巾/浴巾', '考試/測驗'];
  for (const pair of UC_WORD_PAIRS) assert.ok(!banned.includes(pair.join('/')), pair.join('/'));
});

test('UC-2 臥底數：6 人 1 名、7 人 2 名；開局發詞正確', () => {
  assert.equal(ucUndercoverCount(4), 1);
  assert.equal(ucUndercoverCount(6), 1);
  assert.equal(ucUndercoverCount(7), 2);
  const r = room(7);
  ucStart(r, () => 0.1);
  assert.equal(r.undercoverIds.size, 2);
  for (const s of r.seats) {
    assert.equal(r.words[s.playerId], r.undercoverIds.has(s.playerId) ? r.undercoverWord : r.civilianWord);
  }
  assert.notEqual(r.civilianWord, r.undercoverWord);
});

test('UC-3 描述不可含自己的詞；輪流描述完進投票', () => {
  const r = room(4);
  ucStart(r, () => 0.1);
  const first = ucCurrentSpeaker(r);
  assert.equal(ucDescribeValid(r, first, `我的是${r.words[first]}`), false);
  assert.equal(ucDescribeValid(r, first, '日常很常見的東西'), true);
  // 拆字加空白/標點不可繞過洩詞檢查
  assert.equal(ucDescribeValid(r, first, [...r.words[first]].join(' ')), false);
  assert.equal(ucDescribeValid(r, first, [...r.words[first]].join('、')), false);
  describeAll(r);
  assert.equal(r.phase, 'VOTE');
});

test('UC-4 投出臥底公布身分，平民勝；詞只在結算公開', () => {
  const r = room(4);
  ucStart(r, () => 0.1);
  const uc = [...r.undercoverIds][0];
  const before = ucProject(r, 'p1');
  assert.equal(before.finalReveal, null);
  assert.equal(before.myWord, r.words.p1);
  describeAll(r);
  for (const id of [...r.aliveIds]) {
    ucApplyVote(r, id, id === uc ? [...r.aliveIds].find((x) => x !== uc) : uc);
  }
  assert.equal(r.phase, 'GAME_OVER');
  assert.equal(r.winner, 'civilian');
  assert.equal(r.revealed[uc], 'undercover');
  assert.ok(ucProject(r, 'p1').finalReveal);
});

test('UC-5 平票 PK 再投，仍平票無人出局進下一輪', () => {
  const r = room(4);
  ucStart(r, () => 0.1);
  describeAll(r);
  // 2:2 平票
  ucApplyVote(r, 'p1', 'p2'); ucApplyVote(r, 'p2', 'p1');
  ucApplyVote(r, 'p3', 'p2');
  const out = ucApplyVote(r, 'p4', 'p1');
  assert.equal(out.kind, 'pk');
  assert.equal(r.phase, 'PK_VOTE');
  ucApplyVote(r, 'p1', 'p2'); ucApplyVote(r, 'p2', 'p1');
  ucApplyVote(r, 'p3', 'p2');
  const out2 = ucApplyVote(r, 'p4', 'p1');
  assert.equal(out2.kind, 'none');
  assert.equal(r.aliveIds.size, 4);
  assert.equal(r.round, 2);
  assert.equal(r.phase, 'DESCRIBE');
});

test('UC-6 臥底存活數 >= 平民時臥底勝', () => {
  const r = room(4);
  ucStart(r, () => 0.1);
  const uc = [...r.undercoverIds][0];
  const civs = [...r.aliveIds].filter((id) => id !== uc);
  r.aliveIds.delete(civs[0]);
  r.aliveIds.delete(civs[1]);
  assert.equal(ucWinner(r), 'undercover');
});

test('UC-7 全棄票無人出局', () => {
  const r = room(5);
  ucStart(r, () => 0.1);
  describeAll(r);
  let out;
  for (const id of [...r.aliveIds]) out = ucApplyVote(r, id, null);
  assert.equal(out.kind, 'none');
  assert.equal(r.aliveIds.size, 5);
});
