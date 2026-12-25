// 無金鑰備援品質鎖定（2026-12-26 AA 輪）：
// 舊備援模擬量到：臥底描述重複率 99%＋投票 100% 棄票、大富翁整局蓋房 0 次、
// 輕量討論 100% 沉默、狼人殺遺言 60% 還在講投票、立場跨輪翻轉 88%。
// 這裡鎖住修好後的行為，量化對照見 scripts/ai-fallback-sim.mjs。
process.env.GEMINI_API_KEY_1 = '';
process.env.GEMINI_API_KEY_2 = '';

import test from 'node:test';
import assert from 'node:assert/strict';
import { createInitialState, cloneConfig } from '../dist/server/server/state.js';
import { DEFAULT_CONFIG } from '../dist/server/shared/constants.js';
import {
  aiDecide, aiSpeakText, setAiModelForTest, resetAiMemory,
} from '../dist/server/server/ai.js';
import {
  ucFallbackDescribe, ucFallbackVote, mpFallbackBuy, mpFallbackBuild, mpFallbackJail,
  UC_WORD_CATEGORY,
} from '../dist/server/server/miniFallback.js';
import { UC_WORD_PAIRS } from '../dist/server/server/undercoverWords.js';
import { createMpRoom } from '../dist/server/server/monopoly.js';
import { GamesManager, setMiniAiDelayScale } from '../dist/server/server/games.js';
import { setGameAiModelForTest } from '../dist/server/server/gameAi.js';

const ME = 'ai:midoriya_izuku';

function wolfState(roles, { mode = 'standard', round = 2, phase = 'DAY_SPEECH' } = {}) {
  resetAiMemory();
  const s = createInitialState();
  s.config = cloneConfig({ ...DEFAULT_CONFIG, mode, roles: roles.map((r) => ({ roleId: r, count: 1 })) });
  s.configDraft = cloneConfig(s.config);
  s.started = true;
  s.round = round;
  s.phase = phase;
  roles.forEach((r, i) => {
    s.seats[i].playerId = i === 0 ? ME : `p${i + 1}`;
    s.seats[i].nickname = i === 0 ? '綠谷出久' : `玩家${i + 1}`;
    s.seats[i].role = r;
    s.seats[i].alive = true;
    s.seats[i].ready = true;
  });
  return s;
}
function say(s, sender, nick, text, ts = 1) {
  s.messages.push({ channel: 'public_speech', senderId: sender, nickname: nick, text, ts });
}

// ---------- 誰是臥底描述 ----------
test('FQ-1 臥底詞庫每詞都有類別，備援描述不含自己的詞', () => {
  for (const [a, b] of UC_WORD_PAIRS) {
    assert.ok(UC_WORD_CATEGORY[a], `缺類別：${a}`);
    assert.ok(UC_WORD_CATEGORY[b], `缺類別：${b}`);
    for (const word of [a, b]) {
      const line = ucFallbackDescribe({
        word, isUndercover: false, round: 1, seatIndex: 1, playerId: 'ai:x',
        priorDescriptions: [], ownCount: 0,
      });
      assert.equal(line.includes(word), false, `描述不得含詞：${word} -> ${line}`);
      assert.ok(line.length >= 6, `描述要有內容：${line}`);
    }
  }
});

test('FQ-2 同局 10 人同類別描述幾乎不重複（舊版只有 5 句輪流撞）', () => {
  const prior = [];
  const lines = [];
  for (let i = 0; i < 10; i += 1) {
    const line = ucFallbackDescribe({
      word: '珍珠奶茶', isUndercover: i === 9, round: 1, seatIndex: i + 1,
      playerId: `ai:p${i}`, priorDescriptions: prior, ownCount: 0,
    });
    lines.push(line);
    prior.push(line);
  }
  assert.ok(new Set(lines).size >= 9, `10 人描述應幾乎全不同：${lines.join('／')}`);
});

