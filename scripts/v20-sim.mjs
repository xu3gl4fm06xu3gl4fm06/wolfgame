// V20 mock 模擬：用假模型跑完整派對局＋輕量局，驗證 aiDecide 決策路徑不卡局。
// 用法：先 npm run build，再 node scripts/v20-sim.mjs
// 不使用任何真實金鑰；mock 只依 prompt 的「合法選項」隨機選合法值。
process.env.GEMINI_API_KEY_1 = '';
process.env.GEMINI_API_KEY_2 = '';

import { createInitialState, cloneConfig, livingPlayers, nicknameOf, pushMessage} from '../dist/server/server/state.js';
import { DEFAULT_CONFIG} from '../dist/server/shared/constants.js';
import { transition, smallNightActors} from '../dist/server/server/game.js';
import { nightActors} from '../dist/server/server/roleHandlers.js';
import {
aiDecide, setAiModelForTest, getAiUsageStats, resetAiUsageStats,
publicAiRoster, resetAiMemory,
} from '../dist/server/server/ai.js';

let seed = 20261217;
function rnd() { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648;}
function pick(arr) { return arr.length? arr[Math.floor(rnd() * arr.length)]: null;}

let inputChars = 0;
setAiModelForTest(async (system, user) => {
inputChars += system.length + user.length;
const legalStart = user.indexOf('合法選項'); const legalEnd = user.indexOf('私有筆記', legalStart); const legal = legalStart >= 0 ? user.slice(legalStart, legalEnd > legalStart ? legalEnd : undefined) : '';
const seats = [...new Set([...legal.matchAll(/(\d+) 號/g)].map((m) => Number(m[1])))];
const actions = [...legal.matchAll(/action："([a-z_]+)"/g)].map((m) => m[1]);
const notes = `mock 筆記：合法座位 ${seats.join(',')}`;
if (user.includes('現在輪到你發言')) {
const t = pick(seats);
return JSON.stringify({ speech: t? `我先盤 ${t} 號，他剛剛的說法我覺得要再問清楚，你昨晚做了什麼？`: '我先聽大家怎麼說。', intendedVoteSeat: t, daySkill: null, notes});
}
if (user.includes('現在是你的遺言')) {
return JSON.stringify({ speech: '我就說到這裡，剩下的交給你們，記得看票型。', notes});
}
if (user.includes('現在是自由討論')) {
const t = pick(seats);
return JSON.stringify({ speech: rnd() < 0.85 && t? `${t} 號，你先講你夜裡知道什麼，我再判斷要不要信你。`: null, notes});
}
if (user.includes('現在投票')) {
return JSON.stringify({ voteSeat: rnd() < 0.1 ? null : (rnd() < 0.8 ? seats[0] : pick(seats)), notes });
}
if (user.includes('可以開槍帶走一人')) {
return JSON.stringify({ targetSeat: rnd() < 0.8? pick(seats): null, notes});
}
if (user.includes('輕量模式夜間')) {
const action = pick(actions.filter((a) => a!== 'skip'))?? 'skip';
const out = { action, notes};
if (action === 'wolf_peek_center') out.centerIndex = Math.floor(rnd() * 3);
else if (action === 'seer_peek_center') out.centerIndexes = [0, 2];
else if (action === 'troublemaker_swap') out.targetSeats = seats.slice(0, 2);
else if (action!== 'skip') out.targetSeat = pick(seats);
return JSON.stringify(out);
}
// 派對夜間
const usable = actions.filter((a) => a!== 'save' || rnd() < 0.7);
const action = pick(usable.length? usable: actions)?? 'skip';
const out = { action, notes};
if (action === 'link') out.targetSeats = seats.slice(0, 2);
else if (action!== 'skip') out.targetSeat = action === 'kill' ? seats[0] : pick(seats);
return JSON.stringify(out);
});

