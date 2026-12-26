// 大富翁：狀態機＋純規則（可單元測試）。AI 決策在 games.ts 驅動。
import type { MiniMessage, MiniSeat, MpPhase, MpPlayerState, MpPublicState, MpSpeed } from '../shared/types.js';
import {
  MP_BOARD, MP_BOARD_SIZE, MP_CHANCE_CARDS, MP_FATE_CARDS, MP_JAIL_FINE, MP_JAIL_INDEX,
  MP_MAX_HOUSES, MP_START_SALARY, mpCanBuild, mpRent, type MpCard,
} from '../shared/monopolyBoard.js';

export const MP_MIN = 2;
export const MP_MAX = 6;
export const MP_START_MONEY: Record<MpSpeed, number> = { quick: 8000, standard: 15000 };
export const MP_TURN_LIMIT: Record<MpSpeed, number> = { quick: 60, standard: 150 };

export interface MpRoom {
  phase: MpPhase;
  seats: MiniSeat[];
  speed: MpSpeed;
  players: Record<string, MpPlayerState>;
  owners: Record<number, string>;
  houses: Record<number, number>;
  order: string[];
  turnIdx: number;
  pending: 'roll' | 'buy' | 'build' | 'jail' | null;
  pendingTile: number | null;
  lastDice: [number, number] | null;
  doublesCount: number;
  turnCount: number;
  winnerId: string | null;
  messages: MiniMessage[];
  chanceDeck: MpCard[];
  fateDeck: MpCard[];
  /** DN：棄牌堆。抽完重洗棄牌堆，不再重洗整副——否則持有中的出獄卡會被複製。 */
  chanceDiscard: MpCard[];
  fateDiscard: MpCard[];
  /** DN：各副出獄卡目前被持有的張數（用掉/破產時回對應棄牌堆）。 */
  jailCardsHeld: Record<'chance' | 'fate', number>;
  notes: Record<string, string>;
  /** EV：開局暱稱快照，結算後離座名字不變「玩家」。 */
  nameSnapshot: Record<string, string>;
}

export function createMpRoom(): MpRoom {
  return {
    phase: 'WAITING', seats: [], speed: 'standard', players: {}, owners: {},
    houses: {}, order: [], turnIdx: 0, pending: null, pendingTile: null,
    lastDice: null, doublesCount: 0, turnCount: 0, winnerId: null,
    messages: [], chanceDeck: [], fateDeck: [], chanceDiscard: [], fateDiscard: [],
    jailCardsHeld: { chance: 0, fate: 0 }, notes: {}, nameSnapshot: {},
  };
}

export function mpCanStart(room: MpRoom): { ok: boolean; reason: string | null } {
  if (room.phase !== 'WAITING') return { ok: false, reason: '對局進行中' };
  // DN：重複 playerId 會讓 order/players 對不起來（同 id 兩座位共用一份狀態）；
  // speed 不合法起始金/回合上限會是 undefined。入口層都擋，純函式補第二道。
  if (new Set(room.seats.map((s) => s.playerId)).size !== room.seats.length) {
    return { ok: false, reason: '座位資料重複' };
  }
  if (room.speed !== 'quick' && room.speed !== 'standard') return { ok: false, reason: '模式不合法' };
  if (room.seats.length < MP_MIN) return { ok: false, reason: `至少 ${MP_MIN} 人才能開局（目前 ${room.seats.length} 人）` };
  if (room.seats.length > MP_MAX) return { ok: false, reason: `最多 ${MP_MAX} 人（目前 ${room.seats.length} 人）` };
  if (room.seats.some((s) => !s.isAi && !s.ready)) return { ok: false, reason: '還有真人沒準備' };
  return { ok: true, reason: null };
}

function shuffled<T>(arr: T[], rng: () => number): T[] {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    [a[i], a[j]] = [a[j]!, a[i]!];
  }
  return a;
}

