// 共用型別契約：前端與後端唯一依據。本檔只含型別與常數型別，不含任何執行邏輯。
// 注意：角色 handler 的實作只存在於 server/roleHandlers.ts，嚴禁放在 shared/ 以免打包進前端。

export type RoleId =
  | 'seer'
  | 'witch'
  | 'hunter'
  | 'guard'
  | 'werewolf'
  | 'villager'
  // 以下為第二階段預留註冊位，Phase 1 不結算邏輯
  | 'idiot'
  | 'knight'
  | 'bear'
  | 'elder'
  | 'crow'
  | 'white_wolf_king'
  | 'wolf_beauty'
  | 'wolf_king'
  | 'hidden_wolf'
  | 'vote_villager'
  | 'detective_villager'
  | 'substitute_villager'
  | 'cupid'
  // 第三階段新增
  | 'jailer'
  | 'ghost'
  // V20 輕量模式（One Night 式）專用，派對模式不可選
  | 'robber'
  | 'troublemaker';

export type Camp = 'wolf' | 'god' | 'villager' | 'third';
/**
 * 遊戲模式：
 * - 'standard'：派對模式，完整夜間流程，至少 5 人（真人不足 5 人時須靠 AI 補位）。
 * - 'small'：輕量模式（V20 One Night 式），3～6 人；牌組＝人數＋3 張（含 3 張中央牌），
 *   一夜依序行動（狼→預言家→強盜→搗蛋鬼）後天亮自由討論，最後同時投票一次定勝負。
 */
export type GameMode = 'standard' | 'small';
/** 勝負結果。'draw' 只會出現在輕量模式：場上最終無狼、卻有人被投出局（和平村破裂）。 */
export type Winner = 'wolf' | 'good' | 'draw';
/** V20 輕量模式夜間步驟（依初始牌行動；'done'＝夜晚結束）。 */
export type SmallNightStep = 'wolf' | 'seer' | 'robber' | 'troublemaker' | 'done';
/** V20 輕量模式夜間行動種類。 */
export type SmallNightAction =
  | 'wolf_peek_center'
  | 'seer_peek_player'
  | 'seer_peek_center'
  | 'robber_swap'
  | 'troublemaker_swap'
  | 'skip';
export type CheckResult = 'wolf' | 'good'; // 預言家查驗只區分「狼／非狼好人」
export type WinCondition = 'slaughter_side' | 'slaughter_all';
export type GuardWitchConflict = 'die' | 'live';

/** v3：新增兩條伺服端實體隔離頻道。 */
export type Channel = 'public_speech' | 'dead_chat' | 'system_log' | 'lobby_chat' | 'ghost_chat';

export type Phase =
  | 'WAITING'
  | 'NIGHT_JAIL' // v3：獄卒關押，置於所有夜相位之前
  | 'NIGHT_GUARD'
  | 'NIGHT_WOLF'
  | 'NIGHT_WITCH'
  | 'NIGHT_SEER'
  | 'DAWN'
  | 'SHERIFF_ELECTION' // Phase 1 保留但跳過
  | 'DAY_SPEECH'
  | 'DAY_VOTE'
  | 'EXILE_PK'
  | 'LAST_WORDS'
  | 'HUNTER_SHOOT'
  | 'CHECK_WIN'
  // V20 輕量模式：一夜依序行動 → 自由交叉討論 → DAY_VOTE 同時投票
  | 'SMALL_NIGHT'
  | 'SMALL_DISCUSS'
  | 'GAME_OVER';

/** 伺服端回給客戶端的錯誤碼（第 7 節）。 */
export type ErrorCode =
  | 'NOT_HOST'
  | 'PHASE_NOT_ALLOWED'
  | 'GAME_IN_PROGRESS'
  | 'NICKNAME_TAKEN'
  | 'SEAT_FULL'
  | 'INVALID_TARGET'
  | 'NO_SESSION'
  | 'INVALID_INPUT'
  | 'STALE_ACTION'
  | 'NOT_READY'
  | 'CONFIG_INVALID'
  | 'NOT_SEATED'
  | 'WITCH_DOUBLE_USE'
  | 'BAD_PASSWORD'
  | 'SERVER_FULL'
  | 'TOO_MANY_CONNECTIONS'
  | 'VOTE_PHASE_NO_SPEECH'
  | 'DEAD_CANNOT_SPEAK'
  | 'NOT_YOUR_TURN'
  | 'DEAD_CHAT_ONLY_FOR_DEAD'
  | 'KICKED'
  // 第二階段角色專用
  | 'NOT_YOUR_ROLE'
  | 'ALREADY_USED'
  | 'SILENCED'
  | 'INVALID_LOVERS'
  // 第三階段
  | 'LOBBY_CHAT_CLOSED'
  | 'GHOST_CHAT_NOT_ALLOWED'
  | 'JAILED';

