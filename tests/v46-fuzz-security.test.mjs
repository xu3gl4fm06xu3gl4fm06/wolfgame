// V46：隨機模擬（fuzz）回歸 + 安全稽核修復回歸。
// 完整版模擬（狼 800 局/臥底 400/大富翁 300 ×3 seeds）見稽核報告；
// 這裡跑縮小版固定 seed，確保 CI 快速且可重現。
import test from 'node:test';
import assert from 'node:assert/strict';
import { createInitialState, projectStateFor } from '../dist/server/server/state.js';
import { transition } from '../dist/server/server/game.js';
import { nightActors } from '../dist/server/server/roleHandlers.js';
import { createUcRoom, ucStart, ucApplyDescribe, ucApplyVote, ucCurrentSpeaker, ucProject } from '../dist/server/server/undercover.js';
import { createMpRoom, mpStart, mpRoll, mpBuy, mpBuild, mpBuildableTiles, mpEndTurn, mpJailChoice, mpCurrentId, mpProject } from '../dist/server/server/monopoly.js';
import { sanitizeNickname, validateLoginBody, validatePayload } from '../dist/server/server/security.js';
import { DEFAULT_CONFIG, PRESET_QUICK_5, PRESET_STANDARD_9 } from '../dist/server/shared/constants.js';

let seed = 20261226;
const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
const ri = (n) => Math.floor(rnd() * n);
const pick = (a) => a[ri(a.length)];

function wolfGame(roles, small = false) {
  const n = roles.reduce((a, r) => a + r.count, 0);
  const s = createInitialState();
  for (let i = 0; i < n; i += 1) Object.assign(s.seats[i], { playerId: `p${i + 1}`, nickname: `玩家${i + 1}`, online: true, ready: true, isHost: i === 0 });
  s.configDraft = { ...structuredClone(DEFAULT_CONFIG), roles: structuredClone(roles), mode: small ? 'small' : 'standard', soulSwap: rnd() < 0.3 };
  transition(s, { type: 'START_GAME' });
  let steps = 0; let prevAlive = n;
  while (s.phase !== 'GAME_OVER' && steps < 3000) {
    steps += 1;
    const seated = s.seats.filter((x) => x.playerId);
    const alive = seated.filter((x) => x.alive === true);
    if (!small) assert.ok(alive.length <= prevAlive, '存活數不可增加');
    prevAlive = alive.length;
    if (steps % 17 === 0) {
      for (const x of seated) {
        const pub = projectStateFor(s, x.playerId);
        assert.equal(pub.revealedRoles, null, '結束前不得公開身分');
        for (const seat of pub.seats) if (seat.playerId !== x.playerId) assert.ok(!seat.role, '他人座位不得帶 role');
      }
    }
    const ph = s.phase;
    if (ph.startsWith('NIGHT_')) {
      let actors = [];
      try { actors = nightActors(s, ph) || []; } catch { actors = []; }
      if (!actors.length) actors = alive.map((x) => x.playerId);
      for (const pid of actors) {
        const seat = seated.find((x) => x.playerId === pid);
        if (!seat || seat.alive !== true || s.nightSubmitted[pid]) continue;
        const t = alive.filter((x) => x.playerId !== pid).map((x) => x.playerId);
        transition(s, { type: 'NIGHT_ACTION', actorId: pid, role: seat.role, targetId: t.length && rnd() < 0.85 ? pick(t) : null, action: seat.role === 'witch' ? pick(['save', 'poison', 'skip']) : undefined });
      }
      transition(s, { type: 'NIGHT_TIMEOUT' });
    } else if (ph === 'DAWN') transition(s, { type: 'DAWN_DONE' });
    else if (ph === 'SHERIFF_ELECTION') transition(s, { type: 'SHERIFF_DONE' });
    else if (ph === 'DAY_SPEECH') transition(s, { type: 'SPEECH_NEXT' });
    else if (ph === 'DAY_VOTE') {
      for (const x of alive) { const t = alive.filter((y) => y.playerId !== x.playerId); transition(s, { type: 'VOTE', voterId: x.playerId, targetId: t.length && rnd() < 0.9 ? pick(t).playerId : null }); }
      transition(s, { type: 'VOTE_TIMEOUT' });
    } else if (ph === 'EXILE_PK') {
      for (const x of alive) { const t = s.pkCandidates.filter((id) => id !== x.playerId); transition(s, { type: 'PK_VOTE', voterId: x.playerId, targetId: t.length && rnd() < 0.9 ? pick(t) : null }); }
      transition(s, { type: 'PK_TIMEOUT' });
    } else if (ph === 'LAST_WORDS') transition(s, { type: 'LAST_WORDS_NEXT' });
    else if (ph === 'HUNTER_SHOOT') {
      const t = alive.filter((y) => y.playerId !== s.hunterPending);
      transition(s, t.length && rnd() < 0.8 ? { type: 'HUNTER_SHOOT', shooterId: s.hunterPending, targetId: pick(t).playerId } : { type: 'HUNTER_TIMEOUT' });
    } else if (ph === 'CHECK_WIN') transition(s, { type: 'CHECK_WIN_DONE' });
    else if (ph === 'SMALL_NIGHT') {
      for (const x of seated) {
        const others = seated.filter((y) => y.playerId !== x.playerId).map((y) => y.playerId);
        transition(s, { type: 'SMALL_NIGHT_ACTION', actorId: x.playerId, action: pick(['wolf_peek_center', 'seer_peek_player', 'seer_peek_center', 'robber_swap', 'troublemaker_swap', 'skip']), targetId: others.length ? pick(others) : undefined, targetIds: others.slice(0, 2), centerIndex: ri(3), centerIndexes: [ri(3), ri(3)] });
      }
      transition(s, { type: 'SMALL_NIGHT_TIMEOUT' });
    } else if (ph === 'SMALL_DISCUSS') transition(s, { type: 'SMALL_DISCUSS_END' });
    else assert.fail(`未知 phase ${ph}`);
    assert.ok(s.round <= 60, '回合不可無限推進');
  }
  assert.equal(s.phase, 'GAME_OVER', `對局必須結束（停在 ${s.phase}）`);
  assert.ok(s.winner, '必須有勝負');
}

