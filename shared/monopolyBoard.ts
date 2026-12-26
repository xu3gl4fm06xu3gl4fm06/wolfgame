// 大富翁原創棋盤定義（地名/價格/卡片皆自創，不抄任何官方棋盤）。
// client 與 server 共用同一份，確保顯示與結算一致。

export type MpTileKind =
  | 'start' | 'property' | 'station' | 'utility' | 'chance' | 'fate'
  | 'tax' | 'jail' | 'go_jail' | 'park';

export interface MpTile {
  index: number;
  name: string;
  kind: MpTileKind;
  /** 地產色組 id（property 才有）。 */
  group?: string;
  price?: number;
  /** 基礎租金（property/station/utility）。 */
  rent?: number;
  /** 蓋一棟房子的價格（property 才有）。 */
  houseCost?: number;
  /** 稅額（tax 才有）。 */
  tax?: number;
}

export const MP_BOARD_SIZE = 32;
export const MP_START_SALARY = 2000;
export const MP_JAIL_FINE = 500;
export const MP_MAX_HOUSES = 5; // 5 = 旅館
export const MP_GROUP_NAMES: Record<string, string> = {
  tea: '茶園', harbor: '港灣', oldtown: '老街', campus: '學區',
  market: '市集', hillside: '山腰', summit: '山頂',
};

function prop(index: number, name: string, group: string, price: number): MpTile {
  return {
    index, name, kind: 'property', group, price,
    rent: Math.round(price * 0.1 / 10) * 10,
    houseCost: Math.round(price * 0.5 / 100) * 100,
  };
}

export const MP_BOARD: MpTile[] = [
  { index: 0, name: '起點', kind: 'start' },
  prop(1, '茶園小路', 'tea', 600),
  { index: 2, name: '機會', kind: 'chance' },
  prop(3, '茶園斜坡', 'tea', 700),
  { index: 4, name: '所得稅', kind: 'tax', tax: 800 },
  { index: 5, name: '北站', kind: 'station', price: 2000, rent: 250 },
  prop(6, '港灣碼頭', 'harbor', 1000),
  { index: 7, name: '命運', kind: 'fate' },
  prop(8, '港灣倉庫', 'harbor', 1100),
  prop(9, '港灣燈塔', 'harbor', 1200),
  { index: 10, name: '監獄', kind: 'jail' },
  prop(11, '老街入口', 'oldtown', 1400),
  { index: 12, name: '自來水廠', kind: 'utility', price: 1500, rent: 120 },
  prop(13, '老街餅舖', 'oldtown', 1500),
  prop(14, '老街戲院', 'oldtown', 1600),
  { index: 15, name: '東站', kind: 'station', price: 2000, rent: 250 },
  prop(16, '學區書店', 'campus', 1800),
  { index: 17, name: '機會', kind: 'chance' },
  prop(18, '學區宿舍', 'campus', 1900),
  prop(19, '學區操場', 'campus', 2000),
  { index: 20, name: '河濱公園', kind: 'park' },
  prop(21, '市集攤位', 'market', 2200),
  { index: 22, name: '命運', kind: 'fate' },
  prop(23, '市集廣場', 'market', 2300),
  prop(24, '市集鐘樓', 'market', 2400),
  { index: 25, name: '南站', kind: 'station', price: 2000, rent: 250 },
  prop(26, '山腰民宿', 'hillside', 2600),
  prop(27, '山腰茶館', 'hillside', 2700),
  { index: 28, name: '電力公司', kind: 'utility', price: 1500, rent: 120 },
  prop(29, '山腰觀景台', 'hillside', 2800),
  { index: 30, name: '入獄', kind: 'go_jail' },
  // 山頂為單格色組（買下即集齊、可直接蓋房），模擬顯示首買者勝率過高，
  // 故售價與蓋房費刻意高於公式（公式會給 rent 400／houseCost 2000）。
  { index: 31, name: '山頂別墅', kind: 'property', group: 'summit', price: 4000, rent: 350, houseCost: 3000 },
];

// summit 為單格高價地產（集齊即一格，蓋房條件同色組全有）。
export const MP_GROUPS: Record<string, number[]> = {};
for (const t of MP_BOARD) {
  if (t.kind === 'property' && t.group) (MP_GROUPS[t.group] ??= []).push(t.index);
}
export const MP_STATIONS = MP_BOARD.filter((t) => t.kind === 'station').map((t) => t.index);
export const MP_UTILITIES = MP_BOARD.filter((t) => t.kind === 'utility').map((t) => t.index);
export const MP_JAIL_INDEX = 10;

export type MpCardEffect =
  | { type: 'money'; amount: number }
  | { type: 'move_to'; index: number }
  | { type: 'move_by'; steps: number }
  | { type: 'go_jail' }
  | { type: 'jail_free' }
  | { type: 'pay_each'; amount: number }
  | { type: 'collect_each'; amount: number }
  | { type: 'repair'; perHouse: number };

