// 伺服端房間狀態：記憶體單例、查詢輔助、唯一視角裁剪入口。
// 本檔為純狀態操作，不碰任何 IO／socket；視角安全全部集中在 projectStateFor。
import type {
  RoomState,
  Seat,
  NightActions,
  ChatMessage,
  PublicState,
  PublicSeat,
  PublicSelf,
  PublicPrivateInfo,
  RoleId,
} from '../shared/types.js';
// aiPersonas 為純資料檔（無任何 import），此處引用不會造成循環依賴。
import { AI_PERSONAS } from './aiPersonas.js';
import {
  ROLE_BY_ID,
  DEFAULT_CONFIG,
  MIN_PLAYERS,
  MAX_PLAYERS,
  SMALL_MIN_PLAYERS,
  SMALL_MAX_PLAYERS,
  SMALL_ONLY_ROLE_IDS,
  MAX_SEATS,
  configTotal,
  campOf,
  smallStepRole,
} from '../shared/constants.js';

// ---------------------------------------------------------------------------
// 初始狀態與單例
// ---------------------------------------------------------------------------

// 誰是臥底/大富翁主頁人數由 games manager 注入（避免循環 import）。
export interface HubCounts { ucLobbyWaitingCount: number; ucInGame: boolean; mpLobbyWaitingCount: number; mpInGame: boolean }
let hubCountsProvider: (playerId: string) => HubCounts = () => ({
  ucLobbyWaitingCount: 0, ucInGame: false, mpLobbyWaitingCount: 0, mpInGame: false,
});
export function setHubCountsProvider(fn: (playerId: string) => HubCounts): void { hubCountsProvider = fn; }

export function emptyNightActions(): NightActions {
  return {
    guardTarget: null,
    lastGuardTarget: null,
    wolfVotes: {},
    wolfTarget: null,
    witchSaveUsed: false,
    witchPoisonUsed: false,
    witchSaveTarget: null,
    witchPoisonTarget: null,
    seerResults: {},
    poisonedVictims: [],
    // 第二階段：當夜行動資料
    crowTarget: null,
    beautyCharmTarget: null,
    detectiveResults: {},
    // 第三階段：獄卒關押（當夜目標 + 上一夜目標，不可連關）
    jailTarget: null,
    lastJailTarget: null,
  };
}

export function createInitialState(): RoomState {
  const seats: Seat[] = Array.from({ length: MAX_SEATS }, (_, i) => ({
    index: i + 1,
    playerId: null,
    nickname: null,
    online: false,
    ready: false,
    role: null,
    alive: null,
    isHost: false,
    presence: 'hub', // V20：新入座預設在遊戲室主頁，進狼人殺大廳才由 set_presence 改 'wolf'
  }));

  return {
    phase: 'WAITING',
    seats,
    config: null,
    configDraft: structuredClone(DEFAULT_CONFIG),
    speechQueue: [],
    speakerIndex: 0,
    currentSpeakerId: null,
    deadline: 0,
    nightActions: emptyNightActions(),
    nightSubmitted: {},
    seerHistory: {},
    // 第二階段：角色專屬狀態初始值（開局／重置時亦會重新初始化）。
    lovers: null,
    idiotRevealed: {},
    elderSilenceUsed: {},
    silencedNextDay: null,
    silencedThisDay: null,
    crowCurseForVote: null,
    knightDuelUsed: {},
    detectiveUsed: {},
    whiteWolfExploded: false,
    substituteId: null,
    // 第三階段：本局公開角色配置、幽靈私聊狀態。
    publicRoleConfig: [],
    ghostUsed: {},
    ghostPair: null,
    ghostChatOpen: false,
    votes: {},
    pkCandidates: [],
    messages: [],
    history: [],
    round: 0,
    phaseToken: 0,
    lastWordsQueue: [],
    hunterPending: null,
    killedTonight: [],
    exileTarget: null,
    winner: null,
    sheriffId: null,
    revealedRoles: null,
    started: false,
    dayPhaseDoneThisRound: false,
    soulSwapCount: 0,
    // V20 輕量模式（One Night 式）：中央牌／初始牌／夜間步驟與私有資訊。
    centerCards: [],
    smallInitialRoles: {},
    smallNightStep: 'done',
    smallNightInfo: {},
    smallActed: {},
    lastActiveAt: Date.now(),
  };
}

let singleton: RoomState = createInitialState();

export function getState(): RoomState {
  return singleton;
}

export function resetState(): RoomState {
  singleton = createInitialState();
  return singleton;
}

// ---------------------------------------------------------------------------
// 查詢輔助
// ---------------------------------------------------------------------------

export function findSeatByPlayerId(s: RoomState, pid: string): Seat | undefined {
  return s.seats.find((seat) => seat.playerId === pid);
}

export function findSeatByNickname(s: RoomState, n: string): Seat | undefined {
  return s.seats.find((seat) => seat.nickname === n);
}

export function seatedPlayers(s: RoomState): Seat[] {
  return s.seats.filter((seat) => seat.playerId !== null);
}

