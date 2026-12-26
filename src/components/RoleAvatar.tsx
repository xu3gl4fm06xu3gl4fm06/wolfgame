// V10 角色立繪：全部改成 LOGO 設計語言——幾何多邊形、實色填滿、圓盤底、
// 尖耳/怒眉/獠牙等共同造型，但每個角色各有明顯不同的輪廓與道具，一眼可辨。
// 純原創 SVG，無圖片檔、無 AI 生成圖；顏色走主題變數＋陣營色，隨 8 種主題適配。
import type { ReactNode } from 'react';
import type { RoleId } from '../../shared/types.js';
import { ROLE_BY_ID } from '../../shared/constants.js';
import { SantaHat, Scarf } from './Christmas.js';
import { isChristmasSeason } from '../theme.js';

interface Props {
  roleId: RoleId | null;
  size?: number;
  title?: string;
}

const DISC = 'var(--logo-disc)';
const FUR = 'var(--logo-fur)';
const MUZ = 'var(--logo-muzzle)';
const ACC = 'var(--logo-accent)';
const EYE = 'var(--logo-eye)';
const GOD = 'var(--god)';
const GOOD = 'var(--good)';
const WARN = 'var(--warn)';
const WHITE = '#ffffff';

/** 狼頭基底（同 LOGO 造型，viewBox 0 0 96 96），children 疊加區分狼系角色。 */
function WolfHead({
  fur = FUR,
  eye = EYE,
  fang = true,
  children,
}: {
  fur?: string;
  eye?: string;
  fang?: boolean;
  children?: ReactNode;
}) {
  return (
    <>
      <path
        d="M25 10 L38 28 L48 23 L58 28 L71 10 L73 35 L79 46 L69 51 L75 64 L61 67 L55 80 L48 85 L41 80 L35 67 L21 64 L27 51 L17 46 L23 35 Z"
        fill={fur}
      />
      <path d="M29 20 L36 30 L29 33 Z" fill={eye} />
      <path d="M67 20 L60 30 L67 33 Z" fill={eye} />
      <path d="M28 43 L43 47 L41 51 L30 49 Z" fill={DISC} />
      <path d="M68 43 L53 47 L55 51 L66 49 Z" fill={DISC} />
      <path d="M31 50 L42 52 L32 55 Z" fill={eye} />
      <path d="M65 50 L54 52 L64 55 Z" fill={eye} />
      <path d="M38 57 L58 57 L53 71 L48 74 L43 71 Z" fill={MUZ} />
      <path d="M42 59 L54 59 L48 67 Z" fill={DISC} />
      <path d="M36 70 Q48 77 60 70 L58 75 Q48 80 38 75 Z" fill={DISC} />
      <path d="M40 74 L45 75 L41 82 Z" fill={WHITE} />
      {fang && <path d="M50 74 L62 73 L54 92 Z" fill={WHITE} />}
      {children}
    </>
  );
}