test('FQ-3 臥底備援投票：描述類別對不上的人優先被投', () => {
  const fb = ucFallbackVote({
    voterId: 'me', ownWord: '珍珠奶茶', isUndercover: false, round: 1,
    targets: ['a', 'b', 'c'],
    descriptions: {
      me: '入口的東西，味道是重點。',
      a: '肚子餓的時候會想到它。',
      b: '會動的活物，有自己的習性。',
      c: '夜市或店裡都看得到它。',
    },
    revealed: {}, lastVotes: {}, notes: '',
    seatIndexOf: { me: 1, a: 2, b: 3, c: 4 },
  });
  assert.equal(fb.targetId, 'b', `應投類別對不上的 b：${JSON.stringify(fb)}`);
});

test('FQ-4 臥底備援投票：延續上一輪懷疑，不亂換人', () => {
  const base = {
    voterId: 'me', ownWord: '珍珠奶茶', isUndercover: false, round: 2,
    targets: ['a', 'b'],
    descriptions: {
      me: '入口的東西，味道是重點。',
      a: '肚子餓的時候會想到它。',
      b: '夜市或店裡都看得到它。',
    },
    revealed: {}, lastVotes: {},
    seatIndexOf: { me: 1, a: 2, b: 3 },
  };
  const fb = ucFallbackVote({ ...base, notes: '備援懷疑：3號（描述太模糊）' });
  assert.equal(fb.targetId, 'b', `應延續懷疑 3 號 b：${JSON.stringify(fb)}`);
});

test('FQ-5 無模型時臥底 AI 真的投票（舊版 100% 棄票 bug）', async () => {
  setMiniAiDelayScale(0);
  setGameAiModelForTest(async () => null);
  const socketIds = new Map();
  const games = new GamesManager({
    io: { to: () => ({ emit: () => {} }) },
    getSocketIds: () => socketIds,
    addSocketId: (pid, sid) => {
      if (!socketIds.has(pid)) socketIds.set(pid, new Set());
      socketIds.get(pid).add(sid);
    },
    wolfInGameSeated: () => false, releaseWolfSeat: () => {}, broadcastWolf: () => {},
  });
  games.ucEnter('human1', '真人甲', 's1');
  games.ucReady('human1', true);
  games.ucFillAi('human1');
  games.ucStartGame('human1');
  const driver = setInterval(() => {
    const r = games.uc;
    if (r.phase === 'DESCRIBE' && r.describeQueue[0] === 'human1') {
      games.ucDescribe('human1', '生活裡蠻常見的東西');
    }
    if ((r.phase === 'VOTE' || r.phase === 'PK_VOTE') && r.aliveIds.has('human1') && !('human1' in r.votes)) {
      const t = [...r.aliveIds].find((id) => id !== 'human1'
        && (r.phase !== 'PK_VOTE' || r.pkCandidates.includes(id)));
      games.ucVote('human1', t ?? null);
    }
  }, 5);
  try {
    const start = Date.now();
    while (games.uc.phase !== 'GAME_OVER') {
      if (Date.now() - start > 20000) throw new Error('臥底模擬逾時');
      await new Promise((r) => setTimeout(r, 10));
    }
  } finally { clearInterval(driver); }
  const voteLines = games.uc.messages.filter((m) => m.text.startsWith('本輪票型：'));
  assert.ok(voteLines.length > 0, '應有票型公告');
  const aiAbstains = voteLines.flatMap((m) => m.text.split('、'))
    .filter((p) => p.includes('→棄票') && !p.includes('真人甲'));
  assert.equal(aiAbstains.length, 0, `AI 不得全棄票：${voteLines.map((m) => m.text).join(' | ')}`);
  const describes = games.uc.messages.filter((m) => m.senderId?.startsWith('ai:')).map((m) => m.text);
  assert.ok(new Set(describes).size >= Math.min(12, describes.length),
    `描述應多樣：${describes.length} 則、${new Set(describes).size} 種`);
  setGameAiModelForTest(null);
});

