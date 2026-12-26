// EJ 錯誤處理：ack 逾時守衛。
// 原本多數操作 emit 後等 ack，斷線/伺服器無回應時 ack 永遠不來：
// 按鈕沒反應、錯誤不顯示；更糟的是 socket.io 會 buffer 斷線期間的 emit，
// 重連後才把「離開/踢人/技能」這種過期操作送出去。
// 用法：emit 前先確認 connected（未連線直接提示、不送），ack 用 ackOnce 包：
// 逾時只觸發一次 onTimeout，遲到的 ack 不再覆寫畫面。

export const ACK_TIMEOUT_MS = 8000;

/** 包裝 ack callback：ms 內沒回呼就跑 onTimeout；回呼/逾時只生效一次。 */
export function ackOnce<T>(
  cb: (r: T | undefined) => void,
  onTimeout: () => void,
  ms: number = ACK_TIMEOUT_MS,
): (r: T | undefined) => void {
  let done = false;
  const timer = window.setTimeout(() => {
    if (done) return;
    done = true;
    onTimeout();
  }, ms);
  return (r) => {
    if (done) return;
    done = true;
    window.clearTimeout(timer);
    cb(r);
  };
}

type AckSocket = {
  connected: boolean;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  emit: (...args: any[]) => unknown;
};

/**
 * 送出帶 ack 的操作：未連線不送（避免 buffer 到重連後執行過期操作）並提示；
 * 逾時提示。payload 可省略（emit(event, cb) 形狀）。
 */
export function emitWithAck<T>(
  sock: AckSocket,
  event: string,
  payloadOrCb: unknown,
  cbOrError: ((r: T | undefined) => void) | ((msg: string) => void),
  maybeOnError?: (msg: string) => void,
): boolean {
  const hasPayload = typeof payloadOrCb !== 'function';
  const cb = (hasPayload ? cbOrError : payloadOrCb) as (r: T | undefined) => void;
  const onError = (hasPayload ? maybeOnError : cbOrError) as (msg: string) => void;
  if (!sock.connected) {
    onError('目前斷線，恢復連線後再操作');
    return false;
  }
  const wrapped = ackOnce<T>(cb, () => onError('操作沒有回應，請確認連線後再試一次'));
  if (hasPayload) sock.emit(event, payloadOrCb, wrapped);
  else sock.emit(event, wrapped);
  return true;
}
