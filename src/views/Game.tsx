import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { typedSocket } from '../socket.js';
import { MAX_MESSAGE } from '../../shared/constants.js';
import { ROLE_BY_ID } from '../../shared/constants.js';
import type { PublicState, ChatMessage, Phase, SkillAck } from '../../shared/types.js';
import { NIGHT_PHASES, SPEECH_PHASES, VOTE_PHASES, PHASE_LABELS, CHANNEL_LABELS, winnerLabel, formatClock } from '../labels.js';
import { actionMeta, cls } from '../helpers.js';
import { playSfx } from '../audio.js';
import Countdown from '../components/Countdown.js';
import RoleCard from '../components/RoleCard.js';
import RoleAvatar from '../components/RoleAvatar.js';
import GodLog from '../components/GodLog.js';
import NightPanel from '../components/NightPanel.js';
import { IconWarning, PlayerAvatar } from '../components/Icons.js';

interface Props {
  state: PublicState;
  toast: ChatMessage | null; // message 事件即時通知（不進聊天列表）
  onDismissToast: () => void;
  onCloseRoom: () => void;
  muteButton?: ReactNode;
}

// 對局頁：上方狀態列 + 中間兩欄（玩家／行動）+ 下方訊息列（上帝公告／發言紀錄分離）。
export default function Game({ state, toast, onDismissToast, onCloseRoom, muteButton }: Props) {
  const { self, phase, privateInfo } = state;
  const isDead = self.alive === false;
  const isGameOver = phase === 'GAME_OVER';

  const meta = actionMeta(state);

  const [deadText, setDeadText] = useState('');
  const [speechText, setSpeechText] = useState('');
  // 「結束發言」一次性鎖（換人後由 phaseToken 重置）；發言本身可連續多則。
  const [endSentToken, setEndSentToken] = useState<number | null>(null);
  const [votedToken, setVotedToken] = useState<number | null>(null);
  const [shotToken, setShotToken] = useState<number | null>(null);
  const [nightToken, setNightToken] = useState<number | null>(null);
  const [skillTarget, setSkillTarget] = useState<string | null>(null);
  const [skillError, setSkillError] = useState<string | null>(null);
  const [skillSentToken, setSkillSentToken] = useState<number | null>(null);
  // 幽靈私聊：喚醒目標、文字、錯誤。
  const [ghostPick, setGhostPick] = useState('');
  const [ghostText, setGhostText] = useState('');
  const [ghostError, setGhostError] = useState<string | null>(null);
  // V4：手機分頁（桌機三欄同時顯示，CSS 會忽略 is-active）
  const [tab, setTab] = useState<'action' | 'players' | 'chat'>('action');
  const [dockTab, setDockTab] = useState<'speech' | 'log'>('speech');
  const [seenChat, setSeenChat] = useState(0);
  // V4：死亡／放逐／平安夜的全局提示（不用自己翻日誌）
  const [announcement, setAnnouncement] = useState<string | null>(null);
  const lastAnnounceTs = useRef(0);

  // 換 phaseToken 時清空輸入與各種「已送出」鎖（發言可多則，故不在此鎖發言）。
  useEffect(() => {
    setSpeechText('');
    setEndSentToken(null);
    setVotedToken(null);
    setShotToken(null);
    setNightToken(null);
    setSkillTarget(null);
    setSkillError(null);
    setSkillSentToken(null);
    setGhostPick('');
    setGhostText('');
    setGhostError(null);
  }, [state.phaseToken]);

  // 情境音效：只依伺服端狀態變化觸發，靜音時 playSfx 直接略過。
  const sfxRef = useRef({ phase: state.phase, speaker: state.currentSpeakerId, winner: state.winner, msgs: state.messages.length });
  useEffect(() => {
    const prev = sfxRef.current;
    if (phase !== prev.phase) {
      if (NIGHT_PHASES.includes(phase)) playSfx('night');
      else if (phase === 'DAWN') playSfx('dawn');
      else if (VOTE_PHASES.includes(phase)) playSfx('vote');
    }
    if (state.currentSpeakerId !== prev.speaker && state.currentSpeakerId === self.playerId) playSfx('yourTurn');
    if (state.winner !== null && prev.winner === null) playSfx('win');
    // 訊息音效由 App 的 message 事件統一播放，這裡不再重複播一次。
    sfxRef.current = { phase, speaker: state.currentSpeakerId, winner: state.winner, msgs: state.messages.length };
  }, [phase, state.currentSpeakerId, state.winner, state.messages.length, self.playerId]);

  const nameOf = (pid: string | null): string =>
    pid === null ? '（無）' : state.nicknameByPlayerId[pid] ?? '未知玩家';

  // 發言可連續多則（伺服端僅以 2 秒節流防洗版），不再有一則限制。
  const speak = (e: FormEvent) => {
    e.preventDefault();
    const text = speechText.trim();
    if (!text) return;
    typedSocket.emit('speak', { text, ...meta });
    setSpeechText('');
  };

  const forceAdvance = () => typedSocket.emit('force_advance');

  const endSpeech = () => {
    if (endSentToken === state.phaseToken) return;
    typedSocket.emit('end_speech', meta);
    setEndSentToken(state.phaseToken);
  };

  const sendDeadChat = (e: FormEvent) => {
    e.preventDefault();
    const text = deadText.trim();
    if (!text) return;
    typedSocket.emit('chat_dead', { text });
    setDeadText('');
  };

  const nightAction = (targetId: string | null, action?: 'save' | 'poison' | 'skip') => {
    if (nightToken === state.phaseToken) return;
    typedSocket.emit('night_action', { targetId, action, ...meta });
    setNightToken(state.phaseToken);
  };

  const vote = (targetId: string | null) => {
    if (votedToken === state.phaseToken) return;
    typedSocket.emit('vote', { targetId, ...meta });
    setVotedToken(state.phaseToken);
  };

  const hunterShoot = (targetId: string | null) => {
    if (shotToken === state.phaseToken) return;
    typedSocket.emit('hunter_shoot', { targetId, ...meta });
    setShotToken(state.phaseToken);
  };

  const backToLobby = () => typedSocket.emit('reset_game');

  const confirmClose = () => {
    if (window.confirm('關閉後會刪除本局所有資料，所有人回到登入頁，確定？')) onCloseRoom();
  };

  // 第二階段主動技能：伺服端為唯一權威（privateInfo.canXxx 決定是否顯示）。
  const handleSkillAck = (ack: SkillAck | undefined) => {
    if (ack && !ack.ok) setSkillError(ack.error?.message ?? '技能無法使用，請稍後再試');
  };

  const cupidLink = (firstId: string, secondId: string) => {
    typedSocket.emit('cupid_link', { firstId, secondId }, handleSkillAck);
  };

  const knightDuel = (targetId: string) => {
    if (skillSentToken === state.phaseToken) return;
    setSkillSentToken(state.phaseToken);
    setSkillError(null);
    typedSocket.emit('knight_duel', { targetId }, handleSkillAck);
  };

  const elderSilence = (targetId: string) => {
    if (skillSentToken === state.phaseToken) return;
    setSkillSentToken(state.phaseToken);
    setSkillError(null);
    typedSocket.emit('elder_silence', { targetId }, handleSkillAck);
  };

  const whiteWolfExplode = (targetId: string | null) => {
    if (skillSentToken === state.phaseToken) return;
    setSkillSentToken(state.phaseToken);
    setSkillError(null);
    typedSocket.emit('white_wolf_explode', { targetId }, handleSkillAck);
  };

  // 幽靈私聊：發起（本局一次）與回話（僅伺服端裁剪給兩人的會話可見）。
  const deadSeats = state.seats.filter((s) => s.playerId !== null && s.alive === false);
  const ghostMessages = state.messages.filter((m) => m.channel === 'ghost_chat');

  const startGhostTalk = () => {
    if (!ghostPick) return;
    setGhostError(null);
    typedSocket.emit('ghost_talk', { targetId: ghostPick }, (ack: SkillAck | undefined) => {
      if (ack && !ack.ok) setGhostError(ack.error?.message ?? '無法發起私聊，請稍後再試');
    });
  };

  const sendGhostReply = (e: FormEvent) => {
    e.preventDefault();
    const text = ghostText.trim();
    if (!text) return;
    typedSocket.emit('ghost_reply', { text });
    setGhostText('');
  };

  const livingSeats = state.seats.filter((s) => s.playerId !== null);
  const livingOthers = livingSeats.filter((s) => s.playerId !== self.playerId && s.alive !== false);
  const skillLocked = skillSentToken === state.phaseToken;
  const skillAvailable = privateInfo.canDuel || privateInfo.canSilence || privateInfo.canExplode || privateInfo.canActNight;
  const speakerIsMe = state.currentSpeakerId === self.playerId;
  const speechActive = SPEECH_PHASES.includes(phase) && speakerIsMe;
  const endLocked = endSentToken === state.phaseToken;

  const seatLabelOf = (pid: string | null): string => {
    if (pid === null) return '（無）';
    const seat = state.seats.find((s) => s.playerId === pid);
    return `${seat?.index ?? '?'} 號 ${state.nicknameByPlayerId[pid] ?? '未知玩家'}`;
  };
  const revealedIds = Object.keys(state.idiotRevealed).filter((pid) => state.idiotRevealed[pid]);

  const voteTargets: string[] = (() => {
    if (phase === 'EXILE_PK') return state.pkCandidates.slice();
    if (state.voteTargets && state.voteTargets.length > 0) return state.voteTargets.slice();
    return state.seats
      .filter((s) => s.playerId !== null && s.alive !== false)
      .map((s) => s.playerId as string);
  })();

  const iAmHunterShooter = state.hunterShooterId === self.playerId;
  // 發言紀錄：所有玩家發言（上帝公告 system_log 已分離到 GodLog；幽靈私聊另有專屬面板）。
  const chatMessages = state.messages.filter(
    (m) => m.channel === 'public_speech' || m.channel === 'dead_chat' || m.channel === 'lobby_chat',
  );
  // V4：新出現的「出局／放逐／平安夜／遊戲結束」用大字提示，5 秒後自動消失。
  useEffect(() => {
    const logs = state.messages.filter((m) => m.channel === 'system_log');
    const newest = logs[logs.length - 1];
    if (!newest || newest.ts === lastAnnounceTs.current) return;
    lastAnnounceTs.current = newest.ts;
    if (/出局|遭放逐|平安夜|遊戲結束|自爆/.test(newest.text)) {
      setAnnouncement(newest.text);
      const timer = window.setTimeout(() => setAnnouncement(null), 5000);
      return () => window.clearTimeout(timer);
    }
  }, [state.messages]);

  // 發言訊息自動捲到最新（傳完訊息不必自己往下滑）。
  const chatRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = chatRef.current;
    if (!el) return;
    const raf = window.requestAnimationFrame(() => { el.scrollTop = el.scrollHeight; });
    return () => window.cancelAnimationFrame(raf);
  }, [chatMessages, dockTab, tab]);
  // 未讀提示：不在訊息分頁時顯示新訊息數量。
  useEffect(() => {
    if (tab === 'chat') setSeenChat(chatMessages.length);
  }, [tab, chatMessages.length]);
  // 輪到自己或進入投票／結束時，自動切回「行動」分頁（手機）。
  useEffect(() => {
    if (phase === 'GAME_OVER' || VOTE_PHASES.includes(phase) || state.currentSpeakerId === self.playerId) {
      setTab('action');
    }
  }, [phase, state.currentSpeakerId, self.playerId]);
  const unreadChat = Math.max(0, chatMessages.length - seenChat);

  return (
    <div className="view view-game">
      <header className="view-head game-head">
        <div className="view-head-main">
          <h1>{PHASE_LABELS[phase]}</h1>
          <span className="view-sub">
            {state.mode === 'small' ? '輕量模式・' : ''}第 {state.round} 輪
            {!isGameOver && <>・<Countdown deadline={state.deadline} suffix=" 後推進" /></>}
          </span>
        </div>
        <div className="view-head-actions">
          {muteButton}
          {self.isHost && (
            <button type="button" className="btn btn-danger btn-small" onClick={confirmClose}>
              關房
            </button>
          )}
        </div>
      </header>

      {/* V10：公告與 toast 都是版面內橫幅，把內容往下推，不浮蓋分頁/按鈕、無陰影 */}
      {announcement && (
        <div className="announce-banner" role="alert" aria-live="assertive">{announcement}</div>
      )}
      {toast && (
        <div className="toast" role="status" onClick={onDismissToast}>
          [{toast.nickname ?? '上帝'}] {toast.text}
        </div>
      )}

      {state.mode === 'small' && (
        <div className="small-mode-bar">
          <span className="public-flag public-flag-small">
            輕量模式：沒有夜晚，討論一輪後投票一次即定勝負；角色數量與狼數不公開
          </span>
          {state.smallTopic && <span className="public-flag">討論題目：{state.smallTopic}</span>}
        </div>
      )}

      {/* 本局公開資訊：具體角色配置（板子組成，不含誰拿到什麼）+ 中性公開標記 */}
      {(state.publicRoleConfig.length > 0 || revealedIds.length > 0 || state.silencedThisDay || state.crowCurseForVote || state.hasLovers || state.soulSwapCount > 0) && (
        <div className="public-flags">
          {state.soulSwapCount > 0 && (
            <span className="public-flag public-flag-soul">
              <IconWarning size={16} /> 靈魂互換已發動 ×{state.soulSwapCount}：角色已改變，請重新確認自己的能力
            </span>
          )}
          {state.publicRoleConfig.length > 0 && (
            <span className="public-flag public-role-config">
              本局角色：{state.publicRoleConfig.map((r) => `${r.name} ×${r.count}`).join('、')}
            </span>
          )}
          {revealedIds.map((pid) => (
            <span className="public-flag" key={`reveal-${pid}`}>{seatLabelOf(pid)} 已翻牌</span>
          ))}
          {state.silencedThisDay && (
            <span className="public-flag">本輪跳過發言：{seatLabelOf(state.silencedThisDay)}</span>
          )}
          {state.crowCurseForVote && (
            <span className="public-flag">本輪投票加票對象：{seatLabelOf(state.crowCurseForVote)}</span>
          )}
          {state.hasLovers && <span className="public-flag">本局有特殊連結（不公開對象）</span>}
        </div>
      )}

      <nav className="mobile-tabs" aria-label="對局分頁">
        <button type="button" className={cls('tab-btn', tab === 'action' && 'is-active')} onClick={() => setTab('action')}>行動</button>
        <button type="button" className={cls('tab-btn', tab === 'players' && 'is-active')} onClick={() => setTab('players')}>玩家</button>
        <button type="button" className={cls('tab-btn', tab === 'chat' && 'is-active')} onClick={() => setTab('chat')}>
          訊息 {unreadChat > 0 && <span className="tab-dot">{unreadChat}</span>}
        </button>
      </nav>

      <div className="game-grid">
        {/* 左欄：玩家列表 + 自己的角色卡 */}
        <aside className={cls('game-left', 'pane', tab === 'players' && 'is-active')}>
          <section className="panel player-list-panel">
            <header className="panel-head"><h2>玩家</h2></header>
            <ul className="player-list">
              {state.seats.filter((s) => s.playerId !== null).map((s) => {
                const isMe = s.playerId === self.playerId;
                const wasVoted = s.playerId !== null && state.lastWordsQueue.includes(s.playerId);
                return (
                  <li className={cls('player-row', isMe && 'player-me', s.alive === false && 'player-dead')} key={s.index}>
                    <span className="player-seat">{s.index}</span>
                    <span className="player-avatar" aria-hidden="true"><PlayerAvatar size={26} /></span>
                    <span className="player-name">{s.nickname ?? '空位'}{isMe && <span className="me-tag">我</span>}</span>
                    <span className="player-flags">
                      {s.isHost && <span className="flag-host">主持</span>}
                      {s.alive === false && <span className="flag-dead">出局</span>}
                      {s.alive === true && <span className="flag-alive">存活</span>}
                      {wasVoted && <span className="flag-voted">被投票</span>}
                    </span>
                  </li>
                );
              })}
            </ul>
          </section>

          <section className="panel self-role-panel">
            <header className="panel-head"><h2>我的身分</h2></header>
            <div className="self-role-body">
              <RoleAvatar roleId={self.role} size={64} />
              <RoleCard role={self.role} compact />
            </div>
            {self.alive === false && <p className="dead-badge">你已出局</p>}
          </section>
        </aside>

        {/* 右欄：行動面板 */}
        <aside className={cls('game-right', 'pane', tab === 'action' && 'is-active')}>
          {/* 手機：行動分頁也看得到最新一則發言，不用切來切去 */}
          {chatMessages.length > 0 && (
            <button type="button" className="latest-line" onClick={() => setTab('chat')} title="打開訊息分頁">
              <span className="latest-nick">{chatMessages[chatMessages.length - 1]!.nickname ?? '玩家'}：</span>
              <span className="latest-text">{chatMessages[chatMessages.length - 1]!.text}</span>
            </button>
          )}
          {/* 發言區（可連續多則） */}
          {SPEECH_PHASES.includes(phase) && (
            <section className={cls('panel', 'speech-panel', speechActive && 'speech-active')}>
              <header className="panel-head"><h2>發言</h2></header>
              {speechActive ? (
                <>
                  <p className="turn-big">輪到你發言</p>
                  <p className="turn-sub">剩餘 <Countdown deadline={state.deadline} /></p>
                  <form onSubmit={speak}>
                    <textarea
                      className="text-input speech-input"
                      value={speechText}
                      maxLength={MAX_MESSAGE}
                      placeholder="輸入發言內容（可連續送出多則）"
                      onChange={(e) => setSpeechText(e.target.value)}
                    />
                    <div className="action-row">
                      <button type="submit" className="btn btn-primary" disabled={speechText.trim().length === 0}>
                        送出發言
                      </button>
                      <button type="button" className="btn btn-ghost" disabled={endLocked} onClick={endSpeech}>
                        結束發言
                      </button>
                    </div>
                  </form>
                  <p className="mini-desc">同一輪可送出多則，按「結束發言」立即換下一位。</p>
                </>
              ) : (
                <>
                  <p className="turn-wait">
                    輪到 {state.currentSpeakerNickname ?? nameOf(state.currentSpeakerId)} 發言
                  </p>
                  <p className="turn-sub">剩餘 <Countdown deadline={state.deadline} /></p>
                  <textarea
                    className="text-input speech-input"
                    value=""
                    maxLength={MAX_MESSAGE}
                    placeholder="目前不是你的發言回合"
                    disabled
                    readOnly
                  />
                  <button type="button" className="btn btn-block" disabled>發言（未輪到你）</button>
                </>
              )}
            </section>
          )}

          {/* 夜晚面板（含 NIGHT_JAIL 獄卒） */}
          {NIGHT_PHASES.includes(phase) && (
            <NightPanel state={state} onNightAction={nightAction} onCupidLink={cupidLink} />
          )}

          {/* 白天主動技能 */}
          {(privateInfo.canDuel || privateInfo.canSilence || privateInfo.canExplode) && (
            <section className="panel skill-panel">
              <header className="panel-head"><h2>角色技能</h2></header>
              <p className="mini-desc">選擇一名存活玩家後發動技能（每局一次）。</p>
              <div className="target-grid">
                {livingOthers.map((s) => {
                  const pid = s.playerId as string;
                  return (
                    <button
                      type="button"
                      key={pid}
                      className={cls('btn', 'btn-target', skillTarget === pid && 'btn-target-active')}
                      disabled={skillLocked}
                      onClick={() => setSkillTarget(pid)}
                    >
                      {s.index} 號 {nameOf(pid)}
                    </button>
                  );
                })}
              </div>
              {skillError && <p className="hint-bad">{skillError}</p>}
              <div className="action-row">
                {privateInfo.canDuel && (
                  <button type="button" className="btn btn-primary" disabled={skillLocked || skillTarget === null}
                    onClick={() => skillTarget && knightDuel(skillTarget)}>騎士決鬥</button>
                )}
                {privateInfo.canSilence && (
                  <button type="button" className="btn btn-primary" disabled={skillLocked || skillTarget === null}
                    onClick={() => skillTarget && elderSilence(skillTarget)}>長老禁言</button>
                )}
                {privateInfo.canExplode && (
                  <>
                    <button type="button" className="btn btn-danger" disabled={skillLocked || skillTarget === null}
                      onClick={() => skillTarget && whiteWolfExplode(skillTarget)}>白狼王自爆（帶走目標）</button>
                    <button type="button" className="btn btn-ghost" disabled={skillLocked}
                      onClick={() => whiteWolfExplode(null)}>自爆（不帶人）</button>
                  </>
                )}
              </div>
              {skillLocked && !skillError && <p className="hint-ok">技能已送出，等待判定。</p>}
            </section>
          )}

          {/* 幽靈私聊（私密會話，只有伺服端裁剪給兩人時才顯示） */}
          {(privateInfo.ghostAvailable || privateInfo.ghostChatForMe) && (
            <section className="panel ghost-panel">
              <header className="panel-head"><h2>私密對話</h2></header>
              {privateInfo.ghostChatForMe ? (
                <>
                  <div className="chat-box">
                    {ghostMessages.length === 0 ? (
                      <p className="muted">尚無對話訊息。</p>
                    ) : (
                      ghostMessages.map((m, i) => (
                        <p className="chat-row" key={`${m.ts}-${i}`}>
                          <span className="log-time">{formatClock(m.ts)}</span>
                          <strong>{m.nickname ?? '玩家'}</strong>：{m.text}
                        </p>
                      ))
                    )}
                  </div>
                  <form className="chat-form" onSubmit={sendGhostReply}>
                    <input
                      className="text-input"
                      type="text"
                      value={ghostText}
                      maxLength={MAX_MESSAGE}
                      placeholder="輸入私聊訊息"
                      onChange={(e) => setGhostText(e.target.value)}
                    />
                    <button type="submit" className="btn btn-small" disabled={ghostText.trim().length === 0}>送出</button>
                  </form>
                </>
              ) : (
                <>
                  <p className="mini-desc">本局一次機會：喚醒一名已出局玩家進行兩人私聊。</p>
                  <div className="action-row">
                    <select
                      className="text-input ghost-select"
                      value={ghostPick}
                      onChange={(e) => setGhostPick(e.target.value)}
                    >
                      <option value="">選擇已出局玩家</option>
                      {deadSeats.map((s) => (
                        <option key={s.playerId as string} value={s.playerId as string}>
                          {s.index} 號 {s.nickname ?? '玩家'}
                        </option>
                      ))}
                    </select>
                    <button type="button" className="btn btn-small" disabled={!ghostPick} onClick={startGhostTalk}>喚醒</button>
                  </div>
                  {ghostError && <p className="hint-bad">{ghostError}</p>}
                </>
              )}
            </section>
          )}

          {/* 投票 */}
          {self.isHost && SPEECH_PHASES.includes(phase) && (
            <section className="panel force-panel">
              <header className="panel-head"><h2>主持人工具</h2></header>
              <p className="mini-desc">發言者逾時或斷線時，可強制換下一位（不影響投票結果）。</p>
              <button type="button" className="btn btn-small" onClick={forceAdvance}>強制換人</button>
            </section>
          )}

          {VOTE_PHASES.includes(phase) && (
            <section className="panel vote-panel">
              <header className="panel-head">
                <h2>{phase === 'EXILE_PK' ? '平票 PK 投票' : '投票放逐'}</h2>
                <span className="panel-sub">已投票 {state.votedCount} 人</span>
              </header>
              <p className="mini-desc">
                {phase === 'EXILE_PK' ? '僅能投給 PK 候選人，或棄票。' : '選擇要放逐的玩家，或棄票。'}
              </p>
              {isDead || self.seatIndex === null ? (
                <p className="waiting-hint">{isDead ? '你已出局，無法投票。' : '你沒有座位，無法投票。'}</p>
              ) : (
              <>
              <div className="vote-grid">
                {voteTargets.map((pid) => {
                  const seat = state.seats.find((s) => s.playerId === pid);
                  return (
                    <button type="button" className="btn btn-target" key={pid}
                      disabled={votedToken === state.phaseToken} onClick={() => vote(pid)}>
                      {seat?.index ?? '?'} 號 {nameOf(pid)}
                    </button>
                  );
                })}
              </div>
              <div className="action-row">
                <button type="button" className="btn btn-ghost" disabled={votedToken === state.phaseToken}
                  onClick={() => vote(null)}>棄票</button>
              </div>
              {votedToken === state.phaseToken && <p className="hint-ok">已送出投票，等待開票。</p>}
              </>
              )}
            </section>
          )}

          {/* 開槍（獵人／狼王共用，標題中性化） */}
          {phase === 'HUNTER_SHOOT' && (
            <section className="panel hunter-panel">
              <header className="panel-head"><h2>開槍</h2></header>
              {iAmHunterShooter ? (
                <>
                  <p className="mini-desc">你可以帶走一名玩家，或選擇不帶人。</p>
                  <div className="vote-grid">
                    {livingSeats
                      .filter((s) => s.playerId !== self.playerId && s.alive !== false)
                      .map((s) => (
                        <button type="button" className="btn btn-target" key={s.index}
                          disabled={shotToken === state.phaseToken} onClick={() => hunterShoot(s.playerId)}>
                          {s.index} 號 {nameOf(s.playerId)}
                        </button>
                      ))}
                  </div>
                  <button type="button" className="btn btn-ghost" disabled={shotToken === state.phaseToken}
                    onClick={() => hunterShoot(null)}>不帶人</button>
                  {shotToken === state.phaseToken && <p className="hint-ok">已送出，等待判定。</p>}
                </>
              ) : (
                <p className="waiting-hint">等待玩家開槍。</p>
              )}
            </section>
          )}

          {/* 非行動階段提示 */}
          {!SPEECH_PHASES.includes(phase) &&
            !NIGHT_PHASES.includes(phase) &&
            !VOTE_PHASES.includes(phase) &&
            phase !== 'HUNTER_SHOOT' &&
            phase !== 'GAME_OVER' &&
            !skillAvailable && (
              <section className="panel idle-panel">
                <p className="waiting-hint">等待上帝推進流程…</p>
                <p className="turn-sub">剩餘 <Countdown deadline={state.deadline} /></p>
              </section>
            )}

          {/* GAME_OVER */}
          {isGameOver && (
            <section className="panel over-panel">
              <header className="panel-head"><h2>遊戲結束</h2></header>
              <p className={cls('winner-line', state.winner === 'wolf' ? 'winner-wolf' : state.winner === 'draw' ? 'winner-draw' : 'winner-good')}>
                {winnerLabel(state.winner)}
              </p>
              <h3 className="mini-title">全員身分</h3>
              {state.revealedRoles ? (
                <ul className="reveal-list">
                  {state.seats
                    .filter((s) => s.playerId !== null)
                    .map((s) => {
                      const pid = s.playerId as string;
                      const roleId = state.revealedRoles?.[pid] ?? null;
                      return (
                        <li key={pid} className={cls('reveal-row', pid === self.playerId && 'reveal-me')}>
                          <span className="reveal-seat">{s.index}</span>
                          <span className="reveal-name">{s.nickname ?? nameOf(pid)}</span>
                          <span className="reveal-role">{roleId ? ROLE_BY_ID[roleId].name : '未知'}</span>
                          {pid === self.playerId && <span className="me-tag">我</span>}
                        </li>
                      );
                    })}
                </ul>
              ) : (
                <p className="muted">尚未公開身分。</p>
              )}
              <button type="button" className="btn btn-primary btn-block" onClick={backToLobby}>返回大廳</button>
              <p className="muted">按下後回到等待大廳，可重新配置並開下一局。</p>
            </section>
          )}
        </aside>

        {/* 下方訊息列：公告／發言切換，訊息自動捲到最新 */}
        <div className={cls('game-messages', 'pane', tab === 'chat' && 'is-active')}>
          <div className="dock-tabs" role="tablist">
            <button type="button" role="tab" aria-selected={dockTab === 'speech'}
              className={cls('dock-tab', dockTab === 'speech' && 'is-active')} onClick={() => setDockTab('speech')}>
              發言
            </button>
            <button type="button" role="tab" aria-selected={dockTab === 'log'}
              className={cls('dock-tab', dockTab === 'log' && 'is-active')} onClick={() => setDockTab('log')}>
              公告
            </button>
          </div>
          {dockTab === 'log' ? (
            <GodLog state={state} />
          ) : (
            <>
              <div className="chat-scroll" ref={chatRef}>
                {chatMessages.length === 0 ? (
                  <p className="log-empty">尚無玩家發言。</p>
                ) : (
                  chatMessages.map((m, i) => (
                    <div className="chat-line" key={`${m.ts}-${m.channel}-${m.senderId ?? 'sys'}-${i}`}>
                      <span className="chat-time">{formatClock(m.ts)}</span>
                      <span className="chat-tag">[{CHANNEL_LABELS[m.channel]}]</span>
                      <span className="chat-nick">{m.nickname ?? '玩家'}</span>
                      <span className="chat-text">{m.text}</span>
                    </div>
                  ))
                )}
              </div>
              {isDead && (
                <form className="chat-form" onSubmit={sendDeadChat}>
                  <input
                    className="text-input"
                    type="text"
                    value={deadText}
                    maxLength={MAX_MESSAGE}
                    placeholder="對其他出局玩家發言"
                    onChange={(e) => setDeadText(e.target.value)}
                  />
                  <button type="submit" className="btn btn-small" disabled={deadText.trim().length === 0}>送出</button>
                </form>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}

// 編譯期確保 Phase 類型的對照表齊全（避免漏階段）。
const _phaseCheck: Record<Phase, string> = PHASE_LABELS;
void _phaseCheck;
