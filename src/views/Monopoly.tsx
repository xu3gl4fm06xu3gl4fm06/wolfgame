import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import type { MpPublicState } from '../../shared/types.js';
import { MP_BOARD, MP_GROUP_NAMES, mpCanBuild } from '../../shared/monopolyBoard.js';
import { typedSocket } from '../socket.js';
import { emitWithAck } from '../ackUx.js';
import MiniShell from '../components/MiniShell.js';
import LazyDocOverlay from '../components/LazyDocOverlay.js';
import { cls } from '../helpers.js';
import { chatInputProps, useImeGuard, useQueuedSend } from '../inputUx.js';

interface Props {
  state: MpPublicState;
  onBackToHub: () => void;
  onLeave: () => void;
  muteButton?: ReactNode;
}

const PLAYER_COLORS = ['var(--primary)', 'var(--danger)', 'var(--good)', 'var(--god)', 'var(--warn)', 'var(--link)'];

/** 32 格排進 9x9 環形：底邊右→左、左邊下→上、頂邊左→右、右邊上→下。 */
function ringPos(index: number): { row: number; col: number } {
  if (index <= 8) return { row: 9, col: 9 - index };
  if (index <= 16) return { row: 9 - (index - 8), col: 1 };
  if (index <= 24) return { row: 1, col: 1 + (index - 16) };
  return { row: 1 + (index - 24), col: 9 };
}

function Dice({ value }: { value: number }) {
  const pips: Record<number, [number, number][]> = {
    1: [[1, 1]], 2: [[0, 0], [2, 2]], 3: [[0, 0], [1, 1], [2, 2]],
    4: [[0, 0], [0, 2], [2, 0], [2, 2]], 5: [[0, 0], [0, 2], [1, 1], [2, 0], [2, 2]],
    6: [[0, 0], [0, 1], [0, 2], [2, 0], [2, 1], [2, 2]],
  };
  return (
    <span className="mp-dice" role="img" aria-label={`骰子 ${value} 點`}>
      {(pips[value] ?? []).map(([r, c], i) => (
        <span key={i} className="mp-pip" style={{ gridRow: r + 1, gridColumn: c + 1 }} />
      ))}
    </span>
  );
}