export function mpStart(room: MpRoom, rng: () => number = Math.random): void {
  room.phase = 'PLAYING';
  room.order = room.seats.map((s) => s.playerId);
  room.players = {};
  for (const id of room.order) {
    room.players[id] = {
      playerId: id, money: MP_START_MONEY[room.speed], position: 0,
      inJail: false, jailTurns: 0, jailFreeCards: 0, bankrupt: false,
    };
  }
  room.owners = {};
  room.houses = {};
  room.turnIdx = 0;
  room.turnCount = 0;
  room.winnerId = null;
  room.lastDice = null;
  room.doublesCount = 0;
  room.chanceDeck = shuffled(MP_CHANCE_CARDS, rng);
  room.fateDeck = shuffled(MP_FATE_CARDS, rng);
  room.chanceDiscard = [];
  room.fateDiscard = [];
  room.jailCardsHeld = { chance: 0, fate: 0 };
  room.notes = {};
  room.nameSnapshot = Object.fromEntries(room.seats.map((s) => [s.playerId, s.nickname]));
  room.pending = 'roll';
  room.pendingTile = null;
}

export function mpCurrentId(room: MpRoom): string | null {
  if (room.phase !== 'PLAYING') return null;
  return room.order[room.turnIdx] ?? null;
}

export function mpAliveIds(room: MpRoom): string[] {
  return room.order.filter((id) => !room.players[id]?.bankrupt);
}

/** 資產總值：現金＋地產價格＋房子成本。 */
export function mpNetWorth(room: MpRoom, playerId: string): number {
  const p = room.players[playerId];
  if (!p) return 0;
  let total = p.money;
  for (const [idx, owner] of Object.entries(room.owners)) {
    if (owner !== playerId) continue;
    const tile = MP_BOARD[Number(idx)]!;
    total += tile.price ?? 0;
    total += (room.houses[Number(idx)] ?? 0) * (tile.houseCost ?? 0);
  }
  return total;
}

export interface MpEvent { text: string }

/** DN：出獄卡用掉/持有者破產時回對應副的棄牌堆（機會副優先歸還）。 */
function mpReturnJailCards(room: MpRoom, count: number): void {
  let n = count;
  for (const kind of ['chance', 'fate'] as const) {
    while (n > 0 && room.jailCardsHeld[kind] > 0) {
      room.jailCardsHeld[kind] -= 1;
      const source = kind === 'chance' ? MP_CHANCE_CARDS : MP_FATE_CARDS;
      const card = source.find((c) => c.effect.type === 'jail_free');
      if (card) (kind === 'chance' ? room.chanceDiscard : room.fateDiscard).push(card);
      n -= 1;
    }
  }
}

