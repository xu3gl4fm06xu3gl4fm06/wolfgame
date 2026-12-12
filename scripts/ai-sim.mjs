// V8：AI 陪玩發言品質模擬量測（本機、無外部 API、無真實密碼）。
// 用法：先 npm run build:server，再 node scripts/ai-sim.mjs [--json] [--games=12]
process.env.GEMINI_API_KEY_1 = '';
process.env.GEMINI_API_KEY_2 = '';

import { createInitialState, cloneConfig } from '../dist/server/server/state.js';
import { DEFAULT_CONFIG } from '../dist/server/shared/constants.js';
import { aiSpeakText, aiVoteTarget, publicAiRoster, resetAiMemory } from '../dist/server/server/ai.js';

const args = process.argv.slice(2);
const asJson = args.includes('--json');
const games = Number((args.find((a) => a.startsWith('--games=')) ?? '--games=12').split('=')[1]) || 12;

// 簡單可重現亂數，避免每次量測差太多（Math.random 仍被 ai.ts 使用，只作近似）。
let seed = 20261212;
function rnd() { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; }

const BOARDS = [
  ['seer', 'witch', 'guard', 'werewolf', 'werewolf', 'villager', 'villager', 'hunter', 'villager'],
  ['seer', 'witch', 'werewolf', 'white_wolf_king', 'villager', 'knight', 'villager', 'guard', 'elder'],
  ['seer', 'werewolf', 'werewolf', 'villager', 'villager', 'witch', 'jailer', 'ghost', 'villager', 'crow'],
  ['werewolf', 'seer', 'villager', 'villager'], // 輕量
  ['werewolf', 'werewolf', 'seer', 'villager', 'witch', 'villager', 'detective_villager'],
];
const HUMAN_LINES = [
  (a, b) => `我是預言家，我昨晚查了 ${a} 號，他是好人；${b} 號剛剛一直跟票，我先懷疑他。`,
  (a, b) => `等一下，我改口，${a} 號其實我沒查，我剛剛是想試反應。${b} 號你為什麼馬上跟著投？`,
  (a, b) => `我上一輪投 ${a} 號是因為他說昨晚沒動，後來又說有聽到聲音，這點我對不上。`,
  (a, b) => `${b} 號你一直保 ${a} 號，是你查過他，還是你跟他同隊？直接講。`,
  (a, b) => `昨晚死的人昨天在懷疑 ${a} 號，這條線我覺得要追，${b} 號你怎麼看？`,
  (a, b) => `我這輪先投 ${a} 號，理由是他被問到昨晚做什麼就換話題。`,
];
const GENERIC = ['附和別人', '避開重點', '場面話', '帶風向', '前後矛盾', '沒有自己的推理', '資訊不夠', '先觀察', '再看看', '票型最奇怪', '換話題', '心虛', '很空', '沒有結論', '保人'];

function norm(s) { return s.replace(/[\s，。！？、,.!?「」『』：:；;（）()～~]/g, ''); }
function grams(s, n = 3) { const t = norm(s); const out = new Set(); for (let i = 0; i + n <= t.length; i++) out.add(t.slice(i, i + n)); return out; }
function jaccard(a, b) { if (!a.size || !b.size) return 0; let inter = 0; for (const x of a) if (b.has(x)) inter++; return inter / (a.size + b.size - inter); }

const roster = publicAiRoster();
const all = []; // {speaker, text, stance, vote}
const transcripts = [];

