// 說明書／版權聲明共用的全螢幕閱讀面板：可捲動、可按背景或 ESC 關閉。
import { useEffect, useRef } from 'react';
import Markdown from './Markdown.js';
import { useDialogFocus } from '../useDialogFocus.js';

interface Props {
  title: string;
  markdown: string;
  onClose: () => void;
}

export default function DocOverlay({ title, markdown, onClose }: Props) {
  const overlayRef = useRef<HTMLDivElement>(null);
  // aria-modal 對話框：焦點移入、Tab 困住、Esc 關閉、關閉還原焦點。
  useDialogFocus(overlayRef, onClose);
  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prev;
    };
  }, []);

  return (
    <div className="doc-overlay" role="dialog" aria-modal="true" aria-label={title} ref={overlayRef}>
      <div className="doc-backdrop" onClick={onClose} aria-hidden="true" />
      <section className="doc-panel">
        <header className="doc-head">
          <h2 className="doc-title">{title}</h2>
          <button type="button" className="btn btn-small btn-ghost" onClick={onClose}>關閉</button>
        </header>
        <div className="doc-body" tabIndex={0} role="region" aria-label={`${title}內容，可捲動閱讀`}>
          <Markdown source={markdown} />
        </div>
      </section>
    </div>
  );
}
