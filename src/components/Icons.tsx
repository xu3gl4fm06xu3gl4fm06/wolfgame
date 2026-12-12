// V10 自繪圖示：與 LOGO 相同的幾何實色語言（多邊形、實色填滿、無描邊符號風），
// 取代 UI 全部表情符號。顏色用 currentColor，跟著按鈕/主題文字色走。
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
        <path d="M33 18 L42 27 L39 30 L30 21 Z M42 18 L33 27 L36 30 L45 21 Z" fill="currentColor" transform="translate(-3 -3)" />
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
 * 玩家座位頭像：狼耳人物（幾何實色，同 LOGO 語言）。
 * 真人與 AI 共用同一張圖，不洩漏 AI 身分。
 */
export function PlayerAvatar({ size = 28, className }: IconProps) {
  return (
    <svg
      className={className ? `player-avatar-icon ${className}` : 'player-avatar-icon'}
      width={size}
      height={size}
      viewBox="0 0 96 96"
      aria-hidden="true"
      focusable="false"
    >
      <circle cx="48" cy="48" r="46" fill="var(--logo-disc)" />
      {/* 狼耳 */}
      <path d="M26 34 L30 12 L44 26 Z" fill="var(--logo-fur)" />
      <path d="M70 34 L66 12 L52 26 Z" fill="var(--logo-fur)" />
      <path d="M31 29 L33 19 L40 26 Z" fill="var(--logo-eye)" />
      <path d="M65 29 L63 19 L56 26 Z" fill="var(--logo-eye)" />
      {/* 臉 */}
      <path d="M28 34 L68 34 L72 54 L60 76 L36 76 L24 54 Z" fill="var(--logo-fur)" />
      {/* 瀏海尖角 */}
      <path d="M28 34 L40 26 L48 34 L56 26 L68 34 L64 42 L48 36 L32 42 Z" fill="var(--logo-accent)" />
      {/* 眼與嘴＋小獠牙 */}
      <path d="M34 52 L44 54 L35 57 Z" fill="var(--logo-disc)" />
      <path d="M62 52 L52 54 L61 57 Z" fill="var(--logo-disc)" />
      <path d="M40 66 Q48 71 56 66 L54 70 Q48 73 42 70 Z" fill="var(--logo-disc)" />
      <path d="M51 69 L57 68 L53 78 Z" fill="#ffffff" />
      {/* 肩膀 */}
      <path d="M22 94 L30 80 L66 80 L74 94 Z" fill="var(--logo-accent)" />
    </svg>
  );
}