for (let g = 0; g < games; g++) {
  resetAiMemory();
  const board = BOARDS[g % BOARDS.length];
  const small = board.length <= 4;
  const s = createInitialState();
  s.config = cloneConfig({ ...DEFAULT_CONFIG, mode: small ? 'small' : 'standard', roles: board.map((r) => ({ roleId: r, count: 1 })) });
  s.configDraft = cloneConfig(s.config);
  s.started = true; s.phase = 'DAY_SPEECH'; s.round = 1;
  // 1 名真人腳本玩家 + 其餘 AI
  s.seats[0].playerId = 'human1'; s.seats[0].nickname = '阿哲'; s.seats[0].role = board[0]; s.seats[0].alive = true; s.seats[0].ready = true;
  for (let i = 1; i < board.length; i++) {
    const p = roster[(g + i - 1) % roster.length];
    s.seats[i].playerId = `ai:${p.id}`; s.seats[i].nickname = p.displayName;
    s.seats[i].role = board[i]; s.seats[i].alive = true; s.seats[i].ready = true; s.seats[i].isAi = true;
  }
  const lines = [`=== 模擬局 ${g + 1}（${small ? '輕量' : '派對'} ${board.length} 人）===`];
  const rounds = small ? 2 : 3;
  for (let round = 1; round <= rounds; round++) {
    s.round = round; s.phase = 'DAY_SPEECH';
    const alive = s.seats.filter((x) => x.playerId && x.alive);
    if (alive.length < 3) break;
    // 真人先丟矛盾/跳身分/帶風向
    const a = alive[1 + Math.floor(rnd() * (alive.length - 1))].index;
    let b = alive[1 + Math.floor(rnd() * (alive.length - 1))].index; if (b === a) b = alive[alive.length - 1].index;
    const humanText = HUMAN_LINES[(g + round) % HUMAN_LINES.length](a, b);
    s.messages.push({ channel: 'public_speech', senderId: 'human1', nickname: '阿哲', text: humanText, ts: Date.now() + s.messages.length });
    lines.push(`第${round}輪 1號 阿哲（真人腳本）：${humanText}`);
    const roundAi = [];
    for (const seat of alive) {
      if (!seat.playerId.startsWith('ai:') || !seat.alive) continue;
      const text = await aiSpeakText(s, seat.playerId);
      s.messages.push({ channel: 'public_speech', senderId: seat.playerId, nickname: seat.nickname, text, ts: Date.now() + s.messages.length });
      lines.push(`第${round}輪 ${seat.index}號 ${seat.nickname}：${text}`);
      const ms = [...text.matchAll(/投\s*(\d+)\s*號/g)]; const m = ms.length ? ms[ms.length - 1] : null;
      roundAi.push({ game: g, speaker: seat.playerId, nick: seat.nickname, text, stance: m ? Number(m[1]) : null, vote: null });
    }
    // 投票並公開票型
    s.phase = 'DAY_VOTE'; s.votes = {};
    const voteDesc = [];
    for (const seat of alive) {
      if (!seat.alive) continue;
      const v = seat.playerId.startsWith('ai:') ? aiVoteTarget(s, seat.playerId) : alive.find((x) => x.index === a)?.playerId;
      s.votes[seat.playerId] = v ?? null;
      const vt = s.seats.find((x) => x.playerId === v);
      voteDesc.push(`${seat.index}號→${vt ? vt.index + '號' : '棄票'}`);
      const rec = roundAi.find((r) => r.speaker === seat.playerId);
      if (rec) rec.vote = vt ? vt.index : null;
    }
    all.push(...roundAi);
    const log = `第 ${round} 輪投票結果：${voteDesc.join('、')}。`;
    s.messages.push({ channel: 'system_log', senderId: null, nickname: null, text: log, ts: Date.now() + s.messages.length });
    lines.push(log);
    // 放逐最高票（平票取第一），夜晚再死一人（非狼優先）
    const counts = {};
    for (const v of Object.values(s.votes)) if (v) counts[v] = (counts[v] ?? 0) + 1;
    const exiled = Object.entries(counts).sort((x, y) => y[1] - x[1])[0]?.[0];
    const exSeat = s.seats.find((x) => x.playerId === exiled);
    if (exSeat && exSeat.playerId !== 'human1') {
      exSeat.alive = false;
      const t = `${exSeat.index} 號 ${exSeat.nickname} 被放逐出局。`;
      s.messages.push({ channel: 'system_log', senderId: null, nickname: null, text: t, ts: Date.now() + s.messages.length });
      lines.push(t);
    }
    if (!small) {
      const victim = s.seats.find((x) => x.playerId && x.alive && x.playerId !== 'human1' && x.role !== 'werewolf' && x.role !== 'white_wolf_king');
      if (victim) {
        victim.alive = false;
        const t = `天亮了，昨夜出局者：${victim.index} 號 ${victim.nickname}。`;
        s.messages.push({ channel: 'system_log', senderId: null, nickname: null, text: t, ts: Date.now() + s.messages.length });
        lines.push(t);
      }
    }
  }
  transcripts.push(lines.join('\n'));
}

