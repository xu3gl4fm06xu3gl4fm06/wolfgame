// V42 聖誕節季節限定裝飾：飄雪、燈串、聖誕帽、聖誕樹、花圈。
// 全部自繪 SVG/CSS 實色，不用表情符號；季節開關在 src/theme.ts 的 SEASONAL_THEME，
// 關掉後這些元件不再渲染，舊介面原樣恢復。
import { memo } from 'react';
import { isChristmasSeason } from '../theme.js';

/** 全站飄雪：固定定位、不擋操作；雪花位置/速度寫死錯開，手機不卡。 */
const FLAKES = Array.from({ length: 42 }, (_, i) => ({
  left: (i * 37 + 11) % 100,
  size: 3 + ((i * 7) % 5),
  duration: 9 + ((i * 13) % 9),
  delay: -((i * 17) % 14),
  drift: ((i * 29) % 41) - 20,
  opacity: 0.45 + ((i * 11) % 5) * 0.12,
}));

export const Snowfall = memo(function Snowfall() {
  if (!isChristmasSeason()) return null;
  return (
    <div className="xmas-snow" aria-hidden="true">
      {FLAKES.map((f, i) => (
        <span
          key={i}
          className="xmas-flake"
          style={{
            left: `${f.left}%`,
            width: f.size,
            height: f.size,
            opacity: f.opacity,
            animationDuration: `${f.duration}s`,
            animationDelay: `${f.delay}s`,
            ['--xmas-drift' as string]: `${f.drift}px`,
          }}
        />
      ))}
    </div>
  );
});

const BULB_COLORS = ['var(--xmas-red-bright)', 'var(--xmas-gold)', 'var(--xmas-snow)', 'var(--xmas-pine-light)'];

/** 燈串：垂弧電線＋彩色燈泡，掛在卡片/頁首頂部。 */
export const LightString = memo(function LightString({ className }: { className?: string }) {
  if (!isChristmasSeason()) return null;
  const bulbs = Array.from({ length: 14 }, (_, i) => {
    const x = 16 + i * 28.3;
    const y = 8 + Math.sin((i / 13) * Math.PI) * 16;
    return { x, y, color: BULB_COLORS[i % BULB_COLORS.length] };
  });
  return (
    <span className={className ? `xmas-lights ${className}` : 'xmas-lights'} aria-hidden="true">
      <svg viewBox="0 0 400 36" preserveAspectRatio="none" className="xmas-lights-svg">
        <path d="M0 2 Q200 40 400 2" fill="none" stroke="var(--xmas-pine-dark)" strokeWidth="2.4" />
        {bulbs.map((b, i) => (
          <g key={i}>
            <rect x={b.x - 2} y={b.y - 3} width="4" height="5" fill="var(--xmas-pine-dark)" />
            <circle cx={b.x} cy={b.y + 6} r="5" fill={b.color} className="xmas-bulb" style={{ animationDelay: `${(i % 4) * 0.45}s` }} />
          </g>
        ))}
      </svg>
    </span>
  );
});

/**
 * 聖誕帽（SVG group）：以帽簷中心為原點、寬約 64 單位，
 * 用 transform 定位/縮放/傾斜，疊在 logo、立繪、場景臉孔上。
 */
export function SantaHat({ transform }: { transform: string }) {
  return (
    <g transform={transform} aria-hidden="true">
      <path d="M-30 0 Q-26 -34 4 -42 Q30 -34 34 -8 Q44 -14 46 -2 Q46 8 34 8 Q22 2 14 -2 L-30 0 Z" fill="var(--xmas-red)" />
      <circle cx="42" cy="4" r="9" fill="var(--xmas-snow)" />
      <path d="M-34 -4 L34 -4 L34 8 Q0 14 -34 8 Z" fill="var(--xmas-snow)" />
    </g>
  );
}

