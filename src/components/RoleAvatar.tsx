// 角色立繪：純 SVG 程式碼繪製 21 個角色的符號圖形，無圖片檔、無 AI 生成圖、無外部依賴。
// 符號美學：單色底圓 + 點綴色線條，48～64px。
import type { ReactNode } from 'react';
import type { RoleId } from '../../shared/types.js';
import { ROLE_BY_ID } from '../../shared/constants.js';

interface Props {
  roleId: RoleId | null;
  size?: number;
  title?: string;
}

interface Glyph {
  color: string;
  shape: ReactNode;
}

const WOLF = '#f87171';
const GOD = '#c4b5fd';
const VIL = '#86efac';
const THIRD = '#fcd34d';

// 每個符號以 viewBox 0 0 64 64 繪製，線條簡潔、可縮放。
const GLYPHS: Record<RoleId, Glyph> = {
  guard: {
    color: GOD,
    shape: <><path d="M32 12 L48 18 V34 Q48 48 32 54 Q16 48 16 34 V18 Z" fill="none" stroke="currentColor" strokeWidth="3" /><path d="M32 22 V44 M24 32 H40" stroke="currentColor" strokeWidth="3" strokeLinecap="round" /></>,
  },
  werewolf: {
    color: WOLF,
    shape: <><path d="M14 26 L22 12 L30 22 L34 14 L42 22 L50 12 L52 34 Q52 50 32 54 Q12 50 12 34 Z" fill="none" stroke="currentColor" strokeWidth="3" /><circle cx="25" cy="34" r="2.5" fill="currentColor" /><circle cx="39" cy="34" r="2.5" fill="currentColor" /><path d="M26 43 Q32 47 38 43" stroke="currentColor" strokeWidth="2.5" fill="none" /></>,
  },
  witch: {
    color: GOD,
    shape: <><path d="M18 30 H46 L40 50 H24 Z" fill="none" stroke="currentColor" strokeWidth="3" /><path d="M32 10 V24 M26 16 H38" stroke="currentColor" strokeWidth="3" strokeLinecap="round" /><circle cx="32" cy="36" r="4" fill="currentColor" /></>,
  },
  seer: {
    color: GOD,
    shape: <><circle cx="32" cy="32" r="18" fill="none" stroke="currentColor" strokeWidth="3" /><circle cx="32" cy="32" r="7" fill="currentColor" /><path d="M32 8 V14 M32 50 V56 M8 32 H14 M50 32 H56" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" /></>,
  },
  hunter: {
    color: GOD,
    shape: <><circle cx="32" cy="32" r="17" fill="none" stroke="currentColor" strokeWidth="3" /><circle cx="32" cy="32" r="9" fill="none" stroke="currentColor" strokeWidth="2" /><path d="M32 10 V54 M10 32 H54" stroke="currentColor" strokeWidth="2" /></>,
  },
  villager: {
    color: VIL,
    shape: <><path d="M14 44 Q14 28 32 28 Q50 28 50 44 Z" fill="none" stroke="currentColor" strokeWidth="3" /><circle cx="32" cy="20" r="8" fill="none" stroke="currentColor" strokeWidth="3" /></>,
  },
  idiot: {
    color: GOD,
    shape: <><circle cx="32" cy="32" r="18" fill="none" stroke="currentColor" strokeWidth="3" /><path d="M22 26 L29 32 L22 38 M42 26 L35 32 L42 38" stroke="currentColor" strokeWidth="3" fill="none" strokeLinecap="round" /><circle cx="26" cy="44" r="2" fill="currentColor" /><circle cx="38" cy="44" r="2" fill="currentColor" /></>,
  },
  knight: {
    color: GOD,
    shape: <><path d="M18 16 H46 L42 46 Q32 54 22 46 Z" fill="none" stroke="currentColor" strokeWidth="3" /><path d="M32 22 V42 M26 30 H38" stroke="currentColor" strokeWidth="3" strokeLinecap="round" /></>,
  },
  bear: {
    color: GOD,
    shape: <><circle cx="20" cy="22" r="6" fill="none" stroke="currentColor" strokeWidth="3" /><circle cx="44" cy="22" r="6" fill="none" stroke="currentColor" strokeWidth="3" /><circle cx="32" cy="34" r="18" fill="none" stroke="currentColor" strokeWidth="3" /><circle cx="26" cy="32" r="2.5" fill="currentColor" /><circle cx="38" cy="32" r="2.5" fill="currentColor" /><ellipse cx="32" cy="41" rx="4" ry="3" fill="currentColor" /></>,
  },
  elder: {
    color: GOD,
    shape: <><path d="M20 50 Q20 22 32 22 Q44 22 44 50" fill="none" stroke="currentColor" strokeWidth="3" /><path d="M16 20 Q32 10 48 20" stroke="currentColor" strokeWidth="3" fill="none" strokeLinecap="round" /><path d="M26 40 H38" stroke="currentColor" strokeWidth="2.5" /></>,
  },
  crow: {
    color: GOD,
    shape: <><path d="M10 38 Q22 22 34 30 Q44 20 54 30 L44 44 Q32 52 20 44 Z" fill="none" stroke="currentColor" strokeWidth="3" /><circle cx="40" cy="31" r="2.5" fill="currentColor" /><path d="M50 29 L58 27 L52 34" fill="currentColor" /></>,
  },
  white_wolf_king: {
    color: WOLF,
    shape: <><path d="M14 26 L22 10 L30 22 L34 12 L42 22 L50 10 L52 34 Q52 50 32 54 Q12 50 12 34 Z" fill="none" stroke="currentColor" strokeWidth="3" /><path d="M26 16 L32 8 L38 16" stroke="currentColor" strokeWidth="2.5" fill="none" /><circle cx="25" cy="34" r="2.5" fill="currentColor" /><circle cx="39" cy="34" r="2.5" fill="currentColor" /></>,
  },
  wolf_beauty: {
    color: WOLF,
    shape: <><path d="M14 28 L22 14 L30 24 L34 16 L42 24 L50 14 L52 36 Q52 50 32 54 Q12 50 12 36 Z" fill="none" stroke="currentColor" strokeWidth="3" /><path d="M32 30 Q26 38 32 44 Q38 38 32 30 Z" fill="currentColor" /></>,
  },
  wolf_king: {
    color: WOLF,
    shape: <><path d="M14 26 L22 12 L30 22 L34 14 L42 22 L50 12 L52 34 Q52 50 32 54 Q12 50 12 34 Z" fill="none" stroke="currentColor" strokeWidth="3" /><path d="M20 14 L32 6 L44 14" stroke="currentColor" strokeWidth="3" fill="none" strokeLinecap="round" /><circle cx="26" cy="34" r="2.5" fill="currentColor" /><circle cx="38" cy="34" r="2.5" fill="currentColor" /></>,
  },
  hidden_wolf: {
    color: WOLF,
    shape: <><circle cx="32" cy="32" r="18" fill="none" stroke="currentColor" strokeWidth="3" /><path d="M20 32 Q32 20 44 32" stroke="currentColor" strokeWidth="2.5" fill="none" /><path d="M22 40 Q32 46 42 40" stroke="currentColor" strokeWidth="2.5" fill="none" strokeDasharray="4 4" /></>,
  },
  vote_villager: {
    color: VIL,
    shape: <><path d="M14 44 Q14 28 32 28 Q50 28 50 44 Z" fill="none" stroke="currentColor" strokeWidth="3" /><circle cx="32" cy="20" r="8" fill="none" stroke="currentColor" strokeWidth="3" /><path d="M44 12 H56 M50 8 V16" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" /></>,
  },
  detective_villager: {
    color: VIL,
    shape: <><circle cx="28" cy="28" r="12" fill="none" stroke="currentColor" strokeWidth="3" /><path d="M37 37 L52 52" stroke="currentColor" strokeWidth="4" strokeLinecap="round" /><circle cx="28" cy="28" r="4" fill="currentColor" /></>,
  },
  substitute_villager: {
    color: VIL,
    shape: <><path d="M14 44 Q14 28 32 28 Q50 28 50 44 Z" fill="none" stroke="currentColor" strokeWidth="3" /><circle cx="32" cy="20" r="8" fill="none" stroke="currentColor" strokeWidth="3" /><path d="M32 34 V44" stroke="currentColor" strokeWidth="2.5" /></>,
  },
  cupid: {
    color: THIRD,
    shape: <><path d="M32 46 C10 32 14 16 24 16 C29 16 32 21 32 24 C32 21 35 16 40 16 C50 16 54 32 32 46 Z" fill="currentColor" /><path d="M12 50 Q22 44 30 48 M52 50 Q42 44 34 48" stroke="currentColor" strokeWidth="2.5" fill="none" /></>,
  },
  jailer: {
    color: GOD,
    shape: <><rect x="16" y="14" width="32" height="38" rx="3" fill="none" stroke="currentColor" strokeWidth="3" /><path d="M26 14 V52 M38 14 V52 M16 30 H48 M16 42 H48" stroke="currentColor" strokeWidth="2.5" /><circle cx="32" cy="36" r="2.5" fill="currentColor" /></>,
  },
  ghost: {
    color: GOD,
    shape: <><path d="M18 46 V28 Q18 12 32 12 Q46 12 46 28 V46 L40 42 L34 46 L28 42 L22 46 Z" fill="none" stroke="currentColor" strokeWidth="3" /><circle cx="26" cy="30" r="2.5" fill="currentColor" /><circle cx="38" cy="30" r="2.5" fill="currentColor" /><path d="M28 38 Q32 41 36 38" stroke="currentColor" strokeWidth="2" fill="none" /></>,
  },
};

export default function RoleAvatar({ roleId, size = 56, title }: Props) {
  const glyph = roleId === null ? null : GLYPHS[roleId];
  const label = title ?? (roleId === null ? '等待發牌' : ROLE_BY_ID[roleId].name);
  return (
    <svg
      className="role-avatar"
      width={size}
      height={size}
      viewBox="0 0 64 64"
      role="img"
      aria-label={label}
      style={{ color: glyph?.color ?? '#8b9bb0' }}
    >
      <circle cx="32" cy="32" r="30" fill="#151b24" stroke={glyph?.color ?? '#2c3949'} strokeWidth="2" />
      {glyph ? glyph.shape : (
        <text x="32" y="42" textAnchor="middle" fontSize="26" fill="currentColor" fontWeight="700">?</text>
      )}
    </svg>
  );
}
