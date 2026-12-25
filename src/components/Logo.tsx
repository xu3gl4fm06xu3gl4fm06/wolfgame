// V13 網站標誌：原創幾何狼頭重做——耳朵外張、額前鬃毛、臉頰鬃毛層次、
// 長吻部、怒眉紅眼、齜牙嘴與一顆明顯大獠牙，頭頂殘月（不壓耳朵）。純 SVG 實色，
// 顏色走主題變數；不用圖片檔或 AI 生成圖。
import { SantaHat } from './Christmas.js';
import { isChristmasSeason } from '../theme.js';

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
      aria-label="狼人殺標誌"
    >
      <defs>
        <clipPath id="wolf-logo-disc">
          <circle cx="64" cy="64" r="61" />
        </clipPath>
      </defs>
      <circle cx="64" cy="64" r="61" fill="var(--logo-disc)" />
      <g clipPath="url(#wolf-logo-disc)">
        {/* 殘月 */}
        <circle cx="64" cy="14" r="9" fill="var(--logo-accent)" />
        <circle cx="70" cy="10" r="7.5" fill="var(--logo-disc)" />
        {/* 星點 */}
        <path d="M14 58 L16 63 L21 63 L17 66 L18 71 L14 68 L10 71 L11 66 L7 63 L12 63 Z" fill="var(--logo-fur)" opacity="0.8" />
        {/* 耳朵（外張，狼不是貓） */}
        <path d="M36 46 L16 14 L54 30 Z" fill="var(--logo-fur)" />
        <path d="M92 46 L112 14 L74 30 Z" fill="var(--logo-fur)" />
        <path d="M36 38 L26 21 L45 31 Z" fill="var(--logo-disc)" opacity="0.55" />
        <path d="M92 38 L102 21 L83 31 Z" fill="var(--logo-disc)" opacity="0.55" />
        {/* 頭＋臉頰鬃毛 */}
        <path
          d="M64 22 L80 30 L94 42 L106 60 L90 64 L102 82 L84 82 L86 98 L70 92 L64 108 L58 92 L42 98 L44 82 L26 82 L38 64 L22 60 L34 42 L48 30 Z"
          fill="var(--logo-fur)"
        />
        {/* 額前鬃毛尖 */}
        <path d="M44 34 L56 24 L64 36 L72 24 L84 34 L72 32 L64 42 L56 32 Z" fill="var(--logo-muzzle)" />
        {/* 怒眉 */}
        <path d="M36 54 L58 60 L56 67 L38 63 Z" fill="var(--logo-disc)" />
        <path d="M92 54 L70 60 L72 67 L90 63 Z" fill="var(--logo-disc)" />
        {/* 紅眼 */}
        <path d="M40 64 L56 67 L42 72 Z" fill="var(--logo-eye)" />
        <path d="M88 64 L72 67 L86 72 Z" fill="var(--logo-eye)" />
        {/* 長吻部 */}
        <path d="M45 70 L83 70 L72 100 L64 106 L56 100 Z" fill="var(--logo-muzzle)" />
        <path d="M53 73 L75 73 L64 88 Z" fill="var(--logo-disc)" />
        <path d="M64 88 L64 96 L57 99 L71 99 Z" fill="var(--logo-disc)" opacity="0.35" />
        {/* 齜牙嘴 */}
        <path d="M43 96 Q64 107 85 96 L82 104 Q64 112 46 104 Z" fill="var(--logo-disc)" />
        {/* 小牙＋招牌大獠牙（右側垂出） */}
        <path d="M48 100 L56 102 L50 113 Z" fill="#ffffff" />
        <path d="M58 103 L63 103 L60 110 Z" fill="#ffffff" />
        <path d="M67 102 L83 98 L74 123 Z" fill="#ffffff" />
        {isChristmasSeason() && (
          <>
            {/* V42 聖誕版：狼頭戴聖誕帽、金星、雪點 */}
            <path d="M64 2 L67 10 L75 10 L69 15 L71 23 L64 18 L57 23 L59 15 L53 10 L61 10 Z" fill="var(--xmas-gold)" />
            <SantaHat transform="translate(88 30) rotate(18) scale(0.78)" />
            <circle cx="18" cy="92" r="3.2" fill="var(--xmas-snow)" />
            <circle cx="112" cy="86" r="3.2" fill="var(--xmas-snow)" />
            <circle cx="26" cy="108" r="2.6" fill="var(--xmas-snow)" />
            <circle cx="104" cy="110" r="2.6" fill="var(--xmas-snow)" />
          </>
        )}
      </g>
    </svg>
  );
}
