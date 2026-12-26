import { useState, type FormEvent, type ReactNode } from 'react';
import { MAX_PASSWORD_INPUT, MAX_NICKNAME } from '../../shared/constants.js';
import RoomLogo from '../components/RoomLogo.js';
import { LightString } from '../components/Christmas.js';
import { isChristmasSeason } from '../theme.js';
import { useImeGuard } from '../inputUx.js';

interface LoginResult {
  ok: boolean;
  message?: string;
}

interface Props {
  errorMsg: string | null; // 由 App 帶入（連線錯誤、伺服端錯誤、加入失敗）
  busy: boolean; // authPhase !== 'idle'（由 App 的登入狀態機反映）
  onSubmit: (nickname: string, password: string) => Promise<LoginResult | void>;
  muteButton?: ReactNode;
}

// 入口視圖：受控表單。暱稱／密碼由本元件持有，登入成功進房前不清空（元件卸載才消失）。
// 不自己碰 socket；/api/login 與重連順序由 App 的 handleLogin 統一處理。
export default function Entry({ errorMsg, busy, onSubmit, muteButton }: Props) {
  const [password, setPassword] = useState('');
  const [nickname, setNickname] = useState('');
  const [err, setErr] = useState<string | null>(null);

  const ime = useImeGuard();
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (ime.shouldBlockSubmit()) return;
    if (busy) return;
    if (nickname.trim().length === 0) {
      setErr('請輸入暱稱');
      return;
    }
    if (password.length === 0) {
      setErr('請輸入密碼');
      return;
    }
    setErr(null);
    try {
      const result = await onSubmit(nickname.trim(), password);
      // 失敗訊息顯示在表單；成功時不清空欄位（交給 App 進房後卸載本元件）。
      if (result && !result.ok && result.message) setErr(result.message);
    } catch {
      setErr('無法連線至伺服器，請稍後再試');
    }
  };

  return (
    <div className="entry-wrap">
      <LightString className="entry-lights" />
      {/* V14 層級：登入頁屬網站層，只有主題選擇。狼人殺的 BGM／說明書／版權聲明登入進遊戲後才出現。 */}
      <div className="entry-topbar">{muteButton}</div>
      <form className="entry-card panel" onSubmit={submit} autoComplete="off">
        <RoomLogo size={104} className="entry-logo" />
        <h1 className="entry-title">遊戲室</h1>
        <p className="entry-sub">{'輸入暱稱與密碼，進去挑遊戲'}</p>

        <label className="field-label" htmlFor="entry-nickname">暱稱</label>
        <input
          id="entry-nickname"
          className="text-input"
          type="text"
          value={nickname}
          maxLength={MAX_NICKNAME}
          autoComplete="nickname"
          autoCapitalize="off"
          autoCorrect="off"
          enterKeyHint="next"
          spellCheck={false}
          placeholder="你的暱稱"
          onCompositionStart={ime.onCompositionStart}
          onCompositionEnd={ime.onCompositionEnd}
          onKeyDown={(e) => {
            ime.onKeyDown(e);
            // 暱稱欄按 Enter 是「下一步」不是登入：跳到密碼欄，不要拿空密碼送出
            if (e.key === 'Enter' && !e.defaultPrevented) {
              e.preventDefault();
              document.getElementById('entry-password')?.focus();
            }
          }}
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
          autoCapitalize="off"
          autoCorrect="off"
          spellCheck={false}
          enterKeyHint="go"
          onCompositionStart={ime.onCompositionStart}
          onCompositionEnd={ime.onCompositionEnd}
          onKeyDown={ime.onKeyDown}
          onChange={(e) => setPassword(e.target.value)}
          disabled={busy}
        />

        {(err ?? errorMsg) && <p className="entry-error" role="alert">{err ?? errorMsg}</p>}

        <button type="submit" className="btn btn-primary btn-block" disabled={busy}>
          {busy ? '登入中…' : '進入遊戲室'}
        </button>
        <p className="entry-foot">僅限受邀玩家，請勿分享密碼。</p>
        <p className="entry-foot entry-credit">暴牙 × 吐司 聯合開發中</p>
      </form>
    </div>
  );
}