export interface RoleDef {
  id: RoleId;
  name: string;
  camp: Camp;
  nightOrder: number | null; // null 代表無夜間行動
  desc: string;
  implemented: boolean; // Phase 2 預留角色為 false
}

export interface RoleCount {
  roleId: RoleId;
  count: number;
}

export interface GameConfig {
  roles: RoleCount[];
  winCondition: WinCondition;
  sheriffEnabled: boolean; // Phase 1 強制 false
  speechSeconds: number; // v3：0 = 不限秒數（1～3600 為有限秒）
  voteSeconds: number;
  nightSeconds: number;
  guardWitchConflict: GuardWitchConflict;
  advanceWhenAllReady: boolean;
  lastWordsSeconds: number;
  /**
   * V3 高階玩法：靈魂互換。主持人於等待大廳開啟，開局後凍結。
   * 開啟後，從「第 1 天結束進入第 2 夜」開始，每晚入夜前抽取一次：
   * 第 1 次 50%，之後每次 +5%，上限 100%（見 shared/constants.ts 的 soulSwapChancePct）。
   * **一局只會發動一次**：抽中後角色重新分配，之後的夜晚不再抽取。
   */
  soulSwap: boolean;
  /** V4：遊戲模式（'standard' 一般／'small' 少人）。開局後凍結。 */
  mode: GameMode;
  /** V4：輕量模式的討論題目（主持人可留空，上限 80 字）。 */
  smallTopic: string;
  /** V20：輕量模式自由討論秒數（預設 180，合法範圍 60～600）。 */
  smallDiscussSeconds: number;
}

export interface Seat {
  index: number; // 1..10 固定
  playerId: string | null; // sessionId；AI 為 'ai:<personaId>'
  nickname: string | null;
  online: boolean;
  ready: boolean;
  role: RoleId | null; // 開局後才有
  alive: boolean | null; // 開局後才有
  isHost: boolean;
  /** V3：是否為 AI 陪玩（由主持人加入，最多補到 10 人）。 */
  isAi?: boolean;
  /** V17：真人遊戲中離線，座位保留由 AI 接管（公開標示）；本人回來清除。 */
  aiTakeover?: boolean;
  /** V20：目前所在畫面（'hub' 遊戲室主頁／'wolf' 狼人殺大廳或對局）；新入座預設 'hub'。 */
  presence?: 'hub' | 'wolf' | 'undercover' | 'monopoly';
}

export interface ChatMessage {
  /** AS 增量聊天：伺服端單調遞增 id，前端合併去重用；舊訊息/舊伺服端可能缺省。 */
  id?: number;
  channel: Channel;
  senderId: string | null; // system_log 為 null
  nickname: string | null;
  text: string;
  ts: number;
  /** v3：ghost_chat 專用，僅這兩名 playerId 可見；其餘頻道為 undefined。 */
  ghostViewers?: [string, string];
}

export interface NightActions {
  guardTarget: string | null;
  lastGuardTarget: string | null; // 上一夜守護對象（不可連守）
  wolfVotes: Record<string, string | null>; // playerId -> targetId
  wolfTarget: string | null; // 共同刀人結果
  witchSaveUsed: boolean;
  witchPoisonUsed: boolean;
  witchSaveTarget: string | null;
  witchPoisonTarget: string | null;
  seerResults: Record<string, { targetId: string; camp: CheckResult }>; // 當夜查驗（僅該預言家可見）
  poisonedVictims: string[]; // 被毒死者（獵人／狼王不可開槍）
  // ---- 第二階段：當夜行動資料（跨輪保留規則見 state.ts clearNightForNewRound）----
  crowTarget: string | null; // 烏鴉當夜詛咒對象 → 天亮後轉為本輪投票加票對象
  beautyCharmTarget: string | null; // 狼美人當夜魅惑對象（跨輪保留直到狼美人出局）
  detectiveResults: Record<string, { targetId: string; camp: CheckResult }>; // 偵探村民查驗（私有）
  // ---- 第三階段：獄卒 ----
  jailTarget: string | null; // 當夜被關押者（僅獄卒可見）
  lastJailTarget: string | null; // 上一夜關押對象（不可連關）
}

/** 死亡原因（第二階段擴充）。 */
export type DeathCause = 'wolf' | 'poison' | 'exile' | 'hunter' | 'lover' | 'self_explode' | 'duel';

export interface DeathInfo {
  playerId: string;
  cause: DeathCause;
  canShoot: boolean; // 獵人／狼王被毒不可開槍；殉情／自爆不可開槍
}

