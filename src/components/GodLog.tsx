import { useEffect, useRef } from 'react';
import type { PublicState } from '../../shared/types.js';
import { CHANNEL_LABELS, PHASE_LABELS, formatClock } from '../labels.js';
import { cls } from '../helpers.js';

interface Props {
  state: PublicState;
}

// 中央上帝日誌：state_update.messages 為唯一真值來源，依 channel 樣式區分，並帶 history。
export default function GodLog({ state }: Props) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const messages = state.messages;

  useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages.length, state.history.length]);

  return (
    <section className="god-log panel">
      <header className="panel-head">
        <h2>上帝日誌</h2>
        <span className="panel-sub">第 {state.round} 輪・{PHASE_LABELS[state.phase]}</span>
      </header>
      <div className="god-log-body" ref={scrollRef}>
        {state.history.length === 0 && messages.length === 0 && (
          <p className="log-empty">尚無訊息，等待遊戲開始。</p>
        )}
        {state.history.map((h, i) => (
          <div className="log-row log-history" key={`h-${h.ts}-${i}`}>
            <span className="log-time">{formatClock(h.ts)}</span>
            <span className="log-tag">[{PHASE_LABELS[h.phase]}]</span>
            <span className="log-text">{h.text}</span>
          </div>
        ))}
        {messages.map((m, i) => (
          <div className={cls('log-row', `log-${m.channel}`)} key={`${m.ts}-${m.channel}-${m.senderId ?? 'sys'}-${i}`}>
            <span className="log-time">{formatClock(m.ts)}</span>
            <span className="log-tag">[{CHANNEL_LABELS[m.channel]}]</span>
            <span className="log-nick">{m.nickname ?? '上帝'}</span>
            <span className="log-text">{m.text}</span>
          </div>
        ))}
      </div>
    </section>
  );
}
