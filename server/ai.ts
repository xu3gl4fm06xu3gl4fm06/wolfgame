// AI 陪玩（V20 大腦重做）。
//
// 設計原則（避免 AI 作弊，也避免破壞既有「伺服器唯一權威」）：
// - AI 只是「座位上的玩家」：playerId 為 `ai:<personaId>`，由一般 dealRoles 抽角色，
//   不預先指定、不偷看他人角色。真人離線接管座位也走同一套決策（中性語氣）。
// - 所有判斷（理解局勢、懷疑／攻擊誰、用不用道具與技能、投誰或棄票）都由
//   AI 模型自己決定（aiDecide）。程式只做四件事：組合法選項、組上下文
//   （完整規則＋自己合法知道的私有資訊＋公開對話＋發言位置＋自己的 notes）、
//   驗證模型回傳是否合法、把決策交給呼叫端執行。
// - AI 只知道自己角色與合法私有資訊（狼隊友、查驗、輕量夜間資訊等），
//   不知道誰是 AI、誰是真人；上下文絕不含他人角色（狼隊友與輕量夜間合法資訊除外）。
// - 模型失敗／回傳不合法時走舊關鍵字 fallback（fallbackLine／aiVoteTarget 等），
//   並以 source:'fallback' 標記與計數，確保遊戲不卡住。正常路徑不再用
//   關鍵字懷疑分數或程式預定的發言計畫決定任何事。
import type { RoomState, Seat, RoleId, ChatMessage } from '../shared/types.js';
import { ROLE_BY_ID, MAX_SEATS, campOf } from '../shared/constants.js';
import {
  AI_PERSONAS, personaById, personaFallbackVoice, personaToneText, personaWeightsFor,
} from './aiPersonas.js';
import { extractJsonObject, generateAiText } from './gemini.js';
import { seatedPlayers, livingPlayers, nicknameOf, releaseSeat, compactSeatsAfterExit } from './state.js';
import { roleCanAct } from './roleHandlers.js';
import { safeLogToken } from './logging.js';

const AI_PREFIX = 'ai:';

export function isAiPlayer(playerId: string | null | undefined): boolean {
  return typeof playerId === 'string' && playerId.startsWith(AI_PREFIX);
}

export function aiPersonaId(playerId: string): string {
  return playerId.slice(AI_PREFIX.length);
}

export function aiPlayerId(personaId: string): string {
  return `${AI_PREFIX}${personaId}`;
}

/** 大廳 UI 用的角色清單（不含 prompt 內容）。 */
export function publicAiRoster(): { id: string; displayName: string; work: string }[] {
  return AI_PERSONAS.map((p) => ({ id: p.id, displayName: p.displayName, work: p.work }));
}

/** 目前已在座位的 AI personaId 清單。 */
export function seatedAiPersonaIds(state: RoomState): string[] {
  return seatedPlayers(state)
    .filter((s) => isAiPlayer(s.playerId))
    .map((s) => aiPersonaId(s.playerId!));
}

/**
 * 把 AI 補進空座位，直到 10 人滿（第 20 項：不論真人幾個都可補到滿）。
 * 只補空位、不動真人座位；已加入的 AI 不重複加。
 */
export function fillWithAi(state: RoomState, personaIds: string[], maxSeats: number = MAX_SEATS): number {
  const wanted = personaIds.filter((id) => !!personaById(id));
  const cap = Number.isFinite(maxSeats) ? Math.max(1, Math.min(MAX_SEATS, Math.trunc(maxSeats))) : MAX_SEATS;
  let added = 0;
  for (const pid of wanted) {
    if (seatedPlayers(state).length >= cap) break;
    const playerId = aiPlayerId(pid);
    if (state.seats.some((s) => s.playerId === playerId)) continue;
    const empty = state.seats.find((s) => s.playerId === null);
    if (!empty) break;
    const persona = personaById(pid)!;
    empty.playerId = playerId;
    empty.nickname = persona.displayName;
    empty.online = true;
    empty.ready = true; // AI 一律視為已準備，主持人不需替它們按
    empty.isAi = true;
    empty.isHost = false;
    empty.presence = 'wolf'; // AI 已進狼人殺大廳等待，主頁卡片人數要算牠們
    added += 1;
  }
  return added;
}

/** 移除所有 AI 座位（只清 AI，不動真人）。
 *  DB：舊版逐格手清漏了 isHost／aiTakeover，且不補號——AI 在中間被移除後
 *  座位留洞、編號不連續（踢人／離座都會補號，唯獨移除 AI 不會），
 *  替補標記若指向被移除的 AI 也殘留。改走 releaseSeat＋compact 統一清理。 */
export function clearAiSeats(state: RoomState): number {
  let removed = 0;
  for (const seat of state.seats) {
    if (isAiPlayer(seat.playerId)) {
      releaseSeat(seat);
      removed += 1;
    }
  }
  if (removed > 0) compactSeatsAfterExit(state, 1, false);
  return removed;
}

function aliveOthers(state: RoomState, selfId: string): Seat[] {
  return livingPlayers(state).filter((s) => s.playerId !== selfId);
}

function pick<T>(arr: T[]): T | null {
  if (arr.length === 0) return null;
  return arr[Math.floor(Math.random() * arr.length)] ?? null;
}

// ---------------------------------------------------------------------------
// V4：AI 的推理記憶（只存在記憶體；開新局／重置房間時清空）
// 目的：讓 AI 會依「別人說過什麼」改變懷疑對象與投票，而不是每輪亂投或固定投同一人。
// 這些資料只從公開頻道累積，AI 不會因此取得任何私有資訊。
// ---------------------------------------------------------------------------
interface AiMemory {
  /** 最近說過的話（避免重複）。 */
  said: string[];
  /** 對其他玩家的懷疑分數：playerId → 分數。 */
  suspicion: Map<string, number>;
  /** ED：已處理公開發言的 id（聚合重建時去重用；游標快路徑不掃）。 */
  processedIds: Set<number>;
  /** ED：無 id 訊息以物件身分去重（弱引用，不留住已截斷訊息）。 */
  processedMsgs: WeakSet<object>;
  /** ED：懷疑分數已消化到共用聚合 entries 的哪個位置（同 generation 才有效）。 */
  suspicionCursor: { generation: number; index: number } | null;
  /** 上一次投給誰（避免每輪都投同一人）。 */
  lastVote: string | null;
  /** 發言時公開表態要投誰；投票時優先兌現，避免說一套投一套。 */
  intendedVote: string | null;
  /** V8：上一輪公開立場（對象＋理由），改票時必須交代為什麼改。 */
  lastStance: { targetId: string; round: number; reason: string } | null;
  /** V8：狼人悍跳時編造的查驗（記住，之後說法要一致）。 */
  fakeClaim: { targetId: string; camp: 'wolf' | 'good' } | null;
  /** V8：已用過的發言策略（輪替，避免每輪同一招）。 */
  strategiesUsed: string[];
  /** V20：模型自己寫的私有筆記（判斷／計畫／假跳內容），下次決策時餵回去。 */
  notes: string;
  /** DA：已計入懷疑/保人的來源（target|neg/pos → sender 集合），同人重複喊不疊加雪球。 */
  sentimentSources: Map<string, Set<string>>;
}

const aiMemory = new Map<string, AiMemory>();
/** 全體 AI 最近說過的話：避免不同 AI 輪流講同一句備援台詞。 */
const globalRecentLines: string[] = [];
/** 全體 AI 最近用過的句式骨架（去掉座號/引述後）：備援選句時避開，避免換座號重講同一套。 */
const globalRecentSkeletons: string[] = [];

/** 開新局／回大廳／關房時呼叫，避免上一局的記憶污染下一局（含 V20 notes 一併清除）。 */
export function resetAiMemory(): void {
  aiMemory.clear();
  globalRecentLines.length = 0;
  globalRecentSkeletons.length = 0;
  publicAgg = null; // ED：共用公開聚合一併清，下一局不吃上一局訊息
}

function memOf(playerId: string): AiMemory {
  let m = aiMemory.get(playerId);
  if (!m) {
    m = {
      said: [], suspicion: new Map(), processedIds: new Set(), processedMsgs: new WeakSet(),
      suspicionCursor: null, lastVote: null, intendedVote: null,
      lastStance: null, fakeClaim: null, strategiesUsed: [], notes: '', sentimentSources: new Map(),
    };
    aiMemory.set(playerId, m);
  }
  return m;
}

function bump(m: AiMemory, targetId: string, delta: number): void {
  const base = m.suspicion.has(targetId) ? m.suspicion.get(targetId)! : Math.random() * 0.9;
  m.suspicion.set(targetId, base + delta);
}

function scoreOf(m: AiMemory, targetId: string): number {
  if (!m.suspicion.has(targetId)) m.suspicion.set(targetId, Math.random() * 0.9);
  return m.suspicion.get(targetId)!;
}

/**
 * 解析自己合法的輕量夜間資訊（smallNightInfo 是本人私有字串）：
 * 預言家查到的狼／好人、狼隊友、強盜換到的新牌、中央牌看到的狼數。
 * 只讀自己的 info，不碰他人角色或中央牌。
 * EW：強盜換完看得到新牌——換到狼就已經是狼陣營，備援討論／投票
 * 必須依新牌判斷，舊版只認初始牌，會公開跳強盜還投好人。
 */
function parseSmallInfo(state: RoomState, meId: string): {
  knownWolfSeat: number | null; knownGoodSeats: number[]; teammateSeats: number[];
  /** 強盜換到的新牌名稱（沒換／不是強盜為 null）；之後仍可能被搗蛋鬼換走。 */
  selfNewCardName: string | null;
  /** 自己親眼看到在中央的狼張數（獨狼看 1 張／預言家看 2 張）。 */
  centerWolvesSeen: number;
} {
  const info = ((state as unknown as Record<string, unknown>).smallNightInfo as Record<string, string[]> | undefined)?.[meId] ?? [];
  let knownWolfSeat: number | null = null;
  const knownGoodSeats: number[] = [];
  const teammateSeats: number[] = [];
  let selfNewCardName: string | null = null;
  let centerWolvesSeen = 0;
  for (const line of info) {
    const peek = line.match(/查看了\s*(\d+)\s*號.+的牌，是「(.+?)」/);
    if (peek) {
      if (peek[2] === '狼人') knownWolfSeat = Number(peek[1]);
      else knownGoodSeats.push(Number(peek[1]));
      continue;
    }
    // 強盜：與 N 號交換，新牌是「X」。對方拿到的是強盜牌（好人），
    // 搗蛋鬼之後沒再動他之前，他是已知好人。
    const rob = line.match(/與\s*(\d+)\s*號.+交換了牌，你的新牌是「(.+?)」/);
    if (rob) {
      selfNewCardName = rob[2]!;
      knownGoodSeats.push(Number(rob[1]));
      continue;
    }
    // 中央牌：獨狼「中央牌第 N 張是「X」」、預言家「查看了中央牌第 N 張「X」與第 M 張「Y」」。
    if (line.includes('中央牌')) {
      for (const m of line.matchAll(/「(.+?)」/g)) {
        if (m[1] === '狼人') centerWolvesSeen += 1;
      }
      continue;
    }
    const mate = line.match(/另一名狼人是\s*(\d+)\s*號/);
    if (mate) teammateSeats.push(Number(mate[1]));
  }
  return { knownWolfSeat, knownGoodSeats, teammateSeats, selfNewCardName, centerWolvesSeen };
}

/**
 * 輕量模式自己「現在大概是哪一邊」：強盜換過牌以新牌為準，
 * 其餘以初始牌為準（被換走自己不知道，照初始牌演才是真人行為）。
 */
function smallEffectiveCamp(state: RoomState, meId: string): 'wolf' | 'good' {
  const info = parseSmallInfo(state, meId);
  if (info.selfNewCardName) return info.selfNewCardName === '狼人' ? 'wolf' : 'good';
  return roleCampOf(smallInitialRole(state, meId)) === 'wolf' ? 'wolf' : 'good';
}

const NEG_WORDS = ['狼', '可疑', '奇怪', '心虛', '矛盾', '說謊', '不信', '有問題', '不太對', '不單純',
  '鬼', '帶風向', '硬拗', '護航', '投他', '投她', '票他', '票她', '出他', '出她'];
const POS_WORDS = ['好人', '清白', '沒問題', '信他', '信她', '保他', '保她', '站邊'];

/** 該段文字是否提到這個座位（用「N 號」或暱稱判斷，避免數字誤判）。 */
function mentionsSeat(text: string, seat: Seat): boolean {
  if (seat.nickname && seat.nickname.length > 0 && text.includes(seat.nickname)) return true;
  return new RegExp(`${seat.index}\\s*號`).test(text);
}

/**
 * DA：逐子句、逐座位判斷指控/保人。
 * 舊版整則訊息只判一次 neg/pos：「5 號不是狼，但 6 號很可疑」會把 6 號當被保、
 * 「你覺得 5 號是狼嗎？」把提問者當指控者、引述別人的「6 號是狼」也算發言者指控。
 * 這裡先剝掉引述、切子句，再依每個座位提及後到下一個座位前的文字判斷；
 * 提問/假設子句不算表態。只用公開文字，不碰私有資訊。
 */
// DZ：座位號 RegExp 預編譯快取，fallback cognition 每則訊息每座位不再 new RegExp。
const SEAT_NUM_RE = new Map<number, RegExp>();
function seatNumRe(index: number): RegExp {
  let re = SEAT_NUM_RE.get(index);
  if (!re) { re = new RegExp(`${index}\\s*號`); SEAT_NUM_RE.set(index, re); }
  return re;
}

function seatSentiments(
  state: RoomState, senderId: string, text: string,
): Map<string, Set<'neg' | 'pos'>> {
  const out = new Map<string, Set<'neg' | 'pos'>>();
  const unquoted = text.replace(/「[^」]*」/g, ' ').replace(/『[^』]*』/g, ' ');
  const clauses = unquoted.split(/(?<=[，。；;！!？?])|但(?:是)?|可是|不過|然而/);
  for (const clause of clauses) {
    if (!clause.trim()) continue;
    const isQuestion = /[？?]/.test(clause);
    if (isQuestion && /(你覺得|你認為|你說|是不是|還是你)/.test(clause)
      && !/我(覺得|認為|投|票)/.test(clause)) continue;
    if (/^\s*(如果|假如|要是|假設)/.test(clause)) continue;
    const mentions: { seat: Seat; at: number }[] = [];
    for (const seat of state.seats) {
      if (!seat.playerId || seat.playerId === senderId) continue;
      let at = -1;
      const m = clause.match(seatNumRe(seat.index));
      if (m?.index !== undefined) at = m.index;
      if (seat.nickname) {
        const ni = clause.indexOf(seat.nickname);
        if (ni >= 0 && (at < 0 || ni < at)) at = ni;
      }
      if (at >= 0) mentions.push({ seat, at });
    }
    mentions.sort((a, b) => a.at - b.at);
    mentions.forEach(({ seat, at }, i) => {
      const seg = clause.slice(i === 0 ? 0 : at, mentions[i + 1]?.at ?? clause.length);
      const explicitPos = /不是狼|不像狼|是好人|查過.*好人|沒問題|清白/.test(seg);
      const hardNeg = /(可疑|心虛|矛盾|說謊|不信|帶風向|硬拗|護航|投他|投她|票他|票她|出他|出她|有問題|不太對|不單純|(?<!不)是狼|查到.*狼)/.test(seg);
      let kind: 'neg' | 'pos' | null = null;
      if (explicitPos && !hardNeg) kind = 'pos';
      else if (hardNeg || NEG_WORDS.some((w) => seg.includes(w))) kind = 'neg';
      else if (POS_WORDS.some((w) => seg.includes(w))) kind = 'pos';
      if (!kind) return;
      const set = out.get(seat.playerId!) ?? new Set<'neg' | 'pos'>();
      set.add(kind);
      out.set(seat.playerId!, set);
    });
  }
  return out;
}

// ---------------------------------------------------------------------------
// ED：公開認知增量聚合（全場 AI 共用一份）。
// 舊版每個 AI 每次決策都全量重掃 state.messages（1000 則時 buildCognition
// ＋updateSuspicion＋publicScores 各掃一遍，9 AI 一輪同步阻塞約 200ms，DZ 量測）。
// 但 raw 聚合（誰說了幾句、指控/保誰、跳什麼、票型、矛盾、publicScores）
// 與「我是誰」無關：只有最後評分吃 persona 權重與自己的 suspicion。
// 所以 raw 只維護一份：新訊息 append 時逐則 ingest 一次（seatSentiments
// 也只算一次，存進 entries 給各 AI 的 updateSuspicion 游標消化），
// 每個 AI 只做 O(座位) 評分。
// 失效條件（任一成立就整份重建，重建也只做一次、9 AI 共用）：
// messages 陣列換掉（重置/濾 lobby_chat）、長度變短、首則或已消化尾則
// 物件身分對不上（1000 則上限截斷 splice 前段）、座位簽名改變
// （playerId/座號/暱稱影響 seatSentiments 與票型對應）。
// 語意與舊版一致：只看保留視窗內的訊息；截斷後重建即回到視窗語意。
// ---------------------------------------------------------------------------
const CLAIM_RE = /我是(預言家|女巫|守衛|獵人|騎士|獄卒|長老|幽靈|白痴)|我查到|查驗|我昨晚(守|救|毒|關)了/;
const QUESTION_RE = /？|\?|為什麼|憑什麼|講清楚|交代|回答我|是不是|還是你/;
const CLAIMED_GOD_RE = /我是(預言家|女巫|守衛|獵人|騎士|獄卒)|我查到.+是狼|查驗.+是狼/;

interface RawBelief {
  playerId: string;
  claimedRole: string | null;
  accusedBy: string[];
  defendedBy: string[];
  lastQuote: string | null;
  contradiction: string | null;
  votesCast: number[];
  votesReceived: number;
  spoke: number;
  /** publicScores 用：被公開指控的訊息數（同人重複喊也逐則計）。 */
  accusedCount: number;
  claimedGod: boolean;
  // 矛盾偵測的增量狀態（append-only 時單調，重建時歸零重算）
  ownClaim: boolean;
  ownRetract: boolean;
  ownNoSee: boolean;
  ownSaw: boolean;
  voteDedup: string[];
  voteDistinct: Set<string>;
  voteFlipBack: boolean;
}

interface PublicEntry {
  msg: ChatMessage;
  senderId: string;
  sentiments: [string, Set<'neg' | 'pos'>][];
}

interface PublicAggregate {
  generation: number;
  stateRef: RoomState;
  messagesRef: ChatMessage[];
  seatSig: string;
  ingested: number;
  firstMsg: ChatMessage | null;
  lastMsg: ChatMessage | null;
  seq: number;
  publicSpeechCount: number;
  raw: Map<string, RawBelief>;
  entries: PublicEntry[];
  questionsByTarget: Map<string, { seq: number; fromId: string; text: string }[]>;
  lastSpeechSeq: Map<string, number>;
  /** fabricatedQuotes 用：公開發言原文（字串參照，不複製內容）＋正規化串接快取。 */
  normTexts: string[];
  normJoined: string;
  normUpTo: number;
}

let publicAgg: PublicAggregate | null = null;
let aggGeneration = 0;
// ED：sentiments 是 ingest 最貴的一步（逐子句×逐座位 regex）。以訊息物件
// 為 key 快取（座位簽名相同才有效），1000 則截斷重建時保留視窗內的訊息
// 不必重算；WeakMap 讓被截斷的訊息自然被 GC。值只讀不改，可共用。
const sentimentCache = new WeakMap<ChatMessage, {
  seatSig: string;
  sentiments: [string, Set<'neg' | 'pos'>][];
}>();

function rawOf(agg: PublicAggregate, pid: string): RawBelief {
  let b = agg.raw.get(pid);
  if (!b) {
    b = {
      playerId: pid, claimedRole: null, accusedBy: [], defendedBy: [], lastQuote: null,
      contradiction: null, votesCast: [], votesReceived: 0, spoke: 0,
      accusedCount: 0, claimedGod: false,
      ownClaim: false, ownRetract: false, ownNoSee: false, ownSaw: false,
      voteDedup: [], voteDistinct: new Set(), voteFlipBack: false,
    };
    agg.raw.set(pid, b);
  }
  return b;
}

function refreshContradiction(b: RawBelief): void {
  if (b.ownClaim && b.ownRetract) {
    b.contradiction = '先跳查驗身分，後來又改口說沒查';
  } else if (b.ownNoSee && b.ownSaw) {
    b.contradiction = '先說沒看到／沒動，後來又說有印象';
  } else if (b.spoke >= 2 && (b.voteFlipBack || b.voteDistinct.size >= 3)) {
    // 跨輪改票是正常盤邏輯，不算矛盾；只有來回跳（A→B→A）或連換三個對象才算立場不穩。
    b.contradiction = `公開表態投過 ${[...b.voteDistinct].join('、')} 號，立場來回跳`;
  } else {
    b.contradiction = null;
  }
}