export interface RoomState {
  phase: Phase;
  seats: Seat[];
  config: GameConfig | null; // 開局時快照，中途不可改
  configDraft: GameConfig; // WAITING 階段主持人編輯用
  speechQueue: string[]; // 當前發言隊列的 playerId 陣列
  speakerIndex: number;
  currentSpeakerId: string | null; // 遺言時為出局者
  deadline: number; // 當前階段截止時間戳
  nightActions: NightActions;
  nightSubmitted: Record<string, boolean>; // 當夜各角色是否已提交行動（advanceWhenAllReady 用）
  /** 預言家查驗歷史：playerId → 逐晚累積的查驗結果。開新局／重置時清空。 */
  seerHistory: Record<string, { targetId: string; camp: CheckResult }[]>;
  // ---- 第二階段狀態欄位（全部在 START_GAME / RESET_GAME 正確初始化與清空）----
  /** 情侶：[playerId, playerId] | null；由丘比特第一夜連結。 */
  lovers: [string, string] | null;
  /** 白痴是否已翻牌（翻牌後喪失投票權）。playerId → boolean。 */
  idiotRevealed: Record<string, boolean>;
  /** 禁言長老是否已用過技能。playerId → boolean。 */
  elderSilenceUsed: Record<string, boolean>;
  /** 下一輪 DAY_SPEECH 要跳過的玩家（禁言長老指定）。 */
  silencedNextDay: string | null;
  /** 本輪 DAY_SPEECH 被跳過的玩家（顯示用）。 */
  silencedThisDay: string | null;
  /** 本輪投票中「被詛咒者得票 +1」的對象（烏鴉天亮後寫入）。 */
  crowCurseForVote: string | null;
  /** 騎士決鬥是否已用過。playerId → boolean。 */
  knightDuelUsed: Record<string, boolean>;
  /** 偵探村民是否已用過查驗。playerId → boolean。 */
  detectiveUsed: Record<string, boolean>;
  /** 白狼王是否已自爆（避免重複）。 */
  whiteWolfExploded: boolean;
  /** 主持人指定的替補村民 playerId（公開標記，等待大廳可設）。 */
  substituteId: string | null;
  // ---- 第三階段狀態 ----
  /** 本局公開的角色配置（具體角色名＋數量，不含誰拿到什麼）。START_GAME 產生。 */
  publicRoleConfig: { roleId: RoleId; name: string; count: number }[];
  /** 幽靈是否已用過本局唯一的對話機會。playerId → boolean。 */
  ghostUsed: Record<string, boolean>;
  /** 幽靈已建立的私聊：[幽靈 playerId, 被喚醒死者 playerId] | null。 */
  ghostPair: [string, string] | null;
  /** 幽靈私聊是否已啟用（供前端顯示輸入框）。 */
  ghostChatOpen: boolean;
  votes: Record<string, string | null>; // playerId -> targetPlayerId（null 為棄票）
  pkCandidates: string[]; // 平票 PK 候選人
  messages: ChatMessage[]; // 全頻道訊息（含 channel 標記），由 projectStateFor 依視角裁剪
  history: { ts: number; phase: Phase; text: string }[];
  round: number;
  phaseToken: number; // 每次進 phase 遞增，舊 timer 回呼比對後丟棄
  lastWordsQueue: string[]; // 待遺言者
  hunterPending: string | null; // 等待開槍的獵人
  killedTonight: string[]; // 本夜死者（供 DAWN 公告）
  exileTarget: string | null;
  winner: Winner | null;
  sheriffId: string | null; // Phase 2 使用
  revealedRoles: Record<string, RoleId> | null; // 僅 GAME_OVER 後非 null
  started: boolean;
  lastActiveAt: number; // 15.6 保活用
  /**
   * V3 修正：本輪是否已進入過白天發言。
   * 夜晚有人死亡時流程為 DAWN → 遺言 → CHECK_WIN；若不加此旗標，
   * CHECK_WIN 會直接跳回夜晚，整個白天的討論與投票被跳過（嚴重流程 bug）。
   */
  dayPhaseDoneThisRound: boolean;
  /**
   * V3 靈魂互換：本局已實際發動的次數（抽取失敗不計）。**一局最多一次**，故只會是 0 或 1。
   * 成功發動後，之後的夜晚不再抽取。
   */
  soulSwapCount: number;
  // ---- V20 輕量模式（One Night 式）狀態；派對模式恆為空值／'done' ----
  /** 中央牌（3 張，未發給任何玩家）。**不可公開**，僅 GAME_OVER 後由 smallFinalCenter 公開。 */
  centerCards: RoleId[];
  /** 每位玩家的初始牌（夜間依初始牌行動；seat.role 為當前／最終牌，可能已被交換）。 */
  smallInitialRoles: Record<string, RoleId>;
  /** 目前夜間步驟；無行動者的步驟由 game.ts 自動跳過。 */
  smallNightStep: SmallNightStep;
  /** 每人私有夜間資訊文字（互認／查看／交換結果）。只給本人，絕不進 system_log。 */
  smallNightInfo: Record<string, string[]>;
  /** 當前步驟已行動者（每步重置）。 */
  smallActed: Record<string, boolean>;
}