// ---------- 大富翁 ----------
function mpRoom({ money = 8000, pendingTile = null, owners = {}, houses = {}, turnCount = 10, speed = 'quick' } = {}) {
  const room = createMpRoom();
  room.phase = 'PLAYING';
  room.speed = speed;
  room.turnCount = turnCount;
  room.pendingTile = pendingTile;
  room.owners = owners;
  room.houses = houses;
  room.players = {
    me: { playerId: 'me', money, position: 10, inJail: true, jailTurns: 0, jailFreeCards: 0, bankrupt: false },
    opp: { playerId: 'opp', money: 8000, position: 0, inJail: false, jailTurns: 0, jailFreeCards: 0, bankrupt: false },
  };
  room.order = ['me', 'opp'];
  return room;
}

test('FQ-6 大富翁備援買地：集齊色組即使現金緊也買，被卡住的色組保守', () => {
  // 茶園 1、3 兩格：已持有 1，踩到 3 集齊，現金 1600（舊版 1600 > 700*1.6 才買，邊界）
  const complete = mpRoom({ money: 1600, pendingTile: 3, owners: { 1: 'me' } });
  assert.equal(mpFallbackBuy(complete, 'me'), true, '集齊色組應買');
  // 港灣 6 已被對手持有，自己踩 8、現金 2000：色組被卡，保守不買
  const blocked = mpRoom({ money: 2000, pendingTile: 8, owners: { 6: 'opp' } });
  assert.equal(mpFallbackBuy(blocked, 'me'), false, '被卡色組現金緊應不買');
  // 現金充足買第二個車站
  const station = mpRoom({ money: 5000, pendingTile: 15, owners: { 5: 'me' } });
  assert.equal(mpFallbackBuy(station, 'me'), true, '第二車站應買');
  // 快結算：現金轉資產等值，剩 800 也買 700 的地
  const late = mpRoom({ money: 800, pendingTile: 3, owners: {}, turnCount: 55 });
  assert.equal(mpFallbackBuy(late, 'me'), true, '快結算應買');
});

test('FQ-7 大富翁備援蓋房：選租金回收率最高、留流動性（舊版選最便宜且常不蓋）', () => {
  // 學區 16/18/19 已持有過半；16 蓋房費 900、租金 180->900；19 蓋房費 1000、租金 200->1000
  const room = mpRoom({ money: 6000, owners: { 16: 'me', 18: 'me', 19: 'me' } });
  const tile = mpFallbackBuild(room, 'me', [16, 18, 19]);
  assert.ok(tile !== null, '現金充足應蓋房');
  // 現金只剩 1500：保留流動性不蓋
  const poor = mpRoom({ money: 1500, owners: { 16: 'me', 18: 'me', 19: 'me' } });
  assert.equal(mpFallbackBuild(poor, 'me', [16, 18, 19]), null, '現金緊不蓋房');
});

test('FQ-8 大富翁備援監獄：有卡用卡、前方高租金蹲著、現金足保釋', () => {
  const card = mpRoom({ money: 1000 });
  card.players.me.jailFreeCards = 1;
  assert.equal(mpFallbackJail(card, 'me'), 'card');
  const rich = mpRoom({ money: 6000 });
  assert.equal(mpFallbackJail(rich, 'me'), 'pay');
  // 前方 12 格有對手旅館高租金且現金不多：蹲著擲雙骰
  const danger = mpRoom({
    money: 3000,
    owners: { 16: 'opp', 18: 'opp', 19: 'opp' },
    houses: { 16: 5, 18: 5, 19: 5 },
  });
  assert.equal(mpFallbackJail(danger, 'me'), 'roll');
});

// ---------- 狼人殺 ----------
test('FQ-9 備援遺言不講投票、指認懷疑對象', async () => {
  setAiModelForTest(async () => null);
  const s = wolfState(['villager', 'werewolf', 'seer', 'witch', 'villager'], { phase: 'LAST_WORDS' });
  s.seats[0].alive = false;
  say(s, 'p2', '玩家2', '3 號很可疑，他一直不講話', 1);
  say(s, 'p4', '玩家4', '3 號的回應很心虛，我投 3 號', 2);
  const d = await aiDecide(s, ME, 'last_words');
  assert.equal(d.source, 'fallback');
  assert.ok(!/我(這輪)?投|票放|我票/.test(d.speech), `遺言不得講自己投票：${d.speech}`);
  assert.ok(/\d+\s*號/.test(d.speech), `遺言應指認對象：${d.speech}`);
  setAiModelForTest(null);
});

