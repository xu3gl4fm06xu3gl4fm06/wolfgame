// 欄位級 diff 共用引擎（AY 狼人殺、BE 小遊戲 uc/mp 共用同一機制）。
// 對每條連線比對上一份投影，只送變動的頂層欄位；messages 走 drop/append
// （不整包重送歷史）。安全邊界（任一成立回 'full'，呼叫端改送全量校準）：
// - 該連線無快取（join 後第一份）／playerId 換人／連續 512 份 patch 後定期校準
// - messages 缺 id 無法指紋比對（形狀不合時 drop 全部＋append 全部重建，
//   大批 append 會被下面 90% 門檻擋下改全量）
// - patch 體積 >= 全量 90%（diff 沒省到就直接校準）
// 無任何欄位變動回 'none'（不送、seq 不動，前端 base 仍對齊）。
// 前端 base 對不上（漏接／本地已清空）會忽略 patch 並 request_state 全量校準。

// DZ：64 份 patch 一次全量校準在長局佔廣播流量 99%（352KB 全量 vs 44B patch）。
// seq/base 檢查本就防漏接漂移，拉長到 512 仍有定期校準，流量降約 8 倍。
export const MAX_PATCHES_BEFORE_FULL = 512;

export interface DiffMessage {
  id?: number;
  senderId: string | null;
}

export interface DiffCache {
  playerId: string;
  seq: number;
  patchesSinceFull: number;
  /** 頂層欄位（messages 除外）的 JSON 快照；字串快照不受原物件就地 mutation 影響。 */
  fieldJson: Map<string, string>;
  /** messages 指紋序列（id|senderId）：偵測 append/drop 與 remap 改寫。 */
  msgKeys: string[];
}

export interface DiffPatch<S, M extends DiffMessage> {
  base: number;
  seq: number;
  fields: Partial<S>;
  messagesDrop?: number;
  messagesAppend?: M[];
}

export type DiffResult<S, M extends DiffMessage> =
  | { kind: 'full' }
  | { kind: 'none' }
  | { kind: 'patch'; patch: DiffPatch<S, M> };

export function diffMsgKey(m: DiffMessage): string | null {
  return m.id === undefined ? null : `${m.id}|${m.senderId ?? ''}`;
}

/**
 * messages diff：找 drop 使 cached[drop..] 恰為 next 的前綴（逐一相等）。
 * 形狀不合（中間插入／尾部收縮／整批換掉如關房清空）退回 drop 全部＋append 全部，
 * 重建結果仍逐字等於 next；體積沒省到時由 computeDiff 的 90% 門檻改送全量校準。
 * 訊息缺 id 無法指紋比對 → 回傳 null → 全量。
 */
export function diffMessages<M extends DiffMessage>(
  cachedKeys: string[],
  next: M[],
): { drop: number; append: M[] } | null {
  const nextKeys: (string | null)[] = next.map(diffMsgKey);
  if (nextKeys.some((k) => k === null)) return null;
  if (cachedKeys.length === 0) return { drop: 0, append: next };
  if (next.length === 0) return { drop: cachedKeys.length, append: [] };
  // DZ 快速路徑：無變動/純 append 是絕大多數 broadcast，逐一字串比對即可，
  // 不必每收件人重建 1000 筆 Map（實測佔無變動 broadcast 94% CPU）。
  if (next.length >= cachedKeys.length) {
    let prefix = true;
    for (let i = 0; i < cachedKeys.length; i += 1) {
      if (cachedKeys[i] !== nextKeys[i]) { prefix = false; break; }
    }
    if (prefix) return { drop: 0, append: next.slice(cachedKeys.length) };
  }
  const posInNext = new Map<string, number>();
  nextKeys.forEach((k, i) => posInNext.set(k as string, i));
  // cached 中第一個還存在於 next 的位置即候選 drop；其後必須與 next 從 0 連續相等。
  for (let drop = 0; drop < cachedKeys.length; drop += 1) {
    if (!posInNext.has(cachedKeys[drop]!)) continue;
    if (posInNext.get(cachedKeys[drop]!) !== 0) break; // 中間插入（可見性擴張）
    const keep = cachedKeys.length - drop;
    if (keep > next.length) break; // 尾部收縮
    let match = true;
    for (let i = 0; i < keep; i += 1) {
      if (cachedKeys[drop + i] !== nextKeys[i]) { match = false; break; }
    }
    if (match) return { drop, append: next.slice(keep) };
    break;
  }
  // 整批換掉／形狀不合：drop 全部＋append 全部，重建仍等於 next。
  return { drop: cachedKeys.length, append: next };
}

/** 全量送出後建立/重置快取；seq 由呼叫端遞增（同一連線單調）。 */
export function makeDiffCache<S extends { messages: DiffMessage[] }>(
  playerId: string,
  seq: number,
  projected: S,
): DiffCache {
  const fieldJson = new Map<string, string>();
  for (const [k, v] of Object.entries(projected)) {
    if (k !== 'messages' && k !== 'stateSeq') fieldJson.set(k, JSON.stringify(v));
  }
  return {
    playerId,
    seq,
    patchesSinceFull: 0,
    fieldJson,
    msgKeys: projected.messages.map((m) => diffMsgKey(m) ?? ''),
  };
}

/**
 * 比對快取與新投影。回 'patch' 時已同步更新快取（seq/欄位/指紋）；
 * 回 'full'/'none' 時快取不動（full 由呼叫端 sendFull 重置）。
 * mapAppend：append 上線路前的裁剪（如狼人殺 ghostViewers 不上線路）。
 */
export function computeDiff<S extends { messages: M[] }, M extends DiffMessage>(
  entry: DiffCache | undefined,
  playerId: string,
  projected: S,
  mapAppend?: (m: M) => M,
): DiffResult<S, M> {
  if (!entry || entry.playerId !== playerId || entry.patchesSinceFull >= MAX_PATCHES_BEFORE_FULL) {
    return { kind: 'full' };
  }
  const fields: Partial<S> = {};
  const changedJson = new Map<string, string>();
  for (const [k, v] of Object.entries(projected)) {
    if (k === 'messages' || k === 'stateSeq') continue;
    const json = JSON.stringify(v);
    if (entry.fieldJson.get(k) !== json) {
      (fields as Record<string, unknown>)[k] = v;
      changedJson.set(k, json);
    }
  }
  const md = diffMessages(entry.msgKeys, projected.messages);
  if (md === null) return { kind: 'full' };
  const append = mapAppend ? md.append.map(mapAppend) : md.append;
  if (Object.keys(fields).length === 0 && md.drop === 0 && append.length === 0) {
    return { kind: 'none' }; // 無變動：不送，seq 不動（前端 base 仍對齊）
  }
  const patch: DiffPatch<S, M> = { base: entry.seq, seq: entry.seq + 1, fields };
  if (md.drop > 0) patch.messagesDrop = md.drop;
  if (append.length > 0) patch.messagesAppend = append;
  // patch 沒省到（大批 append 等）就改全量校準；小 patch 不必算全量體積。
  const patchBytes = JSON.stringify(patch).length;
  if (patchBytes > 8192 && patchBytes >= JSON.stringify(projected).length * 0.9) {
    return { kind: 'full' };
  }
  entry.seq = patch.seq;
  entry.patchesSinceFull += 1;
  for (const [k, json] of changedJson) entry.fieldJson.set(k, json);
  entry.msgKeys = projected.messages.map((m) => diffMsgKey(m) as string);
  return { kind: 'patch', patch };
}