/** 清空一個座位（離座／被踢／TTL 逾期）：身分與遊戲狀態全部清除。 */
export function releaseSeat(seat: Seat): void {
  seat.playerId = null;
  seat.nickname = null;
  seat.online = false;
  seat.ready = false;
  seat.role = null;
  seat.alive = null;
  seat.isHost = false;
  // V4：真人接手／離座時一定要清掉 AI 標記，否則真人會被顯示成 AI。
  seat.isAi = false;
  seat.aiTakeover = false;
  seat.presence = 'hub'; // V20：座位清空後回到主頁預設，下一個入座者不繼承前人位置
}

/** 若目前沒有任何主持人，把第一個在座者設為主持人（在線真人優先）。 */
export function assignHostIfNeeded(s: RoomState): void {
  if (s.seats.some((seat) => seat.isHost)) return;
  // V3：AI 不可被指派為主持人（AI 沒有 socket，無法操作主持人功能）。
  const humans = seatedPlayers(s).filter((seat) => seat.isAi !== true);
  const first = humans.find((seat) => seat.online) ?? humans[0];
  if (first) first.isHost = true;
}

/**
 * V17：等待大廳有人退出後，後面玩家號碼往前補齊（座位連續編號、空位在尾端）。
 * 主持人退出時，主持權限傳給後一位替補上來的在線真人（無則任一在線真人）。
 * 回傳被移交的新主持 seat（無移交為 null）。
 */
export function compactSeatsAfterExit(s: RoomState, exitedIndex: number, exitedWasHost: boolean): Seat | null {
  const seated = seatedPlayers(s);
  let newHost: Seat | null = null;
  if (exitedWasHost) {
    // 後一位：原座位之後第一位在線真人；沒有就往前找第一位在線真人。
    newHost = seated.find((x) => x.index > exitedIndex && x.online && x.isAi !== true)
      ?? seated.find((x) => x.online && x.isAi !== true)
      ?? null;
    for (const seat of s.seats) seat.isHost = false;
    if (newHost) newHost.isHost = true;
  }
  // DB：替補標記指向的人已離座（被踢／離開／逾時／移除 AI）就清掉，
  // 否則大廳會顯示殘留標記、甚至把已離開者的 playerId 當暱稱秀出來。
  if (s.substituteId && !seated.some((x) => x.playerId === s.substituteId)) s.substituteId = null;
  const snapshot = seated.map((x) => ({ ...x }));
  s.seats.forEach((seat, i) => {
    const src = snapshot[i];
    if (src) Object.assign(seat, src, { index: i + 1 });
    else { releaseSeat(seat); seat.index = i + 1; }
  });
  return newHost ? s.seats.find((x) => x.playerId === newHost!.playerId) ?? null : null;
}

/**
 * V16：主持人離線／登出時立刻移交給在線真人，避免房間被殭屍主持人卡住
 * （主持專屬的開局／配置／關房沒人能按）。無人在線時保留原主持人，
 * 等本人同暱稱重連接回或全員離線閒置重置。
 */
export function ensureOnlineHost(s: RoomState, force = false): void {
  const host = s.seats.find((seat) => seat.isHost);
  if (host && host.online && host.isAi !== true) return;
  // 遊戲進行中主持人只是斷線（非登出／離開）時保留主持身分供同暱稱接回（V4S-9）；
  // 對局由引擎自動推進，不會因主持離線卡住。WAITING／GAME_OVER 或明確登出（force）才移交。
  if (host && !force && s.phase !== 'WAITING' && s.phase !== 'GAME_OVER') return;
  const next = seatedPlayers(s).find((seat) => seat.online && seat.isAi !== true);
  if (!next) { assignHostIfNeeded(s); return; }
  for (const seat of s.seats) seat.isHost = false;
  next.isHost = true;
}

/**
 * V16：同暱稱重連接回座位時 playerId 換成新 session，遊戲內所有以舊 id
 * 記錄的引用（發言隊列、投票、夜間行動、技能紀錄、訊息寄件者…）一併改寫，
 * 否則流程會等一個不存在的 playerId 而卡死。
 */