/** 人臉基底：幾何臉＋肩膀，children（帽子/道具/鬍子）區分神職與村民。 */
function Human({
  clothes = ACC,
  eyes = 'dot',
  mouth = 'smile',
  children,
}: {
  clothes?: string;
  eyes?: 'dot' | 'slit' | 'x' | 'closed';
  mouth?: 'smile' | 'flat' | 'open' | 'tongue';
  children?: ReactNode;
}) {
  return (
    <>
      <path d="M18 94 L28 78 L68 78 L78 94 Z" fill={clothes} />
      <path d="M30 30 L66 30 L70 52 L59 74 L37 74 L26 52 Z" fill={FUR} />
      {eyes === 'dot' && (
        <>
          <circle cx="39" cy="51" r="3" fill={DISC} />
          <circle cx="57" cy="51" r="3" fill={DISC} />
        </>
      )}
      {eyes === 'slit' && (
        <>
          <path d="M33 50 L45 52 L34 55 Z" fill={DISC} />
          <path d="M63 50 L51 52 L62 55 Z" fill={DISC} />
        </>
      )}
      {eyes === 'x' && (
        <>
          <path d="M34 46 L44 56 L41 59 L31 49 Z M44 46 L34 56 L31 53 L41 43 Z" fill={DISC} />
          <path d="M52 46 L62 56 L59 59 L49 49 Z M62 46 L52 56 L49 53 L59 43 Z" fill={DISC} />
        </>
      )}
      {eyes === 'closed' && (
        <>
          <path d="M33 51 Q39 55 45 51 L45 54 Q39 58 33 54 Z" fill={DISC} />
          <path d="M51 51 Q57 55 63 51 L63 54 Q57 58 51 54 Z" fill={DISC} />
        </>
      )}
      <path d="M48 55 L51 62 L45 62 Z" fill={MUZ} />
      {mouth === 'smile' && <path d="M40 66 Q48 72 56 66 L54 70 Q48 74 42 70 Z" fill={DISC} />}
      {mouth === 'flat' && <path d="M41 68 L55 68 L55 71 L41 71 Z" fill={DISC} />}
      {mouth === 'open' && <path d="M41 65 L55 65 L52 73 L44 73 Z" fill={DISC} />}
      {mouth === 'tongue' && (
        <>
          <path d="M40 65 Q48 71 56 65 L54 69 Q48 73 42 69 Z" fill={DISC} />
          <path d="M45 69 L52 69 L50 77 L46 77 Z" fill={EYE} />
        </>
      )}
      {children}
    </>
  );
}

