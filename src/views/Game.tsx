import { useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { LightString } from '../components/Christmas.js';
import { typedSocket } from '../socket.js';
import { emitWithAck } from '../ackUx.js';
import { MAX_MESSAGE } from '../../shared/constants.js';
import { ROLE_BY_ID } from '../../shared/constants.js';
import type { PublicState, Phase, SkillAck, SmallNightActionPayload } from '../../shared/types.js';
import { NIGHT_PHASES, SPEECH_PHASES, VOTE_PHASES, PHASE_LABELS, winnerLabel } from '../labels.js';
import { actionMeta, cls } from '../helpers.js';
import { playSfx } from '../audio.js';
import Countdown from '../components/Countdown.js';
import RoleCard from '../components/RoleCard.js';
import RoleAvatar from '../components/RoleAvatar.js';
import NightPanel from '../components/NightPanel.js';
import SmallNightPanel from '../components/SmallNightPanel.js';
import { IconBook, IconWarning, PlayerAvatar } from '../components/Icons.js';
import LazyDocOverlay from '../components/LazyDocOverlay.js';
import { useFeedScroll } from '../useFeedScroll.js';
import { FeedList, useTailWindow, type FeedItem } from '../components/FeedList.js';
import { chatInputProps, useImeGuard, useQueuedSend } from '../inputUx.js';

interface Props {
  state: PublicState;
  onCloseRoom: () => void;
  onBackToHub: () => void;
  muteButton?: ReactNode;
}

// V12 對局頁＝聊天室：頂部一行狀態、玩家頭像列、訊息流佔滿、底部浮動操作區＋輸入框。
// 公告只進訊息流一次，不再紅條／toast 重複。
export default function Game({ state, onCloseRoom, onBackToHub, muteButton }: Props) {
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
  const [ghostOpen, setGhostOpen] = useState(true);
  const [showRole, setShowRole] = useState(false);
  // CU：對局中也能開說明書（頂欄圖示鈕，與大廳／小遊戲同款；overlay 關閉後回原畫面，
  // 發言輸入等本地狀態都在 Game 內、不因開說明書遺失）。
  const [showManual, setShowManual] = useState(false);
  const [resetSent, setResetSent] = useState(false); // CO 再來一局連點鎖
  useEffect(() => { if (phase !== 'GAME_OVER') setResetSent(false); }, [phase]);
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
      // EK：夜晚子階段（獄卒→守衛→狼→女巫→預言家）只在入夜那一刻響一次，
      // 舊版每進一個子階段就重播整段夜晚音效，連疊五次。
      if (NIGHT_PHASES.includes(phase) && !NIGHT_PHASES.includes(prev.phase)) playSfx('night');
      else if (phase === 'DAWN') playSfx('dawn');
      else if (VOTE_PHASES.includes(phase)) playSfx('vote');
    }
    if (state.currentSpeakerId !== prev.speaker && state.currentSpeakerId === self.playerId) playSfx('yourTurn');
    if (state.winner !== null && prev.winner === null) {
      // EK：輸了不要播勝利音。狼陣營看 winner==='wolf'，其餘陣營看 'good'；平手不播。
      const camp = self.role ? ROLE_BY_ID[self.role].camp : null;
      const won = (camp === 'wolf' && state.winner === 'wolf') || (camp !== null && camp !== 'wolf' && state.winner === 'good');
      if (state.winner !== 'draw') playSfx(won ? 'win' : 'lose');
    }
    // 訊息音效由 App 的 message 事件統一播放，這裡不再重複播一次。
    sfxRef.current = { phase, speaker: state.currentSpeakerId, winner: state.winner, msgs: state.messages.length };
  }, [phase, state.currentSpeakerId, state.winner, state.messages.length, self.playerId]);

  const nameOf = (pid: string | null): string =>
    pid === null ? '（無）' : state.nicknameByPlayerId[pid] ?? '未知玩家';

  // 發言可連續多則（伺服端僅以 2 秒節流防洗版），不再有一則限制。
  const ime = useImeGuard();
  const queueSpeak = useQueuedSend(2050); // 伺服器發言節流 2 秒
  const queueChat = useQueuedSend(1050); // 出局／幽靈頻道節流 1 秒（共用同一佇列）
  const speak = (e: FormEvent) => {
    e.preventDefault();
    if (ime.shouldBlockSubmit()) return;
    const text = speechText.trim();
    if (!text) return;
    queueSpeak(() => typedSocket.emit('speak', { text, ...meta }));
    setSpeechText('');
  };

  const forceAdvance = () => typedSocket.emit('force_advance');

  // V20 輕量模式：夜間行動與主持人提前結束自由討論。
  // EW：走 emitWithAck，斷線不 buffer 過期操作；被拒／逾時回呼 onError 解鎖面板。
  const smallNightAction = (payload: SmallNightActionPayload, onError: (msg: string) => void) => {
    emitWithAck(typedSocket, 'small_night_action', payload, (ack: SkillAck | undefined) => {
      if (ack && !ack.ok) onError(ack.error?.message ?? '行動無法送出，請重新選擇');
    }, onError);
  };
  const smallEndDiscussion = () => {
    setSkillError(null);
    emitWithAck(typedSocket, 'small_end_discussion', (ack: SkillAck | undefined) => {
      if (ack && !ack.ok) setSkillError(ack.error?.message ?? '無法結束討論，請稍後再試');
    }, setSkillError);
  };

  const endSpeech = () => {
    if (endSentToken === state.phaseToken) return;
    typedSocket.emit('end_speech', meta);
    setEndSentToken(state.phaseToken);
  };

  const sendDeadChat = (e: FormEvent) => {
    e.preventDefault();
    if (ime.shouldBlockSubmit()) return;
    const text = deadText.trim();
    if (!text) return;
    queueChat(() => typedSocket.emit('chat_dead', { text }));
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

  const backToLobby = () => {
    if (resetSent) return;
    // EV：斷線不送（避免 buffer 過期 reset）、失敗/無回應 8 秒解鎖可重按。
    if (!typedSocket.connected) { setSkillError('目前斷線，恢復連線後再操作'); return; }
    setResetSent(true);
    typedSocket.emit('reset_game');
    window.setTimeout(() => setResetSent(false), 8000);
  };
  const hostSeat = state.seats.find((s) => s.isHost && s.playerId !== null);
  // CO 結算聊天：沿用 lobby_chat 頻道（伺服端 GAME_OVER 開放），回大廳時清空。
  const sendSettleChat = (e: FormEvent) => {
    e.preventDefault();
    if (ime.shouldBlockSubmit()) return;
    const text = speechText.trim();
    if (!text) return;
    queueSpeak(() => typedSocket.emit('chat_lobby', { text }));
    setSpeechText('');
  };

  const confirmClose = () => {
    if (window.confirm('關閉後會刪除本局所有資料，所有人回到遊戲選擇頁，確定？')) onCloseRoom();
  };

  // 第二階段主動技能：伺服端為唯一權威（privateInfo.canXxx 決定是否顯示）。
  const handleSkillAck = (ack: SkillAck | undefined) => {
    if (ack && !ack.ok) setSkillError(ack.error?.message ?? '技能無法使用，請稍後再試');
  };

  const cupidLink = (firstId: string, secondId: string) => {
    emitWithAck(typedSocket, 'cupid_link', { firstId, secondId }, handleSkillAck, setSkillError);
  };

  const knightDuel = (targetId: string) => {
    if (skillSentToken === state.phaseToken) return;
    setSkillSentToken(state.phaseToken);
    setSkillError(null);
    emitWithAck(typedSocket, 'knight_duel', { targetId }, handleSkillAck, (m) => { setSkillSentToken(null); setSkillError(m); });
  };

  const elderSilence = (targetId: string) => {
    if (skillSentToken === state.phaseToken) return;
    setSkillSentToken(state.phaseToken);
    setSkillError(null);
    emitWithAck(typedSocket, 'elder_silence', { targetId }, handleSkillAck, (m) => { setSkillSentToken(null); setSkillError(m); });
  };

  const whiteWolfExplode = (targetId: string | null) => {
    if (skillSentToken === state.phaseToken) return;
    setSkillSentToken(state.phaseToken);
    setSkillError(null);
    emitWithAck(typedSocket, 'white_wolf_explode', { targetId }, handleSkillAck, (m) => { setSkillSentToken(null); setSkillError(m); });
  };

  // 幽靈私聊：發起（本局一次）與回話（僅伺服端裁剪給兩人的會話可見）。
  const deadSeats = state.seats.filter((s) => s.playerId !== null && s.alive === false);
  const ghostMessages = useMemo(() => state.messages.filter((m) => m.channel === 'ghost_chat'), [state.messages]);

  const startGhostTalk = () => {
    if (!ghostPick) return;
    setGhostError(null);
    emitWithAck(typedSocket, 'ghost_talk', { targetId: ghostPick }, (ack: SkillAck | undefined) => {
      if (ack && !ack.ok) setGhostError(ack.error?.message ?? '無法發起私聊，請稍後再試');
    }, setGhostError);
  };

  const sendGhostReply = (e: FormEvent) => {
    e.preventDefault();
    if (ime.shouldBlockSubmit()) return;
    const text = ghostText.trim();
    if (!text) return;
    queueChat(() => typedSocket.emit('ghost_reply', { text }));
    setGhostText('');
  };

  const livingSeats = state.seats.filter((s) => s.playerId !== null);
  const livingOthers = livingSeats.filter((s) => s.playerId !== self.playerId && s.alive !== false);
  const skillLocked = skillSentToken === state.phaseToken;
  const skillAvailable = privateInfo.canDuel || privateInfo.canSilence || privateInfo.canExplode || privateInfo.canActNight;
  const speakerIsMe = state.currentSpeakerId === self.playerId;
  const speechActive = SPEECH_PHASES.includes(phase) && speakerIsMe;
  // V20 輕量自由討論：所有存活玩家隨時可多次發言（沿用 speak 事件）。
  const discussActive = phase === 'SMALL_DISCUSS' && !isDead && self.seatIndex !== null;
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
  const seatIndexByPlayerId = useMemo(
    () => new Map(state.seats.filter((s) => s.playerId !== null).map((s) => [s.playerId as string, s.index])),
    [state.seats],
  );
  const aiTakeoverIds = useMemo(
    () => new Set(state.seats.filter((s) => s.aiTakeover).map((s) => s.playerId)),
    [state.seats],
  );
  // DZ：打字每鍵重 render 時 messages 參照不變，filter 不重跑（長局 1000 則）。
  const chatMessages = useMemo(() => state.messages.filter(
    (m) => m.channel === 'public_speech' || m.channel === 'dead_chat' || m.channel === 'lobby_chat' || m.channel === 'system_log',
  ), [state.messages]);
  // EE：訊息流視窗化（FeedList 只 render 最後一段，上滑往前展開）。
  const feedItems = useMemo<FeedItem[]>(() => chatMessages.map((m) => ({
    id: m.id, ts: m.ts, text: m.text, nickname: m.nickname, senderId: m.senderId,
    system: m.channel === 'system_log',
    nickSuffix: `${m.senderId && aiTakeoverIds.has(m.senderId) ? '・AI 接管' : ''}${m.channel === 'dead_chat' ? '・出局頻道' : ''}` || undefined,
  })), [chatMessages, aiTakeoverIds]);
  // DU：幽靈私聊也要自動捲到最新（原本一般 div，新訊息落在可視區外看不到）。
  const { ref: ghostRef, onScroll: onGhostScroll } = useFeedScroll(ghostMessages, self.playerId);
  const ghostWindow = useTailWindow(ghostMessages, ghostRef);
  // CC：玩家列橫滑時，PK 候選／當前發言者可能整排在畫面外（10 人局候選在 9、10 號時
  // 可選玩家一個都看不到）。進階段時把玩家列捲到該玩家，不捲整頁。
  const stripRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const strip = stripRef.current;
    if (!strip) return;
    const focusId = phase === 'EXILE_PK' ? state.pkCandidates[0]
      : SPEECH_PHASES.includes(phase) ? state.currentSpeakerId : null;
    if (!focusId) return;
    const chip = strip.querySelector<HTMLElement>(`[data-pid="${focusId}"]`);
    if (!chip) return;
    const target = chip.offsetLeft - (strip.clientWidth - chip.offsetWidth) / 2;
    strip.scrollTo({ left: Math.max(0, target), behavior: 'smooth' });
    // 只在進階段（phaseToken 變）時捲一次，玩家自己滑開後不搶回去。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.phaseToken]);

  const iAmIdiotRevealed = state.idiotRevealed[self.playerId] === true;
  const canVoteNow = VOTE_PHASES.includes(phase) && !isDead && !iAmIdiotRevealed && self.seatIndex !== null && votedToken !== state.phaseToken;
  // 投票分母與伺服端 allActionsSubmitted 一致：存活且未翻牌白痴。
  const eligibleVoters = state.seats.filter(
    (x) => x.playerId !== null && x.alive !== false && !state.idiotRevealed[x.playerId],
  ).length;
  const stripScrollable = state.seats.filter((x) => x.playerId !== null).length > 6;
  const canShootNow = phase === 'HUNTER_SHOOT' && iAmHunterShooter && shotToken !== state.phaseToken;
  const canSkillPick = (privateInfo.canDuel || privateInfo.canSilence || privateInfo.canExplode) && !skillLocked;
  const stripSelectable = (pid: string, alive: boolean | null) =>
    (canVoteNow && voteTargets.includes(pid)) ||
    (canShootNow && alive !== false && pid !== self.playerId) ||
    (canSkillPick && alive !== false && pid !== self.playerId);
  const stripClick = (pid: string) => {
    if (canVoteNow && voteTargets.includes(pid)) vote(pid);
    else if (canShootNow && pid !== self.playerId) hunterShoot(pid);
    else if (canSkillPick && pid !== self.playerId) setSkillTarget(pid);
  };
  const pkNames = state.pkCandidates.map((pid) => seatLabelOf(pid)).join('、');
  const dockPrompt = isGameOver ? winnerLabel(state.winner)
    : phase === 'SMALL_NIGHT' ? (privateInfo.smallCanAct ? '輪到你夜間行動' : '夜晚行動中，等待其他玩家')
    : phase === 'SMALL_DISCUSS' ? '自由討論中，大家都可以發言'
    : phase === 'LAST_WORDS' && speechActive ? '輪到你發表遺言'
    : phase === 'LAST_WORDS' ? `等 ${state.currentSpeakerNickname ?? nameOf(state.currentSpeakerId)} 發表遺言`
    : speechActive ? '輪到你發言'
    : SPEECH_PHASES.includes(phase) ? `等 ${state.currentSpeakerNickname ?? nameOf(state.currentSpeakerId)} 發言`
    : canVoteNow && phase === 'EXILE_PK' ? `PK 候選：${pkNames}。點上方玩家投 PK 票（點了就送出）`
    : canVoteNow ? '點上方玩家投票放逐'
    : VOTE_PHASES.includes(phase) ? (isDead ? '你已出局，無法投票' : iAmIdiotRevealed ? '你已翻牌，失去投票權' : votedToken === state.phaseToken ? '已送出投票，等待開票' : '投票中…')
    : canShootNow ? '點上方玩家帶走他，或不帶人'
    : NIGHT_PHASES.includes(phase) ? (privateInfo.canActNight ? '輪到你夜間行動' : '夜晚行動中，等待其他玩家')
    : '等待上帝推進流程…';

  return (
    <div className="view view-game chatroom">
      {/* 頂部只留一行：階段／輪次／倒數＋自己角色＋控制 */}
      <header className="chatroom-head">
        <div className="chatroom-status">
          <strong>{PHASE_LABELS[phase]}</strong>
          <span>第 {state.round} 輪</span>
          {!isGameOver && <span className="chatroom-count"><Countdown deadline={state.deadline} /></span>}
          {state.mode === 'small' && <span>輕量模式</span>}
        </div>
        <button type="button" className={cls('role-chip', isDead && 'role-chip-dead')} onClick={() => setShowRole((v) => !v)} aria-expanded={showRole}
          aria-label={`你的身分：${self.role ? ROLE_BY_ID[self.role].name : '未公開'}${isDead ? '，已出局' : ''}，點看角色卡`}>
          <RoleAvatar roleId={self.role} size={26} />
          <span>{self.role ? ROLE_BY_ID[self.role].name : '身分'}{state.mode === 'small' && !isGameOver && self.role ? '・初始牌' : ''}{isDead ? '・出局' : ''}</span>
        </button>
        <div className="view-head-actions">
          {muteButton}
          <button type="button" className="icon-btn manual-btn manual-btn-ingame" title="遊玩說明" aria-label="遊玩說明" onClick={() => setShowManual(true)}><IconBook size={19} /></button>
          {self.isHost && (
            <button type="button" className="btn btn-danger btn-small" onClick={confirmClose}>關房</button>
          )}
        </div>
      </header>
      <LightString className="chatroom-lights" />

      {/* 玩家頭像列：清楚可點，投票／開槍／技能直接點人 */}
      <div className="player-strip" role="group" aria-label="玩家列表" ref={stripRef}>
        {state.seats.filter((s) => s.playerId !== null).map((s) => {
          const pid = s.playerId as string;
          const isMe = pid === self.playerId;
          const selectable = stripSelectable(pid, s.alive);
          const speaking = state.currentSpeakerId === pid;
          return (
            <button
              type="button"
              key={s.index}
              data-pid={pid}
              disabled={!selectable}
              onClick={() => stripClick(pid)}
              aria-label={`${s.index} 號 ${s.nickname ?? '玩家'}，${isGameOver && state.revealedRoles?.[pid] ? ROLE_BY_ID[state.revealedRoles[pid]].name : phase === 'LAST_WORDS' && speaking ? '遺言中' : phase === 'EXILE_PK' && state.pkCandidates.includes(pid) ? 'PK 候選' : s.aiTakeover ? 'AI 接管，座位保留' : s.alive === false ? '出局' : !s.online && !s.isAi ? '離線，座位保留' : speaking ? '發言中' : s.isHost ? '主持' : '存活'}${isMe ? '，你自己' : ''}${selectable ? '，點選' : ''}`}
              className={cls('player-chip', isMe && 'is-me', s.alive === false && 'is-dead', s.aiTakeover && 'is-ai-takeover', !s.online && !s.isAi && 'is-offline',
                speaking && 'is-speaking', selectable && 'is-selectable', skillTarget === pid && 'is-picked',
                phase === 'EXILE_PK' && state.pkCandidates.includes(pid) && 'is-pk-candidate')}
            >
              <span className="player-chip-avatar"><PlayerAvatar size={40} seed={s.index} /><span className="player-chip-seat">{s.index}</span></span>
              <span className="player-chip-name">{s.nickname ?? '玩家'}</span>
              <span className="player-chip-flag">
                {isGameOver && state.revealedRoles?.[pid] ? ROLE_BY_ID[state.revealedRoles[pid]].name
                  : phase === 'LAST_WORDS' && speaking ? '遺言中'
                  : phase === 'EXILE_PK' && state.pkCandidates.includes(pid) ? 'PK 候選'
                  : s.aiTakeover ? 'AI 接管' : s.alive === false ? '出局' : !s.online && !s.isAi ? '離線' : speaking ? '發言中' : s.isHost ? '主持' : '存活'}
              </span>
            </button>
          );
        })}
      </div>

      {!isGameOver && (state.mode === 'small' || state.publicRoleConfig.length > 0 || revealedIds.length > 0 || state.silencedThisDay || state.crowCurseForVote || state.hasLovers || state.soulSwapCount > 0 || state.smallTopic) && (
        <div className="flag-row">
          {state.mode === 'small' && <span className="public-flag">輕量模式：3 張中央牌，一夜行動後自由討論，投票一次定勝負</span>}
          {state.smallTopic && <span className="public-flag">題目：{state.smallTopic}</span>}
          {state.soulSwapCount > 0 && <span className="public-flag public-flag-soul"><IconWarning size={14} /> 靈魂互換 ×{state.soulSwapCount}，重新確認能力</span>}
          {state.publicRoleConfig.length > 0 && (
            <span className="public-flag">本局角色：{state.publicRoleConfig.map((r) => `${r.name} ×${r.count}`).join('、')}</span>
          )}
          {revealedIds.map((pid) => <span className="public-flag" key={`reveal-${pid}`}>{seatLabelOf(pid)} 已翻牌</span>)}
          {state.silencedThisDay && <span className="public-flag">跳過發言：{seatLabelOf(state.silencedThisDay)}</span>}
          {state.crowCurseForVote && <span className="public-flag">投票加票：{seatLabelOf(state.crowCurseForVote)}</span>}
          {state.hasLovers && <span className="public-flag">本局有特殊連結</span>}
        </div>
      )}

      {/* 訊息流佔滿主要畫面：發言＋公告同一條，公告只出現一次 */}
      <FeedList items={feedItems} selfId={self.playerId} seatIndexByPlayerId={seatIndexByPlayerId}
        emptyText="尚無訊息，流程開始後會即時出現在這裡。" />

      {/* 底部浮動操作區：當前行動＋輸入框在最底 */}
      <div className="action-dock">
        {showRole && (
          <div className="dock-role role-overlay">
            <button type="button" className="btn btn-small btn-ghost role-close" onClick={() => setShowRole(false)}>關閉</button>
            <RoleAvatar roleId={self.role} size={56} />
            <RoleCard role={self.role} compact />
            {state.mode === 'small' && !isGameOver && (
              <p className="dock-hint">這是你的初始牌，最終牌可能已被換走。</p>
            )}
            {isDead && <p className="dead-badge">你已出局</p>}
          </div>
        )}

        <p className={cls('dock-prompt', speechActive && 'dock-prompt-hot')}>
          {dockPrompt}
          {(SPEECH_PHASES.includes(phase) || VOTE_PHASES.includes(phase) || phase === 'SMALL_NIGHT' || phase === 'SMALL_DISCUSS') && !isGameOver && (
            <span className="dock-count">{state.deadline === 0 ? <Countdown deadline={state.deadline} /> : <>剩餘 <Countdown deadline={state.deadline} /></>}</span>
          )}
          {VOTE_PHASES.includes(phase) && <span className="dock-count">已投票 {state.votedCount}/{eligibleVoters} 人</span>}
        </p>

        {NIGHT_PHASES.includes(phase) && phase !== 'SMALL_NIGHT' && (
          <NightPanel state={state} onNightAction={nightAction} onCupidLink={cupidLink} />
        )}

        {phase === 'SMALL_NIGHT' && (
          <SmallNightPanel state={state} onAction={smallNightAction} />
        )}

        {phase === 'SMALL_DISCUSS' && self.isHost && (
          <div className="dock-actions">
            <button type="button" className="btn btn-small btn-ghost" onClick={smallEndDiscussion}>
              主持人：結束討論進投票
            </button>
            {skillError && <p className="hint-bad">{skillError}</p>}
          </div>
        )}

        {(privateInfo.canDuel || privateInfo.canSilence || privateInfo.canExplode) && (
          <div className="dock-actions">
            <span className="dock-hint">{skillTarget ? `已選 ${seatLabelOf(skillTarget)}` : '先點上方玩家選目標'}</span>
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
                  onClick={() => skillTarget && whiteWolfExplode(skillTarget)}>自爆帶走目標</button>
                <button type="button" className="btn btn-ghost" disabled={skillLocked}
                  onClick={() => whiteWolfExplode(null)}>自爆不帶人</button>
              </>
            )}
            {skillError && <p className="hint-bad">{skillError}</p>}
            {skillLocked && !skillError && <p className="hint-ok">技能已送出，等待判定。</p>}
          </div>
        )}

        {(privateInfo.ghostAvailable || privateInfo.ghostChatForMe) && (
          <div className="dock-ghost">
            <button type="button" className="btn btn-small btn-ghost ghost-toggle" aria-expanded={ghostOpen} onClick={() => setGhostOpen((v) => !v)}>
              幽靈私聊 {ghostOpen ? '收起 ▾' : '展開 ▸'}
            </button>
            {!ghostOpen ? null : privateInfo.ghostChatForMe ? (
              <>
                <div className="ghost-feed" ref={ghostRef}
                  onScroll={(e) => { onGhostScroll(); ghostWindow.onScrollExpand(e); }}>
                  {ghostMessages.length === 0
                    ? <p className="muted">私密對話尚無訊息。</p>
                    : (<>
                      {ghostWindow.hidden > 0 && (
                        <button type="button" className="feed-earlier-btn" onClick={ghostWindow.expand}
                          aria-label={`顯示更早的 ${ghostWindow.hidden} 則私聊訊息`}>
                          ↑ 更早的 {ghostWindow.hidden} 則訊息
                        </button>
                      )}
                      {ghostWindow.visible.map((m, i) => (
                        <p className="chat-row" key={m.id ?? `${m.ts}-${ghostMessages.length - ghostWindow.visible.length + i}`}><strong>{m.nickname ?? '玩家'}</strong>：{m.text}</p>
                      ))}
                    </>)}
                </div>
                <form className="chat-form" onSubmit={sendGhostReply}>
                  <input className="text-input" type="text" value={ghostText} maxLength={MAX_MESSAGE}
                    placeholder="輸入私聊訊息" aria-label="幽靈私聊訊息" {...chatInputProps}
                    onCompositionStart={ime.onCompositionStart} onCompositionEnd={ime.onCompositionEnd} onKeyDown={ime.onKeyDown}
                    onChange={(e) => setGhostText(e.target.value)} />
                  <button type="submit" className="btn btn-small" disabled={ghostText.trim().length === 0}>送出</button>
                </form>
              </>
            ) : (
              <div className="action-row">
                <select className="text-input ghost-select" value={ghostPick} onChange={(e) => setGhostPick(e.target.value)} aria-label="選擇已出局玩家私聊">
                  <option value="">喚醒一名出局玩家私聊…</option>
                  {deadSeats.map((s) => (
                    <option key={s.playerId as string} value={s.playerId as string}>{s.index} 號 {s.nickname ?? '玩家'}</option>
                  ))}
                </select>
                <button type="button" className="btn btn-small" disabled={!ghostPick} onClick={startGhostTalk}>喚醒</button>
                {ghostError && <p className="hint-bad">{ghostError}</p>}
              </div>
            )}
          </div>
        )}

        {canVoteNow && (
          <div className="dock-actions">
            <button type="button" className="btn btn-ghost" onClick={() => vote(null)}>棄票</button>
            <span className="dock-hint">點玩家就送出，不能改票{stripScrollable ? '・玩家列可左右滑' : ''}</span>
          </div>
        )}
        {canShootNow && (
          <div className="dock-actions">
            <button type="button" className="btn btn-ghost" onClick={() => hunterShoot(null)}>不帶人</button>
            <span className="dock-hint">點玩家就開槍{stripScrollable ? '・玩家列可左右滑' : ''}</span>
          </div>
        )}
        {phase === 'HUNTER_SHOOT' && !iAmHunterShooter && <p className="dock-hint">等待玩家開槍。</p>}
        {shotToken === state.phaseToken && phase === 'HUNTER_SHOOT' && <p className="hint-ok">已送出，等待判定。</p>}

        {self.isHost && SPEECH_PHASES.includes(phase) && (
          <div className="dock-actions">
            <button type="button" className="btn btn-small btn-ghost" onClick={forceAdvance}>主持人：強制換人</button>
          </div>
        )}

        {isGameOver && (
          <div className="dock-over">
            {state.revealedRoles ? (
              <ul className="reveal-list">
                {state.seats.filter((s) => s.playerId !== null).map((s) => {
                  const pid = s.playerId as string;
                  const roleId = state.revealedRoles?.[pid] ?? null;
                  return (
                    <li key={pid} className={cls('reveal-row', pid === self.playerId && 'reveal-me')}>
                      <span className="reveal-seat">{s.index}</span>
                      <span className="reveal-name">{s.nickname ?? nameOf(pid)}{s.alive === false ? '・出局' : ''}</span>
                      <span className={cls('reveal-role', roleId && `reveal-camp-${ROLE_BY_ID[roleId].camp}`)}>{roleId ? ROLE_BY_ID[roleId].name : '未知'}</span>
                      {pid === self.playerId && <span className="me-tag">我</span>}
                    </li>
                  );
                })}
              </ul>
            ) : <p className="muted">尚未公開身分。</p>}
            {state.mode === 'small' && state.smallFinalCenter && (
              <>
                <p className="dock-hint">中央牌（沒人拿到的 3 張）：</p>
                <div className="small-final-center">
                  {state.smallFinalCenter.map((roleId, i) => (
                    <span className="reveal-row" key={i}>
                      <span className="reveal-seat">{i + 1}</span>
                      <RoleAvatar roleId={roleId} size={28} />
                      <span className="reveal-role">{ROLE_BY_ID[roleId].name}</span>
                    </span>
                  ))}
                </div>
              </>
            )}
            {skillError && <p className="hint-bad">{skillError}</p>}
            <div className="action-row over-actions">
              {self.isHost ? (
                <button type="button" className="btn btn-primary" disabled={resetSent} onClick={backToLobby}>{resetSent ? '回大廳中…' : '再來一局（回大廳）'}</button>
              ) : (
                <span className="dock-hint over-wait-host">等主持人「{hostSeat?.nickname ?? '主持人'}」回大廳再開一局</span>
              )}
              {/* CO：回遊戲室只切自己的畫面（座位保留、可回來看結算），
                  舊版順手 reset_game 把全場結算與聊天一起清掉。 */}
              <button type="button" className="btn btn-ghost" onClick={onBackToHub}>回遊戲室</button>
            </div>
          </div>
        )}

        {speechActive ? (
          <form className="chat-form composer" onSubmit={speak}>
            <input className="text-input" type="text" value={speechText} maxLength={MAX_MESSAGE}
              placeholder={phase === 'LAST_WORDS' ? '輸入遺言，可連續多則…' : '輸入發言，可連續多則…'} aria-label={phase === 'LAST_WORDS' ? '你的遺言' : '你的發言'} {...chatInputProps}
              onCompositionStart={ime.onCompositionStart} onCompositionEnd={ime.onCompositionEnd} onKeyDown={ime.onKeyDown}
              onChange={(e) => setSpeechText(e.target.value)} autoFocus />
            {speechText.length >= MAX_MESSAGE * 0.8 && (
              <span className="char-count" aria-live="polite">{speechText.length}/{MAX_MESSAGE}</span>
            )}
            <button type="submit" className="btn btn-primary" disabled={speechText.trim().length === 0}>送出</button>
            <button type="button" className="btn btn-ghost" disabled={endLocked} onClick={endSpeech}>{phase === 'LAST_WORDS' ? '結束遺言' : '結束發言'}</button>
          </form>
        ) : discussActive ? (
          <form className="chat-form composer" onSubmit={speak}>
            <input className="text-input" type="text" value={speechText} maxLength={MAX_MESSAGE}
              placeholder="自由討論，輸入訊息…" aria-label="自由討論訊息" {...chatInputProps}
              onCompositionStart={ime.onCompositionStart} onCompositionEnd={ime.onCompositionEnd} onKeyDown={ime.onKeyDown}
              onChange={(e) => setSpeechText(e.target.value)} autoFocus />
            <button type="submit" className="btn btn-primary" disabled={speechText.trim().length === 0}>送出</button>
          </form>
        ) : isDead && !isGameOver ? (
          <form className="chat-form composer" onSubmit={sendDeadChat}>
            <input className="text-input" type="text" value={deadText} maxLength={MAX_MESSAGE}
              placeholder="對其他出局玩家發言…" aria-label="出局玩家頻道訊息" {...chatInputProps}
              onCompositionStart={ime.onCompositionStart} onCompositionEnd={ime.onCompositionEnd} onKeyDown={ime.onKeyDown}
              onChange={(e) => setDeadText(e.target.value)} />
            <button type="submit" className="btn btn-primary" disabled={deadText.trim().length === 0}>送出</button>
          </form>
        ) : isGameOver ? (
          <form className="chat-form composer" onSubmit={sendSettleChat}>
            <input className="text-input" type="text" value={speechText} maxLength={MAX_MESSAGE}
              placeholder="結算聊天…" aria-label="結算聊天訊息" {...chatInputProps}
              onCompositionStart={ime.onCompositionStart} onCompositionEnd={ime.onCompositionEnd} onKeyDown={ime.onKeyDown}
              onChange={(e) => setSpeechText(e.target.value)} />
            {speechText.length >= MAX_MESSAGE * 0.8 && (
              <span className="char-count" aria-live="polite">{speechText.length}/{MAX_MESSAGE}</span>
            )}
            <button type="submit" className="btn btn-primary" disabled={speechText.trim().length === 0}>送出</button>
          </form>
        ) : (
          <div className="chat-form composer composer-idle">
            <input className="text-input" type="text" disabled readOnly aria-label="目前不能發言"
              placeholder={phase === 'SMALL_NIGHT' || NIGHT_PHASES.includes(phase) ? '夜晚行動中…' : phase === 'LAST_WORDS' ? `等 ${state.currentSpeakerNickname ?? '其他玩家'} 發表遺言中…` : SPEECH_PHASES.includes(phase) ? `等 ${state.currentSpeakerNickname ?? '其他玩家'} 發言中…` : '行動階段，用上方玩家列或操作區'} />
            <button type="button" className="btn" disabled>送出</button>
          </div>
        )}
      </div>

      {showManual && <LazyDocOverlay title="遊戲說明書" load={() => import('../content/manual.md?raw')} onClose={() => setShowManual(false)} />}
    </div>
  );
}

// 編譯期確保 Phase 類型的對照表齊全（避免漏階段）。
const _phaseCheck: Record<Phase, string> = PHASE_LABELS;
void _phaseCheck;