export function remapPlayerId(s: RoomState, oldId: string, newId: string): void {
  if (oldId === newId) return;
  const id = (v: string | null): string | null => (v === oldId ? newId : v);
  const arr = (a: string[]): string[] => a.map((v) => (v === oldId ? newId : v));
  const tuple = (t: [string, string] | null): [string, string] | null =>
    t ? [t[0] === oldId ? newId : t[0], t[1] === oldId ? newId : t[1]] : null;
  const record = <T,>(r: Record<string, T>, mapValue?: (v: T) => T): Record<string, T> => {
    const out: Record<string, T> = {};
    for (const [k, v] of Object.entries(r)) {
      out[k === oldId ? newId : k] = mapValue ? mapValue(v) : v;
    }
    return out;
  };

  s.speechQueue = arr(s.speechQueue);
  s.currentSpeakerId = id(s.currentSpeakerId);
  s.lovers = tuple(s.lovers);
  s.ghostPair = tuple(s.ghostPair);
  s.silencedNextDay = id(s.silencedNextDay);
  s.silencedThisDay = id(s.silencedThisDay);
  s.crowCurseForVote = id(s.crowCurseForVote);
  s.substituteId = id(s.substituteId);
  s.hunterPending = id(s.hunterPending);
  s.exileTarget = id(s.exileTarget);
  s.sheriffId = id(s.sheriffId);
  s.pkCandidates = arr(s.pkCandidates);
  s.lastWordsQueue = arr(s.lastWordsQueue);
  s.killedTonight = arr(s.killedTonight);
  s.votes = record(s.votes, (v) => id(v));
  s.nightSubmitted = record(s.nightSubmitted);
  s.seerHistory = record(s.seerHistory, (list) =>
    list.map((r) => ({ ...r, targetId: r.targetId === oldId ? newId : r.targetId })));
  s.idiotRevealed = record(s.idiotRevealed);
  s.elderSilenceUsed = record(s.elderSilenceUsed);
  s.knightDuelUsed = record(s.knightDuelUsed);
  s.detectiveUsed = record(s.detectiveUsed);
  s.ghostUsed = record(s.ghostUsed);
  // V20 輕量模式：初始牌／夜間資訊／已行動標記跟著人走。
  s.smallInitialRoles = record(s.smallInitialRoles);
  s.smallNightInfo = record(s.smallNightInfo);
  s.smallActed = record(s.smallActed);
  if (s.revealedRoles) s.revealedRoles = record(s.revealedRoles);

  const na = s.nightActions;
  na.guardTarget = id(na.guardTarget);
  na.lastGuardTarget = id(na.lastGuardTarget);
  na.wolfVotes = record(na.wolfVotes, (v) => id(v));
  na.wolfTarget = id(na.wolfTarget);
  na.witchSaveTarget = id(na.witchSaveTarget);
  na.witchPoisonTarget = id(na.witchPoisonTarget);
  na.seerResults = record(na.seerResults, (r) => ({ ...r, targetId: r.targetId === oldId ? newId : r.targetId }));
  na.poisonedVictims = arr(na.poisonedVictims);
  na.crowTarget = id(na.crowTarget);
  na.beautyCharmTarget = id(na.beautyCharmTarget);
  na.detectiveResults = record(na.detectiveResults, (r) => ({ ...r, targetId: r.targetId === oldId ? newId : r.targetId }));
  na.jailTarget = id(na.jailTarget);
  na.lastJailTarget = id(na.lastJailTarget);

  for (const m of s.messages) {
    if (m.senderId === oldId) m.senderId = newId;
    if (m.ghostViewers) m.ghostViewers = tuple(m.ghostViewers) as [string, string];
  }
}

export function livingPlayers(s: RoomState): Seat[] {
  return s.seats.filter((seat) => seat.playerId !== null && seat.alive === true);
}

export function nicknameOf(s: RoomState, pid: string | null): string | null {
  if (pid === null) return null;
  return findSeatByPlayerId(s, pid)?.nickname ?? null;
}

export function roleOf(s: RoomState, pid: string): RoleId | null {
  return findSeatByPlayerId(s, pid)?.role ?? null;
}

/**
 * 當夜被關押者（v3 獄卒）。供 game.ts 結算「免疫狼刀」、
 * 以及 index.ts 的 night_action handler「被關押者夜間行動靜默忽略」使用。
 * 空關押（null）時回傳 null。
 */
export function getJailedTarget(s: RoomState): string | null {
  return s.nightActions.jailTarget;
}

/** 該玩家是否為當夜被關押者（v3 第 5 節）。 */
export function isJailed(s: RoomState, playerId: string): boolean {
  return s.nightActions.jailTarget !== null && s.nightActions.jailTarget === playerId;
}

// ---------------------------------------------------------------------------
// 訊息／上帝台詞
// ---------------------------------------------------------------------------

export function pushSystemLog(s: RoomState, text: string): void {
  pushMessage(s, {
    channel: 'system_log',
    senderId: null,
    nickname: null,
    text,
    ts: Date.now(),
  });
  // v3 規則 2.3：history 不再累積流程文字，恆為空陣列（欄位保留以向後相容）。
  // 上帝日誌只放在 messages 的 system_log；前端依 state.phase 自行顯示階段標題。
}

/** V3：給前端主持人選單用的 AI 角色清單（只有顯示名稱，不含 prompt）。 */
export function aiRosterForClient(): { id: string; displayName: string; work: string }[] {
  return AI_PERSONAS.map((p) => ({ id: p.id, displayName: p.displayName, work: p.work }));
}

/** 訊息保留上限：避免長局／洗版讓每次 state_update 重播無限成長的訊息陣列。 */
const MAX_STORED_MESSAGES = 1000;

// AS 增量聊天：全域單調 id（房間重置不清零，避免前端去重誤殺新訊息）。
let nextMessageId = 1;

export function pushMessage(s: RoomState, m: ChatMessage): void {
  // 依 channel 標記原樣存放；可見性裁剪統一由 projectStateFor 處理。
  if (m.id === undefined) m.id = nextMessageId++;
  s.messages.push(m);
  if (s.messages.length > MAX_STORED_MESSAGES) {
    // EV：淘汰先丟非 system_log，避免 dead/ghost/lobby 洗版擠掉放逐/結算公告。
    let excess = s.messages.length - MAX_STORED_MESSAGES;
    for (let i = 0; i < s.messages.length && excess > 0;) {
      if (s.messages[i]!.channel !== 'system_log') { s.messages.splice(i, 1); excess--; }
      else i++;
    }
    if (excess > 0) s.messages.splice(0, excess);
  }
}

// ---------------------------------------------------------------------------
// 開局檢查
// ---------------------------------------------------------------------------