const total = all.length;
const exactDup = total - new Set(all.map((x) => norm(x.text))).size;
let near = 0;
for (let i = 0; i < all.length; i++) {
  const gi = grams(all[i].text);
  for (let j = 0; j < i; j++) {
    if (norm(all[i].text).slice(0, 10) === norm(all[j].text).slice(0, 10) || jaccard(gi, grams(all[j].text)) > 0.55) { near++; break; }
  }
}
const pct = (n) => total ? Math.round((n / total) * 1000) / 10 : 0;
const generic = all.filter((x) => GENERIC.some((w) => x.text.includes(w)) && !x.text.includes('「')).length;
const cite = all.filter((x) => x.text.includes('「') || /投了|票型|昨晚|昨夜|出局|查到|查過|跳|上一輪|剛剛說|剛才說/.test(x.text)).length;
const question = all.filter((x) => /？|\?|為什麼|憑什麼|講清楚|交代|回答|是不是|還是/.test(x.text)).length;
const stance = all.filter((x) => x.stance !== null).length;
const stanceVote = all.filter((x) => x.stance !== null);
const consistent = stanceVote.filter((x) => x.stance === x.vote).length;
// 跨 AI 用詞重疊（抽樣配對）
let overlapSum = 0, overlapN = 0;
for (let i = 0; i < all.length; i += 3) for (let j = i + 1; j < all.length; j += 5) {
  if (all[i].speaker === all[j].speaker) continue;
  overlapSum += jaccard(grams(all[i].text), grams(all[j].text)); overlapN++;
}
let nearInGame = 0, exactInGame = 0;
for (let i = 0; i < all.length; i++) {
  const gi = grams(all[i].text);
  for (let j = 0; j < i; j++) {
    if (all[j].game !== all[i].game) continue;
    if (norm(all[i].text) === norm(all[j].text)) { exactInGame++; break; }
  }
  for (let j = 0; j < i; j++) {
    if (all[j].game !== all[i].game) continue;
    if (norm(all[i].text).slice(0, 10) === norm(all[j].text).slice(0, 10) || jaccard(gi, grams(all[j].text)) > 0.55) { nearInGame++; break; }
  }
}
const metrics = {
  exactRepeatInGamePct: pct(exactInGame), nearRepeatInGamePct: pct(nearInGame),
  games, aiLines: total,
  exactRepeatPct: pct(exactDup), nearRepeatPct: pct(near),
  genericReasonPct: pct(generic), specificCitationPct: pct(cite),
  questionPct: pct(question), stancePct: pct(stance),
  speechVoteConsistencyPct: stanceVote.length ? Math.round((consistent / stanceVote.length) * 1000) / 10 : 0,
  crossAiOverlap: overlapN ? Math.round((overlapSum / overlapN) * 1000) / 1000 : 0,
};
if (asJson) console.log(JSON.stringify({ metrics, sample: transcripts.slice(0, 2) }, null, 2));
else {
  console.log('AI 發言品質指標', metrics);
  console.log('\n' + transcripts.slice(0, 2).join('\n\n'));
}
