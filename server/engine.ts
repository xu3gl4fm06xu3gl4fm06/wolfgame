// 上帝驅動：進 phase 設 deadline、setTimeout 到點自動推進、advanceWhenAllReady 提前推進。
// 本檔負責排程與廣播，狀態變更一律交給 game.ts 的純函式 transition。
import type { RoomState, Phase, RoleId, Winner } from '../shared/types.js';
import { clampSmallDiscussSeconds } from '../shared/constants.js';
import { transition, allActionsSubmitted, smallNightActors } from './game.js';
import type { GameEvent } from './game.js';
import { nightActors } from './roleHandlers.js';
import { nicknameOf } from './state.js';
import { logError } from './logging.js';

export interface EngineDeps {
  getState: () => RoomState;
  broadcast: () => void;
  sendPhaseChanged: (phase: Phase, deadline: number) => void;
  sendSpeakerChanged: (id: string | null, nickname: string | null, deadline: number) => void;
  sendYourTurn: (playerId: string, phase: Phase, deadline: number) => void;
  sendGameOver: (winner: Winner | null, roles: Record<string, RoleId>) => void;
  /** V3：每次進入相位後通知入口層（AI 陪玩依此接手行動／發言）。 */
  onPhaseEntered?: (phase: Phase) => void;
}

function secondsFor(state: RoomState, phase: Phase): number {
  const cfg = state.config;
  switch (phase) {
    case 'NIGHT_JAIL':
    case 'NIGHT_GUARD':
    case 'NIGHT_WOLF':
    case 'NIGHT_WITCH':
    case 'NIGHT_SEER':
      return cfg?.nightSeconds ?? 30;
    case 'DAY_SPEECH': return cfg?.speechSeconds ?? 60;
    case 'DAY_VOTE':
    case 'EXILE_PK': return 0; // 投票不限時，讓真人有時間整理想法
    case 'LAST_WORDS': return cfg?.lastWordsSeconds ?? 60;
    case 'HUNTER_SHOOT': return cfg?.nightSeconds ?? 30;
    case 'DAWN':
    case 'CHECK_WIN': return 1; // 結算展示極短，避免卡局
    case 'SHERIFF_ELECTION': return 1; // Phase 1 跳過
    // V20 輕量模式：夜間每步用 nightSeconds；自由討論用 smallDiscussSeconds。
    case 'SMALL_NIGHT': return cfg?.nightSeconds ?? 30;
    case 'SMALL_DISCUSS': return clampSmallDiscussSeconds(cfg?.smallDiscussSeconds);
    default: return 0;
  }
}

/** 夜間行動階段（含 v3 獄卒關押相位）。 */
function isNightActionPhase(phase: Phase): boolean {
  return phase === 'NIGHT_JAIL' || phase === 'NIGHT_GUARD' || phase === 'NIGHT_WOLF'
    || phase === 'NIGHT_WITCH' || phase === 'NIGHT_SEER';
}

/** 牌型沒有該夜間角色可動作時，用極短 timer 立即跳過，避免空等 nightSeconds。 */
const EMPTY_NIGHT_SKIP_MS = 30;

/** 該 phase 逾時時要送給 transition 的事件。 */
function timeoutEvent(phase: Phase): GameEvent | null {
  switch (phase) {
    case 'NIGHT_JAIL':
    case 'NIGHT_GUARD':
    case 'NIGHT_WOLF':
    case 'NIGHT_WITCH':
    case 'NIGHT_SEER': return { type: 'NIGHT_TIMEOUT' };
    case 'DAWN': return { type: 'DAWN_DONE' };
    case 'SHERIFF_ELECTION': return { type: 'SHERIFF_DONE' };
    case 'DAY_SPEECH': return { type: 'SPEECH_NEXT' };
    case 'DAY_VOTE': return { type: 'VOTE_TIMEOUT' };
    case 'EXILE_PK': return { type: 'PK_TIMEOUT' };
    case 'LAST_WORDS': return { type: 'LAST_WORDS_NEXT' };
    case 'HUNTER_SHOOT': return { type: 'HUNTER_TIMEOUT' };
    case 'CHECK_WIN': return { type: 'CHECK_WIN_DONE' };
    // V20 輕量模式：夜間逾時視為跳過進下一步；討論逾時進投票。
    case 'SMALL_NIGHT': return { type: 'SMALL_NIGHT_TIMEOUT' };
    case 'SMALL_DISCUSS': return { type: 'SMALL_DISCUSS_END' };
    default: return null;
  }
}

export class GodEngine {
  private timer: ReturnType<typeof setTimeout> | null = null;
  private token = 0;

  constructor(private deps: EngineDeps) {}

  stop(): void {
    if (this.timer) { clearTimeout(this.timer); this.timer = null; }
  }