function ingestMessage(agg: PublicAggregate, state: RoomState, msg: ChatMessage): void {
  agg.seq += 1;
  if (msg.channel === 'system_log') {
    // 票型歷史：「第 N 輪投票結果：1號→2號、3號→棄票」
    if (msg.text.includes('投票結果')) {
      const seatByIndex = new Map(state.seats.map((s) => [s.index, s]));
      for (const pair of msg.text.matchAll(/(\d+)\s*號→(\d+)\s*號/g)) {
        const from = seatByIndex.get(Number(pair[1]));
        const to = seatByIndex.get(Number(pair[2]));
        if (from?.playerId) rawOf(agg, from.playerId).votesCast.push(Number(pair[2]));
        if (to?.playerId) rawOf(agg, to.playerId).votesReceived += 1;
      }
    }
    return;
  }
  if (msg.channel !== 'public_speech') return;
  agg.publicSpeechCount += 1;
  agg.normTexts.push(msg.text);
  if (!msg.senderId) return;
  const senderId = msg.senderId;
  const sender = rawOf(agg, senderId);
  sender.spoke += 1;
  agg.lastSpeechSeq.set(senderId, agg.seq);
  // 引述挑最有實質內容的一句（跳身分/指控/查驗），不是隨便最後一句泛稱
  const substantive = /我是|查|投\s*\d+\s*號|狼|昨晚|保\s*\d+\s*號/.test(msg.text)
    && !/情報還不夠|先不下結論|還沒給出能驗證|暫定投|沒把握|還不敢斷定/.test(msg.text);
  if (substantive || !sender.lastQuote) sender.lastQuote = msg.text;
  const claim = msg.text.match(CLAIM_RE);
  if (claim) sender.claimedRole = claim[1] ?? '查驗者';
  if (CLAIMED_GOD_RE.test(msg.text)) sender.claimedGod = true;

  const cached = sentimentCache.get(msg);
  const sentiments = cached?.seatSig === agg.seatSig
    ? cached.sentiments
    : [...seatSentiments(state, senderId, msg.text)];
  if (cached?.seatSig !== agg.seatSig) {
    sentimentCache.set(msg, { seatSig: agg.seatSig, sentiments });
  }
  agg.entries.push({ msg, senderId, sentiments });
  for (const [pid, kinds] of sentiments) {
    const b = rawOf(agg, pid);
    if (kinds.has('neg')) {
      if (!b.accusedBy.includes(senderId)) b.accusedBy.push(senderId);
      b.accusedCount += 1;
    }
    if (kinds.has('pos') && !b.defendedBy.includes(senderId)) b.defendedBy.push(senderId);
  }

  // 矛盾偵測增量：ownWords 是不含引述的自己發言串接（舊版 join(' ') 後比對，
  // 模式都不含空白，逐則比對等價）。
  if (!msg.text.includes('「')) {
    if (/我是預言家|我查了|我查到/.test(msg.text)) sender.ownClaim = true;
    if (/我改口|我沒查|試反應|開玩笑/.test(msg.text)) sender.ownRetract = true;
    if (/我昨晚沒動|我沒看到|我沒聽到/.test(msg.text)) sender.ownNoSee = true;
    if (/我聽到|我有印象|我有看到/.test(msg.text)) sender.ownSaw = true;
    const voteTarget = [...msg.text.matchAll(/投\s*(\d+)\s*號/g)].at(-1)?.[1];
    if (voteTarget && voteTarget !== sender.voteDedup.at(-1)) {
      if (sender.voteDedup.length >= 2 && voteTarget === sender.voteDedup.at(-2)) {
        sender.voteFlipBack = true;
      }
      sender.voteDedup.push(voteTarget);
      sender.voteDistinct.add(voteTarget);
    }
  }
  refreshContradiction(sender);

  // 未回答質疑候選：點名某座位＋問句＋非引述＋短句（查詢時再排除自己問的）
  if (msg.text.length <= 70 && !msg.text.includes('「') && QUESTION_RE.test(msg.text)) {
    for (const seat of state.seats) {
      if (!seat.playerId || !mentionsSeat(msg.text, seat)) continue;
      const list = agg.questionsByTarget.get(seat.playerId) ?? [];
      list.push({ seq: agg.seq, fromId: senderId, text: msg.text });
      agg.questionsByTarget.set(seat.playerId, list);
    }
  }
}

function publicAggregate(state: RoomState): PublicAggregate {
  const msgs = state.messages;
  const seatSig = state.seats
    .map((s) => `${s.index}:${s.playerId ?? ''}:${s.nickname ?? ''}`).join('|');
  const prev = publicAgg;
  const canAppend = !!prev
    && prev.stateRef === state
    && prev.messagesRef === msgs
    && prev.seatSig === seatSig
    && msgs.length >= prev.ingested
    && (prev.ingested === 0 || msgs[prev.ingested - 1] === prev.lastMsg)
    && (prev.ingested === 0 || msgs[0] === prev.firstMsg);
  let agg: PublicAggregate;
  if (canAppend) {
    agg = prev;
  } else {
    aggGeneration += 1;
    agg = {
      generation: aggGeneration, stateRef: state, messagesRef: msgs, seatSig,
      ingested: 0, firstMsg: null, lastMsg: null, seq: 0, publicSpeechCount: 0,
      raw: new Map(), entries: [], questionsByTarget: new Map(), lastSpeechSeq: new Map(),
      normTexts: [], normJoined: '', normUpTo: 0,
    };
    publicAgg = agg;
  }
  for (let i = agg.ingested; i < msgs.length; i += 1) ingestMessage(agg, state, msgs[i]!);
  agg.ingested = msgs.length;
  agg.firstMsg = msgs[0] ?? null;
  agg.lastMsg = msgs.at(-1) ?? null;
  return agg;
}

/**
 * 讀公開發言更新懷疑分數（DA 改邊際遞減）：
 * 第一個指控者影響最大，後續跟喊的人影響遞減；同一人重複喊幾乎不疊加。
 * 舊版每則指控 +2，同一個人喊五次就 +10，備援等於被單一帶風向者牽著走。
 * ED：只消化游標後的新 entries，sentiments 用聚合預算好的，不再全量重掃。
 */
function updateSuspicion(state: RoomState, meId: string): void {
  const m = memOf(meId);
  const agg = publicAggregate(state);
  const cursor = m.suspicionCursor;
  const fastPath = cursor?.generation === agg.generation;
  const start = fastPath ? cursor.index : 0;
  if (start >= agg.entries.length) {
    m.suspicionCursor = { generation: agg.generation, index: agg.entries.length };
    return;
  }
  const negDelta = [1.2, 0.5, 0.25, 0.1];
  const posDelta = [-0.8, -0.3, -0.15, -0.05];
  for (let i = start; i < agg.entries.length; i += 1) {
    const entry = agg.entries[i]!;
    // 聚合重建後靠 id／物件身分去重，避免已消化的發言重複計分
    if (!fastPath) {
      if (entry.msg.id !== undefined ? m.processedIds.has(entry.msg.id) : m.processedMsgs.has(entry.msg)) {
        continue;
      }
    }
    if (entry.msg.id !== undefined) m.processedIds.add(entry.msg.id);
    else m.processedMsgs.add(entry.msg);
    const sender = entry.senderId;
    if (sender === meId) continue;
    for (const [pid, kinds] of entry.sentiments) {
      for (const kind of kinds) {
        const key = `${pid}|${kind}`;
        const sources = m.sentimentSources.get(key) ?? new Set<string>();
        const repeat = sources.has(sender);
        const nth = sources.size;
        sources.add(sender);
        m.sentimentSources.set(key, sources);
        if (kind === 'neg') {
          bump(m, pid, repeat ? 0.1 : (negDelta[nth] ?? 0.05));
          if (pid === meId) {
            const rKey = `${sender}|retaliate`;
            const rSources = m.sentimentSources.get(rKey) ?? new Set<string>();
            bump(m, sender, rSources.has(meId) ? 0.1 : 1.2);
            rSources.add(meId);
            m.sentimentSources.set(rKey, rSources);
          }
        } else {
          bump(m, pid, repeat ? -0.05 : (posDelta[nth] ?? -0.02));
        }
      }
    }
  }
  m.suspicionCursor = { generation: agg.generation, index: agg.entries.length };
  // processedIds 只需留保留視窗內的 id（截斷掉的不會再出現），避免長局無界成長
  if (m.processedIds.size > 4000) {
    m.processedIds = new Set(
      agg.entries.map((e) => e.msg.id).filter((id): id is number => id !== undefined),
    );
  }
}

function roleAbility(role: RoleId | null): string {
  if (!role) return '（尚未發牌）';
  const def = ROLE_BY_ID[role] ?? EXTRA_ROLE_DEFS[role as string];
  if (!def) return `${role}（好人陣營）`;
  return `${def.name}（${def.camp === 'wolf' ? '狼人陣營' : def.camp === 'third' ? '第三方' : '好人陣營'}）：${def.desc}`;
}

/** 輕量模式專用角色的本地對照（shared 註冊表未含時也不至於查不到名稱）。 */
const EXTRA_ROLE_DEFS: Record<string, { name: string; camp: string; desc: string }> = {
  robber: { name: '強盜', camp: 'villager', desc: '夜間可與一名玩家交換牌，並查看自己的新牌；也可以不換。結算依最終牌面陣營。' },
  troublemaker: { name: '搗蛋鬼', camp: 'villager', desc: '夜間可交換另外兩名玩家的牌，自己不看內容；也可以不換。被換的人不會被通知。' },
};

function roleNameOf(role: string | null | undefined): string {
  if (!role) return '未指定';
  return ROLE_BY_ID[role as RoleId]?.name ?? EXTRA_ROLE_DEFS[role]?.name ?? role;
}

function roleDescOf(role: string | null | undefined): string {
  if (!role) return '';
  return ROLE_BY_ID[role as RoleId]?.desc ?? EXTRA_ROLE_DEFS[role]?.desc ?? '';
}

function roleCampOf(role: string | null | undefined): string {
  if (!role) return 'villager';
  return ROLE_BY_ID[role as RoleId]?.camp ?? EXTRA_ROLE_DEFS[role]?.camp ?? 'villager';
}

/**
 * 把 AI 自己合法知道的私有資訊整理成一段（要不要說出去由它自己決定）。
 * 輕量模式只讀 smallNightInfo（本人夜間合法資訊），絕不讀他人 seat.role／中央牌；
 * 派對模式狼隊友是本來就允許知道的資訊。
 */
function privateBrief(state: RoomState, meId: string, role: RoleId | null): string {
  const out: string[] = [];
  const small = state.config?.mode === 'small';
  if (small) {
    const info = ((state as unknown as Record<string, unknown>).smallNightInfo as Record<string, string[]> | undefined)?.[meId] ?? [];
    if (info.length > 0) out.push(...info.map((x) => `- ${x}`));
    else out.push('夜間你沒有取得額外資訊（或夜晚還沒輪到你）。');
    return out.join('\n');
  }
  if (!role) return '你沒有額外的私有資訊。';
  if (role === 'seer') {
    const hist = state.seerHistory[meId] ?? [];
    if (hist.length === 0) out.push('你還沒有查驗結果。');
    else out.push(`你的查驗紀錄：${hist.map((h) => `${h.targetId === '' ? '?' : seatLabel(state, h.targetId)}=${h.camp === 'wolf' ? '狼' : '好人'}`).join('、')}。`);
  }
  if (role === 'detective_villager') {
    const r = state.nightActions.detectiveResults[meId];
    if (r) out.push(`你查過 ${seatLabel(state, r.targetId)}，結果是${r.camp === 'wolf' ? '狼' : '好人'}。`);
    else out.push(`你的偵探查驗${state.detectiveUsed[meId] ? '已用掉' : '還沒用（每局一次，夜晚查驗階段可用；送出不查驗也算用掉）'}。`);
  }
  if (role === 'cupid') {
    if (state.lovers) out.push(`你牽的情侶是 ${seatLabel(state, state.lovers[0])} 與 ${seatLabel(state, state.lovers[1])}。`);
    else if (state.round === 1) out.push('你還沒連結情侶（僅第一夜可連結兩名存活玩家，可以包含你自己）。');
  }
  if (role === 'wolf_beauty' && state.nightActions.beautyCharmTarget) {
    out.push(`你目前魅惑的是 ${seatLabel(state, state.nightActions.beautyCharmTarget)}（你出局時他會殉情）。`);
  }
  if (role === 'witch') {
    out.push(`解藥${state.nightActions.witchSaveUsed ? '已用掉' : '還在'}、毒藥${state.nightActions.witchPoisonUsed ? '已用掉' : '還在'}；同夜不可同時用兩瓶。`);
    if (state.phase === 'NIGHT_WITCH') {
      const victim = state.nightActions.wolfTarget;
      out.push(victim
        ? `今晚被狼刀的是 ${seatLabel(state, victim)}（解藥還在的話可以救他）。`
        : '今晚沒有人被狼刀（狼隊空刀或目標被關押），解藥無人可救。');
    }
  }
  if (role === 'guard') {
    if (state.nightActions.lastGuardTarget) {
      out.push(`你上一晚守的是 ${seatLabel(state, state.nightActions.lastGuardTarget)}，今晚不能連守同一人。`);
    }
    if (state.phase === 'NIGHT_GUARD' && state.nightActions.guardTarget) {
      out.push(`你今晚已選守 ${seatLabel(state, state.nightActions.guardTarget)}。`);
    }
  }
  if (role === 'jailer') {
    if (state.nightActions.lastJailTarget) {
      out.push(`你上一晚關的是 ${seatLabel(state, state.nightActions.lastJailTarget)}，今晚不能連關同一人。`);
    }
    if (state.nightActions.jailTarget) {
      out.push(`今晚被你關押的是 ${seatLabel(state, state.nightActions.jailTarget)}（他今晚技能無效且免疫狼刀）。`);
    }
  }
  if (role === 'crow' && state.nightActions.crowTarget) {
    out.push(`你今晚已詛咒 ${seatLabel(state, state.nightActions.crowTarget)}。`);
  }
  if (role === 'knight') out.push(`騎士決鬥${state.knightDuelUsed[meId] ? '已用掉' : '還沒用，白天發言階段可用（決鬥到狼對方出局、決鬥到好人你出局）'}。`);
  if (role === 'elder') out.push(`禁言技能${state.elderSilenceUsed[meId] ? '已用掉' : '還沒用，白天發言階段可用（指定一人下一輪不能發言）'}。`);
  if (role === 'ghost') out.push(`幽靈對話${state.ghostUsed[meId] ? '已用掉' : '還沒用，可喚醒一名已出局玩家私聊'}。`);
  if (role === 'white_wolf_king') out.push(`白狼王自爆${state.whiteWolfExploded ? '已用掉' : '還沒用，白天可自爆並帶走一人（或不帶），立即入夜且無遺言'}。`);
  if (role === 'idiot' && state.idiotRevealed[meId]) out.push('你已翻牌免死過，現在沒有投票權，但仍可發言。');
  if (state.lovers && state.lovers.includes(meId)) {
    const other = state.lovers.find((x) => x !== meId);
    if (other) out.push(`你的情侶是 ${seatLabel(state, other)}，情侶一方出局另一方會殉情。`);
  }
  if (campOf(role) === 'wolf') {
    const mates = state.seats
      .filter((x) => x.playerId && x.playerId !== meId && x.role && campOf(x.role) === 'wolf');
    out.push(mates.length > 0
      ? `你的狼隊友是 ${mates.map((x) => seatLabel(state, x.playerId!)).join('、')}。`
      : '這局沒有其他狼隊友。');
    if (state.phase === 'NIGHT_WOLF') {
      const votes = state.nightActions.wolfVotes;
      const lines = state.seats
        .filter((x) => x.playerId && x.role && campOf(x.role) === 'wolf' && x.alive === true)
        .map((x) => {
          const t = votes[x.playerId!];
          const who = x.playerId === meId ? '你自己' : seatLabel(state, x.playerId!);
          return `${who}：${t ? `已選刀 ${seatLabel(state, t)}` : '尚未選擇'}`;
        });
      if (lines.length > 0) out.push(`狼隊今晚刀人選擇（多數決，平票取先達到最高票者）：${lines.join('；')}。`);
    }
  }
  return out.length > 0 ? out.join('\n') : '你沒有額外的私有資訊。';
}

function seatLabel(state: RoomState, pid: string): string {
  const seat = state.seats.find((s) => s.playerId === pid);
  return seat ? `${seat.index} 號 ${seat.nickname ?? ''}`.trim() : pid;
}

/** 最近公開訊息（上帝公告＋玩家發言），保留座位號方便 AI 點名。ED：反向收集，不全量 filter。 */
function recentLog(state: RoomState, limit = 22): string {
  const picked: ChatMessage[] = [];
  for (let i = state.messages.length - 1; i >= 0 && picked.length < limit; i -= 1) {
    const m = state.messages[i]!;
    if (m.channel === 'system_log' || m.channel === 'public_speech') picked.push(m);
  }
  return picked.reverse()
    .map((m) => {
      if (m.channel === 'system_log') return `上帝：${m.text}`;
      const seat = m.senderId ? state.seats.find((s) => s.playerId === m.senderId) : null;
      return `${seat ? `${seat.index} 號 ` : ''}${m.nickname ?? '玩家'}：${m.text}`;
    })
    .join('\n');
}

/** 舊版局面摘要（V20 起不再餵給模型；保留供診斷與舊測試相容，正常路徑用 buildAiContext）。 */
function gameBrief(state: RoomState, meId: string, role: RoleId | null): string {
  const me = state.seats.find((s) => s.playerId === meId);
  const alive = livingPlayers(state)
    .map((s) => `${s.index} 號 ${s.nickname}${s.playerId === meId ? '（我）' : ''}`)
    .join('、');
  const mode = state.config?.mode === 'small'
    ? '輕量模式：沒有夜晚，討論一輪後只投一次票就結束；狼數不公開（可能 0 隻），狼人之間互不相認。'
    : '派對模式：有夜晚與投票，狼人全滅則好人勝，非狼全滅則狼勝。存活恰剩 2 人、1 狼＋1 神職時，直接宣判狼人獲勝（避免 1:1 平票與夜間僵局）。';
  const m = memOf(meId);
  const said = m.said.length > 0
    ? `\n【你之前說過的話（不要重複、不要換句話說）】\n${m.said.slice(-8).map((x) => `- ${x}`).join('\n')}`
    : '';
  // V8：把結構化認知與本輪計畫餵給模型，要求引用證據而不是講場面話。
  const beliefs = [...buildCognition(state, meId).values()]
    .filter((b) => b.playerId !== meId)
    .sort((a, b) => b.score - a.score)
    .slice(0, 5)
    .map((b) => `- ${seatLabel(state, b.playerId)} 懷疑 ${Math.round(b.score * 10) / 10}：${b.reasons.join('；') || '尚無具體理由'}${b.lastQuote ? `；原話「${shortQuote(b.lastQuote)}」` : ''}`)
    .join('\n');
  const plan = planSpeech(state, meId, role);
  const planText = [
    `策略：${plan.strategy}（確定程度：${plan.confidence}${plan.confidence === 'low' ? '，情報不足：用不確定語氣、提問探情報、暫定立場，不要斷定身分' : ''}）`,
    `證據：${plan.evidence.join('；') || '尚無'}`,
    plan.question ? `要問對方的問題：${plan.question}` : '',
    plan.stanceTargetId ? `本輪立場：投 ${seatLabel(state, plan.stanceTargetId)}（${plan.stanceReason}），發言與投票必須一致` : '',
    m.lastStance && plan.stanceTargetId && m.lastStance.targetId !== plan.stanceTargetId
      ? '你上一輪立場不同，改票必須在發言中交代理由。' : '',
  ].filter(Boolean).join('\n');
  return [
    `【本局模式】${mode}`,
    `【你的座位】${me ? `${me.index} 號 ${me.nickname}` : '未知'}`,
    `【你的角色與能力】${roleAbility(role)}`,
    `【你的私有資訊】\n${privateBrief(state, meId, role)}`,
    `【目前第 ${state.round} 輪・階段：${state.phase}】`,
    `【存活玩家】${alive}`,
    '',
    '【最近的公開對話（依時間排序）】',
    recentLog(state) || '（還沒有任何發言）',
    '',
    '【你的信念盤面（依公開資訊推論，不是答案）】',
    beliefs || '（尚無）',
    '',
    '【本輪發言計畫（照此執行，用自己的話講）】',
    planText,
    '發言必須：引用至少一項具體證據（原話用「」引述、票型、死亡或查驗）、提出可回答的質疑、表明立場（情報不足時說暫定）；不要嵌套轉述別人引用的話；禁止只講附和／避開重點／場面話等泛稱。',
    said,
  ].join('\n');
}

