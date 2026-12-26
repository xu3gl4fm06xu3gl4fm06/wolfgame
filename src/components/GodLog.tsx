import { useEffect, useRef } from 'react';
import type { PublicState } from '../../shared/types.js';
import { CHANNEL_LABELS, PHASE_LABELS, formatClock } from '../labels.js';
import { cls } from '../helpers.js';

interface Props {
  state: PublicState;
}

// 上帝公告板：只顯示 system_log（伺服端已降噪），與玩家發言完全分離。
// state.history 是流程文字，依契約 2.3 不再顯示，避免與發言混在一起。
export default function GodLog({ state }: Props) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const announcements = state.messages.filter((m) => m.channel === 'system_log');

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const raf = window.requestAnimationFrame(() => { el.scrollTop = el.scrollHeight; });
    return () => window.cancelAnimationFrame(raf);
  }, [announcements]);

  return (
    <section className="announcement-board panel">
      <header className="panel-head">
        <h2>上帝公告</h2>
        <span className="panel-sub">第 {state.round} 輪・{PHASE_LABELS[state.phase]}</span>
      </header>
      <div className="announcement-body" ref={scrollRef}>
        {announcements.length === 0 && (
          <p className="log-empty">尚無公告，等待遊戲開始。</p>
        )}
        {announcements.map((m, i) => (
          <div className={cls('log-row', 'log-system_log')} key={m.id ?? `${m.ts}-${m.senderId ?? 'sys'}-${i}`}>
            <span className="log-time">{formatClock(m.ts)}</span>
            <span className="log-tag">[{CHANNEL_LABELS[m.channel]}]</span>
            <span className="log-text">{m.text}</span>
          </div>
        ))}
      </div>
    </section>
  );
}
