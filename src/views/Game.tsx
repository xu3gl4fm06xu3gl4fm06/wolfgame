import { useEffect, useRef, useState, type FormEvent } from 'react';
import { typedSocket } from '../socket.js';
import { MAX_MESSAGE } from '../../shared/constants.js';
import { ROLE_BY_ID } from '../../shared/constants.js';
import type { PublicState, ChatMessage, Phase, SkillAck } from '../../shared/types.js';
import { NIGHT_PHASES, SPEECH_PHASES, VOTE_PHASES, PHASE_LABELS, winnerLabel, formatClock } from '../labels.js';
import { actionMeta, cls } from '../helpers.js';
import Countdown from '../components/Countdown.js';
import RoleCard from '../components/RoleCard.js';
import GodLog from '../components/GodLog.js';
import NightPanel from '../components/NightPanel.js';

interface Props {
  state: PublicState;
  toast: ChatMessage | null; // message 事件即時通知（不進聊天列表）
  onDismissToast: () => void;
  onCloseRoom: () => void;
}

// 對局頁：中央上帝日誌、左側玩家列表與角色卡、右側發言／夜晚／投票／結算面板。
export default function Game({ state, toast, onDismissToast, onCloseRoom }: Props) {
  const { self, phase, privateInfo } = state;
  const isDead = self.alive === false;
  const isGameOver = phase === 'GAME_OVER';

  const meta = actionMeta(state);

  const deadChat = state.messages.filter((m) => m.channel === 'dead_chat');
  const [deadText, setDeadText] = useState('');
  const [speechText, setSpeechText] = useState('');
  const [sentToken, setSentToken] = useState<number | null>(null);
  const [votedToken, setVotedToken] = useState<number | null>(null);
  const [shotToken, setShotToken] = useState<number | null>(null);
  const [nightToken, setNightToken] = useState<number | null>(null);
  // 第二階段主動技能：目標選擇、錯誤訊息、送出鎖。
  const [skillTarget, setSkillTarget] = useState<string | null>(null);
  const [skillError, setSkillError] = useState<string | null>(null);
  const [skillSentToken, setSkillSentToken] = useState<number | null>(null);

  // 換 phaseToken 時清空輸入與各種「已送出」鎖。
  useEffect(() => {
    setSpeechText('');
    setSentToken(null);
    setVotedToken(null);
    setShotToken(null);
    setNightToken(null);
    setSkillTarget(null);
    setSkillError(null);
    setSkillSentToken(null);
  }, [state.phaseToken]);

  const nameOf = (pid: string | null): string =>
    pid === null ? '（無）' : state.nicknameByPlayerId[pid] ?? '未知玩家';

  const speak = (e: FormEvent) => {
    e.preventDefault();
    const text = speechText.trim();
    if (!text || sentToken === state.phaseToken) return;
    typedSocket.emit('speak', { text, ...meta });
    setSentToken(state.phaseToken);
    setSpeechText('');
  };

  const endSpeech = () => {
    if (sentToken === state.phaseToken) return;
    typedSocket.emit('end_speech', meta);
    setSentToken(state.phaseToken);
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

  // 第二階段主動技能：伺服端為唯一權威（privateInfo.canXxx 決定是否顯示），前端只送出與顯示結果。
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

  const livingSeats = state.seats.filter((s) => s.playerId !== null);
  const livingOthers = livingSeats.filter((s) => s.playerId !== self.playerId && s.alive !== false);
  const skillLocked = skillSentToken === state.phaseToken;
  const skillAvailable = privateInfo.canDuel || privateInfo.canSilence || privateInfo.canExplode || privateInfo.canActNight;

  // 公開標記（伺服端公開欄位，不含他人角色）。
  const seatLabelOf = (pid: string | null): string => {
    if (pid === null) return '（無）';
    const seat = state.seats.find((s) => s.playerId === pid);
    return `${seat?.index ?? '?'} 號 ${state.nicknameByPlayerId[pid] ?? '未知玩家'}`;
  };
  const revealedIds = Object.keys(state.idiotRevealed).filter((pid) => state.idiotRevealed[pid]);
  // 持麥者即可發言：DAY_SPEECH 為存活玩家，LAST_WORDS 為出局者（遺言）。
  const speakerIsMe = state.currentSpeakerId === self.playerId;
  const speechActive = SPEECH_PHASES.includes(phase) && speakerIsMe;
  const speechLocked = sentToken === state.phaseToken;

  // 投票對象：DAY_VOTE 用 voteTargets 或存活玩家；EXILE_PK 用 pkCandidates。
  const voteTargets: string[] = (() => {
    if (phase === 'EXILE_PK') return state.pkCandidates.slice();
    if (state.voteTargets && state.voteTargets.length > 0) return state.voteTargets.slice();
    return state.seats
      .filter((s) => s.playerId !== null && s.alive !== false)
      .map((s) => s.playerId as string);
  })();

  const iAmHunterShooter = state.hunterShooterId === self.playerId;

  return (
    <div className="game-wrap">
      <header className="game-head">
        <h1 className="game-phase">
          {PHASE_LABELS[phase]}
          <span className="game-round">第 {state.round} 輪</span>
        </h1>
        <div className="game-head-right">
          {!isGameOver && <Countdown deadline={state.deadline} suffix=" 後自動推進" />}
          {self.isHost && (
            <button type="button" className="btn btn-danger btn-small" onClick={confirmClose}>
              關閉房間
            </button>
          )}
        </div>
      </header>

      {toast && (
        <div className="toast" role="status" onClick={onDismissToast}>
          [{toast.nickname ?? '上帝'}] {toast.text}
        </div>
      )}

      {/* 第二階段公開標記：全體可見，來源為伺服端 PublicState，不含他人角色 */}
      {(revealedIds.length > 0 || state.silencedThisDay || state.crowCurseForVote || state.substituteId || state.hasLovers) && (
        <div className="public-flags">
          {revealedIds.map((pid) => (
            <span className="public-flag" key={`reveal-${pid}`}>{seatLabelOf(pid)} 已翻牌</span>
          ))}
          {state.silencedThisDay && (
            <span className="public-flag">本輪遭禁言：{seatLabelOf(state.silencedThisDay)}</span>
          )}
          {state.crowCurseForVote && (
            <span className="public-flag">本輪被詛咒（投票 +1 票）：{seatLabelOf(state.crowCurseForVote)}</span>
          )}
          {state.substituteId && (
            <span className="public-flag">替補村民：{seatLabelOf(state.substituteId)}</span>
          )}
          {state.hasLovers && <span className="public-flag">本局已有情侶（不公開對象）</span>}
        </div>
      )}

      <div className="game-grid">
        {/* 左側：玩家列表 + 自己的角色卡 */}
        <aside className="game-left">
          <section className="panel player-list-panel">
            <header className="panel-head"><h2>玩家</h2></header>
            <ul className="player-list">
              {state.seats.map((s) => {
                const isMe = s.playerId === self.playerId;
                // 被投票／放逐結果來自伺服端的 lastWordsQueue（不自行推導）。
                const wasVoted = s.playerId !== null && state.lastWordsQueue.includes(s.playerId);
                return (
                  <li className={cls('player-row', isMe && 'player-me', s.alive === false && 'player-dead')} key={s.index}>
                    <span className="player-seat">{s.index}</span>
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
            <RoleCard role={self.role} />
            {self.alive === false && <p className="dead-badge">你已出局</p>}
          </section>

          {/* 出局視角：死者頻道 */}
          {isDead && (
            <section className="panel dead-chat-panel">
              <header className="panel-head"><h2>死者頻道</h2></header>
              <div className="dead-chat-body">
                {deadChat.length === 0 ? (
                  <p className="muted">尚無死者頻道訊息。</p>
                ) : (
                  deadChat.map((m, i) => (
                    <p className="dead-chat-row" key={`${m.ts}-${i}`}>
                      <span className="log-time">{formatClock(m.ts)}</span>
                      <strong>{m.nickname ?? '?'}</strong>：{m.text}
                    </p>
                  ))
                )}
              </div>
              <form className="dead-chat-form" onSubmit={sendDeadChat}>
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
              {state.revealedRoles && (
                <p className="muted">遊戲結束後可在中央查看全員身分。</p>
              )}
            </section>
          )}
        </aside>

        {/* 中央：上帝日誌 */}
        <GodLog state={state} />

        {/* 右側／底部：行動面板 */}
        <aside className="game-right">
          {/* 發言區 */}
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
                      placeholder="輸入發言內容"
                      onChange={(e) => setSpeechText(e.target.value)}
                      disabled={speechLocked}
                    />
                    <div className="action-row">
                      <button type="submit" className="btn btn-primary" disabled={speechLocked || speechText.trim().length === 0}>
                        送出發言
                      </button>
                      <button type="button" className="btn btn-ghost" disabled={speechLocked} onClick={endSpeech}>
                        結束發言
                      </button>
                    </div>
                  </form>
                  {speechLocked && <p className="hint-ok">已送出，等待下一位。</p>}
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

          {/* 夜晚面板 */}
          {NIGHT_PHASES.includes(phase) && (
            <NightPanel state={state} onNightAction={nightAction} onCupidLink={cupidLink} />
          )}

          {/* 第二階段：白天主動技能（僅伺服端 privateInfo.canXxx 為 true 時顯示） */}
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
                  <button
                    type="button"
                    className="btn btn-primary"
                    disabled={skillLocked || skillTarget === null}
                    onClick={() => skillTarget && knightDuel(skillTarget)}
                  >
                    騎士決鬥
                  </button>
                )}
                {privateInfo.canSilence && (
                  <button
                    type="button"
                    className="btn btn-primary"
                    disabled={skillLocked || skillTarget === null}
                    onClick={() => skillTarget && elderSilence(skillTarget)}
                  >
                    長老禁言
                  </button>
                )}
                {privateInfo.canExplode && (
                  <>
                    <button
                      type="button"
                      className="btn btn-danger"
                      disabled={skillLocked || skillTarget === null}
                      onClick={() => skillTarget && whiteWolfExplode(skillTarget)}
                    >
                      白狼王自爆（帶走目標）
                    </button>
                    <button
                      type="button"
                      className="btn btn-ghost"
                      disabled={skillLocked}
                      onClick={() => whiteWolfExplode(null)}
                    >
                      自爆（不帶人）
                    </button>
                  </>
                )}
              </div>
              {skillLocked && !skillError && <p className="hint-ok">技能已送出，等待判定。</p>}
            </section>
          )}

          {/* 投票 */}
          {VOTE_PHASES.includes(phase) && (
            <section className="panel vote-panel">
              <header className="panel-head">
                <h2>{phase === 'EXILE_PK' ? '平票 PK 投票' : '投票放逐'}</h2>
                <span className="panel-sub">已投票 {state.votedCount} 人</span>
              </header>
              <p className="mini-desc">
                {phase === 'EXILE_PK' ? '僅能投給 PK 候選人，或棄票。' : '選擇要放逐的玩家，或棄票。'}
              </p>
              <div className="vote-grid">
                {voteTargets.map((pid) => {
                  const seat = state.seats.find((s) => s.playerId === pid);
                  return (
                    <button
                      type="button"
                      className="btn btn-target"
                      key={pid}
                      disabled={votedToken === state.phaseToken}
                      onClick={() => vote(pid)}
                    >
                      {seat?.index ?? '?'} 號 {nameOf(pid)}
                    </button>
                  );
                })}
              </div>
              <div className="action-row">
                <button
                  type="button"
                  className="btn btn-ghost"
                  disabled={votedToken === state.phaseToken}
                  onClick={() => vote(null)}
                >
                  棄票
                </button>
              </div>
              {votedToken === state.phaseToken && <p className="hint-ok">已送出投票，等待開票。</p>}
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
                        <button
                          type="button"
                          className="btn btn-target"
                          key={s.index}
                          disabled={shotToken === state.phaseToken}
                          onClick={() => hunterShoot(s.playerId)}
                        >
                          {s.index} 號 {nameOf(s.playerId)}
                        </button>
                      ))}
                  </div>
                  <button
                    type="button"
                    className="btn btn-ghost"
                    disabled={shotToken === state.phaseToken}
                    onClick={() => hunterShoot(null)}
                  >
                    不帶人
                  </button>
                  {shotToken === state.phaseToken && <p className="hint-ok">已送出，等待判定。</p>}
                </>
              ) : (
                <p className="waiting-hint">等待玩家開槍。</p>
              )}
            </section>
          )}

          {/* 非行動階段提示（技能可用時不顯示，避免與技能面板重複） */}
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
              <p className={cls('winner-line', state.winner === 'wolf' ? 'winner-wolf' : 'winner-good')}>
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
              <button type="button" className="btn btn-primary btn-block" onClick={backToLobby}>
                返回大廳
              </button>
              <p className="muted">按下後回到等待大廳，可重新配置並開下一局。</p>
            </section>
          )}
        </aside>
      </div>
    </div>
  );
}

// 編譯期確保 Phase 類型的對照表齊全（避免漏階段）。
const _phaseCheck: Record<Phase, string> = PHASE_LABELS;
void _phaseCheck;
