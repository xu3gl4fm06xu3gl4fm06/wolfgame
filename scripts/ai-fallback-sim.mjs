// 無金鑰備援品質模擬：三款遊戲全走 fallback（模型回 null），量化
// 發言重複率／引用證據率／立場一致性／投票合理性（大富翁看決策與資產結果）。
// 用法：npm run build:server && node scripts/ai-fallback-sim.mjs [局數倍率]
// 固定種子，改版前後可直接對照。只用本機 dist，不打任何外部 API。
process.env.GEMINI_API_KEY_1 = '';
process.env.GEMINI_API_KEY_2 = '';

import { createInitialState, cloneConfig, livingPlayers, nicknameOf, pushMessage } from '../dist/server/server/state.js';
import { DEFAULT_CONFIG, campOf } from '../dist/server/shared/constants.js';
import { transition, smallNightActors } from '../dist/server/server/game.js';
import { nightActors } from '../dist/server/server/roleHandlers.js';
import {
  aiDecide, setAiModelForTest, getAiUsageStats, resetAiUsageStats,
  publicAiRoster, resetAiMemory,
} from '../dist/server/server/ai.js';
import { GamesManager, setMiniAiDelayScale } from '../dist/server/server/games.js';
import { setGameAiModelForTest, gameAiFallbackCount } from '../dist/server/server/gameAi.js';
import { mpNetWorth } from '../dist/server/server/monopoly.js';
import { MP_BOARD } from '../dist/server/shared/monopolyBoard.js';
import crypto from 'node:crypto';

const SCALE = Math.max(1, Number(process.argv[2] ?? 1) || 1);

// ---- 固定種子 RNG（取代 Math.random，含引擎擲骰/發牌）----
function seedRng(seed) {
  let a = seed >>> 0;
  const next = () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  Math.random = next;
  // 發牌洗牌走 crypto.randomInt（正式環境不可預測）；模擬時接管成同一個種子流
  crypto.randomInt = (min, max) => {
    if (max === undefined) { max = min; min = 0; }
    return min + Math.floor(next() * (max - min));
  };
}
// 備援 log 只計數不洗版
let warnCount = 0;
const origWarn = console.warn;
console.warn = () => { warnCount += 1; };

setAiModelForTest(async () => null); // 狼人殺：無模型 → fallback
setGameAiModelForTest(async () => null); // 臥底/大富翁：無模型 → fallback
setMiniAiDelayScale(0);

const roster = publicAiRoster();
const idByIndex = (s, idx) => (idx == null ? null : s.seats.find((x) => x.index === idx)?.playerId ?? null);