const STRATEGY_RULES = [
  '你非常想贏。這不是聊天，每一則發言都要替自己的陣營爭取優勢、讓對手更難判斷。',
  '你只知道自己的角色與合法私有資訊；其他所有人都可能是狼人，不要把任何人當成確定的好人（派對模式的狼隊友除外）。',
  '你不知道誰是 AI、誰是真人，也不需要知道；把每個人當成普通玩家。',
  '一定要針對「別人剛剛說的話」：點名幾號、引述或回應他的說法，明確同意、反對或追問。',
  '好人：盤邏輯、抓前後矛盾、要求對方交代身分或昨晚行動、把票集中到你最懷疑的人。',
  '狼人：可以悍跳（假裝預言家／女巫／守衛等身分）、帶風向、把焦點推給好人、替自己辯護；不要心虛，也不要無條件附和。',
  '要有立場，但確定程度要跟證據成比例：情報不足（尤其第一輪）用不確定語氣、提問探情報、說暫定，不要一開局就斷定誰是狼；證據強時才強勢帶票。',
  '可以質疑、反問、逼問、假裝身分、誤導對手；必要時直接說「我這輪投幾號」。',
  '每則發言至少要含一項實質內容：報自己的身分或夜間資訊（真的或編的都可以）、給出具體推論、表明投票意向、或向特定的人索取可驗證的資訊。禁止純嗆人、純情緒、只罵人沒資訊——嗆只能是包裝，不能是內容本身。',
  '好人有資訊就要拿出來用：查驗結果、換牌換了誰、看了哪張中央牌、守了誰，這些能換信任、帶票、逼狼露餡；藏資訊要有明確理由，不要從頭到尾只說「我沒資訊」。',
  '狼人要主動騙，不要只防禦：優先考慮悍跳預言家報假查驗、假裝有夜間行動的好人報假資訊、把好人的發言扭曲成狼面、替隊友洗白或切割。編造的身分與查驗寫進 notes，之後每一輪都要對得上。',
  '討論的目的是交換資訊與決定投誰：每則發言都要讓場上多知道一點事，或讓某個人的說法更可疑／更可信。只重複「你很可疑」「你心虛」不算盤邏輯，要講出他哪句話、哪個行動為什麼有問題。',
  '不要每則都在演個性、不要背設定、不要講「我是 AI／模型」、不要複述規則。個性只影響用詞與語氣，不決定內容；再暴躁的人格也不能只罵人不給資訊。',
  '不要重複你之前說過的話，也不要照抄別人剛講的句子；每次換不同開頭與不同對象。',
  '場上已經有人講過的論點不要再講一次：同樣的懷疑、同樣的問題、同樣的結論，換句話說也算重複。沒有新論點時就報新資訊、表態投誰、或問還沒人問過的問題；真的沒新內容就講短一點，不要把別人的話複誦一遍充數。',
  '不要被帶風向：別人提出懷疑不代表那是對的，尤其第一個帶節奏的人可能就是狼。跟票或附和之前，先用你自己的資訊驗證：對方的理由成立嗎？有沒有別的解釋？你的夜間資訊支不支持？沒有自己的依據就不要跟著投，寧可提出不同懷疑或保留。',
  '每個人的判斷應該不一樣：不要全場都盯著同一個人講同一套理由。依你自己的資訊與立場選你的懷疑對象與切入點，就算結論相同，依據也要是你自己的。',
  '口語一點、像真人在群組打字；可以有情緒與口癖，但不要每句都用力演。',
  '長度看情況：有時一句短話（15～30 字）就好，有時 2～3 句講清楚；不要每輪都一樣長。',
  '不要自報座號、不要說「第幾次表態」、不要把證據清單逐條唸出來；挑最關鍵的一點講，像真人接話。',
  '別人都在投同一人時不要無腦跟票：沒有自己的理由就說不確定、問別的問題或盤第二嫌疑人。',
  '引用別人原話時只能逐字引用公開對話裡真的出現過的片段，並用「」標出、講明是幾號說的；自己歸納的說法不要加引號假裝是原話，更不要編造別人沒說過的話、票或查驗。',
  '立場要連貫：延續你上一輪公開表態與實際投票；要改投別人，必須在發言裡指出是哪個新證據讓你改，不要無聲翻盤，也不要為了跟風改票。',
].join('\n');

/** 去掉標點與空白，用來比對是否重複。 */
function normalizeLine(text: string): string {
  return text.replace(/[\s，。！？、,.!?「」『』：:；;（）()～~]/g, '');
}

function isRepeated(text: string, m: AiMemory): boolean {
  const n = normalizeLine(text);
  if (!n) return true;
  const pool = [...m.said, ...globalRecentLines];
  if (pool.some((x) => normalizeLine(x) === n)) return true;
  // 與自己或全體 AI 最近說過的話高度重疊也視為重複（前綴或 3-gram 相似度）
  const grams = (t: string) => { const out = new Set<string>(); for (let i = 0; i + 3 <= t.length; i++) out.add(t.slice(i, i + 3)); return out; };
  const mine = grams(n);
  return pool.some((x) => {
    const p = normalizeLine(x);
    if (p.length >= 10 && n.length >= 10 && p.slice(0, 10) === n.slice(0, 10)) return true;
    const theirs = grams(p);
    if (!mine.size || !theirs.size) return false;
    let inter = 0;
    for (const g of mine) if (theirs.has(g)) inter += 1;
    return inter / (mine.size + theirs.size - inter) > 0.62;
  });
}

/** 句式骨架：去掉引述內容、座號與數字，只留句式本身，供備援避重。 */
function skeletonOf(text: string): string {
  return text
    .replace(/「[^」]*」/g, '「Q」')
    .replace(/\d+\s*號/g, 'N號')
    .replace(/\d+/g, '#')
    .replace(/[\s，。！？、,.!?：:；;（）()～~]/g, '');
}

function remember(m: AiMemory, text: string): void {
  m.said.push(text);
  // 記憶保留 12 句（實際每輪只講一句）；比對重複時看全部，提示只放最近 8 句避免過長。
  if (m.said.length > 20) m.said.shift();
  globalRecentLines.push(text);
  if (globalRecentLines.length > 60) globalRecentLines.shift();
  globalRecentSkeletons.push(skeletonOf(text));
  if (globalRecentSkeletons.length > 48) globalRecentSkeletons.shift();
}


/** 公開資訊評分：被指控次數（越高越被懷疑）與公開跳神職（狼隊優先處理）。只用公開發言。 */
function publicScores(state: RoomState): Map<string, { accused: number; claimedGod: boolean; spoke: number }> {
  // ED：讀共用聚合（舊版每次呼叫全量重掃，aiDaySkill/aiWitchAction 一次決策還呼叫兩遍）
  const agg = publicAggregate(state);
  const out = new Map<string, { accused: number; claimedGod: boolean; spoke: number }>();
  for (const b of agg.raw.values()) {
    if (b.spoke === 0 && b.accusedCount === 0) continue;
    out.set(b.playerId, { accused: b.accusedCount, claimedGod: b.claimedGod, spoke: b.spoke });
  }
  return out;
}

/**
 * 狼隊共同刀人目標：所有狼 AI 用同一套公開資訊評分，結果一致、不再各投各的被平票稀釋。
 * 優先刀公開跳神職、發言有影響力、又沒被眾人懷疑（留著能帶票）的人。
 */
function sharedWolfTarget(state: RoomState, meId: string): string | null {
  const scores = publicScores(state);
  const pool = aliveOthers(state, meId).filter((x) => campOf(x.role as RoleId) !== 'wolf');
  const candidates = pool.length > 0 ? pool : aliveOthers(state, meId);
  let best: Seat | null = null; let bestScore = -Infinity;
  for (const seat of candidates) {
    const sc = scores.get(seat.playerId!) ?? { accused: 0, claimedGod: false, spoke: 0 };
    let score = (sc.claimedGod ? 30 : 0) + sc.spoke * 1.5 - sc.accused * 4;
    if (state.nightActions.jailTarget === seat.playerId) score -= 50; // 被關押者免疫狼刀
    if (score > bestScore) { bestScore = score; best = seat; }
  }
  return best?.playerId ?? null;
}

/** 依公開懷疑挑最可疑者（不含私有資訊），供獄卒／烏鴉／偵探等使用。 */
function publicSuspect(state: RoomState, meId: string, exclude: Set<string> = new Set()): string | null {
  const scores = publicScores(state);
  const m = memOf(meId);
  let best: Seat | null = null; let bestScore = -Infinity;
  for (const seat of aliveOthers(state, meId)) {
    if (exclude.has(seat.playerId!)) continue;
    const sc = scores.get(seat.playerId!) ?? { accused: 0, claimedGod: false, spoke: 0 };
    const score = sc.accused * 3 + scoreOf(m, seat.playerId!);
    if (score > bestScore) { bestScore = score; best = seat; }
  }
  return best?.playerId ?? null;
}

/**
 * AI 的夜間目標選擇。只使用「該角色合法可知」的資訊：
 * 狼知道自己隊友（派對模式），其餘一律依懷疑分數或隨機選存活他人。
 */
export function aiNightTarget(state: RoomState, aiPlayerId: string): string | null {
  const seat = state.seats.find((s) => s.playerId === aiPlayerId);
  const role = seat?.role;
  if (!role) return null;
  const others = aliveOthers(state, aiPlayerId);
  if (others.length === 0) return null;
  updateSuspicion(state, aiPlayerId);

  const camp = campOf(role);
  if (camp === 'wolf') {
    // 派對模式狼隊協調同一個目標；輕量模式沒有夜晚，不會走到這裡。
    return sharedWolfTarget(state, aiPlayerId);
  }
  if (role === 'seer' || role === 'detective_villager') {
    const checked = new Set((state.seerHistory[aiPlayerId] ?? []).map((h) => h.targetId));
    const det = state.nightActions.detectiveResults[aiPlayerId];
    if (det) checked.add(det.targetId);
    return publicSuspect(state, aiPlayerId, checked) ?? pick(others)?.playerId ?? null;
  }
  if (role === 'guard') {
    // 守公開跳神職或最被信任的人；不可連守、不要守被關押者（本來就免疫）。
    const scores = publicScores(state);
    const pool = others.filter((x) => x.playerId !== state.nightActions.lastGuardTarget
      && x.playerId !== state.nightActions.jailTarget);
    const candidates = pool.length > 0 ? pool : others;
    let best: Seat | null = null; let bestScore = -Infinity;
    for (const x of candidates) {
      const sc = scores.get(x.playerId!) ?? { accused: 0, claimedGod: false, spoke: 0 };
      const score = (sc.claimedGod ? 30 : 0) - sc.accused * 3 + sc.spoke;
      if (score > bestScore) { bestScore = score; best = x; }
    }
    return best?.playerId ?? null;
  }
  if (role === 'jailer') {
    const exclude = new Set<string>();
    if (state.nightActions.lastJailTarget) exclude.add(state.nightActions.lastJailTarget);
    return publicSuspect(state, aiPlayerId, exclude) ?? pick(others)?.playerId ?? null;
  }
  if (role === 'crow') {
    return publicSuspect(state, aiPlayerId) ?? pick(others)?.playerId ?? null;
  }
  if (role === 'witch') {
    // 毒藥目標：只毒公開懷疑度夠高的人，門檻由 aiWitchAction 把關。
    return publicSuspect(state, aiPlayerId) ?? pick(others)?.playerId ?? null;
  }
  return pick(others)?.playerId ?? null;
}

/**
 * AI 女巫決策：解藥優先救自己／跳神職／第一夜受害者；
 * 毒藥只在目標被多人公開指控時才用，不再隨機毒好人。
 */
export function aiWitchAction(state: RoomState, aiPlayerId: string):
  { action: 'save' | 'poison' | 'skip'; targetId: string | null } {
  const na = state.nightActions;
  const victim = na.wolfTarget;
  const scores = publicScores(state);
  if (!na.witchSaveUsed && victim) {
    const v = scores.get(victim) ?? { accused: 0, claimedGod: false, spoke: 0 };
    if (victim === aiPlayerId || v.claimedGod || (state.round === 1 && v.accused <= 1)) {
      return { action: 'save', targetId: victim };
    }
  }
  if (!na.witchPoisonUsed && state.round >= 2) {
    const target = publicSuspect(state, aiPlayerId);
    if (target) {
      const sc = scores.get(target) ?? { accused: 0, claimedGod: false, spoke: 0 };
      if (sc.accused >= 3 && !sc.claimedGod) return { action: 'poison', targetId: target };
    }
  }
  return { action: 'skip', targetId: null };
}

/**
 * AI 白天技能（騎士決鬥／長老禁言／幽靈喚醒／白狼王自爆）。
 * 只在證據夠強時使用，避免第一天亂用一次性技能；回傳 null 代表不用。
 */
export function aiDaySkill(state: RoomState, aiPlayerId: string):
  | { type: 'KNIGHT_DUEL'; actorId: string; targetId: string }
  | { type: 'ELDER_SILENCE'; actorId: string; targetId: string }
  | { type: 'WHITE_WOLF_EXPLODE'; actorId: string; targetId: string | null }
  | { type: 'GHOST_TALK'; actorId: string; targetId: string }
  | null {
  const seat = state.seats.find((s) => s.playerId === aiPlayerId);
  if (!seat?.role || seat.alive !== true || state.phase !== 'DAY_SPEECH') return null;
  updateSuspicion(state, aiPlayerId);
  const scores = publicScores(state);
  const suspect = publicSuspect(state, aiPlayerId);
  const suspectScore = suspect ? (scores.get(suspect)?.accused ?? 0) : 0;
  if (seat.role === 'knight' && !state.knightDuelUsed[aiPlayerId] && suspect && suspectScore >= 3) {
    return { type: 'KNIGHT_DUEL', actorId: aiPlayerId, targetId: suspect };
  }
  if (seat.role === 'elder' && !state.elderSilenceUsed[aiPlayerId] && suspect && state.round >= 2 && suspectScore >= 2) {
    return { type: 'ELDER_SILENCE', actorId: aiPlayerId, targetId: suspect };
  }
  if (seat.role === 'ghost' && !state.ghostUsed[aiPlayerId] && state.ghostPair === null) {
    const dead = state.seats.find((x) => x.playerId && x.alive === false);
    if (dead?.playerId) return { type: 'GHOST_TALK', actorId: aiPlayerId, targetId: dead.playerId };
  }
  if (seat.role === 'white_wolf_king' && !state.whiteWolfExploded) {
    const mine = scores.get(aiPlayerId)?.accused ?? 0;
    // 被眾人鎖定、幾乎必被投出時才自爆帶走跳神職者，否則留著投票更有價值。
    if (mine >= 4) {
      const god = aliveOthers(state, aiPlayerId)
        .find((x) => scores.get(x.playerId!)?.claimedGod);
      return { type: 'WHITE_WOLF_EXPLODE', actorId: aiPlayerId, targetId: god?.playerId ?? suspect };
    }
  }
  return null;
}

/** AI 是否應在此相位行動（沿用伺服端既有的 roleCanAct 判定）。 */
export function aiShouldActNow(state: RoomState, aiPlayerId: string): boolean {
  const seat = state.seats.find((s) => s.playerId === aiPlayerId);
  if (!seat?.role || seat.alive !== true) return false;
  if (state.nightSubmitted[aiPlayerId]) return false;
  // DG：技能已用完就不要每夜再呼叫模型做 skip_only 決策（與 nightActors 同步）。
  if (seat.role === 'detective_villager' && state.detectiveUsed[aiPlayerId]) return false;
  if (seat.role === 'cupid' && state.lovers) return false;
  if (seat.role === 'witch'
    && state.nightActions.witchSaveUsed && state.nightActions.witchPoisonUsed) return false;
  return roleCanAct(state.phase, seat.role, state);
}

/** 挑一個目前最可疑的對象（V8：依結構化信念，不再只看累積分數）。 */
function suspectOf(state: RoomState, meId: string, role: RoleId | null): Seat | null {
  return beliefTarget(state, meId, role, buildCognition(state, meId));
}

/** AI 的投票目標：依公開訊息累積的懷疑分數，加上角色私有資訊與少量隨機。 */
export function aiVoteTarget(state: RoomState, aiPlayerId: string): string | null {
  const seat = state.seats.find((s) => s.playerId === aiPlayerId);
  const small = state.config?.mode === 'small';
  // EW：輕量模式不可讀最終牌判陣營（被換牌自己不知道）；
  // 用初始牌，強盜換過牌再以新牌為準（smallEffectiveCamp）。
  const role = small
    ? (smallInitialRole(state, aiPlayerId) as RoleId | null)
    : (seat?.role ?? null);
  updateSuspicion(state, aiPlayerId);
  const m = memOf(aiPlayerId);

  const alive = aliveOthers(state, aiPlayerId);
  const pool = state.phase === 'EXILE_PK'
    ? alive.filter((s) => state.pkCandidates.includes(s.playerId!))
    : alive;
  const others = pool.length > 0 ? pool : alive;
  if (!role || others.length === 0) return null;

  const camp = campOf(role);
  let candidates = others;
  if (camp === 'wolf' && !small) {
    const nonWolves = others.filter((s) => campOf(s.role as RoleId) !== 'wolf');
    if (nonWolves.length > 0) candidates = nonWolves;
  }

  if (small) {
    const info = parseSmallInfo(state, aiPlayerId);
    const effCamp = smallEffectiveCamp(state, aiPlayerId);
    // 查到的狼優先於討論時的暫定表態（表態可能是在查驗資訊公開前定的）。
    if (effCamp === 'good' && info.knownWolfSeat !== null) {
      const wolfSeat = candidates.find((x) => x.index === info.knownWolfSeat);
      if (wolfSeat?.playerId) {
        m.lastVote = wolfSeat.playerId;
        m.intendedVote = null;
        return wolfSeat.playerId;
      }
    }
    // 親眼看到兩張狼都在中央：場上無狼，投任何人都是和平村破裂，棄票。
    if (effCamp === 'good' && info.centerWolvesSeen >= 2) {
      m.lastVote = null;
      m.intendedVote = null;
      return null;
    }
    // 暫定表態對象是已知好人／狼隊友：不兌現，往下重新挑。
    if (m.intendedVote) {
      const intendedSeat = candidates.find((x) => x.playerId === m.intendedVote);
      if (intendedSeat && (info.knownGoodSeats.includes(intendedSeat.index)
        || info.teammateSeats.includes(intendedSeat.index))) {
        m.intendedVote = null;
      }
    }
    // 好人且手上沒硬證據、討論也沒表態：一部分人棄票，
    // 不要全場備援都亂投把和平村投破（舊版備援永遠不棄票）。
    if (effCamp === 'good' && !m.intendedVote && info.knownWolfSeat === null) {
      const beliefs0 = buildCognition(state, aiPlayerId);
      const hard = candidates.some((s) => {
        const b = beliefs0.get(s.playerId!);
        return !!b && (!!b.contradiction || b.score >= 3.5 || b.accusedBy.length >= 2);
      });
      let h = 0;
      for (const ch of aiPlayerId) h = (h * 31 + ch.charCodeAt(0)) % 997;
      if (!hard && h % 2 === 0) {
        m.lastVote = null;
        return null;
      }
    }
  }

  // 發言時已公開表態要投誰，就兌現；除非對象已死／不在 PK 名單／是狼隊友。
  if (m.intendedVote && candidates.some((x) => x.playerId === m.intendedVote)) {
    const knownWolf = role === 'seer'
      ? (state.seerHistory[aiPlayerId] ?? []).find((h) => h.camp === 'wolf'
          && candidates.some((x) => x.playerId === h.targetId))
      : null;
    const target = knownWolf && knownWolf.targetId !== m.intendedVote
      ? knownWolf.targetId : m.intendedVote;
    m.lastVote = target;
    m.intendedVote = null;
    return target;
  }
  if (m.intendedVote && !candidates.some((x) => x.playerId === m.intendedVote)) {
    m.intendedVote = null; // 表態對象已死／不在 PK 名單，清掉避免之後誤兌現
  }
  const beliefs = buildCognition(state, aiPlayerId);
  let best: Seat | null = null;
  let bestScore = -Infinity;
  for (const s of candidates) {
    let score = scoreOf(m, s.playerId!) + (beliefs.get(s.playerId!)?.score ?? 0) + Math.random() * 0.3;
    if (m.lastStance?.targetId === s.playerId) score += 1.2; // 立場延續
    if (small) {
      const info = parseSmallInfo(state, aiPlayerId);
      if (info.knownWolfSeat === s.index) score += 80;
      if (info.knownGoodSeats.includes(s.index)) score -= 80;
      if (info.teammateSeats.includes(s.index)) score -= 80;
    }
    if (role === 'seer') {
      const hit = (state.seerHistory[aiPlayerId] ?? []).find((h) => h.targetId === s.playerId);
      if (hit) score += hit.camp === 'wolf' ? 100 : -80;
    }
    if (role === 'detective_villager') {
      const hit = state.nightActions.detectiveResults[aiPlayerId];
      if (hit && hit.targetId === s.playerId) score += hit.camp === 'wolf' ? 100 : -80;
    }
    // 若還有其他選擇，盡量不要連續兩次投同一人
    if (m.lastVote === s.playerId && candidates.length > 1) score -= 0.4;
    if (score > bestScore) { bestScore = score; best = s; }
  }
  const target = best?.playerId ?? null;
  m.lastVote = target;
  return target;
}