test('V46 fuzz：狼人殺隨機局（標準板+輕量）全部結束且不洩漏身分', () => {
  const boards = [PRESET_QUICK_5, PRESET_STANDARD_9, DEFAULT_CONFIG.roles,
    [['werewolf', 2], ['seer', 1], ['witch', 1], ['villager', 2]].map(([roleId, count]) => ({ roleId, count }))];
  for (let i = 0; i < 120; i += 1) wolfGame(pick(boards));
  for (let i = 0; i < 40; i += 1) wolfGame([{ roleId: 'villager', count: 3 + ri(4) }], true);
});

test('V46 fuzz：誰是臥底隨機局全部結束、詞不洩漏', () => {
  for (let g = 0; g < 80; g += 1) {
    const n = 4 + ri(7); const r = createUcRoom();
    for (let i = 1; i <= n; i += 1) r.seats.push({ index: i, playerId: `p${i}`, nickname: `玩家${i}`, isAi: false, isHost: i === 1, online: true, ready: true });
    ucStart(r, rnd);
    let steps = 0;
    while (r.phase !== 'GAME_OVER' && steps < 500) {
      steps += 1;
      for (const s of r.seats) {
        const pub = ucProject(r, s.playerId);
        assert.equal(pub.finalReveal, null);
        const other = r.undercoverIds.has(s.playerId) ? r.civilianWord : r.undercoverWord;
        if (!r.words[s.playerId].includes(other)) assert.ok(!JSON.stringify(pub).includes(other), '他人詞洩漏');
      }
      if (r.phase === 'DESCRIBE') ucApplyDescribe(r, ucCurrentSpeaker(r));
      else for (const id of [...r.aliveIds]) { const t = [...r.aliveIds].filter((x) => x !== id); ucApplyVote(r, id, rnd() < 0.9 ? pick(t) : null); if (r.phase === 'GAME_OVER') break; }
    }
    assert.equal(r.phase, 'GAME_OVER');
  }
});

