// BGM 分層：新增曲目只加在遊戲選擇界面（遊戲室），狼人殺原本兩首不動。
//   - hub       ：遊戲室新增網站 BGM《Carefree》Kevin MacLeod，CC BY 4.0。
//   - wolfLobby ：狼人殺大廳原本第 2 首（bgm-party-lobby.mp3），音量基準照舊。
//   - wolfGame  ：狼人殺對局原本第 1 首（bgm-main.mp3），音量基準照舊。
// 曲名／作者／來源／授權見 src/content/copyright.md。
// 登入頁不播；回到輸入密碼畫面立即停止；音量滑桿與靜音共用同一設定。
import { subscribeMuted, getMuted } from './audio.js';
import { isChristmasSeason } from './theme.js';

export type BgmScene = 'none' | 'hub' | 'wolfLobby' | 'wolfGame';
type TrackKey = Exclude<BgmScene, 'none'>;

interface TrackDef {
  url: string;
  volume: number;
}

const CLASSIC_TRACKS: Record<TrackKey, TrackDef> = {
  hub: { url: '/audio/bgm-hub.mp3', volume: 0.42 },
  wolfLobby: { url: '/audio/bgm-party-lobby.mp3', volume: 0.48 },
  wolfGame: { url: '/audio/bgm-main.mp3', volume: 0.52 },
};

// V42 聖誕限定 BGM（Kevin MacLeod, CC BY 4.0；曲名/授權見 copyright.md）。
// 舊曲目與音檔全部保留，季節結束改回 SEASONAL_THEME=null 即恢復原本三首。
const CHRISTMAS_TRACKS: Record<TrackKey, TrackDef> = {
  hub: { url: '/audio/bgm-hub-xmas.mp3', volume: 0.42 },
  wolfLobby: { url: '/audio/bgm-party-lobby-xmas.mp3', volume: 0.48 },
  wolfGame: { url: '/audio/bgm-main-xmas.mp3', volume: 0.52 },
};

const TRACKS: Record<TrackKey, TrackDef> = isChristmasSeason() ? CHRISTMAS_TRACKS : CLASSIC_TRACKS;

const FADE_OUT_MS = 420;
const FADE_IN_MS = 700;
const FADE_STEP_MS = 40;

let scene: BgmScene = 'none';
// V4：分頁切到背景／最小化時暫停 BGM，回到前景自動恢復。
let pageHidden = false;
let current: HTMLAudioElement | null = null;
let currentKey: TrackKey | null = null;
let fadeTimer: ReturnType<typeof setInterval> | null = null;
let unsub: (() => void) | null = null;
let autoplayBlocked = false;
let transitionId = 0;

// V10 BGM 音量：0~1，使用者滑桿調整，localStorage 記住；實際音量 = 曲目基準 × 使用者音量。
const VOLUME_KEY = 'wolfgame.bgmVolume.v1';
const volumeListeners = new Set<(v: number) => void>();
let userVolume: number | null = null;

export function getBgmVolume(): number {
  if (userVolume !== null) return userVolume;
  try {
    const raw = window.localStorage.getItem(VOLUME_KEY);
    const n = raw === null ? NaN : Number(raw);
    userVolume = Number.isFinite(n) ? Math.max(0, Math.min(1, n)) : 1;
  } catch {
    userVolume = 1;
  }
  return userVolume;
}

export function setBgmVolume(next: number): void {
  userVolume = Math.max(0, Math.min(1, next));
  try {
    window.localStorage.setItem(VOLUME_KEY, String(userVolume));
  } catch { /* 僅保留記憶體狀態 */ }
  for (const fn of volumeListeners) fn(userVolume);
  // 即時套用到正在播放的曲目，不等場景切換。
  if (current && currentKey && !current.paused) {
    clearFade();
    current.volume = TRACKS[currentKey].volume * userVolume;
  }
  apply();
}

export function subscribeBgmVolume(fn: (v: number) => void): () => void {
  volumeListeners.add(fn);
  return () => { volumeListeners.delete(fn); };
}

function clearFade(): void {
  if (fadeTimer !== null) {
    clearInterval(fadeTimer);
    fadeTimer = null;
  }
}

/** 釋放已不用的音檔元素：清 src 並 load()，中止瀏覽器繼續下載整首舊曲。 */
function releaseEl(a: HTMLAudioElement): void {
  a.pause();
  a.removeAttribute('src');
  try { a.load(); } catch { /* 已釋放即可 */ }
}

