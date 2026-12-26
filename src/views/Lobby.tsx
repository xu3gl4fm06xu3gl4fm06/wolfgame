import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { LightString } from '../components/Christmas.js';
import { typedSocket } from '../socket.js';
import { MAX_MESSAGE } from '../../shared/constants.js';
import type { GameConfig, PublicSeat, PublicState, SkillAck } from '../../shared/types.js';
import ConfigPanel from '../components/ConfigPanel.js';
import AiPanel from '../components/AiPanel.js';
import LazyDocOverlay from '../components/LazyDocOverlay.js';
import { cls, seatCount, totalOf } from '../helpers.js';
import { formatClock } from '../labels.js';
import { IconBook, IconClose, PlayerAvatar } from '../components/Icons.js';
import { useFeedScroll } from '../useFeedScroll.js';
import { useDialogFocus } from '../useDialogFocus.js';
import { chatInputProps, useImeGuard, useQueuedSend } from '../inputUx.js';

interface Props {
  state: PublicState;
  onCloseRoom: () => void;
  onLeaveRoom: () => void;
  onBackToHub: () => void;
  onKickPlayer: (playerId: string) => void;
  muteButton?: ReactNode;
}


// 等待大廳（V4 重做）：
// - 只顯示已入座的玩家，不再畫 10 個空位；加入就是自動坐進下一個位置。
// - 桌機三欄（玩家／設定／聊天）、手機分頁；整個頁面不滾動，只有面板內部必要時才滾。
// - 聊天訊息自動捲到最新。
export default function Lobby({ state, onCloseRoom, onLeaveRoom, onBackToHub, onKickPlayer, muteButton }: Props) {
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

  const [showManual, setShowManual] = useState(false);
  const [kickTarget, setKickTarget] = useState<PublicSeat | null>(null);
  const [substitutePick, setSubstitutePick] = useState('');
  const [substituteError, setSubstituteError] = useState<string | null>(null);
  const [lobbyText, setLobbyText] = useState('');
  const [showSettings, setShowSettings] = useState(false);
  const settingsBtnRef = useRef<HTMLButtonElement>(null);
  const settingsCloseRef = useRef<HTMLButtonElement>(null);
  const kickModalRef = useRef<HTMLDivElement>(null);
  // 踢出玩家 modal（aria-modal）：焦點移入（預設停在「取消」）、Tab 困住、Esc 取消、還原焦點。
  useDialogFocus(kickModalRef, () => setKickTarget(null), kickTarget !== null);

  // 設定 sheet：開啟時焦點移到「完成，關閉設定」，Esc 可關，關閉後焦點回「設定」鈕。
  // 非 modal，不困 Tab（鍵盤使用者仍可 Tab 到聊天輸入）。
  useEffect(() => {
    if (!showSettings) return;
    settingsCloseRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setShowSettings(false);
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      settingsBtnRef.current?.focus();
    };
  }, [showSettings]);

  const seatIndexByPlayerId = new Map(seatedPlayers.map((s) => [s.playerId as string, s.index]));
  // DB：大廳訊息流也要顯示系統公告（斷線保留座位／被踢／離線逾時釋座），
  // 舊版只濾 lobby_chat，這些公告寫了卻沒人看得到，座位默默消失。
  const lobbyMessages = state.messages.filter((m) => m.channel === 'lobby_chat' || m.channel === 'system_log');
  const { ref: chatRef, onScroll: onFeedScroll, hasNew, scrollToBottom } = useFeedScroll(lobbyMessages, self.playerId);


  const ime = useImeGuard();
  const queueSend = useQueuedSend(2050); // 伺服器大廳聊天節流 2 秒，排隊送不掉訊息
  const sendLobbyChat = (e: FormEvent) => {
    e.preventDefault();
    if (ime.shouldBlockSubmit()) return;
    const text = lobbyText.trim();
    if (!text || frozen) return;
    queueSend(() => typedSocket.emit('chat_lobby', { text }));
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
    if (window.confirm('關閉後會刪除本局所有資料，所有人回到遊戲選擇頁，確定？')) onCloseRoom();
  };

  const confirmLeave = () => {
    if (window.confirm('離開後會釋放座位並回到遊戲選擇頁，確定？')) onLeaveRoom();
  };

  const blockText = frozen
    ? '遊戲已開始'
    : smallMode
      ? `已入座 ${seated} 人（輕量模式限 3～6 人）`
      : `已入座 ${seated} 人／配置 ${configTotalNum} 張牌` +
        (configTotalNum > 10
          ? `，配置超過上限 10 張，先減 ${configTotalNum - 10} 張`
          : configTotalNum > seated
            ? `，還缺 ${configTotalNum - seated} 人`
            : seated > configTotalNum
              ? `，還缺 ${seated - configTotalNum} 張牌`
              : '');
  const startHint = canStart ? '人數與準備都符合，可以開局。' : (state.startBlockReason ?? blockText);

  return (
    <div className="view view-lobby chatroom">
      <header className="chatroom-head">
        <button type="button" className="btn btn-small btn-back-hub" aria-label="回遊戲室" onClick={onBackToHub}>←<span className="back-label"> 遊戲室</span></button>
        <div className="chatroom-status">
          <strong>狼人殺大廳</strong>
          <span><span className="status-mode">{smallMode ? '輕量模式・' : '派對模式・'}</span>{seated}/{seats.length} 人</span>
        </div>
        <div className="view-head-actions">
          {muteButton}
          <button type="button" className="icon-btn manual-btn" title="遊玩說明" aria-label="遊玩說明" onClick={() => setShowManual(true)}><IconBook size={19} /></button>
          <button type="button" className="btn btn-small btn-ghost" onClick={confirmLeave}>離開</button>
          {iAmHost && <button type="button" className="btn btn-small btn-danger" onClick={confirmClose}>關房</button>}
        </div>
      </header>
      <LightString className="chatroom-lights" />

      {/* 玩家頭像列 */}
      <div className="player-strip" role="group" aria-label="玩家列表">
        {seatedPlayers.map((s) => {
          const isMe = s.playerId === self.playerId;
          return (
            <div key={s.index} className={cls('player-chip', isMe && 'is-me', s.ready && 'is-ready', !s.online && !s.isAi && 'is-offline')}>
              <span className="player-chip-avatar"><PlayerAvatar size={40} seed={s.index} /><span className="player-chip-seat">{s.index}</span></span>
              <span className="player-chip-name">{s.nickname ?? '玩家'}</span>
              <span className="player-chip-flag">
                {s.isHost && <span>主持</span>}
                {s.isAi && <span>AI</span>}
                {!s.online && !s.isAi && <span>離線</span>}
                <span>{s.ready ? '已準備' : '未準備'}</span>
              </span>
              {iAmHost && !isMe && !frozen && (
                <button type="button" className="chip-kick" title="踢出" aria-label={`踢出 ${s.nickname ?? '玩家'}`} onClick={() => setKickTarget(s)}>
                  <IconClose size={12} />
                </button>
              )}
            </div>
          );
        })}
        {seatedPlayers.length === 0 && <p className="roster-empty">還沒有人入座。</p>}
      </div>

      {/* 大廳聊天佔滿主要畫面 */}
      <div className="feed-wrap"><div className="feed" ref={chatRef} onScroll={onFeedScroll} aria-live="polite">
        {lobbyMessages.length === 0 ? (
          <p className="log-empty">尚無聊天訊息，打聲招呼吧。開局後聊天會清空。</p>
        ) : lobbyMessages.map((m, i) => {
          if (m.channel === 'system_log') {
            return (
              <div className="feed-system" key={m.id ?? `${m.ts}-${i}`}>
                <span>{m.text}</span>
                <time>{formatClock(m.ts)}</time>
              </div>
            );
          }
          const mine = m.senderId === self.playerId;
          return (
            <div className={cls('feed-row', mine && 'feed-mine')} key={m.id ?? `${m.ts}-${i}`}>
              {!mine && <span className="feed-avatar"><PlayerAvatar size={38} seed={(m.senderId ? seatIndexByPlayerId.get(m.senderId) : undefined) ?? m.nickname ?? m.senderId} /></span>}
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

      {/* 底部操作區：準備／設定／開局，輸入框在最底 */}
      <div className="action-dock">
        {showSettings && (
          <div className="dock-sheet settings-overlay">
            <button type="button" ref={settingsCloseRef} className="btn btn-primary settings-close" onClick={() => setShowSettings(false)}>完成，關閉設定</button>
            {iAmHost ? (
              <>
                <ConfigPanel configDraft={state.configDraft} seatedCount={seated} frozen={frozen} onChange={changeConfig} />
                <AiPanel state={state} readOnly={false} />
                <section className="panel host-tools">
                  <header className="panel-head"><h2>主持人工具</h2></header>
                  <div className="tool-row">
                    <select className="text-input" value={substitutePick} onChange={(e) => setSubstitutePick(e.target.value)}
                      disabled={frozen} aria-label="指定替補村民">
                      <option value="">指定替補村民…</option>
                      {seatedPlayers.map((s) => (
                        <option key={s.playerId as string} value={s.playerId as string}>{s.index} 號 {s.nickname ?? '玩家'}</option>
                      ))}
                    </select>
                    <button type="button" className="btn btn-small" disabled={frozen || !substitutePick} onClick={designateSubstitute}>指定</button>
                  </div>
                  {substituteError && <p className="hint-bad">{substituteError}</p>}
                  {state.substituteId && (
                    <p className="private-info">目前替補：{state.nicknameByPlayerId[state.substituteId] ?? state.substituteId}</p>
                  )}
                </section>
              </>
            ) : (
              <>
                {/* 非主持人也要看得到本局板子再決定準備（唯讀，不含誰拿到什麼）。 */}
                <ConfigPanel configDraft={state.configDraft} seatedCount={seated} frozen={frozen} onChange={changeConfig} readOnly />
                <section className="panel guest-info">
                  <header className="panel-head"><h2>本局規則</h2></header>
                  <p className="pane-hint">
                    {smallMode ? '輕量模式：3～6 人，一夜行動（狼／預言家／強盜／搗蛋鬼）後自由討論，投票一次定勝負，另有 3 張中央牌。'
                      : '派對模式：5～10 人，有完整夜晚流程與全部角色。'}
                  </p>
                  <p className="pane-hint">主持人設定好後按「開局」；配置有變動時這裡會即時更新。</p>
                  <button type="button" className="btn btn-block" onClick={() => setShowManual(true)}>打開遊玩說明</button>
                </section>
              </>
            )}
          </div>
        )}

        <p className="dock-prompt" aria-live="polite">{blockText}</p>
        <div className="dock-actions dock-main-actions">
          {!mySeat ? (
            <button type="button" className="btn btn-primary" onClick={joinRoom} disabled={frozen}>加入房間</button>
          ) : (
            <button type="button" className={cls('btn', mySeat.ready ? 'btn-ghost' : 'btn-primary')} onClick={toggleReady} disabled={frozen}>
              {mySeat.ready ? '取消準備' : '準備'}
            </button>
          )}
          <button type="button" ref={settingsBtnRef} className={cls('btn', showSettings && 'btn-target-active')} aria-expanded={showSettings}
            onClick={() => setShowSettings((v) => !v)}>
            {iAmHost ? (smallMode ? '設定（輕量）' : `設定（${configTotalNum} 張牌）`) : '規則'} {showSettings ? '▾' : '▸'}
          </button>
          {iAmHost && (
            <button type="button" className="btn btn-primary btn-start" disabled={!canStart} onClick={startGame}>開局</button>
          )}
        </div>
        {iAmHost && <p className="dock-hint" aria-live="polite">{startHint}</p>}

        <form className="chat-form composer" onSubmit={sendLobbyChat}>
          <input className="text-input" type="text" value={lobbyText} maxLength={MAX_MESSAGE} aria-label="大廳聊天訊息"
            placeholder={frozen ? '遊戲已開始，大廳聊天已關閉' : '輸入訊息…'} {...chatInputProps}
            onCompositionStart={ime.onCompositionStart} onCompositionEnd={ime.onCompositionEnd} onKeyDown={ime.onKeyDown}
            onChange={(e) => setLobbyText(e.target.value)} disabled={frozen} />
          {lobbyText.length >= MAX_MESSAGE * 0.8 && (
            <span className="char-count" aria-live="polite">{lobbyText.length}/{MAX_MESSAGE}</span>
          )}
          <button type="submit" className="btn btn-primary" disabled={frozen || lobbyText.trim().length === 0}>送出</button>
        </form>
      </div>

      {kickTarget && (
        <div className="modal" role="dialog" aria-modal="true" aria-label="踢出玩家" ref={kickModalRef}>
          <div className="modal-card">
            <p>確定將 {kickTarget.index} 號 {kickTarget.nickname ?? '玩家'} 踢出房間？</p>
            <div className="modal-actions">
              <button type="button" className="btn btn-ghost" onClick={() => setKickTarget(null)}>取消</button>
              <button type="button" className="btn btn-danger" onClick={confirmKick}>踢出</button>
            </div>
          </div>
        </div>
      )}

      {showManual && <LazyDocOverlay title="遊戲說明書" load={() => import('../content/manual.md?raw')} onClose={() => setShowManual(false)} />}
    </div>
  );
}