// ---------- 伺服端視角裁剪後的公開狀態 ----------

export interface PublicSeat {
  index: number;
  playerId: string | null;
  nickname: string | null;
  online: boolean;
  ready: boolean;
  alive: boolean | null;
  isHost: boolean;
  /** V3：該座位是否為 AI 陪玩（公開資訊，讓大家知道有 AI 在場）。 */
  isAi?: boolean;
  /** V17：真人離線由 AI 接管中（公開標示）。 */
  aiTakeover?: boolean;
}

export interface PublicSelf {
  playerId: string;
  seatIndex: number | null;
  isHost: boolean;
  // 只有自己看得到自己的角色。輕量模式討論前顯示「初始牌」（最終牌可能已被換走，
  // 結算才公開）；GAME_OVER 後為最終牌。
  role: RoleId | null;
  alive: boolean | null;
}

export interface PublicPrivateInfo {
  // 依角色給予的私有資訊，永遠不含他人 role
  wolfTeammates: string[]; // 狼隊友 playerId
  wolfTarget: string | null; // 狼隊當夜刀人結果
  seerResult: { targetId: string; camp: CheckResult }[]; // 當夜查驗結果（向後相容）
  seerHistory: { targetId: string; camp: CheckResult }[]; // 逐晚累積的查驗歷史
  witchHasAntidote: boolean;
  witchHasPoison: boolean;
  witchVictimTonight: string | null; // 女巫可救的當夜被刀者
  guardLastTarget: string | null;
  canActNight: boolean; // 當前夜晚階段是否輪到自己行動
  // ---- 第二階段私有資訊（僅對應角色看得到，其餘一律空值／null）----
  /** 丘比特：本局情侶對象 [pid1, pid2]；僅丘比特可見。 */
  loverPair: [string, string] | null;
  /** 狼美人：當夜魅惑對象；僅狼美人可見。 */
  beautyCharmTarget: string | null;
  /** 烏鴉：當夜詛咒對象；僅烏鴉可見。 */
  crowTarget: string | null;
  /** 偵探村民：自己的查驗結果；僅該偵探可見。 */
  detectiveResult: { targetId: string; camp: CheckResult } | null;
  /** 自己是否還能用一次偵探查驗。 */
  detectiveAvailable: boolean;
  /** 自己是否還能用一次騎士決鬥／長老禁言（依角色）。 */
  skillAvailable: boolean;
  /** 自己是白狼王且尚未自爆、目前處於可自爆階段。 */
  canExplode: boolean;
  /** 自己是騎士且尚未決鬥、目前處於可決鬥階段。 */
  canDuel: boolean;
  /** 自己是長老且尚未禁言、目前處於可禁言階段。 */
  canSilence: boolean;
  // ---- 第三階段私有資訊 ----
  /** 獄卒：當夜關押對象；僅獄卒可見。 */
  jailTarget: string | null;
  /** 獄卒：上一夜關押對象（不可連關）；僅獄卒可見。 */
  jailLastTarget: string | null;
  /** 幽靈本人：是否還能發起本局唯一的私聊。 */
  ghostAvailable: boolean;
  /** 自己是否為「被喚醒的死者」或「幽靈本人」，可看／可送 ghost_chat。 */
  ghostChatForMe: boolean;
  /** 被喚醒的死者：幽靈的 playerId（僅該死者與幽靈可見）。 */
  ghostPartnerId: string | null;
  // ---- V20 輕量模式私有資訊（僅本人；派對模式為空值）----
  /** 自己的夜間資訊（互認／查看／交換結果）。 */
  smallNightInfo: string[];
  /** 當前夜間步驟輪到自己且尚未行動。 */
  smallCanAct: boolean;
  /** 自己的初始牌（最終牌可能已被換走，結算才公開）。 */
  smallInitialRole: RoleId | null;
}

