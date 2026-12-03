import { useEffect, useState } from 'react';

interface Props {
  deadline: number;
  suffix?: string;
}

// 每秒刷新剩餘秒數；deadline 為伺服端給的絕對時間戳（ms）。
// deadline === 0（發言秒數設為不限時）顯示「不限時」，不倒數。
export default function Countdown({ deadline, suffix }: Props) {
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (deadline === 0) return;
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [deadline]);

  if (deadline === 0) {
    // 不限時就不需要再接「後自動推進」之類的後綴，避免出現「不限時 後自動推進」。
    return <span className="countdown" aria-live="off">不限時</span>;
  }

  const left = Math.max(0, Math.ceil((deadline - now) / 1000));
  return (
    <span className="countdown" aria-live="off">
      {left} 秒{suffix ?? ''}
    </span>
  );
}
