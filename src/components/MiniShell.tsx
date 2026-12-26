// 誰是臥底/大富翁共用聊天室外殼：頂欄、玩家列、訊息流、底部操作。
// 比照狼人殺聊天室式操作：訊息佔滿、操作浮底部、點頭像操作。
import { useMemo, type ReactNode } from 'react';
import { LightString } from './Christmas.js';
import type { MiniMessage, MiniSeat } from '../../shared/types.js';
import { PlayerAvatar, IconBook, IconClose } from './Icons.js';
import { cls } from '../helpers.js';
import { FeedList, type FeedItem } from './FeedList.js';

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

export default function MiniShell(props: Props) {
  const {
    title, subtitle, seats, selfId, messages, flagOf, deadIds, onPickSeat,
    pickable, pickedId, activeIds, isHost, canKick, onKick, onBackToHub, onLeave,
    onCloseRoom, onShowManual, muteButton, children,
  } = props;
  const seatIndex = useMemo(() => new Map(seats.map((s) => [s.playerId, s.index])), [seats]);
  const feedItems = useMemo<FeedItem[]>(() => messages.map((m) => ({
    id: m.id, ts: m.ts, text: m.text, nickname: m.nickname, senderId: m.senderId,
    system: !!m.system,
  })), [messages]);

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

      <FeedList items={feedItems} selfId={selfId} seatIndexByPlayerId={seatIndex}
        emptyText="尚無訊息。" withSeconds={false} />

      <div className="action-dock">{children}</div>
    </div>
  );
}