test('V46 fuzz：大富翁隨機局全部結束、金錢/位置不變量成立', () => {
  for (let g = 0; g < 60; g += 1) {
    const n = 2 + ri(5); const r = createMpRoom(); r.speed = rnd() < 0.5 ? 'quick' : 'standard';
    const names = {};
    for (let i = 1; i <= n; i += 1) { r.seats.push({ index: i, playerId: `p${i}`, nickname: `玩家${i}`, isAi: false, isHost: i === 1, online: true, ready: true }); names[`p${i}`] = `玩家${i}`; }
    mpStart(r, rnd);
    let steps = 0;
    while (r.phase !== 'GAME_OVER' && steps < 5000) {
      steps += 1;
      const cur = mpCurrentId(r);
      assert.ok(cur, '必須有當前玩家');
      if (r.players[cur].bankrupt) assert.equal(r.pending, 'build', '破產者只能等結束回合');
      for (const p of Object.values(r.players)) {
        assert.ok(Number.isFinite(p.money) && p.position >= 0 && p.position <= 31);
        if (p.money < 0) assert.ok(p.bankrupt, '負錢必須破產');
      }
      for (const owner of Object.values(r.owners)) assert.ok(!r.players[owner].bankrupt, '破產者不得持有地產');
      assert.ok(!JSON.stringify(mpProject(r, cur)).includes('chanceDeck'), '牌堆不得洩漏');
      if (r.pending === 'roll') mpRoll(r, cur, [1 + ri(6), 1 + ri(6)], names, rnd);
      else if (r.pending === 'buy') mpBuy(r, cur, rnd() < 0.7, names);
      else if (r.pending === 'build') { const bt = mpBuildableTiles(r, cur); if (bt.length && rnd() < 0.6) mpBuild(r, cur, pick(bt), names); else mpEndTurn(r, names); }
      else if (r.pending === 'jail') mpJailChoice(r, cur, rnd() < 0.5 ? 'pay' : 'roll', [1 + ri(6), 1 + ri(6)], names, rnd);
      else assert.fail(`未知 pending ${r.pending}`);
    }
    assert.equal(r.phase, 'GAME_OVER');
    assert.ok(r.winnerId);
  }
});

test('V46 安全：偽造 role/phase/shooterId 在引擎層被忽略', () => {
  const s = createInitialState();
  for (let i = 0; i < 5; i += 1) Object.assign(s.seats[i], { playerId: `p${i + 1}`, nickname: `玩家${i + 1}`, online: true, ready: true, role: ['werewolf', 'seer', 'villager', 'villager', 'villager'][i], alive: true });
  s.started = true; s.phase = 'NIGHT_WOLF';
  transition(s, { type: 'NIGHT_ACTION', actorId: 'p3', role: 'werewolf', targetId: 'p2' }); // 村民冒充狼
  assert.equal(s.nightActions.wolfTarget, null);
  assert.ok(!s.nightSubmitted.p3, '偽造行動不得標記已提交');
  transition(s, { type: 'VOTE', voterId: 'p1', targetId: 'p2' }); // 夜間投票
  assert.deepEqual(s.votes, {});
  s.phase = 'HUNTER_SHOOT'; s.hunterPending = 'p1';
  transition(s, { type: 'HUNTER_SHOOT', shooterId: 'p2', targetId: 'p3' }); // 偽造開槍者
  assert.equal(s.hunterPending, 'p1');
  assert.equal(s.seats[2].alive, true);
});

test('V46 安全：大富翁非當前玩家動作在引擎層被忽略', () => {
  const r = createMpRoom();
  for (let i = 1; i <= 3; i += 1) r.seats.push({ index: i, playerId: `p${i}`, nickname: `玩家${i}`, isAi: false, isHost: i === 1, online: true, ready: true });
  mpStart(r, () => 0.5);
  const names = { p1: '玩家1', p2: '玩家2', p3: '玩家3' };
  assert.deepEqual(mpRoll(r, 'p2', [6, 6], names), []);
  assert.equal(r.players.p2.position, 0);
  mpRoll(r, 'p1', [1, 2], names, () => 0.5);
  if (r.pending === 'buy') {
    mpBuy(r, 'p2', true, names);
    assert.notEqual(r.owners[r.pendingTile ?? 3], 'p2', '非當前玩家不得買地');
  }
});

test('V46 安全：暱稱清理擋控制字元/bidi/空白，fill_ai 白名單有上限', () => {
  assert.equal(sanitizeNickname('  小明  '), '小明');
  assert.equal(sanitizeNickname('a\nb'), null);
  assert.equal(sanitizeNickname('a\u202Eb'), null);
  assert.equal(sanitizeNickname('   '), null);
  assert.equal(validateLoginBody({ password: 'x', nickname: 'a\r\n系統公告' }).ok, false);
  assert.equal(validatePayload('fill_ai', { personaIds: Array(50).fill('x') }).ok, false);
  assert.equal(validatePayload('fill_ai', { personaIds: ['a'] }).ok, true);
});
