import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { typedSocket } from '../socket.js';
import { MAX_MESSAGE } from '../../shared/constants.js';
import type { GameConfig, PublicSeat, PublicState, SkillAck } from '../../shared/types.js';
import ConfigPanel from '../components/ConfigPanel.js';
import AiPanel from '../components/AiPanel.js';
import DocOverlay from '../components/DocOverlay.js';
import manualMd from '../content/manual.md?raw';
import { cls, seatCount, totalOf } from '../helpers.js';
import { formatClock } from '../labels.js';
import { IconBook, IconClose, PlayerAvatar } from '../components/Icons.js';

interface Props {
  state: PublicState;
  onCloseRoom: () => void;
  onLeaveRoom: () => void;
  onKickPlayer: (playerId: string) => void;
  muteButton?: ReactNode;
}

type LobbyTab = 'players' | 'settings' | 'chat';

// 等待大廳（V4 重做）：
// - 只顯示已入座的玩家，不再畫 10 個空位；加入就是自動坐進下一個位置。
// - 桌機三欄（玩家／設定／聊天）、手機分頁；整個頁面不滾動，只有面板內部必要時才滾。
// - 聊天訊息自動捲到最新。
export default function Lobby({ state, onCloseRoom, onLeaveRoom, onKickPlayer, muteButton }: Props) {
  const { self, seats } = state;
  const seated = seatCount(state);
  const seatedPlayers = seats.filter((s) => s.playerId !== null);
  const mySeat = seats.find((s) => s.playerId === self.playerId) ?? null;
  const iAmHost = self.isHost;
  const frozen = state.phase !== 'WAITING';
  const smallMode = state.mode === 'small';
  const configTotalNum = totalOf(state.configDraft.roles);
  const countMatches = smallMode ? true : configTotalNum === seated;
  const canStart = state.canStart && countMatches && !frozen;

  const [tab, setTab] = useState<LobbyTab>('players');
  const [showManual, setShowManual] = useState(false);
  const [kickTarget, setKickTarget] = useState<PublicSeat | null>(null);
  const [substitutePick, setSubstitutePick] = useState('');
  const [substituteError, setSubstituteError] = useState<string | null>(null);
  const [lobbyText, setLobbyText] = useState('');

  const lobbyMessages = state.messages.filter((m) => m.channel === 'lobby_chat');
  const chatRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = chatRef.current;
    if (!el) return;
    const raf = window.requestAnimationFrame(() => { el.scrollTop = el.scrollHeight; });
    return () => window.cancelAnimationFrame(raf);
  }, [lobbyMessages, tab]);

  // 新訊息抵達時，若正在看聊天分頁就自動跟著跑；不在聊天分頁則顯示提示數量。
  const [seenChat, setSeenChat] = useState(0);
  useEffect(() => {
    if (tab === 'chat') setSeenChat(lobbyMessages.length);
  }, [tab, lobbyMessages.length]);
  const unreadChat = Math.max(0, lobbyMessages.length - seenChat);

  const sendLobbyChat = (e: FormEvent) => {
    e.preventDefault();
    const text = lobbyText.trim();
    if (!text || frozen) return;
    typedSocket.emit('chat_lobby', { text });
    setLobbyText('');
  };

  const joinRoom = () => {
    const empty = seats.find((s) => s.playerId === null);
    if (empty) typedSocket.emit('sit', { seatIndex: empty.index });
  };

  const toggleReady = () => typedSocket.emit('ready', { ready: !mySeat?.ready });

  const changeConfig = (config: GameConfig) => typedSocket.emit('set_config', { config });

  const startGame = () => {
    if (!canStart) return;
    typedSocket.emit('start_game');
  };

  const confirmKick = () => {
    if (!kickTarget || !kickTarget.playerId) return;
    const label = `${kickTarget.index} 號 ${kickTarget.nickname ?? '玩家'}`;
    if (!window.confirm(`確定將 ${label} 踢出房間？`)) return;
    onKickPlayer(kickTarget.playerId);
    setKickTarget(null);
  };

  const designateSubstitute = () => {
    if (!substitutePick) return;
    setSubstituteError(null);
    typedSocket.emit('designate_substitute', { playerId: substitutePick }, (ack: SkillAck | undefined) => {
      if (ack && !ack.ok) setSubstituteError(ack.error?.message ?? '無法指定替補，請稍後再試');
    });
  };

  const confirmClose = () => {
    if (window.confirm('關閉後會刪除本局所有資料，所有人回到登入頁，確定？')) onCloseRoom();
  };

  const confirmLeave = () => {
    if (window.confirm('離開後會釋放座位並回到登入頁，確定？')) onLeaveRoom();
  };

  const blockText = frozen
    ? '遊戲已開始'
    : smallMode
      ? `已入座 ${seated} 人（輕量模式限 3～4 人）`
      : `已入座 ${seated} 人／配置 ${configTotalNum} 張牌` +
        (configTotalNum > seated
          ? `，還缺 ${configTotalNum - seated} 人`
          : seated > configTotalNum
            ? `，還缺 ${seated - configTotalNum} 張牌`
            : '');
  const startHint = canStart ? '人數與準備都符合，可以開局。' : (state.startBlockReason ?? blockText);

  return (
    <div className="view view-lobby">
      <header className="view-head">
        <div className="view-head-main">
          <h1>等待大廳</h1>
          <span className="view-sub">
            {smallMode ? '輕量模式' : '派對模式'}・{seated} / {seats.length} 人
          </span>
        </div>
        <div className="view-head-actions">
          {muteButton}
          <button type="button" className="icon-btn" title="遊玩說明" aria-label="遊玩說明" onClick={() => setShowManual(true)}><IconBook size={19} /></button>
          <button type="button" className="btn btn-small btn-ghost" onClick={confirmLeave}>離開</button>
          {iAmHost && <button type="button" className="btn btn-small btn-danger" onClick={confirmClose}>關房</button>}
        </div>
      </header>

      <nav className="mobile-tabs" aria-label="大廳分頁">
        <button type="button" className={cls('tab-btn', tab === 'players' && 'is-active')} onClick={() => setTab('players')}>
          玩家 <span className="tab-count">{seated}</span>
        </button>
        <button type="button" className={cls('tab-btn', tab === 'settings' && 'is-active')} onClick={() => setTab('settings')}>
          {iAmHost ? '設定' : '說明'}
        </button>
        <button type="button" className={cls('tab-btn', tab === 'chat' && 'is-active')} onClick={() => setTab('chat')}>
          聊天 {unreadChat > 0 && <span className="tab-dot">{unreadChat}</span>}
        </button>
      </nav>

      <div className="lobby-grid">
        {/* 玩家：只列出已入座者 */}
        <section className={cls('pane', 'pane-players', tab === 'players' && 'is-active')}>
          <header className="pane-head">
            <h2>玩家</h2>
            <span className="pane-sub">{seated} / {seats.length} 人</span>
          </header>
          <ul className="roster">
            {seatedPlayers.map((s) => {
              const isMe = s.playerId === self.playerId;
              return (
                <li key={s.index} className={cls('roster-row', isMe && 'is-me')}>
                  <span className="roster-seat">{s.index}</span>
                  <span className="roster-avatar" aria-hidden="true"><PlayerAvatar size={28} /></span>
                  <span className="roster-name">
                    {s.nickname ?? '玩家'}
                    {isMe && <span className="me-tag">我</span>}
                  </span>
                  <span className="roster-badges">
                    {s.isHost && <span className="badge badge-host">主持</span>}
                    {s.isAi && <span className="badge">AI</span>}
                    <span className={cls('badge', s.ready ? 'badge-ok' : 'badge-wait')}>{s.ready ? '已準備' : '未準備'}</span>
                  </span>
                  {iAmHost && !isMe && !frozen && (
                    <button type="button" className="icon-btn icon-sm" title="踢出" aria-label="踢出" onClick={() => setKickTarget(s)}><IconClose size={14} /></button>
                  )}
                </li>
              );
            })}
            {seatedPlayers.length === 0 && <li className="roster-empty">還沒有人入座。</li>}
          </ul>
          <div className="pane-actions">
            {!mySeat ? (
              <button type="button" className="btn btn-primary btn-block" onClick={joinRoom} disabled={frozen}>
                加入房間
              </button>
            ) : (
              <button type="button" className={cls('btn btn-block', mySeat.ready ? 'btn-ghost' : 'btn-primary')} onClick={toggleReady} disabled={frozen}>
                {mySeat.ready ? '取消準備' : '準備'}
              </button>
            )}
            <p className="pane-hint">
              {mySeat ? '入座後按「準備」，主持人就能開局。' : '按「加入房間」會自動坐進下一個空位。'}
            </p>
          </div>
        </section>

        {/* 設定（主持人）／說明（其他人） */}
        <section className={cls('pane', 'pane-settings', tab === 'settings' && 'is-active')}>
          <div className="settings-scroll">
          {iAmHost ? (
            <>
              <ConfigPanel
                configDraft={state.configDraft}
                seatedCount={seated}
                frozen={frozen}
                onChange={changeConfig}
              />
              <AiPanel state={state} readOnly={false} />
              <section className="panel host-tools">
                <header className="panel-head"><h2>主持人工具</h2></header>
                <div className="tool-row">
                  <select
                    className="text-input"
                    value={substitutePick}
                    onChange={(e) => setSubstitutePick(e.target.value)}
                    disabled={frozen}
                    aria-label="指定替補村民"
                  >
                    <option value="">指定替補村民…</option>
                    {seatedPlayers.map((s) => (
                      <option key={s.playerId as string} value={s.playerId as string}>
                        {s.index} 號 {s.nickname ?? '玩家'}
                      </option>
                    ))}
                  </select>
                  <button type="button" className="btn btn-small" disabled={frozen || !substitutePick} onClick={designateSubstitute}>
                    指定
                  </button>
                </div>
                {substituteError && <p className="hint-bad">{substituteError}</p>}
                {state.substituteId && (
                  <p className="private-info">目前替補：{state.nicknameByPlayerId[state.substituteId] ?? state.substituteId}</p>
                )}
              </section>
            </>
          ) : (
            <section className="panel guest-info">
              <header className="panel-head"><h2>本局規則</h2></header>
              <p className="pane-hint">
                {smallMode
                  ? '輕量模式：3～4 人、沒有夜晚，討論一輪後只投一次票。'
                  : '派對模式：5～10 人，有完整夜晚流程與全部角色。'}
              </p>
              <p className="pane-hint">主持人正在設定角色，設定好後按「開局」。</p>
              <button type="button" className="btn btn-block" onClick={() => setShowManual(true)}>打開遊玩說明</button>
            </section>
          )}
          </div>
          {iAmHost && (
            <div className="start-box">
              <button type="button" className="btn btn-primary btn-block" disabled={!canStart} onClick={startGame}>
                開局
              </button>
              <p className="start-hint">{startHint}</p>
            </div>
          )}
        </section>

        {/* 聊天 */}
        <section className={cls('pane', 'pane-chat', tab === 'chat' && 'is-active')}>
          <header className="pane-head">
            <h2>大廳聊天</h2>
            <span className="pane-sub">開局後清空</span>
          </header>
          <div className="chat-scroll" ref={chatRef}>
            {lobbyMessages.length === 0 ? (
              <p className="log-empty">尚無聊天訊息，打聲招呼吧。</p>
            ) : (
              lobbyMessages.map((m, i) => (
                <div className="chat-line" key={`${m.ts}-${i}`}>
                  <span className="chat-time">{formatClock(m.ts)}</span>
                  <span className="chat-nick">{m.nickname ?? '玩家'}</span>
                  <span className="chat-text">{m.text}</span>
                </div>
              ))
            )}
          </div>
          <form className="chat-form" onSubmit={sendLobbyChat}>
            <input
              className="text-input"
              type="text"
              value={lobbyText}
              maxLength={MAX_MESSAGE}
              placeholder={frozen ? '遊戲已開始，大廳聊天已關閉' : '輸入訊息…'}
              onChange={(e) => setLobbyText(e.target.value)}
              disabled={frozen}
            />
            <button type="submit" className="btn btn-primary" disabled={frozen || lobbyText.trim().length === 0}>送出</button>
          </form>
        </section>
      </div>

      {kickTarget && (
        <div className="modal" role="dialog" aria-modal="true" aria-label="踢出玩家">
          <div className="modal-card">
            <p>確定將 {kickTarget.index} 號 {kickTarget.nickname ?? '玩家'} 踢出房間？</p>
            <div className="modal-actions">
              <button type="button" className="btn btn-ghost" onClick={() => setKickTarget(null)}>取消</button>
              <button type="button" className="btn btn-danger" onClick={confirmKick}>踢出</button>
            </div>
          </div>
        </div>
      )}

      {showManual && <DocOverlay title="遊戲說明書" markdown={manualMd} onClose={() => setShowManual(false)} />}
    </div>
  );
}
