// V4 網站標誌：沿用既有「立繪」的單線 SVG 風格（與 RoleAvatar 同一套筆觸與配色），
// 重新繪製一個狼頭徽記。純程式繪製，不含任何圖片檔或 AI 生成圖。
interface Props {
  size?: number;
  className?: string;
}

export default function Logo({ size = 88, className }: Props) {
  return (
    <svg
      className={className ? `wolf-logo ${className}` : 'wolf-logo'}
      width={size}
      height={size}
      viewBox="0 0 128 128"
      role="img"
      aria-label="暴牙狼人殺標誌"
    >
      <defs>
        <radialGradient id="wolf-logo-bg" cx="50%" cy="42%" r="62%">
          <stop offset="0%" stopColor="#1d2622" />
          <stop offset="100%" stopColor="#0e1211" />
        </radialGradient>
        <linearGradient id="wolf-logo-fur" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#c9a98f" />
          <stop offset="100%" stopColor="#8f6f5f" />
        </linearGradient>
      </defs>

      {/* 底圓與外環 */}
      <circle cx="64" cy="64" r="60" fill="url(#wolf-logo-bg)" stroke="#2b332d" strokeWidth="2" />
      <circle cx="64" cy="64" r="52" fill="none" stroke="#3a463f" strokeWidth="1" strokeDasharray="3 6" opacity="0.7" />

      {/* 殘月 */}
      <path
        d="M96 24 a19 19 0 1 0 11 33 a15 15 0 1 1 -11 -33 Z"
        fill="#b6a066"
        opacity="0.28"
      />

      {/* 狼頭：雙耳＋臉廓（單線） */}
      <path
        d="M64 20 L84 40 L102 34 L97 60 C97 86 83 105 64 110 C45 105 31 86 31 60 L26 34 L44 40 Z"
        fill="none"
        stroke="url(#wolf-logo-fur)"
        strokeWidth="3"
        strokeLinejoin="round"
      />
      {/* 內耳 */}
      <path d="M44 42 L52 52 L45 58 Z" fill="#b07a72" opacity="0.55" />
      <path d="M84 42 L76 52 L83 58 Z" fill="#b07a72" opacity="0.55" />

      {/* 眉骨與眼窩 */}
      <path d="M40 58 L58 62 M88 58 L70 62" stroke="#c9a98f" strokeWidth="2.4" strokeLinecap="round" opacity="0.8" />
      <path d="M43 66 Q50 61 57 66 Q50 70 43 66 Z" fill="#d97b6c" />
      <path d="M85 66 Q78 61 71 66 Q78 70 85 66 Z" fill="#d97b6c" />
      <circle cx="50" cy="66" r="1.6" fill="#0e1211" />
      <circle cx="78" cy="66" r="1.6" fill="#0e1211" />

      {/* 鼻樑與吻部 */}
      <path d="M64 68 V82" stroke="#c9a98f" strokeWidth="2.2" strokeLinecap="round" opacity="0.7" />
      <path d="M64 82 L73 91 L64 97 L55 91 Z" fill="#8f6f5f" stroke="#c9a98f" strokeWidth="1.6" strokeLinejoin="round" />
      <path d="M64 97 V102" stroke="#c9a98f" strokeWidth="1.8" strokeLinecap="round" />
      <path d="M64 102 Q57 101 53 97 M64 102 Q71 101 75 97" stroke="#c9a98f" strokeWidth="1.6" fill="none" strokeLinecap="round" />

      {/* 暴牙（本站招牌） */}
      <path d="M56 99 L58 108 L61 100 Z" fill="#e8e6da" opacity="0.92" />
      <path d="M72 99 L70 108 L67 100 Z" fill="#e8e6da" opacity="0.92" />

      {/* 臉頰鬃毛 */}
      <path d="M32 72 L24 76 L30 82 L23 88 L33 92" stroke="#8f6f5f" strokeWidth="2" fill="none" strokeLinejoin="round" opacity="0.75" />
      <path d="M96 72 L104 76 L98 82 L105 88 L95 92" stroke="#8f6f5f" strokeWidth="2" fill="none" strokeLinejoin="round" opacity="0.75" />
    </svg>
  );
}
