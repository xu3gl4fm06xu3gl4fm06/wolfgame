import { useEffect, useState } from 'react';
import type { PublicState, SmallNightActionPayload } from '../../shared/types.js';
import { ROLE_BY_ID } from '../../shared/constants.js';
import { cls } from '../helpers.js';
import RoleAvatar from './RoleAvatar.js';

interface Props {
  state: PublicState;
  onAction: (payload: SmallNightActionPayload, onError: (msg: string) => void) => void;
}

// V20 輕量模式夜間面板：只顯示自己的初始牌與私有夜間資訊。
// 輪到自己（privateInfo.smallCanAct）才出現行動按鈕；等待時不透露誰在行動、
// 也不點名當前步驟的角色，避免從介面推斷別人的初始牌。
export default function SmallNightPanel({ state, onAction }: Props) {
  const { self, privateInfo, phaseToken, smallNightStep } = state;
  const [pickedPlayers, setPickedPlayers] = useState<string[]>([]);
  const [pickedCenter, setPickedCenter] = useState<number[]>([]);
  const [sentKey, setSentKey] = useState<string | null>(null);
  const [sendError, setSendError] = useState<string | null>(null);

  const stepKey = `${phaseToken}:${smallNightStep}`;
  useEffect(() => {
    setPickedPlayers([]);
    setPickedCenter([]);
    setSendError(null);
  }, [stepKey]);

  const canAct = privateInfo.smallCanAct && sentKey !== stepKey;
  const initialRole = privateInfo.smallInitialRole ?? self.role;
  // 獨狼與否由伺服端寫入的私有資訊判定（雙狼互認、獨狼可看中央牌）。
  const loneWolf = privateInfo.smallNightInfo.some((x) => x.includes('獨狼'));
  const others = state.seats.filter((s) => s.playerId !== null && s.playerId !== self.playerId);
  const nameOf = (pid: string): string => state.nicknameByPlayerId[pid] ?? '未知玩家';

  const send = (payload: SmallNightActionPayload) => {
    if (!canAct) return;
    setSentKey(stepKey);
    setSendError(null);
    // EW：ack 被拒／逾時／斷線時解鎖，讓玩家在同一步重新選擇，
    // 不要鎖死在「已送出」等逾時。
    onAction(payload, (msg) => {
      setSentKey((cur) => (cur === stepKey ? null : cur));
      setSendError(msg);
    });
  };

  const togglePlayer = (pid: string, max: number) => {
    setPickedPlayers((cur) => {
      if (cur.includes(pid)) return cur.filter((x) => x !== pid);
      if (cur.length >= max) return max === 1 ? [pid] : [...cur.slice(1), pid];
      return [...cur, pid];
    });
  };

  const toggleCenter = (idx: number, max: number) => {
    setPickedCenter((cur) => {
      if (cur.includes(idx)) return cur.filter((x) => x !== idx);
      if (cur.length >= max) return max === 1 ? [idx] : [...cur.slice(1), idx];
      return [...cur, idx];
    });
  };

  const playerGrid = (max: number) => (
    <div className="target-grid">
      {others.map((s) => {
        const pid = s.playerId as string;
        const picked = pickedPlayers.includes(pid);
        return (
          <button
            type="button"
            key={pid}
            className={cls('btn', 'btn-target', picked && 'btn-target-active')}
            disabled={!canAct}
            onClick={() => togglePlayer(pid, max)}
          >
            {s.index} 號 {nameOf(pid)}{picked ? '（已選）' : ''}
          </button>
        );
      })}
    </div>
  );

  const centerGrid = (max: number) => (
    <div className="target-grid">
      {Array.from({ length: state.smallCenterCount || 3 }, (_, i) => {
        const picked = pickedCenter.includes(i);
        return (
          <button
            type="button"
            key={i}
            className={cls('btn', 'btn-target', picked && 'btn-target-active')}
            disabled={!canAct}
            onClick={() => toggleCenter(i, max)}
          >
            中央牌 {i + 1}{picked ? '（已選）' : ''}
          </button>
        );
      })}
    </div>
  );

  return (
    <section className="night-panel panel">
      <header className="panel-head">
        <h2>夜晚行動</h2>
        <span className="panel-sub">輕量模式</span>
      </header>

      <div className="small-initial-role">
        <RoleAvatar roleId={initialRole} size={40} />
        <p className="mini-desc">
          你的初始牌：<strong>{initialRole ? ROLE_BY_ID[initialRole].name : '未知'}</strong>
          。最終牌可能已被換走，結算才公開。
        </p>
      </div>

      {privateInfo.smallNightInfo.length > 0 && (
        <ul className="small-night-info">
          {privateInfo.smallNightInfo.map((line, i) => (
            <li key={i} className="private-info">{line}</li>
          ))}
        </ul>
      )}

      {!privateInfo.smallCanAct && (
        <p className="waiting-hint">
          {sentKey === stepKey ? '行動已送出，等待其他玩家。' : '夜晚行動中，請等待。'}
        </p>
      )}

      {sendError && privateInfo.smallCanAct && (
        <p className="hint-bad" role="alert">{sendError}</p>
      )}

      {privateInfo.smallCanAct && smallNightStep === 'wolf' && (
        loneWolf ? (
          <>
            <p className="mini-desc">你是獨狼，可以查看一張中央牌（也可以不看）。</p>
            {centerGrid(1)}
            <div className="night-actions">
              <button
                type="button"
                className="btn btn-primary"
                disabled={!canAct || pickedCenter.length !== 1}
                onClick={() => send({ action: 'wolf_peek_center', centerIndex: pickedCenter[0] })}
              >
                查看這張中央牌
              </button>
              <button type="button" className="btn btn-ghost" disabled={!canAct} onClick={() => send({ action: 'skip' })}>
                不看
              </button>
            </div>
          </>
        ) : (
          <>
            <p className="mini-desc">確認上面的狼隊友資訊後按確認。</p>
            <div className="night-actions">
              <button type="button" className="btn btn-primary" disabled={!canAct} onClick={() => send({ action: 'skip' })}>
                確認
              </button>
            </div>
          </>
        )
      )}

      {privateInfo.smallCanAct && smallNightStep === 'seer' && (
        <>
          <p className="mini-desc">查看一名玩家的牌，或查看兩張中央牌（二選一）。</p>
          {playerGrid(1)}
          <div className="night-actions">
            <button
              type="button"
              className="btn btn-primary"
              disabled={!canAct || pickedPlayers.length !== 1}
              onClick={() => send({ action: 'seer_peek_player', targetId: pickedPlayers[0] })}
            >
              查看這名玩家
            </button>
          </div>
          {centerGrid(2)}
          <div className="night-actions">
            <button
              type="button"
              className="btn btn-primary"
              disabled={!canAct || pickedCenter.length !== 2}
              onClick={() => send({ action: 'seer_peek_center', centerIndexes: [...pickedCenter] })}
            >
              查看這兩張中央牌
            </button>
            <button type="button" className="btn btn-ghost" disabled={!canAct} onClick={() => send({ action: 'skip' })}>
              不查看
            </button>
          </div>
        </>
      )}

      {privateInfo.smallCanAct && smallNightStep === 'robber' && (
        <>
          <p className="mini-desc">可以與一名玩家交換牌，並查看你的新牌（也可以不換）。</p>
          {playerGrid(1)}
          <div className="night-actions">
            <button
              type="button"
              className="btn btn-primary"
              disabled={!canAct || pickedPlayers.length !== 1}
              onClick={() => send({ action: 'robber_swap', targetId: pickedPlayers[0] })}
            >
              與他交換
            </button>
            <button type="button" className="btn btn-ghost" disabled={!canAct} onClick={() => send({ action: 'skip' })}>
              不交換
            </button>
          </div>
        </>
      )}

      {privateInfo.smallCanAct && smallNightStep === 'troublemaker' && (
        <>
          <p className="mini-desc">可以交換另外兩名玩家的牌，你不會看到內容（也可以不換）。</p>
          {playerGrid(2)}
          <div className="night-actions">
            <button
              type="button"
              className="btn btn-primary"
              disabled={!canAct || pickedPlayers.length !== 2}
              onClick={() => send({ action: 'troublemaker_swap', targetIds: [...pickedPlayers] })}
            >
              交換這兩人的牌
            </button>
            <button type="button" className="btn btn-ghost" disabled={!canAct} onClick={() => send({ action: 'skip' })}>
              不交換
            </button>
          </div>
        </>
      )}
    </section>
  );
}
