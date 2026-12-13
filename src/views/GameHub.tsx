import { useState, type ReactNode } from 'react';
import type { PublicState } from '../../shared/types.js';
import Logo from '../components/Logo.js';
import { seatCount } from '../helpers.js';

interface Props {
  state: PublicState;
  onEnterWolf: () => void;
  onLeaveRoom: () => void;
  muteButton?: ReactNode;
}

// V11 暴牙遊戲室：登入後先到這裡，上下滑動挑遊戲。
// 狼人殺卡可進入；其他卡「即將推出」，按了有搖晃＋提示反饋但不進場。
const COMING = [
  { id: 'soon-1', cls: 'game-card-soon-1' },
  { id: 'soon-2', cls: 'game-card-soon-2' },
  { id: 'soon-3', cls: 'game-card-soon-3' },
] as const;

function Glyph() {
  return (
    <svg viewBox="0 0 96 96" className="game-glyph" aria-hidden="true">
      <circle cx="48" cy="48" r="40" fill="currentColor" opacity=".22" />
      <circle cx="48" cy="48" r="31" fill="currentColor" />
      <text x="48" y="66" textAnchor="middle" fontSize="44" fontWeight="900" fill="var(--panel)">?</text>
    </svg>
  );
}

export default function GameHub({ state, onEnterWolf, onLeaveRoom, muteButton }: Props) {
  const seated = seatCount(state);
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
          <p className="hub-kicker">BAOYA ARCADE</p>
          <h1 className="hub-title">暴牙遊戲室</h1>
          <p className="hub-sub">上下滑動，挑一款進去玩</p>
        </div>
        <div className="view-head-actions">
          {muteButton}
          <button type="button" className="btn btn-small btn-ghost" onClick={() => { if (window.confirm('登出並離開遊戲室？')) onLeaveRoom(); }}>登出</button>
        </div>
      </header>

      {notice && <div className="hub-notice" role="status" onClick={() => setNotice(null)}>{notice}</div>}

      <div className="hub-scroll" aria-label="遊戲列表，上下滑動選擇">
        <button type="button" className="game-card game-card-wolf" onClick={onEnterWolf}>
          <span className="game-card-art"><Logo size={132} /></span>
          <span className="game-card-body">
            <span className="game-card-tag">{inGame ? '對局進行中' : seated > 0 ? `${seated} 人在大廳等你` : '現在可開局'}</span>
            <span className="game-card-name">暴牙狼人殺</span>
            <span className="game-card-desc">找狼、跳預言家、投票放逐。真人＋AI 陪玩，5～10 人派對局。</span>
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
            <span className="game-card-art"><Glyph /></span>
            <span className="game-card-body game-card-body-soon">
              <span className="game-card-name">即將推出</span>
            </span>
          </button>
        ))}
        <p className="hub-foot">更多遊戲製作中，先把狼人殺玩爆。</p>
      </div>
    </div>
  );
}
