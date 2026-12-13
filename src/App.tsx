import { useCallback, useEffect, useRef, useState } from 'react';
import { socket, typedSocket } from './socket.js';
import { playSfx } from './audio.js';
import { setBgmScene, stopBgm } from './bgm.js';
import type {
  ChatMessage,
  PublicState,
  ErrorPayload,
  RoomClosedPayload,
  KickedPayload,
} from '../shared/types.js';
import Entry from './views/Entry.js';
import DocOverlay from './components/DocOverlay.js';
import ThemePicker from './components/ThemePicker.js';
import BgmControl from './components/BgmControl.js';
import copyrightMd from './content/copyright.md?raw';
import Lobby from './views/Lobby.js';
import Game from './views/Game.js';
import GameHub from './views/GameHub.js';

type View = 'entry' | 'hub' | 'lobby' | 'game';
type AuthPhase = 'idle' | 'loggingIn' | 'joining';

const HEARTBEAT_MS = 10 * 60 * 1000; // 15.6 保活：僅 WAITING 時每 10 分鐘一次

interface LoginResult {
  ok: boolean;
  message?: string;
}

// connect_error 的 err 由 Socket.IO 保留事件送來（ExtendedError extends Error，可能帶 code / data.code）。
// 伺服端 handshake 拒絕時在 err 上帶 code；同時相容訊息文字判斷。
function connectErrorMessage(err: Error): string {
  const e = err as Error & { code?: unknown; data?: unknown };
  const code: unknown =
    e.code ??
    (e.data && typeof e.data === 'object' ? (e.data as { code?: unknown }).code : undefined);
  const text = `${err.message ?? ''} ${String(code ?? '')}`;
  if (code === 'TOO_MANY_CONNECTIONS' || text.includes('連線數過多')) {
    return '同一網路連線數過多，請稍後再試';
  }
  if (code === 'SERVER_FULL' || text.includes('伺服器已滿')) {
    return '伺服器已滿，請稍後再試';
  }
  return '無法連線至伺服器，請稍後再試';
}