test('FQ-10 預言家備援遺言交代查驗結果', async () => {
  setAiModelForTest(async () => null);
  const s = wolfState(['seer', 'werewolf', 'villager', 'villager', 'villager'], { phase: 'LAST_WORDS' });
  s.seats[0].alive = false;
  s.seerHistory[ME] = [{ targetId: 'p2', camp: 'wolf' }, { targetId: 'p3', camp: 'good' }];
  const d = await aiDecide(s, ME, 'last_words');
  assert.ok(d.speech.includes('2 號') && d.speech.includes('狼'), `應交代查到的狼：${d.speech}`);
  setAiModelForTest(null);
});

test('FQ-11 輕量備援討論會表態，預言家查到狼直接指認並鎖定投票', async () => {
  setAiModelForTest(async () => null);
  const s = wolfState(['seer', 'werewolf', 'villager', 'robber', 'villager', 'villager'],
    { mode: 'small', phase: 'SMALL_DISCUSS', round: 1 });
  s.smallInitialRoles = { [ME]: 'seer', p2: 'werewolf', p3: 'villager', p4: 'robber', p5: 'villager', p6: 'villager' };
  s.smallNightInfo = { [ME]: ['你查看了 2 號 玩家2 的牌，是「狼人」。'] };
  const d = await aiDecide(s, ME, 'small_discuss');
  assert.equal(d.source, 'fallback');
  assert.ok(d.speech && d.speech.includes('2 號'), `應指認查到的狼：${d.speech}`);
  assert.equal(d.intendedVoteSeat, 2, '投票意向應鎖定查驗對象');
  setAiModelForTest(null);
});

test('FQ-12 備援發言跨輪立場延續：同一懷疑對象不每輪亂換', async () => {
  setAiModelForTest(async () => null);
  const s = wolfState(['villager', 'werewolf', 'seer', 'witch', 'villager', 'villager']);
  say(s, 'p3', '玩家3', '2 號的說法前後矛盾，很可疑', 1);
  say(s, 'p4', '玩家4', '2 號在帶風向，我投他', 2);
  const first = await aiSpeakText(s, ME);
  const firstTarget = [...first.matchAll(/(?:投|放)\s*(\d+)\s*號/g)].at(-1)?.[1];
  assert.equal(firstTarget, '2', `第一輪應盯 2 號：${first}`);
  // 下一輪沒有新硬證據，只是有人隨口提別人
  s.round = 3;
  say(s, 'p5', '玩家5', '5 號好像也有點怪', 3);
  const second = await aiSpeakText(s, ME);
  const secondTarget = [...second.matchAll(/(?:投|放)\s*(\d+)\s*號/g)].at(-1)?.[1];
  assert.equal(secondTarget, '2', `無新硬證據應延續立場：${second}`);
  setAiModelForTest(null);
});

test('FQ-13 不同 AI 備援發言骨架多樣（同局交替 12 句不重複）', async () => {
  setAiModelForTest(async () => null);
  const s = wolfState(['villager', 'werewolf', 'seer', 'witch', 'villager']);
  // 把其他座位換成不同 AI persona
  const personas = ['ai:bakugo_katsuki', 'ai:koro_sensei', 'ai:akabane_karma', 'ai:shiota_nagisa'];
  personas.forEach((pid, i) => { s.seats[i + 1].playerId = pid; });
  say(s, personas[0], '爆豪勝己', '3 號很可疑，他一直不講話', 1);
  const lines = [];
  const speakers = [ME, ...personas];
  for (let i = 0; i < 12; i += 1) {
    lines.push(await aiSpeakText(s, speakers[i % speakers.length]));
  }
  assert.equal(new Set(lines).size, lines.length, `不得重複：${lines.join('／')}`);
  setAiModelForTest(null);
});
