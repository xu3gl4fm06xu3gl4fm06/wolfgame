// V3 / 第 20、21 項：AI 陪玩。
//
// 設計原則（避免 AI 作弊，也避免破壞既有「伺服器唯一權威」）：
// - AI 只是「座位上的玩家」：playerId 為 `ai:<personaId>`，由一般 dealRoles 抽角色，
//   不預先指定、不偷看他人角色。
// - AI 只知道自己角色（與狼隊友，這是狼人殺本來就允許的資訊），
//   不知道誰是 AI、誰是真人。
// - AI 讀的是「公開頻道」訊息（system_log / public_speech），與真人看到的相同。
// - 發言一輪只送一則（第 20 項要求），內容精簡、像真人；Gemini 失敗時
//   退回該角色的範例台詞，確保遊戲不卡住。
import type { RoomState, Seat, RoleId } from '../shared/types.js';
import { ROLE_BY_ID, MAX_SEATS, campOf } from '../shared/constants.js';
import { AI_PERSONAS, personaById, buildPersonaSystemPrompt, type AiPersona } from './aiPersonas.js';
import { generateAiText } from './gemini.js';
import { seatedPlayers, livingPlayers, nicknameOf } from './state.js';
import { roleCanAct } from './roleHandlers.js';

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
    added += 1;
  }
  return added;
}

/** 移除所有 AI 座位（只清 AI，不動真人）。 */
export function clearAiSeats(state: RoomState): number {
  let removed = 0;
  for (const seat of state.seats) {
    if (isAiPlayer(seat.playerId)) {
      seat.playerId = null;
      seat.nickname = null;
      seat.online = false;
      seat.ready = false;
      seat.isAi = false;
      seat.role = null;
      seat.alive = null;
      removed += 1;
    }
  }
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
  /** 已處理到第幾則公開發言。 */
  processed: number;
  /** 上一次投給誰（避免每輪都投同一人）。 */
  lastVote: string | null;
}

const aiMemory = new Map<string, AiMemory>();

/** 開新局／回大廳／關房時呼叫，避免上一局的記憶污染下一局。 */
export function resetAiMemory(): void {
  aiMemory.clear();
}

