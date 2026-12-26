import { useState, type ReactNode } from 'react';
import type { PublicState } from '../../shared/types.js';
import Logo from '../components/Logo.js';
import RoomLogo from '../components/RoomLogo.js';
import { GiftBox, LightString, SantaHat, Wreath, XmasTree } from '../components/Christmas.js';
import { isChristmasSeason } from '../theme.js';

interface Props {
  state: PublicState;
  onEnterWolf: () => void;
  onEnterUndercover: () => void;
  onEnterMonopoly: () => void;
  onLeaveRoom: () => void;
  onShowCopyright?: () => void;
  muteButton?: ReactNode;
}

// V13 遊戲室：上下滑動挑遊戲。狼人殺卡是夜晚場景主視覺（月亮、松林、
// 大狼頭立繪）；即將推出卡只寫「即將推出」，用不同色場景剪影撐設計感，
// 按了搖晃＋提示但不進場。
const COMING = [
  { id: 'soon-3', cls: 'game-card-soon-3' },
] as const;

/** 誰是臥底場景：三張臉孔剪影＋中間一張戴面具，實色跟主題走。 */
function UndercoverScene() {
  return (
    <span className="game-scene game-scene-soon" aria-hidden="true">
      <svg viewBox="0 0 400 130" preserveAspectRatio="xMidYMid slice" className="game-scene-svg">
        <rect width="400" height="130" fill="var(--scene-sky)" />
        <path d="M60 24 L63 32 L71 32 L65 37 L67 45 L60 40 L53 45 L55 37 L49 32 L57 32 Z" fill="var(--scene-star)" />
        <path d="M0 130 L0 104 L90 84 L190 106 L290 82 L400 100 L400 130 Z" fill="var(--scene-forest)" />
        {/* 左臉 */}
        <circle cx="120" cy="62" r="34" fill="var(--scene-mountain)" />
        <circle cx="108" cy="56" r="5" fill="var(--scene-sky)" />
        <circle cx="132" cy="56" r="5" fill="var(--scene-sky)" />
        <path d="M106 78 L134 78 L120 88 Z" fill="var(--scene-sky)" />
        {/* 中間面具臉（臥底） */}
        <circle cx="210" cy="54" r="40" fill="var(--god)" />
        <path d="M172 44 L248 44 L238 68 L210 60 L182 68 Z" fill="var(--on-god)" />
        <circle cx="194" cy="54" r="5" fill="var(--god)" />
        <circle cx="226" cy="54" r="5" fill="var(--god)" />
        <path d="M196 82 L224 82 L210 92 Z" fill="var(--on-god)" />
        {/* 右臉 */}
        <circle cx="300" cy="62" r="34" fill="var(--scene-mountain)" />
        <circle cx="288" cy="56" r="5" fill="var(--scene-sky)" />
        <circle cx="312" cy="56" r="5" fill="var(--scene-sky)" />
        <path d="M286 78 L314 78 L300 88 Z" fill="var(--scene-sky)" />
        {isChristmasSeason() && (
          <>
            <path d="M0 130 L0 116 Q100 104 200 114 Q300 124 400 112 L400 130 Z" fill="var(--xmas-snow)" />
            <SantaHat transform="translate(112 40) rotate(-12) scale(0.72)" />
            <SantaHat transform="translate(204 40) rotate(10) scale(0.75)" />
            <SantaHat transform="translate(292 40) rotate(-8) scale(0.72)" />
            <circle cx="52" cy="40" r="3" fill="var(--xmas-snow)" />
            <circle cx="352" cy="30" r="3" fill="var(--xmas-snow)" />
          </>
        )}
      </svg>
    </span>
  );
}

