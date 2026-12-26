// BX 人設一致性（2026-12-26）：三遊戲真模型 prompt / 備援語氣 / 備援權重共用
// aiPersonas 單一來源。舊版問題：備援權重 hash 亂數與人設相反、臥底備援描述
// 全員泛用開頭、狼遺言無語氣多人逐字相同、備援不寫 notes、大富翁永遠前 6 人。
process.env.GEMINI_API_KEY_1 = '';
process.env.GEMINI_API_KEY_2 = '';

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  AI_PERSONAS, PERSONA_FALLBACK_VOICE, personaFallbackVoice, personaRiskReserve,
  personaToneText, personaWeightsFor,
} from '../dist/server/server/aiPersonas.js';
import { createInitialState, cloneConfig } from '../dist/server/server/state.js';
import { DEFAULT_CONFIG } from '../dist/server/shared/constants.js';
import {
  aiDecide, buildAiContext, resetAiMemory, setAiModelForTest,
} from '../dist/server/server/ai.js';
import { gameAiDecideJson, setGameAiModelForTest } from '../dist/server/server/gameAi.js';
import { ucFallbackDescribe, mpFallbackBuy } from '../dist/server/server/miniFallback.js';
import { createMpRoom } from '../dist/server/server/monopoly.js';
import { GamesManager, setMiniAiDelayScale } from '../dist/server/server/games.js';

function wolfState(meId, nick, role = 'villager') {
  resetAiMemory();
  const s = createInitialState();
  const roles = ['villager', 'werewolf', 'seer', 'villager', 'villager', 'villager'];
  s.config = cloneConfig({ ...DEFAULT_CONFIG, roles: roles.map((r) => ({ roleId: r, count: 1 })) });
  s.configDraft = cloneConfig(s.config);
  s.started = true; s.round = 2; s.phase = 'DAY_SPEECH';
  roles.forEach((r, i) => {
    s.seats[i].playerId = i === 0 ? meId : `p${i + 1}`;
    s.seats[i].nickname = i === 0 ? nick : `玩家${i + 1}`;
    s.seats[i].role = i === 0 ? role : r;
    s.seats[i].alive = true; s.seats[i].ready = true;
  });
  s.speechQueue = [meId];
  s.messages.push(
    { channel: 'public_speech', senderId: 'p2', nickname: '玩家2', text: '我昨晚沒動，3號很可疑我投3號', ts: 1 },
    { channel: 'public_speech', senderId: 'p3', nickname: '玩家3', text: '我有聽到聲音，2號說法對不上', ts: 2 },
  );
  return s;
}
const hasOwnVoice = (p, line) => PERSONA_FALLBACK_VOICE[p.id].some((v) => line.startsWith(v));

test('BX-1 真模型人設段落共用：狼帶 sampleLines、小遊戲不帶、未知回 null', async () => {
  for (const p of AI_PERSONAS) {
    const wolf = personaToneText(p.id, true);
    assert.ok(p.traits.every((t) => wolf.includes(t)) && wolf.includes(p.speechStyle));
    assert.ok(p.sampleLines.every((t) => wolf.includes(t)), `${p.displayName} 狼 prompt 應帶語感範例`);
    const mini = personaToneText(p.id, false);
    assert.ok(p.traits.every((t) => mini.includes(t)) && mini.includes(p.speechStyle));
    assert.equal(p.sampleLines.some((t) => mini.includes(t)), false,
      `${p.displayName} 小遊戲不得帶狼人殺情境範例句`);
    assert.equal(wolf.includes(p.work) || mini.includes(p.work), false, '不得洩漏作品名');
    // 狼人殺實際組裝的 system 與 helper 一致
    const ctx = buildAiContext(wolfState(`ai:${p.id}`, p.displayName), `ai:${p.id}`, 'speech');
    assert.ok(ctx.system.includes(wolf), `${p.displayName} decisionSystem 應使用共用段落`);
  }
  assert.equal(personaToneText('nope', true), null);
  // 小遊戲實際 system：帶人設＋「個性不決定內容」護欄（比照狼人殺）
  let sys = '';
  setGameAiModelForTest(async (system) => { sys = system; return '{"buy":false,"notes":"n"}'; });
  await gameAiDecideJson('monopoly', 'ai:bakugo_katsuki', 'rules', 'sit');
  assert.ok(sys.includes(personaToneText('bakugo_katsuki', false)));
  assert.ok(sys.includes('不要因為個性做明顯不利於獲勝的決策'));
  setGameAiModelForTest(null);
});

test('BX-2 備援權重方向與人設一致，真人接管中性', () => {
  const w = (id) => personaWeightsFor(`ai:${id}`);
  assert.ok(w('bakugo_katsuki').aggression > w('koro_sensei').aggression);
  assert.ok(w('eren_yeager').aggression > w('shiota_nagisa').aggression);
  assert.ok(w('eren_yeager').aggression > w('agatsuma_zenitsu').aggression);
  assert.ok(w('akabane_karma').skepticism > w('agatsuma_zenitsu').skepticism);
  assert.ok(w('shiota_nagisa').skepticism > w('kamado_tanjiro').skepticism);
  assert.ok(w('kamado_tanjiro').trustClaim > w('bakugo_katsuki').trustClaim);
  assert.deepEqual(personaWeightsFor('human-session-id'),
    { skepticism: 1, aggression: 1, trustClaim: 1 }, '真人接管座位應中性');
  assert.equal(personaFallbackVoice('human-session-id', 0), '', '接管不得演別人的人設');
  assert.ok(personaRiskReserve('ai:bakugo_katsuki') < personaRiskReserve('ai:agatsuma_zenitsu'));
  assert.equal(personaRiskReserve('human-session-id'), 1);
});