export default function Monopoly({ state, onBackToHub, onLeave, muteButton }: Props) {
  const [showManual, setShowManual] = useState(false);
  const [showBoard, setShowBoard] = useState(true);
  const [chat, setChat] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [resetSent, setResetSent] = useState(false); // CO 連點鎖
  // EV：回大廳/下一局後解鎖，否則第二局結算按鈕永久 disabled（元件不卸載）。
  useEffect(() => { if (state.phase !== 'GAME_OVER') setResetSent(false); }, [state.phase]);
  const hostSeat = state.seats.find((s) => s.isHost);
  const me = state.seats.find((s) => s.playerId === state.selfId);
  const isHost = me?.isHost === true;
  const myPlayer = state.players.find((p) => p.playerId === state.selfId);
  const current = state.seats.find((s) => s.playerId === state.currentPlayerId);
  const myTurn = state.phase === 'PLAYING' && state.currentPlayerId === state.selfId;
  const names = new Map([...Object.entries(state.nicknameByPlayerId), ...state.seats.map((s) => [s.playerId, s.nickname] as const)]);
  const seatIdx = new Map(state.seats.map((s) => [s.playerId, s.index]));
  const bankrupt = new Set(state.players.filter((p) => p.bankrupt).map((p) => p.playerId));
  const pendingTile = state.pendingTile !== null ? MP_BOARD[state.pendingTile] : null;
  const buildable = myTurn && state.pending === 'build'
    ? MP_BOARD.filter((t) => mpCanBuild(t, state.selfId, state.owners)
        && (state.houses[t.index] ?? 0) < 5
        && (myPlayer?.money ?? 0) >= (t.houseCost ?? 0))
    : [];

  const ack = (r: { ok: boolean; error?: { message: string } } | undefined) => {
    // EV：操作失敗解開再來一局連點鎖，否則按鈕永久停在「回大廳中…」。
    if (r && !r.ok) setResetSent(false);
    setError(r && !r.ok ? r.error?.message ?? '操作失敗' : null);
  };
  const ackErr = (m: string) => { setResetSent(false); setError(m); };
  const ime = useImeGuard();
  const queueSend = useQueuedSend(1050); // 小遊戲聊天節流 1 秒
  const sendChat = (e: FormEvent) => {
    e.preventDefault();
    if (ime.shouldBlockSubmit()) return;
    if (!chat.trim()) return;
    const text = chat.trim();
    queueSend(() => typedSocket.emit('mp_chat', { text }));
    setChat('');
  };

  const subtitle = state.phase === 'WAITING'
    ? `${state.seats.length}/6 人・${state.speed === 'quick' ? '速戰' : '標準'}`
    : state.phase === 'GAME_OVER'
      ? '對局結束'
      : `${Math.min(state.turnCount + 1, state.turnLimit)}/${state.turnLimit} 回合・${current?.nickname ?? ''}`;

  return (
    <>
      <MiniShell
        title="大富翁"
        subtitle={subtitle}
        seats={state.seats}
        selfId={state.selfId}
        messages={state.messages}
        deadIds={bankrupt}
        flagOf={(s) => {
          if (state.phase === 'WAITING') return s.ready ? '已準備' : '未準備';
          const p = state.players.find((x) => x.playerId === s.playerId);
          if (!p) return null;
          if (p.bankrupt) return '破產';
          return `${p.money} 元${p.inJail ? '・監獄' : ''}`;
        }}
        activeIds={state.phase === 'PLAYING' && state.currentPlayerId ? new Set([state.currentPlayerId]) : undefined}
        isHost={isHost}
        canKick={state.phase === 'WAITING'}
        onKick={(s) => emitWithAck(typedSocket, 'mp_kick', { playerId: s.playerId }, ack, setError)}
        onBackToHub={onBackToHub}
        onLeave={onLeave}
        onCloseRoom={() => emitWithAck(typedSocket, 'mp_close', ack, setError)}
        onShowManual={() => setShowManual(true)}
        muteButton={muteButton}
      >
        {error && <p className="hint-bad">{error}</p>}
        {state.phase !== 'WAITING' && (
          <div className="mp-board-wrap">
            <button type="button" className="btn btn-small btn-ghost" onClick={() => setShowBoard(!showBoard)}>
              {showBoard ? '收起棋盤' : '展開棋盤'}
            </button>
            {state.lastDice && (
              <span className="mp-dice-row"><Dice value={state.lastDice[0]} /><Dice value={state.lastDice[1]} /></span>
            )}
            {myPlayer && <span className="mp-my-money">現金 {myPlayer.money} 元</span>}
          </div>
        )}
        {state.phase === 'WAITING' && (
          <>
            <p className="dock-prompt">{state.startBlockReason ?? '人數與準備都符合，可以開局。'}</p>
            {isHost && (
              <div className="dock-actions mp-speed-row">
                <button type="button" className={cls('btn', state.speed === 'quick' ? 'btn-primary' : 'btn-ghost')}
                  onClick={() => typedSocket.emit('mp_set_speed', { speed: 'quick' })}>速戰（8000 元・60 回合）</button>
                <button type="button" className={cls('btn', state.speed === 'standard' ? 'btn-primary' : 'btn-ghost')}
                  onClick={() => typedSocket.emit('mp_set_speed', { speed: 'standard' })}>標準（15000 元・150 回合）</button>
              </div>
            )}
            <div className="dock-actions dock-main-actions">
              <button type="button" className={me?.ready ? 'btn btn-ghost' : 'btn btn-primary'}
                onClick={() => typedSocket.emit('mp_ready', { ready: !me?.ready })}>
                {me?.ready ? '取消準備' : '準備'}
              </button>
              {isHost && (
                <>
                  <button type="button" className="btn" onClick={() => emitWithAck(typedSocket, 'mp_fill_ai', ack, setError)}>AI 補位</button>
                  <button type="button" className="btn btn-ghost" onClick={() => emitWithAck(typedSocket, 'mp_clear_ai', ack, setError)}>移除 AI</button>
                  <button type="button" className="btn btn-primary" disabled={!state.canStart}
                    onClick={() => emitWithAck(typedSocket, 'mp_start', ack, setError)}>開局</button>
                </>
              )}
            </div>
          </>
        )}

        {state.phase === 'PLAYING' && (
          myTurn ? (
            <div className="dock-actions dock-main-actions">
              {state.pending === 'roll' && (
                <button type="button" className="btn btn-primary mp-roll-btn"
                  onClick={() => emitWithAck(typedSocket, 'mp_roll', ack, setError)}>擲骰子</button>
              )}
              {state.pending === 'jail' && (
                <>
                  <p className="dock-prompt">你在監獄（已蹲 {myPlayer?.jailTurns ?? 0} 回合，蹲滿三回合強制付費出獄），選一個出獄方式：{(myPlayer?.money ?? 0) < 500 ? '現金不足 500 元，付保釋會自動變賣房子／地產。' : ''}</p>
                  <button type="button" className="btn btn-primary"
                    onClick={() => emitWithAck(typedSocket, 'mp_jail_choice', { choice: 'pay' }, ack, setError)}>付 500 元保釋</button>
                  {(myPlayer?.jailFreeCards ?? 0) > 0 && (
                    <button type="button" className="btn"
                      onClick={() => emitWithAck(typedSocket, 'mp_jail_choice', { choice: 'card' }, ack, setError)}>用出獄卡（{myPlayer!.jailFreeCards} 張）</button>
                  )}
                  <button type="button" className="btn btn-ghost"
                    onClick={() => emitWithAck(typedSocket, 'mp_jail_choice', { choice: 'roll' }, ack, setError)}>擲雙骰碰運氣</button>
                </>
              )}
              {state.pending === 'buy' && pendingTile && (
                <>
                  <p className="dock-prompt">
                    「{pendingTile.name}」{pendingTile.group ? `（${MP_GROUP_NAMES[pendingTile.group]}色組）` : ''}售價 {pendingTile.price} 元（你現金 {myPlayer?.money ?? 0} 元），買嗎？
                  </p>
                  <button type="button" className="btn btn-primary"
                    onClick={() => emitWithAck(typedSocket, 'mp_buy', { buy: true }, ack, setError)}>買下</button>
                  <button type="button" className="btn btn-ghost"
                    onClick={() => emitWithAck(typedSocket, 'mp_buy', { buy: false }, ack, setError)}>不買</button>
                </>
              )}
              {state.pending === 'build' && (
                <>
                  <p className="dock-prompt">{buildable.length > 0 ? '可以蓋房（可連蓋多棟），好了就結束回合。' : '這一回合到這裡，結束回合吧。'}</p>
                  {buildable.map((t) => (
                    <button key={t.index} type="button" className="btn mp-build-btn"
                      onClick={() => emitWithAck(typedSocket, 'mp_build', { tileIndex: t.index }, ack, setError)}>
                      在「{t.name}」蓋房（{t.houseCost} 元）
                    </button>
                  ))}
                  <button type="button" className="btn btn-primary"
                    onClick={() => emitWithAck(typedSocket, 'mp_end_turn', ack, setError)}>結束回合</button>
                </>
              )}
            </div>
          ) : (
            <p className="dock-prompt">等 {current?.nickname ?? '玩家'} 行動…</p>
          )
        )}

        {state.phase === 'GAME_OVER' && (
          <div className="dock-actions dock-main-actions">
            <p className="dock-prompt">
              {state.winnerId ? `${names.get(state.winnerId) ?? '玩家'} 獲勝！` : '平手。'}
            </p>
            {isHost ? (
              <button type="button" className="btn btn-primary" disabled={resetSent}
                onClick={() => { if (resetSent) return; setResetSent(true); emitWithAck(typedSocket, 'mp_reset', ack, ackErr); }}>{resetSent ? '回大廳中…' : '回大廳再開一局'}</button>
            ) : (
              <span className="dock-hint">等主持人「{hostSeat?.nickname ?? '主持人'}」回大廳再開一局</span>
            )}
            <ol className="mp-rank">
              {[...state.players]
                .map((p) => ({ p, worth: p.money + MP_BOARD.reduce((sum, t) => sum + (state.owners[t.index] === p.playerId ? (t.price ?? 0) + (state.houses[t.index] ?? 0) * (t.houseCost ?? 0) : 0), 0) }))
                .sort((a, b) => Number(a.p.bankrupt) - Number(b.p.bankrupt) || b.worth - a.worth)
                .map(({ p, worth }, i, arr) => (
                  <li key={p.playerId} className={p.playerId === state.selfId ? 'mp-rank-me' : undefined}>
                    {/* CO：同資產並列同名次（舊版硬分 1/2 名，與伺服端平手判定矛盾） */}
                    <span>{arr.findIndex((x) => x.worth === worth && x.p.bankrupt === p.bankrupt) + 1}. {names.get(p.playerId) ?? '玩家'}{p.bankrupt ? '（破產）' : ''}{state.winnerId === p.playerId ? '・獲勝' : ''}</span>
                    <span>總資產 {worth} 元</span>
                  </li>
                ))}
            </ol>
          </div>
        )}

        {state.phase !== 'WAITING' && showBoard && (
          <div className="mp-board" role="img" aria-label={`大富翁棋盤。${state.players.filter((p) => !p.bankrupt).map((p) => `${names.get(p.playerId) ?? '玩家'}在${MP_BOARD[p.position].name}，現金 ${p.money} 元${p.inJail ? '，在監獄' : ''}`).join('；')}${pendingTile ? `。待處理：${pendingTile.name}` : ''}`}>
            {MP_BOARD.map((tile) => {
              const pos = ringPos(tile.index);
              const owner = state.owners[tile.index];
              const houses = state.houses[tile.index] ?? 0;
              const here = state.players.filter((p) => p.position === tile.index && !p.bankrupt);
              return (
                <div key={tile.index}
                  className={cls('mp-tile', tile.group && `mp-g-${tile.group}`, state.pendingTile === tile.index && 'mp-tile-pending')}
                  style={{ gridRow: pos.row, gridColumn: pos.col }}
                  title={`${tile.name}${tile.price ? ` ${tile.price} 元` : ''}${owner ? `・${names.get(owner)}` : ''}`}>
                  <span className="mp-tile-name">{tile.name}</span>
                  {tile.price && <span className="mp-tile-price">{tile.price}</span>}
                  {owner && (
                    <span className="mp-owner" style={{ background: PLAYER_COLORS[((seatIdx.get(owner) ?? 1) - 1) % PLAYER_COLORS.length] }} />
                  )}
                  {houses > 0 && <span className="mp-houses">{houses >= 5 ? '旅館' : '房'.repeat(houses)}</span>}
                  {here.length > 0 && (
                    <span className="mp-pawns">
                      {here.map((p) => (
                        <span key={p.playerId} className="mp-pawn"
                          style={{ background: PLAYER_COLORS[((seatIdx.get(p.playerId) ?? 1) - 1) % PLAYER_COLORS.length] }}
                          title={names.get(p.playerId)} />
                      ))}
                    </span>
                  )}
                </div>
              );
            })}
            <div className="mp-board-center">
              <strong>大富翁</strong>
              <span>{state.speed === 'quick' ? '速戰模式' : '標準模式'}</span>
              {current && state.phase === 'PLAYING' && <span>{current.nickname} 的回合</span>}
            </div>
          </div>
        )}

        <form className="chat-form composer" onSubmit={sendChat}>
          <input className="text-input" value={chat} onChange={(e) => setChat(e.target.value)} {...chatInputProps}
            onCompositionStart={ime.onCompositionStart} onCompositionEnd={ime.onCompositionEnd} onKeyDown={ime.onKeyDown}
            placeholder="聊天…" aria-label="聊天訊息" maxLength={200} />
          {chat.length >= 160 && <span className="char-count" aria-live="polite">{chat.length}/200</span>}
          <button type="submit" className="btn" disabled={!chat.trim()}>送出</button>
        </form>
      </MiniShell>
      {showManual && <LazyDocOverlay title="大富翁說明" load={() => import('../content/monopoly-manual.md?raw')} onClose={() => setShowManual(false)} />}
    </>
  );
}