/** 大富翁場景：環形棋盤俯視＋骰子＋房子，實色跟主題走。 */
function MonopolyScene() {
  const cells: [number, number][] = [];
  for (let i = 0; i < 8; i += 1) cells.push([250 + i * 18, 96]);
  for (let i = 0; i < 5; i += 1) cells.push([376, 78 - i * 18]);
  for (let i = 0; i < 8; i += 1) cells.push([376 - i * 18, 6]);
  for (let i = 0; i < 5; i += 1) cells.push([250, 24 + i * 18]);
  const groupColors = ['var(--good)', 'var(--primary)', 'var(--danger)', 'var(--god)', 'var(--warn)', 'var(--link)'];
  return (
    <span className="game-scene game-scene-soon" aria-hidden="true">
      <svg viewBox="0 0 400 130" preserveAspectRatio="xMidYMid slice" className="game-scene-svg">
        <rect width="400" height="130" fill="var(--scene-sky)" />
        <path d="M0 130 L0 104 L90 84 L190 106 L290 82 L400 100 L400 130 Z" fill="var(--scene-forest)" />
        {/* 房子 */}
        <path d="M52 96 L52 62 L88 38 L124 62 L124 96 Z" fill="var(--scene-mountain)" />
        <path d="M42 64 L88 32 L134 64 L122 64 L88 42 L54 64 Z" fill="var(--danger)" />
        <rect x="78" y="72" width="20" height="24" fill="var(--scene-sky)" />
        {/* 骰子 */}
        <rect x="146" y="52" width="52" height="52" rx="10" fill="var(--panel)" />
        <circle cx="160" cy="66" r="6" fill="var(--danger)" />
        <circle cx="184" cy="66" r="6" fill="var(--ink)" />
        <circle cx="172" cy="78" r="6" fill="var(--ink)" />
        <circle cx="160" cy="90" r="6" fill="var(--ink)" />
        <circle cx="184" cy="90" r="6" fill="var(--danger)" />
        {/* 環形棋盤格 */}
        {cells.map(([x, y], i) => (
          <rect key={i} x={x} y={y} width="16" height="16" rx="3"
            fill={i % 4 === 0 ? groupColors[Math.floor(i / 4) % groupColors.length] : 'var(--panel)'} />
        ))}
        {isChristmasSeason() && (
          <>
            <path d="M0 130 L0 118 Q120 106 240 116 Q330 122 400 114 L400 130 Z" fill="var(--xmas-snow)" />
            <path d="M42 64 L88 32 L134 64 L122 64 L88 42 L54 64 Z" fill="var(--xmas-snow)" />
            <Wreath transform="translate(88 84) scale(0.62)" />
            <XmasTree transform="translate(216 124) scale(0.78)" />
            <GiftBox transform="translate(34 126) scale(0.62)" />
          </>
        )}
      </svg>
    </span>
  );
}

/** 狼人殺卡場景：夜空、殘月、星、遠山、松林剪影，狼頭立繪壓在右側。 */
function WolfScene() {
  return (
    <span className="game-scene" aria-hidden="true">
      <svg viewBox="0 0 400 220" preserveAspectRatio="xMidYMin slice" className="game-scene-svg">
        <rect width="400" height="220" fill="var(--scene-sky)" />
        <circle cx="330" cy="46" r="30" fill="var(--logo-accent)" />
        <circle cx="346" cy="36" r="25" fill="var(--scene-sky)" />
        <path d="M52 34 L55 42 L63 42 L57 47 L59 55 L52 50 L45 55 L47 47 L41 42 L49 42 Z" fill="var(--scene-star)" />
        <path d="M120 22 L122 28 L128 28 L123 32 L124 38 L120 34 L116 38 L117 32 L112 28 L118 28 Z" fill="var(--scene-star)" />
        <path d="M210 52 L212 57 L217 57 L213 60 L214 65 L210 62 L206 65 L207 60 L203 57 L208 57 Z" fill="var(--scene-star)" />
        {/* 遠山 */}
        <path d="M0 150 L70 96 L130 138 L190 92 L260 142 L330 104 L400 148 L400 220 L0 220 Z" fill="var(--scene-mountain)" />
        {/* 松林剪影 */}
        <path d="M0 220 L0 176 L18 176 L8 150 L24 150 L14 124 L34 152 L24 152 L38 176 L52 176 L42 146 L58 146 L48 120 L68 148 L58 148 L72 176 L400 176 L400 220 Z" fill="var(--scene-forest)" />
        <path d="M330 220 L330 184 L344 184 L335 160 L350 160 L341 136 L359 162 L350 162 L362 184 L376 184 L367 158 L382 158 L373 134 L391 160 L382 160 L394 184 L400 184 L400 220 Z" fill="var(--scene-forest)" />
        {isChristmasSeason() && (
          <>
            <path d="M0 220 L0 196 Q90 182 190 194 Q300 206 400 192 L400 220 Z" fill="var(--xmas-snow)" />
            <XmasTree transform="translate(52 208) scale(1.05)" />
            <XmasTree transform="translate(150 214) scale(0.72)" />
            <GiftBox transform="translate(104 216) scale(0.8)" />
            <GiftBox transform="translate(238 218) scale(0.62)" box="var(--xmas-pine)" ribbon="var(--xmas-red-bright)" />
            <circle cx="90" cy="60" r="3.4" fill="var(--xmas-snow)" />
            <circle cx="180" cy="40" r="3" fill="var(--xmas-snow)" />
            <circle cx="262" cy="76" r="3.4" fill="var(--xmas-snow)" />
          </>
        )}
      </svg>
      <span className="game-scene-logo"><Logo size={168} /></span>
    </span>
  );
}

