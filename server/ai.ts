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
import { ROLE_BY_ID, MAX_SEATS } from '../shared/constants.js';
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

/**
 * AI 的夜間目標選擇。只使用「該角色合法可知」的資訊：
 * 狼知道自己隊友（規則本來就公開給狼），其餘一律隨機選存活他人。
 */
export function aiNightTarget(state: RoomState, aiPlayerId: string): string | null {
  const seat = state.seats.find((s) => s.playerId === aiPlayerId);
  const role = seat?.role;
  if (!role) return null;
  const others = aliveOthers(state, aiPlayerId);
  if (others.length === 0) return null;

  const camp = ROLE_BY_ID[role]?.camp;
  if (camp === 'wolf') {
    // 狼不咬自己人
    const nonWolves = others.filter((s) => ROLE_BY_ID[s.role as RoleId]?.camp !== 'wolf');
    return pick(nonWolves.length ? nonWolves : others)?.playerId ?? null;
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

/** AI 的投票目標：只依公開資訊（存活名單）挑一個，狼不投自己人。 */
export function aiVoteTarget(state: RoomState, aiPlayerId: string): string | null {
  const seat = state.seats.find((s) => s.playerId === aiPlayerId);
  const role = seat?.role;
  // V4 修正：PK 只能投候選人，否則 AI 的 PK 票會被 tallyVotes 全部過濾掉，
  // 造成 PK 常常 0 票收場。
  const pool = state.phase === 'EXILE_PK'
    ? aliveOthers(state, aiPlayerId).filter((s) => state.pkCandidates.includes(s.playerId!))
    : aliveOthers(state, aiPlayerId);
  const others = pool.length > 0 ? pool : aliveOthers(state, aiPlayerId);
  if (!role || others.length === 0) return null;
  // V4 輕量模式：狼人之間互不相認（伺服端也不給隊友名單），
  // AI 狼不得使用「不投自己人」的特權，否則等於作弊。
  const small = state.config?.mode === 'small';
  if (ROLE_BY_ID[role]?.camp === 'wolf' && !small) {
    const nonWolves = others.filter((s) => ROLE_BY_ID[s.role as RoleId]?.camp !== 'wolf');
    return pick(nonWolves.length ? nonWolves : others)?.playerId ?? null;
  }
  // 好人：優先投「上一輪得票高」的公開資訊沒有保留，這裡隨機選，避免 AI 作弊。
  return pick(others)?.playerId ?? null;
}

function roleNameOf(role: RoleId | null): string {
  return role ? ROLE_BY_ID[role]?.name ?? role : '平民';
}

/** 從公開訊息組出「AI 讀得到的對話摘要」（僅 system_log / public_speech）。 */
function publicContext(state: RoomState, selfId: string): string {
  const recent = state.messages
    .filter((m) => m.channel === 'system_log' || m.channel === 'public_speech')
    .slice(-14)
    .map((m) => `${m.nickname ?? '上帝'}：${m.text}`)
    .join('\n');
  const alive = livingPlayers(state)
    .map((s) => `${s.index}號 ${s.nickname}${s.playerId === selfId ? '（我）' : ''}`)
    .join('、');
  return [
    `第 ${state.round} 輪，目前存活：${alive}。`,
    recent ? `最近的公開對話：\n${recent}` : '目前還沒有公開對話。',
    '請用繁體中文，以這個角色的語氣說一則簡短的發言（40 字以內），表達你的懷疑或立場。不要提到自己是 AI、不要複述角色設定、不要條列。',
  ].join('\n');
}

/**
 * 產生 AI 的一則發言（一輪只送一則，第 20 項）。
 * Gemini 失敗時退回 persona 的範例台詞，保證遊戲不卡。
 */
export async function aiSpeakText(state: RoomState, aiPlayerId: string): Promise<string> {
  const personaId = aiPersonaId(aiPlayerId);
  const persona: AiPersona | undefined = personaById(personaId);
  const seat = state.seats.find((s) => s.playerId === aiPlayerId);
  const role = seat?.role ?? null;
  const fallback = persona?.sampleLines?.[Math.floor(Math.random() * (persona.sampleLines.length || 1))] ?? '我先觀察一下，這一輪先不表態。';
  if (!persona) return fallback;

  const system = buildPersonaSystemPrompt(
    persona.id,
    roleNameOf(role),
    role ? ROLE_BY_ID[role]?.camp ?? 'good' : 'good',
    '',
  );
  const text = await generateAiText(system, publicContext(state, aiPlayerId));
  if (!text) return fallback;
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

export { nicknameOf };
