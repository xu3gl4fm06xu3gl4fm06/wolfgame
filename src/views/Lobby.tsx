import { typedSocket } from '../socket.js';
import type { GameConfig, PublicState } from '../../shared/types.js';
import SeatCard from '../components/SeatCard.js';
import ConfigPanel from '../components/ConfigPanel.js';
import { seatCount, totalOf } from '../helpers.js';

interface Props {
  state: PublicState;
}

// 等待大廳：10 座位網格 + 準備 / 主持人 + 角色配置 + 開局。
export default function Lobby({ state }: Props) {
  const { self, seats } = state;
  const seated = seatCount(state);
  const mySeat = seats.find((s) => s.playerId === self.playerId) ?? null;
  const iAmHost = self.isHost;
  const frozen = state.phase !== 'WAITING';
  const configTotalNum = totalOf(state.configDraft.roles);
  const countMatches = configTotalNum === seated;
  const canStart = state.canStart && countMatches && !frozen;

  const handleSit = (seatIndex: number) => {
    const target = seats.find((s) => s.index === seatIndex);
    if (!target) return;
    if (target.playerId === self.playerId) typedSocket.emit('stand');
    else if (target.playerId === null) typedSocket.emit('sit', { seatIndex });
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

  const blockText = frozen
    ? '遊戲已開始'
    : !countMatches
      ? configTotalNum > seated
        ? `還差 ${configTotalNum - seated} 人入座（配置 ${configTotalNum} 人／已入座 ${seated} 人）`
        : `還差 ${seated - configTotalNum} 個角色（配置 ${configTotalNum} 人／已入座 ${seated} 人）`
      : state.startBlockReason ?? null;

  return (
    <div className="lobby-wrap">
      <header className="lobby-head">
        <h1>等待大廳</h1>
        <span className="lobby-meta">已入座 {seated} / {seats.length} 人</span>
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
              />
            ))}
          </div>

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
              {!iAmHost && (
                <button type="button" className="btn btn-ghost" disabled={frozen} onClick={claimHost}>
                  成為主持人
                </button>
              )}
            </div>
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
        </section>

        {iAmHost && (
          <ConfigPanel
            configDraft={state.configDraft}
            seatedCount={seated}
            frozen={frozen}
            onChange={changeConfig}
          />
        )}
      </div>
    </div>
  );
}