/** 付錢給銀行或玩家；不夠付時先賣房/地產抵債，仍不夠則破產。回傳事件文字。 */
export function mpPay(room: MpRoom, fromId: string, amount: number, toId: string | null, names: Record<string, string>): string[] {
  const events: string[] = [];
  const from = room.players[fromId];
  // DN：金額一律正整數（NaN 會污染雙方現金、Infinity/小數同理）；
  // 債權人已破產比照落點分支免收、付給自己不成立——都不動錢。
  if (!from || from.bankrupt || !Number.isInteger(amount) || amount <= 0) return events;
  if (toId !== null && (toId === fromId || !room.players[toId] || room.players[toId]!.bankrupt)) return events;
  // 自動變賣：先賣房子（半價），再賣地產（半價），直到夠付或賣光。
  while (from.money < amount) {
    const houseTile = Object.keys(room.houses).map(Number)
      .find((i) => room.owners[i] === fromId && (room.houses[i] ?? 0) > 0);
    if (houseTile !== undefined) {
      const tile = MP_BOARD[houseTile]!;
      room.houses[houseTile] = (room.houses[houseTile] ?? 1) - 1;
      const gain = Math.floor((tile.houseCost ?? 0) / 2);
      from.money += gain;
      events.push(`${names[fromId]} 賣掉「${tile.name}」一棟房子，換 ${gain} 元。`);
      continue;
    }
    const landTile = Object.keys(room.owners).map(Number).find((i) => room.owners[i] === fromId);
    if (landTile !== undefined) {
      const tile = MP_BOARD[landTile]!;
      delete room.owners[landTile];
      delete room.houses[landTile];
      const gain = Math.floor((tile.price ?? 0) / 2);
      from.money += gain;
      events.push(`${names[fromId]} 賣掉「${tile.name}」，換 ${gain} 元。`);
      continue;
    }
    break;
  }
  const paid = Math.min(from.money, amount);
  from.money -= paid;
  if (toId && room.players[toId]) room.players[toId]!.money += paid;
  if (paid < amount) {
    // DN：先前公告的是應付全額（租金/卡片），實付較少要明說，
    // 否則債權人現金對不上公告（說明書：債權人只拿到實際付出的金額）。
    events.push(toId
      ? `${names[fromId]} 實際只付了 ${paid} 元給 ${names[toId] ?? '對方'}。`
      : `${names[fromId]} 實際只付了 ${paid} 元。`);
    from.bankrupt = true;
    from.money = 0;
    // DN：破產出局，出獄卡回棄牌堆（張數歸零，之後重洗可再抽到）。
    if (from.jailFreeCards > 0) mpReturnJailCards(room, from.jailFreeCards);
    from.jailFreeCards = 0;
    events.push(`${names[fromId]} 付不出 ${amount} 元，破產出局。`);
  }
  return events;
}

function mpCheckEnd(room: MpRoom, names: Record<string, string>): string[] {
  if (room.phase === 'GAME_OVER') return []; // 卡片連鎖結算不可重複公告獲勝
  const alive = mpAliveIds(room);
  if (alive.length <= 1) {
    room.phase = 'GAME_OVER';
    room.winnerId = alive[0] ?? null;
    room.pending = null;
    return room.winnerId ? [`${names[room.winnerId]} 是最後存活者，獲勝！`] : ['全員破產，平手。'];
  }
  // 回合上限結算只在 mpEndTurn 整輪走完時判定（見該處），不在回合中途
  // 結算，避免後座位少打一回合。
  return [];
}

/** 回合上限資產結算（整輪走完才呼叫）。 */
function mpLimitEnd(room: MpRoom, names: Record<string, string>): string[] {
  const alive = mpAliveIds(room);
  const ranked = [...alive].sort((a, b) => mpNetWorth(room, b) - mpNetWorth(room, a));
  room.phase = 'GAME_OVER';
  room.pending = null;
  const ranking = ranked.map((id) => `${names[id]} ${mpNetWorth(room, id)} 元`).join('、');
  // 資產最高者不只一人時平手，不可依座位順序判贏家。
  const tied = ranked.length > 1 && mpNetWorth(room, ranked[0]!) === mpNetWorth(room, ranked[1]!);
  room.winnerId = tied ? null : ranked[0] ?? null;
  return [tied
    ? `達到回合上限，依資產結算：${ranking}。資產相同，平手。`
    : `達到回合上限，依資產結算：${ranking}。${names[room.winnerId!]} 獲勝！`];
}

