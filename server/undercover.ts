// 誰是臥底：狀態機＋純規則（可單元測試）。AI 決策在 games.ts 驅動。
import type { MiniMessage, MiniSeat, UcPhase, UcPublicState } from '../shared/types.js';
import { UC_WORD_PAIRS } from './undercoverWords.js';

export const UC_MIN = 4;
export const UC_MAX = 10;

export interface UcRoom {
  phase: UcPhase;
  seats: MiniSeat[];
  words: Record<string, string>;
  undercoverIds: Set<string>;
  civilianWord: string;
  undercoverWord: string;
  round: number;
  describeQueue: string[];
  describedIds: string[];
  aliveIds: Set<string>;
  revealed: Record<string, 'undercover' | 'civilian'>;
  votes: Record<string, string | null>;
  /** 最近一次結算的完整票型（結算後公開，供下一輪盤票型）。 */
  lastVotes: Record<string, string | null>;
  pkCandidates: string[];
  pkDone: boolean;
  winner: 'civilian' | 'undercover' | null;
  messages: MiniMessage[];
  notes: Record<string, string>;
  /** 本輪每位存活玩家的描述（公開資訊，供 AI 備援投票盤描述用）。 */
  descriptions: Record<string, string>;
  /** EV：開局暱稱快照，結算後離座名字不變「玩家」。 */
  nameSnapshot: Record<string, string>;
}

export function createUcRoom(): UcRoom {
  return {
    phase: 'WAITING', seats: [], words: {}, undercoverIds: new Set(),
    civilianWord: '', undercoverWord: '', round: 0, describeQueue: [],
    describedIds: [], aliveIds: new Set(), revealed: {}, votes: {}, lastVotes: {},
    pkCandidates: [], pkDone: false, winner: null, messages: [], notes: {}, descriptions: {}, nameSnapshot: {},
  };
}

export function ucUndercoverCount(n: number): number { return n >= 7 ? 2 : 1; }

export function ucCanStart(room: UcRoom): { ok: boolean; reason: string | null } {
  if (room.phase !== 'WAITING') return { ok: false, reason: '對局進行中' };
  if (room.seats.length < UC_MIN) return { ok: false, reason: `至少 ${UC_MIN} 人才能開局（目前 ${room.seats.length} 人）` };
  if (room.seats.length > UC_MAX) return { ok: false, reason: `最多 ${UC_MAX} 人（目前 ${room.seats.length} 人）` };
  if (room.seats.some((s) => !s.isAi && !s.ready)) return { ok: false, reason: '還有真人沒準備' };
  return { ok: true, reason: null };
}

export function ucStart(room: UcRoom, rng: () => number = Math.random): void {
  const pairIdx = Math.min(UC_WORD_PAIRS.length - 1, Math.max(0, Math.floor(rng() * UC_WORD_PAIRS.length)));
  const pair = UC_WORD_PAIRS[pairIdx]!;
  // 平民/臥底詞隨機對調，避免查表知道哪邊是平民詞。
  const swap = rng() < 0.5;
  room.civilianWord = swap ? pair[1] : pair[0];
  room.undercoverWord = swap ? pair[0] : pair[1];
  const ids = room.seats.map((s) => s.playerId);
  // DM：Fisher-Yates。舊版 sort(() => rng()-0.5) 不是均勻洗牌，
  // 臥底落在各座位的機率不等（排序演算法相依），可被統計猜座位。
  const shuffled = [...ids];
  for (let i = shuffled.length - 1; i > 0; i -= 1) {
    const j = Math.min(i, Math.max(0, Math.floor(rng() * (i + 1))));
    [shuffled[i], shuffled[j]] = [shuffled[j]!, shuffled[i]!];
  }
  room.undercoverIds = new Set(shuffled.slice(0, ucUndercoverCount(ids.length)));
  room.words = {};
  for (const id of ids) room.words[id] = room.undercoverIds.has(id) ? room.undercoverWord : room.civilianWord;
  room.aliveIds = new Set(ids);
  room.revealed = {};
  room.lastVotes = {};
  room.round = 1;
  room.winner = null;
  room.notes = {};
  room.nameSnapshot = Object.fromEntries(room.seats.map((s) => [s.playerId, s.nickname]));
  ucBeginDescribe(room);
}