export interface PublicState {
  phase: Phase;
  round: number;
  phaseToken: number;
  deadline: number;
  seats: PublicSeat[];
  self: PublicSelf;
  config: GameConfig | null;
  configDraft: GameConfig;
  speechQueue: string[];
  speakerIndex: number;
  currentSpeakerId: string | null;
  currentSpeakerNickname: string | null;
  messages: ChatMessage[];
  history: { ts: number; phase: Phase; text: string }[];
  votedCount: number;
  voteTargets: string[] | null; // DAY_VOTE/EXILE_PK 時可投票對象（PK 時為候選人）
  pkCandidates: string[];
  privateInfo: PublicPrivateInfo;
  winner: Winner | null;
  revealedRoles: Record<string, RoleId> | null; // 僅 GAME_OVER
  hunterShooterId: string | null;
  lastWordsQueue: string[];
  sheriffId: string | null;
  nicknameByPlayerId: Record<string, string>; // 供顯示，不含角色
  canStart: boolean;
  startBlockReason: string | null;
  // ---- 第二階段公開資訊（全體可見，不含他人角色）----
  /** 白痴翻牌公開：playerId → 是否已翻牌。 */
  idiotRevealed: Record<string, boolean>;
  /** 本輪發言被禁言的玩家（公開）。 */
  silencedThisDay: string | null;
  /** 本輪投票被詛咒者（公開，大家知道誰被加票）。 */
  crowCurseForVote: string | null;
  /** 主持人指定的替補村民（公開標記）。 */
  substituteId: string | null;
  /** 本局是否有情侶（公開，但不透露是誰）。 */
  hasLovers: boolean;
  // ---- 第三階段公開資訊（全體可見，不含誰拿到什麼）----
  /** 本局具體角色配置：白狼王 ×1、偵探村民 ×1…（僅板子組成）。 */
  publicRoleConfig: { roleId: RoleId; name: string; count: number }[];
  /** 發言秒數是否為「不限時」（前端顯示用）。 */
  speechUnlimited: boolean;
  /** V3：可加入的 AI 陪玩角色清單（主持人選單用；不含任何 prompt）。 */
  aiRoster?: { id: string; displayName: string; work: string }[];
  /** V3 靈魂互換：本局已發動次數（公開；0 = 從未發動）。 */
  soulSwapCount: number;
  /** V4：本局模式（公開）。 */
  mode: GameMode;
  /** V4：輕量模式討論題目（公開；派對模式為空字串）。 */
  smallTopic: string;
  // ---- V20 輕量模式公開資訊（不含任何人的牌面）----
  /** 目前夜間步驟（公開流程；不透露誰在行動）。 */
  smallNightStep: SmallNightStep;
  /** 中央牌張數（輕量模式恆 3；派對模式 0）。 */
  smallCenterCount: number;
  /** 中央牌牌面，僅 GAME_OVER 公開，其餘一律 null。 */
  smallFinalCenter: RoleId[] | null;
  /**
   * V20：已進入狼人殺等待大廳的「其他」在線玩家數（不含自己、不含還在主頁的人）。
   * 僅 WAITING 時計算，非 WAITING 恆 0（主頁卡片顯示「對局進行中」）。
   */
  wolfLobbyWaitingCount: number;
  /** DY：狼人殺是否非等待中（對局／結算）；主頁卡片用。未入座摘要的 phase 已粗化，以此為準。 */
  wolfInGame: boolean;
  /** 誰是臥底／大富翁主頁卡片：該遊戲等待大廳其他真人數與是否對局中。 */
  ucLobbyWaitingCount: number;
  ucInGame: boolean;
  mpLobbyWaitingCount: number;
  mpInGame: boolean;
  /** AY 欄位級 diff：此全量在該連線上的序號；state_patch 以 base 對齊它。投影本身不填，廣播層填。 */
  stateSeq?: number;
}

/**
 * AY 欄位級 diff（狼人殺 state）：只送與該連線上一份投影不同的頂層欄位。
 * messages 不整包送：messagesDrop＝從前端訊息頭部丟棄幾則（上限淘汰／大廳清空），
 * messagesAppend＝尾部新增（前端以 id 去重合併，聊天增量已送過的不重複）。
 * base 必須等於前端目前 stateSeq，否則前端忽略並 request_state 全量校準。
 * 全量 state_update 仍是 join／重連／request_state／無法安全 diff 時的校準路徑。
 */
export interface StatePatch {
  base: number;
  seq: number;
  fields: Partial<PublicState>;
  messagesDrop?: number;
  messagesAppend?: ChatMessage[];
}

