// 全域音效：以 Web Audio API 程式碼合成，不引入音檔／新依賴。
// 靜音狀態存 localStorage（預設開啟，見 readMuted）；未互動前瀏覽器會擋 autoplay，靜默忽略即可。
import { useEffect, useState } from 'react';

export type SfxKind = 'night' | 'dawn' | 'yourTurn' | 'vote' | 'win' | 'message';

const MUTE_KEY = 'wolfgame.audioMuted.v1';
const listeners = new Set<(muted: boolean) => void>();

let mutedCache: boolean | null = null;
let ctx: AudioContext | null = null;

function readMuted(): boolean {
  if (mutedCache !== null) return mutedCache;
  try {
    const raw = window.localStorage.getItem(MUTE_KEY);
    // V3：BGM 是主要音樂，預設**開啟**；只有使用者明確關閉（寫入 '1'）才靜音。
    // 瀏覽器的 autoplay 限制由「登入按鈕」這個使用者互動解除。
    mutedCache = raw === '1';
  } catch {
    // localStorage 不可用時仍預設開啟（使用者可再按一次靜音）。
    mutedCache = false;
  }
  return mutedCache;
}

export function getMuted(): boolean {
  return readMuted();
}

export function setMuted(next: boolean): void {
  mutedCache = next;
  try {
    window.localStorage.setItem(MUTE_KEY, next ? '1' : '0');
  } catch {
    /* localStorage 不可用時僅保留記憶體狀態 */
  }
  for (const fn of listeners) fn(next);
}

export function subscribeMuted(fn: (muted: boolean) => void): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

/** React hook：讓頂部固定開關與音效模組狀態同步。 */
export function useMuted(): [boolean, (next: boolean) => void] {
  const [muted, setLocal] = useState<boolean>(() => getMuted());
  useEffect(() => subscribeMuted(setLocal), []);
  return [muted, setMuted];
}

function getContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  if (ctx) return ctx;
  const w = window as Window & {
    AudioContext?: typeof AudioContext;
    webkitAudioContext?: typeof AudioContext;
  };
  const Ctor = w.AudioContext ?? w.webkitAudioContext;
  if (!Ctor) return null;
  try {
    ctx = new Ctor();
  } catch {
    return null;
  }
  return ctx;
}

interface Note {
  freq: number;
  dur: number;
  type: OscillatorType;
  gain: number;
  at: number;
}

// 六種情境各用不同音色／音高／節奏，皆為合成音，不含任何音檔。
const SCORES: Record<SfxKind, Note[]> = {
  night: [
    { freq: 330, dur: 0.32, type: 'sine', gain: 0.16, at: 0 },
    { freq: 220, dur: 0.42, type: 'sine', gain: 0.14, at: 0.28 },
    { freq: 165, dur: 0.55, type: 'triangle', gain: 0.12, at: 0.6 },
  ],
  dawn: [
    { freq: 392, dur: 0.28, type: 'triangle', gain: 0.13, at: 0 },
    { freq: 523, dur: 0.32, type: 'triangle', gain: 0.13, at: 0.24 },
    { freq: 659, dur: 0.5, type: 'sine', gain: 0.15, at: 0.5 },
  ],
  yourTurn: [
    { freq: 587, dur: 0.14, type: 'square', gain: 0.1, at: 0 },
    { freq: 784, dur: 0.2, type: 'square', gain: 0.1, at: 0.16 },
  ],
  vote: [
    { freq: 440, dur: 0.16, type: 'sawtooth', gain: 0.1, at: 0 },
    { freq: 370, dur: 0.24, type: 'sawtooth', gain: 0.1, at: 0.18 },
  ],
  win: [
    { freq: 523, dur: 0.24, type: 'triangle', gain: 0.14, at: 0 },
    { freq: 659, dur: 0.24, type: 'triangle', gain: 0.14, at: 0.2 },
    { freq: 784, dur: 0.24, type: 'triangle', gain: 0.14, at: 0.4 },
    { freq: 1047, dur: 0.55, type: 'sine', gain: 0.16, at: 0.62 },
  ],
  message: [
    { freq: 660, dur: 0.09, type: 'sine', gain: 0.08, at: 0 },
    { freq: 880, dur: 0.12, type: 'sine', gain: 0.08, at: 0.1 },
  ],
};

/** 播放情境音效；靜音或未支援 Web Audio 時靜默略過。 */
export function playSfx(kind: SfxKind): void {
  if (readMuted()) return;
  const audio = getContext();
  if (!audio) return;
  // 瀏覽器可能要求使用者互動後才允許播放；開關本身即為互動。
  if (audio.state === 'suspended') void audio.resume().catch(() => undefined);
  const now = audio.currentTime;
  for (const n of SCORES[kind]) {
    const osc = audio.createOscillator();
    const gain = audio.createGain();
    osc.type = n.type;
    osc.frequency.setValueAtTime(n.freq, now + n.at);
    gain.gain.setValueAtTime(0.0001, now + n.at);
    gain.gain.exponentialRampToValueAtTime(n.gain, now + n.at + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + n.at + n.dur);
    osc.connect(gain);
    gain.connect(audio.destination);
    osc.start(now + n.at);
    osc.stop(now + n.at + n.dur + 0.02);
  }
}
