// BGM 分層：新增曲目只加在遊戲選擇界面（遊戲室），狼人殺原本兩首不動。
//   - hub       ：遊戲室新增網站 BGM《Carefree》Kevin MacLeod，CC BY 4.0。
//   - wolfLobby ：狼人殺大廳原本第 2 首（bgm-party-lobby.mp3），音量基準照舊。
//   - wolfGame  ：狼人殺對局原本第 1 首（bgm-main.mp3），音量基準照舊。
// 曲名／作者／來源／授權見 src/content/copyright.md。
// 登入頁不播；回到輸入密碼畫面立即停止；音量滑桿與靜音共用同一設定。
import { subscribeMuted, getMuted, setMuted } from './audio.js';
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
// V53 音量基準依 loudnorm 實測響度（LUFS）對齊原本三首的場景音量，季節切換不跳音量：
//   hub 原 -20.65 LUFS×0.42、聖誕 -16.07 → 0.25；wolfLobby 原 -9.03×0.48、聖誕 -20.13 → 0.83；
//   wolfGame 原 -14.44×0.52、聖誕 -14.94 → 0.29。曲目本身不換。
const CHRISTMAS_TRACKS: Record<TrackKey, TrackDef> = {
  hub: { url: '/audio/bgm-hub-xmas.mp3', volume: 0.25 },
  wolfLobby: { url: '/audio/bgm-party-lobby-xmas.mp3', volume: 0.83 },
  wolfGame: { url: '/audio/bgm-main-xmas.mp3', volume: 0.29 },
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
// EK 跨分頁單一播放：同站開兩個分頁，兩首 BGM 會疊在一起響（還不同步）。
// 用 Web Locks 選一個分頁播，其他分頁排隊等它關閉/靜音/切背景後接手；
// 不支援 Web Locks 的瀏覽器維持舊行為（leaderHeld 預設 true）。
let leaderHeld = typeof navigator === 'undefined' || !('locks' in navigator);
let leaderRelease: (() => void) | null = null;
let leaderAbort: AbortController | null = null;
// EK 載入失敗重試：音檔 404/網路斷掉時 element 進 error 就永遠啞掉，舊版沒有任何恢復。
let loadRetries = 0;
let retryTimer: ReturnType<typeof setTimeout> | null = null;
const MAX_LOAD_RETRIES = 3;

// V10 BGM 音量：0~1，使用者滑桿調整，localStorage 記住；實際音量 = 曲目基準 × 使用者音量。
const VOLUME_KEY = 'wolfgame.bgmVolume.v1';
const volumeListeners = new Set<(v: number) => void>();
let userVolume: number | null = null;

export function getBgmVolume(): number {
  if (userVolume !== null) return userVolume;
  try {
    const raw = window.localStorage.getItem(VOLUME_KEY);
    const n = raw === null || raw.trim() === '' ? NaN : Number(raw);
    userVolume = Number.isFinite(n) ? Math.max(0, Math.min(1, n)) : 1;
  } catch {
    userVolume = 1;
  }
  return userVolume;
}

export function setBgmVolume(next: number): void {
  if (!Number.isFinite(next)) return; // NaN 寫進 element.volume 會丟 TypeError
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

let volumeStorageBound = false;
function bindVolumeStorageSync(): void {
  if (volumeStorageBound || typeof window === 'undefined') return;
  volumeStorageBound = true;
  window.addEventListener('storage', (e) => {
    if (e.key !== VOLUME_KEY || e.newValue === null) return;
    const n = Number(e.newValue);
    if (!Number.isFinite(n)) return;
    const next = Math.max(0, Math.min(1, n));
    if (userVolume === next) return; // 同值不重套，避免分頁間互相觸發
    userVolume = next;
    for (const fn of volumeListeners) fn(next);
    if (current && currentKey && !current.paused) {
      clearFade();
      current.volume = TRACKS[currentKey].volume * next;
    }
    apply();
  });
}

export function subscribeBgmVolume(fn: (v: number) => void): () => void {
  bindVolumeStorageSync();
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
    // EK：省流量模式/慢速網路不預載整首 2~4MB，play() 時串流即可。
    const conn = (navigator as Navigator & { connection?: { saveData?: boolean; effectiveType?: string } }).connection;
    a.preload = conn?.saveData || conn?.effectiveType === '2g' || conn?.effectiveType === 'slow-2g' ? 'metadata' : 'auto';
    a.volume = 0;
    loadRetries = 0;
    a.addEventListener('playing', () => { loadRetries = 0; });
    a.addEventListener('error', () => {
      if (current !== a || loadRetries >= MAX_LOAD_RETRIES) return;
      loadRetries += 1;
      const wait = 1000 * 2 ** (loadRetries - 1); // 1s/2s/4s 退避，不打爆伺服器
      if (retryTimer !== null) clearTimeout(retryTimer);
      retryTimer = setTimeout(() => {
        retryTimer = null;
        if (current !== a) return;
        try { a.load(); } catch { /* 下一輪 error 會再排 */ }
        apply();
      }, wait);
    });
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

function wantPlay(): boolean {
  return scene !== 'none' && !getMuted() && !pageHidden && getBgmVolume() > 0;
}

/** EK：釋放跨分頁播放權（靜音/切背景/離開場景時），讓其他分頁能接手播。 */
function releaseLeader(): void {
  leaderAbort?.abort();
  leaderAbort = null;
  if (leaderRelease) {
    const release = leaderRelease;
    leaderRelease = null;
    leaderHeld = false;
    release();
  }
}

/** EK：申請跨分頁播放權；拿到之前先不播，拿到後 apply() 補播。 */
function acquireLeader(): void {
  if (leaderHeld || leaderAbort || typeof navigator === 'undefined' || !('locks' in navigator)) return;
  const abort = new AbortController();
  leaderAbort = abort;
  void navigator.locks.request('wolfgame-bgm-playback', { signal: abort.signal }, async () => {
    leaderAbort = null;
    if (!wantPlay()) return; // 排隊期間已靜音/離開：立刻放掉，不佔著
    leaderHeld = true;
    apply(); // 拿到播放權才真的開始播（排隊期間 apply 都在這裡被擋下）
    await new Promise<void>((resolve) => { leaderRelease = resolve; });
  }).catch(() => {
    // AbortError（主動放棄排隊）或不支援：清掉標記，下次 apply 再申請。
    if (leaderAbort === abort) leaderAbort = null;
  });
}

/** EK：鎖屏/通知欄顯示曲目歸屬，暫停鍵等同靜音、播放鍵取消靜音（與面板同一狀態）。 */
function syncMediaSession(key: TrackKey): void {
  try {
    if (!('mediaSession' in navigator)) return;
    const titles: Record<TrackKey, string> = {
      hub: '遊戲室 BGM', wolfLobby: '狼人殺大廳 BGM', wolfGame: '狼人殺對局 BGM',
    };
    navigator.mediaSession.metadata = new MediaMetadata({ title: titles[key], artist: '遊戲室' });
    navigator.mediaSession.setActionHandler('pause', () => { setMuted(true); });
    navigator.mediaSession.setActionHandler('play', () => { setMuted(false); });
  } catch { /* 不支援就略過，不影響播放 */ }
}

/** 靜音時停止播放；取消靜音且場景需要時恢復。 */
function apply(): void {
  if (typeof window === 'undefined') return;
  const muted = getMuted();
  if (scene === 'none' || muted || pageHidden || getBgmVolume() <= 0) {
    releaseLeader();
    const el = current;
    if (el && !el.paused) {
      fade(el.volume, 0, FADE_OUT_MS, () => { el.pause(); }, el);
    }
    return;
  }
  if (!leaderHeld) {
    acquireLeader();
    return; // 等其他分頁放掉播放權，拿到後 acquireLeader 會再呼叫 apply
  }
  const key = scene;
  const a = ensureEl(key);
  if (!a) return;
  const target = TRACKS[key].volume * getBgmVolume();
  if (a.paused) {
    a.volume = 0;
    void a.play().then(() => {
      autoplayBlocked = false;
      // V53 競態防護：play() pending 期間 el.paused 仍為 true，靜音／登出／切背景的
      // apply() 停不到它；resolve 後必須複查當下狀態，否則會在靜音或登入頁突然響起。
      if (current !== a || scene !== key || getMuted() || pageHidden || getBgmVolume() <= 0) {
        a.pause();
        a.volume = 0;
        return;
      }
      syncMediaSession(key);
      fade(a.volume, TRACKS[key].volume * getBgmVolume(), FADE_IN_MS);
    }).catch((err: unknown) => {
      if (current !== a) return; // 已被新場景取代／釋放，不是 autoplay 問題
      // 只有 NotAllowedError 才是 autoplay 限制：掛一次性手勢監聽，第一次點擊／按鍵重播。
      // AbortError（被 pause 打斷）／NotSupportedError（音檔載入失敗）不要誤標成 autoplay，
      // 否則每次點擊都會重試一個壞掉的元素。
      if (err instanceof DOMException && err.name === 'NotAllowedError') {
        autoplayBlocked = true;
        bindUnlock();
      }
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
    // 兩個監聽一起清，避免先觸發的那個留下另一個變成日後的幽靈重試。
    window.removeEventListener('pointerdown', retry);
    window.removeEventListener('keydown', retry);
    if (autoplayBlocked) apply();
  };
  window.addEventListener('pointerdown', retry, { passive: true });
  window.addEventListener('keydown', retry);
}

function bindMute(): void {
  if (unsub) return;
  unsub = subscribeMuted(() => apply());
}

/** V4：切到背景就暫停，回前景再恢復（不影響目前場景設定）。 */
function bindVisibility(): void {
  if (typeof document === 'undefined' || visibilityBound) return;
  visibilityBound = true;
  pageHidden = document.hidden; // EK：在背景分頁載入時不要先播出聲，等切到前景才播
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
  bindVolumeStorageSync(); // EK：不靠 BgmControl 有沒有掛載，場景一設定就同步跨分頁音量
  if (next === scene) {
    // EK：同一場景不重試 play()。App 的 effect 每次 state 更新都會呼叫這裡，
    // 舊版在 autoplay 被擋期間每則訊息都打一次 play() 吃 rejection；
    // 第一次手勢的 unlock 監聽、音量滑桿、靜音切換都會走 apply() 補播。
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