// ---------- 誰是臥底 / 大富翁（V39）----------
export type GameKind = 'wolf' | 'undercover' | 'monopoly';
export interface MiniSeat {
  index: number;
  playerId: string;
  nickname: string;
  isAi: boolean;
  isHost: boolean;
  online: boolean;
  ready: boolean;
}
export interface MiniMessage {
  /** AS 增量聊天：伺服端單調遞增 id，前端合併去重用。 */
  id?: number;
  senderId: string | null;
  nickname: string | null;
  text: string;
  ts: number;
  system?: boolean;
}
export type UcPhase = 'WAITING' | 'DESCRIBE' | 'VOTE' | 'PK_VOTE' | 'GAME_OVER';
export interface UcPublicState {
  phase: UcPhase;
  seats: MiniSeat[];
  selfId: string;
  /** 自己的詞（僅本人；未開局 null）。 */
  myWord: string | null;
  round: number;
  currentSpeakerId: string | null;
  describedIds: string[];
  aliveIds: string[];
  /** 出局者身分公開：playerId -> 'undercover'|'civilian'（不公布詞）。 */
  revealed: Record<string, 'undercover' | 'civilian'>;
  votedIds: string[];
  pkCandidates: string[];
  winner: 'civilian' | 'undercover' | null;
  /** 結算公開：臥底名單與雙方詞（僅 GAME_OVER）。 */
  finalReveal: { undercoverIds: string[]; civilianWord: string; undercoverWord: string } | null;
  /** EV：含結算後已離座者的暱稱快照。 */
  nicknameByPlayerId: Record<string, string>;
  messages: MiniMessage[];
  canStart: boolean;
  startBlockReason: string | null;
  /** BE 欄位級 diff：此全量在該連線上的序號；uc_state_patch 以 base 對齊它。投影不填，廣播層填。 */
  stateSeq?: number;
}
export type MpPhase = 'WAITING' | 'PLAYING' | 'GAME_OVER';
export type MpSpeed = 'quick' | 'standard';
export interface MpPlayerState {
  playerId: string;
  money: number;
  position: number;
  inJail: boolean;
  jailTurns: number;
  jailFreeCards: number;
  bankrupt: boolean;
}
export interface MpPublicState {
  phase: MpPhase;
  seats: MiniSeat[];
  selfId: string;
  speed: MpSpeed;
  players: MpPlayerState[];
  owners: Record<number, string>;
  houses: Record<number, number>;
  currentPlayerId: string | null;
  /** 目前等待真人決策：擲骰/買地/蓋房或結束/出獄選擇。 */
  pending: 'roll' | 'buy' | 'build' | 'jail' | null;
  pendingTile: number | null;
  lastDice: [number, number] | null;
  turnCount: number;
  turnLimit: number;
  winnerId: string | null;
  nicknameByPlayerId: Record<string, string>;
  messages: MiniMessage[];
  canStart: boolean;
  startBlockReason: string | null;
  /** BE 欄位級 diff：此全量在該連線上的序號；mp_state_patch 以 base 對齊它。投影不填，廣播層填。 */
  stateSeq?: number;
}
/**
 * BE 欄位級 diff（小遊戲 uc/mp state，比照 AY 狼人殺 StatePatch）：只送變動的頂層欄位；
 * messages 走 messagesDrop（頭部丟棄：投影上限淘汰／關房清空）＋messagesAppend（尾部新增，
 * 前端以 id 去重，聊天增量 uc_message/mp_message 已送過的不重複）。
 * base 必須等於前端目前該遊戲 stateSeq，否則前端忽略並 request_state 全量校準
 * （request_state 同時回狼人殺＋uc＋mp 三份全量）。uc/mp 序號各自獨立。
 */
export interface MiniStatePatch<S> {
  base: number;
  seq: number;
  fields: Partial<S>;
  messagesDrop?: number;
  messagesAppend?: MiniMessage[];
}
export type UcStatePatch = MiniStatePatch<UcPublicState>;
export type MpStatePatch = MiniStatePatch<MpPublicState>;
export interface MiniAck { ok: boolean; error?: ErrorPayload }


// ---------- Socket.IO 事件協定（第 8 節） ----------

export interface ActionMeta {
  phase: Phase;
  round: number;
  phaseToken: number;
}

export interface JoinPayload {
  nickname?: string;
  password?: string; // 僅在尚未取得 cookie 時使用；伺服端絕不回傳
}

/** v3：大廳聊天（WAITING）／幽靈私聊／幽靈發起。 */
export interface ChatLobbyPayload { text: string; }
export interface GhostChatPayload { text: string; }
export interface GhostTalkPayload { targetId: string; }

export interface SitPayload { seatIndex: number; }
export interface ReadyPayload { ready: boolean; }
export interface SetConfigPayload { config: GameConfig; }
export interface NightActionPayload extends ActionMeta {
  targetId: string | null;
  action?: 'save' | 'poison' | 'skip'; // 女巫用
}
export interface SpeakPayload extends ActionMeta { text: string; }
export interface VotePayload extends ActionMeta { targetId: string | null; }
export interface HunterShootPayload extends ActionMeta { targetId: string | null; }
export interface ChatDeadPayload { text: string; }
export interface EndSpeechPayload extends ActionMeta {}

