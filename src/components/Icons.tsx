// V10 自繪圖示：與 LOGO 相同的幾何實色語言（多邊形、實色填滿、無描邊符號風），
// 取代 UI 全部表情符號。顏色用 currentColor，跟著按鈕/主題文字色走。
import { memo } from 'react';
import { SantaHat, Scarf } from './Christmas.js';
import { isChristmasSeason } from '../theme.js';

interface IconProps {
  size?: number;
  className?: string;
}

function base(size: number, className?: string) {
  return {
    className: className ? `ui-icon ${className}` : 'ui-icon',
    width: size,
    height: size,
    viewBox: '0 0 48 48',
    'aria-hidden': true as const,
    focusable: false as const,
  };
}

/** 喇叭：on=有聲波，off=斜線靜音。 */
export function IconSpeaker({ size = 20, on = true, className }: IconProps & { on?: boolean }) {
  return (
    <svg {...base(size, className)}>
      <path d="M8 19 L17 19 L28 10 L28 38 L17 29 L8 29 Z" fill="currentColor" />
      {on ? (
        <>
          <path d="M32 17 L38 24 L32 31 L35 24 Z" fill="currentColor" />
          <path d="M37 13 L45 24 L37 35 L41 24 Z" fill="currentColor" opacity="0.65" />
        </>
      ) : (
        <path d="M6 40 L40 6 L44 10 L10 44 Z" fill="currentColor" />
      )}
    </svg>
  );
}

/** 調色盤：圓盤＋顏料點＋拇指孔。 */
export function IconPalette({ size = 20, className }: IconProps) {
  return (
    <svg {...base(size, className)}>
      <path
        d="M24 5 A19 19 0 1 0 24 43 L29 43 A6 6 0 0 0 29 31 L34 31 A9 9 0 0 0 43 22 A19 19 0 0 0 24 5 Z"
        fill="currentColor"
      />
      <circle cx="16" cy="17" r="3.4" fill="var(--primary)" />
      <circle cx="27" cy="13" r="3.4" fill="var(--danger)" />
      <circle cx="36" cy="20" r="3.2" fill="var(--good)" />
      <circle cx="15" cy="29" r="3.2" fill="var(--warn)" />
    </svg>
  );
}

/** 說明書：攤開的書＋月亮書籤。 */
export function IconBook({ size = 20, className }: IconProps) {
  return (
    <svg {...base(size, className)}>
      <path d="M24 12 L24 40 L10 36 L10 9 Z" fill="currentColor" />
      <path d="M24 12 L38 9 L38 36 L24 40 Z" fill="currentColor" opacity="0.72" />
      <path d="M14 16 L20 17.5 L20 21 L14 19.5 Z M14 24 L20 25.5 L20 29 L14 27.5 Z" fill="var(--primary)" />
      <path d="M33 14 L36 13.4 L36 24 L33 21.5 Z" fill="var(--danger)" />
    </svg>
  );
}

/** 警告：實色三角＋驚嘆號。 */
export function IconWarning({ size = 18, className }: IconProps) {
  return (
    <svg {...base(size, className)}>
      <path d="M24 5 L45 41 L3 41 Z" fill="var(--warn)" />
      <path d="M21.5 17 L26.5 17 L25.4 30 L22.6 30 Z" fill="var(--logo-disc)" />
      <circle cx="24" cy="35.5" r="2.6" fill="var(--logo-disc)" />
    </svg>
  );
}

/** 關閉／踢出：實色叉。 */
export function IconClose({ size = 16, className }: IconProps) {
  return (
    <svg {...base(size, className)}>
      <path
        d="M13 9 L24 20 L35 9 L39 13 L28 24 L39 35 L35 39 L24 28 L13 39 L9 35 L20 24 L9 13 Z"
        fill="currentColor"
      />
    </svg>
  );
}

/** 勾選：實色粗勾。 */
export function IconCheck({ size = 16, className }: IconProps) {
  return (
    <svg {...base(size, className)}>
      <path d="M8 26 L18 36 L40 12 L45 17 L18 45 L3 31 Z" fill="currentColor" />
    </svg>
  );
}

/** 加號。 */
export function IconPlus({ size = 16, className }: IconProps) {
  return (
    <svg {...base(size, className)}>
      <path d="M20 8 L28 8 L28 20 L40 20 L40 28 L28 28 L28 40 L20 40 L20 28 L8 28 L8 20 L20 20 Z" fill="currentColor" />
    </svg>
  );
}

/** 減號。 */
export function IconMinus({ size = 16, className }: IconProps) {
  return (
    <svg {...base(size, className)}>
      <path d="M8 20 L40 20 L40 28 L8 28 Z" fill="currentColor" />
    </svg>
  );
}

