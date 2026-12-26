// V10 BGM 控制：最上面喇叭圖示（自繪）點開小面板，靜音切換＋0~100 音量滑桿＋百分比。
// 滑到 0 等同靜音；取消靜音恢復先前音量。音量與靜音都存 localStorage。
import { useEffect, useRef, useState } from 'react';
import { useMuted } from '../audio.js';
import { getBgmVolume, setBgmVolume, subscribeBgmVolume } from '../bgm.js';
import { IconSpeaker } from './Icons.js';

const PREV_KEY = 'wolfgame.bgmVolume.prev';

// V14：label 區分層級——遊戲室是「網站 BGM」，狼人殺內是「狼人殺 BGM」。
export default function BgmControl({ label = 'BGM' }: { label?: string }) {
  const [muted, setMuted] = useMuted();
  const [volume, setVolume] = useState<number>(() => getBgmVolume());
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  const toggleRef = useRef<HTMLButtonElement>(null);
  const slideStartRef = useRef<number | null>(null);

  useEffect(() => subscribeBgmVolume(setVolume), []);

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
  }, [open]);

  const percent = Math.round(volume * 100);
  const silent = muted || volume <= 0;

  const rememberPrev = (v: number) => {
    if (v > 0) {
      try { window.localStorage.setItem(PREV_KEY, String(v)); } catch { /* ignore */ }
    }
  };

  const onSlide = (next: number) => {
    // V53：只在滑到 0 時記「開始滑之前」的音量。舊版每次 onChange 都記當下值，
    // 從 80% 拖到 0 會被中途的 1% 覆寫，取消靜音只恢復 1%。
    if (next <= 0 && slideStartRef.current !== null) rememberPrev(slideStartRef.current);
    setBgmVolume(next);
    if (next <= 0) setMuted(true);
    else if (muted) setMuted(false);
  };

  const toggleMute = () => {
    if (silent) {
      // 取消靜音：音量為 0 時恢復先前音量（沒有紀錄就 50%）。
      if (volume <= 0) {
        let prev = 0.5;
        try {
          const n = Number(window.localStorage.getItem(PREV_KEY));
          if (Number.isFinite(n) && n > 0) prev = Math.min(1, n);
        } catch { /* ignore */ }
        setBgmVolume(prev);
      }
      setMuted(false);
    } else {
      rememberPrev(volume);
      setMuted(true);
    }
  };

  return (
    <div className="bgm-control" ref={wrapRef}>
      <button
        type="button"
        ref={toggleRef}
        className="icon-btn mute-btn"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={silent ? `${label} 目前靜音，點擊調整音量` : `${label} 音量 ${percent}%，點擊調整`}
        title={`${label} 音量`}
        onClick={() => setOpen((v) => !v)}
      >
        <IconSpeaker size={20} on={!silent} />
      </button>
      {open && (
        <div className="bgm-panel" role="dialog" aria-label={`${label} 音量調整`}>
          <div className="bgm-panel-head">
            <span className="bgm-panel-title">{label} 音量</span>
            <span className="bgm-percent">{silent ? '靜音' : `${percent}%`}</span>
          </div>
          <div className="bgm-panel-row">
            <button
              type="button"
              className="icon-btn bgm-mute-toggle"
              aria-pressed={silent}
              aria-label={silent ? '取消靜音' : '靜音'}
              title={silent ? '取消靜音' : '靜音'}
              onClick={toggleMute}
            >
              <IconSpeaker size={18} on={!silent} />
            </button>
            <input
              type="range"
              className="bgm-slider"
              min={0}
              max={100}
              step={1}
              value={percent}
              aria-label={`${label} 音量百分比`}
              aria-valuetext={silent ? '靜音' : `${percent}%`}
              style={{
                // EK：已填比例上色，滑桿位置不用讀數字也看得懂；靜音時整條不填。
                background: `linear-gradient(to right, var(--primary) 0 ${silent ? 0 : percent}%, var(--panel-2) ${silent ? 0 : percent}% 100%) center / 100% 12px no-repeat`,
              }}
              onPointerDown={() => { slideStartRef.current = volume; }}
              onFocus={() => { slideStartRef.current = volume; }}
              onChange={(e) => onSlide(Number(e.target.value) / 100)}
            />
          </div>
        </div>
      )}
    </div>
  );
}