export interface MpCard { text: string; effect: MpCardEffect }

export const MP_CHANCE_CARDS: MpCard[] = [
  { text: '夜市抽獎中了頭獎，領 1500 元。', effect: { type: 'money', amount: 1500 } },
  { text: '投資的茶園大豐收，領 1000 元。', effect: { type: 'money', amount: 1000 } },
  { text: '搭上順風車，直接前進到起點並領薪水。', effect: { type: 'move_to', index: 0 } },
  { text: '朋友邀你去山頂別墅玩，前進到山頂別墅。', effect: { type: 'move_to', index: 31 } },
  { text: '腳踏車爆胎，退後 3 格。', effect: { type: 'move_by', steps: -3 } },
  { text: '趕上末班車，前進 4 格。', effect: { type: 'move_by', steps: 4 } },
  { text: '撿到一張出獄卡，留著以後用。', effect: { type: 'jail_free' } },
  { text: '請全場喝飲料，每位玩家付 200 元。', effect: { type: 'pay_each', amount: 200 } },
  { text: '生日快樂！每位玩家送你 200 元。', effect: { type: 'collect_each', amount: 200 } },
  { text: '房屋維修，每棟房子付 150 元。', effect: { type: 'repair', perHouse: 150 } },
  { text: '被抓到闖紅燈，進監獄。', effect: { type: 'go_jail' } },
  { text: '刮刮樂中獎，領 600 元。', effect: { type: 'money', amount: 600 } },
  { text: '去河濱公園散步，前進到河濱公園。', effect: { type: 'move_to', index: 20 } },
];

export const MP_FATE_CARDS: MpCard[] = [
  { text: '繳交水電費，付 500 元。', effect: { type: 'money', amount: -500 } },
  { text: '機車維修，付 700 元。', effect: { type: 'money', amount: -700 } },
  { text: '退稅入帳，領 800 元。', effect: { type: 'money', amount: 800 } },
  { text: '迷路了，退後 2 格。', effect: { type: 'move_by', steps: -2 } },
  { text: '搭捷運快線，前進 5 格。', effect: { type: 'move_by', steps: 5 } },
  { text: '律師朋友送你一張出獄卡。', effect: { type: 'jail_free' } },
  { text: '參加同學會，每位玩家付 150 元。', effect: { type: 'pay_each', amount: 150 } },
  { text: '比賽得名，每位玩家送你 150 元。', effect: { type: 'collect_each', amount: 150 } },
  { text: '颱風吹壞屋頂，每棟房子付 200 元。', effect: { type: 'repair', perHouse: 200 } },
  { text: '忘了繳停車費被拖吊，進監獄。', effect: { type: 'go_jail' } },
  { text: '發票中獎，領 400 元。', effect: { type: 'money', amount: 400 } },
  { text: '回老街逛逛，前進到老街入口。', effect: { type: 'move_to', index: 11 } },
  { text: '手機摔壞換螢幕，付 900 元。', effect: { type: 'money', amount: -900 } },
];

/** 租金計算（純函式）：同色組全有且無房時基礎租金加倍；有房依棟數倍率。 */
export function mpRent(
  tile: MpTile,
  ownerId: string,
  owners: Record<number, string>,
  houses: Record<number, number>,
  diceTotal: number,
): number {
  const base = tile.rent ?? 0;
  if (tile.kind === 'station') {
    const n = MP_STATIONS.filter((i) => owners[i] === ownerId).length;
    return base * Math.pow(2, Math.max(0, n - 1));
  }
  if (tile.kind === 'utility') {
    const n = MP_UTILITIES.filter((i) => owners[i] === ownerId).length;
    // DN：骰點守衛——負數/NaN 不可變負租金或 NaN（正常流程 2～12，AI 估租傳 7）。
    const dice = Number.isFinite(diceTotal) ? Math.min(12, Math.max(2, Math.round(diceTotal))) : 7;
    return dice * (n >= 2 ? 100 : 40);
  }
  if (tile.kind !== 'property') return 0;
  const h = Math.min(MP_MAX_HOUSES, Math.max(0, houses[tile.index] ?? 0));
  if (h > 0) {
    const mult = [0, 5, 15, 40, 70, 110][Math.min(h, 5)]!;
    return base * mult;
  }
  const group = tile.group ? MP_GROUPS[tile.group] ?? [] : [];
  const fullSet = group.length > 0 && group.every((i) => owners[i] === ownerId);
  return fullSet ? base * 2 : base;
}

/** 持有同色組過半即可蓋房（無交易機制，集齊三格太靠運氣；租金加倍仍需集齊）。 */
export function mpCanBuild(tile: MpTile, ownerId: string, owners: Record<number, string>): boolean {
  if (tile.kind !== 'property' || !tile.group) return false;
  if (owners[tile.index] !== ownerId) return false;
  const group = MP_GROUPS[tile.group] ?? [];
  const owned = group.filter((i) => owners[i] === ownerId).length;
  return owned * 2 > group.length;
}