// ================= 狼人殺（派對） =================
async function runPartyGame(g) {
  seedRng(1000 + g);
  resetAiMemory(); resetAiUsageStats();
  const s = createInitialState();
  const roles = ['werewolf', 'werewolf', 'werewolf', 'seer', 'witch', 'hunter', 'guard', 'knight', 'villager', 'villager'];
  // 洗牌角色分配，避免固定座位偏差
  for (let i = roles.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [roles[i], roles[j]] = [roles[j], roles[i]];
  }
  s.configDraft = cloneConfig({ ...DEFAULT_CONFIG, mode: 'standard', roles: roles.map((r) => ({ roleId: r, count: 1 })) });
  // 9 名 AI（persona 只有 9 個，不可重複 playerId）+ 1 名真人基準玩家
  for (let i = 0; i < 10; i += 1) {
    const seat = s.seats[i];
    if (i === 9) {
      seat.playerId = 'human1'; seat.nickname = '真人甲'; seat.isAi = false;
    } else {
      const p = roster[i];
      seat.playerId = `ai:${p.id}`; seat.nickname = p.displayName; seat.isAi = true;
    }
    seat.online = true; seat.ready = true; seat.presence = 'wolf';
  }
  s.seats[0].isHost = true;
  transition(s, { type: 'START_GAME' });
  const speeches = []; const votes = []; const lastWords = [];
  let steps = 0;
  while (s.phase !== 'GAME_OVER' && steps < 500) {
    steps += 1;
    const phase = s.phase;
    if (phase.startsWith('NIGHT_')) {
      for (const pid of nightActors(s)) {
        if (s.phase !== phase) break;
        const seat = s.seats.find((x) => x.playerId === pid);
        const d = pid === 'human1'
          ? { action: 'skip', targetSeat: null, targetSeats: null, source: 'human' }
          : await aiDecide(s, pid, 'night');
        if (s.phase !== phase) break;
        if (seat.role === 'cupid') {
          const ids = (d.targetSeats ?? []).map((n) => idByIndex(s, n)).filter(Boolean);
          if (ids.length >= 2) transition(s, { type: 'CUPID_LINK', actorId: pid, firstId: ids[0], secondId: ids[1] });
          s.nightSubmitted[pid] = true;
        } else if (seat.role === 'witch') {
          transition(s, { type: 'NIGHT_ACTION', actorId: pid, role: seat.role, targetId: d.action === 'skip' ? null : idByIndex(s, d.targetSeat), action: d.action });
        } else {
          transition(s, { type: 'NIGHT_ACTION', actorId: pid, role: seat.role, targetId: d.action === 'skip' ? null : idByIndex(s, d.targetSeat) });
        }
      }
      if (s.phase === phase) transition(s, { type: 'NIGHT_TIMEOUT' });
    } else if (phase === 'DAWN') transition(s, { type: 'DAWN_DONE' });
    else if (phase === 'SHERIFF_ELECTION') transition(s, { type: 'SHERIFF_DONE' });
    else if (phase === 'DAY_SPEECH' || phase === 'LAST_WORDS') {
      const who = s.currentSpeakerId;
      if (!who) { transition(s, { type: phase === 'LAST_WORDS' ? 'LAST_WORDS_NEXT' : 'SPEECH_NEXT' }); continue; }
      const seat = s.seats.find((x) => x.playerId === who);
      const humanTarget = livingPlayers(s).filter((x) => x.playerId !== 'human1')
        .sort((a, b) => a.index - b.index)[s.round % Math.max(1, livingPlayers(s).length - 1)];
      const d = who === 'human1'
        ? {
          speech: phase === 'LAST_WORDS' ? '我就說到這裡，你們看票型決定吧。'
            : `我先盯 ${humanTarget?.index ?? '?'} 號，他前面的說法我還沒完全信，${humanTarget?.index ?? '?'} 號你交代一下。`,
          intendedVoteSeat: humanTarget?.index ?? null, daySkill: null, source: 'human',
        }
        : await aiDecide(s, who, phase === 'LAST_WORDS' ? 'last_words' : 'speech');
      if (s.phase !== phase || s.currentSpeakerId !== who) continue;
      const rec = {
        game: g, round: s.round, speaker: who, seatIdx: seat.index, role: seat.role,
        camp: campOf(seat.role), text: d.speech ?? '', intendedSeat: d.intendedVoteSeat ?? null, isAi: who !== 'human1',
        source: d.source,
      };
      if (phase === 'LAST_WORDS') lastWords.push(rec); else speeches.push(rec);
      if (phase === 'DAY_SPEECH' && d.daySkill) {
        const targetId = idByIndex(s, d.daySkill.targetSeat);
        if (d.daySkill.type === 'GHOST_TALK' && targetId) {
          s.ghostUsed[who] = true; s.ghostPair = [who, targetId]; s.ghostChatOpen = true;
        } else if (d.daySkill.type === 'KNIGHT_DUEL' && targetId) { transition(s, { type: 'KNIGHT_DUEL', actorId: who, targetId }); continue; }
        else if (d.daySkill.type === 'WHITE_WOLF_EXPLODE') { transition(s, { type: 'WHITE_WOLF_EXPLODE', actorId: who, targetId }); continue; }
        else if (d.daySkill.type === 'ELDER_SILENCE' && targetId) transition(s, { type: 'ELDER_SILENCE', actorId: who, targetId });
      }
      if (s.phase === phase && s.currentSpeakerId === who) {
        pushMessage(s, { channel: 'public_speech', senderId: who, nickname: nicknameOf(s, who), text: d.speech || '我先聽大家說。', ts: 1700000000000 + (globalThis.__ts=(globalThis.__ts??0)+1) });
        transition(s, { type: phase === 'LAST_WORDS' ? 'LAST_WORDS_NEXT' : 'SPEECH_NEXT' });
      }
    } else if (phase === 'DAY_VOTE' || phase === 'EXILE_PK') {
      for (const seat of livingPlayers(s)) {
        if (s.phase !== phase) break;
        if (seat.playerId in s.votes) continue;
        const d = seat.playerId === 'human1'
          ? { voteSeat: livingPlayers(s).filter((x) => x.playerId !== 'human1'
              && (phase !== 'EXILE_PK' || s.pkCandidates.includes(x.playerId)))
              .sort((a, b) => a.index - b.index)[0]?.index ?? null, source: 'human' }
          : await aiDecide(s, seat.playerId, 'vote');
        if (s.phase !== phase) break;
        const targetId = idByIndex(s, d.voteSeat);
        const tSeat = targetId ? s.seats.find((x) => x.playerId === targetId) : null;
        votes.push({
          game: g, round: s.round, phase, voter: seat.playerId, role: seat.role, camp: campOf(seat.role),
          targetSeat: d.voteSeat ?? null, targetCamp: tSeat ? campOf(tSeat.role) : null, source: d.source, isAi: seat.playerId !== 'human1',
          aliveSeats: livingPlayers(s).map((x) => x.index), pk: [...s.pkCandidates],
        });
        transition(s, { type: phase === 'EXILE_PK' ? 'PK_VOTE' : 'VOTE', voterId: seat.playerId, targetId });
      }
      if (s.phase === phase) transition(s, { type: phase === 'EXILE_PK' ? 'PK_TIMEOUT' : 'VOTE_TIMEOUT' });
    } else if (phase === 'HUNTER_SHOOT') {
      const shooter = s.hunterPending;
      const d = shooter === 'human1'
        ? { targetSeat: livingPlayers(s).find((x) => x.playerId !== 'human1')?.index ?? null }
        : await aiDecide(s, shooter, 'hunter');
      transition(s, { type: 'HUNTER_SHOOT', shooterId: shooter, targetId: idByIndex(s, d.targetSeat) });
    } else if (phase === 'CHECK_WIN') transition(s, { type: 'CHECK_WIN_DONE' });
    else break;
  }
  return { speeches, votes, lastWords, winner: s.winner, rounds: s.round, finished: s.phase === 'GAME_OVER', stats: getAiUsageStats() };
}