export function canStartGame(s: RoomState): { ok: boolean; reason: string | null } {
  // DB：對局中／結算 canStart 一律 false（比照小遊戲）。舊版只查人數與 ready，
  // 對局中 ready 仍為 true，主持人重送 start_game 會先清 AI 記憶才被 transition 擋下。
  if (s.phase !== 'WAITING') return { ok: false, reason: '遊戲進行中' };
  const players = seatedPlayers(s);
  const n = players.length;

  const cfg = s.config ?? s.configDraft;
  const small = cfg.mode === 'small';

  // 派對模式最少 5 人（真人不足請開 AI 補位或改玩輕量模式）；
  // V20 輕量模式 3～6 人，牌組由伺服端依人數自動配（人數＋3 張），不檢查角色總數。
  if (small) {
    if (n < SMALL_MIN_PLAYERS || n > SMALL_MAX_PLAYERS) {
      return {
        ok: false,
        reason: `輕量模式限 ${SMALL_MIN_PLAYERS}～${SMALL_MAX_PLAYERS} 人（目前 ${n} 人）${n > SMALL_MAX_PLAYERS ? '；人數更多請改用派對模式' : ''}`,
      };
    }
  } else if (n < MIN_PLAYERS || n > MAX_PLAYERS) {
    return {
      ok: false,
      reason: `派對模式入座人數須為 ${MIN_PLAYERS}～${MAX_PLAYERS} 人（目前 ${n} 人）；不足 ${MIN_PLAYERS} 人請開啟 AI 或改用輕量模式`,
    };
  }

  if (small) {
    const notReadySmall = players.filter((p) => !p.ready && p.isAi !== true);
    if (notReadySmall.length > 0) {
      return { ok: false, reason: `尚有 ${notReadySmall.length} 位玩家未準備` };
    }
    return { ok: true, reason: null };
  }

  const total = configTotal(cfg);
  if (total !== n) {
    return { ok: false, reason: `角色總數（${total}）必須等於入座人數（${n}）` };
  }

  const seenRoleIds = new Set<string>();
  for (const rc of cfg.roles) {
    if (!Number.isInteger(rc.count) || rc.count < 0) {
      return { ok: false, reason: '角色數量設定無效，請輸入非負整數' };
    }
    // 同一角色不可拆成多筆條目（繞過張數上限／公開配置重複列）。
    if (seenRoleIds.has(rc.roleId)) {
      return { ok: false, reason: '角色數量設定無效，同一角色不可重複列出' };
    }
    seenRoleIds.add(rc.roleId);
    if (rc.count > 0) {
      const def = ROLE_BY_ID[rc.roleId];
      if (!def || !def.implemented) {
        return { ok: false, reason: `角色「${def?.name ?? String(rc.roleId)}」尚未開放，無法開局` };
      }
      // V20：強盜／搗蛋鬼僅輕量模式可用，派對模式設定含它們一律擋下。
      if (SMALL_ONLY_ROLE_IDS.includes(rc.roleId)) {
        return { ok: false, reason: `角色「${def.name}」僅輕量模式可用，請移除後再開局` };
      }
      // 張數上限（說明書 7.1）：神職與丘比特每種最多 2 張，狼人與村民最多 10 張。
      // UI 已擋，伺服器再把關，避免自製封包開出超限板子。
      const max = def.camp === 'god' || def.camp === 'third' ? 2 : 10;
      if (rc.count > max) {
        return { ok: false, reason: `角色「${def.name}」最多 ${max} 張` };
      }
    }
  }

  if (cfg.sheriffEnabled) {
    return { ok: false, reason: '警長競選尚未開放，請關閉後再開局' };
  }

  // 開局陣營規則（v3 第 8 節）：至少 1 狼、且不可全部都是狼。
  // 不再強制一定要有村民／神職；third（丘比特）也算非狼好人。
  // 必須在「未準備」檢查之前，讓牌型錯誤明確回報，而不是被準備狀態掩蓋。
  let wolves = 0;
  for (const rc of cfg.roles) {
    if (campOf(rc.roleId) === 'wolf') wolves += rc.count;
  }
  if (wolves < 1) {
    return { ok: false, reason: '至少需要 1 名狼人角色' };
  }
  if (wolves >= total) {
    return { ok: false, reason: '不可全部都是狼人，至少需要 1 名非狼角色' };
  }

  const notReady = players.filter((p) => !p.ready && p.isAi !== true);
  if (notReady.length > 0) {
    return { ok: false, reason: `尚有 ${notReady.length} 位玩家未準備` };
  }

  return { ok: true, reason: null };
}

// ---------------------------------------------------------------------------
// 視角裁剪：唯一防資訊洩露防線
// ---------------------------------------------------------------------------

/**
 * 當前夜晚階段該角色是否輪到行動（privateInfo.canActNight 視角旗標）。
 * 角色集合與 roleHandlers.roleCanAct 一致；一次性技能角色（cupid 第 1 夜、
 * detective_villager）「用過後仍算」，完成與否交給 nightSubmitted，與 nightActors 同步。
 * 刻意不 import roleHandlers，避免 state↔roleHandlers 循環依賴。
 */