export interface ErrorPayload { code: string; message: string; }
export interface PhaseChangedPayload { phase: Phase; deadline: number; }
export interface RoomClosedPayload {
  reason: 'host_closed' | 'idle_reset';
  message: string;
}
export interface KickedPayload { message: string; }
export interface KickPlayerPayload { playerId: string; }

/** V20：輕量模式夜間行動（伺服端驗步驟／初始角色／目標合法性）。 */
export interface SmallNightActionPayload {
  action: SmallNightAction;
  targetId?: string;
  targetIds?: string[];
  centerIndex?: number;
  centerIndexes?: number[];
}

/** V3：主持人加入 AI 陪玩；personaIds 為要加入的角色 id（空陣列＝自動補滿全部）。 */
export interface FillAiPayload { personaIds?: string[]; }
export interface LeaveRoomAck { ok: boolean; error?: ErrorPayload; }
export interface CloseRoomAck { ok: boolean; error?: ErrorPayload; }
export interface KickPlayerAck { ok: boolean; error?: ErrorPayload; }

// ---- 第二階段角色事件 ----
export interface KnightDuelPayload { targetId: string; }
export interface ElderSilencePayload { targetId: string; }
export interface WhiteWolfExplodePayload { targetId: string | null; }
export interface CupidLinkPayload { firstId: string; secondId: string; }
export interface DesignateSubstitutePayload { playerId: string; }
export interface SkillAck { ok: boolean; error?: ErrorPayload; }
export interface SpeakerChangedPayload {
  currentSpeakerId: string | null;
  nickname: string | null;
  deadline: number;
}
export interface GameOverPayload {
  winner: Winner | null;
  roles: Record<string, RoleId>;
}

export interface ServerToClientEvents {
  joined: (p: { playerId: string; nickname: string; resumed: boolean; miniSeats?: { undercover: boolean; monopoly: boolean } }) => void;
  join_failed: (p: ErrorPayload) => void;
  room_closed: (p: RoomClosedPayload) => void;
  kicked: (p: KickedPayload) => void;
  state_update: (p: PublicState) => void;
  /** AY：欄位級增量；base 對不上時前端 request_state 全量校準。 */
  state_patch: (p: StatePatch) => void;
  phase_changed: (p: PhaseChangedPayload) => void;
  speaker_changed: (p: SpeakerChangedPayload) => void;
  message: (p: ChatMessage) => void;
  game_over: (p: GameOverPayload) => void;
  error: (p: ErrorPayload) => void;
  your_turn: (p: { phase: Phase; deadline: number }) => void; // 夜晚僅對相關角色
  heartbeat_ack: (p: { ts: number }) => void;
  uc_state: (p: UcPublicState) => void;
  mp_state: (p: MpPublicState) => void;
  /** BE：小遊戲欄位級增量；base 對不上時前端 request_state 全量校準。 */
  uc_state_patch: (p: UcStatePatch) => void;
  mp_state_patch: (p: MpStatePatch) => void;
  /** AS 增量聊天：純聊天只送這一則，不再全量 uc_state/mp_state（+狼人殺 state）。 */
  uc_message: (p: MiniMessage) => void;
  mp_message: (p: MiniMessage) => void;
  /** 某款遊戲關房/被踢：回選擇頁保留登入。 */
  mini_closed: (p: { game: 'undercover' | 'monopoly'; message: string }) => void;
  mini_kicked: (p: { game: 'undercover' | 'monopoly'; message: string }) => void;
}