// ---------------------------------------------------------------------------
// V8：AI 結構化認知與發言計畫
// 不是只靠 prompt：每個 AI 先從公開資訊建立信念（誰跳身分、誰指控誰、票型、
// 死亡、矛盾、未回答的質疑），再產生內部計畫（策略＋證據＋預期投票），
// 發言、投票、夜間行動、白天技能共用同一份認知，確保說一套做一套。
// 認知只用公開頻道＋自己合法私有資訊；不讀他人角色（狼隊友除外，見 privateBrief）。
// ---------------------------------------------------------------------------

interface Belief {
  playerId: string;
  score: number;
  reasons: string[];
  claimedRole: string | null;
  accusedBy: string[];
  defendedBy: string[];
  lastQuote: string | null;
  contradiction: string | null;
  votesCast: number[]; // 投過的座位號
  votesReceived: number;
  spoke: number;
}

interface AiPlan {
  strategy: 'interrogate' | 'defend' | 'reveal' | 'protect' | 'fake_claim' | 'push' | 'probe' | 'bus';
  targetId: string | null;
  evidence: string[];
  question: string | null;
  stanceTargetId: string | null;
  stanceReason: string;
  confidence: 'low' | 'medium' | 'high';
}

/**
 * 依 persona 固定權重：同樣證據，不同 AI 判斷不同（獨立思考，不是全場複製貼上）。
 * BX：改用 aiPersonas 依 traits 定的表（舊 hash 版殺老師攻擊性 > 爆豪、艾連最低，
 * 與人設相反；真人接管也吃到亂數權重，與中性 prompt 不一致）。
 */
function personaWeights(meId: string): { skepticism: number; aggression: number; trustClaim: number } {
  return personaWeightsFor(meId);
}

function shortQuote(text: string, max = 18): string {
  // 去掉嵌套引述內容，避免「他說『她說…』」式亂碼長句；只留本人說法。
  let t = text.replace(/「[^」]*」/g, '').replace(/『[^』]*』/g, '');
  t = t.replace(/\s+/g, '').replace(/[「」『』]/g, '').trim();
  if (!t) t = text.replace(/[「」『』]/g, '').replace(/\s+/g, '').trim();
  return t.length > max ? `${t.slice(0, max)}…` : t;
}

/** 資訊量→確定程度：早期/證據薄時不武斷。 */
function planConfidence(state: RoomState, tb: Belief | null | undefined, strategy: AiPlan['strategy']): AiPlan['confidence'] {
  if (strategy === 'reveal' || strategy === 'fake_claim') return 'high';
  const speeches = publicAggregate(state).publicSpeechCount;
  const score = tb?.score ?? 0;
  if (tb?.contradiction || score >= 7) return 'high';
  if (state.round <= 1 && speeches < 8) return 'low';
  if (score >= 3.5) return 'medium'; // DA：只有多人指控（風向）不升確定程度
  return speeches < 5 ? 'low' : 'medium';
}

/**
 * 認知評分：raw 聚合全場共用（ED 增量維護），這裡只做 per-AI 評分
 * （persona 權重＋自己的 suspicion＋排除自己指控），O(座位)。
 * 回傳全新 Belief 物件（陣列複製），呼叫端改動不污染聚合。
 */
function buildCognition(state: RoomState, meId: string): Map<string, Belief> {
  const m = memOf(meId);
  const w = personaWeights(meId);
  const agg = publicAggregate(state);
  const beliefs = new Map<string, Belief>();
  const add = (pid: string): void => {
    if (beliefs.has(pid)) return;
    const r = agg.raw.get(pid);
    beliefs.set(pid, {
      playerId: pid, score: 0, reasons: [],
      claimedRole: r?.claimedRole ?? null,
      accusedBy: r ? [...r.accusedBy] : [],
      defendedBy: r ? [...r.defendedBy] : [],
      lastQuote: r?.lastQuote ?? null,
      contradiction: r?.contradiction ?? null,
      votesCast: r ? [...r.votesCast] : [],
      votesReceived: r?.votesReceived ?? 0,
      spoke: r?.spoke ?? 0,
    });
  };
  // 順序與舊版一致：座位先、其餘依公開訊息首次出現順序（對跳名單順序靠它）
  for (const seat of state.seats) if (seat.playerId) add(seat.playerId);
  for (const pid of agg.raw.keys()) add(pid);

  // 對跳：兩人跳同一神職 → 兩邊都加分，逼他們對質
  const claimants = new Map<string, string[]>();
  for (const b of beliefs.values()) {
    if (b.claimedRole) claimants.set(b.claimedRole, [...(claimants.get(b.claimedRole) ?? []), b.playerId]);
  }

  for (const b of beliefs.values()) {
    let score = (m.suspicion.get(b.playerId) ?? 0) * 0.6;
    const reasons: string[] = [];
    // V17：我自己先前的指控不算證據（避免「已被我指控」式自我引用）；
    // 指控人數邊際遞減，避免一人被點名後全場跟票雪球。
    const accusers = b.accusedBy.filter((id) => id !== meId);
    if (accusers.length > 0) {
      score += (2.2 + Math.max(0, accusers.length - 1) * 0.7) * w.skepticism;
      reasons.push(`被 ${accusers.map((id) => seatLabel(state, id)).join('、')} 公開指控（指控本身只是風向、不是證據）`);
    }
    if (b.defendedBy.length > 0) {
      score -= b.defendedBy.length * 1.1;
      reasons.push(`被 ${b.defendedBy.map((id) => seatLabel(state, id)).join('、')} 保過`);
    }
    if (b.contradiction) { score += 6 * w.skepticism; reasons.push(b.contradiction); }
    if (b.claimedRole) {
      const rivals = (claimants.get(b.claimedRole) ?? []).filter((id) => id !== b.playerId);
      if (rivals.length > 0) {
        score += 4;
        reasons.push(`和 ${rivals.map((id) => seatLabel(state, id)).join('、')} 對跳${b.claimedRole}`);
      } else {
        score -= 3 * w.trustClaim;
        reasons.push(`公開跳${b.claimedRole}且沒人對跳`);
      }
    }
    if (b.spoke === 0 && state.round >= 2) { score += 1.5; reasons.push('到現在幾乎沒給過判斷'); }
    if (b.votesReceived >= 3) { score += 1; reasons.push(`上一輪吃到 ${b.votesReceived} 票`); }
    b.score = score;
    b.reasons = reasons;
  }
  return beliefs;
}

/** 還沒回答的質疑：別人點名問我、而我之後還沒發言。ED：查聚合候選，不全量重掃。 */
function unansweredQuestion(state: RoomState, meId: string): { fromId: string; text: string } | null {
  const me = state.seats.find((s) => s.playerId === meId);
  if (!me) return null;
  const agg = publicAggregate(state);
  const lastMine = agg.lastSpeechSeq.get(meId) ?? -1;
  const candidates = agg.questionsByTarget.get(meId) ?? [];
  for (let i = candidates.length - 1; i >= 0; i -= 1) {
    const q = candidates[i]!;
    if (q.seq <= lastMine) break;
    if (q.fromId === meId) continue;
    return { fromId: q.fromId, text: q.text };
  }
  return null;
}

/** 依認知挑目標（排除自己、死者；狼人不挑隊友；預言家查驗結果最高優先）。 */
function beliefTarget(
  state: RoomState, meId: string, role: RoleId | null, beliefs: Map<string, Belief>,
): Seat | null {
  const others = aliveOthers(state, meId);
  if (others.length === 0) return null;
  const camp = role ? campOf(role) : null;
  const small = state.config?.mode === 'small';
  let pool = others;
  if (camp === 'wolf' && !small) {
    const nonWolves = others.filter((s) => campOf(s.role as RoleId) !== 'wolf');
    if (nonWolves.length > 0) pool = nonWolves;
  }
  const m = memOf(meId);
  const scored: { seat: Seat; score: number }[] = [];
  for (const s of pool) {
    let h = 0;
    for (const ch of `${meId}:${s.playerId}`) h = (h * 31 + ch.charCodeAt(0)) % 997;
    let score = (beliefs.get(s.playerId!)?.score ?? 0) + ((h % 30) / 10 - 1.5);
    // 立場黏著：上一輪公開懷疑的對象還活著、沒有硬證據推翻時不亂換，
    // 避免每輪換一個人打（模擬量到跨輪翻轉率 88%，像沒立場）。
    if (m.lastStance?.targetId === s.playerId) score += 1.9;
    if (m.lastVote === s.playerId) score += 0.8;
    if (role === 'seer') {
      const hit = (state.seerHistory[meId] ?? []).find((h) => h.targetId === s.playerId);
      if (hit) score += hit.camp === 'wolf' ? 60 : -60;
    }
    if (role === 'detective_villager') {
      const hit = state.nightActions.detectiveResults[meId];
      if (hit && hit.targetId === s.playerId) score += hit.camp === 'wolf' ? 60 : -60;
    }
    if (small) {
      const info = parseSmallInfo(state, meId);
      if (info.knownWolfSeat === s.index) score += 60;
      if (info.knownGoodSeats.includes(s.index)) score -= 60;
      if (info.teammateSeats.includes(s.index)) score -= 60;
    }
    scored.push({ seat: s, score });
  }
  scored.sort((a, b) => b.score - a.score);
  const top = scored[0];
  if (!top) return null;
  // V17 防跟票雪球：最高分者只是被多人指控（無矛盾/對跳等硬證據）時，
  // 一部分 AI 依個性改盤第二嫌疑人，場面才像真人各有判斷。
  const tb = beliefs.get(top.seat.playerId!);
  const hardEvidence = !!tb?.contradiction || (role === 'seer' && top.score > 30);
  let h = 0;
  for (const ch of meId) h = (h * 31 + ch.charCodeAt(0)) % 997;
  if (!hardEvidence && (tb?.accusedBy.length ?? 0) >= 3 && scored[1] && h % 10 < 4) {
    return scored[1].seat;
  }
  return top.seat;
}

/** DA：立場理由優先用自己的證據（矛盾/票型/對跳），只有風向時明說缺證據。 */
function stanceReasonOf(tb: Belief | null | undefined): string | null {
  if (!tb) return null;
  const own = tb.reasons.find((r) => !r.includes('公開指控'));
  return own ?? (tb.reasons.length > 0 ? '目前只有別人指控的風向、還缺自己的證據' : null);
}

/** 發言前計畫：策略＋證據＋質疑＋預期投票。只在伺服器內部。 */
function planSpeech(state: RoomState, meId: string, role: RoleId | null): AiPlan {
  updateSuspicion(state, meId);
  const beliefs = buildCognition(state, meId);
  const m = memOf(meId);
  const camp = role ? campOf(role) : 'good';
  const target = beliefTarget(state, meId, role, beliefs);
  const tb = target ? beliefs.get(target.playerId!) : null;
  const evidence: string[] = [];
  if (target && tb) {
    if (tb.contradiction) evidence.push(`${seatLabel(state, target.playerId!)} ${tb.contradiction}`);
    // 引述只挑有實質內容的原話：泛稱／暫定句引了也沒證據價值，還顯得像複讀機。
    const quoteClean = tb.lastQuote ? shortQuote(tb.lastQuote, 40) : '';
    const quote = quoteClean.length >= 6
      && !/情報還不夠|先不下結論|還沒給出能驗證|暫定投|先聽.*回答|沒把握|還不敢斷定/.test(quoteClean)
      ? quoteClean : null;
    if (quote) evidence.push(`${seatLabel(state, target.playerId!)} 剛說「${shortQuote(quote)}」`);
    if (tb.votesCast.length > 0) {
      evidence.push(`${seatLabel(state, target.playerId!)} 上一輪票投了 ${tb.votesCast.at(-1)} 號`);
    }
    const accusers = tb.accusedBy.filter((id) => id !== meId);
    if (accusers.length > 0) evidence.push(`場上風向是 ${accusers.map((id) => seatLabel(state, id)).join('、')} 在指控他（要看他們的理由、不要直接跟）`);
    if (tb.claimedRole) evidence.push(`公開跳${tb.claimedRole}卻還沒給出可驗證的資訊`);
    if (tb.defendedBy.length > 0) {
      evidence.push(`一直被 ${tb.defendedBy.map((id) => seatLabel(state, id)).join('、')} 保著`);
    }
    for (const r of tb.reasons) if (!evidence.some((e) => e.includes(r.slice(0, 6)))) evidence.push(r);
  }
  // V17：不再把「昨夜出局者」當萬用證據塞進每句話（與目標無關、很機器）。

  // 1) 被質疑未回答 → 先回應質疑點，再反問對方
  const pending = unansweredQuestion(state, meId);
  if (pending && target) {
    const askerSeat = state.seats.find((s) => s.playerId === pending.fromId);
    return {
      strategy: 'defend', confidence: planConfidence(state, tb, 'defend'),
      targetId: pending.fromId,
      evidence: [`${seatLabel(state, pending.fromId)} 問我「${shortQuote(pending.text)}」`, ...evidence.filter((e) => !e.includes('剛說')).slice(0, 1)],
      question: askerSeat ? [
          `${askerSeat.index} 號，那你自己的身分和昨晚行動呢？`,
          `${askerSeat.index} 號，你先說你最信誰？`,
          `${askerSeat.index} 號，你這樣問我，你票要放哪？`,
        ][(askerSeat.index + state.round) % 3] : null,
      stanceTargetId: target.playerId,
      stanceReason: stanceReasonOf(tb) ?? '公開資訊最對不上',
    };
  }
  // 2) 預言家查到狼 → 揭露帶票；查到好人 → 保人並轉火
  if (role === 'seer' || role === 'detective_villager') {
    const hist = role === 'seer'
      ? (state.seerHistory[meId] ?? [])
      : (state.nightActions.detectiveResults[meId] ? [state.nightActions.detectiveResults[meId]!] : []);
    const wolfHit = [...hist].reverse().find((h) => h.camp === 'wolf'
      && state.seats.find((x) => x.playerId === h.targetId)?.alive === true);
    if (wolfHit) {
      return {
        strategy: 'reveal', confidence: planConfidence(state, tb, 'reveal'), targetId: wolfHit.targetId,
        evidence: [`我查驗 ${seatLabel(state, wolfHit.targetId)} 是狼`, ...evidence.slice(0, 2)],
        question: `${seatLabel(state, wolfHit.targetId)}，你要不要跳身分解釋？`,
        stanceTargetId: wolfHit.targetId, stanceReason: '查驗結果是狼',
      };
    }
    const goodHit = hist.find((h) => h.camp === 'good'
      && state.seats.find((x) => x.playerId === h.targetId)?.alive === true);
    if (goodHit && target && target.playerId !== goodHit.targetId) {
      return {
        strategy: 'protect', confidence: planConfidence(state, tb, 'protect'), targetId: target.playerId,
        evidence: [`${seatLabel(state, goodHit.targetId)} 我查過是好人`, ...evidence.slice(0, 2)],
        question: target ? `${target.index} 號，你推 ${seatLabel(state, goodHit.targetId)} 的理由是什麼？` : null,
        stanceTargetId: target.playerId, stanceReason: stanceReasonOf(tb) ?? '排除查過的好人後最可疑',
      };
    }
  }
  // 3) 狼人被眾人鎖定 → 悍跳預言家編查驗（記住編造內容，之後一致）
  const mine = beliefs.get(meId);
  if (camp === 'wolf' && state.config?.mode !== 'small' && target
    && ((mine?.accusedBy.length ?? 0) >= 3 || m.fakeClaim) && state.round >= 1) {
    if (!m.fakeClaim) m.fakeClaim = { targetId: target.playerId!, camp: 'wolf' };
    return {
      strategy: 'fake_claim', confidence: planConfidence(state, tb, 'fake_claim'), targetId: m.fakeClaim.targetId,
      evidence: [`我跳預言家：查 ${seatLabel(state, m.fakeClaim.targetId)} 是狼`, ...evidence.slice(0, 2)],
      question: `${seatLabel(state, m.fakeClaim.targetId)}，你敢不敢跟我對跳？`,
      stanceTargetId: m.fakeClaim.targetId, stanceReason: '悍跳查驗帶票',
    };
  }
  // 4) 一般盤問／推票／試探
  const strong = (tb?.score ?? 0) >= 4.5 || !!tb?.contradiction;
  return {
    strategy: camp === 'wolf' ? 'push' : strong ? 'interrogate' : 'probe',
    confidence: planConfidence(state, tb, camp === 'wolf' ? 'push' : strong ? 'interrogate' : 'probe'),
    targetId: target?.playerId ?? null,
    evidence: evidence.slice(0, 3),
    question: target
      ? (tb?.contradiction
        ? `${target.index} 號，你先解釋這兩句為什麼對不上？`
        : [
            `${target.index} 號，你昨晚做了什麼、今天想投誰？`,
            `${target.index} 號，你現在最信誰、為什麼？`,
            `${target.index} 號，你剛剛那句是認真的還是試反應？`,
            `${target.index} 號，你票會放哪？先講理由。`,
            `${target.index} 號，你覺得誰最不像好人？`,
          ][(target.index + state.round + meId.length) % 5])
      : null,
    stanceTargetId: target?.playerId ?? null,
    stanceReason: stanceReasonOf(tb) ?? '目前只有風向、還缺自己的證據',
  };
}

/** 發言品質閘門：沒點名、沒證據、沒立場、泛稱、重複 → 不合格。 */
function speechQualityOk(text: string, plan: AiPlan, m: AiMemory): boolean {
  if (!text || text.length < 10) return false;
  if (/第\s*\d+\s*次表態|我是\s*\d+\s*號\s/.test(text)) return false; // V17 機器式自報家門
  if (isRepeated(text, m)) return false;
  const hasSeat = /\d+\s*號/.test(text);
  const hasEvidence = text.includes('「') || /查|票|昨晚|昨夜|出局|跳|改口|矛盾|指控|保/.test(text);
  const hasStance = /投\s*\d+\s*號|先投|票他|票她|暫定/.test(text);
  if (plan.confidence === 'low' && /一定是狼|就是狼|不用猜|確定是狼|鐵狼/.test(text)) return false;
  const genericOnly = ['附和別人', '避開重點', '場面話', '帶風向', '先觀察', '再看看']
    .some((w) => text.includes(w)) && !text.includes('「');
  if (genericOnly) return false;
  if (plan.targetId && !hasSeat) return false;
  return hasEvidence && (hasStance || /？|\?/.test(text));
}

/** 測試／診斷用：某 AI 目前的認知與計畫摘要（不含他人角色）。 */
export function aiCognitionSnapshot(state: RoomState, aiPlayerId: string): {
  beliefs: { seat: string; score: number; reasons: string[]; claimedRole: string | null }[];
  plan: AiPlan;
} {
  const seat = state.seats.find((s) => s.playerId === aiPlayerId);
  const beliefs = buildCognition(state, aiPlayerId);
  return {
    beliefs: [...beliefs.values()]
      .filter((b) => b.playerId !== aiPlayerId)
      .map((b) => ({
        seat: seatLabel(state, b.playerId),
        score: Math.round(b.score * 10) / 10,
        reasons: b.reasons,
        claimedRole: b.claimedRole,
      }))
      .sort((a, b) => b.score - a.score),
    plan: planSpeech(state, aiPlayerId, seat?.role ?? null),
  };
}


/** persona 語氣開頭：共用 aiPersonas 的表，三款遊戲同一套（BX 前臥底是泛用開頭）。 */
function fallbackVoice(meId: string, salt: number): string {
  return personaFallbackVoice(meId, salt);
}

/**
 * BX notes 連續性：備援發言的立場寫回私有 notes（保留模型原筆記、上限 400 字），
 * 模型下一輪才知道備援剛講了什麼、投了誰，不會跟自己剛說的話打架。
 * 先前備援只更新 lastStance，notes 停在模型上次的版本。
 */
