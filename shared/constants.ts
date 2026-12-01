// 共用常數：前後端皆引用，避免數字散落各處。
import type { GameConfig, RoleCount, RoleDef, RoleId } from './types.js';

export const MAX_SEATS = 10;
export const MIN_PLAYERS = 4;
export const MAX_PLAYERS = 10;

// 密碼錯誤「超過」此數（第 MAX_ATTEMPTS+1 次）即永久封鎖該 IP，無 15 分鐘視窗。
export const MAX_ATTEMPTS = 5;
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

// 角色註冊表。全部角色已解鎖（第二階段規則見 docs/phase2-rules.md、第三階段見 docs/phase3-rules.md）。
// 注意：nightOrder 僅為註冊展示用；實際夜間行動歸屬由 server/roleHandlers.ts 的 roleCanAct 判定。
export const ROLE_DEFS: RoleDef[] = [
  { id: 'guard', name: '守衛', camp: 'god', nightOrder: 1, desc: '每晚守護一人，該玩家當夜免疫狼刀；不可連續兩晚守同一人。', implemented: true },
  { id: 'werewolf', name: '狼人', camp: 'wolf', nightOrder: 2, desc: '夜間與狼隊友共同選擇刀人目標；可看見狼隊友與當夜刀人結果。', implemented: true },
  { id: 'witch', name: '女巫', camp: 'god', nightOrder: 3, desc: '擁有一瓶解藥與一瓶毒藥，同夜不可同時使用；解藥可救當夜被刀者，毒藥可毒殺一人。', implemented: true },
  { id: 'seer', name: '預言家', camp: 'god', nightOrder: 4, desc: '每晚查驗一名玩家的陣營（狼／非狼），結果僅自己可見；逐晚累積於查驗紀錄。', implemented: true },
  { id: 'hunter', name: '獵人', camp: 'god', nightOrder: null, desc: '被狼刀或被投票放逐時可開槍帶走一人；被毒死不可開槍。', implemented: true },
  { id: 'villager', name: '村民', camp: 'villager', nightOrder: null, desc: '無特殊能力，白天透過發言與投票找出狼人。', implemented: true },
  // ---- 第二階段（已解鎖）----
  { id: 'idiot', name: '白痴', camp: 'god', nightOrder: null, desc: '被投票放逐時翻牌免死，但從此失去投票權；翻牌後仍可發言、仍可被刀殺。', implemented: true },
  { id: 'knight', name: '騎士', camp: 'god', nightOrder: null, desc: '白天發言階段可發起一次決鬥：查到狼則對方出局，查到好人則自己出局。', implemented: true },
  { id: 'bear', name: '熊', camp: 'god', nightOrder: null, desc: '天亮時若左右兩位存活鄰居中有狼，上帝公開宣布熊咆哮（不指明是誰）。', implemented: true },
  { id: 'elder', name: '禁言長老', camp: 'god', nightOrder: null, desc: '每局一次，白天可指定一名存活玩家，使其下一輪發言被跳過。', implemented: true },
  { id: 'crow', name: '烏鴉', camp: 'god', nightOrder: null, desc: '每晚可詛咒一名玩家；被詛咒者次日若被投票，得票額外加 1 票。', implemented: true },
  { id: 'white_wolf_king', name: '白狼王', camp: 'wolf', nightOrder: 2, desc: '與狼隊共同刀人；白天可自爆帶走一人，立即入夜且無遺言。', implemented: true },
  { id: 'wolf_beauty', name: '狼美人', camp: 'wolf', nightOrder: 2, desc: '與狼隊共同刀人，另可魅惑一人；自己出局時被魅惑者殉情。', implemented: true },
  { id: 'wolf_king', name: '狼王', camp: 'wolf', nightOrder: 2, desc: '與狼隊共同刀人；出局時可開槍帶走一人（遭毒殺不可開槍）。', implemented: true },
  { id: 'hidden_wolf', name: '隱狼', camp: 'wolf', nightOrder: 2, desc: '與狼隊共同刀人並互見；被預言家或偵探村民查驗時顯示為好人。', implemented: true },
  { id: 'vote_villager', name: '投票村民', camp: 'villager', nightOrder: null, desc: '投票時擁有 2 票權（與烏鴉詛咒加票可疊加）。', implemented: true },
  { id: 'detective_villager', name: '偵探村民', camp: 'villager', nightOrder: null, desc: '每局一次查驗機會，可在夜晚查驗一名玩家陣營，結果僅自己可見。', implemented: true },
  { id: 'substitute_villager', name: '替補村民', camp: 'villager', nightOrder: null, desc: '平民陣營、無夜間行動；主持人可於等待大廳指定其為替補並公開標記。', implemented: true },
  { id: 'cupid', name: '丘比特', camp: 'third', nightOrder: 1, desc: '第一夜可連結兩人為情侶；一方死亡另一方殉情。歸入好人陣營計勝負。', implemented: true },
  // ---- 第三階段（v3，規則見 docs/phase3-rules.md）----
  { id: 'jailer', name: '獄卒', camp: 'god', nightOrder: 0, desc: '每晚可關押一名存活玩家；被關押者當夜無法使用技能且免疫狼刀，不可連續兩晚關同一人。', implemented: true },
  { id: 'ghost', name: '幽靈', camp: 'god', nightOrder: null, desc: '每局一次可喚醒一名已出局玩家進行兩人私聊；只有幽靈與該死者看得到。', implemented: true },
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
  sheriffEnabled: false, // 強制 false
  speechSeconds: 0, // v3 預設不限時；主持人可改 1～3600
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
