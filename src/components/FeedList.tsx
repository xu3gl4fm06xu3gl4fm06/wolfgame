// EE 長訊息流視窗化：只 render 最後一段，上滑到頂（或按鈕）往前展開。
// 聊天室操作不變：自動捲底／上滑閱讀不搶捲動／有新訊息提示都沿用 useFeedScroll。
// 1000 則長局原本約 3.5–4 萬 DOM 節點全量 render（DZ 量測），尾窗先擋大頭，
// content-visibility 再擋離屏列的 layout/paint。
import {
  memo, useCallback, useLayoutEffect, useMemo, useRef, useState,
  type RefObject, type UIEvent,
} from 'react';
import { PlayerAvatar } from './Icons.js';
import { cls } from '../helpers.js';
import { formatClock } from '../labels.js';
import { useFeedScroll } from '../useFeedScroll.js';

export const FEED_PAGE = 120;

export interface FeedItem {
  id?: number;
  ts: number;
  text: string;
  nickname: string | null;
  senderId: string | null;
  system: boolean;
  /** 暱稱後綴（如「・AI 接管」「・出局頻道」），無則省略。 */
  nickSuffix?: string;
}

/** 純函數：尾窗切片（測試可直接驗邊界）。 */
export function tailWindow<T>(items: T[], visibleCount: number): { visible: T[]; hidden: number } {
  const hidden = Math.max(0, items.length - Math.max(0, visibleCount));
  return { visible: hidden > 0 ? items.slice(hidden) : items, hidden };
}

/**
 * 尾窗狀態：先看最後 FEED_PAGE 則，expand 往前多開一頁。
 * 展開前記下捲動錨點，layout 後補回高度差，畫面不跳。
 * 訊息被清空/換局（長度驟降到一頁內）時自動收回一頁，不沿用上一局的展開量。
 */
export function useTailWindow<T>(items: T[], scrollRef: RefObject<HTMLDivElement | null>, page = FEED_PAGE) {
  const [visibleCount, setVisibleCount] = useState(page);
  const anchorRef = useRef<{ node: Element; offset: number } | null>(null);
  const prevTopRef = useRef(0);

  if (items.length <= page && visibleCount !== page) {
    // 換局/清空後重新從一頁開始（render 期調整 state，React 官方模式）。
    setVisibleCount(page);
  }

  const { visible, hidden } = useMemo(
    () => tailWindow(items, visibleCount),
    [items, visibleCount],
  );

  const expand = useCallback(() => {
    const el = scrollRef.current;
    if (el) {
      // 錨定目前看得到的第一列（跳過展開按鈕），展開後把它的位置補回去。
      const box = el.getBoundingClientRect();
      const node = [...el.children].find(
        (c) => c.tagName !== 'BUTTON' && c.getBoundingClientRect().bottom > box.top,
      );
      if (node) anchorRef.current = { node, offset: node.getBoundingClientRect().top - box.top };
    }
    setVisibleCount((c) => c + page);
  }, [page, scrollRef]);

  useLayoutEffect(() => {
    const anchor = anchorRef.current;
    const el = scrollRef.current;
    if (!anchor || !el) return;
    anchorRef.current = null;
    // content-visibility 列高在展開後幾幀內還會變（估計→實際），
    // 逐幀校正錨點位置直到穩定，畫面不跳（實測漂移需壓到個位數 px）。
    let frames = 0;
    let raf = 0;
    const correct = () => {
      if (!anchor.node.isConnected) return;
      const drift = anchor.node.getBoundingClientRect().top - el.getBoundingClientRect().top - anchor.offset;
      if (Math.abs(drift) > 1) el.scrollTop += drift;
      frames += 1;
      if (frames < 12) raf = window.requestAnimationFrame(correct);
    };
    correct();
    return () => window.cancelAnimationFrame(raf);
  }, [visibleCount, scrollRef]);

  // 上滑接近頂部自動往前展開；只認「往上滑」方向，避免初次掛載
  // scrollTop=0（自動捲底前）就誤觸展開。
  const onScrollExpand = useCallback((e: UIEvent<HTMLDivElement>) => {
    const el = e.currentTarget;
    const goingUp = el.scrollTop < prevTopRef.current;
    prevTopRef.current = el.scrollTop;
    if (goingUp && el.scrollTop < 160 && hidden > 0) expand();
  }, [expand, hidden]);

  return { visible, hidden, expand, onScrollExpand };
}

