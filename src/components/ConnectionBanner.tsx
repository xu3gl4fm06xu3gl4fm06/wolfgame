// CJ：斷線／重連橫幅。與一般錯誤分開：不是紅字錯誤，而是「正在處理中」狀態，
// 講清楚座位會不會保留，並給立即重連（網路恢復時不用等退避計時）。
interface Props {
  status: 'reconnecting' | 'offline';
  attempt: number;
  seatNote: string;
  onRetry: () => void;
}

export default function ConnectionBanner({ status, attempt, seatNote, onRetry }: Props) {
  const text = status === 'offline'
    ? '目前離線，恢復後自動重連'
    : `連線中斷，重新連線中${attempt > 0 ? `（第 ${attempt} 次）` : ''}`;
  return (
    <div className="conn-banner conn-banner-live" role="status" aria-live="polite">
      <span className="conn-banner-text">{text}・{seatNote}</span>
      <button type="button" className="btn btn-small conn-retry" onClick={onRetry}>立即重連</button>
    </div>
  );
}
