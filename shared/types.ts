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
  | 'cupid';

export type Camp = 'wolf' | 'god' | 'villager' | 'third';
export type CheckResult = 'wolf' | 'good'; // 預言家查驗只區分「狼／非狼好人」
export type WinCondition = 'slaughter_side' | 'slaughter_all';
export type GuardWitchConflict = 'die' | 'live';

export type Phase =
  | 'WAITING'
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
  | 'GAME_OVER';

export type Channel = 'public_speech' | 'dead_chat' | 'system_log';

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
  | 'RATE_LIMITED'
  | 'BAD_PASSWORD'
  | 'SERVER_FULL'
  | 'TOO_MANY_CONNECTIONS'
  | 'VOTE_PHASE_NO_SPEECH'
  | 'DEAD_CANNOT_SPEAK'
  | 'NOT_YOUR_TURN'
  | 'DEAD_CHAT_ONLY_FOR_DEAD'
  | 'KICKED';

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
  speechSeconds: number;
  voteSeconds: number;
  nightSeconds: number;
  guardWitchConflict: GuardWitchConflict;
  advanceWhenAllReady: boolean;
  lastWordsSeconds: number;
}

export interface Seat {
  index: number; // 1..10 固定
  playerId: string | null; // sessionId
  nickname: string | null;
  online: boolean;
  ready: boolean;
  role: RoleId | null; // 開局後才有
  alive: boolean | null; // 開局後才有
  isHost: boolean;
}

export interface ChatMessage {
  channel: Channel;
  senderId: string | null; // system_log 為 null
  nickname: string | null;
  text: string;
  ts: number;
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
  poisonedVictims: string[]; // 被毒死者（獵人不可開槍）
}

export interface DeathInfo {
  playerId: string;
  cause: 'wolf' | 'poison' | 'exile' | 'hunter' | 'lover';
  canShoot: boolean; // 獵人被毒不可開槍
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
  winner: 'wolf' | 'good' | null;
  sheriffId: string | null; // Phase 2 使用
  revealedRoles: Record<string, RoleId> | null; // 僅 GAME_OVER 後非 null
  started: boolean;
  lastActiveAt: number; // 15.6 保活用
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
}

export interface PublicSelf {
  playerId: string;
  seatIndex: number | null;
  isHost: boolean;
  role: RoleId | null; // 只有自己看得到自己的角色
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
  winner: 'wolf' | 'good' | null;
  revealedRoles: Record<string, RoleId> | null; // 僅 GAME_OVER
  hunterShooterId: string | null;
  lastWordsQueue: string[];
  sheriffId: string | null;
  nicknameByPlayerId: Record<string, string>; // 供顯示，不含角色
  canStart: boolean;
  startBlockReason: string | null;
}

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
export interface LeaveRoomAck { ok: boolean; error?: ErrorPayload; }
export interface CloseRoomAck { ok: boolean; error?: ErrorPayload; }
export interface KickPlayerAck { ok: boolean; error?: ErrorPayload; }
export interface SpeakerChangedPayload {
  currentSpeakerId: string | null;
  nickname: string | null;
  deadline: number;
}
export interface GameOverPayload {
  winner: 'wolf' | 'good' | null;
  roles: Record<string, RoleId>;
}

export interface ServerToClientEvents {
  joined: (p: { playerId: string; nickname: string; resumed: boolean }) => void;
  join_failed: (p: ErrorPayload) => void;
  room_closed: (p: RoomClosedPayload) => void;
  kicked: (p: KickedPayload) => void;
  state_update: (p: PublicState) => void;
  phase_changed: (p: PhaseChangedPayload) => void;
  speaker_changed: (p: SpeakerChangedPayload) => void;
  message: (p: ChatMessage) => void;
  game_over: (p: GameOverPayload) => void;
  error: (p: ErrorPayload) => void;
  your_turn: (p: { phase: Phase; deadline: number }) => void; // 夜晚僅對相關角色
  heartbeat_ack: (p: { ts: number }) => void;
}

export interface ClientToServerEvents {
  join: (p: JoinPayload, ack?: (r: { ok: boolean; error?: ErrorPayload }) => void) => void;
  sit: (p: SitPayload) => void;
  stand: () => void;
  ready: (p: ReadyPayload) => void;
  claim_host: () => void;
  set_config: (p: SetConfigPayload) => void;
  start_game: () => void;
  night_action: (p: NightActionPayload) => void;
  speak: (p: SpeakPayload) => void;
  end_speech: (p: EndSpeechPayload) => void;
  vote: (p: VotePayload) => void;
  hunter_shoot: (p: HunterShootPayload) => void;
  chat_dead: (p: ChatDeadPayload) => void;
  heartbeat: () => void;
  request_state: () => void;
  reset_game: () => void; // GAME_OVER 後回到等待大廳，重新開局
  close_room: (ack?: (r: CloseRoomAck) => void) => void;
  leave_room: (ack?: (r: LeaveRoomAck) => void) => void;
  kick_player: (p: KickPlayerPayload, ack?: (r: KickPlayerAck) => void) => void;
}

export interface LoginRequest { password: string; nickname: string; }
export interface LoginResponse {
  ok?: boolean;
  code?: string;
  message?: string;
}
