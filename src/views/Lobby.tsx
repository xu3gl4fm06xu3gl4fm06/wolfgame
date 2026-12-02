import { useState, type FormEvent } from 'react';
import { typedSocket } from '../socket.js';
import { MAX_MESSAGE } from '../../shared/constants.js';
import type { GameConfig, PublicSeat, PublicState, SkillAck } from '../../shared/types.js';
import SeatCard from '../components/SeatCard.js';
import ConfigPanel from '../components/ConfigPanel.js';
import AiPanel from '../components/AiPanel.js';
import { seatCount, totalOf } from '../helpers.js';
import { formatClock } from '../labels.js';

interface Props {
  state: PublicState;
  onCloseRoom: () => void;
  onLeaveRoom: () => void;
  onKickPlayer: (playerId: string) => void;
}

// 等待大廳：10 座位網格 + 準備 / 主持人 + 角色配置 + 開局。
export default function Lobby({ state, onCloseRoom, onLeaveRoom, onKickPlayer }: Props) {
  const { self, seats } = state;
  const seated = seatCount(state);
  const mySeat = seats.find((s) => s.playerId === self.playerId) ?? null;
  const iAmHost = self.isHost;
  const frozen = state.phase !== 'WAITING';
  const smallMode = state.mode === 'small';
  const configTotalNum = totalOf(state.configDraft.roles);
  // V4：輕量模式由伺服端自動配牌，不需要「角色張數 = 入座人數」。
  const countMatches = smallMode ? true : configTotalNum === seated;
  const canStart = state.canStart && countMatches && !frozen;

  // 「成為主持人」只在無主持人，或主持人離線時顯示。
  const hostSeat = seats.find((s) => s.isHost) ?? null;
  const canClaimHost = !iAmHost && !frozen && (!hostSeat || !hostSeat.online);

  // 主持人踢人選單（僅 WAITING）。
  const [kickTarget, setKickTarget] = useState<PublicSeat | null>(null);
  // 主持人指定替補村民（僅 WAITING）。
  const [substitutePick, setSubstitutePick] = useState('');
  const [substituteError, setSubstituteError] = useState<string | null>(null);
  // 大廳聊天室（僅 WAITING 產生／接受）。
  const [lobbyText, setLobbyText] = useState('');
  const lobbyMessages = state.messages.filter((m) => m.channel === 'lobby_chat');

  const sendLobbyChat = (e: FormEvent) => {
    e.preventDefault();
    const text = lobbyText.trim();
    if (!text || frozen) return;
    typedSocket.emit('chat_lobby', { text });
    setLobbyText('');
  };

  const seatedPlayers = seats.filter((s) => s.playerId !== null);

  const designateSubstitute = () => {
    if (!substitutePick) return;
    setSubstituteError(null);
    typedSocket.emit('designate_substitute', { playerId: substitutePick }, (ack: SkillAck | undefined) => {
      if (ack && !ack.ok) setSubstituteError(ack.error?.message ?? '無法指定替補，請稍後再試');
    });
  };

  const handleSit = (seatIndex: number) => {
    const target = seats.find((s) => s.index === seatIndex);
    if (!target) return;
    if (target.playerId === self.playerId) typedSocket.emit('stand');
    else if (target.playerId === null) typedSocket.emit('sit', { seatIndex });
  };

  const handleHostPick = (_seatIndex: number, playerId: string) => {
    const target = seats.find((s) => s.playerId === playerId) ?? null;
    if (target && target.playerId !== self.playerId && !frozen) setKickTarget(target);
  };

  const confirmKick = () => {
    if (!kickTarget || !kickTarget.playerId) return;
    const label = `${kickTarget.index} 號 ${kickTarget.nickname ?? '玩家'}`;
    if (!window.confirm(`確定將 ${label} 踢出房間？`)) return;
    onKickPlayer(kickTarget.playerId);
    setKickTarget(null);
  };

  const toggleReady = () => {
    typedSocket.emit('ready', { ready: !mySeat?.ready });
  };

  const claimHost = () => typedSocket.emit('claim_host');

  const changeConfig = (config: GameConfig) => {
    typedSocket.emit('set_config', { config });
  };

  const startGame = () => {
    if (!canStart) return;
    typedSocket.emit('start_game');
  };

  const confirmClose = () => {
    if (window.confirm('關閉後會刪除本局所有資料，所有人回到登入頁，確定？')) onCloseRoom();
  };

  const confirmLeave = () => {
    if (window.confirm('離開後會釋放座位並回到登入頁，確定？')) onLeaveRoom();
  };

  // 統一文案：已入座 X 人／配置 Y 張牌，只講「還缺」一邊，不再同時出現「多了／還差」矛盾。
  const blockText = frozen
    ? '遊戲已開始'
    : smallMode
      ? `已入座 ${seated} 人，${state.startBlockReason ?? '符合開局條件'}`
      : `已入座 ${seated} 人／配置 ${configTotalNum} 張牌，` +
      (configTotalNum > seated
        ? `還缺 ${configTotalNum - seated} 人入座`
        : seated > configTotalNum
          ? `還缺 ${seated - configTotalNum} 張牌`
          : (state.startBlockReason ?? '符合開局條件'));

  return (
    <div className="lobby-wrap">
      <header className="lobby-head">
        <h1>等待大廳</h1>
        <span className="lobby-meta">
          {smallMode ? '輕量模式（3～4 人）' : '派對模式（5 人以上）'}・已入座 {seated} / {seats.length} 人
        </span>
      </header>

      <div className="lobby-main">
        <section className="lobby-left">
          <div className="seat-grid">
            {seats.map((seat) => (
              <SeatCard
                key={seat.index}
                seat={seat}
                isSelf={seat.playerId === self.playerId}
                onPick={handleSit}
                disabled={frozen}
                hostMode={iAmHost && !frozen}
                onHostPick={handleHostPick}
              />
            ))}
          </div>

          {kickTarget && (
            <div className="kick-menu">
              <div className="kick-menu-row">
                {kickTarget.index} 號 {kickTarget.nickname ?? '玩家'}
              </div>
              <div className="action-row">
                <button type="button" className="btn btn-danger" onClick={confirmKick}>
                  踢出成員
                </button>
                <button type="button" className="btn btn-ghost" onClick={() => setKickTarget(null)}>
                  取消
                </button>
              </div>
            </div>
          )}

          <div className="my-actions">
            <span className="me-line">
              我是 <strong>{state.nicknameByPlayerId[self.playerId] ?? self.playerId}</strong>
              {mySeat ? `（${mySeat.index} 號座）` : '（尚未入座）'}
              {iAmHost && <span className="host-tag">主持人</span>}
            </span>
            <div className="action-row">
              <button
                type="button"
                className="btn"
                disabled={frozen || !mySeat}
                onClick={toggleReady}
              >
                {mySeat?.ready ? '取消準備' : '準備'}
              </button>
              {canClaimHost && (
                <button type="button" className="btn btn-ghost" onClick={claimHost}>
                  成為主持人
                </button>
              )}
              <button type="button" className="btn btn-ghost" disabled={frozen} onClick={confirmLeave}>
                換暱稱／離開
              </button>
            </div>
            {iAmHost && !frozen && (
              <div className="host-actions substitute-box">
                <label className="mini-label" htmlFor="substitute-select">指定替補村民</label>
                <div className="action-row">
                  <select
                    id="substitute-select"
                    className="text-input substitute-select"
                    value={substitutePick}
                    onChange={(e) => setSubstitutePick(e.target.value)}
                    disabled={frozen}
                  >
                    <option value="">選擇已入座玩家</option>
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
              </div>
            )}
            {iAmHost && (
              <div className="host-actions">
                <button type="button" className="btn btn-danger" onClick={confirmClose}>
                  關閉房間
                </button>
              </div>
            )}
          </div>

          <div className="start-box">
            {iAmHost ? (
              <>
                <button type="button" className="btn btn-primary btn-block" disabled={!canStart} onClick={startGame}>
                  開局
                </button>
                {blockText && <p className="start-hint">{blockText}</p>}
              </>
            ) : (
              <p className="start-hint">等待主持人配置並開局</p>
            )}
          </div>

          {/* 大廳聊天室：WAITING 階段全體可見可發言，開局後不再接受新訊息 */}
          <section className="panel lobby-chat-panel">
            <header className="panel-head"><h2>大廳聊天</h2></header>
            <div className="chat-box">
              {lobbyMessages.length === 0 ? (
                <p className="muted">尚無聊天訊息，等待大家進房。</p>
              ) : (
                lobbyMessages.map((m, i) => (
                  <p className="chat-row" key={`${m.ts}-${i}`}>
                    <span className="log-time">{formatClock(m.ts)}</span>
                    <strong>{m.nickname ?? '玩家'}</strong>：{m.text}
                  </p>
                ))
              )}
            </div>
            <form className="chat-form" onSubmit={sendLobbyChat}>
              <input
                className="text-input"
                type="text"
                value={lobbyText}
                maxLength={MAX_MESSAGE}
                placeholder={frozen ? '已開局，大廳聊天已關閉' : '輸入聊天訊息'}
                onChange={(e) => setLobbyText(e.target.value)}
                disabled={frozen}
              />
              <button type="submit" className="btn btn-small" disabled={frozen || lobbyText.trim().length === 0}>送出</button>
            </form>
          </section>
        </section>

        <div className="lobby-right">
          <AiPanel state={state} readOnly={!iAmHost} />
          <ConfigPanel
            configDraft={state.configDraft}
            seatedCount={seated}
            frozen={frozen}
            onChange={changeConfig}
            readOnly={!iAmHost}
          />
        </div>
      </div>
    </div>
  );
}
