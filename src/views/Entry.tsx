import { useEffect, useState, type FormEvent } from 'react';
import { typedSocket } from '../socket.js';
import { MAX_PASSWORD_INPUT, MAX_NICKNAME } from '../../shared/constants.js';

interface Props {
  errorMsg: string | null; // 由 App 帶入（例如連線中斷、伺服端錯誤）
}

function messageFor(status: number, body: { message?: string } | null): string {
  if (body?.message) return body.message;
  if (status === 401) return '密碼錯誤';
  if (status === 429) return '嘗試次數過多，請 15 分鐘後再試';
  return '登入失敗，請稍後再試';
}

// 入口視圖：密碼 + 暱稱 → /api/login → 重連讓 handshake 帶 cookie → 由 App 的 connect handler 發 join。
export default function Entry({ errorMsg }: Props) {
  const [password, setPassword] = useState('');
  const [nickname, setNickname] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  // 登入後若重連失敗（join_failed / error）回到 Entry，解除忙碌並顯示 App 帶入的錯誤。
  useEffect(() => {
    if (errorMsg) {
      setBusy(false);
      setErr(null);
    }
  }, [errorMsg]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    if (nickname.trim().length === 0) {
      setErr('請輸入暱稱');
      return;
    }
    if (password.length === 0) {
      setErr('請輸入密碼');
      return;
    }
    setBusy(true);
    setErr(null);
    try {
      const res = await fetch('/api/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password, nickname: nickname.trim() }),
        credentials: 'same-origin',
      });
      if (!res.ok) {
        let body: { message?: string } | null = null;
        try {
          body = (await res.json()) as { message?: string };
        } catch {
          body = null;
        }
        setErr(messageFor(res.status, body));
        setBusy(false);
        return;
      }
      // 成功：重連讓新 handshake 帶上 httpOnly cookie；App 的 connect handler 會 emit join({})。
      setPassword('');
      typedSocket.disconnect();
      typedSocket.connect();
      // busy 由 App 收到 joined / join_failed 後解除（切換視圖）。
    } catch {
      setErr('無法連線至伺服器，請稍後再試');
      setBusy(false);
    }
  };

  return (
    <div className="entry-wrap">
      <form className="entry-card panel" onSubmit={submit}>
        <h1 className="entry-title">私人狼人殺</h1>
        <p className="entry-sub">請輸入密碼與暱稱</p>

        <label className="field-label" htmlFor="entry-nickname">暱稱</label>
        <input
          id="entry-nickname"
          className="text-input"
          type="text"
          value={nickname}
          maxLength={MAX_NICKNAME}
          autoComplete="nickname"
          placeholder="你的暱稱"
          onChange={(e) => setNickname(e.target.value)}
          disabled={busy}
        />

        <label className="field-label" htmlFor="entry-password">密碼</label>
        <input
          id="entry-password"
          className="text-input"
          type="password"
          value={password}
          maxLength={MAX_PASSWORD_INPUT}
          autoComplete="current-password"
          onChange={(e) => setPassword(e.target.value)}
          disabled={busy}
        />

        {(err ?? errorMsg) && <p className="entry-error">{err ?? errorMsg}</p>}

        <button type="submit" className="btn btn-primary btn-block" disabled={busy}>
          {busy ? '登入中…' : '進入'}
        </button>
        <p className="entry-foot">僅限受邀玩家，請勿分享密碼。</p>
      </form>
    </div>
  );
}