/** 即將推出卡場景：色塊夜空＋大問號月亮＋剪影山丘，只寫即將推出。 */
function SoonScene() {
  return (
    <span className="game-scene game-scene-soon" aria-hidden="true">
      <svg viewBox="0 0 400 130" preserveAspectRatio="xMidYMid slice" className="game-scene-svg">
        {/* 全部實色、跟著當前主題色票走，不用透明度疊色（會濛） */}
        <rect width="400" height="130" fill="var(--scene-sky)" />
        <circle cx="322" cy="42" r="34" fill="currentColor" />
        <text x="322" y="60" textAnchor="middle" fontSize="48" fontWeight="900" fill="var(--soon-on, #fff)">?</text>
        <path d="M60 28 L63 36 L71 36 L65 41 L67 49 L60 44 L53 49 L55 41 L49 36 L57 36 Z" fill="var(--scene-star)" />
        <path d="M150 18 L152 24 L158 24 L153 28 L154 34 L150 30 L146 34 L147 28 L142 24 L148 24 Z" fill="var(--scene-star)" />
        <path d="M0 130 L0 92 L80 62 L150 92 L230 58 L310 94 L400 70 L400 130 Z" fill="var(--scene-mountain)" />
        <path d="M0 130 L0 108 L90 88 L190 110 L290 86 L400 104 L400 130 Z" fill="var(--scene-forest)" />
        {isChristmasSeason() && (
          <>
            <path d="M0 130 L0 118 Q110 106 220 116 Q320 124 400 114 L400 130 Z" fill="var(--xmas-snow)" />
            <XmasTree transform="translate(120 128) scale(0.92)" />
            <GiftBox transform="translate(180 128) scale(0.72)" />
            <GiftBox transform="translate(226 130) scale(0.55)" box="var(--xmas-pine)" ribbon="var(--xmas-snow)" />
            <Wreath transform="translate(322 42) scale(1.15)" />
          </>
        )}
      </svg>
    </span>
  );
}

