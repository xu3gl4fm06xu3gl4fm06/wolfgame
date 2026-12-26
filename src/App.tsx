import { useCallback, useEffect, useRef, useState } from 'react';
import { socket, typedSocket, forceReconnect } from './socket.js';
import { ackOnce } from './ackUx.js';
import { playSfx } from './audio.js';
import { setBgmScene, stopBgm } from './bgm.js';
import type {
  ChatMessage,
  PublicState,
  ErrorPayload,
  RoomClosedPayload,
  KickedPayload,
  UcPublicState,
  MpPublicState,
  MiniMessage,
  StatePatch,
  UcStatePatch,
  MpStatePatch,
} from '../shared/types.js';

// AS 增量聊天合併：以伺服端 id 去重（缺 id 時退回 ts+sender+text 複合鍵），
// 上限與伺服端投影一致，避免增量累積超過全量校準時的長度造成跳動。
// 回傳 null 表示重複（不觸發重渲染/音效，公告只出現一次）。
function mergeMessage<T extends { id?: number; ts: number; senderId: string | null; text: string }>(
  list: T[], m: T, cap: number,
): T[] | null {
  const dup = m.id !== undefined
    ? list.some((x) => x.id === m.id)
    : list.some((x) => x.ts === m.ts && x.senderId === m.senderId && x.text === m.text);
  if (dup) return null;
  const next = [...list, m];
  return next.length > cap ? next.slice(next.length - cap) : next;
}
import Entry from './views/Entry.js';
import LazyDocOverlay from './components/LazyDocOverlay.js';
import ThemePicker from './components/ThemePicker.js';
import BgmControl from './components/BgmControl.js';
import ConnectionBanner from './components/ConnectionBanner.js';
import { Snowfall } from './components/Christmas.js';
import { IconClose } from './components/Icons.js';
import Lobby from './views/Lobby.js';
import Game from './views/Game.js';
import GameHub from './views/GameHub.js';
import Undercover from './views/Undercover.js';
import Monopoly from './views/Monopoly.js';

