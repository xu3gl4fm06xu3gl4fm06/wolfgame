// 誰是臥底＋大富翁完整模擬：mock AI 各跑一局到結束，確認不卡局。
// 用法：npm run build && node scripts/sim-games.mjs
import { GamesManager, setMiniAiDelayScale } from '../dist/server/server/games.js';
import { setGameAiModelForTest } from '../dist/server/server/gameAi.js';

setMiniAiDelayScale(0);
// mock 模型：依 prompt 內容回合法 JSON
setGameAiModelForTest(async (_system, user) => {
  if (user.includes('"describe"')) return JSON.stringify({ describe: '日常生活中很常見的東西', notes: '觀察中' });
  if (user.includes('"voteSeat"')) {
    const m = user.match(/可投對象（座位號）：(\d+)號/);
    return JSON.stringify({ voteSeat: m ? Number(m[1]) : null, notes: '' });
  }
  if (user.includes('"buy"')) return JSON.stringify({ buy: true, notes: '' });
  if (user.includes('"buildTile"')) return JSON.stringify({ buildTile: null, notes: '' });
  if (user.includes('"choice"')) return JSON.stringify({ choice: 'pay', notes: '' });
  return JSON.stringify({});
});

const socketIds = new Map();
const io = { to: () => ({ emit: () => {} }) };
const games = new GamesManager({
  io,
  getSocketIds: () => socketIds,
  addSocketId: (pid, sid) => {
    if (!socketIds.has(pid)) socketIds.set(pid, new Set());
    socketIds.get(pid).add(sid);
  },
  wolfInGameSeated: () => false,
  releaseWolfSeat: () => {},
  broadcastWolf: () => {},
});
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitFor(cond, label, timeoutMs = 60000) {
  const start = Date.now();
  while (!cond()) {
    if (Date.now() - start > timeoutMs) throw new Error(`timeout: ${label}`);
    await sleep(50);
  }
}

// --- 誰是臥底：1 真人 + AI 補到 6 人 ---
console.log(games.ucEnter('human1', '真人甲', 's1'));
games.ucReady('human1', true);
console.log(games.ucFillAi('human1'));
console.log('uc seats', games.uc.seats.length);
console.log(games.ucStartGame('human1'));
// 真人輪到描述/投票時自動行動
const ucDriver = setInterval(() => {
  const r = games.uc;
  if (r.phase === 'DESCRIBE' && r.describeQueue[0] === 'human1') {
    games.ucDescribe('human1', '我覺得大家應該都看過它');
  }
  if ((r.phase === 'VOTE' || r.phase === 'PK_VOTE') && r.aliveIds.has('human1') && !('human1' in r.votes)) {
    const target = [...r.aliveIds].find((id) => id !== 'human1'
      && (r.phase !== 'PK_VOTE' || r.pkCandidates.includes(id)));
    games.ucVote('human1', target ?? null);
  }
}, 30);
await waitFor(() => games.uc.phase === 'GAME_OVER', 'undercover game over');
clearInterval(ucDriver);
console.log('UC done winner=', games.uc.winner, 'rounds=', games.uc.round,
  'messages=', games.uc.messages.length);
for (const m of games.uc.messages.slice(-4)) console.log(' uc>', m.text);
games.ucLeave('human1');

// --- 大富翁：1 真人 + AI 補到 4 人，速戰 ---
console.log(games.mpEnter('human1', '真人甲', 's1'));
games.mpSetSpeed('human1', 'quick');
games.mpReady('human1', true);
// 只補 3 名 AI：fill 會補滿 6 人也可，速戰 60 回合結算保證結束
console.log(games.mpFillAi('human1'));
console.log('mp seats', games.mp.seats.length);
console.log(games.mpStartGame('human1'));
const mpDriver = setInterval(() => {
  const r = games.mp;
  if (r.phase !== 'PLAYING') return;
  const cur = r.order[r.turnIdx];
  if (cur !== 'human1') return;
  if (r.pending === 'roll') games.mpRollDice('human1');
  else if (r.pending === 'buy') games.mpBuyChoice('human1', true);
  else if (r.pending === 'jail') games.mpJail('human1', 'pay');
  else if (r.pending === 'build') games.mpEndTurn('human1');
}, 30);
await waitFor(() => games.mp.phase === 'GAME_OVER', 'monopoly game over', 120000);
clearInterval(mpDriver);
console.log('MP done winner=', games.mp.winnerId, 'turns=', games.mp.turnCount,
  'messages=', games.mp.messages.length);
for (const m of games.mp.messages.slice(-4)) console.log(' mp>', m.text);
console.log('SIM OK');
