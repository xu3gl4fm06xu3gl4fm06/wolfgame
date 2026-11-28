import { useEffect, useState } from 'react';

interface Props {
  deadline: number;
  suffix?: string;
}

// 每秒刷新剩餘秒數；deadline 為伺服端給的絕對時間戳（ms）。
export default function Countdown({ deadline, suffix }: Props) {
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);

  const left = Math.max(0, Math.ceil((deadline - now) / 1000));
  return (
    <span className="countdown" aria-live="off">
      {left} 秒{suffix ?? ''}
    </span>
  );
}
