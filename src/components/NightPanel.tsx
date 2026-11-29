import { useEffect, useState } from 'react';
import type { PublicState, RoleId, CheckResult } from '../../shared/types.js';
import { PHASE_LABELS } from '../labels.js';
import { cls } from '../helpers.js';

type WitchAction = 'save' | 'poison' | 'skip';

interface Props {
  state: PublicState;
  onNightAction: (targetId: string | null, action?: WitchAction) => void;
}

const PHASE_ROLE: Partial<Record<PublicState['phase'], RoleId>> = {
  NIGHT_GUARD: 'guard',
  NIGHT_WOLF: 'werewolf',
  NIGHT_WITCH: 'witch',
  NIGHT_SEER: 'seer',
};

function campResultLabel(camp: CheckResult): string {
  return camp === 'wolf' ? '狼人' : '好人（非狼）';
}

// 夜晚行動面板：只在私有資訊 canActNight 且角色與階段相符時顯示操作，其餘顯示等待。
export default function NightPanel({ state, onNightAction }: Props) {
  const { phase, self, privateInfo, phaseToken } = state;
  const [selected, setSelected] = useState<string | null>(null);
  const [actedToken, setActedToken] = useState<number | null>(null);

  // 換階段／換 token 時清空選擇與「本夜已行動」旗標。
  useEffect(() => {
    setSelected(null);
    setActedToken(null);
  }, [phaseToken, phase]);

  const expectedRole = PHASE_ROLE[phase];
  const isMyAction = privateInfo.canActNight && expectedRole === self.role;
  const tokenLocked = actedToken === phaseToken;

  const living = state.seats.filter((s) => s.playerId !== null && s.alive !== false);
  const nameOf = (pid: string | null): string =>
    pid === null ? '（無）' : state.nicknameByPlayerId[pid] ?? '未知玩家';
  // 查驗紀錄以逐晚累積的 seerHistory 為主（向後相容：後端一定會給，缺值時降級空陣列）。
  const seerHistory = privateInfo.seerHistory ?? [];

  const pick = (targetId: string | null, action?: WitchAction) => {
    if (!isMyAction || tokenLocked) return;
    setActedToken(phaseToken);
    onNightAction(targetId, action);
  };

  const targetButton = (pid: string, extraDisabled = false, label?: string) => (
    <button
      type="button"
      key={pid}
      className={cls('btn', 'btn-target', selected === pid && 'btn-target-active')}
      disabled={!isMyAction || tokenLocked || extraDisabled}
      onClick={() => {
        if (phase === 'NIGHT_WOLF' || phase === 'NIGHT_GUARD' || phase === 'NIGHT_SEER') {
          setSelected(pid);
        } else {
          pick(pid, 'poison');
        }
      }}
    >
      {label ?? `${state.seats.find((s) => s.playerId === pid)?.index ?? '?'} 號 ${nameOf(pid)}`}
    </button>
  );

  // 非夜晚或非自己行動：一律等待文案。
  if (expectedRole === undefined || !isMyAction) {
    return (
      <section className="night-panel panel">
        <header className="panel-head">
          <h2>夜晚行動</h2>
          <span className="panel-sub">{PHASE_LABELS[phase]}</span>
        </header>
        <p className="waiting-hint">夜晚行動中，請等待。</p>
      </section>
    );
  }

  const confirmDisabled = !isMyAction || tokenLocked || selected === null;

  return (
    <section className="night-panel panel">
      <header className="panel-head">
        <h2>夜晚行動</h2>
        <span className="panel-sub">{PHASE_LABELS[phase]}</span>
      </header>

      {tokenLocked && <p className="hint-ok action-locked">本夜行動已送出，等待其他玩家或天亮。</p>}

      {/* 守衛 */}
      {phase === 'NIGHT_GUARD' && (
        <>
          <p className="mini-desc">選擇今晚要守護的玩家（不可連續兩晚守同一人）。</p>
          <div className="target-grid">
            {living.map((s) =>
              targetButton(
                s.playerId as string,
                s.playerId === privateInfo.guardLastTarget,
                s.playerId === privateInfo.guardLastTarget
                  ? `${s.index} 號 ${nameOf(s.playerId)}（上夜已守）`
                  : undefined,
              ),
            )}
          </div>
          <div className="night-actions">
            <button type="button" className="btn btn-primary" disabled={confirmDisabled} onClick={() => pick(selected)}>
              確認守護
            </button>
            <button type="button" className="btn btn-ghost" disabled={!isMyAction || tokenLocked} onClick={() => pick(null)}>
              空守
            </button>
          </div>
        </>
      )}

      {/* 狼人 */}
      {phase === 'NIGHT_WOLF' && (
        <>
          <div className="wolf-info">
            <span className="mini-label">狼隊友</span>
            <span>{privateInfo.wolfTeammates.length ? privateInfo.wolfTeammates.map(nameOf).join('、') : '無'}</span>
            <span className="mini-label">當夜刀人結果</span>
            <span>{privateInfo.wolfTarget ? nameOf(privateInfo.wolfTarget) : '尚未決定'}</span>
          </div>
          <p className="mini-desc">選擇今晚要刀的玩家。</p>
          <div className="target-grid">
            {living.map((s) => targetButton(s.playerId as string))}
          </div>
          <div className="night-actions">
            <button type="button" className="btn btn-primary" disabled={confirmDisabled} onClick={() => pick(selected)}>
              確認刀人
            </button>
            <button type="button" className="btn btn-ghost" disabled={!isMyAction || tokenLocked} onClick={() => pick(null)}>
              空刀
            </button>
          </div>
        </>
      )}

      {/* 女巫 */}
      {phase === 'NIGHT_WITCH' && (
        <>
          <div className="wolf-info">
            <span className="mini-label">當夜被刀者</span>
            <span>{privateInfo.witchVictimTonight ? nameOf(privateInfo.witchVictimTonight) : '今晚無人被刀'}</span>
          </div>
          <p className="mini-desc">同夜僅能使用一種藥；已用過的藥不能再使用。</p>
          <div className="witch-actions">
            <button
              type="button"
              className="btn btn-primary"
              disabled={!isMyAction || tokenLocked || !privateInfo.witchHasAntidote || !privateInfo.witchVictimTonight}
              onClick={() => pick(privateInfo.witchVictimTonight, 'save')}
            >
              使用解藥{!privateInfo.witchHasAntidote ? '（已用過）' : ''}
            </button>
            <button
              type="button"
              className="btn btn-ghost"
              disabled={!isMyAction || tokenLocked}
              onClick={() => pick(null, 'skip')}
            >
              不用藥
            </button>
          </div>
          <p className="mini-desc mini-desc-top">使用毒藥：點選要毒殺的玩家。</p>
          <div className="target-grid">
            {living.map((s) =>
              targetButton(s.playerId as string, !privateInfo.witchHasPoison),
            )}
          </div>
          {!privateInfo.witchHasPoison && <p className="muted">毒藥已用過，無法再使用。</p>}
        </>
      )}

      {/* 預言家 */}
      {phase === 'NIGHT_SEER' && (
        <>
          <p className="mini-desc">選擇今晚要查驗陣營的玩家。</p>
          <div className="target-grid">
            {living.map((s) => targetButton(s.playerId as string))}
          </div>
          <div className="night-actions">
            <button type="button" className="btn btn-primary" disabled={confirmDisabled} onClick={() => pick(selected)}>
              確認查驗
            </button>
            <button type="button" className="btn btn-ghost" disabled={!isMyAction || tokenLocked} onClick={() => pick(null)}>
              不查驗
            </button>
          </div>
          <div className="seer-history">
            <h3 className="mini-title">查驗紀錄</h3>
            {seerHistory.length === 0 ? (
              <p className="muted">尚無查驗紀錄</p>
            ) : (
              <ul className="seer-list">
                {seerHistory.map((r, i) => (
                  <li key={`${r.targetId}-${i}`}>
                    第 {i + 1} 次查驗：{nameOf(r.targetId)}：{campResultLabel(r.camp)}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </>
      )}
    </section>
  );
}