// ================= 狼人殺（輕量） =================
async function runSmallGame(g) {
  seedRng(5000 + g);
  resetAiMemory(); resetAiUsageStats();
  const s = createInitialState();
  s.configDraft = cloneConfig({ ...DEFAULT_CONFIG, mode: 'small', smallDiscussSeconds: 180 });
  for (let i = 0; i < 6; i += 1) {
    const seat = s.seats[i];
    const p = roster[i % roster.length];
    seat.playerId = `ai:${p.id}`; seat.nickname = p.displayName; seat.isAi = true;
    seat.online = true; seat.ready = true; seat.presence = 'wolf';
  }
  s.seats[0].isHost = true;
  transition(s, { type: 'START_GAME' });
  let steps = 0;
  while (s.phase === 'SMALL_NIGHT' && steps < 20) {
    steps += 1;
    const actors = smallNightActors(s);
    if (actors.length === 0) { transition(s, { type: 'SMALL_NIGHT_TIMEOUT' }); continue; }
    for (const pid of actors) {
      if (s.phase !== 'SMALL_NIGHT' || !smallNightActors(s).includes(pid)) continue;
      const d = await aiDecide(s, pid, 'small_night');
      if (s.phase !== 'SMALL_NIGHT' || !smallNightActors(s).includes(pid)) continue;
      transition(s, {
        type: 'SMALL_NIGHT_ACTION', actorId: pid, action: d.action ?? 'skip',
        targetId: idByIndex(s, d.targetSeat) ?? undefined,
        targetIds: (d.targetSeats ?? []).map((n) => idByIndex(s, n)).filter(Boolean),
        centerIndex: d.centerIndex ?? undefined, centerIndexes: d.centerIndexes ?? undefined,
      });
    }
  }
  const speeches = []; const votes = [];
  if (s.phase === 'SMALL_DISCUSS') {
    for (let round = 0; round < 2; round += 1) {
      for (const seat of livingPlayers(s)) {
        const d = await aiDecide(s, seat.playerId, 'small_discuss');
        speeches.push({
          game: g, round, speaker: seat.playerId, seatIdx: seat.index,
          role: seat.role, camp: campOf(seat.role), text: d.speech ?? null, source: d.source,
        });
        if (d.speech) pushMessage(s, { channel: 'public_speech', senderId: seat.playerId, nickname: seat.nickname, text: d.speech, ts: 1700000000000 + (globalThis.__ts=(globalThis.__ts??0)+1) });
      }
    }
    transition(s, { type: 'SMALL_DISCUSS_END' });
  }
  for (const seat of livingPlayers(s)) {
    if (s.phase !== 'DAY_VOTE') break;
    const d = await aiDecide(s, seat.playerId, 'vote');
    const targetId = idByIndex(s, d.voteSeat);
    const tSeat = targetId ? s.seats.find((x) => x.playerId === targetId) : null;
    votes.push({
      game: g, voter: seat.playerId, role: seat.role, camp: campOf(seat.role),
      targetSeat: d.voteSeat ?? null, targetCamp: tSeat ? campOf(tSeat.role) : null, source: d.source,
    });
    transition(s, { type: 'VOTE', voterId: seat.playerId, targetId });
  }
  if (s.phase === 'DAY_VOTE') transition(s, { type: 'VOTE_TIMEOUT' });
  return { speeches, votes, winner: s.winner, finished: s.phase === 'GAME_OVER' };
}