type View = 'entry' | 'hub' | 'lobby' | 'game' | 'undercover' | 'monopoly';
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
  // CJ：重連次數與瀏覽器離線狀態，供斷線橫幅顯示（不是一般錯誤）。
  const [connAttempt, setConnAttempt] = useState(0);
  const [browserOnline, setBrowserOnline] = useState(() => navigator.onLine);
  const [authPhase, setAuthPhase] = useState<AuthPhase>('idle');
  // 進房後（或 room_closed/kicked/leave 後）遞增，強制重掛 Entry，讓表單回到空白。
  const [entryKey, setEntryKey] = useState(0);
  // V11：登入先進遊戲室，點狼人殺卡才進大廳；對局中一律直接回遊戲。
  const [enteredWolf, setEnteredWolf] = useState(false);
  const [ucState, setUcState] = useState<UcPublicState | null>(null);
  const [mpState, setMpState] = useState<MpPublicState | null>(null);
  const viewRef = useRef<View>('entry');
  const enteredWolfRef = useRef(false);
  enteredWolfRef.current = enteredWolf;

  // V4：進房就自動入座＋準備，少按幾個按鈕就能開局。
  const autoSeatedRef = useRef(false);
  const autoReadyRef = useRef(false);

  viewRef.current = view;
  // AY：stateRef 由事件 handler 同步維護（全量/patch/聊天增量），不靠 render 回填，
  // 避免 patch 在 React 批次更新未 flush 時套到舊 state 而漏訊息。
  const stateRef = useRef<PublicState | null>(null);
  const stateSeqRef = useRef(0);
  // BE：uc/mp 比照狼人殺，ref 同步維護（全量/patch/聊天增量）＋各自序號。
  const ucRef = useRef<UcPublicState | null>(null);
  const mpRef = useRef<MpPublicState | null>(null);
  const ucSeqRef = useRef(0);
  const mpSeqRef = useRef(0);
  const patchRetryRef = useRef<number | null>(null);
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
  // CJ：曾在已加入狀態下斷線 → 重連成功時提示「已重新連線」。
  const wasDisconnectedRef = useRef(false);
  // CJ：主持移交偵測（上一位主持 playerId；undefined=尚未看過，不提示）。
  const prevHostRef = useRef<{ wolf?: string | null; undercover?: string | null; monopoly?: string | null }>({});

  const setAuth = useCallback((phase: AuthPhase) => {
    authPhaseRef.current = phase;
    setAuthPhase(phase);
  }, []);

  const showToast = useCallback((m: ChatMessage) => {
    setToast(m);
    window.setTimeout(() => setToast((cur) => (cur === m ? null : cur)), 4000);
  }, []);

  // EJ：操作錯誤橫幅原本永遠不清（小遊戲畫面連 state 校準都不清）、也關不掉，
  // 舊錯誤一直掛著像還在發生。showError 6 秒自動消失＋可手動關；
  // 登入/session 類持久錯誤仍用 setErrorMsg 直接設定（不自動消失）。
  const errorTimerRef = useRef<number | null>(null);
  const showError = useCallback((msg: string) => {
    setErrorMsg(msg);
    if (errorTimerRef.current !== null) window.clearTimeout(errorTimerRef.current);
    errorTimerRef.current = window.setTimeout(() => {
      errorTimerRef.current = null;
      setErrorMsg((cur) => (cur === msg ? null : cur));
    }, 6000);
  }, []);
  const clearError = useCallback(() => {
    if (errorTimerRef.current !== null) window.clearTimeout(errorTimerRef.current);
    errorTimerRef.current = null;
    setErrorMsg(null);
  }, []);
  // EJ：ack 操作共用守衛——未連線不送（socket.io 會 buffer 到重連後才執行過期操作），
  // 已送出但 8 秒沒 ack 提示逾時，不再無聲卡住。
  const ackGuard = useCallback(<T,>(cb: (ack: T | undefined) => void, label: string) => {
    if (!socket.connected) {
      showError('目前斷線，恢復連線後再操作');
      return null;
    }
    return ackOnce<T>(cb, () => showError(`${label}沒有回應，請確認連線後再試一次`));
  }, [showError]);

  // 主動離房／被踢／關房的共同收尾：清本地狀態、回登入頁、清 cookie、主動斷線。
  // intentionalDisconnect 讓 onDisconnect 不會誤顯示「連線已中斷」。
  const resetToEntry = useCallback(
    (message: string) => {
      intentionalDisconnectRef.current = true;
      pendingReconnectRef.current = false;
      wasDisconnectedRef.current = false;
      prevHostRef.current = {};
      joinedRef.current = false;
      setJoined(false);
      stateRef.current = null;
      stateSeqRef.current = 0;
      ucRef.current = null;
      mpRef.current = null;
      ucSeqRef.current = 0;
      mpSeqRef.current = 0;
      setState(null);
      setUcState(null);
      setMpState(null);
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

  // DT：非入座者不再收 uc/mp state，離座（離開/被踢/關房/換遊戲/寬限逾時）
  // 後本地殘留 state 不會再被新投影覆蓋，必須自己清掉，否則重進前會閃舊房
  // 畫面、patch base 也對不上。重進入座時伺服端強制全量，不怕清太乾淨。
  const clearMiniState = useCallback((game: 'undercover' | 'monopoly') => {
    prevHostRef.current[game] = undefined;
    if (game === 'undercover') {
      ucRef.current = null; ucSeqRef.current = 0; setUcState(null);
    } else {
      mpRef.current = null; mpSeqRef.current = 0; setMpState(null);
    }
  }, []);

  // 登入：POST /api/login 成功後，等 disconnect 事件再 connect，讓新 handshake 帶上 cookie。
  // 失敗時把訊息丟回 Entry（欄位由 Entry 自己保留，App 不清）。
  const handleLogin = useCallback(
    async (nickname: string, password: string): Promise<LoginResult> => {
      setAuth('loggingIn');
      setErrorMsg(null);
      // EJ：登入 fetch 原本無逾時，伺服器冷啟動/網路卡住時「登入中…」永遠轉。
      const ctrl = new AbortController();
      const loginTimer = window.setTimeout(() => ctrl.abort(), 30000);
      try {
        const res = await fetch('/api/login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ password, nickname }),
          credentials: 'same-origin',
          signal: ctrl.signal,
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
      } catch (e) {
        setAuth('idle');
        return {
          ok: false,
          message: e instanceof DOMException && e.name === 'AbortError'
            ? '伺服器回應太慢（可能正在喚醒），請再試一次'
            : '無法連線至伺服器，請稍後再試',
        };
      } finally {
        window.clearTimeout(loginTimer);
      }
    },
    [setAuth],
  );

  const handleCloseRoom = useCallback(() => {
    const cb = ackGuard<{ ok: boolean; error?: { message: string } }>((ack) => {
      // 成功時伺服端會廣播 room_closed，由 onRoomClosed 統一收尾。
      if (!ack?.ok) showError(ack?.error?.message ?? '無法關閉房間，請稍後再試');
    }, '關閉房間');
    if (cb) typedSocket.emit('close_room', cb);
  }, [ackGuard, showError]);

  // 遊戲室層登出：唯一會回登入頁的離開。
  const handleLeaveRoom = useCallback(() => {
    const cb = ackGuard<{ ok: boolean; error?: { message: string } }>((ack) => {
      if (ack?.ok) {
        resetToEntry('你已登出遊戲室');
      } else {
        showError(ack?.error?.message ?? '無法登出，請稍後再試');
      }
    }, '登出');
    if (cb) typedSocket.emit('leave_room', cb);
  }, [resetToEntry, ackGuard, showError]);

  // 狼人殺層離開：釋放座位、保留登入，回遊戲選擇頁。
  const handleLeaveWolf = useCallback(() => {
    const cb = ackGuard<{ ok: boolean; error?: { message: string } }>((ack) => {
      if (ack?.ok) {
        enteredWolfRef.current = false; setEnteredWolf(false);
        autoSeatedRef.current = false; autoReadyRef.current = false;
        setView('hub');
      } else {
        showError(ack?.error?.message ?? '無法離開狼人殺，請稍後再試');
      }
    }, '離開狼人殺');
    if (cb) typedSocket.emit('leave_wolf', cb);
  }, [ackGuard, showError]);

  const handleLeaveMini = useCallback((game: 'undercover' | 'monopoly') => {
    const cb = ackGuard<{ ok: boolean; error?: { message: string } }>((ack) => {
      if (ack?.ok) { clearMiniState(game); setView('hub'); }
      else showError(ack?.error?.message ?? '無法離開，請稍後再試');
    }, '離開');
    if (cb) typedSocket.emit(game === 'undercover' ? 'uc_leave' : 'mp_leave', cb);
  }, [clearMiniState, ackGuard, showError]);

  const handleKickPlayer = useCallback((playerId: string) => {
    const cb = ackGuard<{ ok: boolean; error?: { message: string } }>((ack) => {
      if (!ack?.ok) showError(ack?.error?.message ?? '無法踢出成員，請稍後再試');
    }, '踢出成員');
    if (cb) typedSocket.emit('kick_player', { playerId }, cb);
  }, [ackGuard, showError]);

  useEffect(() => {
    const onConnect = () => {
      setConnected(true);
      intentionalDisconnectRef.current = false;
      // 唯一真值來源：連線後一律先發 join 不帶密碼，讓伺服端用 cookie resume。
      // 登入中的重連（authPhase==='joining'）也走這裡，不顯示任何錯誤。
      typedSocket.emit('join', {});
    };

    const onDisconnect = (reason?: string) => {
      setConnected(false);
      // EJ：伺服器主動切斷（io server disconnect）時 socket.io 不會自動重連，
      // 舊版橫幅寫「重新連線中」其實永遠不會連。非主動離開就主動重連一次，
      // session 已失效時 join_failed 會把人送回登入頁講清楚，不卡在假重連。
      if (reason === 'io server disconnect' && !intentionalDisconnectRef.current
        && !pendingReconnectRef.current && joinedRef.current) {
        wasDisconnectedRef.current = true;
        window.setTimeout(() => forceReconnect(), 1000);
      }
      // 登入成功後「等 disconnect 再 connect」：此處才真正重新連線，不連續呼叫。
      if (pendingReconnectRef.current) {
        pendingReconnectRef.current = false;
        socket.connect();
        return;
      }
      // CJ：斷線提示改走 ConnectionBanner（由 !connected 衍生），不再塞進紅字錯誤。
      // 只有已進房（idle + joined）且非主動斷線才算「斷線待重連」；loggingIn/joining 不標記。
      if (authPhaseRef.current === 'idle' && !intentionalDisconnectRef.current && joinedRef.current) {
        wasDisconnectedRef.current = true;
      }
    };

    const onConnectError = (err: Error) => {
      // CJ：已加入後的重連失敗不要蓋掉重連橫幅、也不要把登入狀態打回 idle；
      // 橫幅會顯示第幾次嘗試。未加入（登入中／登入頁）才顯示錯誤訊息。
      if (joinedRef.current && authPhaseRef.current === 'idle') return;
      setAuth('idle');
      setErrorMsg(connectErrorMessage(err));
      // 欄位由 Entry 自己管理，這裡不清空。
    };

    const onJoined = (p: { miniSeats?: { undercover: boolean; monopoly: boolean } }) => {
      // DT：重連時若小遊戲座位已不在（等待寬限逾時釋座等），清殘留畫面回 hub；
      // 還在座位的那款緊接著會收到全量校準，不清。
      if (p?.miniSeats) {
        if (!p.miniSeats.undercover) {
          clearMiniState('undercover');
          if (viewRef.current === 'undercover') setView('hub');
        }
        if (!p.miniSeats.monopoly) {
          clearMiniState('monopoly');
          if (viewRef.current === 'monopoly') setView('hub');
        }
      }
      joinedRef.current = true;
      everJoinedRef.current = true;
      setJoined(true);
      setErrorMsg(null);
      setAuth('idle');
      setConnAttempt(0);
      // CJ：斷線後重連成功要講一聲；對局中座位是接回原座位。
      if (wasDisconnectedRef.current) {
        wasDisconnectedRef.current = false;
        const inGame = stateRef.current !== null && stateRef.current.phase !== 'WAITING'
          && stateRef.current.phase !== 'GAME_OVER';
        showToast({
          channel: 'system_log', senderId: null, nickname: '系統',
          text: inGame ? '已重新連線，座位已接回' : '已重新連線', ts: Date.now(),
        });
      }
      // view 由緊接的 state_update 決定。
    };

    const onJoinFailed = (p: ErrorPayload) => {
      setJoined(false);
      joinedRef.current = false;
      stateRef.current = null;
      stateSeqRef.current = 0;
      ucRef.current = null;
      mpRef.current = null;
      ucSeqRef.current = 0;
      mpSeqRef.current = 0;
      setState(null);
      setUcState(null);
      setMpState(null);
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

    // CJ：主持移交原本完全靜默（只有頭像小字變「主持」），新主持常不知道輪到自己。
    // 偵測主持 playerId 變化並 toast；首次看到主持不提示，關房/被踢會清 ref 避免誤報。
    const checkHostTransfer = (
      game: 'wolf' | 'undercover' | 'monopoly',
      seats: { playerId: string | null; nickname: string | null; isHost: boolean }[],
      selfId: string,
      notify: boolean,
    ) => {
      const host = seats.find((x) => x.isHost && x.playerId !== null);
      const prev = prevHostRef.current[game];
      if (notify && host && prev !== undefined && prev !== null && prev !== host.playerId && joinedRef.current) {
        showToast({
          channel: 'system_log', senderId: null, nickname: '系統',
          text: host.playerId === selfId
            ? '主持已移交給你，現在由你主持'
            : `主持已移交給 ${host.nickname ?? '其他玩家'}`,
          ts: Date.now(),
        });
      }
      if (host) prevHostRef.current[game] = host.playerId;
    };

    const applyState = (p: PublicState) => {
      checkHostTransfer('wolf', p.seats, p.self.playerId, p.seats.some((x) => x.playerId === p.self.playerId));
      stateRef.current = p;
      setState(p);
      // 正在誰是臥底/大富翁畫面時，狼人殺狀態不把人拉走。
      if (viewRef.current === 'undercover' || viewRef.current === 'monopoly') return;
      // EV：結算時主動回遊戲室後，任一 state patch 不得把人拉回結算頁。
      if (viewRef.current === 'hub' && p.phase === 'GAME_OVER'
        && p.seats.some((s) => s.playerId === p.self.playerId)) {
        setErrorMsg(null); setAuth('idle'); return;
      }
      setErrorMsg(null); // Bug 17：清掉舊錯誤橫幅
      if (joinedRef.current || p.phase !== 'WAITING') {
        const seated = p.seats.some((s) => s.playerId === p.self.playerId);
        if (!seated) {
          // 遊戲室層：未入座（對局進行中登入）停在選遊戲頁，不被拉進對局。
          enteredWolfRef.current = false; setEnteredWolf(false); setView('hub');
        } else {
          if (p.phase !== 'WAITING') { enteredWolfRef.current = true; setEnteredWolf(true); }
          setView(p.phase !== 'WAITING' ? 'game' : enteredWolfRef.current ? 'lobby' : 'hub');
        }
        setAuth('idle'); // 進房後結束登入／加入中的忙碌
      }
    };

    const onState = (p: PublicState) => {
      // 全量校準（join／重連／request_state）：序號以全量為準，清掉待重試。
      if (typeof p.stateSeq === 'number') stateSeqRef.current = p.stateSeq;
      if (patchRetryRef.current !== null) {
        window.clearTimeout(patchRetryRef.current);
        patchRetryRef.current = null;
      }
      applyState(p);
    };

    const onStatePatch = (patch: StatePatch) => {
      const cur = stateRef.current;
      if (!cur || patch.base !== stateSeqRef.current) {
        // base 對不上（漏接或本地已清空）：忽略 patch，要求全量校準。
        // request_state 伺服端有 250ms 節流，補一次延遲重試避免被節流吞掉後卡住。
        typedSocket.emit('request_state');
        if (patchRetryRef.current === null) {
          patchRetryRef.current = window.setTimeout(() => {
            patchRetryRef.current = null;
            typedSocket.emit('request_state');
          }, 350);
        }
        return;
      }
      let messages = cur.messages;
      if (patch.messagesDrop) messages = messages.slice(patch.messagesDrop);
      if (patch.messagesAppend) {
        for (const m of patch.messagesAppend) {
          messages = mergeMessage(messages, m, 1000) ?? messages;
        }
      }
      stateSeqRef.current = patch.seq;
      applyState({ ...cur, ...patch.fields, messages, stateSeq: patch.seq });
    };

    const onRoomClosed = (p: RoomClosedPayload) => {
      if (p.reason === 'idle_reset') { resetToEntry(p.message || '房間閒置過久已自動清空，請重新登入'); return; }
      // 關房只關狼人殺層：保留登入，狼人殺層的人回遊戲選擇頁。
      // DB：room_closed 是全域廣播，正在誰是臥底／大富翁的人不被拉走、
      // 也不跳與自己無關的 toast（比照 mini_closed 的 view 守衛）；
      // 只清狼人殺層的本地旗標。沒進狼人殺層（hub）同樣不跳 toast。
      const inWolf = viewRef.current === 'lobby' || viewRef.current === 'game';
      prevHostRef.current.wolf = undefined;
      enteredWolfRef.current = false; setEnteredWolf(false);
      autoSeatedRef.current = false; autoReadyRef.current = false;
      if (!inWolf) return;
      setView('hub');
      showToast({ channel: 'system_log', senderId: null, nickname: '系統', text: p.message || '狼人殺房間已關閉', ts: Date.now() });
    };

    const onKicked = (p: KickedPayload) => {
      // 被踢出狼人殺大廳：保留登入，回遊戲選擇頁。
      // DB：多分頁時另一分頁可能正在小遊戲，該分頁不被拉走（座位已釋放，
      // 回 hub 時狀態會校準）；只有狼人殺層畫面才切回選擇頁。
      const inWolf = viewRef.current === 'lobby' || viewRef.current === 'game';
      prevHostRef.current.wolf = undefined;
      enteredWolfRef.current = false; setEnteredWolf(false);
      autoSeatedRef.current = false; autoReadyRef.current = false;
      if (!inWolf) return;
      setView('hub');
      showToast({ channel: 'system_log', senderId: null, nickname: '系統', text: p.message || '你已被主持人移出狼人殺大廳', ts: Date.now() });
    };

    // patch base 對不上（漏接或本地已清空）：忽略 patch，要求全量校準。
    // request_state 伺服端有 250ms 節流，補一次延遲重試避免被節流吞掉後卡住；
    // 校準同時回狼人殺＋uc＋mp 三份全量，三條 diff 共用同一個重試計時器即可。
    const requestCalibration = () => {
      typedSocket.emit('request_state');
      if (patchRetryRef.current === null) {
        patchRetryRef.current = window.setTimeout(() => {
          patchRetryRef.current = null;
          typedSocket.emit('request_state');
        }, 350);
      }
    };

    const onUcState = (p: UcPublicState) => {
      clearError(); // EJ：小遊戲全量校準也要清舊錯誤（舊版只有狼人殺 applyState 清）
      if (typeof p.stateSeq === 'number') ucSeqRef.current = p.stateSeq;
      ucRef.current = p;
      setUcState(p);
      checkHostTransfer('undercover', p.seats, p.selfId, p.seats.some((x) => x.playerId === p.selfId));
    };
    const onMpState = (p: MpPublicState) => {
      clearError();
      if (typeof p.stateSeq === 'number') mpSeqRef.current = p.stateSeq;
      mpRef.current = p;
      setMpState(p);
      checkHostTransfer('monopoly', p.seats, p.selfId, p.seats.some((x) => x.playerId === p.selfId));
    };
    const onUcStatePatch = (patch: UcStatePatch) => {
      const cur = ucRef.current;
      if (!cur || patch.base !== ucSeqRef.current) { requestCalibration(); return; }
      let messages = cur.messages;
      if (patch.messagesDrop) messages = messages.slice(patch.messagesDrop);
      if (patch.messagesAppend) {
        for (const m of patch.messagesAppend) messages = mergeMessage(messages, m, 300) ?? messages;
      }
      ucSeqRef.current = patch.seq;
      const next = { ...cur, ...patch.fields, messages, stateSeq: patch.seq };
      ucRef.current = next;
      setUcState(next);
      checkHostTransfer('undercover', next.seats, next.selfId, next.seats.some((x) => x.playerId === next.selfId));
    };
    const onMpStatePatch = (patch: MpStatePatch) => {
      const cur = mpRef.current;
      if (!cur || patch.base !== mpSeqRef.current) { requestCalibration(); return; }
      let messages = cur.messages;
      if (patch.messagesDrop) messages = messages.slice(patch.messagesDrop);
      if (patch.messagesAppend) {
        for (const m of patch.messagesAppend) messages = mergeMessage(messages, m, 300) ?? messages;
      }
      mpSeqRef.current = patch.seq;
      const next = { ...cur, ...patch.fields, messages, stateSeq: patch.seq };
      mpRef.current = next;
      setMpState(next);
      checkHostTransfer('monopoly', next.seats, next.selfId, next.seats.some((x) => x.playerId === next.selfId));
    };
    const onMiniClosed = (p: { game: 'undercover' | 'monopoly'; message: string }) => {
      clearMiniState(p.game);
      if (viewRef.current === p.game) setView('hub');
      showToast({ channel: 'system_log', senderId: null, nickname: '系統', text: p.message, ts: Date.now() });
    };
    const onMiniKicked = (p: { game: 'undercover' | 'monopoly'; message: string }) => {
      clearMiniState(p.game);
      if (viewRef.current === p.game) setView('hub');
      showToast({ channel: 'system_log', senderId: null, nickname: '系統', text: p.message, ts: Date.now() });
    };

    const onError = (p: ErrorPayload) => {
      showError(p.message || '發生錯誤');
    };

    const onMessage = (m: ChatMessage) => {
      // AS 增量聊天：合併進 state.messages（去重）；全量 state_update（重連 join/
      // request_state）到達時整份取代校準。V12：只進訊息流一次，不跳 toast。
      const cur = stateRef.current;
      if (!cur) return;
      const messages = mergeMessage(cur.messages, m, 1000);
      if (!messages) return;
      const next = { ...cur, messages };
      stateRef.current = next;
      setState(next);
      // EK：自己送的訊息與系統公告不叮（公告另有階段音效），只提醒別人講話。
      if (m.senderId !== null && m.senderId !== cur.self.playerId) playSfx('message');
    };

    const onUcMessage = (m: MiniMessage) => {
      const cur = ucRef.current;
      if (!cur) return;
      const messages = mergeMessage(cur.messages, m, 300);
      if (!messages) return;
      const next = { ...cur, messages };
      ucRef.current = next;
      setUcState(next);
      if (m.senderId !== null && m.senderId !== cur.selfId && !m.system) playSfx('message');
    };
    const onMpMessage = (m: MiniMessage) => {
      const cur = mpRef.current;
      if (!cur) return;
      const messages = mergeMessage(cur.messages, m, 300);
      if (!messages) return;
      const next = { ...cur, messages };
      mpRef.current = next;
      setMpState(next);
      if (m.senderId !== null && m.senderId !== cur.selfId && !m.system) playSfx('message');
    };

    const onPhaseChanged = () => {
      // 階段名稱／截止時間以緊接的 state_update 為準；移除每階段重複跳的「流程已推進」提示。
      // 保留監聽以維持協定，但不再額外彈 toast。
    };

    const onSpeakerChanged = (_p: { currentSpeakerId: string | null; nickname: string | null; deadline: number }) => {
      // 輪到誰發言已顯示在頂部狀態與底部操作區，不再跳 toast。
    };

    const onGameOver = (_p: { winner: 'wolf' | 'good' | 'draw' | null }) => {
      // 勝負已顯示在訊息流與底部操作區，不再跳 toast。
    };

    const onYourTurn = () => {
      // 輪到你已顯示在底部操作區，不再跳 toast。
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
    typedSocket.on('state_patch', onStatePatch);
    typedSocket.on('room_closed', onRoomClosed);
    typedSocket.on('kicked', onKicked);
    typedSocket.on('phase_changed', onPhaseChanged);
    typedSocket.on('speaker_changed', onSpeakerChanged);
    typedSocket.on('message', onMessage);
    typedSocket.on('game_over', onGameOver);
    typedSocket.on('your_turn', onYourTurn);
    typedSocket.on('error', onError);
    typedSocket.on('heartbeat_ack', onHeartbeatAck);
    typedSocket.on('uc_state', onUcState);
    typedSocket.on('mp_state', onMpState);
    typedSocket.on('uc_state_patch', onUcStatePatch);
    typedSocket.on('mp_state_patch', onMpStatePatch);
    typedSocket.on('uc_message', onUcMessage);
    typedSocket.on('mp_message', onMpMessage);
    typedSocket.on('mini_closed', onMiniClosed);
    typedSocket.on('mini_kicked', onMiniKicked);

    // 若掛載時連線已建立（StrictMode 二次 mount / HMR），補發一次 join。
    if (socket.connected) typedSocket.emit('join', {});

    return () => {
      typedSocket.off('connect', onConnect);
      typedSocket.off('disconnect', onDisconnect);
      typedSocket.off('connect_error', onConnectError);
      typedSocket.off('joined', onJoined);
      typedSocket.off('join_failed', onJoinFailed);
      typedSocket.off('state_update', onState);
      typedSocket.off('state_patch', onStatePatch);
      typedSocket.off('room_closed', onRoomClosed);
      typedSocket.off('kicked', onKicked);
      typedSocket.off('phase_changed', onPhaseChanged);
      typedSocket.off('speaker_changed', onSpeakerChanged);
      typedSocket.off('message', onMessage);
      typedSocket.off('game_over', onGameOver);
      typedSocket.off('your_turn', onYourTurn);
      typedSocket.off('error', onError);
      typedSocket.off('heartbeat_ack', onHeartbeatAck);
      typedSocket.off('uc_state', onUcState);
      typedSocket.off('mp_state', onMpState);
      typedSocket.off('uc_state_patch', onUcStatePatch);
      typedSocket.off('mp_state_patch', onMpStatePatch);
      typedSocket.off('uc_message', onUcMessage);
      typedSocket.off('mp_message', onMpMessage);
      typedSocket.off('mini_closed', onMiniClosed);
      typedSocket.off('mini_kicked', onMiniKicked);
    };
  }, [showToast, setAuth, resetToEntry, clearMiniState, showError, clearError]);

  // CJ：重連次數（Socket.IO manager 事件）與瀏覽器離線/恢復。
  // 網路恢復時主動 connect，不等退避計時慢慢爬。
  useEffect(() => {
    const onAttempt = (n: number) => setConnAttempt(n);
    socket.io.on('reconnect_attempt', onAttempt);
    const onOnline = () => {
      setBrowserOnline(true);
      if (!socket.connected) forceReconnect();
    };
    const onOffline = () => setBrowserOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    // EJ：手機切背景/鎖屏回來，socket 可能已是殭屍連線（connected=true 但收不到東西）
    // 或已斷線但退避計時被凍結。回前景：未連線立刻重連；已連線要求全量校準，
    // 漏掉的 patch/階段變化一次補齊。5 秒節流避免 focus+visibility 連發。
    let lastForegroundAt = 0;
    const onForeground = () => {
      if (document.visibilityState !== 'visible' || !joinedRef.current) return;
      const now = Date.now();
      if (now - lastForegroundAt < 5000) return;
      lastForegroundAt = now;
      if (!socket.connected) forceReconnect();
      else typedSocket.emit('request_state');
    };
    document.addEventListener('visibilitychange', onForeground);
    window.addEventListener('pageshow', onForeground);
    return () => {
      socket.io.off('reconnect_attempt', onAttempt);
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
      document.removeEventListener('visibilitychange', onForeground);
      window.removeEventListener('pageshow', onForeground);
    };
  }, []);

  // 15.6 保活：僅 WAITING 且已連線時每 10 分鐘 emit heartbeat；遊戲中不送。
  useEffect(() => {
    if (!connected || stateRef.current?.phase !== 'WAITING') return;
    const id = window.setInterval(() => {
      if (stateRef.current?.phase === 'WAITING') typedSocket.emit('heartbeat');
    }, HEARTBEAT_MS);
    return () => window.clearInterval(id);
  }, [connected, state?.phase]);

  // EJ：joining watchdog——連線成功但 joined/join_failed 都沒來（伺服器忙/封包遺失）
  // 時舊版「登入中…」永遠轉。20 秒後先解除 busy 並提示；之後真的 joined 仍會正常進房。
  useEffect(() => {
    if (authPhase !== 'joining') return;
    const id = window.setTimeout(() => {
      setAuth('idle');
      setErrorMsg('加入房間逾時，請確認連線後再試一次');
    }, 20000);
    return () => window.clearTimeout(id);
  }, [authPhase, setAuth]);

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

  // V14 BGM 分層：網站層（遊戲室）播網站 BGM；狼人殺大廳／對局播狼人殺專屬曲目。
  // 登入頁不播（joined=false 即停）。
  useEffect(() => {
    if (!joined) {
      stopBgm();
      return;
    }
    if (!state) return;
    setBgmScene(view === 'lobby' ? 'wolfLobby' : view === 'game' ? 'wolfGame' : 'hub');
  }, [joined, state, view]);

  // V20 presence：畫面切換時回報位置，讓主頁狼人殺卡只算已進大廳的其他玩家。
  // hub 畫面='hub'，lobby/game 畫面='wolf'；初次進入與重連後也會補送目前位置。
  useEffect(() => {
    if (!joined || !connected) return;
    if (view === 'hub') typedSocket.emit('set_presence', { location: 'hub' });
    else if (view === 'lobby' || view === 'game') typedSocket.emit('set_presence', { location: 'wolf' });
    else if (view === 'undercover' || view === 'monopoly') typedSocket.emit('set_presence', { location: view });
  }, [joined, connected, view]);

  const renderToast = toast && (
    <button type="button" className="toast" aria-label={`通知：${toast.text}，點擊關閉`} onClick={() => setToast(null)}>
      [{toast.nickname ?? '上帝'}] {toast.text}
    </button>
  );

  // 頁首控制：主題選擇＋BGM 音量（自繪喇叭圖示，點開滑桿面板）。
  // 登入前不播 BGM，登入畫面只給主題選擇，不給 BGM 控制。
  const entryControls = <ThemePicker />;
  // V18：版權聲明只有一個入口，放遊戲選擇頁面最下面；遊戲裡不放。狼人殺 BGM/說明書仍只在狼人殺內。
  const hubControls = (
    <>
      <ThemePicker />
      <BgmControl label="網站 BGM" />
    </>
  );
  const wolfControls = (
    <>
      <ThemePicker />
      <BgmControl label="狼人殺 BGM" />
    </>
  );

  // 純資料渲染：依 view 切換三視圖。
  if (view === 'entry') {
    const busy = authPhase !== 'idle';
    return (
      <div className="app-root">
        <Snowfall />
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
        <Snowfall />
        <div className="loading-view">載入遊戲狀態…</div>
        {errorMsg && <div className="conn-banner">{errorMsg}</div>}
      </div>
    );
  }

  // CJ/EJ：座位保留說明照實際規則講：對局中保留＋AI 接管；等待/結算 CV 起
  // 保留 30 秒（舊文案還寫立即釋放，已與程式不符）；hub 未入座只講自動接回。
  const inMiniGame = (view === 'undercover' && ucState !== null && ucState.phase !== 'WAITING' && ucState.phase !== 'GAME_OVER')
    || (view === 'monopoly' && mpState !== null && mpState.phase !== 'WAITING' && mpState.phase !== 'GAME_OVER');
  const seatNote = ((view === 'game' && state.phase !== 'GAME_OVER') || inMiniGame)
    ? '座位保留，AI 接管中'
    : view === 'hub'
      ? '重連後自動接回'
      : '等待座位保留 30 秒，逾時釋放';

  return (
    <div className="app-root">
      <Snowfall />
      {!connected && joined && (
        <ConnectionBanner
          status={browserOnline ? 'reconnecting' : 'offline'}
          attempt={connAttempt}
          seatNote={seatNote}
          onRetry={() => forceReconnect()}
        />
      )}
      {errorMsg && (
        <div className="error-banner" role="alert">
          <span>{errorMsg}</span>
          <button type="button" className="error-banner-close" aria-label="關閉錯誤提示" onClick={clearError}><IconClose /></button>
        </div>
      )}
      {renderToast}
      <div className="view-slot">
        {view === 'hub' ? (
          <GameHub
            state={state}
            onEnterWolf={() => {
              const enterCb = ackGuard<{ ok: boolean; error?: { message: string } }>((ack) => {
                if (ack?.ok) {
                  // DT：進狼人殺已釋放小遊戲等待座位，清殘留；對局中的不動。
                  if (!ucState || ucState.phase === 'WAITING' || ucState.phase === 'GAME_OVER') clearMiniState('undercover');
                  if (!mpState || mpState.phase === 'WAITING' || mpState.phase === 'GAME_OVER') clearMiniState('monopoly');
                  enteredWolfRef.current = true; setEnteredWolf(true);
                  setView(stateRef.current?.phase === 'WAITING' ? 'lobby' : 'game');
                } else {
                  showToast({ channel: 'system_log', senderId: null, nickname: '狼人殺', text: ack?.error?.message ?? '遊戲進行中', ts: Date.now() });
                }
              }, '進入狼人殺');
              if (enterCb) typedSocket.emit('enter_wolf', enterCb);
            }}
            onEnterUndercover={() => {
              const ucCb = ackGuard<{ ok: boolean; error?: { message: string } }>((ack) => {
                if (ack?.ok) {
                  if (!mpState || mpState.phase === 'WAITING' || mpState.phase === 'GAME_OVER') clearMiniState('monopoly');
                  setView('undercover');
                }
                else showToast({ channel: 'system_log', senderId: null, nickname: '誰是臥底', text: ack?.error?.message ?? '對局進行中', ts: Date.now() });
              }, '進入誰是臥底');
              if (ucCb) typedSocket.emit('uc_enter', ucCb);
            }}
            onEnterMonopoly={() => {
              const mpCb = ackGuard<{ ok: boolean; error?: { message: string } }>((ack) => {
                if (ack?.ok) {
                  if (!ucState || ucState.phase === 'WAITING' || ucState.phase === 'GAME_OVER') clearMiniState('undercover');
                  setView('monopoly');
                }
                else showToast({ channel: 'system_log', senderId: null, nickname: '大富翁', text: ack?.error?.message ?? '對局進行中', ts: Date.now() });
              }, '進入大富翁');
              if (mpCb) typedSocket.emit('mp_enter', mpCb);
            }}
            onLeaveRoom={handleLeaveRoom}
            onShowCopyright={() => setShowCopyright(true)}
            muteButton={hubControls}
          />
        ) : view === 'lobby' ? (
          <Lobby
            state={state}
            onCloseRoom={handleCloseRoom}
            onLeaveRoom={handleLeaveWolf}
            onBackToHub={() => { enteredWolfRef.current = false; setEnteredWolf(false); setView('hub'); }}
            onKickPlayer={handleKickPlayer}
            muteButton={wolfControls}
          />
        ) : view === 'undercover' && ucState ? (
          <Undercover
            state={ucState}
            onBackToHub={() => setView('hub')}
            onLeave={() => handleLeaveMini('undercover')}
            muteButton={hubControls}
          />
        ) : view === 'monopoly' && mpState ? (
          <Monopoly
            state={mpState}
            onBackToHub={() => setView('hub')}
            onLeave={() => handleLeaveMini('monopoly')}
            muteButton={hubControls}
          />
        ) : (
          <Game
            state={state}
            onCloseRoom={handleCloseRoom}
            onBackToHub={() => { enteredWolfRef.current = false; setEnteredWolf(false); setView('hub'); }}
            muteButton={wolfControls}
          />
        )}
      </div>
      <span className="sr-only" aria-hidden="true">{joined ? '已加入' : '未加入'}</span>
      {/* V18：版權聲明只有一個入口，在遊戲選擇頁面最下面（GameHub 捲動底部）；遊戲裡不放。 */}
      {showCopyright && (
        <LazyDocOverlay
          title="版權聲明"
          load={() => import('./content/copyright.md?raw')}
          onClose={() => setShowCopyright(false)}
        />
      )}
    </div>
  );
}