function canActNight(s: RoomState, role: RoleId | null, alive: boolean | null): boolean {
  if (role === null || alive !== true) return false;
  switch (s.phase) {
    case 'NIGHT_JAIL':
      // v3：獄卒專屬相位。
      return role === 'jailer';
    case 'NIGHT_GUARD':
      if (role === 'cupid') return s.round === 1;
      return role === 'guard' || role === 'crow';
    case 'NIGHT_WOLF':
      // 所有狼陣營角色皆參與刀人（含隱狼／白狼王／狼王／狼美人）。
      return ROLE_BY_ID[role]?.camp === 'wolf';
    case 'NIGHT_WITCH':
      return role === 'witch';
    case 'NIGHT_SEER':
      return role === 'seer' || role === 'detective_villager';
    default:
      return false;
  }
}

/**
 * DY：未入座（停在遊戲選擇頁／在小遊戲）只收 hub 人數摘要。
 * 舊版除 messages 外整份投影照送：座位暱稱/存活/主持、config 草稿、發言隊列、
 * history、票型、結算 revealedRoles/smallFinalCenter 全可在 hub 旁聽。
 * 摘要保留 PublicState 形狀（前端 hub/applyState 不需分岔），但只填
 * wolfLobbyWaitingCount/wolfInGame 與小遊戲 hubCounts，其餘一律中性預設；
 * phase 粗化為 WAITING／GAME_OVER（非等待），不洩夜晚步驟與 deadline。
 * 明列全部欄位：PublicState 新增欄位時 TS 會逼這裡補上，不會預設外洩。
 */
function hubSummaryFor(s: RoomState, playerId: string): PublicState {
  return {
    phase: s.phase === 'WAITING' ? 'WAITING' : 'GAME_OVER',
    round: 0,
    phaseToken: 0,
    deadline: 0,
    seats: [],
    self: { playerId, seatIndex: null, isHost: false, role: null, alive: null },
    config: null,
    // 中性預設且 roles 清空：連預設板子都不必送，hub 用不到配置。
    configDraft: { ...structuredClone(DEFAULT_CONFIG), roles: [] },
    speechQueue: [],
    speakerIndex: 0,
    currentSpeakerId: null,
    currentSpeakerNickname: null,
    messages: [],
    history: [],
    votedCount: 0,
    voteTargets: null,
    pkCandidates: [],
    privateInfo: {
      wolfTeammates: [], wolfTarget: null, seerResult: [], seerHistory: [],
      witchHasAntidote: false, witchHasPoison: false, witchVictimTonight: null,
      guardLastTarget: null, canActNight: false, loverPair: null,
      beautyCharmTarget: null, crowTarget: null, detectiveResult: null,
      detectiveAvailable: false, skillAvailable: false, canExplode: false,
      canDuel: false, canSilence: false, jailTarget: null, jailLastTarget: null,
      ghostAvailable: false, ghostChatForMe: false, ghostPartnerId: null,
      smallNightInfo: [], smallCanAct: false, smallInitialRole: null,
    },
    winner: null,
    revealedRoles: null,
    hunterShooterId: null,
    lastWordsQueue: [],
    sheriffId: null,
    nicknameByPlayerId: {},
    canStart: false,
    startBlockReason: null,
    idiotRevealed: {},
    silencedThisDay: null,
    crowCurseForVote: null,
    substituteId: null,
    hasLovers: false,
    publicRoleConfig: [],
    speechUnlimited: DEFAULT_CONFIG.speechSeconds === 0,
    aiRoster: [],
    soulSwapCount: 0,
    mode: DEFAULT_CONFIG.mode,
    smallTopic: '',
    smallNightStep: 'done',
    smallCenterCount: 0,
    smallFinalCenter: null,
    wolfLobbyWaitingCount: s.phase === 'WAITING'
      ? s.seats.filter((st) => st.playerId !== null && st.playerId !== playerId
          && st.online && st.presence === 'wolf' && st.isAi !== true).length
      : 0,
    wolfInGame: s.phase !== 'WAITING',
    ...hubCountsProvider(playerId),
  };
}

