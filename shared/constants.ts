// 共用常數：前後端皆引用，避免數字散落各處。
import type { GameConfig, RoleCount, RoleDef, RoleId } from './types.js';

export const MAX_SEATS = 10;
export const MIN_PLAYERS = 4;
export const MAX_PLAYERS = 10;

export const MAX_ATTEMPTS = 5;
export const WINDOW_MS = 15 * 60 * 1000;
export const MAX_PER_IP = 10;
export const MAX_TOTAL = 20;

export const MAX_NICKNAME = 20;
export const MAX_MESSAGE = 500;
export const MAX_PASSWORD_INPUT = 64;
export const SPEECH_THROTTLE_MS = 2000;
export const JWT_TTL_SECONDS = 12 * 60 * 60;
export const SESSION_COOKIE = 'wolf_session';

/**
 * 可由環境變數覆寫的毫秒常數（測試用短秒數）。
 * 前端打包時 globalThis.process 不存在，必須安全降級為預設值，不可直接寫 process.env。
 */
function envMs(key: string, fallback: number): number {
  try {
    const v = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env?.[key];
    if (v === undefined || v === '') return fallback;
    const n = Number(v);
    return Number.isFinite(n) && n >= 0 ? n : fallback;
  } catch {
    return fallback;
  }
}

/** 沒有任何已入座玩家在線滿此時間 → 清空房間與登入狀態。 */
export const IDLE_RESET_MS = envMs('IDLE_RESET_MS', 20 * 60 * 1000);
/** WAITING 階段玩家斷線後保留座位供重新整理的時間。 */
export const WAITING_SEAT_TTL_MS = envMs('WAITING_SEAT_TTL_MS', 2 * 60 * 1000);

// 角色註冊表。Phase 2 角色只佔註冊位，implemented: false，無 handler。
export const ROLE_DEFS: RoleDef[] = [
  { id: 'guard', name: '守衛', camp: 'god', nightOrder: 1, desc: '每晚守護一人，該玩家當夜免疫狼刀；不可連續兩晚守同一人。', implemented: true },
  { id: 'werewolf', name: '狼人', camp: 'wolf', nightOrder: 2, desc: '夜間與狼隊友共同選擇刀人目標；可看見狼隊友與當夜刀人結果。', implemented: true },
  { id: 'witch', name: '女巫', camp: 'god', nightOrder: 3, desc: '擁有一瓶解藥與一瓶毒藥，同夜不可同時使用；解藥可救當夜被刀者，毒藥可毒殺一人。', implemented: true },
  { id: 'seer', name: '預言家', camp: 'god', nightOrder: 4, desc: '每晚查驗一名玩家的陣營（狼／非狼），結果僅自己可見。', implemented: true },
  { id: 'hunter', name: '獵人', camp: 'god', nightOrder: null, desc: '被狼刀或被投票放逐時可開槍帶走一人；被毒死不可開槍。', implemented: true },
  { id: 'villager', name: '村民', camp: 'villager', nightOrder: null, desc: '無特殊能力，白天透過發言與投票找出狼人。', implemented: true },
  // ---- 第二階段預留 ----
  { id: 'idiot', name: '白痴', camp: 'god', nightOrder: null, desc: '被放逐時翻牌免死，但失去投票權。（第二階段）', implemented: false },
  { id: 'knight', name: '騎士', camp: 'god', nightOrder: null, desc: '白天可發起決鬥查驗一人。（第二階段）', implemented: false },
  { id: 'bear', name: '熊', camp: 'god', nightOrder: null, desc: '天亮時若左右鄰居有狼，上帝公布熊咆哮。（第二階段）', implemented: false },
  { id: 'elder', name: '禁言長老', camp: 'god', nightOrder: null, desc: '可禁止一名玩家次日發言。（第二階段）', implemented: false },
  { id: 'crow', name: '烏鴉', camp: 'god', nightOrder: null, desc: '每晚詛咒一人，次日投票時該玩家多一票。（第二階段）', implemented: false },
  { id: 'white_wolf_king', name: '白狼王', camp: 'wolf', nightOrder: 2, desc: '白天可自爆並帶走一人，立即入夜無遺言。（第二階段）', implemented: false },
  { id: 'wolf_beauty', name: '狼美人', camp: 'wolf', nightOrder: 2, desc: '夜晚魅惑一人，自己出局時該玩家殉情。（第二階段）', implemented: false },
  { id: 'wolf_king', name: '狼王', camp: 'wolf', nightOrder: 2, desc: '出局時可開槍帶走一人。（第二階段）', implemented: false },
  { id: 'hidden_wolf', name: '隱狼', camp: 'wolf', nightOrder: 2, desc: '被預言家查驗顯示為好人。（第二階段）', implemented: false },
  { id: 'vote_villager', name: '投票村民', camp: 'villager', nightOrder: null, desc: '投票時擁有 2 票權。（第二階段）', implemented: false },
  { id: 'detective_villager', name: '偵探村民', camp: 'villager', nightOrder: null, desc: '每局一次查驗機會。（第二階段）', implemented: false },
  { id: 'substitute_villager', name: '替補村民', camp: 'villager', nightOrder: null, desc: '可被主持人指定替補入座。（第二階段）', implemented: false },
  { id: 'cupid', name: '丘比特', camp: 'third', nightOrder: 1, desc: '開局連結兩人為情侶，一方死亡另一方殉情。（第二階段）', implemented: false },
];