const roster = publicAiRoster();
function seatAll(state, n, takeoverLast = false) {
for (let i = 0; i < n; i += 1) {
const seat = state.seats[i];
if (takeoverLast && i === n - 1) {
seat.playerId = 'human-takeover'; seat.nickname = '接管真人'; seat.aiTakeover = true;
} else {
const p = roster[i % roster.length];
seat.playerId = `ai:${p.id}`; seat.nickname = p.displayName; seat.isAi = true;
}
seat.online = true; seat.ready = true; seat.presence = 'wolf';
}
state.seats[0].isHost = true;
}
const idByIndex = (s, idx) => (idx == null? null: s.seats.find((x) => x.index === idx)?.playerId?? null);

async function runParty() {
resetAiMemory(); resetAiUsageStats(); inputChars = 0;
const s = createInitialState();
const roles = ['werewolf', 'werewolf', 'werewolf', 'seer', 'witch', 'hunter', 'guard', 'knight', 'villager', 'villager'];
s.configDraft = cloneConfig({...DEFAULT_CONFIG, mode: 'standard', roles: roles.map((r) => ({ roleId: r, count: 1}))});
seatAll(s, 10, true);
transition(s, { type: 'START_GAME'});
let steps = 0;
while (s.phase!== 'GAME_OVER' && steps < 400) {
steps += 1;

const phase = s.phase;
if (phase.startsWith('NIGHT_')) {
for (const pid of nightActors(s)) {
if (s.phase!== phase) break;
const seat = s.seats.find((x) => x.playerId === pid);
const d = await aiDecide(s, pid, 'night');
if (s.phase!== phase) break;
if (seat.role === 'cupid') {
const ids = (d.targetSeats?? []).map((n) => idByIndex(s, n)).filter(Boolean);
if (ids.length >= 2) transition(s, { type: 'CUPID_LINK', actorId: pid, firstId: ids[0], secondId: ids[1]});
s.nightSubmitted[pid] = true;
} else if (seat.role === 'witch') {
transition(s, { type: 'NIGHT_ACTION', actorId: pid, role: seat.role, targetId: d.action === 'skip'? null: idByIndex(s, d.targetSeat), action: d.action});
} else {
transition(s, { type: 'NIGHT_ACTION', actorId: pid, role: seat.role, targetId: d.action === 'skip'? null: idByIndex(s, d.targetSeat)});
}
}
if (s.phase === phase) transition(s, { type: 'NIGHT_TIMEOUT'});
} else if (phase === 'DAWN') transition(s, { type: 'DAWN_DONE'});
else if (phase === 'SHERIFF_ELECTION') transition(s, { type: 'SHERIFF_DONE'});
else if (phase === 'DAY_SPEECH' || phase === 'LAST_WORDS') {
const who = s.currentSpeakerId;
if (!who) { transition(s, { type: phase === 'LAST_WORDS'? 'LAST_WORDS_NEXT': 'SPEECH_NEXT'}); continue;}
const d = await aiDecide(s, who, phase === 'LAST_WORDS'? 'last_words': 'speech');
if (s.phase!== phase || s.currentSpeakerId!== who) continue;
if (phase === 'DAY_SPEECH' && d.daySkill) {
const targetId = idByIndex(s, d.daySkill.targetSeat);
if (d.daySkill.type === 'GHOST_TALK' && targetId) {
s.ghostUsed[who] = true; s.ghostPair = [who, targetId]; s.ghostChatOpen = true;
} else if (d.daySkill.type === 'KNIGHT_DUEL' && targetId) { transition(s, { type: 'KNIGHT_DUEL', actorId: who, targetId}); continue;}
else if (d.daySkill.type === 'WHITE_WOLF_EXPLODE') { transition(s, { type: 'WHITE_WOLF_EXPLODE', actorId: who, targetId}); continue;}
else if (d.daySkill.type === 'ELDER_SILENCE' && targetId) transition(s, { type: 'ELDER_SILENCE', actorId: who, targetId});
}
if (s.phase === phase && s.currentSpeakerId === who) {
pushMessage(s, { channel: 'public_speech', senderId: who, nickname: nicknameOf(s, who), text: d.speech || '我先聽大家說。', ts: Date.now()});
transition(s, { type: phase === 'LAST_WORDS'? 'LAST_WORDS_NEXT': 'SPEECH_NEXT'});
}
} else if (phase === 'DAY_VOTE' || phase === 'EXILE_PK') {
for (const seat of livingPlayers(s)) {
if (s.phase!== phase) break;
if (seat.playerId in s.votes) continue;
const d = await aiDecide(s, seat.playerId, 'vote');
if (s.phase!== phase) break;
transition(s, { type: phase === 'EXILE_PK'? 'PK_VOTE': 'VOTE', voterId: seat.playerId, targetId: idByIndex(s, d.voteSeat)});
}
if (s.phase === phase) transition(s, { type: phase === 'EXILE_PK'? 'PK_TIMEOUT': 'VOTE_TIMEOUT'});
} else if (phase === 'HUNTER_SHOOT') {
const shooter = s.hunterPending;
const d = await aiDecide(s, shooter, 'hunter');
transition(s, { type: 'HUNTER_SHOOT', shooterId: shooter, targetId: idByIndex(s, d.targetSeat)});
} else if (phase === 'CHECK_WIN') transition(s, { type: 'CHECK_WIN_DONE'});
else break;
}
const stats = getAiUsageStats();
console.log(`[party] phase=${s.phase} winner=${s.winner} round=${s.round} steps=${steps} calls=${stats.calls} fallbacks=${stats.fallbacks} byType=${JSON.stringify(stats.byType)} inputChars=${inputChars}`);
if (s.phase!== 'GAME_OVER') throw new Error('派對模擬未結束');
return stats;
}