export function projectStateFor(s: RoomState, playerId: string): PublicState {
  const selfSeat = findSeatByPlayerId(s, playerId);
  // DY：未入座只給 hub 摘要（見 hubSummaryFor），不進完整投影。
  if (!selfSeat) return hubSummaryFor(s, playerId);
  const selfRole: RoleId | null = selfSeat?.role ?? null;
  const selfAlive: boolean | null = selfSeat?.alive ?? null;
  // V20 輕量模式：玩家只知道自己的「初始牌」＋夜間資訊；最終牌（seat.role）
  // 可能已被強盜／搗蛋鬼換走，結算（GAME_OVER）才公開。因此 self.role 與
  // 依角色裁剪的私有資訊一律以初始牌為準，避免最終牌面提前洩漏。
  const smallMode = (s.config?.mode ?? s.configDraft.mode) === 'small';
  const smallInitialRole: RoleId | null = smallMode ? (s.smallInitialRoles[playerId] ?? null) : null;
  const effectiveRole: RoleId | null = smallMode ? smallInitialRole : selfRole;
  const displayRole: RoleId | null = smallMode && s.phase !== 'GAME_OVER'
    ? (smallInitialRole ?? selfRole)
    : selfRole;
  const selfCamp = effectiveRole !== null ? (ROLE_BY_ID[effectiveRole]?.camp ?? null) : null;
  const isWolf = selfCamp === 'wolf';
  const isSeer = effectiveRole === 'seer';
  const isWitch = effectiveRole === 'witch';
  const isGuard = effectiveRole === 'guard';
  const isCupid = effectiveRole === 'cupid';
  const isWolfBeauty = effectiveRole === 'wolf_beauty';
  const isCrow = effectiveRole === 'crow';
  const isDetective = effectiveRole === 'detective_villager';
  const isKnight = effectiveRole === 'knight';
  const isElder = effectiveRole === 'elder';
  const isWhiteWolfKing = effectiveRole === 'white_wolf_king';
  const isJailer = effectiveRole === 'jailer';
  const isGhost = effectiveRole === 'ghost';
  const detectiveAvailable = isDetective && !s.detectiveUsed[playerId];
  const knightAvailable = isKnight && !s.knightDuelUsed[playerId];
  const elderAvailable = isElder && !s.elderSilenceUsed[playerId];
  const isDaySpeech = s.phase === 'DAY_SPEECH';
  const canExplodePhase = s.phase === 'DAY_SPEECH' || s.phase === 'DAY_VOTE';
  // 幽靈私聊：只有幽靈本人與被喚醒的死者看得到／可送。
  // 以 ghostPair 成員判定，不依賴 ghostChatOpen 開關（會話建立後可持續到 GAME_OVER，
  // 舊訊息不應因開關狀態被隱藏）；發送權限另由 middleware.assertGhostChatAllowed 把關。
  const ghostPair = s.ghostPair;
  const isGhostViewer = ghostPair !== null && (ghostPair[0] === playerId || ghostPair[1] === playerId);
  const ghostPartnerId: string | null = ghostPair === null
    ? null
    : ghostPair[0] === playerId ? ghostPair[1] : ghostPair[1] === playerId ? ghostPair[0] : null;

  // seats：只輸出 PublicSeat，絕對不含 role。
  const seats: PublicSeat[] = s.seats.map((st) => ({
    index: st.index,
    playerId: st.playerId,
    nickname: st.nickname,
    online: st.online,
    ready: st.ready,
    alive: st.alive,
    isHost: st.isHost,
    isAi: st.isAi === true,
    aiTakeover: st.aiTakeover === true,
  }));

  const self: PublicSelf = {
    playerId,
    seatIndex: selfSeat?.index ?? null,
    isHost: selfSeat?.isHost ?? false,
    role: displayRole,
    alive: selfAlive,
  };

  // 狼隊資訊：只給狼陣營，內容只有 playerId，不含任何 role。
  // V20 輕量模式：狼互認資訊改走 smallNightInfo 私有文字（雙狼互知座位、
  // 獨狼可看中央牌），wolfTeammates 一律為空，避免最終牌面洩漏。
  const wolfTeammates: string[] = isWolf && !smallMode
    ? s.seats
        .filter(
          (st) =>
            st.playerId !== null &&
            st.playerId !== playerId &&
            st.role !== null &&
            ROLE_BY_ID[st.role]?.camp === 'wolf',
        )
        .map((st) => st.playerId as string)
    : [];
  const wolfTarget: string | null = isWolf && !smallMode ? s.nightActions.wolfTarget : null;

  // 預言家結果：seerResult 維持當夜（向後相容）；seerHistory 為跨輪累積。
  const seerResult = isSeer && s.nightActions.seerResults[playerId]
    ? [s.nightActions.seerResults[playerId]]
    : [];
  const seerHistory: PublicPrivateInfo['seerHistory'] = isSeer
    ? (s.seerHistory[playerId] ?? []).slice()
    : [];

  // 女巫資訊：只給女巫本人。第二階段私有資訊一律嚴格依 selfRole 裁剪。
  const privateInfo: PublicPrivateInfo = {
    wolfTeammates,
    wolfTarget,
    seerResult,
    seerHistory,
    witchHasAntidote: isWitch && !s.nightActions.witchSaveUsed,
    witchHasPoison: isWitch && !s.nightActions.witchPoisonUsed,
    // 刀口只在女巫自己的階段給她看，避免狼人階段即時看到未定案目標跳動。
    witchVictimTonight: isWitch && s.phase === 'NIGHT_WITCH' ? s.nightActions.wolfTarget : null,
    guardLastTarget: isGuard ? s.nightActions.lastGuardTarget : null,
    canActNight: canActNight(s, effectiveRole, selfAlive),
    // 丘比特：僅本人看得到情侶對象（其餘 null）。
    loverPair: isCupid ? s.lovers : null,
    // 狼美人：僅本人看得到當夜魅惑對象。
    beautyCharmTarget: isWolfBeauty ? s.nightActions.beautyCharmTarget : null,
    // 烏鴉：僅本人看得到當夜詛咒對象。
    crowTarget: isCrow ? s.nightActions.crowTarget : null,
    // 偵探村民：僅本人看得到自己的查驗結果。
    detectiveResult: isDetective ? (s.nightActions.detectiveResults[playerId] ?? null) : null,
    detectiveAvailable: detectiveAvailable && selfAlive === true,
    // 騎士決鬥／長老禁言是否還可用（依角色）。
    skillAvailable: selfAlive === true && ((isKnight && knightAvailable) || (isElder && elderAvailable)),
    // 白狼王自爆：僅本人、未自爆、且處於可自爆階段。
    canExplode: selfAlive === true && isWhiteWolfKing && !s.whiteWolfExploded && canExplodePhase,
    // 騎士決鬥：僅本人、未用過、且處於白天發言階段。
    canDuel: selfAlive === true && isKnight && knightAvailable && isDaySpeech,
    // 長老禁言：僅本人、未用過、且處於白天發言階段。
    canSilence: selfAlive === true && isElder && elderAvailable && isDaySpeech,
    // 第三階段：獄卒當夜／上一夜關押對象（僅獄卒本人可見）。
    jailTarget: isJailer ? s.nightActions.jailTarget : null,
    jailLastTarget: isJailer ? s.nightActions.lastJailTarget : null,
    // 幽靈本人：是否還能發起本局唯一的私聊。
    ghostAvailable: selfAlive === true && isGhost && !s.ghostUsed[playerId],
    // 幽靈本人或被喚醒的死者才可看／可送 ghost_chat。
    ghostChatForMe: isGhostViewer,
    // 對話對象 pid（幽靈↔死者互相可見）；其餘 null。
    ghostPartnerId,
    // V20 輕量模式私有資訊：夜間資訊只給本人；smallCanAct 依初始牌與當前步驟判定。
    smallNightInfo: smallMode ? [...(s.smallNightInfo[playerId] ?? [])] : [],
    smallCanAct: smallMode
      && s.phase === 'SMALL_NIGHT'
      && selfAlive === true
      && smallInitialRole !== null
      && smallInitialRole === smallStepRole(s.smallNightStep)
      && s.smallActed[playerId] !== true,
    smallInitialRole,
  };

  // revealedRoles：僅 GAME_OVER 非 null。
  const revealedRoles: Record<string, RoleId> | null =
    s.phase === 'GAME_OVER' ? (s.revealedRoles ?? {}) : null;

  // 訊息視角裁剪（唯一防資訊洩漏防線）：
  // - system_log / public_speech：全體可見（system_log 內容本身不含角色，由 game.ts 把關）。
  // - dead_chat：僅已出局者（alive === false）。
  // - lobby_chat：僅 WAITING 階段全體可見；開局後訊息由 game.ts 清空，這裡仍雙重把關。
  // - ghost_chat：僅該訊息 ghostViewers 指定的兩名 playerId 可見，其餘一律看不到。
  // DU：未入座（停在遊戲選擇頁）不給任何聊天/公告內容。舊版 public_speech/
  // system_log/lobby_chat 對所有登入者可見，hub 原始 socket 可旁聽整局發言與公告。
  const messages: ChatMessage[] = !selfSeat ? [] : s.messages.filter((m) => {
    switch (m.channel) {
      case 'system_log':
      case 'public_speech':
        return true;
      case 'dead_chat':
        return selfAlive === false;
      case 'lobby_chat':
        return s.phase === 'WAITING' || s.phase === 'GAME_OVER'; // CO 結算聊天
      case 'ghost_chat':
        return m.ghostViewers !== undefined
          && isGhostViewer
          && (m.ghostViewers[0] === playerId || m.ghostViewers[1] === playerId);
      default:
        return false;
    }
  }).map((m) => {
    // DU：ghostViewers 只供伺服端裁剪，全量投影也不上線路（增量路徑已剝）。
    if (m.ghostViewers === undefined) return m;
    const { ghostViewers: _gv, ...wire } = m;
    return wire;
  });

  const livingIds = livingPlayers(s).map((st) => st.playerId as string);
  const voteTargets: string[] | null =
    s.phase === 'DAY_VOTE'
      ? livingIds
      : s.phase === 'EXILE_PK'
        ? s.pkCandidates.slice()
        : null;

  const nicknameByPlayerId: Record<string, string> = {};
  for (const st of s.seats) {
    if (st.playerId !== null && st.nickname !== null) {
      nicknameByPlayerId[st.playerId] = st.nickname;
    }
  }

  const start = canStartGame(s);

  return {
    phase: s.phase,
    round: s.round,
    phaseToken: s.phaseToken,
    deadline: s.deadline,
    seats,
    self,
    config: s.config,
    configDraft: s.configDraft,
    speechQueue: s.speechQueue.slice(),
    speakerIndex: s.speakerIndex,
    currentSpeakerId: s.currentSpeakerId,
    currentSpeakerNickname: nicknameOf(s, s.currentSpeakerId),
    messages,
    history: s.history.slice(),
    // DH：只計有投票權者（存活、未翻牌白痴），與前端分母一致，不出現 5/4。
    votedCount: Object.keys(s.votes).filter((pid) => {
      const seat = findSeatByPlayerId(s, pid);
      return seat?.alive === true && !s.idiotRevealed[pid];
    }).length,
    voteTargets,
    pkCandidates: s.pkCandidates.slice(),
    privateInfo,
    // EV：winner 僅 GAME_OVER 才投影。markDead 每次死亡就寫 winner（獵人開槍
    // 還能翻盤），結算前送出等於提前公告「最後一狼已死」並讓勝負音效播錯。
    winner: s.phase === 'GAME_OVER' ? s.winner : null,
    revealedRoles,
    // 開槍者身分只給本人（log 已刻意中性化，投影具名等於洩漏獵人/狼王）。
    hunterShooterId: s.phase === 'HUNTER_SHOOT' && s.hunterPending === playerId ? s.hunterPending : null,
    lastWordsQueue: s.lastWordsQueue.slice(),
    sheriffId: s.sheriffId,
    nicknameByPlayerId,
    canStart: start.ok,
    startBlockReason: start.reason,
    // 第二階段公開資訊（全體可見，不含他人角色）。
    idiotRevealed: { ...s.idiotRevealed },
    silencedThisDay: s.silencedThisDay,
    crowCurseForVote: s.crowCurseForVote,
    substituteId: s.substituteId,
    hasLovers: s.lovers !== null,
    // 第三階段公開資訊（全體可見，不含誰拿到什麼）。
    publicRoleConfig: s.publicRoleConfig.map((r) => ({ ...r })),
    speechUnlimited: (s.config?.speechSeconds ?? s.configDraft.speechSeconds) === 0,
    aiRoster: aiRosterForClient(),
    // V3 靈魂互換：公開發動次數（不含誰換到什麼角色）。
    soulSwapCount: s.soulSwapCount,
    // V4：模式與輕量模式題目（公開；派對模式 smallTopic 恆為空字串）。
    mode: s.config?.mode ?? s.configDraft.mode,
    smallTopic: smallMode ? s.configDraft.smallTopic : '',
    // V20 輕量模式公開流程：夜間步驟與中央牌張數；牌面僅 GAME_OVER 公開。
    smallNightStep: s.smallNightStep,
    smallCenterCount: s.centerCards.length,
    smallFinalCenter: smallMode && s.phase === 'GAME_OVER' ? [...s.centerCards] : null,
    // V20：主頁狼人殺卡人數——只算已進狼人殺等待大廳的「其他」在線玩家；
    // 自己、還在主頁選遊戲的人、離線者都不算；對局中恆 0（卡片顯示對局進行中）。
    wolfLobbyWaitingCount: s.phase === 'WAITING'
      ? s.seats.filter((st) => st.playerId !== null && st.playerId !== playerId
          && st.online && st.presence === 'wolf' && st.isAi !== true).length
      : 0,
    wolfInGame: s.phase !== 'WAITING',
    ...hubCountsProvider(playerId),
  };
}

