import { useCallback, useEffect, useRef, useState } from 'react';
import { socket, typedSocket } from './socket.js';
import type { ChatMessage, PublicState } from '../shared/types.js';
import Entry from './views/Entry.js';
import Lobby from './views/Lobby.js';
import Game from './views/Game.js';

type View = 'entry' | 'lobby' | 'game';

const HEARTBEAT_MS = 10 * 60 * 1000; // 15.6 保活：僅 WAITING 時每 10 分鐘一次

// 三視圖單頁：state_update 的 PublicState 為唯一真值來源。
export default function App() {
  const [view, setView] = useState<View>('entry');
  const [state, setState] = useState<PublicState | null>(null);
  const [joined, setJoined] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [toast, setToast] = useState<ChatMessage | null>(null);
  const [connected, setConnected] = useState(socket.connected);

  const stateRef = useRef<PublicState | null>(null);
  stateRef.current = state;
  const joinedRef = useRef(false);
  joinedRef.current = joined;

  const showToast = useCallback((m: ChatMessage) => {
    setToast(m);
    window.setTimeout(() => setToast((cur) => (cur === m ? null : cur)), 4000);
  }, []);

  useEffect(() => {
    const onConnect = () => {
      setConnected(true);
      // 唯一真值來源：連線後一律先發 join 不帶密碼，讓伺服端用 cookie resume。
      // 無有效 session → join_failed → 顯示 Entry；有效 → joined + state_update → 直接進房。
      typedSocket.emit('join', {});
    };

    const onDisconnect = () => {
      setConnected(false);
      setErrorMsg('連線已中斷，正在嘗試重新連線…');
    };

    const onJoined = () => {
      setJoined(true);
      setErrorMsg(null);
    };

    const onJoinFailed = (p: { code: string; message: string }) => {
      setJoined(false);
      setState(null);
      setView('entry');
      setErrorMsg(p.message || '尚未登入，請輸入密碼與暱稱');
    };

    const onState = (p: PublicState) => {
      setState(p);
      if (joinedRef.current || p.phase !== 'WAITING') {
        setView(p.phase === 'WAITING' ? 'lobby' : 'game');
      }
    };

    const onError = (p: { code: string; message: string }) => {
      setErrorMsg(p.message || '發生錯誤');
      showToast({ channel: 'system_log', senderId: null, nickname: '系統', text: p.message, ts: Date.now() });
    };

    const onMessage = (m: ChatMessage) => {
      // 只當即時通知；聊天列表以 state_update.messages 為唯一真值來源，不 append。
      showToast(m);
    };

    const onPhaseChanged = () => {
      // 階段名稱／截止時間以緊接的 state_update 為準；此事件僅觸發更新提示。
      showToast({ channel: 'system_log', senderId: null, nickname: '上帝', text: '流程已推進', ts: Date.now() });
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

    const onGameOver = (p: { winner: 'wolf' | 'good' | null }) => {
      showToast({
        channel: 'system_log',
        senderId: null,
        nickname: '上帝',
        text: p.winner === 'wolf' ? '狼人勝' : p.winner === 'good' ? '好人勝' : '遊戲結束',
        ts: Date.now(),
      });
    };

    const onYourTurn = () => {
      showToast({ channel: 'system_log', senderId: null, nickname: '上帝', text: '輪到你行動', ts: Date.now() });
    };

    typedSocket.on('connect', onConnect);
    typedSocket.on('disconnect', onDisconnect);
    typedSocket.on('joined', onJoined);
    typedSocket.on('join_failed', onJoinFailed);
    typedSocket.on('state_update', onState);
    typedSocket.on('phase_changed', onPhaseChanged);
    typedSocket.on('speaker_changed', onSpeakerChanged);
    typedSocket.on('message', onMessage);
    typedSocket.on('game_over', onGameOver);
    typedSocket.on('your_turn', onYourTurn);
    typedSocket.on('error', onError);

    // 若掛載時連線已建立（StrictMode 二次 mount / HMR），補發一次 join。
    if (socket.connected) typedSocket.emit('join', {});

    return () => {
      typedSocket.off('connect', onConnect);
      typedSocket.off('disconnect', onDisconnect);
      typedSocket.off('joined', onJoined);
      typedSocket.off('join_failed', onJoinFailed);
      typedSocket.off('state_update', onState);
      typedSocket.off('phase_changed', onPhaseChanged);
      typedSocket.off('speaker_changed', onSpeakerChanged);
      typedSocket.off('message', onMessage);
      typedSocket.off('game_over', onGameOver);
      typedSocket.off('your_turn', onYourTurn);
      typedSocket.off('error', onError);
    };
  }, [showToast]);

  // 15.6 保活：僅 WAITING 且已連線時每 10 分鐘 emit heartbeat；遊戲中不送。
  useEffect(() => {
    if (!connected || stateRef.current?.phase !== 'WAITING') return;
    const id = window.setInterval(() => {
      if (stateRef.current?.phase === 'WAITING') typedSocket.emit('heartbeat');
    }, HEARTBEAT_MS);
    return () => window.clearInterval(id);
  }, [connected, state?.phase]);

  // 純資料渲染：依 view 切換三視圖。
  if (view === 'entry') {
    return (
      <div className="app-root">
        {!connected && <div className="conn-banner">連線中…</div>}
        <Entry errorMsg={errorMsg} />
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
      {!connected && <div className="conn-banner">連線已中斷，正在重新連線…</div>}
      {errorMsg && <div className="error-banner">{errorMsg}</div>}
      {view === 'lobby' ? (
        <Lobby state={state} />
      ) : (
        <Game state={state} toast={toast} onDismissToast={() => setToast(null)} />
      )}
      <span className="sr-only" aria-hidden="true">{joined ? '已加入' : '未加入'}</span>
    </div>
  );
}