export default function GameHub({ state, onEnterWolf, onEnterUndercover, onEnterMonopoly, onLeaveRoom, onShowCopyright, muteButton }: Props) {
  // V20：只算已進入狼人殺等待大廳的其他玩家（伺服端 projectStateFor 計算），
  // 不把自己與還在主頁選遊戲的人算進去。
  const waiting = state.wolfLobbyWaitingCount ?? 0;
  // DY：未入座摘要 phase 已粗化，是否對局中以 wolfInGame 為準（舊狀態 fallback phase）。
  const inGame = state.wolfInGame ?? state.phase !== 'WAITING';
  const [shaking, setShaking] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const pokeComing = (id: string) => {
    setShaking(id);
    window.setTimeout(() => setShaking((cur) => (cur === id ? null : cur)), 450);
  };

  return (
    <div className="view view-hub">
      <header className="hub-head">
        <div className="hub-head-main">
          <RoomLogo size={56} className="hub-logo" />
          <div className="hub-head-text">
            <h1 className="hub-title">{'遊戲室'}</h1>
          </div>
        </div>
        <div className="view-head-actions">
          {muteButton}
          <button type="button" className="btn btn-small btn-ghost" onClick={() => { if (window.confirm('登出並離開遊戲室？')) onLeaveRoom(); }}>登出</button>
        </div>
      </header>
      <LightString className="hub-lights" />

      {notice && <button type="button" className="hub-notice" aria-label={`通知：${notice}，點擊關閉`} onClick={() => setNotice(null)}>{notice}</button>}

      <div className="hub-scroll" aria-label="遊戲列表，上下滑動選擇">
        <button type="button" className="game-card game-card-wolf" onClick={onEnterWolf}>
          <LightString className="game-card-lights" />
          <WolfScene />
          <span className="game-card-body">
            <span className="game-card-tag">{inGame ? '對局進行中' : waiting > 0 ? `${waiting} 人在大廳等你` : '現在可開局'}</span>
            <span className="game-card-name">狼人殺</span>
            <span className="game-card-desc"><span>找狼、跳預言家、投票放逐。</span><span>真人＋AI 陪玩，5～10 人派對局。</span></span>
            <span className="game-card-cta">{inGame ? '回到對局 →' : '進入大廳 →'}</span>
          </span>
        </button>

        <button type="button" className="game-card game-card-coming game-card-soon-1" onClick={onEnterUndercover}>
          <LightString className="game-card-lights" />
          <UndercoverScene />
          <span className="game-card-body game-card-body-soon">
            <span className="game-card-tag">{state.ucInGame ? '對局進行中' : state.ucLobbyWaitingCount > 0 ? `${state.ucLobbyWaitingCount} 人在大廳等你` : '現在可開局'}</span>
            <span className="game-card-name">誰是臥底</span>
            <span className="game-card-desc"><span>一人拿到不一樣的詞，描述、抓人、裝沒事。</span><span>真人＋AI 陪玩，4～10 人。</span></span>
            <span className="game-card-cta">{state.ucInGame ? '回到對局 →' : '進入大廳 →'}</span>
            <span className="game-card-beta">Beta 測試版</span>
          </span>
        </button>

        <button type="button" className="game-card game-card-coming game-card-soon-2" onClick={onEnterMonopoly}>
          <LightString className="game-card-lights" />
          <MonopolyScene />
          <span className="game-card-body game-card-body-soon">
            <span className="game-card-tag">{state.mpInGame ? '對局進行中' : state.mpLobbyWaitingCount > 0 ? `${state.mpLobbyWaitingCount} 人在大廳等你` : '現在可開局'}</span>
            <span className="game-card-name">大富翁</span>
            <span className="game-card-desc"><span>買地、蓋房、收租金，讓對手破產。</span><span>真人＋AI 陪玩，2～6 人。</span></span>
            <span className="game-card-cta">{state.mpInGame ? '回到對局 →' : '進入大廳 →'}</span>
            <span className="game-card-beta">Beta 測試版</span>
          </span>
        </button>

        {COMING.map((g) => (
          <button
            key={g.id}
            type="button"
            aria-label="即將推出"
            className={`game-card game-card-coming ${g.cls}${shaking === g.id ? ' is-shaking' : ''}`}
            onClick={() => pokeComing(g.id)}
          >
            <LightString className="game-card-lights" />
          <SoonScene />
            <span className="game-card-body game-card-body-soon">
              <span className="game-card-soon-kicker">COMING SOON</span>
              <span className="game-card-name">即將推出</span>
            </span>
          </button>
        ))}
        {onShowCopyright && (
          <button type="button" className="copyright-link hub-copyright" onClick={onShowCopyright}>版權聲明</button>
        )}
      </div>
    </div>
  );
}