export function ucBeginDescribe(room: UcRoom): void {
  room.phase = 'DESCRIBE';
  room.describeQueue = room.seats.map((s) => s.playerId).filter((id) => room.aliveIds.has(id));
  room.describedIds = [];
  room.descriptions = {};
  room.votes = {};
  room.pkCandidates = [];
  room.pkDone = false;
}

export function ucCurrentSpeaker(room: UcRoom): string | null {
  return room.phase === 'DESCRIBE' ? room.describeQueue[0] ?? null : null;
}

/** 簡體→繁體對照（只涵蓋詞庫用字＋常見異體）：描述打簡體字
 *  （「猫」「鸡排」「柠檬爱玉」）一樣算說出詞，舊版只比繁體原字可繞過。 */
const UC_SIMP_TO_TRAD: Record<string, string> = Object.fromEntries(
  [...'柠檸鸡雞猪豬馄餛饨飩卤滷饭飯烧燒卖賣饺餃锅鍋贴貼浆漿饼餅葱蔥寿壽铁鐵面麵乌烏龙龍绿綠苹蘋凤鳳樱櫻马馬铃鈴盐鹽咸鹹润潤阳陽猫貓仓倉龟龜鳖鱉黄黃鹅鵝无無鲸鯨鱼魚头頭鹰鷹机機笔筆电電视視冻凍柜櫃风風气氣脚腳车車游遊览覽运運飞飛伞傘镜鏡表錶闹鬧钟鐘线線发髮后後学學补補习習师師长長试試业業报報图圖书書馆館场場篮籃垒壘潜潛竞競说說画畫丽麗钢鋼围圍扑撲将將郁鬱爱愛笼籠摄攝'].reduce<string[][]>((acc, ch, i, arr) => {
    if (i % 2 === 0) acc.push([ch, arr[i + 1]!]);
    return acc;
  }, []),
);

/** 描述含自己的詞視為違規（直接說出詞）。先去掉空白與標點再比對，
 *  避免「珍 珠 奶 茶」「珍、珠、奶、茶」拆字繞過；
 *  DM 再補：NFKC 正規化、簡體字對照、整詞倒著寫（「茶奶珠珍」）也算。 */
/** DU：文字是否明示自己的詞（拆字/簡體/倒寫都算），describe 與聊天共用。 */
export function ucTextLeaksOwnWord(room: UcRoom, playerId: string, text: string): boolean {
  const word = room.words[playerId];
  if (!word) return false;
  const strip = (x: string) => [...x.normalize('NFKC')]
    .map((ch) => UC_SIMP_TO_TRAD[ch] ?? ch)
    .join('')
    .replace(/[^\p{L}\p{N}]/gu, '');
  const stripped = strip(text);
  const w = strip(word);
  if (w && stripped.includes(w)) return true;
  return w.length > 1 && stripped.includes([...w].reverse().join(''));
}

export function ucDescribeValid(room: UcRoom, playerId: string, text: string): boolean {
  const t = text.trim();
  if (!t || t.length > 80) return false;
  // 換行/控制字元/bidi 覆寫可偽造系統訊息行或反轉顯示，一律不收。
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001F\u007F\u202A-\u202E\u2066-\u2069]/.test(t)) return false;
  // 只有零寬字元/標點的描述畫面上是空白，視同無效（模型與真人都擋）。
  if (!/[\p{L}\p{N}]/u.test(t)) return false;
  if (ucTextLeaksOwnWord(room, playerId, t)) return false;
  return true;
}

export function ucApplyDescribe(room: UcRoom, playerId: string): boolean {
  if (ucCurrentSpeaker(room) !== playerId) return false;
  room.describeQueue.shift();
  room.describedIds.push(playerId);
  if (room.describeQueue.length === 0) {
    room.phase = 'VOTE';
    room.votes = {};
  }
  return true;
}

