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
  { id: 'dice', name: '暴牙骰子王', desc: '擲骰吹牛，輸的請飲料', cls: 'game-card-dice', glyph: 'dice' },
  { id: 'draw', name: '暴牙你畫我猜', desc: '畫功越爛越好笑', cls: 'game-card-draw', glyph: 'pen' },
  { id: 'bomb', name: '暴牙拆彈專家', desc: '剪錯線全村爆炸', cls: 'game-card-bomb', glyph: 'bomb' },
] as const;

function Glyph({ kind }: { kind: string }) {
  if (kind === 'dice') return (
    <svg viewBox="0 0 96 96" className="game-glyph" aria-hidden="true">
      <rect x="10" y="10" width="76" height="76" rx="16" fill="currentColor" opacity=".22" />
      <rect x="18" y="18" width="60" height="60" rx="12" fill="currentColor" />
      <circle cx="34" cy="34" r="7" fill="var(--panel)" /><circle cx="62" cy="34" r="7" fill="var(--panel)" />
      <circle cx="48" cy="48" r="7" fill="var(--panel)" />
      <circle cx="34" cy="62" r="7" fill="var(--panel)" /><circle cx="62" cy="62" r="7" fill="var(--panel)" />
    </svg>
  );
  if (kind === 'pen') return (
    <svg viewBox="0 0 96 96" className="game-glyph" aria-hidden="true">
      <path d="M62 8 L88 34 L36 86 L12 90 L16 66 Z" fill="currentColor" />
      <path d="M54 16 L80 42 L70 52 L44 26 Z" fill="var(--panel)" opacity=".55" />
      <path d="M16 66 L36 86 L12 90 Z" fill="var(--panel)" />
    </svg>
  );
  return (
    <svg viewBox="0 0 96 96" className="game-glyph" aria-hidden="true">
      <circle cx="44" cy="58" r="32" fill="currentColor" />
      <rect x="38" y="16" width="14" height="16" rx="3" fill="currentColor" />
      <path d="M52 16 Q72 4 78 20" stroke="currentColor" strokeWidth="6" fill="none" strokeLinecap="round" />
      <path d="M78 6 L82 16 L92 12 L84 20 L92 28 L80 26 L76 36 L72 24 L62 28 L70 18 L62 10 L74 12 Z" fill="var(--primary)" />
      <circle cx="34" cy="48" r="7" fill="var(--panel)" opacity=".7" />
    </svg>
  );
}

export default function GameHub({ state, onEnterWolf, onLeaveRoom, muteButton }: Props) {
  const seated = seatCount(state);
  const inGame = state.phase !== 'WAITING';
  const [shaking, setShaking] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const pokeComing = (id: string, name: string) => {
    setShaking(id);
    setNotice(`「${name}」即將推出，先玩狼人殺吧`);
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
            aria-label={`${g.name}，即將推出`}
            className={`game-card game-card-coming ${g.cls}${shaking === g.id ? ' is-shaking' : ''}`}
            onClick={() => pokeComing(g.id, g.name)}
          >
            <span className="game-card-art"><Glyph kind={g.glyph} /></span>
            <span className="game-card-body">
              <span className="game-card-tag">即將推出</span>
              <span className="game-card-name">{g.name}</span>
              <span className="game-card-desc">{g.desc}</span>
              <span className="game-card-cta game-card-cta-soon">敬請期待</span>
            </span>
          </button>
        ))}
        <p className="hub-foot">更多遊戲製作中，先把狼人殺玩爆。</p>
      </div>
    </div>
  );
}
