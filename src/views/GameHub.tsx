import { useState, type ReactNode } from 'react';
import type { PublicState } from '../../shared/types.js';
import Logo from '../components/Logo.js';
import RoomLogo from '../components/RoomLogo.js';

interface Props {
  state: PublicState;
  onEnterWolf: () => void;
  onLeaveRoom: () => void;
  onShowCopyright?: () => void;
  muteButton?: ReactNode;
}

// V13 遊戲室：上下滑動挑遊戲。狼人殺卡是夜晚場景主視覺（月亮、松林、
// 大狼頭立繪）；即將推出卡只寫「即將推出」，用不同色場景剪影撐設計感，
// 按了搖晃＋提示但不進場。
const COMING = [
  { id: 'soon-1', cls: 'game-card-soon-1' },
  { id: 'soon-2', cls: 'game-card-soon-2' },
  { id: 'soon-3', cls: 'game-card-soon-3' },
] as const;

/** 狼人殺卡場景：夜空、殘月、星、遠山、松林剪影，狼頭立繪壓在右側。 */
function WolfScene() {
  return (
    <span className="game-scene" aria-hidden="true">
      <svg viewBox="0 0 400 220" preserveAspectRatio="xMidYMin slice" className="game-scene-svg">
        <rect width="400" height="220" fill="var(--scene-sky)" />
        <circle cx="330" cy="46" r="30" fill="var(--logo-accent)" />
        <circle cx="346" cy="36" r="25" fill="var(--scene-sky)" />
        <path d="M52 34 L55 42 L63 42 L57 47 L59 55 L52 50 L45 55 L47 47 L41 42 L49 42 Z" fill="var(--logo-fur)" opacity=".9" />
        <path d="M120 22 L122 28 L128 28 L123 32 L124 38 L120 34 L116 38 L117 32 L112 28 L118 28 Z" fill="var(--logo-fur)" opacity=".7" />
        <path d="M210 52 L212 57 L217 57 L213 60 L214 65 L210 62 L206 65 L207 60 L203 57 L208 57 Z" fill="var(--logo-fur)" opacity=".6" />
        {/* 遠山 */}
        <path d="M0 150 L70 96 L130 138 L190 92 L260 142 L330 104 L400 148 L400 220 L0 220 Z" fill="var(--scene-mountain)" opacity=".8" />
        {/* 松林剪影 */}
        <path d="M0 220 L0 176 L18 176 L8 150 L24 150 L14 124 L34 152 L24 152 L38 176 L52 176 L42 146 L58 146 L48 120 L68 148 L58 148 L72 176 L400 176 L400 220 Z" fill="var(--scene-forest)" />
        <path d="M330 220 L330 184 L344 184 L335 160 L350 160 L341 136 L359 162 L350 162 L362 184 L376 184 L367 158 L382 158 L373 134 L391 160 L382 160 L394 184 L400 184 L400 220 Z" fill="var(--scene-forest)" />
      </svg>
      <span className="game-scene-logo"><Logo size={168} /></span>
    </span>
  );
}

/** 即將推出卡場景：色塊夜空＋大問號月亮＋剪影山丘，只寫即將推出。 */
function SoonScene() {
  return (
    <span className="game-scene game-scene-soon" aria-hidden="true">
      <svg viewBox="0 0 400 180" preserveAspectRatio="xMidYMin slice" className="game-scene-svg">
        <rect width="400" height="180" fill="currentColor" opacity=".28" />
        <circle cx="322" cy="52" r="38" fill="currentColor" />
        <text x="322" y="72" textAnchor="middle" fontSize="54" fontWeight="900" fill="var(--panel)">?</text>
        <path d="M60 36 L63 44 L71 44 L65 49 L67 57 L60 52 L53 57 L55 49 L49 44 L57 44 Z" fill="currentColor" opacity=".8" />
        <path d="M150 24 L152 30 L158 30 L153 34 L154 40 L150 36 L146 40 L147 34 L142 30 L148 30 Z" fill="currentColor" opacity=".55" />
        <path d="M0 180 L0 128 L80 92 L150 126 L230 88 L310 128 L400 100 L400 180 Z" fill="currentColor" opacity=".45" />
        <path d="M0 180 L0 150 L90 122 L190 152 L290 120 L400 148 L400 180 Z" fill="currentColor" opacity=".75" />
      </svg>
    </span>
  );
}

export default function GameHub({ state, onEnterWolf, onLeaveRoom, onShowCopyright, muteButton }: Props) {
  // V20：只算已進入狼人殺等待大廳的其他玩家（伺服端 projectStateFor 計算），
  // 不把自己與還在主頁選遊戲的人算進去。
  const waiting = state.wolfLobbyWaitingCount ?? 0;
  const inGame = state.phase !== 'WAITING';
  const [shaking, setShaking] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const pokeComing = (id: string) => {
    setShaking(id);
    setNotice('即將推出，先玩狼人殺吧');
    window.setTimeout(() => setShaking((cur) => (cur === id ? null : cur)), 450);
  };

  return (
    <div className="view view-hub">
      <header className="hub-head">
        <div className="hub-head-main">
          <RoomLogo size={56} className="hub-logo" />
          <div className="hub-head-text">
            <p className="hub-kicker">GAME ROOM</p>
            <h1 className="hub-title">遊戲室</h1>
            <p className="hub-sub">上下滑動，挑一款進去玩</p>
          </div>
        </div>
        <div className="view-head-actions">
          {muteButton}
          <button type="button" className="btn btn-small btn-ghost" onClick={() => { if (window.confirm('登出並離開遊戲室？')) onLeaveRoom(); }}>登出</button>
        </div>
      </header>

      {notice && <div className="hub-notice" role="status" onClick={() => setNotice(null)}>{notice}</div>}

      <div className="hub-scroll" aria-label="遊戲列表，上下滑動選擇">
        <button type="button" className="game-card game-card-wolf" onClick={onEnterWolf}>
          <WolfScene />
          <span className="game-card-body">
            <span className="game-card-tag">{inGame ? '對局進行中' : waiting > 0 ? `${waiting} 人在大廳等你` : '現在可開局'}</span>
            <span className="game-card-name">狼人殺</span>
            <span className="game-card-desc"><span>找狼、跳預言家、投票放逐。</span><span>真人＋AI 陪玩，5～10 人派對局。</span></span>
            <span className="game-card-cta">{inGame ? '回到對局 →' : '進入大廳 →'}</span>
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
            <SoonScene />
            <span className="game-card-body game-card-body-soon">
              <span className="game-card-soon-kicker">COMING SOON</span>
              <span className="game-card-name">即將推出</span>
            </span>
          </button>
        ))}
        <p className="hub-foot">更多遊戲製作中，先把狼人殺玩爆。</p>
        {onShowCopyright && (
          <button type="button" className="copyright-link hub-copyright" onClick={onShowCopyright}>版權聲明</button>
        )}
      </div>
    </div>
  );
}
