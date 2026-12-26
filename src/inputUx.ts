import { useEffect, useRef, type KeyboardEvent } from 'react';

// 鍵盤／輸入體驗（BW 稽核）：
// 1. 手機鍵盤彈出時 dock 要跟著上來，不能被鍵盤蓋住。
//    - Chrome Android：index.html viewport 的 interactive-widget=resizes-content
//      讓 layout viewport 跟著縮，100dvh 自動變小。
//    - iOS Safari 不支援 interactive-widget，鍵盤是覆蓋在 layout viewport 上，
//      100dvh 不變、底部 composer 被蓋住；改用 visualViewport 實際可見高度
//      寫進 --app-h，.app-root 以此為高，dock 就落在鍵盤上方。
// 2. IME 組字（注音／拼音）按 Enter 選字不能誤送訊息。
//    Chrome 組字中 Enter 不觸發表單送出，但 Safari 的順序是
//    compositionend 先於 keydown，選字的那一下 Enter 會直接送出整句。

/** visualViewport 高度明顯小於 layout 高度（鍵盤覆蓋）時回傳要用的 app 高度，否則 null（用 100dvh）。 */
export function computeAppHeight(vvHeight: number, innerHeight: number, scale: number): number | null {
  if (!Number.isFinite(vvHeight) || vvHeight <= 0) return null;
  if (scale > 1.01) return null; // 雙指縮放時 visualViewport 也會變小，那不是鍵盤
  if (innerHeight - vvHeight < 80) return null; // 網址列收合之類的小變化交給 dvh
  return Math.round(vvHeight);
}

export function installViewportHeight(): void {
  const vv = window.visualViewport;
  if (!vv) return;
  const apply = () => {
    const h = computeAppHeight(vv.height, window.innerHeight, vv.scale);
    if (h === null) document.documentElement.style.removeProperty('--app-h');
    else document.documentElement.style.setProperty('--app-h', `${h}px`);
  };
  vv.addEventListener('resize', apply);
  vv.addEventListener('scroll', apply);
  apply();
}

export interface ImeGuard {
  onCompositionStart: () => void;
  onCompositionEnd: () => void;
  onKeyDown: (e: KeyboardEvent<HTMLInputElement>) => void;
  /** 表單 onSubmit 開頭呼叫：true 表示這次送出是 IME 選字的 Enter，要擋下。 */
  shouldBlockSubmit: () => boolean;
}

export function useImeGuard(): ImeGuard {
  const composing = useRef(false);
  const endedAt = useRef(0);
  return {
    onCompositionStart: () => { composing.current = true; },
    onCompositionEnd: () => { composing.current = false; endedAt.current = Date.now(); },
    onKeyDown: (e) => {
      if (e.key === 'Enter' && (e.nativeEvent.isComposing || e.keyCode === 229)) e.preventDefault();
    },
    // Safari：compositionend 後緊接著的同一下 Enter 會送出表單；
    // 80ms 內的送出視為選字，真的要送的人再按一次即可。
    shouldBlockSubmit: () => composing.current || Date.now() - endedAt.current < 80,
  };
}

/** 聊天輸入框共用屬性：手機鍵盤顯示「傳送」鍵、不要自動填入／拼字紅線。 */
export const chatInputProps = {
  enterKeyHint: 'send',
  autoComplete: 'off',
  spellCheck: false,
} as const;

/**
 * 伺服器聊天節流（發言／大廳 2 秒、出局／幽靈／小遊戲 1 秒）是靜默丟棄，
 * 前端卻已清空輸入框——快速連送短訊息（「好」Enter「我覺得是 3 號」Enter）
 * 第二則會無聲消失。送出改走佇列：間隔內的訊息排隊、到點依序送出，
 * 輸入框照樣立刻清空，玩家不用等、訊息也不會掉。
 */
export function useQueuedSend(intervalMs: number): (fn: () => void) => void {
  const queue = useRef<Array<() => void>>([]);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastAt = useRef(0);
  const pump = () => {
    const fn = queue.current.shift();
    if (!fn) { timer.current = null; return; }
    lastAt.current = Date.now();
    fn();
    timer.current = setTimeout(pump, intervalMs);
  };
  useEffect(() => () => {
    // DZ：卸載清佇列與 timer，舊畫面訊息不該在離開後繼續送出。
    queue.current.length = 0;
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = null;
  }, []);
  return (fn) => {
    // DZ：佇列上限 10，滿了丟最舊（連送洗版不無界堆積/離線 buffer 二次堆積）。
    if (queue.current.length >= 10) queue.current.shift();
    queue.current.push(fn);
    if (timer.current !== null) return;
    const wait = intervalMs - (Date.now() - lastAt.current);
    if (lastAt.current === 0 || wait <= 0) pump();
    else timer.current = setTimeout(pump, wait);
  };
}