/** 紅圍巾（SVG group）：以中心為原點、寬約 56 單位，含垂尾。 */
export function Scarf({ transform }: { transform: string }) {
  return (
    <g transform={transform} aria-hidden="true">
      <path d="M-28 -6 L28 -6 L28 6 Q0 12 -28 6 Z" fill="var(--xmas-red)" />
      <path d="M14 4 L26 4 L24 26 L12 24 Z" fill="var(--xmas-red)" />
      <path d="M12 24 L24 26 L23 31 L13 29 Z" fill="var(--xmas-gold)" />
      <path d="M-28 0 L28 0 L28 3 Q0 8 -28 3 Z" fill="var(--xmas-gold)" />
    </g>
  );
}

/** 聖誕樹（SVG group）：以樹底中心為原點、高約 96 單位，含金星與彩球。 */
export function XmasTree({ transform }: { transform: string }) {
  return (
    <g transform={transform} aria-hidden="true">
      <rect x="-5" y="-10" width="10" height="10" fill="var(--xmas-trunk)" />
      <path d="M0 -96 L26 -52 L-26 -52 Z" fill="var(--xmas-pine)" />
      <path d="M0 -76 L32 -30 L-32 -30 Z" fill="var(--xmas-pine)" />
      <path d="M0 -54 L38 -8 L-38 -8 Z" fill="var(--xmas-pine-dark)" />
      <path d="M0 -108 L3 -100 L11 -100 L5 -95 L7 -87 L0 -92 L-7 -87 L-5 -95 L-11 -100 L-3 -100 Z" fill="var(--xmas-gold)" />
      <circle cx="-10" cy="-58" r="4" fill="var(--xmas-red-bright)" />
      <circle cx="12" cy="-46" r="4" fill="var(--xmas-gold)" />
      <circle cx="-16" cy="-30" r="4.4" fill="var(--xmas-snow)" />
      <circle cx="8" cy="-22" r="4.4" fill="var(--xmas-red-bright)" />
      <circle cx="20" cy="-34" r="3.6" fill="var(--xmas-snow)" />
      <circle cx="-4" cy="-40" r="3.6" fill="var(--xmas-gold)" />
    </g>
  );
}

/** 花圈（SVG group）：以中心為原點、半徑約 22 單位，紅蝴蝶結在下。 */
export function Wreath({ transform }: { transform: string }) {
  const berries = Array.from({ length: 8 }, (_, i) => {
    const a = (i / 8) * Math.PI * 2;
    return { x: Math.cos(a) * 17, y: Math.sin(a) * 17 };
  });
  return (
    <g transform={transform} aria-hidden="true">
      <circle cx="0" cy="0" r="22" fill="var(--xmas-pine)" />
      <circle cx="0" cy="0" r="12" fill="var(--xmas-pine-dark)" />
      {berries.map((b, i) => (
        <circle key={i} cx={b.x} cy={b.y} r="3" fill={i % 2 ? 'var(--xmas-gold)' : 'var(--xmas-red-bright)'} />
      ))}
      <path d="M0 20 L-12 12 L-12 28 Z M0 20 L12 12 L12 28 Z" fill="var(--xmas-red)" />
      <circle cx="0" cy="20" r="4" fill="var(--xmas-red-bright)" />
    </g>
  );
}

/** 禮物盒（SVG group）：以盒底中心為原點、寬約 44 單位。 */
export function GiftBox({ transform, box = 'var(--xmas-red)', ribbon = 'var(--xmas-gold)' }: { transform: string; box?: string; ribbon?: string }) {
  return (
    <g transform={transform} aria-hidden="true">
      <rect x="-22" y="-30" width="44" height="30" fill={box} />
      <rect x="-25" y="-38" width="50" height="10" fill={box} />
      <rect x="-4" y="-38" width="8" height="38" fill={ribbon} />
      <path d="M0 -38 Q-16 -52 -18 -42 Q-18 -34 0 -38 Q18 -52 18 -42 Q18 -34 0 -38 Z" fill={ribbon} />
    </g>
  );
}