// ---------------------------------------------------------------------------
// 狀態機輔助（由 Lead 於整合階段補齊，供 game.ts 使用）
// ---------------------------------------------------------------------------

/** 進入下一輪夜晚：清空當夜行動，保留不可連守／不可連關紀錄、女巫用藥標記與狼美人魅惑目標。 */
export function clearNightForNewRound(s: RoomState): void {
  const prev = s.nightActions;
  s.nightActions = {
    guardTarget: null,
    // 空守一晚就解除連守限制；舊寫法 ?? 回退會讓同一人被永久封鎖。
    lastGuardTarget: prev.guardTarget,
    wolfVotes: {},
    wolfTarget: null,
    witchSaveUsed: prev.witchSaveUsed,
    witchPoisonUsed: prev.witchPoisonUsed,
    witchSaveTarget: null,
    witchPoisonTarget: null,
    seerResults: {},
    poisonedVictims: [],
    // 第二階段：魅惑目標跨輪保留直到狼美人出局；詛咒／偵探查驗為當夜，清空。
    crowTarget: null,
    beautyCharmTarget: prev.beautyCharmTarget,
    detectiveResults: {},
    // 第三階段：獄卒關押當夜清空，但上一夜目標跨輪保留（不可連續兩晚關同一人）。
    jailTarget: null,
    lastJailTarget: prev.jailTarget,
  };
  s.nightSubmitted = {};
  // 注意：seerHistory 為跨輪累積，這裡不清（僅開新局／RESET_GAME 清空）。
}

