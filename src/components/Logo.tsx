// V9 網站標誌：原創幾何狼頭（尖耳、臉頰鬃毛尖角、怒眉、紅眼、殘月），
// 一顆明顯外露的大獠牙垂出下巴外，是「暴牙」的記憶點。純 SVG 實色形狀，
// 顏色走主題變數，隨主題適配；不含圖片檔或 AI 生成圖。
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
        <clipPath id="wolf-logo-disc">
          <circle cx="64" cy="64" r="61" />
        </clipPath>
      </defs>
      {/* 實色圓盤底：所有圖形裁切在圓盤內，邊緣乾淨無凸出 */}
      <circle cx="64" cy="64" r="61" fill="var(--logo-disc)" />
      <g clipPath="url(#wolf-logo-disc)">
      {/* 殘月（完整收進圓盤內） */}
      <circle cx="83" cy="23" r="10" fill="var(--logo-accent)" />
      <circle cx="90" cy="18" r="8.5" fill="var(--logo-disc)" />
      {/* 幾何狼頭 */}
      <path
        d="M33 14 L50 37 L64 30 L78 37 L95 14 L97 47 L106 61 L93 68 L101 85 L82 89 L74 107 L64 113 L54 107 L46 89 L27 85 L35 68 L22 61 L31 47 Z"
        fill="var(--logo-fur)"
      />
      {/* 內耳 */}
      <path d="M39 27 L48 40 L39 44 Z" fill="var(--logo-eye)" />
      <path d="M89 27 L80 40 L89 44 Z" fill="var(--logo-eye)" />
      {/* 怒眉 */}
      <path d="M38 57 L57 62 L55 68 L40 65 Z" fill="var(--logo-disc)" />
      <path d="M90 57 L71 62 L73 68 L88 65 Z" fill="var(--logo-disc)" />
      {/* 紅眼斜縫 */}
      <path d="M41 66 L55 69 L43 73 Z" fill="var(--logo-eye)" />
      <path d="M87 66 L73 69 L85 73 Z" fill="var(--logo-eye)" />
      {/* 吻部與鼻 */}
      <path d="M50 76 L78 76 L71 95 L64 99 L57 95 Z" fill="var(--logo-muzzle)" />
      <path d="M55 78 L73 78 L64 89 Z" fill="var(--logo-disc)" />
      {/* 嘴 */}
      <path d="M47 94 Q64 103 81 94 L79 101 Q64 108 49 101 Z" fill="var(--logo-disc)" />
      {/* 小牙與招牌大暴牙（垂出下巴外） */}
      <path d="M52 99 L59 100 L54 111 Z" fill="#ffffff" />
      <path d="M67 99 L84 98 L72 121 Z" fill="#ffffff" />
      </g>
    </svg>
  );
}