/** 移動並結算落點；回傳事件與下一個 pending。 */
export function mpMoveAndResolve(
  room: MpRoom, playerId: string, steps: number, diceTotal: number,
  names: Record<string, string>, rng: () => number = Math.random,
): string[] {
  const events: string[] = [];
  const p = room.players[playerId];
  // DN：步數不合法（NaN/小數/Infinity）原本會讓 position 變非整數後讀棋盤崩潰。
  if (!p || !Number.isInteger(steps)) return events;
  const before = p.position;
  p.position = ((p.position + steps) % MP_BOARD_SIZE + MP_BOARD_SIZE) % MP_BOARD_SIZE;
  if (steps > 0 && before + steps >= MP_BOARD_SIZE) {
    p.money += MP_START_SALARY;
    events.push(`${names[playerId]} 經過起點，領薪水 ${MP_START_SALARY} 元。`);
  }
  const tile = MP_BOARD[p.position]!;
  events.push(`${names[playerId]} 來到「${tile.name}」。`);
  room.pendingTile = null;
  switch (tile.kind) {
    case 'property':
    case 'station':
    case 'utility': {
      const owner = room.owners[tile.index];
      if (!owner) {
        if (p.money >= (tile.price ?? 0)) {
          room.pending = 'buy';
          room.pendingTile = tile.index;
          events.push(`「${tile.name}」售價 ${tile.price} 元，要買嗎？`);
        } else {
          events.push(`「${tile.name}」售價 ${tile.price} 元，${names[playerId]} 現金不足，買不起。`);
          room.pending = 'build';
        }
      } else if (owner === playerId) {
        events.push(`這是 ${names[playerId]} 自己的地。`);
        room.pending = 'build';
      } else if (room.players[owner]?.bankrupt) {
        room.pending = 'build';
      } else {
        const rent = mpRent(tile, owner, room.owners, room.houses, diceTotal);
        events.push(`${names[playerId]} 付租金 ${rent} 元給 ${names[owner]}。`);
        events.push(...mpPay(room, playerId, rent, owner, names));
        room.pending = 'build';
      }
      break;
    }
    case 'tax':
      events.push(`${names[playerId]} 繳稅 ${tile.tax} 元。`);
      events.push(...mpPay(room, playerId, tile.tax ?? 0, null, names));
      room.pending = 'build';
      break;
    case 'chance':
    case 'fate': {
      const kind = tile.kind;
      const deck = kind === 'chance' ? room.chanceDeck : room.fateDeck;
      const discard = kind === 'chance' ? room.chanceDiscard : room.fateDiscard;
      if (deck.length === 0) {
        // DN：重洗棄牌堆（持有中的出獄卡不在棄牌堆，不會複製）。
        // 棄牌堆也空（手工組的房間）才退回整副，但仍排除持有中的出獄卡。
        const pool = discard.length > 0
          ? discard.splice(0, discard.length)
          : (kind === 'chance' ? MP_CHANCE_CARDS : MP_FATE_CARDS)
            .filter((c) => c.effect.type !== 'jail_free' || room.jailCardsHeld[kind] === 0);
        deck.push(...shuffled(pool, rng));
      }
      const card = deck.pop()!;
      if (card.effect.type === 'jail_free') room.jailCardsHeld[kind] += 1;
      else discard.push(card);
      events.push(`${kind === 'chance' ? '機會' : '命運'}卡：${card.text}`);
      events.push(...mpApplyCard(room, playerId, card, diceTotal, names, rng));
      break;
    }
    case 'go_jail':
      p.position = MP_JAIL_INDEX;
      p.inJail = true;
      p.jailTurns = 0;
      events.push(`${names[playerId]} 被送進監獄。`);
      room.pending = 'build';
      break;
    case 'jail':
      events.push(`${names[playerId]} 只是路過監獄探望。`);
      room.pending = 'build';
      break;
    default:
      room.pending = 'build';
  }
  if (p.bankrupt) room.pending = 'build';
  events.push(...mpCheckEnd(room, names));
  return events;
}