function noteFallbackStance(m: AiMemory, text: string): void {
  const merged = m.notes ? `${m.notes}｜${text}` : text;
  m.notes = merged.length > 400 ? merged.slice(merged.length - 400) : merged;
}

/**
 * 備援發言：計畫＋證據組句，句式依策略擴充、帶 persona 語氣，
 * 選句時避開自己與全場最近用過的句式骨架（模擬骨架重複率 32% → 目標明顯下降）。
 */
function fallbackLine(state: RoomState, meId: string, role: RoleId | null): string {
  const m = memOf(meId);
  const plan = planSpeech(state, meId, role);
  const targetSeat = plan.stanceTargetId
    ? state.seats.find((s) => s.playerId === plan.stanceTargetId) : null;
  const t = targetSeat ? `${targetSeat.index} 號` : null;
  const evAll = plan.evidence.filter(Boolean);
  let ph = 0;
  for (const ch of meId) ph = (ph * 31 + ch.charCodeAt(0)) % 997;
  const rotated = evAll.length > 1 ? [...evAll.slice(ph % evAll.length), ...evAll.slice(0, ph % evAll.length)] : evAll;
  const quoteEv = rotated.find((e) => e.includes('「'));
  const ev = quoteEv ? [quoteEv, ...rotated.filter((e) => e !== quoteEv)] : rotated;
  const evText = ev.slice(0, 2).join('；') || `${t ?? '他'} 到現在還沒給出能驗證的判斷`;
  const evOne = quoteEv ?? ev[0] ?? evText;
  const q = plan.question ?? '';
  const changed = m.lastStance && plan.stanceTargetId && m.lastStance.targetId !== plan.stanceTargetId
    && m.lastStance.round < state.round;
  const changeNote = changed
    ? `我改懷疑對象是因為${plan.stanceReason}，上一輪的判斷先收回。`
    : '';
  const sameStance = m.lastStance && plan.stanceTargetId
    && m.lastStance.targetId === plan.stanceTargetId && m.lastStance.round < state.round;
  const stanceNote = sameStance ? `我還是盯 ${t}。` : '';

  const frames: Record<AiPlan['strategy'], string[]> = {
    defend: [
      `先回答質疑：${evText}。我沒躲，${q}這輪我投 ${t}，理由是${plan.stanceReason}。`,
      `問我可以，但證據要對等。${evText}。${q}我先投 ${t}。`,
      `我直接講：${evText}。輪到你交代了，${q}這輪我投 ${t}。`,
      `不是，我剛剛不是那個意思。${evText}。${q}我票放 ${t}。`,
      `你問的我答了，換我問：${q}${evOne}，所以我投 ${t}。`,
      `把我當狼可以，票型先看清楚。${evText}。我這輪投 ${t}。`,
      `質疑我沒關係，${evOne}。${q}我投 ${t}，先把他盤完。`,
      `我躲什麼了？${evText}。${q}票我投 ${t}。`,
      `你盯我，我盯 ${t}：${evOne}。${q}我投 ${t}。`,
    ],
    reveal: [
      `我跳預言家，${evText}。${q}好人跟我集中投 ${t}，不要分票。`,
      `查驗結果我公開：${evText}。${t} 不解釋清楚，這輪就出他，我投 ${t}。`,
      `不用猜了，${evText}。誰保 ${t} 誰就要交代理由，我這輪投 ${t}。`,
      `我把資訊攤開了：${evText}。今晚我可能倒，票先集中 ${t}，我投他。`,
      `${evOne}，這是我查的。${t} 你要跳就跳，我票放 ${t}。`,
      `好人聽好，${evText}。分票就是幫狼，我投 ${t}。`,
      `查驗在這，${evOne}。好人別被假跳帶走，投 ${t}。`,
      `我報查驗：${evText}。${t} 不跳就出局，我投 ${t}。`,
      `預言家是我，${evOne}。集中投 ${t}，分票的我記著。`,
    ],
    protect: [
      `先保人再抓狼：${evText}。${q}我這輪投 ${t}。`,
      `${evText}，所以票不要浪費在查過的人身上。${q}我投 ${t}。`,
      `我把資訊攤開：${evText}。剩下最對不上的就是 ${t}，我投他。`,
      `查過的人先放一邊。${evOne}，${t} 你解釋一下，我暫投 ${t}。`,
      `別誤殺好人，${evText}。火力集中 ${t}，我投他。`,
      `${evText}。推查過的人的，理由要夠硬，不然我投 ${t}。`,
      `保人有依據：${evOne}。票轉向 ${t}，我投他。`,
      `別打查過的人，${evText}。${q}我投 ${t}。`,
      `好人先站穩，${evOne}。剩下 ${t} 最怪，我投他。`,
    ],
    fake_claim: [
      `我才是預言家，${evText}。${q}跟我投 ${t}，對跳的人自己站出來。`,
      `我是預言家，查驗我報了：${evText}。${t} 你要反駁就跳身分，不然這輪出你，我投 ${t}。`,
      `別被帶偏，我是預言家，${evText}。我這輪投 ${t}，保他的人我會記票型。`,
      `我是預言家，查的結果就是這樣：${evOne}。好人跟我投 ${t}。`,
      `${t}，我是預言家，查你不是一天兩天了。${evText}，我投 ${t}。`,
      `跳不跳隨你，我是預言家，查驗在這：${evText}。我投 ${t}。`,
      `預言家查驗：${evOne}。跟我投 ${t}，對跳的自己站出來。`,
      `我是預言家，${evText}。${t} 你解釋不了就出局，我投 ${t}。`,
      `查驗結果不改，${evOne}。好人投 ${t}，我先投。`,
    ],
    push: [
      `${evText}。${q}我這輪投 ${t}，大家別分票。`,
      `盤一下票型和發言，${evText}。${t} 不交代，我就投 ${t}。`,
      `我算過了：${evText}。留 ${t} 只會讓狼繼續躲，我投他。`,
      `${t}，${evText}。你解釋不了，我這票就放你身上，投 ${t}。`,
      `${t} 我越看越怪，${evOne}，這輪我投 ${t}。`,
      `別再各投各的了，${evText}。集中 ${t}，我先投。`,
      `我盯 ${t} 不是沒理由：${evText}。${q}我投他。`,
      `我先帶一票，${evOne}。投 ${t}，跟不跟看你們。`,
      `${t} 這條線最清楚：${evText}。我投 ${t}。`,
      `別被他唬住，${evOne}。${q}我投 ${t}。`,
      `盤到這裡答案很明顯，${evText}。投 ${t}。`,
    ],
    interrogate: [
      `${evText}。${q}答不出來，我這輪投 ${t}。`,
      `我抓一個矛盾點：${evText}。${q}我先投 ${t}。`,
      `${t}，${evText}。這不是感覺，是你自己說的話對不上，我投 ${t}。`,
      `先別急著帶票，${evText}。${q}我先投 ${t}。`,
      `等一下，${evText}。${q}我投 ${t}。`,
      `${t} 你先別喊冤，${evOne}。解釋完我再考慮改票，先投 ${t}。`,
      `我只問一件事：${q}${evOne}，所以我暫定投 ${t}。`,
      `${t}，我只抓一點：${evOne}。${q}我投 ${t}。`,
      `你講的跟票型對不上，${evText}。${q}我暫定投 ${t}。`,
      `先回答再喊冤，${evOne}。${q}答不好我投 ${t}。`,
      `我懷疑有依據，${evText}。${t}，${q}我投你。`,
    ],
    probe: [
      `現在情報還不夠，我還不敢斷定誰是狼。${evText}。${q}先聽 ${t} 回答，我暫定投 ${t}，有新資訊我會改。`,
      `剛開始我沒把握，先問清楚：${evText}。${q}如果 ${t} 答不上來我才會投他，目前只是暫定。`,
      `我先不下結論。${evText}。${t} 你先交代，聽完我再決定票放哪；暫定 ${t}。`,
      `嗯…${t} 你先講，我聽完再決定。暫定投 ${t} 啦。`,
      `我還沒想好，先盯一個：${evOne}。${q}暫定 ${t}。`,
      `第一輪別亂殺，${evText}。${t} 回答我，我再決定，暫投 ${t}。`,
      `情報太少，我先問人：${q}${evOne}，票先暫定投 ${t}。`,
      `我還在聽，先問 ${t}：${q}${evOne}，暫定投 ${t}。`,
      `沒把握就先探，${evText}。${t} 回答完我再改，暫投 ${t}。`,
      `第一輪資訊少，${evOne}。${q}我先暫定 ${t}。`,
      `我不亂斷定，${evText}。${t} 你先講，我暫定投你。`,
    ],
    bus: [
      `${evText}。就算他是我懷疑過的人，這輪我也投 ${t}，不保。`,
      `我不保人，${evOne}。票放 ${t}。`,
    ],
  };
  if (plan.confidence === 'low' && (plan.strategy === 'push' || plan.strategy === 'interrogate')) {
    frames[plan.strategy] = frames.probe;
  }
  const voice = fallbackVoice(meId, ph + m.said.length);
  const prefix = changeNote || stanceNote;
  const voiceFirst = (ph + m.said.length) % 2 === 0;
  const pool = (frames[plan.strategy] ?? frames.probe)
    .filter((x) => t && x.includes(t))
    .map((x) => {
      const base = prefix ? `${prefix}${x}` : x;
      // BX：語氣開頭隔次帶（淡帶、不每句演），直接加在候選句上不改變
      // 句式池大小與輪替落點；舊版只給 <55 字短句且排在無語氣版之後，
      // 模擬 9 人只有 1 人講得出自己的語氣、其餘全是同一台機器。
      return voice && voiceFirst ? `${voice}${base}` : base;
    });
  // 選句：輪替起點掃描，優先不重複且骨架沒在全場最近出現過的
  const start = pool.length ? (ph + m.said.length * 3 + state.round) % pool.length : 0;
  let line: string | null = null;
  for (let k = 0; k < pool.length; k += 1) {
    const cand = pool[(start + k) % pool.length]!;
    if (isRepeated(cand, m)) continue;
    if (globalRecentSkeletons.includes(skeletonOf(cand))) continue;
    line = cand;
    break;
  }
  if (!line) {
    line = pool.find((x) => !isRepeated(x, m))
      ?? `${evText}。${q}我票還是放 ${t}，先聽他怎麼回。`;
    if (isRepeated(line, m)) {
      const openers = [
        `${t}，我直說我還是不太信你。`, `我換個角度看，${t} 這邊還是最怪。`,
        `先不吵，${t} 你回答我一個問題就好。`, `嗯，我想了想還是卡在 ${t} 身上。`,
        `${t}，你剛剛的說法我越想越不對。`, `好啦我表態，${t} 這邊我過不去。`,
        `我不跟著喊，${t} 你自己講清楚。`, `等一下先聽 ${t} 講完，我再改票也不遲。`,
        `${t}，你先別急著辯護，聽我問完。`, `我把話放這，${t} 這邊我過不去。`,
      ];
      const idx = (m.said.length + globalRecentLines.length) % openers.length;
      const asks = [
        '你昨晚到底做了什麼？', '你最信誰，講理由。', '你票要放哪，先講。',
        '你身分敢不敢跳？', '你上一輪為什麼投那個人？', '你覺得誰在帶風向？',
      ];
      line = `${openers[idx]}${t}，${asks[(idx + state.round) % asks.length]}我暫定投 ${t}，理由是${plan.stanceReason}。`;
      if (isRepeated(line, m)) {
        line = `${openers[(idx + 3) % openers.length]}${evOne}。${t}，${asks[(idx + 2) % asks.length]}我投 ${t}。`;
      }
    }
  }
  if (plan.stanceTargetId) {
    m.intendedVote = plan.stanceTargetId;
    m.lastStance = { targetId: plan.stanceTargetId, round: state.round, reason: plan.stanceReason };
  }
  noteFallbackStance(m,
    `備援發言：第${state.round}輪${t ? `投${t}` : '未表態'}（${plan.stanceReason}；策略${plan.strategy}）`);
  m.strategiesUsed.push(plan.strategy);
  if (m.strategiesUsed.length > 20) m.strategiesUsed.splice(0, m.strategiesUsed.length - 20);
  remember(m, line);
  return line;
}

/**
 * 備援遺言：交代資訊＋指認懷疑＋提醒看票型，不再講「我這輪投誰」
 * （死人不能投票，舊版遺言 60% 還在講投票）。
 */
function fallbackLastWords(state: RoomState, meId: string, role: RoleId | null): string {
  const m = memOf(meId);
  const plan = planSpeech(state, meId, role);
  const targetSeat = plan.stanceTargetId
    ? state.seats.find((s) => s.playerId === plan.stanceTargetId) : null;
  const t = targetSeat ? `${targetSeat.index} 號` : null;
  const ev = plan.evidence.filter(Boolean).slice(0, 2).join('；');
  const camp = role ? campOf(role) : 'good';
  let line: string;
  if ((role === 'seer' || role === 'detective_villager')) {
    const hist = role === 'seer'
      ? (state.seerHistory[meId] ?? [])
      : (state.nightActions.detectiveResults[meId] ? [state.nightActions.detectiveResults[meId]!] : []);
    const wolfHit = [...hist].reverse().find((h) => h.camp === 'wolf');
    const goodHits = hist.filter((h) => h.camp === 'good')
      .map((h) => seatLabel(state, h.targetId)).join('、');
    line = wolfHit
      ? `我真的是查驗身分，${seatLabel(state, wolfHit.targetId)} 我查到是狼，別放過他。${goodHits ? `${goodHits} 我查過是好人，別誤殺。` : ''}剩下的看票型，保他的人記下來。`
      : `我是查驗身分，${goodHits ? `${goodHits} 我查過是好人，先保他們。` : '我還沒查到狼。'}${t ? `我最懷疑 ${t}，${ev || plan.stanceReason}。` : ''}你們接著盤，別分票。`;
  } else if (camp === 'wolf') {
    // 狼遺言誤導：把焦點推給好人、替隊友洗白
    line = t
      ? `我出局沒關係，但 ${t} 你們真的要看緊，${ev || '他的說法一直對不上'}。明天票別亂分，先處理 ${t}。`
      : '我就說到這裡，剩下的你們自己盤，票型會說話。';
  } else {
    const variants = [
      t ? `我先走一步。最懷疑 ${t}：${ev || plan.stanceReason}。明天先逼他交代，別讓他混過去。` : '我就說到這裡，你們看票型決定，別分票。',
      t ? `遺言就一句：盯緊 ${t}，${ev || '他的發言跟票型對不上'}。誰保他誰就有問題。` : '我沒查到什麼，剩下的交給你們，記得看誰跟票跟得最勤。',
      t ? `我倒了，但 ${t} 那邊我過不去，${ev || plan.stanceReason}。好人集中一點，別各投各的。` : '保重，剩下的靠你們了，發言前先想想誰在帶風向。',
      t ? `最後提醒：${t} 的票型和說法要對照看，${ev || '他改過立場'}。我先退場了。` : '我就到這裡，誰第一個帶節奏誰就多看兩眼。',
      t ? `我走了，${t} 交給你們：${ev || plan.stanceReason}。明天先盤他，別被帶偏。` : '剩下的自己盤，記得誰在保誰。',
      t ? `遺言不多，${t} 最可疑，${ev || '理由我講過了'}。好人加油，別分票。` : '我先退場，票型比嘴巴誠實。',
      t ? `最後一句：看緊 ${t}，${ev || plan.stanceReason}。誰急著轉移焦點，誰就有鬼。` : '保重，帶節奏的人多看兩眼。',
    ];
    let ph = 0;
    for (const ch of meId) ph = (ph * 31 + ch.charCodeAt(0)) % 997;
    line = variants[(ph + m.said.length) % variants.length]!;
  }
  if (isRepeated(line, m)) line = `${line}記得看票型，不要分票。`;
  // BX：遺言也帶 persona 語氣（舊版全員同一套句式，多人逐字相同）。
  let vh = 0;
  for (const ch of meId) vh = (vh * 31 + ch.charCodeAt(0)) % 997;
  const voice = fallbackVoice(meId, vh + m.said.length);
  if (voice && !line.startsWith(voice)) line = `${voice}${line}`;
  noteFallbackStance(m, `備援遺言：第${state.round}輪${t ? `指認${t}` : '未指認'}（${plan.stanceReason}）`);
  remember(m, line);
  return line;
}

/**
 * 輕量討論備援：舊版無模型時全場沉默（模擬沉默率 100%），討論等於不存在。
 * 新版依初始牌與夜間合法資訊表態／提問；已講多次且沒人問自己時才沉默。
 * 只用初始牌判斷身分，不讀最終牌（可能已被換走，自己不知道）。
 */
function fallbackSmallDiscuss(state: RoomState, meId: string): AiDecision {
  const m = memOf(meId);
  const initialRole = smallInitialRole(state, meId);
  // EW：強盜換到狼牌就是狼，要照狼演（假跳村民／預言家），
  // 不能再用初始牌陣營公開跳強盜。被換走而不知情者仍照初始牌演。
  const camp = smallEffectiveCamp(state, meId) === 'wolf' ? 'wolf' : roleCampOf(initialRole);
  const spoken = publicAggregate(state).raw.get(meId)?.spoke ?? 0;
  const pending = unansweredQuestion(state, meId);
  if (spoken >= 3 && !pending) return { source: 'fallback', speech: null };
  if (spoken >= 2 && !pending && (m.said.length % 2 === 0)) {
    return { source: 'fallback', speech: null };
  }
  const plan = planSpeech(state, meId, (initialRole as RoleId | null) ?? null);
  const smallInfo = parseSmallInfo(state, meId);
  // 預言家查到狼：立場直接鎖定查驗對象（換牌可能改變最終牌面，但這是手上最硬的資訊）
  if (smallInfo.knownWolfSeat !== null && camp !== 'wolf') {
    const wolfSeat = state.seats.find((s) => s.index === smallInfo.knownWolfSeat);
    if (wolfSeat?.playerId) {
      plan.stanceTargetId = wolfSeat.playerId;
      plan.stanceReason = '我夜裡查到他是狼';
    }
  }
  const targetSeat = plan.stanceTargetId
    ? state.seats.find((s) => s.playerId === plan.stanceTargetId) : null;
  const t = targetSeat ? `${targetSeat.index} 號` : null;
  const ev = plan.evidence.filter(Boolean)[0] ?? '';
  const info = smallView(state).smallNightInfo?.[meId] ?? [];
  const roleName = roleNameOf(initialRole);
  let ph = 0;
  for (const ch of meId) ph = (ph * 31 + ch.charCodeAt(0)) % 997;
  const voice = fallbackVoice(meId, ph + spoken);
  let line: string;
  if (pending) {
    const asker = state.seats.find((s) => s.playerId === pending.fromId);
    line = `${voice}你問我「${shortQuote(pending.text)}」，我先講我的：我是${camp === 'wolf' ? '村民' : roleName}。${t ? `我現在最懷疑 ${t}${ev ? `，${ev}` : ''}，暫定投他。` : ''}${asker ? `${asker.index} 號，那你夜裡知道什麼？` : ''}`;
  } else if (smallInfo.knownWolfSeat !== null && camp !== 'wolf' && t) {
    const variants = [
      `${voice}我跳預言家，我夜裡查了 ${t}，他是狼。票集中 ${t}，別分票。`,
      `${voice}資訊我直接報：${t} 是我查到的狼。誰保他誰講理由，我投 ${t}。`,
      `${voice}我是預言家，查驗結果 ${t} 是狼（換牌的人如果動過他，現在講）。我票放 ${t}。`,
    ];
    line = variants[(ph + spoken) % variants.length]!;
  } else if (spoken === 0) {
    // 第一句先報身分（狼假裝村民／神職），再丟問題或立場
    const claim = camp === 'wolf'
      ? (ph % 3 === 0 ? '預言家' : '村民')
      : roleName;
    const claimNote = claim === '預言家' && info.length > 0
      ? `，我夜裡有看到東西，先不全講`
      : claim === '預言家' ? '，我看過中央牌，先聽你們報' : '';
    const asks = [
      '你先講你夜裡做了什麼，我再決定信不信你。',
      '你報一下身分，夜裡有沒有動過誰？',
      '你最懷疑誰？先講理由。',
      '你夜裡看到什麼，敢不敢講？',
    ];
    const ask = asks[(ph + (targetSeat?.index ?? 0)) % asks.length]!;
    const openers = [
      `我先報，我是${claim}${claimNote}。`,
      `我這邊是${claim}${claimNote}，先講清楚。`,
      `身分先攤：${claim}${claimNote}。`,
      `我不藏，我是${claim}${claimNote}。`,
    ];
    const opener = openers[ph % openers.length]!;
    line = t
      ? `${voice}${opener}${t}，${ask}`
      : `${voice}${opener}大家依序報身分，誰跳誰要交代清楚。`;
  } else {
    const variants = t ? [
      `${voice}${ev ? `${ev}。` : ''}我暫定投 ${t}，${t} 你有什麼要反駁的現在講。`,
      `${voice}聽到現在，我想投 ${t}。${ev ? `${ev}，` : ''}誰保他誰講理由。`,
      `${voice}${t}，你剛剛的說法我還沒信。${plan.question ?? '你夜裡到底做了什麼？'}答不好我投你。`,
      `${voice}我立場不變，還是盯 ${t}。${ev ? `${ev}。` : ''}有新資訊的人現在報，別藏到投票。`,
      `${voice}換牌的人講清楚沒？沒講的我先懷疑，暫定投 ${t}。`,
      `${voice}${t}，你報的身分跟發言對不起來，我先投你這邊。`,
      `${voice}別只喊冤，${t} 你把夜裡行動講完整，講不完整我投你。`,
      `${voice}我聽完一輪了，${t} 最怪，${ev ? `${ev}，` : ''}我投 ${t}。`,
    ] : [
      `${voice}大家把夜裡資訊報一報，藏資訊的人我會先懷疑。`,
      `${voice}誰換過牌、看過牌，現在講清楚，投票前不講就當有鬼。`,
    ];
    line = variants[(ph + spoken * 2) % variants.length]!;
  }
  if (isRepeated(line, m)) {
    line = t
      ? `${voice}${t}，我還是卡在你身上，你先回答大家的問題，我暫定投你。`
      : `${voice}我先聽，誰有資訊誰先報，別等投票才講。`;
  }
  if (plan.stanceTargetId) {
    m.intendedVote = plan.stanceTargetId;
    m.lastStance = { targetId: plan.stanceTargetId, round: state.round, reason: plan.stanceReason };
  }
  noteFallbackStance(m,
    `備援討論：${t ? `暫定投${t}` : '未表態'}（${plan.stanceReason}）`);
  remember(m, line);
  return {
    source: 'fallback',
    speech: line,
    intendedVoteSeat: targetSeat?.index ?? null,
  };
}


