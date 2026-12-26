// 遊戲室標誌（網站層）：原創幾何骰子——代表「這裡有很多遊戲」，
// 不屬於任何一款遊戲；狼人殺的狼頭標誌只用在狼人殺卡上（見 Logo.tsx）。
// 純 SVG 實色，顏色走主題變數，與狼頭標誌同一套色票。
import { SantaHat } from './Christmas.js';
import { isChristmasSeason } from '../theme.js';

interface Props {
  size?: number;
  className?: string;
}

export default function RoomLogo({ size = 88, className }: Props) {
  return (
    <svg
      className={className ? `room-logo ${className}` : 'room-logo'}
      width={size}
      height={size}
      viewBox="0 0 128 128"
      role="img"
      aria-label="遊戲室標誌"
    >
      <defs>
        <clipPath id="room-logo-disc">
          <circle cx="64" cy="64" r="61" />
        </clipPath>
      </defs>
      <circle cx="64" cy="64" r="61" fill="var(--logo-disc)" />
      <g clipPath="url(#room-logo-disc)">
        {/* 星芒與圓點（與狼頭標誌同家族的小裝飾） */}
        <path d="M100 16 L103 25 L112 28 L103 31 L100 40 L97 31 L88 28 L97 25 Z" fill="var(--logo-accent)" />
        <circle cx="24" cy="98" r="4" fill="var(--logo-accent)" />
        <path d="M22 30 L24 36 L30 38 L24 40 L22 46 L20 40 L14 38 L20 36 Z" fill="var(--logo-fur)" opacity="0.8" />
        {/* 骰子三面：頂面／左面／右面 */}
        <path d="M64 30 L94 47 L64 64 L34 47 Z" fill="var(--logo-muzzle)" />
        <path d="M34 47 L64 64 L64 98 L34 81 Z" fill="var(--logo-fur)" />
        <path d="M64 64 L94 47 L94 81 L64 98 Z" fill="var(--logo-accent)" />
        {/* 頂面 2 點 */}
        <circle cx="54" cy="47" r="4.2" fill="var(--logo-disc)" />
        <circle cx="74" cy="47" r="4.2" fill="var(--logo-disc)" />
        {/* 左面 3 點 */}
        <circle cx="41" cy="59" r="4.2" fill="var(--logo-disc)" />
        <circle cx="49" cy="72" r="4.2" fill="var(--logo-disc)" />
        <circle cx="57" cy="85" r="4.2" fill="var(--logo-disc)" />
        {/* 右面 5 點 */}
        <circle cx="71" cy="67" r="4" fill="#ffffff" />
        <circle cx="87" cy="58" r="4" fill="#ffffff" />
        <circle cx="79" cy="72" r="4" fill="#ffffff" />
        <circle cx="71" cy="85" r="4" fill="#ffffff" />
        <circle cx="87" cy="76" r="4" fill="#ffffff" />
        {isChristmasSeason() && (
          <>
            {/* V42 聖誕版：雪地、骰子戴聖誕帽、冬青果 */}
            <path d="M0 128 L0 112 Q32 100 64 110 Q96 120 128 108 L128 128 Z" fill="var(--xmas-snow)" />
            <SantaHat transform="translate(58 42) rotate(-14) scale(0.85)" />
            <circle cx="102" cy="96" r="5" fill="var(--xmas-red-bright)" />
            <circle cx="112" cy="102" r="4.4" fill="var(--xmas-red-bright)" />
            <path d="M104 88 Q114 80 120 88 Q112 94 104 88 Z" fill="var(--xmas-pine-light)" />
            <circle cx="20" cy="62" r="3" fill="var(--xmas-snow)" />
            <circle cx="108" cy="56" r="3" fill="var(--xmas-snow)" />
          </>
        )}
      </g>
    </svg>
  );
}
