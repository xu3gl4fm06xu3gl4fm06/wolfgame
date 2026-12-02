import type { PublicSeat } from '../../shared/types.js';
import { cls } from '../helpers.js';

interface Props {
  seat: PublicSeat;
  isSelf: boolean;
  voted?: boolean;
  onPick?: (seatIndex: number) => void;
  disabled?: boolean;
  // 主持人 + WAITING 時，點別人卡片開啟管理選單（踢人）。
  onHostPick?: (seatIndex: number, playerId: string) => void;
  hostMode?: boolean;
}

// 座位卡：點擊空位入座、點自己離座；主持人模式下點其他已入座者交給上層處理。
// 他人角色一律不顯示。
export default function SeatCard({
  seat,
  isSelf,
  voted = false,
  onPick,
  disabled = false,
  onHostPick,
  hostMode = false,
}: Props) {
  const empty = seat.playerId === null;
  const hostClickable = Boolean(hostMode && !isSelf && !empty && onHostPick);
  const normalClickable = !disabled && (empty || isSelf) && Boolean(onPick);
  const clickable = !disabled && (normalClickable || hostClickable);

  const label = empty ? '空位・點擊入座' : seat.nickname ?? '玩家';
  const status = empty
    ? '空位'
    : [
        seat.isAi ? 'AI' : '',
        seat.isHost ? '主持人' : '',
        seat.ready ? '已準備' : '未準備',
        seat.alive === false ? '已出局' : seat.alive === true ? '存活' : '',
      ]
        .filter(Boolean)
        .join('・');

  const handleClick = () => {
    if (hostClickable) {
      onHostPick?.(seat.index, seat.playerId as string);
    } else {
      onPick?.(seat.index);
    }
  };

  return (
    <button
      type="button"
      className={cls('seat-card', empty && 'seat-empty', isSelf && 'seat-self', clickable && 'seat-clickable')}
      disabled={!clickable}
      onClick={clickable ? handleClick : undefined}
      title={hostClickable ? '主持人：點擊管理此成員' : isSelf ? '點擊離座' : empty ? '點擊入座' : undefined}
    >
      <span className="seat-index">{seat.index}</span>
      <span className="seat-name">{label}</span>
      <span className="seat-status">{status}</span>
      {seat.isAi && <span className="seat-ai-tag">AI</span>}
      {voted && <span className="seat-voted">已投票</span>}
      {isSelf && <span className="seat-self-tag">我</span>}
    </button>
  );
}