// 三視圖單頁：state_update 的 PublicState 為唯一真值來源。
export default function App() {
  const [view, setView] = useState<View>('entry');
  const [state, setState] = useState<PublicState | null>(null);
  const [joined, setJoined] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [toast, setToast] = useState<ChatMessage | null>(null);
  const [connected, setConnected] = useState(socket.connected);
  const [authPhase, setAuthPhase] = useState<AuthPhase>('idle');
  // 進房後（或 room_closed/kicked/leave 後）遞增，強制重掛 Entry，讓表單回到空白。
  const [entryKey, setEntryKey] = useState(0);
  // V11：登入先進暴牙遊戲室，點狼人殺卡才進大廳；對局中一律直接回遊戲。
  const [enteredWolf, setEnteredWolf] = useState(false);
  const enteredWolfRef = useRef(false);
  enteredWolfRef.current = enteredWolf;

  // V4：進房就自動入座＋準備，少按幾個按鈕就能開局。
  const autoSeatedRef = useRef(false);
  const autoReadyRef = useRef(false);

  const stateRef = useRef<PublicState | null>(null);
  stateRef.current = state;
  const joinedRef = useRef(false);
  // 是否曾經成功入房過：用來分辨「首次載入必回的 NO_SESSION」與「登入後 session 失效」。
  const everJoinedRef = useRef(false);
  joinedRef.current = joined;

  // socket 事件 handler 用 ref 讀最新值，避免 stale closure（登入中重連不誤判）。
  const authPhaseRef = useRef<AuthPhase>('idle');
  authPhaseRef.current = authPhase;
  const intentionalDisconnectRef = useRef(false);
  // 登入成功後若原本已連線：先 disconnect，等收到 disconnect 事件再 connect。
  const pendingReconnectRef = useRef(false);

  const setAuth = useCallback((phase: AuthPhase) => {
    authPhaseRef.current = phase;
    setAuthPhase(phase);
  }, []);

  const showToast = useCallback((m: ChatMessage) => {
    setToast(m);
    window.setTimeout(() => setToast((cur) => (cur === m ? null : cur)), 4000);
  }, []);

  // 主動離房／被踢／關房的共同收尾：清本地狀態、回登入頁、清 cookie、主動斷線。
  // intentionalDisconnect 讓 onDisconnect 不會誤顯示「連線已中斷」。
  const resetToEntry = useCallback(
    (message: string) => {
      intentionalDisconnectRef.current = true;
      pendingReconnectRef.current = false;
      joinedRef.current = false;
      setJoined(false);
      setState(null);
      setView('entry');
      setErrorMsg(null);
      setAuth('idle');
      setEntryKey((k) => k + 1);
      enteredWolfRef.current = false;
      setEnteredWolf(false);
      autoSeatedRef.current = false;
      autoReadyRef.current = false;
      stopBgm(); // 回到輸入密碼畫面：BGM 立即停止，進場前不播。
      showToast({ channel: 'system_log', senderId: null, nickname: '系統', text: message, ts: Date.now() });
      void fetch('/api/logout', { method: 'POST', credentials: 'same-origin' });
      typedSocket.disconnect();
    },
    [setAuth, showToast],
  );

  // 登入：POST /api/login 成功後，等 disconnect 事件再 connect，讓新 handshake 帶上 cookie。
  // 失敗時把訊息丟回 Entry（欄位由 Entry 自己保留，App 不清）。
  const handleLogin = useCallback(
    async (nickname: string, password: string): Promise<LoginResult> => {
      setAuth('loggingIn');
      setErrorMsg(null);
      try {
        const res = await fetch('/api/login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ password, nickname }),
          credentials: 'same-origin',
        });
        if (!res.ok) {
          let body: { message?: string } | null = null;
          try {
            body = (await res.json()) as { message?: string };
          } catch {
            body = null;
          }
          const message = body?.message
            ?? (res.status === 401 ? '密碼錯誤' : '登入失敗，請稍後再試');
          setAuth('idle');
          return { ok: false, message };
        }
        // 成功：不在此清空密碼，Entry 會在進房時卸載後自然消失。
        setAuth('joining');
        intentionalDisconnectRef.current = false;
        if (socket.connected) {
          pendingReconnectRef.current = true;
          socket.disconnect(); // onDisconnect 內接到 pendingReconnect 才 connect()
        } else {
          socket.connect();
        }
        return { ok: true };
      } catch {
        setAuth('idle');
        return { ok: false, message: '無法連線至伺服器，請稍後再試' };
      }
    },
    [setAuth],
  );

  const handleCloseRoom = useCallback(() => {
    typedSocket.emit('close_room', (ack) => {
      // 成功時伺服端會廣播 room_closed，由 onRoomClosed 統一收尾。
      if (!ack?.ok) setErrorMsg(ack?.error?.message ?? '無法關閉房間，請稍後再試');
    });
  }, []);

  const handleLeaveRoom = useCallback(() => {
    typedSocket.emit('leave_room', (ack) => {
      if (ack?.ok) {
        resetToEntry('你已離開房間，請重新登入');
      } else {
        setErrorMsg(ack?.error?.message ?? '無法離開房間，請稍後再試');
      }
    });
  }, [resetToEntry]);

  const handleKickPlayer = useCallback((playerId: string) => {
    typedSocket.emit('kick_player', { playerId }, (ack) => {
      if (!ack?.ok) setErrorMsg(ack?.error?.message ?? '無法踢出成員，請稍後再試');
    });
  }, []);

  useEffect(() => {
    const onConnect = () => {
      setConnected(true);
      intentionalDisconnectRef.current = false;
      // 唯一真值來源：連線後一律先發 join 不帶密碼，讓伺服端用 cookie resume。
      // 登入中的重連（authPhase==='joining'）也走這裡，不顯示任何錯誤。
      typedSocket.emit('join', {});
    };

    const onDisconnect = () => {
      setConnected(false);
      // 登入成功後「等 disconnect 再 connect」：此處才真正重新連線，不連續呼叫。
      if (pendingReconnectRef.current) {
        pendingReconnectRef.current = false;
        socket.connect();
        return;
      }
      // 只有已進房（idle + joined）且非主動斷線時才提示；loggingIn/joining 一律不顯示、不重設表單。
      if (authPhaseRef.current === 'idle' && !intentionalDisconnectRef.current && joinedRef.current) {
        setErrorMsg('連線已中斷，正在重新連線…');
      }
    };

    const onConnectError = (err: Error) => {
      setAuth('idle');
      setErrorMsg(connectErrorMessage(err));
      // 欄位由 Entry 自己管理，這裡不清空。
    };

    const onJoined = () => {
      joinedRef.current = true;
      everJoinedRef.current = true;
      setJoined(true);
      setErrorMsg(null);
      setAuth('idle');
      // view 由緊接的 state_update 決定。
    };

    const onJoinFailed = (p: ErrorPayload) => {
      setJoined(false);
      joinedRef.current = false;
      setState(null);
      setView('entry');
      stopBgm();
      setAuth('idle');
      // 首次載入（還沒登入過）伺服端一定回 NO_SESSION，這是正常流程，
      // 不應該在登入頁顯示紅字錯誤。登入後 session 失效才提示。
      if (p.code === 'NO_SESSION' && !everJoinedRef.current) {
        setErrorMsg(null);
        return;
      }
      setErrorMsg(p.message || '尚未登入，請輸入密碼與暱稱');
      // 欄位保留：不遞增 entryKey，Entry 不清空輸入。
    };

    const onState = (p: PublicState) => {
      setState(p);
      setErrorMsg(null); // Bug 17：清掉舊錯誤橫幅
      if (joinedRef.current || p.phase !== 'WAITING') {
        if (p.phase !== 'WAITING') { enteredWolfRef.current = true; setEnteredWolf(true); }
        setView(p.phase !== 'WAITING' ? 'game' : enteredWolfRef.current ? 'lobby' : 'hub');
        setAuth('idle'); // 進房後結束登入／加入中的忙碌
      }
    };

    const onRoomClosed = (p: RoomClosedPayload) => {
      resetToEntry(p.message || '房間已關閉，請重新登入');
    };

    const onKicked = (p: KickedPayload) => {
      resetToEntry(p.message || '你已被主持人移出房間');
    };

    const onError = (p: ErrorPayload) => {
      setErrorMsg(p.message || '發生錯誤');
      showToast({ channel: 'system_log', senderId: null, nickname: '系統', text: p.message, ts: Date.now() });
    };

    const onMessage = (m: ChatMessage) => {
      // V11：聊天/發言在訊息流永遠可見，不再跳 toast 重複顯示；只有系統公告跳提示。
      if (m.channel === 'system_log') showToast(m);
      playSfx('message');
    };

    const onPhaseChanged = () => {
      // 階段名稱／截止時間以緊接的 state_update 為準；移除每階段重複跳的「流程已推進」提示。
      // 保留監聽以維持協定，但不再額外彈 toast。
    };

    const onSpeakerChanged = (p: { currentSpeakerId: string | null; nickname: string | null; deadline: number }) => {
      showToast({
        channel: 'system_log',
        senderId: null,
        nickname: '上帝',
        text: p.nickname ? `現在輪到 ${p.nickname} 發言` : '發言者已更新',
        ts: Date.now(),
      });
    };

    const onGameOver = (p: { winner: 'wolf' | 'good' | 'draw' | null }) => {
      showToast({
        channel: 'system_log',
        senderId: null,
        nickname: '上帝',
        text: p.winner === 'wolf' ? '狼人勝' : p.winner === 'good' ? '好人勝' : p.winner === 'draw' ? '平手・無人獲勝' : '遊戲結束',
        ts: Date.now(),
      });
    };

    const onYourTurn = () => {
      showToast({ channel: 'system_log', senderId: null, nickname: '上帝', text: '輪到你行動', ts: Date.now() });
    };

    const onHeartbeatAck = () => {
      // 保活回覆無需顯示。
    };

    typedSocket.on('connect', onConnect);
    typedSocket.on('disconnect', onDisconnect);
    typedSocket.on('connect_error', onConnectError);
    typedSocket.on('joined', onJoined);
    typedSocket.on('join_failed', onJoinFailed);
    typedSocket.on('state_update', onState);
    typedSocket.on('room_closed', onRoomClosed);
    typedSocket.on('kicked', onKicked);
    typedSocket.on('phase_changed', onPhaseChanged);
    typedSocket.on('speaker_changed', onSpeakerChanged);
    typedSocket.on('message', onMessage);
    typedSocket.on('game_over', onGameOver);
    typedSocket.on('your_turn', onYourTurn);
    typedSocket.on('error', onError);
    typedSocket.on('heartbeat_ack', onHeartbeatAck);

    // 若掛載時連線已建立（StrictMode 二次 mount / HMR），補發一次 join。
    if (socket.connected) typedSocket.emit('join', {});

    return () => {
      typedSocket.off('connect', onConnect);
      typedSocket.off('disconnect', onDisconnect);
      typedSocket.off('connect_error', onConnectError);
      typedSocket.off('joined', onJoined);
      typedSocket.off('join_failed', onJoinFailed);
      typedSocket.off('state_update', onState);
      typedSocket.off('room_closed', onRoomClosed);
      typedSocket.off('kicked', onKicked);
      typedSocket.off('phase_changed', onPhaseChanged);
      typedSocket.off('speaker_changed', onSpeakerChanged);
      typedSocket.off('message', onMessage);
      typedSocket.off('game_over', onGameOver);
      typedSocket.off('your_turn', onYourTurn);
      typedSocket.off('error', onError);
      typedSocket.off('heartbeat_ack', onHeartbeatAck);
    };
  }, [showToast, setAuth, resetToEntry]);

  // 15.6 保活：僅 WAITING 且已連線時每 10 分鐘 emit heartbeat；遊戲中不送。
  useEffect(() => {
    if (!connected || stateRef.current?.phase !== 'WAITING') return;
    const id = window.setInterval(() => {
      if (stateRef.current?.phase === 'WAITING') typedSocket.emit('heartbeat');
    }, HEARTBEAT_MS);
    return () => window.clearInterval(id);
  }, [connected, state?.phase]);

  const [showCopyright, setShowCopyright] = useState(false);

  // V4：加入房間後自動入座（坐進下一個空位）並自動準備，一進來就能玩。
  useEffect(() => {
    if (!joined || !enteredWolf || !state || state.phase !== 'WAITING') return;
    const me = state.seats.find((s) => s.playerId === state.self.playerId);
    if (me) {
      if (!autoReadyRef.current && !me.ready) {
        autoReadyRef.current = true;
        typedSocket.emit('ready', { ready: true });
      }
      return;
    }
    if (!autoSeatedRef.current) {
      autoSeatedRef.current = true;
      const empty = state.seats.find((s) => s.playerId === null);
      if (empty) typedSocket.emit('sit', { seatIndex: empty.index });
    }
  }, [joined, enteredWolf, state]);

  // V4 BGM 場景（第二輪修正）：
  //   兩個模式的大廳（WAITING）→ 一律第二首（partyLobby）；
  //   進入對局（任何模式、任何相位）→ 一律第一首（main），不再隨模式切換。
  useEffect(() => {
    if (!joined) {
      stopBgm();
      return;
    }
    if (!state) return;
    setBgmScene(state.phase === 'WAITING' ? 'partyLobby' : 'main');
  }, [joined, state?.phase]);

  const renderToast = toast && (
    <div className="toast" role="status" onClick={() => setToast(null)}>
      [{toast.nickname ?? '上帝'}] {toast.text}
    </div>
  );

  // 頁首控制：主題選擇＋BGM 音量（自繪喇叭圖示，點開滑桿面板）。
  // 登入前不播 BGM，登入畫面只給主題選擇，不給 BGM 控制。
  const entryControls = <ThemePicker />;
  const muteButton = (
    <>
      <ThemePicker />
      <BgmControl />
    </>
  );

  // 純資料渲染：依 view 切換三視圖。
  if (view === 'entry') {
    const busy = authPhase !== 'idle';
    return (
      <div className="app-root">
        {busy ? (
          <div className="conn-banner">登入中…</div>
        ) : !connected ? (
          <div className="conn-banner">連線中…</div>
        ) : null}
        {renderToast}
        <Entry
          key={entryKey}
          errorMsg={errorMsg}
          busy={busy}
          onSubmit={handleLogin}
          muteButton={entryControls}
        />
      </div>
    );
  }

  if (!state) {
    return (
      <div className="app-root">
        <div className="loading-view">載入遊戲狀態…</div>
        {errorMsg && <div className="conn-banner">{errorMsg}</div>}
      </div>
    );
  }

  return (
    <div className="app-root">
      {errorMsg && <div className="error-banner">{errorMsg}</div>}
      <div className="view-slot">
        {view === 'hub' ? (
          <GameHub
            state={state}
            onEnterWolf={() => { enteredWolfRef.current = true; setEnteredWolf(true); setView(state.phase === 'WAITING' ? 'lobby' : 'game'); }}
            onLeaveRoom={handleLeaveRoom}
            muteButton={muteButton}
          />
        ) : view === 'lobby' ? (
          <Lobby
            state={state}
            onCloseRoom={handleCloseRoom}
            onLeaveRoom={handleLeaveRoom}
            onBackToHub={() => { enteredWolfRef.current = false; setEnteredWolf(false); setView('hub'); }}
            onKickPlayer={handleKickPlayer}
            muteButton={muteButton}
          />
        ) : (
          <Game
            state={state}
            toast={toast}
            onDismissToast={() => setToast(null)}
            onCloseRoom={handleCloseRoom}
            onBackToHub={() => { enteredWolfRef.current = false; setEnteredWolf(false); setView('hub'); }}
            muteButton={muteButton}
          />
        )}
      </div>
      <span className="sr-only" aria-hidden="true">{joined ? '已加入' : '未加入'}</span>
      {joined && (
        <footer className="app-copyright">
          <button type="button" className="copyright-link" onClick={() => setShowCopyright(true)}>
            版權申明
          </button>
        </footer>
      )}
      {showCopyright && (
        <DocOverlay
          title="著作權與免責聲明"
          markdown={copyrightMd}
          onClose={() => setShowCopyright(false)}
        />
      )}
    </div>
  );
}