export function mpApplyCard(
  room: MpRoom, playerId: string, card: MpCard, diceTotal: number,
  names: Record<string, string>, rng: () => number = Math.random,
): string[] {
  const events: string[] = [];
  const p = room.players[playerId];
  if (!p) return events;
  const e = card.effect;
  switch (e.type) {
    case 'money':
      // DN：金額不合法（NaN/Infinity/小數）不動錢，但仍進 build 不卡死回合。
      if (Number.isInteger(e.amount) && e.amount >= 0) p.money += e.amount;
      else if (Number.isInteger(e.amount)) events.push(...mpPay(room, playerId, -e.amount, null, names));
      room.pending = 'build';
      break;
    case 'move_to': {
      if (!Number.isInteger(e.index) || e.index < 0 || e.index >= MP_BOARD_SIZE) {
        room.pending = 'build';
        break;
      }
      const steps = (e.index - p.position + MP_BOARD_SIZE) % MP_BOARD_SIZE;
      events.push(...mpMoveAndResolve(room, playerId, steps === 0 ? MP_BOARD_SIZE : steps, diceTotal, names, rng));
      break;
    }
    case 'move_by':
      if (Number.isInteger(e.steps)) {
        events.push(...mpMoveAndResolve(room, playerId, e.steps, diceTotal, names, rng));
      } else room.pending = 'build';
      break;
    case 'go_jail':
      p.position = MP_JAIL_INDEX;
      p.inJail = true;
      p.jailTurns = 0;
      room.pending = 'build';
      break;
    case 'jail_free':
      p.jailFreeCards += 1;
      room.pending = 'build';
      break;
    case 'pay_each': {
      const targets = mpAliveIds(room).filter((id) => id !== playerId);
      let paidCount = 0;
      for (const id of targets) {
        events.push(...mpPay(room, playerId, e.amount, id, names));
        paidCount++;
        if (p.bankrupt) break;
      }
      // EV：破產後沒拿到錢的人也要公告，否則金流對不上卡片文字。
      for (const id of targets.slice(paidCount)) events.push(`${names[id]} 沒有收到付款。`);
      room.pending = 'build';
      break;
    }
    case 'collect_each':
      for (const id of mpAliveIds(room)) {
        if (id !== playerId) events.push(...mpPay(room, id, e.amount, playerId, names));
      }
      room.pending = 'build';
      break;
    case 'repair': {
      const houses = Object.entries(room.houses)
        .filter(([i]) => room.owners[Number(i)] === playerId)
        .reduce((sum, [, n]) => sum + n, 0);
      if (houses > 0) events.push(...mpPay(room, playerId, houses * e.perHouse, null, names));
      room.pending = 'build';
      break;
    }
  }
  events.push(...mpCheckEnd(room, names));
  return events;
}

/** 擲骰（一般回合或監獄擲雙骰由呼叫端分流）。 */
export function mpRoll(
  room: MpRoom, playerId: string, dice: [number, number],
  names: Record<string, string>, rng: () => number = Math.random,
): string[] {
  const events: string[] = [];
  if (mpCurrentId(room) !== playerId) return events;
  if (room.pending !== 'roll' || room.players[playerId]?.inJail || room.players[playerId]?.bankrupt) return events;
  if (!dice.every((d) => Number.isInteger(d) && d >= 1 && d <= 6)) return events;
  room.lastDice = dice;
  const [a, b] = dice;
  events.push(`${names[playerId]} 擲出 ${a}＋${b}＝${a + b}。`);
  if (a === b) {
    room.doublesCount += 1;
    if (room.doublesCount >= 3) {
      const p = room.players[playerId]!;
      p.position = MP_JAIL_INDEX;
      p.inJail = true;
      p.jailTurns = 0;
      room.doublesCount = 0;
      room.pending = 'build';
      events.push(`連續三次雙骰，${names[playerId]} 直接進監獄。`);
      return events;
    }
    events.push('雙骰！這一回合結束後可以再擲一次。');
  }
  events.push(...mpMoveAndResolve(room, playerId, a + b, a + b, names, rng));
  return events;
}