export function ucVoteTargets(room: UcRoom, voterId: string): string[] {
  const base = room.phase === 'PK_VOTE' ? room.pkCandidates : [...room.aliveIds];
  return base.filter((id) => id !== voterId && room.aliveIds.has(id));
}

export type UcVoteOutcome =
  | { kind: 'waiting' }
  | { kind: 'pk'; candidates: string[] }
  | { kind: 'eliminated'; playerId: string }
  | { kind: 'none' };

export function ucApplyVote(room: UcRoom, voterId: string, targetId: string | null): UcVoteOutcome {
  if (room.phase !== 'VOTE' && room.phase !== 'PK_VOTE') return { kind: 'waiting' };
  if (!room.aliveIds.has(voterId)) return { kind: 'waiting' };
  if (voterId in room.votes) return { kind: 'waiting' }; // 送出後鎖定，不可改票
  if (targetId !== null && !ucVoteTargets(room, voterId).includes(targetId)) return { kind: 'waiting' };
  room.votes[voterId] = targetId;
  const alive = [...room.aliveIds];
  if (!alive.every((id) => id in room.votes)) return { kind: 'waiting' };
  return ucResolveVotes(room);
}

export function ucResolveVotes(room: UcRoom): UcVoteOutcome {
  room.lastVotes = { ...room.votes };
  const tally = new Map<string, number>();
  for (const t of Object.values(room.votes)) {
    if (t) tally.set(t, (tally.get(t) ?? 0) + 1);
  }
  if (tally.size === 0) {
    ucNextRound(room);
    return { kind: 'none' };
  }
  const max = Math.max(...tally.values());
  const top = [...tally.entries()].filter(([, n]) => n === max).map(([id]) => id);
  if (top.length > 1) {
    if (room.phase === 'VOTE' && !room.pkDone) {
      room.phase = 'PK_VOTE';
      room.pkCandidates = top;
      room.pkDone = true;
      room.votes = {};
      return { kind: 'pk', candidates: top };
    }
    ucNextRound(room);
    return { kind: 'none' };
  }
  const out = top[0]!;
  room.aliveIds.delete(out);
  room.revealed[out] = room.undercoverIds.has(out) ? 'undercover' : 'civilian';
  const winner = ucWinner(room);
  if (winner) {
    room.winner = winner;
    room.phase = 'GAME_OVER';
  } else {
    ucNextRound(room);
  }
  return { kind: 'eliminated', playerId: out };
}

export function ucNextRound(room: UcRoom): void {
  room.round += 1;
  ucBeginDescribe(room);
}

export function ucWinner(room: UcRoom): 'civilian' | 'undercover' | null {
  const aliveUc = [...room.aliveIds].filter((id) => room.undercoverIds.has(id)).length;
  const aliveCiv = room.aliveIds.size - aliveUc;
  if (aliveUc === 0) return 'civilian';
  if (aliveUc >= aliveCiv) return 'undercover';
  return null;
}

export function ucProject(room: UcRoom, selfId: string): UcPublicState {
  const can = ucCanStart(room);
  return {
    phase: room.phase,
    seats: room.seats.map((s) => ({ ...s })),
    selfId,
    myWord: room.phase === 'WAITING' ? null : room.words[selfId] ?? null,
    round: room.round,
    currentSpeakerId: ucCurrentSpeaker(room),
    describedIds: [...room.describedIds],
    aliveIds: [...room.aliveIds],
    revealed: { ...room.revealed },
    votedIds: Object.keys(room.votes),
    pkCandidates: [...room.pkCandidates],
    winner: room.winner,
    finalReveal: room.phase === 'GAME_OVER'
      ? {
          undercoverIds: [...room.undercoverIds],
          civilianWord: room.civilianWord,
          undercoverWord: room.undercoverWord,
        }
      : null,
    // EV：結算名字快照（含已離座者）；歷史投影上限對齊房間 300。
    nicknameByPlayerId: { ...room.nameSnapshot, ...Object.fromEntries(room.seats.map((s) => [s.playerId, s.nickname])) },
    messages: room.messages.slice(-300),
    canStart: can.ok,
    startBlockReason: can.reason,
  };
}
