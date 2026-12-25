import { useEffect, useRef, useState } from 'react';
import { THEMES, applyTheme, isChristmasSeason, storedThemeId, themeById, type ThemeMode } from '../theme.js';
import { IconPalette, IconCheck } from './Icons.js';

// V9 主題選擇：放在畫面最上面 BGM 按鈕旁；面板分深色模式 / 淺色模式兩區塊，
// 每個主題一張實色色票卡，點選即套用全站並記住選擇。
const SECTIONS: { mode: ThemeMode; title: string }[] = [
  { mode: 'dark', title: '深色模式' },
  { mode: 'light', title: '淺色模式' },
];

export default function ThemePicker() {
  const [themeId, setThemeId] = useState<string>(() => storedThemeId());
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  const toggleRef = useRef<HTMLButtonElement>(null);

  // 掛載時把記住的主題套上（main.tsx 已先套一次避免閃爍，這裡確保一致）。
  useEffect(() => {
    applyTheme(themeId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { setOpen(false); toggleRef.current?.focus(); }
    };
    const onPointer = (e: PointerEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('keydown', onKey);
    document.addEventListener('pointerdown', onPointer);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('pointerdown', onPointer);
    };
  }, [open ]);

  const pick = (id: string) => {
    setThemeId(applyTheme(id).id);
    setOpen(false);
  };

  const current = themeById(themeId);

  // V42 聖誕限定：強制主題、不能選，選擇 UI 整個隱藏（舊選擇保留在 localStorage）。
  if (isChristmasSeason()) return null;

  return (
    <div className="theme-picker" ref={wrapRef}>
      <button
        type="button"
        ref={toggleRef}
        className="theme-btn"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={`選擇主題，目前是${current.name}`}
        title="選擇主題"
        onClick={() => setOpen((v) => !v)}
      >
        <IconPalette size={19} /> 主題
      </button>
      {open && (
        <div className="theme-panel" role="dialog" aria-label="選擇主題">
          {SECTIONS.map((section) => (
            <section key={section.mode} className="theme-section" aria-label={section.title}>
              <h2 className="theme-section-title">{section.title}</h2>
              <div className="theme-grid">
                {THEMES.filter((t) => t.mode === section.mode).map((t) => {
                  const selected = t.id === themeId;
                  return (
                    <button
                      key={t.id}
                      type="button"
                      className={selected ? 'theme-card is-selected' : 'theme-card'}
                      aria-pressed={selected}
                      aria-label={`${section.title}主題：${t.name}${selected ? '（目前使用）' : ''}`}
                      onClick={() => pick(t.id)}
                    >
                      <span className="theme-swatches" aria-hidden="true">
                        {t.swatches.map((c) => (
                          <span key={c} className="theme-swatch" style={{ background: c }} />
                        ))}
                      </span>
                      <span className="theme-card-name">
                        {t.name}
                        {selected && <span className="theme-check" aria-hidden="true"> <IconCheck size={14} /></span>}
                      </span>
                    </button>
                  );
                })}
              </div>
            </section>
          ))}
        </div>
      )}
    </div>
  );
}