test('BX-3 臥底備援描述帶自己的語氣開頭，不含詞', () => {
  for (const p of AI_PERSONAS) {
    const lines = Array.from({ length: 6 }, (_, k) => ucFallbackDescribe({
      word: '珍珠奶茶', isUndercover: false, round: 1 + k, seatIndex: 1,
      playerId: `ai:${p.id}`, priorDescriptions: [], ownCount: k,
    }));
    assert.ok(lines.filter((l) => hasOwnVoice(p, l)).length >= 2,
      `${p.displayName} 描述應常帶自己語氣：${lines.join('／')}`);
    assert.ok(lines.every((l) => !l.includes('珍珠奶茶')));
  }
});

test('BX-4 狼備援發言與遺言帶語氣，遺言不再多人逐字相同', async () => {
  setAiModelForTest(async () => null);
  const lastWords = [];
  for (const p of AI_PERSONAS) {
    // 語氣隔次帶（淡帶不演）：連講兩次至少一次是自己的語氣
    const s0 = wolfState(`ai:${p.id}`, p.displayName);
    const d1 = await aiDecide(s0, `ai:${p.id}`, 'speech');
    s0.round = 3;
    const d2 = await aiDecide(s0, `ai:${p.id}`, 'speech');
    assert.ok(hasOwnVoice(p, d1.speech) || hasOwnVoice(p, d2.speech),
      `${p.displayName} 連講兩次應至少一次帶語氣：${d1.speech}／${d2.speech}`);
    const s = wolfState(`ai:${p.id}`, p.displayName);
    s.phase = 'LAST_WORDS'; s.lastWordsQueue = [`ai:${p.id}`];
    const lw = await aiDecide(s, `ai:${p.id}`, 'last_words');
    assert.ok(hasOwnVoice(p, lw.speech), `${p.displayName} 遺言應帶語氣：${lw.speech}`);
    lastWords.push(lw.speech);
  }
  assert.equal(new Set(lastWords).size, 9, '9 人遺言應全不同');
  setAiModelForTest(null);
});

test('BX-5 備援立場寫回 notes，模型下一輪看得到且不丟舊筆記', async () => {
  const me = 'ai:bakugo_katsuki';
  const s = wolfState(me, '爆豪勝己', 'werewolf');
  setAiModelForTest(async () => JSON.stringify({
    speech: '我是預言家，查3號是狼，跟我投3號。', intendedVoteSeat: 3, notes: '悍跳預言家:假查3號狼',
  }));
  await aiDecide(s, me, 'speech');
  setAiModelForTest(async () => null);
  s.round = 3;
  await aiDecide(s, me, 'speech');
  let user = '';
  setAiModelForTest(async (_sys, u) => { user = u; return JSON.stringify({ speech: 'x', notes: 'n' }); });
  s.round = 4;
  await aiDecide(s, me, 'speech');
  assert.ok(user.includes('悍跳預言家:假查3號狼'), '舊筆記不得被備援洗掉');
  assert.ok(user.includes('備援發言：第3輪投3 號'), `備援立場應進 notes：${user.slice(-400)}`);
  setAiModelForTest(null);
});

test('BX-6 大富翁備援買地依風險傾向分岔，真人中性不變', () => {
  // 市集攤位 2200，現金 3400 買後剩 1200：中性保留 1200 剛好買、
  // 爆豪保留較少買、善逸保留較多不買。
  const buy = (pid) => {
    const room = createMpRoom();
    room.speed = 'standard'; room.turnCount = 10; room.pendingTile = 21;
    room.players[pid] = {
      playerId: pid, money: 3400, position: 21, inJail: false,
      jailTurns: 0, jailFreeCards: 0, bankrupt: false,
    };
    return mpFallbackBuy(room, pid);
  };
  assert.equal(buy('ai:bakugo_katsuki'), true);
  assert.equal(buy('ai:agatsuma_zenitsu'), false);
  assert.equal(buy('me'), true, '未知／真人 id 維持中性保留');
});

test('BX-7 大富翁補位輪替：名單尾端 persona 也進得來', () => {
  setMiniAiDelayScale(0);
  const seen = new Set();
  for (let i = 0; i < 30; i += 1) {
    const socketIds = new Map();
    const gm = new GamesManager({
      io: { to: () => ({ emit() {} }) },
      getSocketIds: () => socketIds,
      addSocketId: (pid, sid) => {
        if (!socketIds.has(pid)) socketIds.set(pid, new Set());
        socketIds.get(pid).add(sid);
      },
      wolfInGameSeated: () => false, releaseWolfSeat: () => {}, broadcastWolf: () => {},
    });
    gm.mpEnter('p1', '玩家1', 's1');
    gm.mpFillAi('p1');
    for (const seat of gm.mp.seats) if (seat.isAi) seen.add(seat.playerId);
  }
  for (const id of ['ai:agatsuma_zenitsu', 'ai:eren_yeager', 'ai:sung_jin_woo']) {
    assert.ok(seen.has(id), `${id} 應有機會進大富翁（舊版永遠前 6 人）`);
  }
});