// ================= 誰是臥底 / 大富翁（GamesManager） =================
function makeGames() {
  const socketIds = new Map();
  return new GamesManager({
    io: { to: () => ({ emit: () => {} }) },
    getSocketIds: () => socketIds,
    addSocketId: (pid, sid) => {
      if (!socketIds.has(pid)) socketIds.set(pid, new Set());
      socketIds.get(pid).add(sid);
    },
    wolfInGameSeated: () => false,
    releaseWolfSeat: () => {},
    broadcastWolf: () => {},
  });
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitFor(cond, label, timeoutMs = 30000) {
  const start = Date.now();
  while (!cond()) {
    if (Date.now() - start > timeoutMs) throw new Error(`timeout: ${label}`);
    await sleep(5);
  }
}

async function runUcGame(g) {
  seedRng(9000 + g);
  const games = makeGames();
  games.ucEnter('human1', '真人甲', 's1');
  games.ucReady('human1', true);
  games.ucFillAi('human1');
  games.ucStartGame('human1');
  const humanLines = ['我覺得它在生活裡蠻常見的', '應該不少人都接觸過它', '它跟日常習慣有點關係', '我先講到這裡，聽聽別人'];
  let hi = 0;
  const driver = setInterval(() => {
    const r = games.uc;
    if (r.phase === 'DESCRIBE' && r.describeQueue[0] === 'human1') {
      games.ucDescribe('human1', humanLines[hi++ % humanLines.length]);
    }
    if ((r.phase === 'VOTE' || r.phase === 'PK_VOTE') && r.aliveIds.has('human1') && !('human1' in r.votes)) {
      const targets = [...r.aliveIds].filter((id) => id !== 'human1'
        && (r.phase !== 'PK_VOTE' || r.pkCandidates.includes(id)));
      games.ucVote('human1', targets[Math.floor(Math.random() * targets.length)] ?? null);
    }
  }, 5);
  try {
    await waitFor(() => games.uc.phase === 'GAME_OVER', 'uc over');
  } finally { clearInterval(driver); }
  const room = games.uc;
  const nameToId = Object.fromEntries(room.seats.map((s) => [s.nickname, s.playerId]));
  const describes = room.messages
    .filter((m) => m.senderId && m.senderId.startsWith('ai:'))
    .map((m) => ({ game: g, speaker: m.senderId, text: m.text, isUc: room.undercoverIds.has(m.senderId) }));
  const votes = [];
  for (const m of room.messages) {
    if (!m.text.startsWith('本輪票型：')) continue;
    for (const pair of m.text.replace('本輪票型：', '').replace(/。$/, '').split('、')) {
      const [voterName, targetName] = pair.split('→');
      const voter = nameToId[voterName];
      if (!voter || !voter.startsWith('ai:')) continue;
      const target = targetName === '棄票' ? null : nameToId[targetName];
      votes.push({
        game: g, voter, voterUc: room.undercoverIds.has(voter),
        target: target ?? null, targetUc: target ? room.undercoverIds.has(target) : null,
      });
    }
  }
  return { describes, votes, winner: room.winner, rounds: room.round, seats: room.seats.length };
}

async function runMpGame(g) {
  seedRng(13000 + g);
  const games = makeGames();
  games.mpEnter('human1', '真人甲', 's1');
  games.mpSetSpeed('human1', 'quick');
  games.mpReady('human1', true);
  games.mpFillAi('human1');
  games.mpStartGame('human1');
  // 真人基準策略＝舊備援規則（現金 > 售價*1.6 才買、不蓋房、監獄付錢）
  const driver = setInterval(() => {
    const r = games.mp;
    if (r.phase !== 'PLAYING') return;
    const cur = r.order[r.turnIdx];
    if (cur !== 'human1') return;
    if (r.pending === 'roll') games.mpRollDice('human1');
    else if (r.pending === 'buy') {
      const tile = MP_BOARD[r.pendingTile ?? 0];
      games.mpBuyChoice('human1', (r.players.human1?.money ?? 0) > (tile.price ?? 0) * 1.6);
    } else if (r.pending === 'jail') games.mpJail('human1', (r.players.human1?.jailFreeCards ?? 0) > 0 ? 'card' : 'pay');
    else if (r.pending === 'build') games.mpEndTurn('human1');
  }, 5);
  try {
    await waitFor(() => games.mp.phase === 'GAME_OVER', 'mp over', 60000);
  } finally { clearInterval(driver); }
  const room = games.mp;
  const aiIds = room.seats.filter((s) => s.isAi).map((s) => s.playerId);
  const nameToId = Object.fromEntries(room.seats.map((s) => [s.nickname, s.playerId]));
  const decisions = { buy: 0, pass: 0, build: 0, jailPay: 0, jailCard: 0, jailRoll: 0 };
  for (const m of room.messages) {
    const buy = m.text.match(/^(.+?) 買下「/); const pass = m.text.match(/^(.+?) 不買「/);
    const build = m.text.match(/^(.+?) 在「.+」蓋了/);
    const isAiName = (n) => nameToId[n]?.startsWith('ai:');
    if (buy && isAiName(buy[1])) decisions.buy += 1;
    else if (pass && isAiName(pass[1])) decisions.pass += 1;
    else if (build && isAiName(build[1])) decisions.build += 1;
    else if (/付 500 元保釋出獄/.test(m.text) && isAiName(m.text.split(' ')[0])) decisions.jailPay += 1;
    else if (/用出獄卡出獄/.test(m.text) && isAiName(m.text.split(' ')[0])) decisions.jailCard += 1;
    else if (/在監獄擲出/.test(m.text) && isAiName(m.text.split(' ')[0])) decisions.jailRoll += 1;
  }
  return {
    decisions,
    aiNetWorth: aiIds.map((id) => mpNetWorth(room, id)),
    humanNetWorth: mpNetWorth(room, 'human1'),
    aiBankrupt: aiIds.filter((id) => room.players[id]?.bankrupt).length,
    aiCount: aiIds.length,
    winnerIsAi: room.winnerId?.startsWith('ai:') ?? false,
    turns: room.turnCount,
  };
}

// ================= 指標 =================
const norm = (t) => t.replace(/[\s，。！？、,.!?「」『』：:；;（）()～~]/g, '');
function skeleton(t) {
  return t
    .replace(/「[^」]*」/g, '「Q」')
    .replace(/\d+\s*號/g, 'N號')
    .replace(/\d+/g, '#')
    .replace(/[\s，。！？、,.!?：:；;（）()～~]/g, '');
}
function grams(t) {
  const n = norm(t); const out = new Set();
  for (let i = 0; i + 3 <= n.length; i += 1) out.add(n.slice(i, i + 3));
  return out;
}
function jaccard(a, b) {
  if (!a.size || !b.size) return 0;
  let inter = 0;
  for (const x of a) if (b.has(x)) inter += 1;
  return inter / (a.size + b.size - inter);
}
/** lines: [{game,text}] → 重複指標（同局內近重複 + 全域骨架重複） */
function repetition(lines) {
  const texts = lines.map((l) => l.text).filter(Boolean);
  const exactDup = texts.length ? 1 - new Set(texts).size / texts.length : 0;
  const skels = texts.map(skeleton);
  const skelDup = texts.length ? 1 - new Set(skels).size / texts.length : 0;
  // 同局近重複（3-gram Jaccard > 0.62，與程式 isRepeated 同門檻）
  const byGame = new Map();
  for (const l of lines) {
    if (!l.text) continue;
    if (!byGame.has(l.game)) byGame.set(l.game, []);
    byGame.get(l.game).push(l.text);
  }
  let near = 0; let total = 0;
  for (const arr of byGame.values()) {
    const gs = arr.map(grams);
    for (let i = 0; i < arr.length; i += 1) {
      total += 1;
      if (gs.some((g, j) => j !== i && jaccard(gs[i], g) > 0.62)) near += 1;
    }
  }
  const nearExamples = [];
  for (const arr of byGame.values()) {
    const gs = arr.map(grams);
    for (let i = 0; i < arr.length && nearExamples.length < 4; i += 1) {
      for (let j = i + 1; j < arr.length; j += 1) {
        if (jaccard(gs[i], gs[j]) > 0.62) { nearExamples.push([arr[i], arr[j]]); break; }
      }
    }
  }
  // 同局重複（玩家實際體驗）：同一局裡講過一模一樣／同骨架的比例
  let repeatInGame = 0; let skelRepeatInGame = 0; let inGameTotal = 0;
  for (const arr of byGame.values()) {
    const seen = new Set(); const seenSkel = new Set();
    for (const t of arr) {
      inGameTotal += 1;
      if (seen.has(t)) repeatInGame += 1;
      if (seenSkel.has(skeleton(t))) skelRepeatInGame += 1;
      seen.add(t); seenSkel.add(skeleton(t));
    }
  }
  return {
    nearExamples,
    repeatInGameRate: inGameTotal ? r3(repeatInGame / inGameTotal) : 0,
    skeletonRepeatInGameRate: inGameTotal ? r3(skelRepeatInGame / inGameTotal) : 0,
    n: texts.length,
    exactDupRate: r3(exactDup),
    skeletonDupRate: r3(skelDup),
    nearDupInGameRate: total ? r3(near / total) : 0,
    uniqueSkeletons: new Set(skels).size,
    avgLen: texts.length ? r1(texts.reduce((a, t) => a + t.length, 0) / texts.length) : 0,
  };
}
const r3 = (x) => Math.round(x * 1000) / 1000;
const r1 = (x) => Math.round(x * 10) / 10;
const rate = (num, den) => (den ? r3(num / den) : null);

function wolfMetrics(games) {
  const speeches = games.flatMap((g) => g.speeches).filter((s) => s.isAi !== false);
  const votes = games.flatMap((g) => g.votes).filter((v) => v.isAi !== false);
  const lastWords = games.flatMap((g) => g.lastWords ?? []).filter((s) => s.isAi !== false);
  const quote = speeches.filter((s) => /「[^」]{2,}」/.test(s.text)).length;
  const specific = speeches.filter((s) => /「[^」]{2,}」|票型|查驗|查到|對跳|改口|矛盾|昨晚|昨夜|出局|被.+指控|保過/.test(s.text)).length;
  const seatNamed = speeches.filter((s) => /\d+\s*號/.test(s.text)).length;
  // 立場一致：發言 intended vs 同輪實際投票
  let stanceN = 0; let stanceOk = 0;
  for (const g of games) {
    for (const s of g.speeches.filter((x) => x.isAi !== false)) {
      if (s.intendedSeat == null) continue;
      const v = g.votes.find((x) => x.voter === s.speaker && x.round === s.round && x.phase === 'DAY_VOTE');
      if (!v) continue;
      stanceN += 1;
      if (v.targetSeat === s.intendedSeat) stanceOk += 1;
    }
  }
  // 跨輪立場翻轉：同一人連續兩次發言 intended 不同
  let flipN = 0; let flips = 0;
  for (const g of games) {
    const bySpeaker = new Map();
    for (const s of g.speeches.filter((x) => x.isAi !== false)) {
      if (s.intendedSeat == null) continue;
      const prev = bySpeaker.get(s.speaker);
      if (prev != null) { flipN += 1; if (prev !== s.intendedSeat) flips += 1; }
      bySpeaker.set(s.speaker, s.intendedSeat);
    }
  }
  const goodVotes = votes.filter((v) => v.camp !== 'wolf' && v.targetSeat != null);
  const wolfVotes = votes.filter((v) => v.camp === 'wolf' && v.targetSeat != null);
  return {
    games: games.length,
    finished: games.filter((g) => g.finished).length,
    winners: games.reduce((a, g) => { a[g.winner ?? 'none'] = (a[g.winner ?? 'none'] ?? 0) + 1; return a; }, {}),
    speech: repetition(speeches),
    evidenceQuoteRate: rate(quote, speeches.length),
    evidenceSpecificRate: rate(specific, speeches.length),
    seatNamedRate: rate(seatNamed, speeches.length),
    stanceIntendedVsVote: { n: stanceN, rate: rate(stanceOk, stanceN) },
    stanceFlipRate: { n: flipN, rate: rate(flips, flipN) },
    votes: {
      n: votes.length,
      abstainRate: rate(votes.filter((v) => v.targetSeat == null).length, votes.length),
      goodToWolfRate: rate(goodVotes.filter((v) => v.targetCamp === 'wolf').length, goodVotes.length),
      wolfToGoodRate: rate(wolfVotes.filter((v) => v.targetCamp !== 'wolf').length, wolfVotes.length),
      wolfToTeammateRate: rate(wolfVotes.filter((v) => v.targetCamp === 'wolf').length, wolfVotes.length),
    },
    lastWords: repetition(lastWords),
    lastWordsVoteTalkRate: rate(lastWords.filter((s) => /我(這輪)?投|票放|我票/.test(s.text)).length, lastWords.length),
    sample: speeches.slice(0, 6).map((s) => s.text),
    perGame: games.map((g) => ({
      rounds: g.rounds, speeches: g.speeches.length, votes: g.votes.length,
      abstain: g.votes.filter((v) => v.targetSeat == null).length, winner: g.winner,
    })),
  };
}

function smallMetrics(games) {
  const speeches = games.flatMap((g) => g.speeches);
  const spoken = speeches.filter((s) => s.text);
  const votes = games.flatMap((g) => g.votes);
  const goodVotes = votes.filter((v) => v.camp !== 'wolf' && v.targetSeat != null);
  const wolfVotes = votes.filter((v) => v.camp === 'wolf' && v.targetSeat != null);
  return {
    games: games.length,
    finished: games.filter((g) => g.finished).length,
    discussTurns: speeches.length,
    silentRate: rate(speeches.length - spoken.length, speeches.length),
    speech: repetition(spoken),
    evidenceQuoteRate: rate(spoken.filter((s) => /「[^」]{2,}」/.test(s.text)).length, spoken.length),
    votes: {
      n: votes.length,
      abstainRate: rate(votes.filter((v) => v.targetSeat == null).length, votes.length),
      goodToWolfRate: rate(goodVotes.filter((v) => v.targetCamp === 'wolf').length, goodVotes.length),
      wolfToGoodRate: rate(wolfVotes.filter((v) => v.targetCamp !== 'wolf').length, wolfVotes.length),
    },
    sample: spoken.slice(0, 6).map((s) => s.text),
  };
}

function ucMetrics(games) {
  const describes = games.flatMap((g) => g.describes);
  const votes = games.flatMap((g) => g.votes);
  const civVotes = votes.filter((v) => !v.voterUc && v.target);
  const ucVotes = votes.filter((v) => v.voterUc && v.target);
  return {
    games: games.length,
    winners: games.reduce((a, g) => { a[g.winner ?? 'none'] = (a[g.winner ?? 'none'] ?? 0) + 1; return a; }, {}),
    describe: repetition(describes),
    votes: {
      n: votes.length,
      abstainRate: rate(votes.filter((v) => !v.target).length, votes.length),
      civilianToUndercoverRate: rate(civVotes.filter((v) => v.targetUc).length, civVotes.length),
      undercoverToCivilianRate: rate(ucVotes.filter((v) => !v.targetUc).length, ucVotes.length),
      undercoverToTeammateRate: rate(ucVotes.filter((v) => v.targetUc).length, ucVotes.length),
    },
    sample: describes.slice(0, 8).map((d) => d.text),
  };
}

function mpMetrics(games) {
  const dec = games.reduce((a, g) => {
    for (const k of Object.keys(a)) a[k] += g.decisions[k];
    return a;
  }, { buy: 0, pass: 0, build: 0, jailPay: 0, jailCard: 0, jailRoll: 0 });
  const aiWorth = games.flatMap((g) => g.aiNetWorth);
  const humanWorth = games.map((g) => g.humanNetWorth);
  const avg = (arr) => (arr.length ? Math.round(arr.reduce((a, x) => a + x, 0) / arr.length) : 0);
  return {
    games: games.length,
    decisions: dec,
    buyRateWhenOffered: rate(dec.buy, dec.buy + dec.pass),
    buildsPerGame: r1(dec.build / games.length),
    aiAvgNetWorth: avg(aiWorth),
    aiMedianNetWorth: aiWorth.length ? [...aiWorth].sort((a, b) => a - b)[Math.floor(aiWorth.length / 2)] : 0,
    humanBaselineAvgNetWorth: avg(humanWorth),
    aiBankruptRate: rate(games.reduce((a, g) => a + g.aiBankrupt, 0), games.reduce((a, g) => a + g.aiCount, 0)),
    aiWinnerShare: rate(games.filter((g) => g.winnerIsAi).length, games.length),
  };
}

// ================= 主流程 =================
const party = [];
for (let g = 0; g < 12 * SCALE; g += 1) party.push(await runPartyGame(g));
const small = [];
for (let g = 0; g < 12 * SCALE; g += 1) small.push(await runSmallGame(g));
const uc = [];
for (let g = 0; g < 12 * SCALE; g += 1) uc.push(await runUcGame(g));
const mp = [];
for (let g = 0; g < 8 * SCALE; g += 1) mp.push(await runMpGame(g));

console.warn = origWarn;
console.log(JSON.stringify({
  scale: SCALE,
  fallbackWarnLogs: warnCount,
  gameAiFallbackCount: gameAiFallbackCount(),
  wolfParty: wolfMetrics(party),
  wolfSmall: smallMetrics(small),
  undercover: ucMetrics(uc),
  monopoly: mpMetrics(mp),
}, null, 2));