/**
 * V13 玩家立繪頭像：幾何實色人物立繪（同 21 角色立繪語言），共 10 種造型。
 * 依 seed（座號優先，其次暱稱/ID）穩定分配：同一玩家在玩家列與聊天永遠同造型。
 * 真人與 AI 共用同一套，不洩漏 AI 身分，也不使用真實角色立繪，不洩漏身分。
 */
const AVATAR_PALETTES = [
  // bg, hair, skin, clothes, accent
  ['#2b4a73', '#3d6fb4', '#f2c9a0', '#63aee8', '#f2b33d'],
  ['#4a2b5e', '#7b4fa6', '#f6d3b3', '#c77fb8', '#ffd166'],
  ['#6e2b2b', '#2e2a33', '#e8b08a', '#d43a2a', '#f5f1e8'],
  ['#1f4634', '#274d3d', '#f2c9a0', '#5f8266', '#d9b84a'],
  ['#7a3b54', '#e58bb1', '#ffe0c2', '#f0a35e', '#c23b5e'],
  ['#5e3a1e', '#e07b39', '#c98a5e', '#f2b33d', '#2b4a73'],
  ['#333a45', '#9aa7b5', '#f2c9a0', '#46536b', '#d64545'],
  ['#14424a', '#1d7a8c', '#a96f4c', '#2ea3b8', '#ffd166'],
  ['#4d3a24', '#6b4a2f', '#f6d3b3', '#a86428', '#63aee8'],
  ['#3d3a6e', '#f2d06b', '#ffe0c2', '#7b7fd4', '#e58bb1'],
] as const;

export function avatarVariant(seed: string | number | null | undefined): number {
  if (typeof seed === 'number' && Number.isFinite(seed)) {
    return ((Math.trunc(seed) - 1) % 10 + 10) % 10;
  }
  const s = String(seed ?? 'player');
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
  return h % 10;
}

