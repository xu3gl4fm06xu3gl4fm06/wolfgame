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
  const prevCountRef = useRef(0);
  const prevLastKeyRef = useRef<string | null>(null);
  const [hasNew, setHasNew] = useState(false);

  const scrollToBottom = useCallback(() => {
    const el = ref.current;
    if (!el) return;
    const raf = window.requestAnimationFrame(() => {
      el.scrollTop = el.scrollHeight;
      window.requestAnimationFrame(() => { el.scrollTop = el.scrollHeight; });
    });
    nearBottomRef.current = true;
    setHasNew(false);
    return () => window.cancelAnimationFrame(raf);
  }, []);

  const onScroll = useCallback(() => {
    const el = ref.current;
    if (!el) return;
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
