// V3 第 20/21 項：主持人加入 AI 陪玩的選擇面板。
// 只列出角色顯示名（不含任何 prompt）；實際行動全部由伺服端代為執行。
import { useState } from 'react';
import { typedSocket } from '../socket.js';
import type { PublicState } from '../../shared/types.js';

interface Props {
  state: PublicState;
  readOnly: boolean;
}

export default function AiPanel({ state, readOnly }: Props) {
  const roster = state.aiRoster ?? [];
  const [picked, setPicked] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  const frozen = state.phase !== 'WAITING';
  const disabled = readOnly || frozen || busy;
  const aiSeats = state.seats.filter((s) => s.isAi === true).length;
  const seated = state.seats.filter((s) => s.playerId !== null).length;

  const toggle = (id: string) => {
    setPicked((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const fill = (ids: string[] | undefined) => {
    setBusy(true);
    setMsg(null);
    typedSocket.emit('fill_ai', ids ? { personaIds: ids } : {}, (ack) => {
      setBusy(false);
      if (ack?.ok) {
        setMsg('已加入 AI 陪玩');
        setPicked([]);
      } else {
        setMsg(ack?.error?.message ?? '加入失敗');
      }
    });
  };

  const clear = () => {
    setBusy(true);
    setMsg(null);
    typedSocket.emit('clear_ai', (ack) => {
      setBusy(false);
      setMsg(ack?.ok ? '已移除全部 AI' : ack?.error?.message ?? '移除失敗');
    });
  };

  return (
    <section className="panel ai-panel">
      <header className="panel-head">
        <h2>AI 陪玩</h2>
        <span className="panel-sub">
          目前 {aiSeats} 位 AI・座位 {seated}/10
        </span>
      </header>

      {readOnly ? (
        <p className="mini-desc">只有主持人可以加入或移除 AI。AI 會自己抽角色、發言與投票。</p>
      ) : (
        <>
          <p className="mini-desc">
            找不滿人時可以補 AI，最多把座位補到 10 人。AI 與真人一起抽角色，發言時只依公開對話與自己的角色判斷。
          </p>
          <div className="ai-roster">
            {roster.map((p) => {
              const on = picked.includes(p.id);
              return (
                <button
                  key={p.id}
                  type="button"
                  className={on ? 'ai-chip ai-chip-on' : 'ai-chip'}
                  aria-pressed={on}
                  onClick={() => toggle(p.id)}
                  disabled={disabled}
                  title={p.work}
                >
                  {p.displayName}
                </button>
              );
            })}
          </div>
          <div className="action-row">
            <button
              type="button"
              className="btn btn-small btn-primary"
              disabled={disabled || picked.length === 0}
              onClick={() => fill(picked)}
            >
              加入選取的 {picked.length} 位
            </button>
            <button type="button" className="btn btn-small" disabled={disabled} onClick={() => fill(undefined)}>
              自動補滿到 10 人
            </button>
            <button type="button" className="btn btn-small btn-ghost" disabled={disabled || aiSeats === 0} onClick={clear}>
              移除全部 AI
            </button>
          </div>
          {frozen && <p className="mini-desc">遊戲進行中不能調整 AI。</p>}
          {msg && <p className="hint-ok">{msg}</p>}
        </>
      )}
    </section>
  );
}
