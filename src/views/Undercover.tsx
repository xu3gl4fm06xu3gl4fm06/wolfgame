import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import type { UcPublicState } from '../../shared/types.js';
import { typedSocket } from '../socket.js';
import { emitWithAck } from '../ackUx.js';
import MiniShell from '../components/MiniShell.js';
import LazyDocOverlay from '../components/LazyDocOverlay.js';
import { chatInputProps, useImeGuard, useQueuedSend } from '../inputUx.js';

interface Props {
  state: UcPublicState;
  onBackToHub: () => void;
  onLeave: () => void;
  muteButton?: ReactNode;
}

export default function Undercover({ state, onBackToHub, onLeave, muteButton }: Props) {
  const [showManual, setShowManual] = useState(false);
  const [text, setText] = useState('');
  const [chat, setChat] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [resetSent, setResetSent] = useState(false); // CO 連點鎖
  // EV：回大廳/下一局後解鎖，否則第二局結算按鈕永久 disabled（元件不卸載）。
  useEffect(() => { if (state.phase !== 'GAME_OVER') setResetSent(false); }, [state.phase]);
  const hostSeat = state.seats.find((s) => s.isHost);
  const me = state.seats.find((s) => s.playerId === state.selfId);
  const isHost = me?.isHost === true;
  const alive = new Set(state.aliveIds);
  const dead = new Set(state.seats.map((s) => s.playerId).filter((id) => state.phase !== 'WAITING' && !alive.has(id)));
  const myTurn = state.phase === 'DESCRIBE' && state.currentSpeakerId === state.selfId;
  const voting = state.phase === 'VOTE' || state.phase === 'PK_VOTE';
  const iVoted = state.votedIds.includes(state.selfId);
  const speaker = state.seats.find((s) => s.playerId === state.currentSpeakerId);

  const ack = (r: { ok: boolean; error?: { message: string } } | undefined) => {
    // EV：操作失敗解開再來一局連點鎖，否則按鈕永久停在「回大廳中…」。
    if (r && !r.ok) setResetSent(false);
    setError(r && !r.ok ? r.error?.message ?? '操作失敗' : null);
  };
  const ackErr = (m: string) => { setResetSent(false); setError(m); };
  const ime = useImeGuard();
  const queueSend = useQueuedSend(1050); // 小遊戲聊天節流 1 秒
  const describe = (e: FormEvent) => {
    e.preventDefault();
    if (ime.shouldBlockSubmit()) return;
    if (!text.trim()) return;
    emitWithAck(typedSocket, 'uc_describe', { text: text.trim() }, ack, setError);
    setText('');
  };
  const sendChat = (e: FormEvent) => {
    e.preventDefault();
    if (ime.shouldBlockSubmit()) return;
    if (!chat.trim()) return;
    const text = chat.trim();
    queueSend(() => typedSocket.emit('uc_chat', { text }));
    setChat('');
  };

  const subtitle = state.phase === 'WAITING'
    ? `${state.seats.length}/10 人`
    : state.phase === 'GAME_OVER'
      ? '對局結束'
      : `第 ${state.round} 輪・${state.phase === 'DESCRIBE' ? '描述中' : state.phase === 'PK_VOTE' ? 'PK 投票' : '投票中'}`;

  return (
    <>
      <MiniShell
        title="誰是臥底"
        subtitle={subtitle}
        seats={state.seats}
        selfId={state.selfId}
        messages={state.messages}
        deadIds={dead}
        flagOf={(s) => {
          if (state.phase === 'WAITING') return s.ready ? '已準備' : '未準備';
          // CO 結算：存活者也要標身分（舊版只標出局者，存活臥底/平民都只寫存活）
          if (state.phase === 'GAME_OVER' && state.finalReveal) return state.finalReveal.undercoverIds.includes(s.playerId) ? '臥底' : '平民';
          if (state.revealed[s.playerId]) return state.revealed[s.playerId] === 'undercover' ? '臥底' : '平民';
          if (state.currentSpeakerId === s.playerId) return '描述中';
          if (voting && state.votedIds.includes(s.playerId)) return '已投票';
          return alive.has(s.playerId) ? '存活' : null;
        }}
        onPickSeat={(s) => emitWithAck(typedSocket, 'uc_vote', { targetId: s.playerId }, ack, setError)}
        pickable={(s) => voting && !iVoted && alive.has(state.selfId) && alive.has(s.playerId)
          && s.playerId !== state.selfId
          && (state.phase !== 'PK_VOTE' || state.pkCandidates.includes(s.playerId))}
        activeIds={state.currentSpeakerId ? new Set([state.currentSpeakerId]) : undefined}
        isHost={isHost}
        canKick={state.phase === 'WAITING'}
        onKick={(s) => emitWithAck(typedSocket, 'uc_kick', { playerId: s.playerId }, ack, setError)}
        onBackToHub={onBackToHub}
        onLeave={onLeave}
        onCloseRoom={() => emitWithAck(typedSocket, 'uc_close', ack, setError)}
        onShowManual={() => setShowManual(true)}
        muteButton={muteButton}
      >
        {error && <p className="hint-bad">{error}</p>}
        {state.myWord && state.phase !== 'GAME_OVER' && (
          <p className="mini-myword">{myTurn ? '輪到你描述！' : ''}你的詞：<strong>{state.myWord}</strong>（不可直接說出來）</p>
        )}
        {state.phase === 'WAITING' && (
          <>
            <p className="dock-prompt">{state.startBlockReason ?? '人數與準備都符合，可以開局。'}</p>
            <div className="dock-actions dock-main-actions">
              <button type="button" className={me?.ready ? 'btn btn-ghost' : 'btn btn-primary'}
                onClick={() => typedSocket.emit('uc_ready', { ready: !me?.ready })}>
                {me?.ready ? '取消準備' : '準備'}
              </button>
              {isHost && (
                <>
                  <button type="button" className="btn" onClick={() => emitWithAck(typedSocket, 'uc_fill_ai', ack, setError)}>AI 補位</button>
                  <button type="button" className="btn btn-ghost" onClick={() => emitWithAck(typedSocket, 'uc_clear_ai', ack, setError)}>移除 AI</button>
                  <button type="button" className="btn btn-primary" disabled={!state.canStart}
                    onClick={() => emitWithAck(typedSocket, 'uc_start', ack, setError)}>開局</button>
                </>
              )}
            </div>
          </>
        )}
        {state.phase === 'DESCRIBE' && (
          myTurn ? (
            <form className="chat-form composer" onSubmit={describe}>
              <input className="text-input" value={text} onChange={(e) => setText(e.target.value)} {...chatInputProps}
                onCompositionStart={ime.onCompositionStart} onCompositionEnd={ime.onCompositionEnd} onKeyDown={ime.onKeyDown}
                placeholder="一句話描述你的詞（不可說出詞）" aria-label="描述你的詞" maxLength={80} autoFocus />
              {text.length >= 64 && <span className="char-count" aria-live="polite">{text.length}/80</span>}
              <button type="submit" className="btn btn-primary" disabled={!text.trim()}>送出描述</button>
            </form>
          ) : (
            <p className="dock-prompt">等 {speaker?.nickname ?? '玩家'} 描述…</p>
          )
        )}
        {voting && (
          <div className="dock-actions dock-main-actions">
            <p className="dock-prompt">
              {!alive.has(state.selfId) ? '你已出局，看大家投票。'
                : iVoted ? `已投票，等其他人（${state.votedIds.length}/${state.aliveIds.length}）。`
                : state.phase === 'PK_VOTE' ? '平票 PK：點上方亮起的頭像投他，或棄票。'
                : `點上方亮起的頭像投你懷疑的臥底，或棄票。${state.aliveIds.length > 5 ? '（頭像列可左右滑）' : ''}`}
            </p>
            {alive.has(state.selfId) && !iVoted && (
              <button type="button" className="btn btn-ghost"
                onClick={() => emitWithAck(typedSocket, 'uc_vote', { targetId: null }, ack, setError)}>棄票</button>
            )}
          </div>
        )}
        {state.phase === 'GAME_OVER' && (
          <div className="dock-actions dock-main-actions">
            <p className="dock-prompt">
              {state.winner === 'civilian' ? '平民獲勝！' : '臥底獲勝！'}
              {state.finalReveal && ` 臥底是 ${state.finalReveal.undercoverIds.map((id) => state.nicknameByPlayerId[id] ?? '玩家').join('、')}。`}
              {state.finalReveal && ` 平民詞「${state.finalReveal.civilianWord}」、臥底詞「${state.finalReveal.undercoverWord}」。`}
            </p>
            {isHost ? (
              <button type="button" className="btn btn-primary" disabled={resetSent}
                onClick={() => { if (resetSent) return; setResetSent(true); emitWithAck(typedSocket, 'uc_reset', ack, ackErr); }}>{resetSent ? '回大廳中…' : '回大廳再開一局'}</button>
            ) : (
              <span className="dock-hint">等主持人「{hostSeat?.nickname ?? '主持人'}」回大廳再開一局</span>
            )}
          </div>
        )}
        {!myTurn && (
          <form className="chat-form composer" onSubmit={sendChat}>
            <input className="text-input" value={chat} onChange={(e) => setChat(e.target.value)} {...chatInputProps}
              onCompositionStart={ime.onCompositionStart} onCompositionEnd={ime.onCompositionEnd} onKeyDown={ime.onKeyDown}
              placeholder="聊天…" aria-label="聊天訊息" maxLength={200} />
            {chat.length >= 160 && <span className="char-count" aria-live="polite">{chat.length}/200</span>}
            <button type="submit" className="btn" disabled={!chat.trim()}>送出</button>
          </form>
        )}
      </MiniShell>
      {showManual && <LazyDocOverlay title="誰是臥底說明" load={() => import('../content/undercover-manual.md?raw')} onClose={() => setShowManual(false)} />}
    </>
  );
}