export const PlayerAvatar = memo(function PlayerAvatar({ size = 28, className, seed }: IconProps & { seed?: string | number | null }) {
  const v = avatarVariant(seed);
  const [bg, hair, skin, clothes, accent] = AVATAR_PALETTES[v];
  const ink = '#1d2a2e';
  const white = '#ffffff';
  return (
    <svg
      className={className ? `player-avatar-icon ${className}` : 'player-avatar-icon'}
      width={size}
      height={size}
      viewBox="0 0 96 96"
      aria-hidden="true"
      focusable="false"
      data-avatar-variant={v}
    >
      <defs>
        <clipPath id={`pa-disc-${v}`}>
          <circle cx="48" cy="48" r="46" />
        </clipPath>
      </defs>
      <circle cx="48" cy="48" r="46" fill={bg} />
      {/* 背景月亮/星點，讓小圖也有層次 */}
      <circle cx="76" cy="20" r="8" fill={accent} opacity="0.85" />
      <circle cx="80" cy="16" r="6.5" fill={bg} />
      <path d="M16 22 L18 27 L23 27 L19 30 L20 35 L16 32 L12 35 L13 30 L9 27 L14 27 Z" fill={white} opacity="0.75" />
      <g clipPath={`url(#pa-disc-${v})`}>
        {/* 肩膀/衣服 */}
        <path d="M14 96 L26 78 L70 78 L82 96 Z" fill={clothes} />
        <path d="M38 78 L48 88 L58 78 L52 76 L44 76 Z" fill={accent} />
        {/* 脖子與臉 */}
        <path d="M42 68 L54 68 L54 80 L42 80 Z" fill={skin} />
        <path d="M29 32 L67 32 L70 52 L59 73 L37 73 L26 52 Z" fill={skin} />
        {/* 耳朵 */}
        <circle cx="27" cy="52" r="5" fill={skin} />
        <circle cx="69" cy="52" r="5" fill={skin} />
        {/* 眉眼鼻嘴 */}
        <path d="M33 46 L44 44 L44 47 L34 49 Z" fill={ink} />
        <path d="M63 46 L52 44 L52 47 L62 49 Z" fill={ink} />
        {v % 3 === 2 ? (
          <>
            <path d="M34 52 L44 53 L35 56 Z" fill={ink} />
            <path d="M62 52 L52 53 L61 56 Z" fill={ink} />
          </>
        ) : (
          <>
            <circle cx="39" cy="53" r="3.2" fill={ink} />
            <circle cx="57" cy="53" r="3.2" fill={ink} />
            <circle cx="40" cy="52" r="1.1" fill={white} />
            <circle cx="58" cy="52" r="1.1" fill={white} />
          </>
        )}
        <path d="M48 56 L51 62 L45 62 Z" fill={accent} opacity="0.55" />
        {v % 4 === 3 ? (
          <path d="M41 67 L55 67 L55 70 L41 70 Z" fill={ink} />
        ) : (
          <path d="M40 66 Q48 72 56 66 L54 70 Q48 74 42 70 Z" fill={ink} />
        )}
        {(v === 0 || v === 6) && <path d="M51 69 L57 68 L53 78 Z" fill={white} />}
        <circle cx="33" cy="61" r="3.6" fill={accent} opacity="0.45" />
        <circle cx="63" cy="61" r="3.6" fill={accent} opacity="0.45" />
        {/* 10 種髮型/配件 */}
        {v === 0 && (
          <path d="M26 38 L28 16 L38 26 L42 10 L50 24 L58 10 L62 26 L70 18 L69 40 L58 30 L48 36 L38 30 Z" fill={hair} />
        )}
        {v === 1 && (
          <>
            <path d="M24 66 L24 34 Q26 14 48 14 Q70 14 72 34 L72 66 L62 60 L62 36 Q48 26 34 36 L34 60 Z" fill={hair} />
            <path d="M62 24 L64 29 L69 29 L65 32 L66 37 L62 34 L58 37 L59 32 L55 29 L60 29 Z" fill={accent} />
          </>
        )}
        {v === 2 && (
          <>
            <path d="M28 36 Q30 16 48 16 Q66 16 68 36 Z" fill={hair} />
            <path d="M26 34 L70 34 L70 41 L26 41 Z" fill={accent} />
            <path d="M66 36 L86 30 L87 37 L68 42 Z" fill={accent} />
            <circle cx="48" cy="15" r="4" fill={accent} />
          </>
        )}
        {v === 3 && (
          <>
            <path d="M20 78 L22 36 Q24 10 48 10 Q72 10 74 36 L76 78 L64 72 L64 38 Q48 26 32 38 L32 72 Z" fill={hair} />
            <path d="M32 38 Q48 26 64 38 L60 31 Q48 23 36 31 Z" fill={accent} />
          </>
        )}
        {v === 4 && (
          <>
            <circle cx="48" cy="13" r="10" fill={hair} />
            <path d="M27 40 Q28 18 48 18 Q68 18 69 40 L58 31 L48 37 L38 31 Z" fill={hair} />
            <circle cx="26" cy="60" r="3.4" fill={accent} />
            <circle cx="70" cy="60" r="3.4" fill={accent} />
          </>
        )}
        {v === 5 && (
          <path d="M38 36 L42 8 L50 22 L56 6 L60 36 L50 29 Z" fill={hair} />
        )}
        {v === 6 && (
          <>
            <path d="M27 36 L30 12 L45 27 Z" fill={hair} />
            <path d="M69 36 L66 12 L51 27 Z" fill={hair} />
            <path d="M32 29 L34 19 L41 27 Z" fill={accent} />
            <path d="M64 29 L62 19 L55 27 Z" fill={accent} />
            <path d="M28 40 L38 29 L48 37 L58 29 L68 40 L60 33 L48 39 L36 33 Z" fill={hair} />
          </>
        )}
        {v === 7 && (
          <>
            <path d="M27 42 Q28 17 48 17 Q68 17 69 42 L60 33 L48 38 L36 33 Z" fill={ink} />
            <path d="M26 36 L70 30 L71 39 L27 45 Z" fill={hair} />
            <circle cx="66" cy="34" r="4.5" fill={accent} />
          </>
        )}
        {v === 8 && (
          <>
            <circle cx="32" cy="28" r="10" fill={hair} />
            <circle cx="48" cy="21" r="11" fill={hair} />
            <circle cx="64" cy="28" r="10" fill={hair} />
            <circle cx="39" cy="53" r="8" fill="none" stroke={ink} strokeWidth="3" />
            <circle cx="57" cy="53" r="8" fill="none" stroke={ink} strokeWidth="3" />
            <path d="M47 53 L49 53 L49 56 L47 56 Z" fill={ink} />
          </>
        )}
        {v === 9 && (
          <>
            <path d="M26 44 Q24 16 50 15 Q72 16 70 40 L64 30 Q44 24 32 38 Z" fill={hair} />
            <path d="M68 38 L72 62 L64 58 L63 40 Z" fill={hair} />
            <circle cx="70" cy="62" r="3.2" fill={accent} />
          </>
        )}
        {isChristmasSeason() && (
          <>
            {/* V42 聖誕版：玩家頭像戴聖誕帽＋紅圍巾，原造型保留 */}
            <SantaHat transform="translate(40 24) rotate(-14) scale(0.66)" />
            <Scarf transform="translate(48 84) scale(0.92)" />
          </>
        )}
      </g>
    </svg>
  );
});