const ART: Record<RoleId, ReactNode> = {
  guard: (
    <Human clothes={GOD} eyes="slit" mouth="flat">
      <path d="M26 36 L30 16 L48 10 L66 16 L70 36 L62 30 L34 30 Z" fill={GOD} />
      <path d="M44 10 L52 10 L50 24 L46 24 Z" fill={ACC} />
      <path d="M48 72 L58 76 L58 84 Q58 90 48 92 Q38 90 38 84 L38 76 Z" fill={ACC} />
      <path d="M46 76 L50 76 L50 85 L46 85 Z" fill={DISC} />
    </Human>
  ),
  werewolf: (
    <WolfHead>
      <path d="M64 52 L72 62 L69 64 L61 54 Z" fill={EYE} />
    </WolfHead>
  ),
  witch: (
    <Human clothes={GOD} eyes="slit">
      <path d="M48 2 L62 30 L34 30 Z" fill={GOD} />
      <path d="M24 34 L72 34 L66 40 L30 40 Z" fill={GOD} />
      <path d="M40 24 L56 24 L58 30 L38 30 Z" fill={ACC} />
      <circle cx="70" cy="76" r="9" fill={GOOD} />
      <path d="M66 64 L74 64 L72 70 L68 70 Z" fill={MUZ} />
      <circle cx="67" cy="73" r="2.4" fill={WHITE} />
    </Human>
  ),
  seer: (
    <Human clothes={GOD} eyes="closed" mouth="flat">
      <path d="M27 36 Q30 14 48 14 Q66 14 69 36 L60 29 L36 29 Z" fill={GOD} />
      <path d="M48 18 L54 27 L48 34 L42 27 Z" fill={ACC} />
      <circle cx="48" cy="26" r="2.6" fill={DISC} />
      <circle cx="74" cy="76" r="10" fill={ACC} />
      <path d="M69 70 L76 66 L74 74 Z" fill={WHITE} />
      <path d="M66 86 L82 86 L78 92 L70 92 Z" fill={DISC} />
    </Human>
  ),
  hunter: (
    <Human clothes={GOD} eyes="slit" mouth="flat">
      <path d="M28 34 Q30 16 48 16 Q66 16 68 34 L28 34 Z" fill={GOOD} />
      <path d="M58 32 L82 36 L80 41 L58 38 Z" fill={GOOD} />
      <circle cx="70" cy="76" r="11" fill={DISC} />
      <circle cx="70" cy="76" r="6" fill={ACC} />
      <circle cx="70" cy="76" r="2.4" fill={DISC} />
      <path d="M70 62 L72 68 L68 68 Z M70 90 L72 84 L68 84 Z M56 76 L62 78 L62 74 Z M84 76 L78 78 L78 74 Z" fill={ACC} />
    </Human>
  ),
  villager: (
    <Human clothes={GOOD}>
      <path d="M32 32 Q36 16 48 16 Q60 16 64 32 Z" fill={WARN} />
      <path d="M16 36 Q48 26 80 36 L76 42 Q48 34 20 42 Z" fill={WARN} />
      <path d="M32 30 L64 30 L64 35 L32 35 Z" fill={ACC} />
    </Human>
  ),
  idiot: (
    <Human clothes={GOD} eyes="x" mouth="tongue">
      <path d="M30 32 Q16 14 26 8 Q36 14 40 28 Z" fill={EYE} />
      <path d="M66 32 Q80 14 70 8 Q60 14 56 28 Z" fill={ACC} />
      <path d="M40 28 Q48 8 56 28 L48 33 Z" fill={WARN} />
      <circle cx="25" cy="10" r="4.5" fill={WARN} />
      <circle cx="71" cy="10" r="4.5" fill={EYE} />
      <circle cx="48" cy="12" r="4" fill={WHITE} />
      <circle cx="48" cy="61" r="4" fill={EYE} />
    </Human>
  ),
  knight: (
    <>
      <path d="M18 94 L28 78 L68 78 L78 94 Z" fill={GOD} />
      <path d="M28 78 L30 22 L48 12 L66 22 L68 78 L56 70 L40 70 Z" fill={MUZ} />
      <path d="M48 12 Q58 2 68 8 Q58 12 54 20 Z" fill={EYE} />
      <path d="M34 40 L62 40 L62 47 L34 47 Z" fill={DISC} />
      <path d="M38 42 L45 42 L45 45 L38 45 Z M51 42 L58 42 L58 45 L51 45 Z" fill={ACC} />
      <path d="M45 54 L51 54 L51 66 L45 66 Z" fill={DISC} />
      <path d="M76 30 L80 26 L74 66 L70 64 Z" fill={WHITE} />
      <path d="M64 62 L78 58 L79 63 L65 67 Z" fill={WARN} />
    </>
  ),
  bear: (
    <>
      <circle cx="27" cy="24" r="11" fill={MUZ} />
      <circle cx="69" cy="24" r="11" fill={MUZ} />
      <circle cx="27" cy="24" r="5" fill={DISC} />
      <circle cx="69" cy="24" r="5" fill={DISC} />
      <path d="M22 44 L30 24 L66 24 L74 44 L68 72 L48 84 L28 72 Z" fill={MUZ} />
      <circle cx="37" cy="46" r="3.4" fill={DISC} />
      <circle cx="59" cy="46" r="3.4" fill={DISC} />
      <path d="M34 58 Q48 50 62 58 Q64 72 48 76 Q32 72 34 58 Z" fill={FUR} />
      <path d="M41 58 L55 58 L48 66 Z" fill={DISC} />
      <path d="M40 73 Q48 77 56 73 L54 76 Q48 79 42 76 Z" fill={DISC} />
      <path d="M52 74 L58 73 L54 82 Z" fill={WHITE} />
    </>
  ),
  elder: (
    <Human clothes={GOD} eyes="closed" mouth="flat">
      <path d="M28 34 Q34 16 48 16 Q62 16 68 34 L60 27 Q48 22 36 27 Z" fill={WHITE} />
      <path d="M32 44 L44 46 L43 50 L33 49 Z M64 44 L52 46 L53 50 L63 49 Z" fill={WHITE} />
      <path d="M30 58 L66 58 L60 88 L48 94 L36 88 Z" fill={WHITE} />
      <path d="M40 66 L56 66 L54 70 L42 70 Z" fill={MUZ} />
      <circle cx="74" cy="74" r="11" fill={EYE} />
      <path d="M67 67 L81 81 L78 84 L64 70 Z" fill={WHITE} />
    </Human>
  ),
  crow: (
    <>
      <path d="M30 20 L44 8 L46 22 L58 10 L60 26 L72 34 L64 48 L70 62 L54 66 L50 84 L40 68 L24 62 L30 46 L20 34 Z" fill={GOD} />
      <path d="M58 38 L86 46 L60 56 Z" fill={WARN} />
      <circle cx="50" cy="40" r="5" fill={EYE} />
      <circle cx="50" cy="40" r="2" fill={WHITE} />
      <path d="M34 58 Q44 66 56 60 L50 72 Q40 70 34 58 Z" fill={DISC} />
      <path d="M24 78 Q14 66 22 54 Q30 66 30 80 Z" fill={GOD} />
    </>
  ),
  white_wolf_king: (
    <WolfHead fur={WHITE} eye={ACC}>
      <path d="M32 16 L38 4 L46 13 L52 3 L58 13 L65 5 L64 18 L33 18 Z" fill={WARN} />
      <circle cx="79" cy="18" r="8" fill={ACC} />
      <circle cx="84" cy="14" r="6.5" fill={DISC} />
    </WolfHead>
  ),
  wolf_beauty: (
    <WolfHead>
      <path d="M28 44 L22 38 L32 40 Z M66 44 L72 38 L62 40 Z" fill={DISC} />
      <circle cx="70" cy="20" r="6" fill={EYE} />
      <circle cx="79" cy="25" r="5.5" fill={EYE} />
      <circle cx="76" cy="13" r="5.5" fill={EYE} />
      <circle cx="74" cy="20" r="3.4" fill={WARN} />
      <path d="M40 72 Q48 68 56 72 Q48 78 40 72 Z" fill={EYE} />
    </WolfHead>
  ),
  wolf_king: (
    <WolfHead>
      <path d="M30 15 L36 3 L44 12 L50 2 L56 12 L63 4 L63 17 L31 17 Z" fill={WARN} />
      <circle cx="47" cy="10" r="3" fill={EYE} />
      <path d="M30 66 L24 84 L36 76 L40 90 L48 78 L56 90 L60 76 L72 84 L66 66 L58 74 L38 74 Z" fill={MUZ} />
    </WolfHead>
  ),
  hidden_wolf: (
    <WolfHead fang={false}>
      <path d="M20 30 Q24 6 48 6 Q72 6 76 30 L68 24 Q48 14 28 24 Z" fill={GOD} />
      <path d="M48 24 L72 32 L68 58 L54 66 L48 58 Z" fill={FUR} />
      <circle cx="59" cy="47" r="3.4" fill={DISC} />
      <path d="M52 62 Q59 66 65 61 L63 65 Q57 68 53 65 Z" fill={DISC} />
    </WolfHead>
  ),
  vote_villager: (
    <Human clothes={GOOD}>
      <path d="M28 34 Q30 16 48 16 Q66 16 68 34 Z" fill={ACC} />
      <path d="M24 34 L72 34 L78 40 L18 40 Z" fill={DISC} />
      <path d="M62 62 L84 58 L86 80 L64 84 Z" fill={WHITE} />
      <path d="M67 71 L73 77 L82 64 L85 67 L73 83 L64 74 Z" fill={EYE} />
    </Human>
  ),
  detective_villager: (
    <Human clothes={GOOD} eyes="slit">
      <path d="M26 36 Q28 14 48 14 Q68 14 70 36 L60 30 L36 30 Z" fill={MUZ} />
      <path d="M20 38 L76 38 L70 44 L26 44 Z" fill={MUZ} />
      <path d="M28 30 L68 30 L68 36 L28 36 Z" fill={DISC} />
      <circle cx="68" cy="66" r="13" fill={ACC} />
      <circle cx="68" cy="66" r="8.5" fill={WHITE} />
      <path d="M77 76 L88 88 L82 92 L72 80 Z" fill={DISC} />
      <circle cx="68" cy="66" r="3" fill={EYE} />
    </Human>
  ),
  substitute_villager: (
    <Human clothes={GOOD}>
      <path d="M28 36 Q32 18 48 18 Q64 18 68 36 L60 30 L36 30 Z" fill={DISC} />
      <path d="M27 34 L69 34 L69 42 L27 42 Z" fill={WARN} />
      <path d="M32 38 L46 38 L42 34 L50 38 L42 42 L46 38 Z" fill={DISC} />
      <circle cx="74" cy="74" r="11" fill={ACC} />
      <path d="M67 70 L78 70 L75 66 L82 71 L75 76 L78 72 L67 72 Z M81 79 L70 79 L73 83 L66 78 L73 73 L70 77 L81 77 Z" fill={WHITE} />
    </Human>
  ),
  cupid: (
    <Human clothes={WARN} mouth="open">
      <circle cx="32" cy="28" r="8" fill={WARN} />
      <circle cx="48" cy="21" r="9" fill={WARN} />
      <circle cx="64" cy="28" r="8" fill={WARN} />
      <path d="M24 62 Q6 56 10 40 Q22 46 28 54 Z" fill={WHITE} />
      <path d="M72 62 Q90 56 86 40 Q74 46 68 54 Z" fill={WHITE} />
      <path d="M48 88 C32 76 36 64 44 64 C47 64 48 67 48 68 C48 67 49 64 52 64 C60 64 64 76 48 88 Z" fill={EYE} />
      <path d="M26 90 L66 62 L63 58 L24 86 Z" fill={DISC} />
      <path d="M66 62 L58 62 L64 54 Z" fill={ACC} />
    </Human>
  ),
  jailer: (
    <Human clothes={GOD} eyes="slit" mouth="flat">
      <path d="M28 34 Q30 15 48 15 Q66 15 68 34 Z" fill={DISC} />
      <path d="M24 34 L72 34 L76 40 L20 40 Z" fill={DISC} />
      <path d="M48 19 L53 26 L48 31 L43 26 Z" fill={WARN} />
      <path d="M14 52 L20 52 L20 94 L14 94 Z M76 52 L82 52 L82 94 L76 94 Z" fill={MUZ} />
      <circle cx="71" cy="71" r="6" fill={WARN} />
      <circle cx="71" cy="71" r="2.8" fill={DISC} />
      <path d="M75 76 L86 88 L82 91 L78 87 L74 90 L71 86 L75 82 Z" fill={WARN} />
    </Human>
  ),
  ghost: (
    <>
      <path d="M28 88 L28 42 Q28 14 48 14 Q68 14 68 42 L68 88 L58 80 L48 88 L38 80 Z" fill={FUR} />
      <path d="M28 42 Q20 34 14 40 Q20 52 28 54 Z M68 42 Q76 34 82 40 Q76 52 68 54 Z" fill={MUZ} />
      <ellipse cx="39" cy="44" rx="4.5" ry="7" fill={DISC} />
      <ellipse cx="57" cy="44" rx="4.5" ry="7" fill={DISC} />
      <ellipse cx="48" cy="62" rx="5" ry="7" fill={DISC} />
      <path d="M44 58 L49 58 L46 66 Z" fill={WHITE} />
      <circle cx="31" cy="56" r="4" fill={EYE} opacity="0.55" />
      <circle cx="65" cy="56" r="4" fill={EYE} opacity="0.55" />
    </>
  ),
  // V20 輕量模式專用：強盜（眼罩＋錢袋）、搗蛋鬼（歪帽＋交換箭頭）。
  robber: (
    <Human clothes={DISC} eyes="dot" mouth="flat">
      <path d="M27 38 Q28 14 48 14 Q68 14 69 38 L60 30 L36 30 Z" fill={DISC} />
      <path d="M25 44 L71 44 L69 57 L27 57 Z" fill={DISC} />
      <path d="M32 47 L44 47 L43 54 L33 54 Z M52 47 L64 47 L63 54 L53 54 Z" fill={WHITE} />
      <circle cx="38" cy="50.5" r="2.6" fill={DISC} />
      <circle cx="58" cy="50.5" r="2.6" fill={DISC} />
      <path d="M70 66 Q84 72 82 84 Q80 94 70 94 Q60 94 58 84 Q56 72 70 66 Z" fill={WARN} />
      <path d="M64 62 L76 62 L72 69 L68 69 Z" fill={MUZ} />
      <circle cx="70" cy="82" r="5" fill={DISC} />
      <path d="M70 78 L72 82 L70 86 L68 82 Z" fill={WARN} />
    </Human>
  ),
  troublemaker: (
    <Human clothes={WARN} eyes="dot" mouth="open">
      <path d="M30 32 Q24 12 44 10 L62 16 L66 32 L56 26 L38 27 Z" fill={ACC} />
      <path d="M62 16 L84 12 L80 22 L64 24 Z" fill={ACC} />
      <path d="M32 42 L45 45 L44 48 L33 46 Z" fill={DISC} />
      <path d="M51 45 L64 42 L63 46 L52 48 Z" fill={DISC} />
      <circle cx="71" cy="76" r="13" fill={DISC} />
      <path d="M63 70 L76 70 L72 65 L80 71 L72 77 L76 73 L63 73 Z" fill={WHITE} />
      <path d="M79 83 L66 83 L70 88 L62 82 L70 76 L66 80 L79 80 Z" fill={WARN} />
    </Human>
  ),
};

