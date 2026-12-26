// 誰是臥底/大富翁共用聊天室外殼：頂欄、玩家列、訊息流、底部操作。
// 比照狼人殺聊天室式操作：訊息佔滿、操作浮底部、點頭像操作。
import type { ReactNode } from 'react';
import { LightString } from './Christmas.js';
import type { MiniMessage, MiniSeat } from '../../shared/types.js';
import { PlayerAvatar, IconBook, IconClose } from './Icons.js';
import { cls } from '../helpers.js';
import { useFeedScroll } from '../useFeedScroll.js';

interface Props {
  title: string;
  subtitle: string;
  seats: MiniSeat[];
  selfId: string;
  messages: MiniMessage[];
  /** 玩家旗標文字（存活/資產等），回 null 不顯示。 */
  flagOf?: (seat: MiniSeat) => string | null;
  deadIds?: Set<string>;
  /** 點頭像操作（投票等）；回傳是否可點。 */
  onPickSeat?: (seat: MiniSeat) => void;
  pickable?: (seat: MiniSeat) => boolean;
  pickedId?: string | null;
  /** 目前行動者（描述中/回合中）頭像亮起。 */
  activeIds?: Set<string>;
  isHost: boolean;
  canKick: boolean;
  onKick: (seat: MiniSeat) => void;
  onBackToHub: () => void;
  onLeave: () => void;
  onCloseRoom: () => void;
  onShowManual: () => void;
  muteButton?: ReactNode;
  children: ReactNode; // 底部操作區
}

function formatClock(ts: number): string {
  const d = new Date(ts);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

export default function MiniShell(props: Props) {
  const {
    title, subtitle, seats, selfId, messages, flagOf, deadIds, onPickSeat,
    pickable, pickedId, activeIds, isHost, canKick, onKick, onBackToHub, onLeave,
    onCloseRoom, onShowManual, muteButton, children,
  } = props;
  const { ref, onScroll, hasNew, scrollToBottom } = useFeedScroll(messages, selfId);
  const seatIndex = new Map(seats.map((s) => [s.playerId, s.index]));

  return (
    <div className="view chatroom">
      <header className="chatroom-head mini-head">
        <button type="button" className="btn btn-small btn-back-hub" aria-label="回遊戲室" onClick={onBackToHub}>
          ←<span className="back-label"> 遊戲室</span>
        </button>
        <div className="chatroom-status">
          <strong>{title}</strong>
          <span>{subtitle}</span>
        </div>
        <div className="view-head-actions">
          {muteButton}
          <button type="button" className="icon-btn manual-btn" title="遊玩說明" aria-label="遊玩說明" onClick={onShowManual}>
            <IconBook size={19} />
          </button>
          <button type="button" className="btn btn-small btn-ghost"
            onClick={() => { if (window.confirm('離開後回到遊戲選擇頁，確定？')) onLeave(); }}>離開</button>
          {isHost && (
            <button type="button" className="btn btn-small btn-danger"
              onClick={() => { if (window.confirm('關閉後會刪除本局所有資料，所有人回到遊戲選擇頁，確定？')) onCloseRoom(); }}>關房</button>
          )}
        </div>
      </header>
      <LightString className="chatroom-lights" />

      <div className="player-strip" role="group" aria-label="玩家列表">
        {seats.map((s) => {
          const isMe = s.playerId === selfId;
          const canPick = !!onPickSeat && !!pickable?.(s);
          const flag = flagOf?.(s);
          const chip = (
            <>
              <span className="player-chip-avatar">
                <PlayerAvatar size={40} seed={s.index} />
                <span className="player-chip-seat">{s.index}</span>
              </span>
              <span className="player-chip-name">{s.nickname}</span>
              <span className="player-chip-flag">
                {s.isHost && <span>主持</span>}
                {s.isAi && <span>AI</span>}
                {!s.online && !s.isAi && <span>離線</span>}
                {flag && <span>{flag}</span>}
              </span>
            </>
          );
          return (
            <div key={s.playerId} className={cls('player-chip', isMe && 'is-me', deadIds?.has(s.playerId) && 'is-dead', pickedId === s.playerId && 'mini-picked', canPick && 'is-pickable', activeIds?.has(s.playerId) && 'is-active', !s.online && !s.isAi && 'is-offline')}>
              {canPick ? (
                <button type="button" className="mini-chip-btn" onClick={() => onPickSeat(s)} aria-label={`選擇 ${s.index} 號 ${s.nickname}${flag ? `，${flag}` : ''}${deadIds?.has(s.playerId) ? '，已出局' : ''}`}>{chip}</button>
              ) : chip}
              {isHost && canKick && !isMe && (
                <button type="button" className="chip-kick" title="踢出" aria-label={`踢出 ${s.nickname}`}
                  onClick={() => { if (window.confirm(`把 ${s.nickname} 移出大廳？`)) onKick(s); }}>
                  <IconClose size={12} />
                </button>
              )}
            </div>
          );
        })}
        {seats.length === 0 && <p className="roster-empty">還沒有人入座。</p>}
      </div>

      <div className="feed-wrap">
        <div className="feed" ref={ref} onScroll={onScroll} aria-live="polite">
          {messages.length === 0 ? (
            <p className="log-empty">尚無訊息。</p>
          ) : messages.map((m, i) => {
            if (m.system) {
              return (
                <div className="feed-system" key={m.id ?? `${m.ts}-${i}`}>
                  <span>{m.text}</span>
                  <time>{formatClock(m.ts)}</time>
                </div>
              );
            }
            const mine = m.senderId === selfId;
            return (
              <div className={cls('feed-row', mine && 'feed-mine')} key={m.id ?? `${m.ts}-${i}`}>
                {!mine && (
                  <span className="feed-avatar">
                    <PlayerAvatar size={38} seed={(m.senderId ? seatIndex.get(m.senderId) : undefined) ?? m.nickname ?? m.senderId} />
                  </span>
                )}
                <div className="feed-bubble-wrap">
                  {!mine && <span className="feed-nick">{m.nickname ?? '玩家'}</span>}
                  <div className={cls('feed-bubble', mine && 'chat-mine')}>
                    <span className="chat-text">{m.text}</span>
                    <time className="feed-time">{formatClock(m.ts)}</time>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
        {hasNew && <button type="button" className="new-msg-btn" onClick={scrollToBottom}>有新訊息 ↓</button>}
      </div>

      <div className="action-dock">{children}</div>
    </div>
  );
}
