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
  /** 已處理過的公開發言鍵值（訊息被清空／截斷後仍能正確處理新訊息）。 */
  processedKeys: Set<string>;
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
}

const aiMemory = new Map<string, AiMemory>();
/** 全體 AI 最近說過的話：避免不同 AI 輪流講同一句備援台詞。 */
const globalRecentLines: string[] = [];

/** 開新局／回大廳／關房時呼叫，避免上一局的記憶污染下一局。 */
export function resetAiMemory(): void {
  aiMemory.clear();
  globalRecentLines.length = 0;
}

function memOf(playerId: string): AiMemory {
  let m = aiMemory.get(playerId);
  if (!m) {
    m = {
      said: [], suspicion: new Map(), processedKeys: new Set(), lastVote: null, intendedVote: null,
      lastStance: null, fakeClaim: null, strategiesUsed: [],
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
  // 用訊息鍵值而非「第幾則」追蹤：聊天被清空或超過上限截斷後，
  // 新訊息不會因為總數變少就被永久跳過。
  const seenCount = new Map<string, number>();
  const keyed = msgs.map((msg) => {
    const base = `${msg.ts}|${msg.senderId}|${msg.text}`;
    const n = (seenCount.get(base) ?? 0) + 1;
    seenCount.set(base, n);
    return { msg, key: `${base}#${n}` };
  });
  const currentKeys = new Set(keyed.map((x) => x.key));
  for (const key of [...m.processedKeys]) {
    if (!currentKeys.has(key)) m.processedKeys.delete(key);
  }
  const fresh = keyed.filter((x) => !m.processedKeys.has(x.key)).map((x) => x.msg);
  for (const x of keyed) m.processedKeys.add(x.key);
  if (fresh.length === 0) return;
  const alive = livingPlayers(state);
  for (const msg of fresh) {
    const sender = msg.senderId!;
    if (sender === meId) continue;
    const text = msg.text;
    const negated = /不是狼|不像狼|沒問題|是好人|查過.*好人/.test(text);
    const neg = !negated && NEG_WORDS.some((w) => text.includes(w));
    const pos = negated || POS_WORDS.some((w) => text.includes(w));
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
  if (role === 'witch') {
    out.push(`解藥${state.nightActions.witchSaveUsed ? '已用掉' : '還在'}、毒藥${state.nightActions.witchPoisonUsed ? '已用掉' : '還在'}。`);
  }
  if (role === 'guard' && state.nightActions.lastGuardTarget) {
    out.push(`你上一晚守的是 ${seatLabel(state, state.nightActions.lastGuardTarget)}，今晚不能連守同一人。`);
  }
  if (role === 'jailer' && state.nightActions.lastJailTarget) {
    out.push(`你上一晚關的是 ${seatLabel(state, state.nightActions.lastJailTarget)}，今晚不能連關同一人。`);
  }
  if (role === 'knight') out.push(`騎士決鬥${state.knightDuelUsed[meId] ? '已用掉' : '還沒用，白天發言階段可用'}。`);
  if (role === 'elder') out.push(`禁言技能${state.elderSilenceUsed[meId] ? '已用掉' : '還沒用，白天發言階段可用'}。`);
  if (role === 'ghost') out.push(`幽靈對話${state.ghostUsed[meId] ? '已用掉' : '還沒用，可喚醒一名死者私聊'}。`);
  if (state.lovers && state.lovers.includes(meId)) {
    const other = state.lovers.find((x) => x !== meId);
    if (other) out.push(`你的情侶是 ${seatLabel(state, other)}，情侶一方出局另一方會殉情。`);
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
  '不要每則都在演個性、不要背設定、不要講「我是 AI／模型」、不要複述規則。',
  '不要重複你之前說過的話，也不要照抄別人剛講的句子；每次換不同開頭與不同對象。',
  '口語一點、像真人在群組打字；可以有情緒與口癖，但不要每句都用力演。',
  '長度看情況：有時一句短話（15～30 字）就好，有時 2～3 句講清楚；不要每輪都一樣長。只輸出要送出的那則訊息，不加引號或說明。',
  '不要自報座號、不要說「第幾次表態」、不要把證據清單逐條唸出來；挑最關鍵的一點講，像真人接話。',
  '別人都在投同一人時不要無腦跟票：沒有自己的理由就說不確定、問別的問題或盤第二嫌疑人。',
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

function remember(m: AiMemory, text: string): void {
  m.said.push(text);
  // 記憶保留 12 句（實際每輪只講一句）；比對重複時看全部，提示只放最近 8 句避免過長。
  if (m.said.length > 20) m.said.shift();
  globalRecentLines.push(text);
  if (globalRecentLines.length > 60) globalRecentLines.shift();
}


/** 公開資訊評分：被指控次數（越高越被懷疑）與公開跳神職（狼隊優先處理）。只用公開發言。 */
function publicScores(state: RoomState): Map<string, { accused: number; claimedGod: boolean; spoke: number }> {
  const out = new Map<string, { accused: number; claimedGod: boolean; spoke: number }>();
  const get = (id: string) => {
    let v = out.get(id);
    if (!v) { v = { accused: 0, claimedGod: false, spoke: 0 }; out.set(id, v); }
    return v;
  };
  for (const msg of state.messages) {
    if (msg.channel !== 'public_speech' || !msg.senderId) continue;
    get(msg.senderId).spoke += 1;
    if (/我是(預言家|女巫|守衛|獵人|騎士|獄卒)|我查到.+是狼|查驗.+是狼/.test(msg.text)) get(msg.senderId).claimedGod = true;
    const negated = /不是狼|不像狼|是好人|查過.*好人/.test(msg.text);
    if (!negated && NEG_WORDS.some((w) => msg.text.includes(w))) {
      for (const seat of state.seats) {
        if (seat.playerId && seat.playerId !== msg.senderId && mentionsSeat(msg.text, seat)) {
          get(seat.playerId).accused += 1;
        }
      }
    }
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
  return roleCanAct(state.phase, seat.role, state);
}

/** 挑一個目前最可疑的對象（V8：依結構化信念，不再只看累積分數）。 */
function suspectOf(state: RoomState, meId: string, role: RoleId | null): Seat | null {
  return beliefTarget(state, meId, role, buildCognition(state, meId));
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
  let best: Seat | null = null;
  let bestScore = -Infinity;
  for (const s of candidates) {
    let score = scoreOf(m, s.playerId!) + (buildCognition(state, aiPlayerId).get(s.playerId!)?.score ?? 0) + Math.random() * 0.3;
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

/** 依 persona 固定權重：同樣證據，不同 AI 判斷不同（獨立思考，不是全場複製貼上）。 */
function personaWeights(meId: string): { skepticism: number; aggression: number; trustClaim: number } {
  let h = 0;
  for (const ch of meId) h = (h * 31 + ch.charCodeAt(0)) % 997;
  return {
    skepticism: 0.75 + (h % 50) / 100,          // 0.75–1.24
    aggression: 0.7 + ((h >> 3) % 60) / 100,    // 0.70–1.29
    trustClaim: 0.6 + ((h >> 5) % 80) / 100,    // 0.60–1.39
  };
}

const CLAIM_RE = /我是(預言家|女巫|守衛|獵人|騎士|獄卒|長老|幽靈|白痴)|我查到|查驗|我昨晚(守|救|毒|關)了/;
const QUESTION_RE = /？|\?|為什麼|憑什麼|講清楚|交代|回答我|是不是|還是你/;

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
  const speeches = state.messages.filter((x) => x.channel === 'public_speech').length;
  const score = tb?.score ?? 0;
  if (tb?.contradiction || score >= 7) return 'high';
  if (state.round <= 1 && speeches < 8) return 'low';
  if (score >= 3.5 || (tb?.accusedBy.length ?? 0) >= 2) return 'medium';
  return speeches < 5 ? 'low' : 'medium';
}

/** 從公開訊息重建認知狀態。純公開資訊，可重跑、可測試。 */
function buildCognition(state: RoomState, meId: string): Map<string, Belief> {
  const m = memOf(meId);
  const w = personaWeights(meId);
  const beliefs = new Map<string, Belief>();
  const get = (pid: string): Belief => {
    let b = beliefs.get(pid);
    if (!b) {
      b = {
        playerId: pid, score: 0, reasons: [], claimedRole: null, accusedBy: [],
        defendedBy: [], lastQuote: null, contradiction: null, votesCast: [], votesReceived: 0, spoke: 0,
      };
      beliefs.set(pid, b);
    }
    return b;
  };
  for (const seat of state.seats) if (seat.playerId) get(seat.playerId);

  const seatByIndex = new Map(state.seats.map((s) => [s.index, s]));
  const quotesBySender = new Map<string, string[]>();

  for (const msg of state.messages) {
    if (msg.channel === 'system_log') {
      // 票型歷史：「第 N 輪投票結果：1號→2號、3號→棄票」
      if (msg.text.includes('投票結果')) {
        for (const pair of msg.text.matchAll(/(\d+)\s*號→(\d+)\s*號/g)) {
          const from = seatByIndex.get(Number(pair[1]));
          const to = seatByIndex.get(Number(pair[2]));
          if (from?.playerId) get(from.playerId).votesCast.push(Number(pair[2]));
          if (to?.playerId) get(to.playerId).votesReceived += 1;
        }
      }
      continue;
    }
    if (msg.channel !== 'public_speech' || !msg.senderId) continue;
    const sender = get(msg.senderId);
    sender.spoke += 1;
    sender.lastQuote = msg.text;
    const own = quotesBySender.get(msg.senderId) ?? [];
    own.push(msg.text);
    quotesBySender.set(msg.senderId, own);

    const claim = msg.text.match(CLAIM_RE);
    if (claim) sender.claimedRole = claim[1] ?? '查驗者';

    const negated = /不是狼|不像狼|是好人|查過.*好人/.test(msg.text);
    const neg = !negated && NEG_WORDS.some((x) => msg.text.includes(x));
    const pos = negated || POS_WORDS.some((x) => msg.text.includes(x));
    for (const seat of state.seats) {
      if (!seat.playerId || seat.playerId === msg.senderId) continue;
      if (!mentionsSeat(msg.text, seat)) continue;
      const b = get(seat.playerId);
      if (neg) {
        if (!b.accusedBy.includes(msg.senderId)) b.accusedBy.push(msg.senderId);
      } else if (pos) {
        if (!b.defendedBy.includes(msg.senderId)) b.defendedBy.push(msg.senderId);
      }
    }
  }

  // 矛盾偵測：同一人先後說法對不上（跳身分後改口、沒動卻聽到聲音等）
  for (const [pid, quotes] of quotesBySender) {
    const joined = quotes.join(' ');
    const b = get(pid);
    const ownWords = quotes.filter((q) => !q.includes('「')).join(' ');
    if (/我是預言家|我查了|我查到/.test(ownWords) && /我改口|我沒查|試反應|開玩笑/.test(ownWords)) {
      b.contradiction = '先跳查驗身分，後來又改口說沒查';
    } else if (/我昨晚沒動|我沒看到|我沒聽到/.test(ownWords) && /我聽到|我有印象|我有看到/.test(ownWords)) {
      b.contradiction = '先說沒看到／沒動，後來又說有印象';
    } else if (quotes.length >= 2) {
      const voteTargets = quotes
        .filter((q) => !q.includes('「'))
        .map((q) => [...q.matchAll(/投\s*(\d+)\s*號/g)].at(-1)?.[1])
        .filter(Boolean);
      if (new Set(voteTargets).size >= 2) b.contradiction = `公開表態投過 ${[...new Set(voteTargets)].join('、')} 號，立場跳來跳去`;
    }
  }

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
      reasons.push(`被 ${accusers.map((id) => seatLabel(state, id)).join('、')} 公開指控`);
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

/** 還沒回答的質疑：別人點名問我、而我之後還沒發言。 */
function unansweredQuestion(state: RoomState, meId: string): { fromId: string; text: string } | null {
  const me = state.seats.find((s) => s.playerId === meId);
  if (!me) return null;
  let lastMine = -1;
  state.messages.forEach((msg, i) => {
    if (msg.channel === 'public_speech' && msg.senderId === meId) lastMine = i;
  });
  for (let i = state.messages.length - 1; i > lastMine; i -= 1) {
    const msg = state.messages[i]!;
    if (msg.channel !== 'public_speech' || !msg.senderId || msg.senderId === meId) continue;
    if (mentionsSeat(msg.text, me) && QUESTION_RE.test(msg.text) && !msg.text.includes('「') && msg.text.length <= 70) {
      return { fromId: msg.senderId, text: msg.text };
    }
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
  const scored: { seat: Seat; score: number }[] = [];
  for (const s of pool) {
    let h = 0;
    for (const ch of `${meId}:${s.playerId}`) h = (h * 31 + ch.charCodeAt(0)) % 997;
    let score = (beliefs.get(s.playerId!)?.score ?? 0) + ((h % 30) / 10 - 1.5);
    if (role === 'seer') {
      const hit = (state.seerHistory[meId] ?? []).find((h) => h.targetId === s.playerId);
      if (hit) score += hit.camp === 'wolf' ? 60 : -60;
    }
    if (role === 'detective_villager') {
      const hit = state.nightActions.detectiveResults[meId];
      if (hit && hit.targetId === s.playerId) score += hit.camp === 'wolf' ? 60 : -60;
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
    if (tb.lastQuote && !tb.lastQuote.includes('「')) evidence.push(`${seatLabel(state, target.playerId!)} 剛說「${shortQuote(tb.lastQuote)}」`);
    const accusers = tb.accusedBy.filter((id) => id !== meId);
    if (accusers.length > 0) evidence.push(`已被 ${accusers.map((id) => seatLabel(state, id)).join('、')} 指控`);
    if (tb.claimedRole) evidence.push(`公開跳${tb.claimedRole}`);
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
      stanceReason: tb?.reasons[0] ?? '公開資訊最對不上',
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
        stanceTargetId: target.playerId, stanceReason: tb?.reasons[0] ?? '排除查過的好人後最可疑',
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
    stanceReason: tb?.reasons[0] ?? '目前公開資訊裡最不合理',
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


/** V8 備援發言：用計畫＋證據組句，引用原話／票型／死亡，句式依策略與輪次變化。 */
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
  const variant = ph + m.said.length * 3 + state.round;
  const changed = m.lastStance && plan.stanceTargetId && m.lastStance.targetId !== plan.stanceTargetId;
  const changeNote = changed
    ? `我改票不是跟風，是因為${plan.stanceReason}，上一輪的判斷我收回。`
    : '';

  const frames: Record<AiPlan['strategy'], string[]> = {
    defend: [
      `先回答質疑：${evText}。我沒躲，${plan.question ?? ''}這輪我投 ${t}，理由是${plan.stanceReason}。`,
      `問我可以，但證據要對等。${evText}。${plan.question ?? ''}我先投 ${t}。`,
      `我直接講：${evText}。輪到你交代了，${plan.question ?? ''}這輪我投 ${t}。`,
    ],
    reveal: [
      `我跳預言家，${evText}。${plan.question ?? ''}好人跟我集中投 ${t}，不要分票。`,
      `查驗結果我公開：${evText}。${t} 不解釋清楚，這輪就出他，我投 ${t}。`,
      `不用猜了，${evText}。誰保 ${t} 誰就要交代理由，我這輪投 ${t}。`,
    ],
    protect: [
      `先保人再抓狼：${evText}。${plan.question ?? ''}我這輪投 ${t}。`,
      `${evText}，所以票不要浪費在查過的人身上。${plan.question ?? ''}我投 ${t}。`,
      `我把資訊攤開：${evText}。剩下最對不上的就是 ${t}，我投他。`,
    ],
    fake_claim: [
      `我才是預言家，${evText}。${plan.question ?? ''}跟我投 ${t}，對跳的人自己站出來。`,
      `查驗我報了：${evText}。${t} 你要反駁就跳身分，不然這輪出你，我投 ${t}。`,
      `別被帶偏，${evText}。我這輪票 ${t}，保他的人我會記票型。`,
    ],
    push: [
      `${evText}。${plan.question ?? ''}我這輪投 ${t}，大家別分票。`,
      `盤一下票型和發言，${evText}。${t} 不交代，我就投 ${t}。`,
      `我算過了：${evText}。留 ${t} 只會讓狼繼續躲，我投他。`,
      `${t}，${evText}。你解釋不了，我這票就放你身上，投 ${t}。`,
    ],
    interrogate: [
      `${evText}。${plan.question ?? ''}答不出來，我這輪投 ${t}。`,
      `我抓一個矛盾點：${evText}。${plan.question ?? ''}我先投 ${t}。`,
      `${t}，${evText}。這不是感覺，是你自己說的話對不上，我投 ${t}。`,
      `先別急著帶票，${evText}。${plan.question ?? ''}我先投 ${t}。`,
    ],
    probe: [
      `現在情報還不夠，我還不敢斷定誰是狼。${evText}。${plan.question ?? ''}先聽 ${t} 回答，我暫定投 ${t}，有新資訊我會改。`,
      `剛開始我沒把握，先問清楚：${evText}。${plan.question ?? ''}如果 ${t} 答不上來我才會投他，目前只是暫定。`,
      `我先不下結論。${evText}。${t} 你先交代，聽完我再決定票放哪；暫定 ${t}。`,
    ],
    bus: [
      `${evText}。就算他是我懷疑過的人，這輪我也投 ${t}，不保。`,
    ],
  };
  // V17 口語短句：真人不會每輪都寫小作文，長短要變化。
  frames.probe.push(`嗯…${t} 你先講，我聽完再決定。暫定投 ${t} 啦。`);
  frames.interrogate.push(`等一下，${evText}。${plan.question ?? ''}我投 ${t}。`);
  frames.push.push(`${t} 我越看越怪，${evText}，這輪我投 ${t}。`);
  frames.defend.push(`不是，我剛剛不是那個意思。${evText}。${plan.question ?? ''}我票放 ${t}。`);
  if (plan.confidence === 'low' && (plan.strategy === 'push' || plan.strategy === 'interrogate')) {
    frames[plan.strategy] = frames.probe;
  }
  const pool = (frames[plan.strategy] ?? frames.probe)
    .map((x) => (changeNote ? `${changeNote}${x}` : x))
    .filter((x) => t && x.includes(t));
  let line = pool[variant % Math.max(1, pool.length)] ?? `我先投 ${t ?? '最可疑的人'}，理由是${plan.stanceReason}。${plan.question ?? ''}`;
  if (isRepeated(line, m)) {
    // 同一局連續發言時換證據角度與開頭，保證不重複同一句
    const alt = pool.find((x) => !isRepeated(x, m));
    line = alt ?? `${evText}。${plan.question ?? ''}我票還是放 ${t}，先聽他怎麼回。`;
    if (isRepeated(line, m)) {
      const openers = [`${t}，我直說我還是不太信你。`, `我換個角度看，${t} 這邊還是最怪。`, `先不吵，${t} 你回答我一個問題就好。`, `嗯，我想了想還是卡在 ${t} 身上。`, `${t}，你剛剛的說法我越想越不對。`, `好啦我表態，${t} 這邊我過不去。`, `我不跟著喊，${t} 你自己講清楚。`, `等一下先聽 ${t} 講完，我再改票也不遲。`];
      const idx = (m.said.length + globalRecentLines.length) % openers.length;
      line = `${openers[idx]}${plan.question ?? '你先回答我剛剛問的。'}我暫定投 ${t}。`;
      if (isRepeated(line, m)) line = `${openers[(idx + 3) % openers.length]}${evText}。我投 ${t}。`;
    }
  }
  if (plan.stanceTargetId) {
    m.intendedVote = plan.stanceTargetId;
    m.lastStance = { targetId: plan.stanceTargetId, round: state.round, reason: plan.stanceReason };
  }
  m.strategiesUsed.push(plan.strategy);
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
  const plan = planSpeech(state, aiPlayerId, role);

  if (!persona) return fallbackLine(state, aiPlayerId, role);

  const recent = state.messages
    .filter((x) => x.channel === 'public_speech')
    .slice(-8)
    .map((x) => normalizeLine(x.text));
  const accept = (text: string | null): text is string =>
    !!text && speechQualityOk(text, plan, m) && !recent.includes(normalizeLine(text));

  let text = await generateAiText(speechSystem(persona.id), gameBrief(state, aiPlayerId, role));
  if (!accept(text)) {
    // 品質閘門不過（重複／泛稱／沒證據／沒立場）→ 帶著計畫重寫一次，再不過就降級備援組句。
    text = await generateAiText(
      speechSystem(persona.id),
      `${gameBrief(state, aiPlayerId, role)}\n\n上一稿不合格：太泛稱、沒引用證據或沒明確立場。請重寫：必須點名座位、用「」引用對方原話或票型、提出一個質疑問題、明確說投幾號，且與計畫立場一致。`,
    );
  }
  if (!accept(text)) return fallbackLine(state, aiPlayerId, role);
  const intent = /不要投|先不要投/.test(text) ? null : text.match(/投\s*(\d+)\s*號/);
  if (intent) {
    const targetSeat = state.seats.find((x) => x.index === Number(intent[1]) && x.alive === true);
    if (targetSeat?.playerId && targetSeat.playerId !== aiPlayerId) {
      m.intendedVote = targetSeat.playerId;
      m.lastStance = { targetId: targetSeat.playerId, round: state.round, reason: plan.stanceReason };
    }
  } else if (plan.stanceTargetId) {
    m.intendedVote = plan.stanceTargetId;
    m.lastStance = { targetId: plan.stanceTargetId, round: state.round, reason: plan.stanceReason };
  }
  m.strategiesUsed.push(plan.strategy);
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
