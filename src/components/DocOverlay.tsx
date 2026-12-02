// 說明書／版權聲明共用的全螢幕閱讀面板：可捲動、可按背景或 ESC 關閉。
import { useEffect } from 'react';
import Markdown from './Markdown.js';

interface Props {
  title: string;
  markdown: string;
  onClose: () => void;
}

export default function DocOverlay({ title, markdown, onClose }: Props) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', onKey);
      document.body.style.overflow = prev;
    };
  }, [onClose]);

  return (
    <div className="doc-overlay" role="dialog" aria-modal="true" aria-label={title}>
      <div className="doc-backdrop" onClick={onClose} aria-hidden="true" />
      <section className="doc-panel">
        <header className="doc-head">
          <h2 className="doc-title">{title}</h2>
          <button type="button" className="btn btn-small btn-ghost" onClick={onClose}>關閉</button>
        </header>
        <div className="doc-body">
          <Markdown source={markdown} />
        </div>
      </section>
    </div>
  );
}