function memOf(playerId: string): AiMemory {
  let m = aiMemory.get(playerId);
  if (!m) {
    m = { said: [], suspicion: new Map(), processed: 0, lastVote: null };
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

const NEG_WORDS = ['狼', '可疑', '奇怪', '心虛', '矛盾', '說謊', '不信', '有問題', '不太對', '不單純',
  '鬼', '帶風向', '硬拗', '護航', '投他', '投她', '票他', '票她', '出他', '出她'];
const POS_WORDS = ['好人', '清白', '沒問題', '信他', '信她', '保他', '保她', '站邊'];

/** 該段文字是否提到這個座位（用「N 號」或暱稱判斷，避免數字誤判）。 */
function mentionsSeat(text: string, seat: Seat): boolean {
  if (seat.nickname && seat.nickname.length > 0 && text.includes(seat.nickname)) return true;
  return new RegExp(`${seat.index}\\s*號`).test(text);
}

/**
 * 讀公開發言更新懷疑分數：
 * - 有人被指出可疑 → 提高對他的懷疑；
 * - 有人指出「我」可疑 → 提高對發言者的懷疑（反擊）；
 * - 有人幫某人說話 → 稍微降低對該人的懷疑。
 * 完全只用公開訊息，不碰私有資訊。
 */
function updateSuspicion(state: RoomState, meId: string): void {
  const m = memOf(meId);
  const msgs = state.messages.filter((x) => x.channel === 'public_speech' && x.senderId !== null);
  if (msgs.length <= m.processed) return;
  const fresh = msgs.slice(m.processed);
  m.processed = msgs.length;
  const alive = livingPlayers(state);
  for (const msg of fresh) {
    const sender = msg.senderId!;
    if (sender === meId) continue;
    const text = msg.text;
    const neg = NEG_WORDS.some((w) => text.includes(w));
    const pos = POS_WORDS.some((w) => text.includes(w));
    if (!neg && !pos) continue;
    for (const seat of alive) {
      const pid = seat.playerId!;
      if (pid === sender) continue;
      if (!mentionsSeat(text, seat)) continue;
      if (neg) {
        bump(m, pid, 2);
        if (pid === meId) bump(m, sender, 2.5); // 被針對 → 懷疑對方
      } else {
        bump(m, pid, -1.2);
      }
    }
  }
}

function roleAbility(role: RoleId | null): string {
  if (!role) return '（尚未發牌）';
  const def = ROLE_BY_ID[role];
  return `${def.name}（${def.camp === 'wolf' ? '狼人陣營' : def.camp === 'third' ? '第三方' : '好人陣營'}）：${def.desc}`;
}

/** 把 AI 自己合法知道的私有資訊整理成一段（要不要說出去由它自己決定）。 */
function privateBrief(state: RoomState, meId: string, role: RoleId | null): string {
  if (!role) return '';
  const out: string[] = [];
  if (role === 'seer') {
    const hist = state.seerHistory[meId] ?? [];
    if (hist.length === 0) out.push('你還沒有查驗結果。');
    else out.push(`你的查驗紀錄：${hist.map((h) => `${h.targetId === '' ? '?' : seatLabel(state, h.targetId)}=${h.camp === 'wolf' ? '狼' : '好人'}`).join('、')}。`);
  }
  if (role === 'detective_villager') {
    const r = state.nightActions.detectiveResults[meId];
    if (r) out.push(`你查過 ${seatLabel(state, r.targetId)}，結果是${r.camp === 'wolf' ? '狼' : '好人'}。`);
  }
  if (role === 'cupid' && state.lovers) {
    out.push(`你牽的情侶是 ${seatLabel(state, state.lovers[0])} 與 ${seatLabel(state, state.lovers[1])}。`);
  }
  if (role === 'wolf_beauty' && state.nightActions.beautyCharmTarget) {
    out.push(`你魅惑的是 ${seatLabel(state, state.nightActions.beautyCharmTarget)}。`);
  }
  const camp = campOf(role);
  const small = state.config?.mode === 'small';
  if (camp === 'wolf' && !small) {
    const mates = state.seats
      .filter((s) => s.playerId && s.playerId !== meId && s.role && campOf(s.role) === 'wolf')
      .map((s) => seatLabel(state, s.playerId!));
    out.push(mates.length > 0 ? `你的狼隊友是 ${mates.join('、')}。` : '這局沒有其他狼隊友。');
  }
  if (small) {
    out.push('輕量模式的狼人之間互不相認：你沒有隊友，也不知道誰和你同陣營。');
  }
  return out.length > 0 ? out.join('\n') : '你沒有額外的私有資訊。';
}

function seatLabel(state: RoomState, pid: string): string {
  const seat = state.seats.find((s) => s.playerId === pid);
  return seat ? `${seat.index} 號 ${seat.nickname ?? ''}`.trim() : pid;
}

/** 最近公開訊息（上帝公告＋玩家發言），保留座位號方便 AI 點名。 */
function recentLog(state: RoomState, limit = 22): string {
  return state.messages
    .filter((m) => m.channel === 'system_log' || m.channel === 'public_speech')
    .slice(-limit)
    .map((m) => {
      if (m.channel === 'system_log') return `上帝：${m.text}`;
      const seat = m.senderId ? state.seats.find((s) => s.playerId === m.senderId) : null;
      return `${seat ? `${seat.index} 號 ` : ''}${m.nickname ?? '玩家'}：${m.text}`;
    })
    .join('\n');
}

/** AI 發言用的「局面摘要」。 */
function gameBrief(state: RoomState, meId: string, role: RoleId | null): string {
  const me = state.seats.find((s) => s.playerId === meId);
  const alive = livingPlayers(state)
    .map((s) => `${s.index} 號 ${s.nickname}${s.playerId === meId ? '（我）' : ''}`)
    .join('、');
  const mode = state.config?.mode === 'small'
    ? '輕量模式：沒有夜晚，討論一輪後只投一次票就結束；狼數不公開（可能 0 隻），狼人之間互不相認。'
    : '派對模式：有夜晚與投票，狼人全滅則好人勝，非狼全滅則狼勝。';
  const m = memOf(meId);
  const said = m.said.length > 0
    ? `\n【你之前說過的話（不要重複、不要換句話說）】\n${m.said.slice(-8).map((x) => `- ${x}`).join('\n')}`
    : '';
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
  '要有明確立場與攻擊性：這輪你想投誰、為什麼；不要只講「再看看」「先觀察」這種安全話。',
  '可以質疑、反問、逼問、假裝身分、誤導對手；必要時直接說「我這輪投幾號」。',
  '不要每則都在演個性、不要背設定、不要講「我是 AI／模型」、不要複述規則。',
  '不要重複你之前說過的話，也不要照抄別人剛講的句子；每次換不同開頭與不同對象。',
  '口語一點、像真人在群組打字；可以有情緒與口癖，但不要每句都用力演。',
  '長度 45～90 字，1～3 句。只輸出要送出的那則訊息，不加引號或說明。',
].join('\n');

function speechSystem(personaId: string | null): string {
  const persona = personaId ? personaById(personaId) : undefined;
  const tone = persona
    ? `\n【語氣底色（淡，不要演）】${persona.traits[0] ?? ''}；${persona.speechStyle}`
    : '';
  return `你是繁體中文線上狼人殺的一位玩家，現在輪到你發言。\n\n【發言規則】\n${STRATEGY_RULES}${tone}`;
}

/** 去掉標點與空白，用來比對是否重複。 */
function normalizeLine(text: string): string {
  return text.replace(/[\s，。！？、,.!?「」『』：:；;（）()～~]/g, '');
}

function isRepeated(text: string, m: AiMemory): boolean {
  const n = normalizeLine(text);
  if (!n) return true;
  if (m.said.some((x) => normalizeLine(x) === n)) return true;
  // 與自己說過的話高度重疊（前 10 字相同）也視為重複
  return m.said.some((x) => {
    const p = normalizeLine(x);
    return p.length >= 10 && n.length >= 10 && p.slice(0, 10) === n.slice(0, 10);
  });
}

function remember(m: AiMemory, text: string): void {
  m.said.push(text);
  // 記憶保留 12 句（實際每輪只講一句）；比對重複時看全部，提示只放最近 8 句避免過長。
  if (m.said.length > 12) m.said.shift();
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

  const camp = campOf(role);
  if (camp === 'wolf') {
    const nonWolves = others.filter((s) => campOf(s.role as RoleId) !== 'wolf');
    const pool = nonWolves.length > 0 ? nonWolves : others;
    const m = memOf(aiPlayerId);
    return [...pool].sort((a, b) => scoreOf(m, b.playerId!) - scoreOf(m, a.playerId!))[0]?.playerId ?? null;
  }
  if (role === 'seer') {
    const checked = new Set((state.seerHistory[aiPlayerId] ?? []).map((h) => h.targetId));
    const unchecked = others.filter((s) => !checked.has(s.playerId!));
    return pick(unchecked.length ? unchecked : others)?.playerId ?? null;
  }
  if (role === 'jailer') {
    const others2 = others.filter((s) => s.playerId !== state.nightActions.lastJailTarget);
    return pick(others2.length ? others2 : others)?.playerId ?? null;
  }
  return pick(others)?.playerId ?? null;
}

/** AI 是否應在此相位行動（沿用伺服端既有的 roleCanAct 判定）。 */
export function aiShouldActNow(state: RoomState, aiPlayerId: string): boolean {
  const seat = state.seats.find((s) => s.playerId === aiPlayerId);
  if (!seat?.role || seat.alive !== true) return false;
  if (state.nightSubmitted[aiPlayerId]) return false;
  return roleCanAct(state.phase, seat.role, state);
}

/** 挑一個目前最可疑的對象（投票與發言共用）。 */
function suspectOf(state: RoomState, meId: string, role: RoleId | null): Seat | null {
  const others = aliveOthers(state, meId);
  if (others.length === 0) return null;
  const m = memOf(meId);
  const camp = role ? campOf(role) : null;
  const small = state.config?.mode === 'small';
  let pool = others;
  if (camp === 'wolf' && !small) {
    const nonWolves = others.filter((s) => campOf(s.role as RoleId) !== 'wolf');
    if (nonWolves.length > 0) pool = nonWolves;
  }
  let best: Seat | null = null;
  let bestScore = -Infinity;
  for (const s of pool) {
    let score = scoreOf(m, s.playerId!);
    // 預言家／偵探的合法查驗結果直接加權
    if (role === 'seer') {
      const hit = (state.seerHistory[meId] ?? []).find((h) => h.targetId === s.playerId);
      if (hit) score += hit.camp === 'wolf' ? 50 : -40;
    }
    if (role === 'detective_villager') {
      const hit = state.nightActions.detectiveResults[meId];
      if (hit && hit.targetId === s.playerId) score += hit.camp === 'wolf' ? 50 : -40;
    }
    if (score > bestScore) { bestScore = score; best = s; }
  }
  return best;
}

/** AI 的投票目標：依公開訊息累積的懷疑分數，加上角色私有資訊與少量隨機。 */
export function aiVoteTarget(state: RoomState, aiPlayerId: string): string | null {
  const seat = state.seats.find((s) => s.playerId === aiPlayerId);
  const role = seat?.role ?? null;
  updateSuspicion(state, aiPlayerId);
  const m = memOf(aiPlayerId);

  const alive = aliveOthers(state, aiPlayerId);
  const pool = state.phase === 'EXILE_PK'
    ? alive.filter((s) => state.pkCandidates.includes(s.playerId!))
    : alive;
  const others = pool.length > 0 ? pool : alive;
  if (!role || others.length === 0) return null;

  const camp = campOf(role);
  const small = state.config?.mode === 'small';
  let candidates = others;
  if (camp === 'wolf' && !small) {
    const nonWolves = others.filter((s) => campOf(s.role as RoleId) !== 'wolf');
    if (nonWolves.length > 0) candidates = nonWolves;
  }

  let best: Seat | null = null;
  let bestScore = -Infinity;
  for (const s of candidates) {
    let score = scoreOf(m, s.playerId!) + Math.random() * 0.6;
    if (role === 'seer') {
      const hit = (state.seerHistory[aiPlayerId] ?? []).find((h) => h.targetId === s.playerId);
      if (hit) score += hit.camp === 'wolf' ? 100 : -80;
    }
    if (role === 'detective_villager') {
      const hit = state.nightActions.detectiveResults[aiPlayerId];
      if (hit && hit.targetId === s.playerId) score += hit.camp === 'wolf' ? 100 : -80;
    }
    // 若還有其他選擇，盡量不要連續兩次投同一人
    if (m.lastVote === s.playerId && candidates.length > 1) score -= 1.5;
    if (score > bestScore) { bestScore = score; best = s; }
  }
  const target = best?.playerId ?? null;
  m.lastVote = target;
  return target;
}

/** Gemini 失敗或重複時的備援發言：依角色與懷疑對象生成，盡量不重複。 */
function fallbackLine(state: RoomState, meId: string, role: RoleId | null): string {
  const m = memOf(meId);
  const target = suspectOf(state, meId, role);
  const t = target ? `${target.index} 號` : null;
  const camp = role ? campOf(role) : 'good';
  const small = state.config?.mode === 'small';
  const base: string[] = [];
  if (role === 'seer') {
    const hist = state.seerHistory[meId] ?? [];
    const wolfHit = hist.find((h) => h.camp === 'wolf');
    if (wolfHit) {
      const line = `我查到 ${seatLabel(state, wolfHit.targetId)} 是狼，這輪先投他，信不信由你們。`;
      if (!isRepeated(line, m)) { remember(m, line); return line; }
    }
    const goodHit = hist.find((h) => h.camp === 'good');
    if (goodHit) base.push(`${seatLabel(state, goodHit.targetId)} 我查過是好人，先不要投他。`);
  }
  if (camp === 'wolf') {
    if (t) {
      base.push(
        `${t} 的說法很空，一直附和別人，我這輪想投他。`,
        `我覺得 ${t} 在帶風向，講了半天沒有結論，先處理他比較穩。`,
        `不要被 ${t} 牽著走，他講的內容跟前面對不起來。`,
        `${t} 一直在問別人，自己什麼都不講，這種最可疑。`,
        `我投 ${t}，他剛剛那句話前後矛盾。`,
        `先把 ${t} 票出去，他留著只會繼續亂。`,
        `我跟大家一樣懷疑 ${t}，這輪就集中投他。`,
        `${t} 的回應避開重點，我要他直接講清楚自己昨天做了什麼。`,
      );
    }
    base.push(
      '我先保留，這輪重點是別被帶去投錯人。',
      '不要只聽聲音大的，先看誰的票型最奇怪。',
      '我這輪先聽完再投，現在講太滿的人反而可疑。',
    );
  } else {
    if (t) {
      base.push(
        `${t} 這輪只講場面話，沒有給任何判斷，我投他。`,
        `${t} 前面說沒看到，後面又說有印象，這兩句我對不上，先聽他解釋。`,
        `我比較懷疑 ${t}，他一直附和最多人講的方向，沒有自己的推理。`,
        `我這輪先投 ${t}，如果他是好人，下一輪再回頭看誰在推這票。`,
        `${t} 剛才的回應避開重點，我要他直接講清楚昨晚做什麼。`,
        `先說我的判斷：${t} 的發言最像在保人，這輪我投他。`,
        `我現在最不放心 ${t}，他從頭到尾沒有指名任何人。`,
        `不要急著投我，先看 ${t} 為什麼一直轉移話題。`,
        `這輪我投 ${t}；如果投錯，下一輪先看誰急著帶風向。`,
      );
    }
    base.push(
      '我目前資訊不夠，這輪先聽大家把話說完，不要急著投。',
      '先說結論：我現在沒有把握，但有人一直在迴避問題，我會記著。',
      '我這輪先看票型，太急著定人選的反而可疑。',
      '不要只看誰講得多，先看誰講的內容對不上前面。',
    );
  }
  if (small) {
    base.push(
      '這局沒有夜晚，每個人的說法就是唯一線索，我先看誰前後矛盾。',
      '輕量模式只有一次投票，投錯就沒了，大家講話具體一點。',
    );
  }
  const fresh = base.filter((x) => !isRepeated(x, m));
  const line = pick(fresh.length > 0 ? fresh : base) ?? '我先觀察這一輪，等下再表態。';
  remember(m, line);
  return line;
}

/**
 * 產生 AI 的一則發言（一輪只送一則）。
 * 先讀公開訊息更新懷疑分數，再把「角色能力＋私有資訊＋最近對話＋自己說過的話」交給模型；
 * 模型失敗、輸出重複或空白時改用策略型備援句，保證遊戲不卡、也不再跳針。
 */
export async function aiSpeakText(state: RoomState, aiPlayerId: string): Promise<string> {
  const personaId = aiPersonaId(aiPlayerId);
  const persona: AiPersona | undefined = personaById(personaId);
  const seat = state.seats.find((s) => s.playerId === aiPlayerId);
  const role = seat?.role ?? null;
  const m = memOf(aiPlayerId);
  updateSuspicion(state, aiPlayerId);

  if (!persona) return fallbackLine(state, aiPlayerId, role);

  const text = await generateAiText(speechSystem(persona.id), gameBrief(state, aiPlayerId, role));
  if (!text || isRepeated(text, m)) return fallbackLine(state, aiPlayerId, role);
  // 也不要跟最近別人的發言一模一樣
  const recent = state.messages
    .filter((x) => x.channel === 'public_speech')
    .slice(-8)
    .map((x) => normalizeLine(x.text));
  if (recent.includes(normalizeLine(text))) return fallbackLine(state, aiPlayerId, role);
  remember(m, text);
  return text;
}

/** 大廳聊天時 AI 偶爾回一句（僅 WAITING；不影響對局）。 */
export async function aiLobbyLine(aiPlayerId: string): Promise<string | null> {
  const persona = personaById(aiPersonaId(aiPlayerId));
  if (!persona) return null;
  const system = buildPersonaSystemPrompt(persona.id, '等待開局中', 'good', '大廳聊天');
  return generateAiText(system, '你正在等待遊戲開始，和其他玩家在大廳閒聊。用繁體中文說一句 25 字以內的輕鬆招呼。');
}

/** 診斷／測試用：AI 人數。 */
export function aiSeatCount(state: RoomState): number {
  return state.seats.filter((s) => isAiPlayer(s.playerId)).length;
}

/** 測試用：讀出某個 AI 目前的懷疑分數（僅供診斷，不影響遊戲）。 */
export function aiSuspicionSnapshot(aiPlayerId: string): Record<string, number> {
  const m = aiMemory.get(aiPlayerId);
  if (!m) return {};
  return Object.fromEntries([...m.suspicion.entries()]);
}

export { nicknameOf };