export function mpBuy(room: MpRoom, playerId: string, buy: boolean, names: Record<string, string>): string[] {
  const events: string[] = [];
  const tileIdx = room.pendingTile;
  if (mpCurrentId(room) !== playerId) return events;
  if (room.pending !== 'buy' || tileIdx === null) return events;
  const tile = MP_BOARD[tileIdx]!;
  const p = room.players[playerId]!;
  if (buy && !room.owners[tileIdx] && p.money >= (tile.price ?? 0)) {
    p.money -= tile.price ?? 0;
    room.owners[tileIdx] = playerId;
    events.push(`${names[playerId]} 買下「${tile.name}」，花 ${tile.price} 元。`);
  } else if (buy && room.owners[tileIdx]) {
    // DN：想買但買不到不可公告成「不買」（正常流程不可達，公告要誠實）。
    events.push(`「${tile.name}」已被買下，${names[playerId]} 買不到。`);
  } else if (buy) {
    events.push(`${names[playerId]} 現金不足，買不起「${tile.name}」。`);
  } else {
    events.push(`${names[playerId]} 不買「${tile.name}」。`);
  }
  room.pending = 'build';
  room.pendingTile = null;
  return events;
}

export function mpBuildableTiles(room: MpRoom, playerId: string): number[] {
  const p = room.players[playerId];
  if (!p || p.bankrupt) return [];
  return MP_BOARD
    .filter((t) => mpCanBuild(t, playerId, room.owners)
      && (room.houses[t.index] ?? 0) < MP_MAX_HOUSES
      && p.money >= (t.houseCost ?? 0))
    .map((t) => t.index);
}

export function mpBuild(room: MpRoom, playerId: string, tileIndex: number, names: Record<string, string>): string[] {
  if (mpCurrentId(room) !== playerId) return [];
  if (room.pending !== 'build') return [];
  const tile = MP_BOARD[tileIndex];
  if (!tile || !mpBuildableTiles(room, playerId).includes(tileIndex)) return [];
  const p = room.players[playerId]!;
  p.money -= tile.houseCost ?? 0;
  room.houses[tileIndex] = (room.houses[tileIndex] ?? 0) + 1;
  const n = room.houses[tileIndex];
  return [`${names[playerId]} 在「${tile.name}」${n >= MP_MAX_HOUSES ? '蓋了旅館' : `蓋了第 ${n} 棟房子`}，花 ${tile.houseCost} 元。`];
}

/** 結束回合：雙骰再擲、換下一位、回合上限結算。 */
export function mpEndTurn(room: MpRoom, names: Record<string, string>): string[] {
  const events: string[] = [];
  if (room.phase !== 'PLAYING' || room.pending !== 'build') return events;
  const cur = mpCurrentId(room);
  const wasDoubles = room.lastDice !== null && room.lastDice[0] === room.lastDice[1]
    && room.doublesCount > 0 && cur !== null && !room.players[cur]?.bankrupt
    && !room.players[cur]?.inJail;
  room.pendingTile = null;
  if (wasDoubles) {
    room.pending = 'roll';
    events.push(`${names[cur!]} 雙骰獎勵，再擲一次。`);
    return events;
  }
  room.doublesCount = 0;
  room.lastDice = null;
  const curIdx = room.turnIdx;
  room.turnCount += 1;
  events.push(...mpCheckEnd(room, names));
  if (room.phase !== 'PLAYING') return events;
  // 換下一位未破產者
  for (let i = 0; i < room.order.length; i += 1) {
    room.turnIdx = (room.turnIdx + 1) % room.order.length;
    const id = room.order[room.turnIdx]!;
    if (!room.players[id]?.bankrupt) break;
  }
  // 回合上限：整輪走完（下一位回到本輪起點之前）才結算，
  // 每位存活者打的回合數相同，不因座位先後少一回合。
  if (room.turnCount >= MP_TURN_LIMIT[room.speed] && room.turnIdx <= curIdx) {
    events.push(...mpLimitEnd(room, names));
    return events;
  }
  const next = mpCurrentId(room)!;
  room.pending = room.players[next]?.inJail ? 'jail' : 'roll';
  events.push(`換 ${names[next]} 的回合。`);
  return events;
}