interface RowProps {
  text: string;
  ts: number;
  nickname: string | null;
  nickSuffix?: string;
  system: boolean;
  mine: boolean;
  avatarSeed: string | number | null | undefined;
  withSeconds: boolean;
}

// memo 列：props 全是基本型別，打字/倒數等父層重 render 不重跑整條訊息流。
const FeedRow = memo(function FeedRow({ text, ts, nickname, nickSuffix, system, mine, avatarSeed, withSeconds }: RowProps) {
  const clock = withSeconds ? formatClock(ts) : formatClock(ts).slice(0, 5);
  if (system) {
    return (
      <div className="feed-system">
        <span>{text}</span><time>{clock}</time>
      </div>
    );
  }
  return (
    <div className={cls('feed-row', mine && 'feed-mine')}>
      {!mine && <span className="feed-avatar"><PlayerAvatar size={38} seed={avatarSeed} /></span>}
      <div className="feed-bubble-wrap">
        {!mine && <span className="feed-nick">{nickname ?? '玩家'}{nickSuffix ?? ''}</span>}
        <div className={cls('feed-bubble', mine && 'chat-mine')}>
          <span className="chat-text">{text}</span>
          <time className="feed-time">{clock}</time>
        </div>
      </div>
    </div>
  );
});

interface Props {
  items: FeedItem[];
  selfId: string | null | undefined;
  /** playerId → 座位號（頭像 seed）；參照需穩定（useMemo），否則 memo 失效。 */
  seatIndexByPlayerId: Map<string, number>;
  emptyText: string;
  /** 狼人殺/大廳顯示秒，小遊戲只到分（沿用各畫面原樣）。 */
  withSeconds?: boolean;
}

export const FeedList = memo(function FeedList({ items, selfId, seatIndexByPlayerId, emptyText, withSeconds = true }: Props) {
  const { ref, onScroll, hasNew, scrollToBottom } = useFeedScroll(items, selfId);
  const { visible, hidden, expand, onScrollExpand } = useTailWindow(items, ref);
  const hiddenOffset = items.length - visible.length;

  const handleScroll = useCallback((e: UIEvent<HTMLDivElement>) => {
    onScroll();
    onScrollExpand(e);
  }, [onScroll, onScrollExpand]);

  return (
    <div className="feed-wrap">
      <div className="feed" ref={ref} onScroll={handleScroll} aria-live="polite">
        {items.length === 0 ? (
          <p className="log-empty">{emptyText}</p>
        ) : (
          <>
            {hidden > 0 && (
              <button type="button" className="feed-earlier-btn" onClick={expand}
                aria-label={`顯示更早的 ${hidden} 則訊息`}>
                ↑ 更早的 {hidden} 則訊息
              </button>
            )}
            {visible.map((m, i) => (
              <FeedRow
                key={m.id ?? `${m.ts}-${hiddenOffset + i}`}
                text={m.text}
                ts={m.ts}
                nickname={m.nickname}
                nickSuffix={m.nickSuffix}
                system={m.system}
                mine={m.senderId !== null && m.senderId === selfId}
                avatarSeed={(m.senderId ? seatIndexByPlayerId.get(m.senderId) : undefined) ?? m.nickname ?? m.senderId}
                withSeconds={withSeconds}
              />
            ))}
          </>
        )}
      </div>
      {hasNew && <button type="button" className="new-msg-btn" onClick={scrollToBottom}>有新訊息 ↓</button>}
    </div>
  );
});