export default function RoleAvatar({ roleId, size = 56, title }: Props) {
  const label = title ?? (roleId === null ? '等待發牌' : ROLE_BY_ID[roleId].name);
  const clipId = `role-disc-${roleId ?? 'none'}`;
  return (
    <svg
      className="role-avatar"
      width={size}
      height={size}
      viewBox="0 0 96 96"
      role="img"
      aria-label={label}
      data-role-avatar={roleId ?? 'none'}
    >
      <defs>
        <clipPath id={clipId}>
          <circle cx="48" cy="48" r="46" />
        </clipPath>
      </defs>
      <circle cx="48" cy="48" r="46" fill={DISC} />
      <g clipPath={`url(#${clipId})`}>
        {roleId === null ? (
          <>
            <path d="M25 10 L38 28 L48 23 L58 28 L71 10 L73 35 L79 46 L69 51 L75 64 L61 67 L55 80 L48 85 L41 80 L35 67 L21 64 L27 51 L17 46 L23 35 Z" fill={MUZ} />
            <path d="M38 44 Q48 36 58 44 Q58 54 48 56 L48 64 L44 64 L44 52 Q52 50 52 45 Q48 41 44 45 L40 48 Z" fill={DISC} />
            <circle cx="46" cy="71" r="3.4" fill={DISC} />
          </>
        ) : (
          ART[roleId]
        )}
        {isChristmasSeason() && (
          <>
            {/* V42 聖誕版：每張立繪都戴聖誕帽＋紅圍巾＋雪點，原立繪保留 */}
            <circle cx="14" cy="34" r="2.6" fill="var(--xmas-snow)" />
            <circle cx="84" cy="44" r="2.6" fill="var(--xmas-snow)" />
            <circle cx="78" cy="18" r="2.2" fill="var(--xmas-snow)" />
            <SantaHat transform="translate(38 28) rotate(-16) scale(0.58)" />
            <Scarf transform="translate(48 86) scale(0.9)" />
          </>
        )}
      </g>
    </svg>
  );
}