  /** 進 phase：設 deadline、清舊 timer、廣播 phase_changed / speaker_changed / your_turn。 */
  enterPhase(phase: Phase): void {
    if (this.timer) { clearTimeout(this.timer); this.timer = null; }
    const state = this.deps.getState();
    const secs = secondsFor(state, phase);
    // V20 輕量夜晚的行動者依初始牌與當前步驟判定（your_turn 只送他們）。
    const actors = phase === 'SMALL_NIGHT' ? smallNightActors(state) : nightActors(state);
    // 該夜晚階段沒有任何角色可動作（例如板子裡沒有守衛／女巫）：
    // 不要等 cfg.nightSeconds，30ms 後直接送 timeoutEvent 跳到下一階段。
    // apply → enterPhase 重設短 timer → callback 再 apply，鏈會自然走完整輪，不會無限遞迴。
    const skipImmediately = isNightActionPhase(phase) && actors.length === 0;
    // v3 第 4 節：speechSeconds === 0 代表「不限時」——deadline 固定 0、完全不設 timer，
    // 換人只靠 end_speech（SPEECH_NEXT）。apply 會因 phaseToken 變動重新進 enterPhase，
    // 這裡先清掉舊 timer 且不再建立新 timer，故 0 秒時不會有殘留 timer。
    const unlimitedSpeech = phase === 'DAY_SPEECH' && secs === 0;
    const waitMs = skipImmediately ? EMPTY_NIGHT_SKIP_MS : secs * 1000;
    state.deadline = waitMs > 0 ? Date.now() + waitMs : 0;
    this.token = state.phaseToken;
    this.deps.sendPhaseChanged(phase, state.deadline);
    if (phase === 'DAY_SPEECH' || phase === 'LAST_WORDS') {
      this.deps.sendSpeakerChanged(state.currentSpeakerId, nicknameOf(state, state.currentSpeakerId), state.deadline);
    }
    // 夜晚「輪到你行動」只送相關角色
    for (const pid of actors) {
      this.deps.sendYourTurn(pid, phase, state.deadline);
    }
    this.deps.broadcast();

    // V3：通知入口層（AI 陪玩在此接手行動／發言；真人不受影響）。
    this.deps.onPhaseEntered?.(phase);

    // WAITING / GAME_OVER 不排程；waitMs<=0（含 0 秒不限時發言）一律不設 timer，
    // 已在上頭 clearTimeout，確保 0 秒時不會殘留任何舊 timer。
    if (phase === 'WAITING' || phase === 'GAME_OVER' || waitMs <= 0 || unlimitedSpeech) return;
    this.timer = setTimeout(() => {
      try {
        const cur = this.deps.getState();
        // 舊 timer 回呼：phaseToken 或 phase 已變 → 丟棄，避免重放
        if (cur.phaseToken !== this.token || cur.phase !== phase) return;
        const ev = timeoutEvent(phase);
        if (ev) this.apply(ev);
      } catch (err) {
        // timer 例外若不攔會變 uncaughtException；記 stack 供定位，服務繼續。
        logError(`engine-timer:${phase}`, err);
      }
    }, waitMs);
  }

  /** transition 後依新的 state.phase 決定 enterPhase，並補送結束／持麥者事件。 */
  apply(event: GameEvent): void {
    const state = this.deps.getState();
    const before = state.phase;
    const tokenBefore = state.phaseToken;
    transition(state, event);
    const after = state.phase;
    if (after === 'GAME_OVER' && before !== 'GAME_OVER') {
      this.deps.sendGameOver(state.winner, state.revealedRoles ?? {});
    }
    // phase 變了，或同 phase 但 phaseToken 變了（例如 SPEECH_NEXT 換持麥者、
    // 夜間行動提交後推進），都要重新 enterPhase 重設 deadline 與 timer。
    if (after !== before || state.phaseToken !== tokenBefore) {
      this.enterPhase(after);
    } else {
      // 純狀態更新（例如投票累加、發言推播）：只廣播最新狀態
      this.deps.broadcast();
    }
  }

  /** advanceWhenAllReady：所有應行動者都提交時提前推進。 */
  onActionComplete(): void {
    const state = this.deps.getState();
    // 是否提前推進由 allActionsSubmitted 判定（夜間看 advanceWhenAllReady；
    // 不限時投票全員投完一律結算，否則無 timer 兜底會卡死）。
    if (!allActionsSubmitted(state)) return;
    const ev = timeoutEvent(state.phase);
    if (ev) this.apply(ev);
  }

  startFromWaiting(): void {
    this.apply({ type: 'START_GAME' }); // transition 已進 NIGHT_GUARD，apply 會自動 enterPhase
  }
}