function ensureEl(key: TrackKey): HTMLAudioElement | null {
  if (typeof window === 'undefined') return null;
  if (current && currentKey === key) return current;
  if (current) releaseEl(current);
  try {
    const a = new Audio(TRACKS[key].url);
    a.loop = true;
    a.preload = 'auto';
    a.volume = 0;
    current = a;
    currentKey = key;
  } catch {
    return null;
  }
  return current;
}

function fade(from: number, to: number, ms: number, onDone?: () => void, el: HTMLAudioElement | null = current): void {
  clearFade();
  const a = el;
  if (!a) { onDone?.(); return; }
  const steps = Math.max(1, Math.round(ms / FADE_STEP_MS));
  let i = 0;
  fadeTimer = setInterval(() => {
    i += 1;
    const t = Math.min(1, i / steps);
    a.volume = Math.max(0, Math.min(1, from + (to - from) * t));
    if (t >= 1) {
      clearFade();
      onDone?.();
    }
  }, FADE_STEP_MS);
}

/** 靜音時停止播放；取消靜音且場景需要時恢復。 */
function apply(): void {
  if (typeof window === 'undefined') return;
  const muted = getMuted();
  if (scene === 'none' || muted || pageHidden || getBgmVolume() <= 0) {
    const el = current;
    if (el && !el.paused) {
      fade(el.volume, 0, FADE_OUT_MS, () => { el.pause(); }, el);
    }
    return;
  }
  const key = scene;
  const a = ensureEl(key);
  if (!a) return;
  const target = TRACKS[key].volume * getBgmVolume();
  if (a.paused) {
    a.volume = 0;
    void a.play().then(() => {
      autoplayBlocked = false;
      fade(a.volume, target, FADE_IN_MS);
    }).catch(() => {
      // 瀏覽器 autoplay 限制：掛一次性使用者手勢監聽，第一次點擊／按鍵就自動重播。
      autoplayBlocked = true;
      bindUnlock();
    });
  } else if (Math.abs(a.volume - target) > 0.01) {
    fade(a.volume, target, FADE_IN_MS);
  }
}

let unlockBound = false;

/** autoplay 被瀏覽器擋下時，等第一次使用者手勢再重試播放（只綁一次）。 */
function bindUnlock(): void {
  if (unlockBound || typeof window === 'undefined') return;
  unlockBound = true;
  const retry = () => {
    unlockBound = false;
    if (autoplayBlocked) apply();
  };
  window.addEventListener('pointerdown', retry, { once: true, passive: true });
  window.addEventListener('keydown', retry, { once: true });
}

function bindMute(): void {
  if (unsub) return;
  unsub = subscribeMuted(() => apply());
}

/** V4：切到背景就暫停，回前景再恢復（不影響目前場景設定）。 */
function bindVisibility(): void {
  if (typeof document === 'undefined' || visibilityBound) return;
  visibilityBound = true;
  document.addEventListener('visibilitychange', () => {
    pageHidden = document.hidden;
    apply();
  });
}
let visibilityBound = false;

/** 切換 BGM 場景（已登入時由 App 依模式與相位呼叫）。 */
export function setBgmScene(next: BgmScene): void {
  bindMute();
  bindVisibility();
  if (next === scene) {
    // 同一場景：若曾因 autoplay 被擋，補一次播放嘗試（例如登入後第一次點擊）。
    if (next !== 'none' && autoplayBlocked) apply();
    return;
  }
  // 換曲：先把舊曲淡出並暫停，再開始新曲（避免兩首同時響）。
  // transitionId 防止快速切換場景時，舊淡出回呼把已切換的新場景又啟動一次。
  transitionId += 1;
  const id = transitionId;
  scene = next;
  if (current && !current.paused && currentKey !== (next === 'none' ? null : next)) {
    const old = current;
    fade(old.volume, 0, FADE_OUT_MS, () => {
      releaseEl(old);
      if (current === old) { current = null; currentKey = null; }
      if (id !== transitionId) return;
      apply();
    }, old);
    return;
  }
  apply();
}

/** 回到輸入密碼畫面（尚未登入／關房／被踢／離開）時呼叫：停止 BGM。 */
export function stopBgm(): void {
  setBgmScene('none');
}

/** 僅供測試／診斷：目前場景。 */
export function currentBgmScene(): BgmScene {
  return scene;
}

/** 僅供測試／診斷：是否因瀏覽器限制而未能播放。 */
export function bgmAutoplayBlocked(): boolean {
  return autoplayBlocked;
}
