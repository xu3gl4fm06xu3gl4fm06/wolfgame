// V3 BGM：處理過的專案素材（裁掉最後 1 秒、尾部漸弱），登入進房後才播、循環。
// 全域靜音開關與情境音效共用同一個開關；回到輸入密碼畫面立即停止。
// 不引入新依賴，直接用瀏覽器 HTMLAudioElement。
import { subscribeMuted, getMuted } from './audio.js';

const BGM_URL = '/audio/wolf-bgm.mp3';
const BGM_VOLUME = 0.34;

let el: HTMLAudioElement | null = null;
let wantPlaying = false;
let unsub: (() => void) | null = null;

function ensureEl(): HTMLAudioElement | null {
  if (typeof window === 'undefined') return null;
  if (el) return el;
  try {
    const a = new Audio(BGM_URL);
    a.loop = true;
    a.preload = 'auto';
    a.volume = BGM_VOLUME;
    el = a;
  } catch {
    return null;
  }
  return el;
}

function apply(): void {
  const a = ensureEl();
  if (!a) return;
  const shouldPlay = wantPlaying && !getMuted();
  if (shouldPlay) {
    // 登入動作本身是使用者互動，autoplay 通常已被允許；被擋時靜默忽略。
    if (a.paused) void a.play().catch(() => undefined);
  } else {
    a.pause();
  }
}

/** 訂閱全域靜音狀態（module 載入時一次）。 */
function bindMute(): void {
  if (unsub) return;
  unsub = subscribeMuted(() => apply());
}

/** 進入大廳／遊戲（已取得 session）後呼叫：開始循環播放主要 BGM。 */
export function startBgm(): void {
  bindMute();
  wantPlaying = true;
  apply();
}

/** 回到輸入密碼畫面（尚未登入／關房／被踢／離開）時呼叫：停止 BGM。 */
export function stopBgm(): void {
  wantPlaying = false;
  apply();
}

/** 僅供測試／診斷：目前是否允許播放。 */
export function bgmWantsPlaying(): boolean {
  return wantPlaying;
}
