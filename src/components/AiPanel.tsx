// V3 第 20/21 項：主持人加入 AI 陪玩的選擇面板。
// 只列出角色顯示名（不含任何 prompt）；實際行動全部由伺服端代為執行。
import { useEffect, useRef, useState } from 'react';
import { typedSocket } from '../socket.js';
import { emitWithAck } from '../ackUx.js';
import type { PublicState } from '../../shared/types.js';
import { MAX_PLAYERS, SMALL_MAX_PLAYERS } from '../../shared/constants.js';

interface Props {
  state: PublicState;
  readOnly: boolean;
}

export default function AiPanel({ state, readOnly }: Props) {
  const roster = state.aiRoster ?? [];
  const [picked, setPicked] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const busyTimer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(busyTimer.current), []);

  const frozen = state.phase !== 'WAITING';
  const disabled = readOnly || frozen || busy;
  const aiSeats = state.seats.filter((s) => s.isAi === true).length;
  const seated = state.seats.filter((s) => s.playerId !== null).length;
  const small = state.configDraft.mode === 'small';
  const seatCap = small ? SMALL_MAX_PLAYERS : MAX_PLAYERS;
  const emptySeats = Math.max(0, seatCap - seated);
  const seatedPersonaIds = new Set(
    state.seats.filter((s) => s.isAi && s.playerId?.startsWith('ai:')).map((s) => (s.playerId as string).slice(3)),
  );
  const pickedValid = picked.filter((id) => roster.some((r) => r.id === id) && !seatedPersonaIds.has(id));

  const toggle = (id: string) => {
    setPicked((prev) => {
      if (prev.includes(id)) return prev.filter((x) => x !== id);
      if (prev.length >= emptySeats) return prev; // 超過空位選了也不會加入，先擋下
      return [...prev, id];
    });
  };

  const startBusy = () => {
    setBusy(true);
    setMsg(null);
    window.clearTimeout(busyTimer.current);
    // ack 遺失（斷線）時不要讓按鈕永久 disabled，主持人至少能重試。
    busyTimer.current = window.setTimeout(() => {
      setBusy(false);
      setMsg({ ok: false, text: '伺服器沒有回應，請確認連線後再試一次。' });
    }, 8000);
  };
  const stopBusy = () => {
    window.clearTimeout(busyTimer.current);
    setBusy(false);
  };

  const fill = (ids: string[] | undefined) => {
    startBusy();
    emitWithAck(typedSocket, 'fill_ai', ids ? { personaIds: ids } : {}, (ack: { ok: boolean; error?: { message: string } } | undefined) => {
      stopBusy();
      if (ack?.ok) {
        setMsg({ ok: true, text: '已加入 AI 陪玩' });
        setPicked([]);
      } else {
        setMsg({ ok: false, text: ack?.error?.message ?? '加入失敗' });
      }
    }, (m: string) => { stopBusy(); setMsg({ ok: false, text: m }); });
  };

  const clear = () => {
    if (!window.confirm(`確定移除全部 ${aiSeats} 位 AI？真人座位不受影響。`)) return;
    startBusy();
    emitWithAck(typedSocket, 'clear_ai', (ack: { ok: boolean; error?: { message: string } } | undefined) => {
      stopBusy();
      setMsg(ack?.ok
        ? { ok: true, text: '已移除全部 AI' }
        : { ok: false, text: ack?.error?.message ?? '移除失敗' });
    }, (m: string) => { stopBusy(); setMsg({ ok: false, text: m }); });
  };

  return (
    <section className="panel ai-panel">
      <header className="panel-head">
        <h2>AI 陪玩</h2>
        <span className="panel-sub">
          目前 {aiSeats} 位 AI・座位 {seated}/{seatCap}
        </span>
      </header>

      {readOnly ? (
        <p className="mini-desc">只有主持人可以加入或移除 AI。AI 會自己抽角色、發言與投票。</p>
      ) : (
        <>
          <p className="mini-desc">
            找不滿人時可以補 AI，{small ? `輕量模式最多補到 ${SMALL_MAX_PLAYERS} 人` : `最多把座位補到 ${MAX_PLAYERS} 人`}（目前還可加入 {emptySeats} 位）。
            AI 與真人一起抽角色，發言時只依公開對話與自己的角色判斷。
          </p>
          <div className="ai-roster">
            {roster.map((p) => {
              const on = picked.includes(p.id);
              const alreadyIn = seatedPersonaIds.has(p.id);
              const full = !on && pickedValid.length >= emptySeats;
              return (
                <button
                  key={p.id}
                  type="button"
                  className={on ? 'ai-chip ai-chip-on' : 'ai-chip'}
                  aria-pressed={on}
                  onClick={() => toggle(p.id)}
                  disabled={disabled || alreadyIn || full}
                  title={alreadyIn ? '已在座位上' : full ? '空位已選滿' : p.work}
                >
                  {p.displayName}{alreadyIn ? '（已加入）' : ''}
                </button>
              );
            })}
          </div>
          <div className="action-row">
            <button
              type="button"
              className="btn btn-small btn-primary"
              disabled={disabled || pickedValid.length === 0}
              onClick={() => fill(pickedValid)}
            >
              加入選取的 {pickedValid.length} 位
            </button>
            <button type="button" className="btn btn-small" disabled={disabled || emptySeats === 0} onClick={() => fill(undefined)}>
              自動補滿到 {seatCap} 人
            </button>
            <button type="button" className="btn btn-small btn-ghost" disabled={disabled || aiSeats === 0} onClick={clear}>
              移除全部 AI
            </button>
          </div>
          {frozen && <p className="mini-desc">遊戲進行中不能調整 AI。</p>}
          {!frozen && emptySeats === 0 && <p className="mini-desc">座位已滿（{seated}/{seatCap}），無法再加入 AI。</p>}
          {msg && <p className={msg.ok ? 'hint-ok' : 'hint-bad'} aria-live="polite">{msg.text}</p>}
        </>
      )}
    </section>
  );
}
