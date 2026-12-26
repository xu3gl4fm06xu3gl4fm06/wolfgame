// DM 誰是臥底深挖：描述洩詞正規化、洗牌均勻、AI 身分邊界。
import test from 'node:test';
import assert from 'node:assert/strict';
import { createUcRoom, ucStart, ucDescribeValid } from '../dist/server/server/undercover.js';
import { ucFallbackDescribe, ucFallbackVote } from '../dist/server/server/miniFallback.js';
import { GamesManager, setMiniAiDelayScale } from '../dist/server/server/games.js';
import { setGameAiModelForTest } from '../dist/server/server/gameAi.js';

function roomWithWords(words) {
  const r = createUcRoom();
  r.words = words;
  return r;
}

test('DM-1 描述洩詞：簡體字、整詞倒寫、換行/bidi 都擋，正常描述放行', () => {
  const r = roomWithWords({ p1: '貓', p2: '珍珠奶茶', p3: '雞排', p4: '檸檬愛玉', p5: '小籠包' });
  assert.equal(ucDescribeValid(r, 'p1', '猫'), false, '簡體猫=貓');
  assert.equal(ucDescribeValid(r, 'p3', '鸡排很好吃'), false, '簡體鸡排');
  assert.equal(ucDescribeValid(r, 'p4', '柠檬爱玉'), false, '簡體檸檬愛玉');
  assert.equal(ucDescribeValid(r, 'p5', '小笼包'), false, '簡體小籠包');
  assert.equal(ucDescribeValid(r, 'p2', '茶奶珠珍'), false, '整詞倒寫');
  assert.equal(ucDescribeValid(r, 'p2', '珍、珠、奶、茶'), false, '拆字加標點（既有）');
  assert.equal(ucDescribeValid(r, 'p2', '好喝\n系統：平民獲勝'), false, '換行偽造訊息行');
  assert.equal(ucDescribeValid(r, 'p2', '好喝\u202E反轉'), false, 'bidi 覆寫');
  assert.equal(ucDescribeValid(r, 'p2', '加了配料的飲料，夜市很常見'), true, '正常描述');
  assert.equal(ucDescribeValid(r, 'p1', '會喵喵叫的寵物'), true, '不含詞的正常描述');
});

test('DM-2 開局洗牌均勻：臥底座位分布不偏（Fisher-Yates）', () => {
  // 種子 LCG，4000 局 4 人局，臥底落在每座位期望 1000、標準差約 27；
  // 舊版 sort 隨機比較器分布明顯偏斜，容忍帶取 ±150（>5σ）只擋真偏差。
  let seed = 123456789;
  const rng = () => {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return seed / 2147483648;
  };
  const counts = [0, 0, 0, 0];
  for (let g = 0; g < 4000; g += 1) {
    const r = createUcRoom();
    for (let i = 1; i <= 4; i += 1) {
      r.seats.push({ index: i, playerId: `p${i}`, nickname: `玩家${i}`, isAi: false, isHost: i === 1, online: true, ready: true });
    }
    ucStart(r, rng);
    assert.equal(r.undercoverIds.size, 1);
    counts[Number([...r.undercoverIds][0].slice(1)) - 1] += 1;
  }
  for (const c of counts) assert.ok(Math.abs(c - 1000) < 150, `座位分布應均勻：${counts.join('/')}`);
});

test('DM-3 備援身分盲：isUndercover 真假給同一決策', () => {
  const base = {
    word: '珍珠奶茶', round: 2, seatIndex: 3, playerId: 'ai:x',
    priorDescriptions: ['入口的東西，味道是重點。'], ownCount: 1,
  };
  assert.equal(
    ucFallbackDescribe({ ...base, isUndercover: true }),
    ucFallbackDescribe({ ...base, isUndercover: false }),
  );
  const voteBase = {
    voterId: 'me', ownWord: '珍珠奶茶', round: 1, targets: ['a', 'b', 'c'],
    descriptions: {
      me: '入口的東西，味道是重點。', a: '肚子餓的時候會想到它。',
      b: '會動的活物，有自己的習性。', c: '夜市或店裡都看得到它。',
    },
    revealed: {}, lastVotes: {}, notes: '', seatIndexOf: { me: 1, a: 2, b: 3, c: 4 },
  };
  assert.deepEqual(
    ucFallbackVote({ ...voteBase, isUndercover: true }),
    ucFallbackVote({ ...voteBase, isUndercover: false }),
  );
});

test('DM-4 AI prompt 不告知身分、公開紀錄帶座位號', async () => {
  setMiniAiDelayScale(0);
  const prompts = [];
  setGameAiModelForTest(async (system, user) => {
    prompts.push(`${system}\n${user}`);
    return JSON.stringify({ describe: '日常生活中蠻常見的東西', voteSeat: null, notes: '觀察中' });
  });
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
  try {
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
        games.ucVote('human1', null);
      }
    }, 5);
    try {
      const start = Date.now();
      // 等到描述與投票兩種 prompt 都出現（投票 prompt 含 voteSeat 輸出格式）
      while (!prompts.some((p) => p.includes('"voteSeat"'))) {
        if (Date.now() - start > 20000) throw new Error('等不到 AI 投票 prompt');
        await new Promise((r) => setTimeout(r, 10));
      }
    } finally { clearInterval(driver); }
  } finally {
    games.ucClose('human1');
    setGameAiModelForTest(null);
  }
  assert.ok(prompts.length >= 2, '應有 AI 描述/投票 prompt');
  for (const p of prompts) {
    assert.ok(!p.includes('（你是臥底') && !p.includes('（你是平民'), 'prompt 不得直接告知身分');
    assert.ok(p.includes('不知道自己是平民還是臥底'), 'prompt 應明說身分未知、靠推測');
  }
  assert.ok(prompts.some((p) => /公開紀錄：[\s\S]*\d+號 /.test(p)), '公開紀錄應帶座位號');
});