async function runSmall() {
resetAiMemory(); resetAiUsageStats(); inputChars = 0;
const s = createInitialState();
s.configDraft = cloneConfig({...DEFAULT_CONFIG, mode: 'small', smallDiscussSeconds: 180});
seatAll(s, 6);
transition(s, { type: 'START_GAME'});
let steps = 0;
while (s.phase === 'SMALL_NIGHT' && steps < 20) {
steps += 1;
const actors = smallNightActors(s);
if (actors.length === 0) { transition(s, { type: 'SMALL_NIGHT_TIMEOUT'}); continue;}
for (const pid of actors) {
if (s.phase!== 'SMALL_NIGHT') break;
if (!smallNightActors(s).includes(pid)) continue;
const d = await aiDecide(s, pid, 'small_night');
if (s.phase!== 'SMALL_NIGHT' ||!smallNightActors(s).includes(pid)) continue;
transition(s, {
type: 'SMALL_NIGHT_ACTION', actorId: pid, action: d.action?? 'skip',
targetId: idByIndex(s, d.targetSeat)?? undefined,
targetIds: (d.targetSeats?? []).map((n) => idByIndex(s, n)).filter(Boolean),
centerIndex: d.centerIndex?? undefined, centerIndexes: d.centerIndexes?? undefined,
});
}
}
if (s.phase!== 'SMALL_DISCUSS') throw new Error(`輕量夜晚未進討論，phase=${s.phase}`);
// 自由交叉討論：每人最多 2 則（模擬節流上限內的討論量）
for (let round = 0; round < 2; round += 1) {
for (const seat of livingPlayers(s)) {
const d = await aiDecide(s, seat.playerId, 'small_discuss');
if (d.speech) pushMessage(s, { channel: 'public_speech', senderId: seat.playerId, nickname: seat.nickname, text: d.speech, ts: Date.now()});
}
}
transition(s, { type: 'SMALL_DISCUSS_END'});
for (const seat of livingPlayers(s)) {
const d = await aiDecide(s, seat.playerId, 'vote');
transition(s, { type: 'VOTE', voterId: seat.playerId, targetId: idByIndex(s, d.voteSeat)});
if (s.phase === 'GAME_OVER') break;
}
if (s.phase === 'DAY_VOTE') transition(s, { type: 'VOTE_TIMEOUT'});
const stats = getAiUsageStats();
console.log(`[small] phase=${s.phase} winner=${s.winner} calls=${stats.calls} fallbacks=${stats.fallbacks} byType=${JSON.stringify(stats.byType)} inputChars=${inputChars} center=${JSON.stringify(s.centerCards)}`);
if (s.phase!== 'GAME_OVER') throw new Error('輕量模擬未結束');
return stats;
}

await runParty();
await runSmall();
console.log('V20 mock 模擬完成：派對＋輕量皆完整跑完');
