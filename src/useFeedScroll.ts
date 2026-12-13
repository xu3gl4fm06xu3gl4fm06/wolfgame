import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * 訊息流捲動：只有已在底部附近才自動捲到底；
 * 上滑閱讀歷史時新訊息不搶捲動，改顯示「有新訊息」提示。
 * 自己送出的訊息（lastIsMine）永遠捲到底。
 */
export function useFeedScroll<T extends { senderId?: string | null }>(
  messages: T[],
  selfId: string | null | undefined,
) {
  const ref = useRef<HTMLDivElement>(null);
  const nearBottomRef = useRef(true);
  const prevCountRef = useRef(0);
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
    const grew = count > prevCountRef.current;
    const first = prevCountRef.current === 0 && count > 0;
    prevCountRef.current = count;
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