// ---------------------------------------------------------------------------
// V20：AI 大腦重做 —— aiDecide 統一決策接口
// 所有判斷由模型決定；程式只組合法選項、組上下文、驗證回傳、（呼叫端）執行。
// 模型失敗／回傳不合法 → 舊 fallback 邏輯，並標 source:'fallback' 與計數。
// ---------------------------------------------------------------------------

export type AiDecisionType =
  | 'speech' | 'last_words' | 'vote' | 'night' | 'hunter' | 'small_night' | 'small_discuss';

export interface AiDecision {
  source: 'model' | 'fallback';
  /** speech/last_words 必有文字；small_discuss 可為 null（沉默）。 */
  speech?: string | null;
  /** vote：座位號，或 null＝棄票。 */
  voteSeat?: number | null;
  /** speech 附帶的預計投票（僅參考，投票時模型仍可改）。 */
  intendedVoteSeat?: number | null;
  /** night/small_night 動作名（見 legalLines 列出的字串）。 */
  action?: string | null;
  targetSeat?: number | null;
  /** cupid 兩人、troublemaker 兩人。 */
  targetSeats?: number[] | null;
  /** 輕量獨狼看中央牌 0..2。 */
  centerIndex?: number | null;
  /** 輕量預言家看兩張中央牌。 */
  centerIndexes?: number[] | null;
  /** speech 決策可附帶的白天技能，模型自己決定用不用。 */
  daySkill?: {
    type: 'KNIGHT_DUEL' | 'ELDER_SILENCE' | 'WHITE_WOLF_EXPLODE' | 'GHOST_TALK';
    targetSeat: number | null;
  } | null;
  /** 模型寫給未來自己的私有筆記（已截斷 400 字並存入記憶）。 */
  notes?: string;
}

type AiModelFn = (
  system: string,
  user: string,
  opts: { maxOutputTokens: number; thinkingBudget: number },
) => Promise<string | null>;

let aiModelForTest: AiModelFn | null = null;

/** 測試注入 mock 模型；傳 null 恢復真實 Gemini 呼叫。 */
export function setAiModelForTest(fn: AiModelFn | null): void {
  aiModelForTest = fn;
}

interface AiUsageStats {
  calls: number;
  /** 實際打到模型的次數（含 parse 失敗的重呼叫）；calls 是決策數，兩者分開計。 */
  modelCalls: number;
  fallbacks: number;
  byType: Record<string, number>;
  fallbackReasons: Record<string, number>;
  /** DA：發言品質（假引文/逐字重複）觸發的修正重呼叫次數。 */
  qualityRetries: number;
  /** DA：重呼叫後仍有假引文、程式剝掉引號的次數（不走備援）。 */
  qualityRepairs: number;
}

const aiUsage: AiUsageStats = { calls: 0, modelCalls: 0, fallbacks: 0, byType: {}, fallbackReasons: {}, qualityRetries: 0, qualityRepairs: 0 };

export function getAiUsageStats(): AiUsageStats {
  return {
    calls: aiUsage.calls,
    modelCalls: aiUsage.modelCalls,
    fallbacks: aiUsage.fallbacks,
    byType: { ...aiUsage.byType },
    fallbackReasons: { ...aiUsage.fallbackReasons },
    qualityRetries: aiUsage.qualityRetries,
    qualityRepairs: aiUsage.qualityRepairs,
  };
}

export function resetAiUsageStats(): void {
  aiUsage.calls = 0;
  aiUsage.modelCalls = 0;
  aiUsage.fallbacks = 0;
  aiUsage.byType = {};
  aiUsage.fallbackReasons = {};
  aiUsage.qualityRetries = 0;
  aiUsage.qualityRepairs = 0;
}

/** 模型呼叫併發上限 2（排隊），控制 API 用量與避免同時打爆額度。 */
const AI_MAX_CONCURRENT = 2;
let aiActiveCalls = 0;
const aiCallQueue: (() => void)[] = [];

const AI_QUEUE_MAX = 24;
async function withAiSemaphore<T>(fn: () => Promise<T>): Promise<T> {
  if (aiActiveCalls >= AI_MAX_CONCURRENT) {
    // DZ：佇列無上限時斷線/重連 churn 可灌爆，過期決策還會逐一打模型燒額度。
    // 滿了直接拋錯，呼叫端 aiDecide catch 後走備援，不卡局。
    if (aiCallQueue.length >= AI_QUEUE_MAX) throw new Error('ai_queue_full');
    await new Promise<void>((resolve) => aiCallQueue.push(resolve));
  }
  aiActiveCalls += 1;
  try {
    return await fn();
  } finally {
    aiActiveCalls -= 1;
    const next = aiCallQueue.shift();
    if (next) next();
  }
}

// ---- 輕量模式欄位以結構化選用存取，避免與輕量模式實作的編譯順序耦合 ----

interface SmallStateView {
  centerCards?: string[];
  smallNightStep?: string;
  smallNightInfo?: Record<string, string[]>;
  smallInitialRoles?: Record<string, string>;
}

function smallView(state: RoomState): SmallStateView {
  return state as unknown as SmallStateView;
}

function isSmall(state: RoomState): boolean {
  return state.config?.mode === 'small';
}

/** 輕量模式自己的初始牌（夜間依初始牌行動；最終牌可能已被換走，自己不知道）。 */
function smallInitialRole(state: RoomState, playerId: string): string | null {
  const init = smallView(state).smallInitialRoles?.[playerId];
  if (init) return init;
  return state.seats.find((x) => x.playerId === playerId)?.role ?? null;
}

/** 上下文裡「自己的角色」：輕量用初始牌（不可洩漏最終牌），派對用當前角色。 */
function contextRole(state: RoomState, playerId: string): string | null {
  if (isSmall(state)) return smallInitialRole(state, playerId);
  return state.seats.find((x) => x.playerId === playerId)?.role ?? null;
}

function seatByIndex(state: RoomState, index: number): Seat | undefined {
  return state.seats.find((x) => x.index === index);
}

function seatIndexOf(state: RoomState, playerId: string | null | undefined): number | null {
  if (!playerId) return null;
  return state.seats.find((x) => x.playerId === playerId)?.index ?? null;
}

function aliveOtherSeats(state: RoomState, meId: string): Seat[] {
  return livingPlayers(state).filter((x) => x.playerId !== meId);
}

function seatListText(seats: Seat[]): string {
  return seats.length > 0
    ? seats.map((x) => `${x.index} 號 ${x.nickname ?? ''}`.trim()).join('、')
    : '（無）';
}

/** 把模型回傳的座位值正規化成整數；不合法回 undefined，null 回 null。 */
function asSeatNumber(v: unknown): number | null | undefined {
  if (v === null || v === undefined) return null;
  const n = typeof v === 'string' && v.trim() !== '' ? Number(v) : v;
  if (typeof n !== 'number' || !Number.isInteger(n)) return undefined;
  return n;
}

function asSeatArray(v: unknown): number[] | null | undefined {
  if (v === null || v === undefined) return null;
  if (!Array.isArray(v)) return undefined;
  const out: number[] = [];
  for (const item of v) {
    const n = asSeatNumber(item);
    if (n === undefined || n === null) return undefined;
    out.push(n);
  }
  return out;
}

