import type { Phase, Camp, Channel } from '../shared/types.js';

// 夜晚相位標題一律中性，不點名角色（避免從標題推斷本局有哪些角色）。
export const PHASE_LABELS: Record<Phase, string> = {
  WAITING: '等待大廳',
  NIGHT_JAIL: '夜晚・準備',
  NIGHT_GUARD: '夜晚・第 1 步',
  NIGHT_WOLF: '夜晚・第 2 步',
  NIGHT_WITCH: '夜晚・第 3 步',
  NIGHT_SEER: '夜晚・第 4 步',
  DAWN: '天亮',
  SHERIFF_ELECTION: '警長競選',
  DAY_SPEECH: '白天・輪麥發言',
  DAY_VOTE: '白天・投票放逐',
  EXILE_PK: '放逐・平票 PK',
  LAST_WORDS: '遺言',
  HUNTER_SHOOT: '開槍',
  CHECK_WIN: '勝負判定',
  // V20 輕量模式：夜間標題保持中性，不點名當前步驟的角色。
  SMALL_NIGHT: '夜晚',
  SMALL_DISCUSS: '白天・自由討論',
  GAME_OVER: '遊戲結束',
};

export const CAMP_LABELS: Record<Camp, string> = {
  wolf: '狼人陣營',
  god: '神職',
  villager: '平民',
  third: '第三方',
};

export const CHANNEL_LABELS: Record<Channel, string> = {
  system_log: '上帝',
  public_speech: '發言',
  dead_chat: '死者頻道',
  lobby_chat: '大廳聊天',
  ghost_chat: '私聊',
};

export const NIGHT_PHASES: Phase[] = [
  'NIGHT_JAIL',
  'NIGHT_GUARD',
  'NIGHT_WOLF',
  'NIGHT_WITCH',
  'NIGHT_SEER',
  'SMALL_NIGHT',
];

export const SPEECH_PHASES: Phase[] = ['DAY_SPEECH', 'LAST_WORDS'];

export const VOTE_PHASES: Phase[] = ['DAY_VOTE', 'EXILE_PK'];

export function winnerLabel(winner: 'wolf' | 'good' | 'draw' | null): string {
  if (winner === 'wolf') return '狼人勝';
  if (winner === 'good') return '好人勝';
  if (winner === 'draw') return '平手・無人獲勝';
  return '勝負未定';
}

export function formatClock(ts: number): string {
  const d = new Date(ts);
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  const ss = String(d.getSeconds()).padStart(2, '0');
  return `${hh}:${mm}:${ss}`;
}
