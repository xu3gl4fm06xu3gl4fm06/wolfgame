// 共用常數：前後端皆引用，避免數字散落各處。
import type { GameConfig, RoleCount, RoleDef, RoleId } from './types.js';

export const MAX_SEATS = 10;
/**
 * V4：派對模式最少 5 人（標準狼人殺的最低成立人數）。
 * 真人不足 5 人時必須開啟 AI 補位，否則請改用「輕量模式」。
 */
export const MIN_PLAYERS = 5;
export const MAX_PLAYERS = 10;
/** V4：輕量模式人數範圍（專為 3～4 人設計）。 */
export const SMALL_MIN_PLAYERS = 3;
export const SMALL_MAX_PLAYERS = 4;
/** V4：輕量模式討論題目長度上限。 */
export const MAX_SMALL_TOPIC = 80;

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
  soulSwap: false, // V3 高階玩法：預設關閉，主持人可於等待大廳開啟
  mode: 'standard', // V4：預設派對模式；輕量模式由主持人切換
  smallTopic: '', // V4：輕量模式討論題目（可留空）
};

// ---------------------------------------------------------------------------
// V3 高階玩法：靈魂互換（機率表）
// ---------------------------------------------------------------------------

/** 第 1 次抽取（第 1 天結束 → 第 2 夜前）的觸發機率（百分比）。 */
export const SOUL_SWAP_BASE_PCT = 50;
/** 之後每一次抽取增加的機率（百分比）。 */
export const SOUL_SWAP_STEP_PCT = 5;

/**
 * 第 drawIndex 次抽取的觸發機率（百分比，整數）。
 * drawIndex 從 1 開始：1 → 50%、2 → 55%、3 → 60% …，上限 100%。
 * 對應關係：進入第 r 夜（r >= 2）時 drawIndex = r - 1。
 */
export function soulSwapChancePct(drawIndex: number): number {
  const n = Math.max(1, Math.trunc(Number.isFinite(drawIndex) ? drawIndex : 1));
  return Math.min(100, SOUL_SWAP_BASE_PCT + SOUL_SWAP_STEP_PCT * (n - 1));
}

// ---------------------------------------------------------------------------
// V4：輕量模式（3～4 人）規則常數
// ---------------------------------------------------------------------------

/**
 * 輕量模式允許的狼人數（不含 1 狼，因為狼人之間要能互相牽制／猜疑；
 * 對應參考資料「狼數不會剛好 1 隻」）。
 * - 3 人局：0 或 2 狼
 * - 4 人局：0、2 或 3 狼
 * 其餘座位一律補村民。狼數於開局時由伺服端隨機決定，且**不公開**。
 */
export const SMALL_WOLF_CHOICES: Record<number, number[]> = {
  3: [0, 2],
  4: [0, 2, 3],
};

/** 該人數是否可玩輕量模式。 */
export function isSmallModeSize(n: number): boolean {
  return Number.isInteger(n) && n >= SMALL_MIN_PLAYERS && n <= SMALL_MAX_PLAYERS;
}

/**
 * 依人數抽出本局狼數。rand01 由呼叫端提供（伺服端用 crypto，測試可注入固定值）。
 * 每個允許的狼數機率相同；人數不合法時回 0（呼叫端會先擋）。
 */
export function pickSmallWolfCount(n: number, rand01: number): number {
  const list = SMALL_WOLF_CHOICES[n];
  if (!list || list.length === 0) return 0;
  const r = Number.isFinite(rand01) ? Math.min(0.999999, Math.max(0, rand01)) : 0;
  return list[Math.floor(r * list.length)] ?? list[0]!;
}

// 內建板子（第 7 節）
export const PRESET_QUICK_5: RoleCount[] = [
  { roleId: 'werewolf', count: 1 },
  { roleId: 'seer', count: 1 },
  { roleId: 'villager', count: 3 },
  // 1 狼 1 神（預言家）3 民
];
/** 舊版 4 人快速板子：V4 起派對模式最少 5 人，僅保留常數供舊資料／測試相容。 */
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