/** 監獄選擇：付費/用卡/擲雙骰。擲骰結果由呼叫端給。 */
export function mpJailChoice(
  room: MpRoom, playerId: string, choice: 'pay' | 'card' | 'roll',
  dice: [number, number], names: Record<string, string>, rng: () => number = Math.random,
): string[] {
  const events: string[] = [];
  if (mpCurrentId(room) !== playerId) return events;
  if (room.pending !== 'jail') return events;
  const p = room.players[playerId]!;
  if (!p.inJail) { room.pending = 'roll'; return events; }
  if (choice === 'card' && p.jailFreeCards <= 0) return events;
  if (choice !== 'pay' && choice !== 'card' && choice !== 'roll') return events;
  if (choice === 'pay') {
    events.push(...mpPay(room, playerId, MP_JAIL_FINE, null, names));
    if (!p.bankrupt) events.push(`${names[playerId]} 付 ${MP_JAIL_FINE} 元保釋出獄。`);
    p.inJail = false;
    p.jailTurns = 0;
    room.pending = p.bankrupt ? 'build' : 'roll';
    events.push(...mpCheckEnd(room, names));
    return events;
  }
  if (choice === 'card' && p.jailFreeCards > 0) {
    p.jailFreeCards -= 1;
    mpReturnJailCards(room, 1); // DN：用掉的出獄卡回棄牌堆
    p.inJail = false;
    p.jailTurns = 0;
    room.pending = 'roll';
    events.push(`${names[playerId]} 用出獄卡出獄。`);
    return events;
  }
  // 擲雙骰（DN：骰面比照 mpRoll 驗 1～6 整數，舊版 0/7/小數/負數照走可出獄）
  if (!dice.every((d) => Number.isInteger(d) && d >= 1 && d <= 6)) return events;
  room.lastDice = dice;
  events.push(`${names[playerId]} 在監獄擲出 ${dice[0]}＋${dice[1]}。`);
  if (dice[0] === dice[1]) {
    p.inJail = false;
    p.jailTurns = 0;
    events.push('雙骰！成功出獄並前進。');
    events.push(...mpMoveAndResolve(room, playerId, dice[0] + dice[1], dice[0] + dice[1], names, rng));
    return events;
  }
  p.jailTurns += 1;
  if (p.jailTurns >= 3) {
    events.push(`蹲滿三回合，${names[playerId]} 須付 ${MP_JAIL_FINE} 元出獄。`);
    events.push(...mpPay(room, playerId, MP_JAIL_FINE, null, names));
    p.inJail = false;
    p.jailTurns = 0;
    if (!p.bankrupt) events.push(...mpMoveAndResolve(room, playerId, dice[0] + dice[1], dice[0] + dice[1], names, rng));
    else room.pending = 'build';
    events.push(...mpCheckEnd(room, names));
    return events;
  }
  events.push(`不是雙骰，繼續蹲監獄（第 ${p.jailTurns} 回合）。`);
  room.pending = 'build';
  return events;
}

export function mpProject(room: MpRoom, selfId: string): MpPublicState {
  const can = mpCanStart(room);
  return {
    phase: room.phase,
    seats: room.seats.map((s) => ({ ...s })),
    selfId,
    speed: room.speed,
    players: room.order.map((id) => ({ ...room.players[id]! })).filter(Boolean),
    owners: { ...room.owners },
    houses: { ...room.houses },
    currentPlayerId: mpCurrentId(room),
    pending: room.pending,
    pendingTile: room.pendingTile,
    lastDice: room.lastDice,
    turnCount: room.turnCount,
    turnLimit: MP_TURN_LIMIT[room.speed],
    winnerId: room.winnerId,
    nicknameByPlayerId: { ...room.nameSnapshot, ...Object.fromEntries(room.seats.map((s) => [s.playerId, s.nickname])) },
    messages: room.messages.slice(-300),
    canStart: can.ok,
    startBlockReason: can.reason,
  };
}