export const ROLE_BY_ID: Record<RoleId, RoleDef> = Object.fromEntries(
  ROLE_DEFS.map((r) => [r.id, r]),
) as Record<RoleId, RoleDef>;

export const IMPLEMENTED_ROLE_IDS: RoleId[] = ROLE_DEFS.filter((r) => r.implemented).map((r) => r.id);

export const DEFAULT_CONFIG: GameConfig = {
  roles: [
    { roleId: 'werewolf', count: 3 },
    { roleId: 'seer', count: 1 },
    { roleId: 'witch', count: 1 },
    { roleId: 'hunter', count: 1 },
    { roleId: 'guard', count: 1 },
    { roleId: 'villager', count: 2 },
  ],
  winCondition: 'slaughter_side',
  sheriffEnabled: false, // Phase 1 強制 false
  speechSeconds: 60,
  voteSeconds: 45,
  nightSeconds: 30,
  guardWitchConflict: 'die',
  advanceWhenAllReady: true,
  lastWordsSeconds: 60,
};

// 內建板子（第 7 節）
export const PRESET_QUICK_4: RoleCount[] = [
  { roleId: 'werewolf', count: 1 },
  { roleId: 'seer', count: 1 },
  { roleId: 'villager', count: 2 },
  // 1 狼 1 神（預言家）2 民
];
export const PRESET_STANDARD_9: RoleCount[] = [
  { roleId: 'werewolf', count: 3 },
  { roleId: 'seer', count: 1 },
  { roleId: 'witch', count: 1 },
  { roleId: 'hunter', count: 1 },
  { roleId: 'guard', count: 0 },
  { roleId: 'villager', count: 3 },
  // 3 狼 3 神（預言家/女巫/獵人）3 民
];
export const PRESET_FUN_9: RoleCount[] = [
  { roleId: 'werewolf', count: 3 },
  { roleId: 'seer', count: 2 },
  { roleId: 'witch', count: 1 },
  { roleId: 'hunter', count: 1 },
  { roleId: 'guard', count: 0 },
  { roleId: 'villager', count: 2 },
  // 3 狼 4 神 2 民（雙預言家歡樂局）
];

export function configTotal(config: GameConfig): number {
  return config.roles.reduce<number>((sum, r) => sum + (Number.isFinite(r.count) ? r.count : 0), 0);
}

export function campOf(roleId: RoleId): 'wolf' | 'god' | 'villager' | 'third' {
  return ROLE_BY_ID[roleId]?.camp ?? 'villager';
}