function cleanSpeech(v: unknown): string | null {
  if (typeof v !== 'string') return null;
  // 零寬字元/控制字元先清掉：只有這些的「發言」畫面上是空白訊息，視同無效。
  let t = v.replace(/[\u200B-\u200D\uFEFF\u0000-\u001F\u007F]/g, ' ')
    .replace(/\s*\n\s*/g, ' ').trim().replace(/^["'「『]+|["'」』]+$/g, '').trim();
  if (!t) return null;
  if (t.length > 200) t = `${t.slice(0, 199)}…`;
  return t;
}

// ---- 合法選項（程式組清單寫進 prompt，驗證時用同一套池子）----

function votePool(state: RoomState, meId: string): Seat[] {
  if (state.idiotRevealed[meId]) return []; // 白痴翻牌後無投票權，只能棄票
  const others = aliveOtherSeats(state, meId);
  if (state.phase === 'EXILE_PK') {
    return others.filter((x) => state.pkCandidates.includes(x.playerId!));
  }
  return others;
}

interface DaySkillOption {
  type: NonNullable<AiDecision['daySkill']>['type'];
  label: string;
  targets: Seat[];
  allowNullTarget: boolean;
}

function daySkillOptions(state: RoomState, meId: string): DaySkillOption[] {
  if (state.phase !== 'DAY_SPEECH' || isSmall(state)) return [];
  const seat = state.seats.find((x) => x.playerId === meId);
  if (!seat?.role || seat.alive !== true) return [];
  const others = aliveOtherSeats(state, meId);
  const out: DaySkillOption[] = [];
  if (seat.role === 'knight' && !state.knightDuelUsed[meId]) {
    out.push({ type: 'KNIGHT_DUEL', label: '騎士決鬥（決鬥到狼對方出局、決鬥到好人你出局，用完就沒了）', targets: others, allowNullTarget: false });
  }
  if (seat.role === 'elder' && !state.elderSilenceUsed[meId]) {
    out.push({ type: 'ELDER_SILENCE', label: '長老禁言（指定一人下一輪不能發言，用完就沒了）', targets: others, allowNullTarget: false });
  }
  if (seat.role === 'ghost' && !state.ghostUsed[meId] && state.ghostPair === null) {
    const dead = state.seats.filter((x) => x.playerId && x.playerId !== meId && x.alive === false);
    if (dead.length > 0) {
      out.push({ type: 'GHOST_TALK', label: '幽靈喚醒（喚醒一名已出局玩家私聊，用完就沒了）', targets: dead, allowNullTarget: false });
    }
  }
  if (seat.role === 'white_wolf_king' && !state.whiteWolfExploded) {
    out.push({ type: 'WHITE_WOLF_EXPLODE', label: '白狼王自爆（你出局並可帶走一人或不帶，立即入夜、無遺言）', targets: others, allowNullTarget: true });
  }
  return out;
}

interface NightSpec {
  role: string | null;
  /** 單一目標型動作名（kill/guard/check/jail/curse），null 代表非單一目標型。 */
  action: string | null;
  actionLabel: string;
  targets: Seat[];
  kind: 'single' | 'witch' | 'cupid' | 'skip_only';
}

function nightSpec(state: RoomState, meId: string): NightSpec {
  const seat = state.seats.find((x) => x.playerId === meId);
  const role = seat?.role ?? null;
  const others = aliveOtherSeats(state, meId);
  const na = state.nightActions;
  if (!role) return { role, action: null, actionLabel: '無夜間行動', targets: [], kind: 'skip_only' };
  if (roleCampOf(role) === 'wolf') {
    const targets = others.filter((x) => roleCampOf(x.role) !== 'wolf');
    return {
      role, action: 'kill', targets, kind: 'single',
      actionLabel: role === 'wolf_beauty'
        ? '刀人（你選的目標同時是你今晚魅惑的對象：你出局時他會殉情；狼隊多數決決定最終刀誰）'
        : '刀人（狼隊多數決決定最終刀誰）',
    };
  }
  switch (role) {
    case 'guard':
      return {
        role, action: 'guard', kind: 'single',
        actionLabel: '守護一人（他今晚免疫狼刀；不可連守上一晚守的人）',
        targets: others.filter((x) => x.playerId !== na.lastGuardTarget),
      };
    case 'seer':
      return { role, action: 'check', kind: 'single', actionLabel: '查驗一人陣營（結果只有你知道；隱狼會顯示好人）', targets: others };
    case 'detective_villager':
      if (state.detectiveUsed[meId]) {
        return { role, action: null, actionLabel: '偵探查驗已用掉，今晚無行動', targets: [], kind: 'skip_only' };
      }
      return { role, action: 'check', kind: 'single', actionLabel: '偵探查驗一人陣營（每局一次；不查驗也會把這次機會用掉）', targets: others };
    case 'witch':
      return { role, action: null, actionLabel: '用藥', targets: others, kind: 'witch' };
    case 'jailer':
      return {
        role, action: 'jail', kind: 'single',
        actionLabel: '關押一人（他今晚技能無效且免疫狼刀；不可連關上一晚關的人）',
        targets: others.filter((x) => x.playerId !== na.lastJailTarget),
      };
    case 'crow':
      return { role, action: 'curse', kind: 'single', actionLabel: '詛咒一人（明天投票時他被投的話得票額外加 1）', targets: others };
    case 'cupid':
      if (state.round === 1 && !state.lovers) {
        return { role, action: 'link', actionLabel: '連結兩人為情侶（一方出局另一方殉情；可以包含你自己）', targets: livingPlayers(state), kind: 'cupid' };
      }
      return { role, action: null, actionLabel: '情侶已連結或非第一夜，今晚無行動', targets: [], kind: 'skip_only' };
    default:
      return { role, action: null, actionLabel: '你的角色今晚沒有夜間行動', targets: [], kind: 'skip_only' };
  }
}

interface SmallNightSpec {
  step: string;
  initialRole: string | null;
  /** 合法 action 字串清單。 */
  actions: string[];
  others: Seat[];
  loneWolf: boolean;
}

function smallNightSpec(state: RoomState, meId: string): SmallNightSpec {
  const step = String(smallView(state).smallNightStep ?? 'done').toLowerCase();
  const initialRole = smallInitialRole(state, meId);
  const others = seatedPlayers(state).filter((x) => x.playerId !== meId && x.alive !== false);
  // 獨狼判定：初始牌為狼的在座玩家只有自己（中央的狼不算；狼本來就互認，
  // 「只有我醒來」是狼合法知道的資訊，合法選項揭露這點不算洩漏）。
  const init = smallView(state).smallInitialRoles;
  const wolfCount = seatedPlayers(state).filter((x) => {
    const r = init?.[x.playerId!] ?? x.role;
    return r === 'werewolf';
  }).length;
  const loneWolf = initialRole === 'werewolf' && wolfCount <= 1;
  let actions: string[] = ['skip'];
  if (step === 'wolf' && initialRole === 'werewolf') {
    actions = loneWolf ? ['wolf_peek_center', 'skip'] : ['skip'];
  } else if (step === 'seer' && initialRole === 'seer') {
    actions = ['seer_peek_player', 'seer_peek_center'];
  } else if (step === 'robber' && initialRole === 'robber') {
    actions = ['robber_swap', 'skip'];
  } else if (step === 'troublemaker' && initialRole === 'troublemaker') {
    actions = ['troublemaker_swap', 'skip'];
  }
  return { step, initialRole, actions, others, loneWolf };
}

/** 合法選項清單（寫進 prompt；座位一律列座位號）。 */
function legalLines(state: RoomState, meId: string, type: AiDecisionType): string[] {
  const lines: string[] = [];
  if (type === 'speech' || type === 'last_words') {
    lines.push('- speech：你要說的話（必填，口語、像真人，長度自然）。');
    if (type === 'speech') {
      lines.push(`- intendedVoteSeat：你目前預計投票的座位（可選 ${seatListText(aliveOtherSeats(state, meId))}），或 null＝還沒決定／傾向棄票。`);
      const skills = daySkillOptions(state, meId);
      if (skills.length > 0) {
        for (const sk of skills) {
          lines.push(`- daySkill（可選，用不用你決定）：{"type":"${sk.type}","targetSeat":座位號${sk.allowNullTarget ? '或 null' : ''}}＝${sk.label}；目標可選 ${seatListText(sk.targets)}。不用就填 null。`);
        }
      } else {
        lines.push('- daySkill：你現在沒有可用的白天技能，填 null。');
      }
    }
    return lines;
  }
  if (type === 'small_discuss') {
    lines.push('- speech：你要說的話，或 null＝這一輪先沉默聽別人說（沒新資訊、沒要質疑或表態的人時，沉默比洗版好）。');
    return lines;
  }
  if (type === 'vote') {
    const pool = votePool(state, meId);
    if (state.idiotRevealed[meId]) {
      lines.push('- voteSeat：你已翻牌、沒有投票權，只能填 null（棄票）。');
    } else if (state.phase === 'EXILE_PK') {
      lines.push(`- voteSeat：PK 只能投候選人 ${seatListText(pool)}，或 null＝棄票。`);
    } else {
      lines.push(`- voteSeat：可投存活的其他玩家 ${seatListText(pool)}，或 null＝棄票（棄票是合法選擇，情報不足或不想誤殺時可以用，但棄票也可能放走狼）。`);
    }
    return lines;
  }
  if (type === 'hunter') {
    lines.push(`- targetSeat：可開槍帶走存活的其他玩家 ${seatListText(aliveOtherSeats(state, meId))}，或 null＝不開槍。`);
    return lines;
  }
  if (type === 'night') {
    const spec = nightSpec(state, meId);
    if (spec.kind === 'skip_only') {
      lines.push(`- action："skip"（${spec.actionLabel}），targetSeat 填 null。`);
    } else if (spec.kind === 'witch') {
      const na = state.nightActions;
      const victimSeat = seatIndexOf(state, na.wolfTarget);
      if (!na.witchSaveUsed && na.wolfTarget && victimSeat !== null) {
        lines.push(`- action："save"＝用解藥救今晚被刀的 ${victimSeat} 號（targetSeat 填 ${victimSeat}）。`);
      } else {
        lines.push(`- action："save" 不可用（${na.witchSaveUsed ? '解藥已用掉' : '今晚沒人被刀'}）。`);
      }
      if (!na.witchPoisonUsed) {
        lines.push(`- action："poison"＝用毒藥毒殺一人，targetSeat 可選 ${seatListText(spec.targets)}。`);
      } else {
        lines.push('- action："poison" 不可用（毒藥已用掉）。');
      }
      lines.push('- action："skip"＝今晚不用藥（藥留著之後用；同夜本來就不可同時用兩瓶）。');
    } else if (spec.kind === 'cupid') {
      lines.push(`- action："link"，targetSeats 填兩個不同存活玩家的座位號（可選 ${seatListText(spec.targets)}，可以包含你自己）＝${spec.actionLabel}。`);
      lines.push('- action："skip"＝不連結情侶（之後就沒機會了）。');
    } else {
      lines.push(`- action："${spec.action}"，targetSeat 可選 ${seatListText(spec.targets)}＝${spec.actionLabel}。`);
      lines.push('- action："skip"，targetSeat 填 null＝今晚不行動。');
    }
    return lines;
  }
  // small_night
  const spec = smallNightSpec(state, meId);
  for (const a of spec.actions) {
    if (a === 'wolf_peek_center') lines.push('- action："wolf_peek_center"，centerIndex 填 0、1 或 2＝你是獨狼，可偷看一張中央牌。');
    else if (a === 'seer_peek_player') lines.push(`- action："seer_peek_player"，targetSeat 可選 ${seatListText(spec.others)}＝查看一名玩家的牌。`);
    else if (a === 'seer_peek_center') lines.push('- action："seer_peek_center"，centerIndexes 填兩個不同的 0～2＝查看兩張中央牌。');
    else if (a === 'robber_swap') lines.push(`- action："robber_swap"，targetSeat 可選 ${seatListText(spec.others)}＝與他交換牌並查看你的新牌（換完你的陣營可能就變了）。`);
    else if (a === 'troublemaker_swap') lines.push(`- action："troublemaker_swap"，targetSeats 填兩個不同其他玩家的座位號（可選 ${seatListText(spec.others)}）＝交換他們兩人的牌，你不看內容。`);
    else if (a === 'skip') {
      lines.push(spec.step === 'wolf' && spec.initialRole === 'werewolf' && !spec.loneWolf
        ? '- action："skip"＝你和狼隊友已互認（見私有資訊），這一步沒有其他行動。'
        : '- action："skip"＝這一步不行動。');
    }
  }
  if (spec.actions.length === 1 && spec.actions[0] === 'skip'
    && !(spec.step === 'wolf' && spec.initialRole === 'werewolf')) {
    lines.push('（這一步不是你的行動步驟，或你沒有可做的事，直接 skip。）');
  }
  return lines;
}

// ---- 規則簡報 ----

const SMALL_ROLE_DESC: Record<string, string> = {
  werewolf: '夜間與另一隻狼互認；若你是獨狼（另一張狼在中央），可偷看一張中央牌。最終牌是狼就是狼陣營。',
  seer: '夜間可查看一名玩家的牌，或查看兩張中央牌。',
  robber: '夜間可與一名玩家交換牌並查看自己的新牌，也可以不換。結算依最終牌面陣營。',
  troublemaker: '夜間可交換另外兩名玩家的牌，自己不看內容，也可以不換。被換的人不會被通知。',
  villager: '夜間沒有行動，靠討論與投票找狼。',
};

function partyRulesText(state: RoomState): string {
  const configLines: string[] = [];
  const pub = state.publicRoleConfig.filter((r) => r.count > 0);
  const fromConfig = (state.config?.roles ?? []).filter((r) => r.count > 0);
  if (pub.length > 0) {
    for (const r of pub) configLines.push(`- ${r.name} ×${r.count}：${roleDescOf(r.roleId)}`);
  } else if (fromConfig.length > 0) {
    for (const r of fromConfig) configLines.push(`- ${roleNameOf(r.roleId)} ×${r.count}：${roleDescOf(r.roleId)}`);
  } else {
    configLines.push('- （本局配置未公開，依場上資訊推論。）');
  }
  return [
    '【規則簡報｜派對模式】',
    '流程：夜晚依序行動（獄卒關押 → 守衛守護／丘比特連結情侶（僅第一夜）／烏鴉詛咒 → 狼隊共同刀人（狼美人選的目標同時是魅惑對象）→ 女巫用藥 → 預言家／偵探查驗）→ 天亮公告出局者 → 白天依序輪流發言（每人一輪）→ 同時投票放逐（可棄票；平票進入 PK 只投候選人再投一次）→ 出局者遺言／獵人或狼王開槍 → 進入下一夜，直到分出勝負。',
    '勝負：狼人全部出局＝好人勝；所有非狼玩家出局＝狼勝；存活恰剩 2 人且是 1 狼＋1 神職時直接判狼勝（避免 1:1 僵局；1 狼＋1 村民不直接判，照常進行）。',
    '要點：情侶一方出局另一方殉情；被關押者當夜技能無效且免疫狼刀；守衛與獄卒不可連續兩晚選同一人；女巫解藥只能救當夜被刀者、同夜不可同時用兩瓶；白痴被放逐第一次翻牌免死但失去投票權；獵人／狼王被刀或被放逐可開槍（被毒、殉情、自爆不可）；白狼王白天可自爆帶人；騎士白天可決鬥一次；查驗只分狼／非狼，隱狼查驗顯示好人。',
    '【本局角色配置（公開；只知道板子組成，不知道誰拿什麼）】',
    ...configLines,
  ].join('\n');
}

function smallRulesText(state: RoomState): string {
  const n = seatedPlayers(state).length;
  const pub = state.publicRoleConfig.filter((r) => r.count > 0);
  const deckLines = pub.length > 0
    ? pub.map((r) => `- ${r.name} ×${r.count}：${SMALL_ROLE_DESC[r.roleId] ?? roleDescOf(r.roleId)}`)
    : [
      `- 狼人 ×2：${SMALL_ROLE_DESC.werewolf}`,
      `- 預言家 ×1：${SMALL_ROLE_DESC.seer}`,
      `- 強盜 ×1：${SMALL_ROLE_DESC.robber}`,
      `- 搗蛋鬼 ×1：${SMALL_ROLE_DESC.troublemaker}`,
      `- 村民 ×${Math.max(0, n - 2)}：${SMALL_ROLE_DESC.villager}`,
    ];
  const discussSeconds = (state.config as unknown as Record<string, unknown> | null)?.smallDiscussSeconds;
  return [
    '【規則簡報｜輕量模式（One Night 式）】',
    `牌組共 ${n + 3} 張（玩家 ${n} 人＋中央 3 張沒人拿）。只打一夜一天：夜間依序行動（狼互認，獨狼可看一張中央牌 → 預言家查看 → 強盜可交換並看新牌 → 搗蛋鬼可交換另外兩人）→ 天亮自由交叉討論${typeof discussSeconds === 'number' ? `（約 ${discussSeconds} 秒）` : ''} → 所有人同時投票一次（含棄票）→ 結算公開最終牌面。`,
    '關鍵：夜間依「初始牌」行動，但勝負依「最終牌面」陣營——你的牌可能已被強盜／搗蛋鬼換走而你不知道（強盜換完會看到自己的新牌；其他人不會被通知）。討論時要盤誰可能被換、現在誰才是狼。',
    '投票結算：得票最高者出局，平票最高者全部出局；全員同票（每人恰 1 票）或無人得票（全棄票）則無人出局。',
    '勝負：出局者中有最終牌為狼的人＝好人勝；有人出局但出局者都不是狼、且場上最終有狼＝狼勝；有人出局但場上最終根本沒有狼（狼都在中央）＝平手（和平村破裂）；無人出局且場上最終沒有狼＝好人勝；無人出局但場上最終有狼＝狼勝。',
    '【本局牌組（公開組成；誰拿什麼、中央放什麼不公開）】',
    ...deckLines,
  ].join('\n');
}

// ---- 上下文組裝 ----

function decisionSystem(state: RoomState, meId: string): string {
  const persona = isAiPlayer(meId) ? personaById(aiPersonaId(meId)) : undefined;
  const lines: string[] = [
    '你是繁體中文線上狼人殺的一位玩家，正在打一局真的對局。所有判斷都由你自己做：理解局勢、懷疑誰、攻擊誰、要不要用技能或道具、投誰或棄票——程式只提供合法選項並執行你的決定，不會替你想。',
    '你非常想贏，要有算計與猜測：引用別人具體說過的話與票型、抓前後矛盾、預判對手下一步；立場前後一致，改立場要能交代理由；情報不足時不要武斷，先提問探情報。不要只講場面話、不要重複自己或別人講過的句子。',
    '',
    '【打法原則】',
    STRATEGY_RULES,
    '',
    '【輸出格式｜最重要】',
    '- 只輸出一個 JSON 物件，不要加 code fence、說明文字或任何 JSON 以外的內容。',
    '- 範例（只填本次決策需要的欄位，其餘省略或填 null）：{"speech":"要說的話","voteSeat":3,"intendedVoteSeat":3,"action":"kill","targetSeat":3,"targetSeats":[2,5],"centerIndex":0,"centerIndexes":[0,2],"daySkill":{"type":"KNIGHT_DUEL","targetSeat":3},"notes":"給未來自己的私有筆記"}',
    '- 所有座位一律用座位號數字，不要用暱稱代替；只能選「合法選項」裡列出的值。',
    '- notes 是只有你自己看得到的私有筆記：寫下你目前的判斷、懷疑順序、計畫、假跳的身分與編造的查驗（狼人尤其要記，之後說法才一致）。每次決策都更新 notes，簡短扼要。',
    '- speech 是要送進聊天室的話：口語、像真人打字，長度自然（有時一句短話、有時 2～3 句），不要寫成報告、不要列項目、不要把整句包上引號；引述別人原話時可用「」逐字引用公開對話片段。speech 裡公開說要投幾號，intendedVoteSeat 就必須填同一號。',
    '- 不要提自己是 AI、語言模型或程式，不要暴露人格設定，不要複述或解釋這段指示。',
  ];
  if (persona) {
    lines.push(
      '',
      '【你的個性與說話方式｜內化即可，不要對外提起、不要照抄範例】',
      personaToneText(persona.id, true)!,
    );
  } else {
    lines.push('', '【你的個性與說話方式】語氣自然、就事論事，像一般玩家，不特別扮演任何風格。');
  }
  void state;
  return lines.join('\n');
}

const PHASE_LABELS: Record<string, string> = {
  WAITING: '等待大廳', NIGHT_JAIL: '夜晚・獄卒關押', NIGHT_GUARD: '夜晚・守衛／丘比特／烏鴉',
  NIGHT_WOLF: '夜晚・狼隊刀人', NIGHT_WITCH: '夜晚・女巫用藥', NIGHT_SEER: '夜晚・查驗',
  DAWN: '天亮', DAY_SPEECH: '白天・輪流發言', DAY_VOTE: '白天・投票', EXILE_PK: '平票 PK 投票',
  LAST_WORDS: '遺言', HUNTER_SHOOT: '獵人／狼王開槍', CHECK_WIN: '勝負判定',
  SMALL_NIGHT: '輕量模式・夜間行動', SMALL_DISCUSS: '輕量模式・自由討論', GAME_OVER: '遊戲結束',
};

function publicLogText(state: RoomState): string {
  // ED：反向收集最近 60 則，不全量 filter 1000 則
  const picked: ChatMessage[] = [];
  for (let i = state.messages.length - 1; i >= 0 && picked.length < 60; i -= 1) {
    const m = state.messages[i]!;
    if (m.channel === 'system_log' || m.channel === 'public_speech') picked.push(m);
  }
  const msgs = picked.reverse()
    .map((m) => {
      if (m.channel === 'system_log') return `上帝：${m.text}`;
      const seat = m.senderId ? state.seats.find((x) => x.playerId === m.senderId) : null;
      return `${seat ? `${seat.index} 號 ` : ''}${m.nickname ?? '玩家'}：${m.text}`;
    });
  // 總長至多約 6000 字：從最舊的開始丟。
  let total = msgs.reduce((sum, x) => sum + x.length + 1, 0);
  while (msgs.length > 1 && total > 6000) {
    total -= (msgs.shift()?.length ?? 0) + 1;
  }
  return msgs.length > 0 ? msgs.join('\n') : '（還沒有任何公開發言）';
}

function positionText(state: RoomState, meId: string, type: AiDecisionType): string {
  if (type === 'speech' || type === 'last_words') {
    const queue = type === 'last_words' && state.lastWordsQueue.length > 0
      ? state.lastWordsQueue
      : state.speechQueue;
    const label = type === 'last_words' ? '遺言順序' : '發言順序';
    const idx = queue.indexOf(meId);
    if (idx < 0 || queue.length === 0) {
      return `【你的${label}】現在輪到你${type === 'last_words' ? '留遺言' : '發言'}。`;
    }
    const before = queue.slice(0, idx).map((pid) => seatLabel(state, pid));
    const after = queue.slice(idx + 1).map((pid) => seatLabel(state, pid));
    const lines = [`【你的${label}】你是第 ${idx + 1} 位／共 ${queue.length} 位。`];
    if (before.length > 0) lines.push(`前面已發言：${before.join('、')}。`);
    if (after.length > 0) lines.push(`後面還沒發言：${after.join('、')}。`);
    if (idx === queue.length - 1 && queue.length > 1) {
      lines.push('你是最後一位，前面所有人都已發言完畢，你已聽完所有人，不可說要等別人講完，也不要說「先聽聽看後面的人怎麼說」——後面沒有人了。請直接總結你聽到的內容並表態。');
    } else if (idx === 0 && queue.length > 1) {
      lines.push('你是第一位，後面的人還沒發言；你可以先表態、提問或定調，但不要假裝已經聽過後面的人說話。');
    }
    return lines.join('\n');
  }
  if (type === 'small_discuss') {
    const agg = publicAggregate(state);
    const mine = agg.raw.get(meId)?.spoke ?? 0;
    const total = agg.publicSpeechCount;
    return `【討論形式】自由交叉討論，沒有固定順序，誰都可以隨時說話。你已發言 ${mine} 則，全場共 ${total} 則。討論結束後同時投票。`;
  }
  return '';
}

function decisionRequirement(type: AiDecisionType): string {
  switch (type) {
    case 'speech':
      return '現在輪到你發言。決定你要說什麼（speech 必填）、目前預計投誰（intendedVoteSeat，可 null）、要不要用白天技能（daySkill，可 null），並更新 notes。發言要回應場上具體的人與說法，表明立場或提出質疑，不要講場面話。';
    case 'last_words':
      return '你已出局，現在是你的遺言。決定你要留下什麼話（speech 必填）：可以交代你知道的資訊、指出你懷疑的人、幫隊友鋪路，並更新 notes。';
    case 'vote':
      return '現在投票。依你聽到的發言、票型與私有資訊決定投誰或棄票（voteSeat 必填，null＝棄票），並更新 notes。不要無腦跟票；投誰要有你自己的理由。';
    case 'night':
      return '現在是夜晚，輪到你的角色行動。依合法選項決定 action 與目標，並更新 notes。想清楚這一步對你的陣營有什麼幫助、會不會暴露自己。';
    case 'hunter':
      return '你出局了，可以開槍帶走一人。決定 targetSeat（座位號）或 null（不開槍），並更新 notes。帶錯好人會害隊友，沒把握可以不開。';
    case 'small_night':
      return '現在是輕量模式夜間，輪到你的初始角色行動。依合法選項決定 action 與目標，並更新 notes。記住你看到／換到的資訊，討論時要用。';
    case 'small_discuss':
      return '現在是自由討論。決定你要不要說話：speech 填你要說的話，或 null 沉默。說話就要有實質內容——報資訊（真或假）、盤邏輯、表明投票意向、索取可驗證資訊；禁止純嗆人或只罵人沒資訊。沒新內容就沉默，不要洗版。並更新 notes。';
  }
}

/** 組 AI 決策上下文（供 aiDecide 使用，也供測試檢查）。絕不含他人角色。 */
export function buildAiContext(
  state: RoomState,
  playerId: string,
  type: AiDecisionType,
): { system: string; user: string } {
  const me = state.seats.find((x) => x.playerId === playerId);
  const role = contextRole(state, playerId);
  const small = isSmall(state);
  const camp = roleCampOf(role);
  const campText = camp === 'wolf' ? '狼人陣營' : camp === 'third' ? '第三方（歸入好人計勝負）' : '好人陣營';
  const ability = small
    ? (SMALL_ROLE_DESC[role ?? ''] ?? roleDescOf(role))
    : roleDescOf(role);
  const alive = livingPlayers(state);
  const dead = state.seats.filter((x) => x.playerId && x.alive === false);
  const publicStatus: string[] = [];
  const idiotSeats = state.seats.filter((x) => x.playerId && state.idiotRevealed[x.playerId]);
  if (idiotSeats.length > 0) publicStatus.push(`已翻牌失去投票權：${seatListText(idiotSeats)}`);
  if (state.silencedThisDay) publicStatus.push(`本輪被禁言：${seatLabel(state, state.silencedThisDay)}`);
  if (state.crowCurseForVote) publicStatus.push(`本輪投票被詛咒加票：${seatLabel(state, state.crowCurseForVote)}`);
  if (state.lovers && !small) publicStatus.push('本局有情侶（不知道是誰）');
  if (state.substituteId) publicStatus.push(`替補標記：${seatLabel(state, state.substituteId)}`);

  const m = memOf(playerId);
  const sections: string[] = [
    small ? smallRulesText(state) : partyRulesText(state),
    '',
    '【你自己】',
    `- 座位：${me ? `${me.index} 號 ${me.nickname ?? ''}`.trim() : '未知'}`,
    small
      ? `- 你抽到的初始角色：${roleNameOf(role)}（${campText}）：${ability}\n- 注意：你的最終牌可能已被換走，你不知道；結算依最終牌面。依你夜間知道的資訊推論你現在可能是什麼陣營。`
      : `- 你的角色：${roleNameOf(role)}（${campText}）：${ability}`,
    '',
    '【你的私有資訊｜只有你知道，要不要說出去、怎麼說由你決定】',
    privateBrief(state, playerId, role as RoleId | null),
    '',
    `【存活玩家】${seatListText(alive)}`,
    `【已出局玩家】${dead.length > 0 ? seatListText(dead) : '（無）'}`,
  ];
  if (publicStatus.length > 0) sections.push(`【公開狀態】${publicStatus.join('；')}。`);
  sections.push(
    '',
    `【目前進度】第 ${state.round} 輪・${PHASE_LABELS[state.phase] ?? state.phase}`,
    '',
    '【公開對話（上帝公告＋玩家發言，依時間排序；這是你聽到的全部公開資訊）】',
    publicLogText(state),
  );
  const pos = positionText(state, playerId, type);
  if (pos) sections.push('', pos);
  // DA 立場帳本：程式依公開表態/實際投票記錄，不靠模型 notes 自行保存
  // （notes 每輪被模型整段覆寫，寫漏立場下一輪就無聲翻盤）。
  if (type === 'speech' || type === 'vote' || type === 'small_discuss' || type === 'last_words') {
    const ledger: string[] = [];
    if (m.lastStance) {
      ledger.push(`- 上次公開立場：第 ${m.lastStance.round} 輪投 ${seatLabel(state, m.lastStance.targetId)}（${m.lastStance.reason}）`);
    }
    if (m.intendedVote) ledger.push(`- 本輪你已表態預計投：${seatLabel(state, m.intendedVote)}`);
    if (m.lastVote) ledger.push(`- 上次實際投票：${seatLabel(state, m.lastVote)}`);
    if (m.said.length > 0) {
      ledger.push(`- 你最近公開說過（不要複述、不要自相矛盾）：${m.said.slice(-3).map((x) => `「${x}」`).join(' ')}`);
    }
    if (ledger.length > 0) {
      sections.push(
        '',
        '【你的立場帳本｜程式記錄，不會被 notes 覆寫】',
        ...ledger,
        '延續這個立場；要改投別人，必須指出是哪個新證據讓你改（發言或 notes 交代），不要無聲翻盤或跟風改票。投票若與你發言表態不同，notes 要交代原因（例如表態後出現新資訊、PK 名單限制）。',
      );
    }
  }
  sections.push(
    '',
    '【合法選項｜只能從這裡選】',
    ...legalLines(state, playerId, type),
    '',
    '【你先前的私有筆記 notes】',
    m.notes ? m.notes : '（尚無，這是你第一次決策）',
    '',
    '【本次決策】',
    decisionRequirement(type),
    '只輸出 JSON 物件，欄位依合法選項填寫，並附上更新後的 notes。',
  );
  return { system: decisionSystem(state, playerId), user: sections.join('\n') };
}

// ---- 驗證模型回傳 ----

function validateDaySkill(
  state: RoomState, meId: string, raw: Record<string, unknown>,
): AiDecision['daySkill'] {
  const v = raw.daySkill;
  if (!v || typeof v !== 'object') return null;
  const rec = v as Record<string, unknown>;
  const opt = daySkillOptions(state, meId).find((x) => x.type === rec.type);
  if (!opt) return null; // 不合法的附帶技能直接丟棄，不讓整則發言作廢
  const target = asSeatNumber(rec.targetSeat);
  if (target === undefined) return null;
  if (target === null) return opt.allowNullTarget ? { type: opt.type, targetSeat: null } : null;
  if (!opt.targets.some((x) => x.index === target)) return null;
  return { type: opt.type, targetSeat: target };
}

/** DA：解析 speech 裡公開表態要投誰（取最後一個明確表態）。
 * 公開文字是其他玩家看到的立場，優先於 intendedVoteSeat 欄位——
 * 舊版模型嘴上說投 2 號、欄位填 4 號，帳本記 4 號，下一輪就像翻盤。 */
function parseDeclaredVoteSeat(speech: string): number | null {
  const patterns = [
    /(?:我(?:這輪|先|暫定|就|會|想|票)?\s*(?:投|票放|票給)|暫定投|先投|票放|集中投|跟我投|我票放)\s*(\d+)\s*號/g,
    /(?:^|[，。；：])\s*投\s*(\d+)\s*號/g,
  ];
  let found: { seat: number; at: number } | null = null;
  for (const re of patterns) {
    for (const m of speech.matchAll(re)) {
      const at = m.index ?? 0;
      if (/(不|別|不要|沒)$/.test(speech.slice(Math.max(0, at - 2), at))) continue;
      if (!found || at >= found.at) found = { seat: Number(m[1]), at };
    }
  }
  return found?.seat ?? null;
}

/** DA：speech 裡用「」『』引述、但公開對話從未出現過的片段（編造引文）。 */
function fabricatedQuotes(state: RoomState, speech: string): string[] {
  const norm = (t: string) => t.replace(/[\s，。！？、,.!?「」『』：:；;（）()～~]/g, '');
  // ED：正規化公開文字增量串接（\u0001 分隔，正規化後不會出現），
  // 不再每則模型發言把 1000 則全量 norm 一遍；includes 走原生搜尋。
  const agg = publicAggregate(state);
  if (agg.normUpTo < agg.normTexts.length) {
    const parts: string[] = [];
    while (agg.normUpTo < agg.normTexts.length) {
      parts.push(norm(agg.normTexts[agg.normUpTo]!));
      agg.normUpTo += 1;
    }
    agg.normJoined += `${parts.join('\u0001')}\u0001`;
  }
  const out: string[] = [];
  for (const m of speech.matchAll(/「([^」]+)」|『([^』]+)』/g)) {
    const q = (m[1] ?? m[2] ?? '').trim();
    const nq = norm(q);
    if (nq.length < 4) continue;
    if (!agg.normJoined.includes(nq)) out.push(q);
  }
  return out;
}

/** 驗證並正規化模型決策；不合法回 null（呼叫端走 fallback，不重呼叫模型）。 */
function validateDecision(
  state: RoomState, meId: string, type: AiDecisionType, raw: Record<string, unknown>,
): AiDecision | null {
  if (type === 'speech' || type === 'last_words') {
    const speech = cleanSpeech(raw.speech);
    if (!speech) return null;
    const declared = parseDeclaredVoteSeat(speech);
    const intended = declared ?? asSeatNumber(raw.intendedVoteSeat);
    const intendedOk = intended !== undefined && intended !== null
      && aliveOtherSeats(state, meId).some((x) => x.index === intended);
    return {
      source: 'model',
      speech,
      intendedVoteSeat: type === 'speech' && intendedOk ? intended : null,
      daySkill: type === 'speech' ? validateDaySkill(state, meId, raw) : null,
    };
  }
  if (type === 'small_discuss') {
    if (raw.speech === null || raw.speech === undefined) return { source: 'model', speech: null };
    const speech = cleanSpeech(raw.speech);
    if (typeof raw.speech === 'string' && raw.speech.trim() === '') return { source: 'model', speech: null };
    if (!speech) return null;
    const declared = parseDeclaredVoteSeat(speech);
    const intended = declared ?? asSeatNumber(raw.intendedVoteSeat);
    const intendedOk = intended !== undefined && intended !== null
      && aliveOtherSeats(state, meId).some((x) => x.index === intended);
    return { source: 'model', speech, intendedVoteSeat: intendedOk ? intended : null };
  }
  if (type === 'vote') {
    if (!('voteSeat' in raw)) return null;
    const v = asSeatNumber(raw.voteSeat);
    if (v === undefined) return null;
    if (v === null) return { source: 'model', voteSeat: null };
    if (!votePool(state, meId).some((x) => x.index === v)) return null;
    return { source: 'model', voteSeat: v };
  }
  if (type === 'hunter') {
    if (!('targetSeat' in raw)) return null;
    const v = asSeatNumber(raw.targetSeat);
    if (v === undefined) return null;
    if (v === null) return { source: 'model', targetSeat: null };
    if (!aliveOtherSeats(state, meId).some((x) => x.index === v)) return null;
    return { source: 'model', targetSeat: v };
  }
  if (type === 'night') {
    const spec = nightSpec(state, meId);
    const action = typeof raw.action === 'string' ? raw.action : null;
    const target = asSeatNumber(raw.targetSeat);
    if (target === undefined) return null;
    if (spec.kind === 'skip_only') {
      if ((action === 'skip' || action === null) && target === null) {
        return { source: 'model', action: 'skip', targetSeat: null };
      }
      return null;
    }
    if (spec.kind === 'witch') {
      const na = state.nightActions;
      if (action === 'skip') return { source: 'model', action: 'skip', targetSeat: null };
      if (action === 'save') {
        const victimSeat = seatIndexOf(state, na.wolfTarget);
        if (na.witchSaveUsed || !na.wolfTarget || victimSeat === null) return null;
        if (target !== null && target !== victimSeat) return null;
        return { source: 'model', action: 'save', targetSeat: victimSeat };
      }
      if (action === 'poison') {
        if (na.witchPoisonUsed || target === null) return null;
        if (!spec.targets.some((x) => x.index === target)) return null;
        return { source: 'model', action: 'poison', targetSeat: target };
      }
      return null;
    }
    if (spec.kind === 'cupid') {
      if (action === 'skip') return { source: 'model', action: 'skip', targetSeat: null, targetSeats: null };
      if (action !== 'link') return null;
      const pair = asSeatArray(raw.targetSeats);
      if (!pair || pair.length !== 2 || pair[0] === pair[1]) return null;
      if (!pair.every((idx) => spec.targets.some((x) => x.index === idx))) return null;
      return { source: 'model', action: 'link', targetSeats: pair, targetSeat: null };
    }
    // single
    if (action === 'skip' || (action === null && target === null) || (action === spec.action && target === null)) {
      if (action === 'skip' && target !== null) return null;
      return { source: 'model', action: 'skip', targetSeat: null };
    }
    if (action !== spec.action && action !== null) return null;
    if (target === null || !spec.targets.some((x) => x.index === target)) return null;
    return { source: 'model', action: spec.action, targetSeat: target };
  }
  // small_night
  const spec = smallNightSpec(state, meId);
  const action = typeof raw.action === 'string' ? raw.action : null;
  if (!action || !spec.actions.includes(action)) return null;
  if (action === 'skip') return { source: 'model', action: 'skip', targetSeat: null };
  if (action === 'wolf_peek_center') {
    const idx = asSeatNumber(raw.centerIndex);
    if (idx === undefined || idx === null || idx < 0 || idx > 2) return null;
    return { source: 'model', action, centerIndex: idx };
  }
  if (action === 'seer_peek_player' || action === 'robber_swap') {
    const target = asSeatNumber(raw.targetSeat);
    if (target === undefined || target === null) return null;
    if (!spec.others.some((x) => x.index === target)) return null;
    return { source: 'model', action, targetSeat: target };
  }
  if (action === 'seer_peek_center') {
    const pair = asSeatArray(raw.centerIndexes);
    if (!pair || pair.length !== 2 || pair[0] === pair[1]) return null;
    if (!pair.every((idx) => idx >= 0 && idx <= 2)) return null;
    return { source: 'model', action, centerIndexes: pair };
  }
  if (action === 'troublemaker_swap') {
    const pair = asSeatArray(raw.targetSeats);
    if (!pair || pair.length !== 2 || pair[0] === pair[1]) return null;
    if (!pair.every((idx) => spec.others.some((x) => x.index === idx))) return null;
    return { source: 'model', action, targetSeats: pair };
  }
  return null;
}

/** 容錯 JSON 解析（共用 gemini.ts 的平衡括號抽取，與小遊戲同一套）。 */
function parseDecisionJson(text: string): Record<string, unknown> | null {
  return extractJsonObject(text);
}

// ---- Fallback 決策（舊關鍵字邏輯；正常路徑不走這裡）----

function fallbackDecision(state: RoomState, meId: string, type: AiDecisionType): AiDecision {
  const seat = state.seats.find((x) => x.playerId === meId);
  const role = seat?.role ?? null;
  const m = memOf(meId);
  if (type === 'speech' || type === 'last_words') {
    const speech = type === 'last_words'
      ? fallbackLastWords(state, meId, role)
      : fallbackLine(state, meId, role);
    let daySkill: AiDecision['daySkill'] = null;
    if (type === 'speech') {
      const sk = aiDaySkill(state, meId);
      if (sk) {
        const candidate = {
          daySkill: { type: sk.type, targetSeat: seatIndexOf(state, sk.targetId) },
        };
        daySkill = validateDaySkill(state, meId, candidate);
      }
    }
    return {
      source: 'fallback',
      speech,
      intendedVoteSeat: seatIndexOf(state, m.intendedVote),
      daySkill,
    };
  }
  if (type === 'small_discuss') {
    // 無模型時也要能討論（舊版全場沉默，輕量模式等於沒討論）；
    // 講太多且沒人問自己時 fallbackSmallDiscuss 會自己沉默防洗版。
    return fallbackSmallDiscuss(state, meId);
  }
  if (type === 'vote') {
    const targetId = aiVoteTarget(state, meId);
    const idx = seatIndexOf(state, targetId);
    const ok = idx !== null && votePool(state, meId).some((x) => x.index === idx);
    return { source: 'fallback', voteSeat: ok ? idx : null };
  }
  if (type === 'hunter') {
    const targetId = aiVoteTarget(state, meId);
    const idx = seatIndexOf(state, targetId);
    const ok = idx !== null && aliveOtherSeats(state, meId).some((x) => x.index === idx);
    return { source: 'fallback', targetSeat: ok ? idx : null };
  }
  if (type === 'night') {
    const spec = nightSpec(state, meId);
    if (spec.kind === 'skip_only') return { source: 'fallback', action: 'skip', targetSeat: null };
    if (spec.kind === 'witch') {
      const d = aiWitchAction(state, meId);
      return { source: 'fallback', action: d.action, targetSeat: seatIndexOf(state, d.targetId) };
    }
    if (spec.kind === 'cupid') {
      const pool = [...spec.targets];
      if (pool.length >= 2) {
        const a = pool.splice(Math.floor(Math.random() * pool.length), 1)[0]!;
        const b = pool[Math.floor(Math.random() * pool.length)]!;
        return { source: 'fallback', action: 'link', targetSeats: [a.index, b.index], targetSeat: null };
      }
      return { source: 'fallback', action: 'skip', targetSeat: null, targetSeats: null };
    }
    const targetId = aiNightTarget(state, meId);
    const idx = seatIndexOf(state, targetId);
    if (idx !== null && spec.targets.some((x) => x.index === idx)) {
      return { source: 'fallback', action: spec.action, targetSeat: idx };
    }
    return { source: 'fallback', action: 'skip', targetSeat: null };
  }
  // small_night：預言家必須查看（隨機合法）。
  // EW：獨狼／強盜／搗蛋鬼舊版備援一律 skip，等於夜間沒人動牌，
  // 討論與結算全是假的；改成隨機合法行動（看中央／換牌都是核心玩法）。
  const spec = smallNightSpec(state, meId);
  const pickOther = (): Seat | null => (spec.others.length > 0
    ? spec.others[Math.floor(Math.random() * spec.others.length)]! : null);
  if (spec.actions.includes('seer_peek_player') && spec.others.length > 0) {
    const t = pickOther()!;
    return { source: 'fallback', action: 'seer_peek_player', targetSeat: t.index };
  }
  if (spec.actions.includes('seer_peek_center')) {
    return { source: 'fallback', action: 'seer_peek_center', centerIndexes: [0, 1] };
  }
  if (spec.actions.includes('wolf_peek_center')) {
    return { source: 'fallback', action: 'wolf_peek_center', centerIndex: Math.floor(Math.random() * 3) };
  }
  if (spec.actions.includes('robber_swap')) {
    const t = pickOther();
    if (t) return { source: 'fallback', action: 'robber_swap', targetSeat: t.index };
  }
  if (spec.actions.includes('troublemaker_swap') && spec.others.length >= 2) {
    const pool = [...spec.others];
    const a = pool.splice(Math.floor(Math.random() * pool.length), 1)[0]!;
    const b = pool[Math.floor(Math.random() * pool.length)]!;
    return { source: 'fallback', action: 'troublemaker_swap', targetSeats: [a.index, b.index] };
  }
  return { source: 'fallback', action: 'skip', targetSeat: null };
}

function minimalDecision(type: AiDecisionType, meId = ''): AiDecision {
  const voice = fallbackVoice(meId, meId.length);
  switch (type) {
    case 'speech': return { source: 'fallback', speech: `${voice}我先聽大家怎麼說，暫定不下結論。`, intendedVoteSeat: null, daySkill: null };
    case 'last_words': return { source: 'fallback', speech: `${voice}我就說到這裡，大家保重，剩下的交給你們了。` };
    case 'small_discuss': return { source: 'fallback', speech: null };
    case 'vote': return { source: 'fallback', voteSeat: null };
    case 'hunter': return { source: 'fallback', targetSeat: null };
    case 'night':
    case 'small_night': return { source: 'fallback', action: 'skip', targetSeat: null };
  }
}

function recordFallback(type: AiDecisionType, reason: string): void {
  aiUsage.fallbacks += 1;
  aiUsage.fallbackReasons[reason] = (aiUsage.fallbackReasons[reason] ?? 0) + 1;
  // 只寫類型與原因，不寫任何私有資訊。
  console.warn(`[ai] fallback type=${safeLogToken(type)} reason=${safeLogToken(reason)}`);
}

/** DA：把決策寫進立場帳本（模型與備援共用；notes 覆寫不影響帳本）。 */
function recordDecisionStance(
  state: RoomState, playerId: string, type: AiDecisionType, decision: AiDecision,
): void {
  const m = memOf(playerId);
  if (type === 'speech' || type === 'small_discuss') {
    const target = decision.intendedVoteSeat != null
      ? seatByIndex(state, decision.intendedVoteSeat)?.playerId ?? null : null;
    m.intendedVote = target;
    if (target) {
      const declared = decision.speech ? parseDeclaredVoteSeat(decision.speech) : null;
      m.lastStance = {
        targetId: target, round: state.round,
        reason: declared != null ? '公開發言表態' : '發言時預計投票',
      };
    }
  }
  if (type === 'vote') {
    const target = decision.voteSeat != null
      ? seatByIndex(state, decision.voteSeat)?.playerId ?? null : null;
    m.lastVote = target;
    if (target) m.lastStance = { targetId: target, round: state.round, reason: '實際投票' };
    m.intendedVote = null;
  }
}

/**
* V20 統一 AI 決策：永遠回傳可用決策。
* 模型成功且回傳合法 → source:'model'；失敗／不合法 → 舊 fallback，
* source:'fallback' 並計入 getAiUsageStats()。解析失敗重呼叫一次（計入 modelCalls），不合法不重呼叫。
* 輸出上限：發言類 maxOutputTokens 1024、決策類 640（thinking 計入上限，Gemini 3.x 用 thinkingLevel）；
* Gemini 2.5 的 maxOutputTokens 含 thinking tokens，故可見輸出約 220／140 tokens。
*/
export async function aiDecide(
  state: RoomState,
  playerId: string,
  type: AiDecisionType,
): Promise<AiDecision> {
  aiUsage.calls += 1;
  aiUsage.byType[type] = (aiUsage.byType[type] ?? 0) + 1;
  const speechLike = type === 'speech' || type === 'last_words' || type === 'small_discuss';
  const opts = speechLike
    ? { maxOutputTokens: 1536, thinkingBudget: 256 }
    : { maxOutputTokens: 1024, thinkingBudget: 128 };
  const m = memOf(playerId);

  const callModel = async (correction?: string): Promise<string | null> => withAiSemaphore(async () => {
    aiUsage.modelCalls += 1;
    const { system, user } = buildAiContext(state, playerId, type);
    const fullUser = correction ? `${user}\n\n${correction}` : user;
    if (aiModelForTest) return aiModelForTest(system, fullUser, opts);
    return generateAiText(system, fullUser, { ...opts, json: true });
  });

  const doFallback = (reason: string): AiDecision => {
    recordFallback(type, reason);
    let decision: AiDecision;
    try {
      decision = fallbackDecision(state, playerId, type);
    } catch {
      decision = minimalDecision(type, playerId);
    }
    recordDecisionStance(state, playerId, type, decision);
    return decision;
  };

  let rawText: string | null = null;
  try {
    rawText = await callModel();
  } catch {
    return doFallback('model_error');
  }
  if (!rawText) return doFallback('no_model');

  // 最多兩次嘗試：第一次 parse 失敗或發言品質不合格（假引文/逐字重複）時
  // 帶修正指示重呼叫一次；不合法決策不重呼叫（舊行為）。
  let decision: AiDecision | null = null;
  let raw: Record<string, unknown> | null = null;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    raw = parseDecisionJson(rawText);
    if (!raw) {
      if (attempt === 0) {
        try {
          rawText = await callModel('注意：上次輸出不是合法 JSON。這次只輸出一個 JSON 物件，notes 限 50 字內，不要任何其他文字。');
        } catch { rawText = null; }
        if (rawText) continue;
      }
      return doFallback('parse_error');
    }
    try {
      decision = validateDecision(state, playerId, type, raw);
    } catch {
      decision = null;
    }
    if (!decision) return doFallback('invalid_decision');
    if (!decision.speech) break;
    const fake = fabricatedQuotes(state, decision.speech);
    const exactRepeat = m.said.some((x) => normalizeLine(x) === normalizeLine(decision!.speech!))
      || globalRecentLines.some((x) => normalizeLine(x) === normalizeLine(decision!.speech!));
    if (fake.length === 0 && !exactRepeat) break;
    if (attempt === 0) {
      aiUsage.qualityRetries += 1;
      const why = fake.length > 0
        ? `你剛才的發言引述了公開對話裡不存在的話：${fake.map((q) => `「${q}」`).join('、')}。引述只能逐字引用公開對話真的出現過的片段；自己歸納就不要加引號。`
        : '你剛才的發言與你或場上最近說過的話逐字重複。立場可以延續，但要換新的證據或角度，不要複述。';
      let retryText: string | null = null;
      try {
        retryText = await callModel(`注意：${why}請重新輸出同一個決策的 JSON：立場與投票意向維持不變（除非你指出新證據），只修正發言內容。`);
      } catch { retryText = null; }
      if (retryText) { rawText = retryText; continue; }
      // 重呼叫失敗：保留原決策，假引文在下面剝引號處理，不整則走備援。
      break;
    }
    // 第二次仍有假引文：剝掉假引文的引號（降格為歸納說法），計入 qualityRepairs。
    if (fake.length > 0) {
      let speech = decision.speech;
      for (const q of fake) speech = speech.split(`「${q}」`).join(q).split(`『${q}』`).join(q);
      decision = { ...decision, speech };
      aiUsage.qualityRepairs += 1;
    }
    break;
  }
  if (!decision || !raw) return doFallback('parse_error');

  // 模型私有筆記：截斷 400 字存 per-player，下次決策餵回去。
  if (typeof raw.notes === 'string' && raw.notes.trim()) {
    m.notes = raw.notes.trim().slice(0, 400);
    decision.notes = m.notes;
  }
  if (decision.speech) remember(m, decision.speech);
  recordDecisionStance(state, playerId, type, decision);
  return decision;
}

/**
* 相容舊接口：產生 AI 的一則發言。內部走 aiDecide（模型決定），
* 模型失敗時 aiDecide 已降級為舊 fallbackLine。
*/
export async function aiSpeakText(state: RoomState, aiPlayerId: string): Promise<string> {
  const d = await aiDecide(state, aiPlayerId, 'speech');
  return d.speech ?? minimalDecision('speech', aiPlayerId).speech!;
}

/** 診斷／測試用：AI 人數。 */
export function aiSeatCount(state: RoomState): number {
  return state.seats.filter((s) => isAiPlayer(s.playerId)).length;
}

/** 測試／診斷用：ED 公開聚合狀態（generation 不變＝走增量 append）。 */
export function aiCognitionCacheStats(): { generation: number; ingested: number; entries: number } {
  if (!publicAgg) return { generation: 0, ingested: 0, entries: 0 };
  return {
    generation: publicAgg.generation,
    ingested: publicAgg.ingested,
    entries: publicAgg.entries.length,
  };
}

/** 測試用：讀出某個 AI 目前的懷疑分數（僅供診斷，不影響遊戲）。 */
export function aiSuspicionSnapshot(aiPlayerId: string): Record<string, number> {
  const m = aiMemory.get(aiPlayerId);
  if (!m) return {};
  return Object.fromEntries([...m.suspicion.entries()]);
}

export { nicknameOf };