export interface ClientToServerEvents {
  join: (p: JoinPayload, ack?: (r: { ok: boolean; error?: ErrorPayload }) => void) => void;
  /** V20：回報目前所在畫面（主頁 'hub'／狼人殺大廳或對局 'wolf'），供主頁卡片人數計算。 */
  set_presence: (p: { location: 'hub' | 'wolf' | 'undercover' | 'monopoly' }) => void;
  /** 遊戲室層→狼人殺層：按狼人殺卡時才入座；對局進行中回 GAME_IN_PROGRESS。 */
  enter_wolf: (ack?: (r: { ok: boolean; error?: ErrorPayload }) => void) => void;
  sit: (p: SitPayload) => void;
  stand: () => void;
  ready: (p: ReadyPayload) => void;
  claim_host: () => void;
  set_config: (p: SetConfigPayload) => void;
  start_game: () => void;
  night_action: (p: NightActionPayload) => void;
  speak: (p: SpeakPayload) => void;
  end_speech: (p: EndSpeechPayload) => void;
  /** V4：主持人強制換下一位發言者（僅 DAY_SPEECH／LAST_WORDS）。 */
  force_advance: () => void;
  vote: (p: VotePayload) => void;
  hunter_shoot: (p: HunterShootPayload) => void;
  chat_dead: (p: ChatDeadPayload) => void;
  heartbeat: () => void;
  request_state: () => void;
  reset_game: () => void; // GAME_OVER 後回到等待大廳，重新開局
  close_room: (ack?: (r: CloseRoomAck) => void) => void;
  leave_room: (ack?: (r: LeaveRoomAck) => void) => void;
  /** 狼人殺層→遊戲室層：釋放座位但保留登入，回遊戲選擇頁。 */
  leave_wolf: (ack?: (r: LeaveRoomAck) => void) => void;
  kick_player: (p: KickPlayerPayload, ack?: (r: KickPlayerAck) => void) => void;
  // ---- 第二階段角色主動技能（伺服端驗角色／階段／目標存活／一次性）----
  knight_duel: (p: KnightDuelPayload, ack?: (r: SkillAck) => void) => void;
  elder_silence: (p: ElderSilencePayload, ack?: (r: SkillAck) => void) => void;
  white_wolf_explode: (p: WhiteWolfExplodePayload, ack?: (r: SkillAck) => void) => void;
  cupid_link: (p: CupidLinkPayload, ack?: (r: SkillAck) => void) => void;
  designate_substitute: (p: DesignateSubstitutePayload, ack?: (r: SkillAck) => void) => void;
  // ---- 第三階段 ----
  chat_lobby: (p: ChatLobbyPayload) => void;
  ghost_talk: (p: GhostTalkPayload, ack?: (r: SkillAck) => void) => void;
  ghost_reply: (p: GhostChatPayload) => void;
  // ---- V3 第 20/21 項：主持人加入／移除 AI 陪玩 ----
  fill_ai: (p: FillAiPayload, ack?: (r: SkillAck) => void) => void;
  clear_ai: (ack?: (r: SkillAck) => void) => void;
  // ---- V20 輕量模式 ----
  /** 夜間行動（依 privateInfo.smallCanAct 顯示操作）。EW：ack 以實際生效為準。 */
  small_night_action: (p: SmallNightActionPayload, ack?: (r: SkillAck) => void) => void;
  /** 主持人提前結束自由討論，進入投票。 */
  small_end_discussion: (ack?: (r: SkillAck) => void) => void;
  // ---- 誰是臥底 ----
  uc_enter: (ack?: (r: MiniAck) => void) => void;
  uc_leave: (ack?: (r: MiniAck) => void) => void;
  uc_ready: (p: { ready: boolean }) => void;
  uc_fill_ai: (ack?: (r: MiniAck) => void) => void;
  uc_clear_ai: (ack?: (r: MiniAck) => void) => void;
  uc_start: (ack?: (r: MiniAck) => void) => void;
  uc_describe: (p: { text: string }, ack?: (r: MiniAck) => void) => void;
  uc_vote: (p: { targetId: string | null }, ack?: (r: MiniAck) => void) => void;
  uc_chat: (p: { text: string }) => void;
  uc_kick: (p: { playerId: string }, ack?: (r: MiniAck) => void) => void;
  uc_close: (ack?: (r: MiniAck) => void) => void;
  uc_reset: (ack?: (r: MiniAck) => void) => void;
  // ---- 大富翁 ----
  mp_enter: (ack?: (r: MiniAck) => void) => void;
  mp_leave: (ack?: (r: MiniAck) => void) => void;
  mp_ready: (p: { ready: boolean }) => void;
  mp_fill_ai: (ack?: (r: MiniAck) => void) => void;
  mp_clear_ai: (ack?: (r: MiniAck) => void) => void;
  mp_set_speed: (p: { speed: MpSpeed }) => void;
  mp_start: (ack?: (r: MiniAck) => void) => void;
  mp_roll: (ack?: (r: MiniAck) => void) => void;
  mp_buy: (p: { buy: boolean }, ack?: (r: MiniAck) => void) => void;
  mp_build: (p: { tileIndex: number }, ack?: (r: MiniAck) => void) => void;
  mp_end_turn: (ack?: (r: MiniAck) => void) => void;
  mp_jail_choice: (p: { choice: 'pay' | 'card' | 'roll' }, ack?: (r: MiniAck) => void) => void;
  mp_chat: (p: { text: string }) => void;
  mp_kick: (p: { playerId: string }, ack?: (r: MiniAck) => void) => void;
  mp_close: (ack?: (r: MiniAck) => void) => void;
  mp_reset: (ack?: (r: MiniAck) => void) => void;
}

export interface LoginRequest { password: string; nickname: string; }
export interface LoginResponse {
  ok?: boolean;
  code?: string;
  message?: string;
}