/** 開局時把主持人草稿快照為不可改的 config。
 *  DB：只複製 GameConfig 白名單欄位。舊版 structuredClone 整包，
 *  主持人自製封包夾帶的任意額外欄位（可近 socket 上限大小）會被存進
 *  configDraft 並廣播給所有人、每次進房全量再送一次。 */
export function cloneConfig(cfg: RoomState['config']): RoomState['config'] {
  if (!cfg) return null;
  return {
    roles: cfg.roles.map((r) => ({ roleId: r.roleId, count: r.count })),
    winCondition: cfg.winCondition,
    sheriffEnabled: cfg.sheriffEnabled,
    speechSeconds: cfg.speechSeconds,
    voteSeconds: cfg.voteSeconds,
    nightSeconds: cfg.nightSeconds,
    guardWitchConflict: cfg.guardWitchConflict,
    advanceWhenAllReady: cfg.advanceWhenAllReady,
    lastWordsSeconds: cfg.lastWordsSeconds,
    soulSwap: cfg.soulSwap,
    mode: cfg.mode,
    smallTopic: cfg.smallTopic,
    smallDiscussSeconds: cfg.smallDiscussSeconds,
  };
}

/** GAME_OVER 公開用：全員 playerId → RoleId（含出局者）。 */
export function rolesOfAll(s: RoomState): Record<string, RoleId> {
  const out: Record<string, RoleId> = {};
  for (const seat of s.seats) {
    if (seat.playerId && seat.role) out[seat.playerId] = seat.role;
  }
  return out;
}
