import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * 訊息流捲動：只有已在底部附近才自動捲到底；
 * 上滑閱讀歷史時新訊息不搶捲動，改顯示「有新訊息」提示。
 * 自己送出的訊息（lastIsMine）永遠捲到底。
 */
export function useFeedScroll<T extends { id?: number; ts?: number; senderId?: string | null; text?: string }>(
  messages: T[],
  selfId: string | null | undefined,
) {
  const ref = useRef<HTMLDivElement>(null);
  const nearBottomRef = useRef(true);
  const scrollingToBottomRef = useRef(false);
  const prevCountRef = useRef(0);
  const prevLastKeyRef = useRef<string | null>(null);
  const [hasNew, setHasNew] = useState(false);

  const scrollToBottom = useCallback(() => {
    const el = ref.current;
    if (!el) return;
    nearBottomRef.current = true;
    setHasNew(false);
    // EE：content-visibility 列高先用估計值，捲到底後實際高度還在變，
    // 只捲兩幀會停在離底一截（1000 則實測 gap 約 1200px）。
    // 逐幀重捲直到高度穩定且真的到底（上限約 120 幀）；使用者滑動就取消。
    let raf = 0;
    let attempts = 0;
    let lastHeight = -1;
    let stableFrames = 0;
    scrollingToBottomRef.current = true;
    const cancel = () => {
      window.cancelAnimationFrame(raf);
      scrollingToBottomRef.current = false;
      el.removeEventListener('wheel', cancel);
      el.removeEventListener('touchmove', cancel);
    };
    el.addEventListener('wheel', cancel, { passive: true });
    el.addEventListener('touchmove', cancel, { passive: true });
    const step = () => {
      el.scrollTop = el.scrollHeight;
      attempts += 1;
      stableFrames = el.scrollHeight === lastHeight ? stableFrames + 1 : 0;
      lastHeight = el.scrollHeight;
      const gap = el.scrollHeight - el.scrollTop - el.clientHeight;
      if ((gap > 2 || stableFrames < 5) && attempts < 120) {
        raf = window.requestAnimationFrame(step);
      } else {
        cancel();
        nearBottomRef.current = true;
      }
    };
    raf = window.requestAnimationFrame(step);
    return cancel;
  }, []);

  const onScroll = useCallback(() => {
    const el = ref.current;
    if (!el) return;
    // 程式捲底途中高度還在收縮，gap 大不代表使用者上滑，別誤判取消。
    if (scrollingToBottomRef.current) return;
    const near = el.scrollHeight - el.scrollTop - el.clientHeight < 90;
    nearBottomRef.current = near;
    if (near) setHasNew(false);
  }, []);

  useEffect(() => {
    const count = messages.length;
    const lastMsg = messages[count - 1];
    // DU：訊息達上限（狼 1000/臥底 120/大富翁 160）後長度不再成長，
    // 只看 count 會讓新訊息永遠不捲動也不提示。改以最後一則 id 為準。
    const lastKey = lastMsg
      ? (lastMsg.id !== undefined ? `id:${lastMsg.id}` : `${lastMsg.ts ?? 0}:${lastMsg.senderId ?? ''}:${lastMsg.text ?? ''}`)
      : null;
    const grew = count > prevCountRef.current
      || (count > 0 && prevLastKeyRef.current !== null && lastKey !== prevLastKeyRef.current);
    const first = prevCountRef.current === 0 && count > 0;
    prevCountRef.current = count;
    prevLastKeyRef.current = lastKey;
    if (!grew && !first) return;
    const last = messages[count - 1];
    const mine = !!last && !!selfId && last.senderId === selfId;
    if (first || mine || nearBottomRef.current) {
      return scrollToBottom();
    }
    setHasNew(true);
    return undefined;
  }, [messages, selfId, scrollToBottom]);

  return { ref, onScroll, hasNew, scrollToBottom };
}
