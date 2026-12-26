import { useEffect, useState } from 'react';
import type { PublicState, RoleId, CheckResult } from '../../shared/types.js';
import { PHASE_LABELS } from '../labels.js';
import { cls } from '../helpers.js';

type WitchAction = 'save' | 'poison' | 'skip';

interface Props {
  state: PublicState;
  onNightAction: (targetId: string | null, action?: WitchAction) => void;
  onCupidLink: (firstId: string, secondId: string) => void;
}

// 一個夜晚階段可能有多個角色可行動；權限完全由伺服端 privateInfo.canActNight 決定。
const NIGHT_ROLES: Partial<Record<PublicState['phase'], RoleId[]>> = {
  NIGHT_JAIL: ['jailer'],
  NIGHT_GUARD: ['guard', 'crow', 'cupid'],
  NIGHT_WOLF: ['werewolf', 'hidden_wolf', 'white_wolf_king', 'wolf_king', 'wolf_beauty'],
  NIGHT_WITCH: ['witch'],
  NIGHT_SEER: ['seer', 'detective_villager'],
};

const WOLF_ROLES: RoleId[] = ['werewolf', 'hidden_wolf', 'white_wolf_king', 'wolf_king', 'wolf_beauty'];

function campResultLabel(camp: CheckResult): string {
  return camp === 'wolf' ? '狼人' : '好人（非狼）';
}

// 夜晚行動面板：只在私有資訊 canActNight 且角色與階段相符時顯示操作，其餘顯示等待。
export default function NightPanel({ state, onNightAction, onCupidLink }: Props) {
  const { phase, self, privateInfo, phaseToken } = state;
  const [selected, setSelected] = useState<string | null>(null);
  const [actedToken, setActedToken] = useState<number | null>(null);
  // 丘比特第一夜要選兩名不同玩家。
  const [cupidPicks, setCupidPicks] = useState<string[]>([]);
  const [cupidSentToken, setCupidSentToken] = useState<number | null>(null);

  // 換階段／換 token 時清空選擇與「本夜已行動」旗標。
  useEffect(() => {
    setSelected(null);
    setActedToken(null);
    setCupidPicks([]);
    setCupidSentToken(null);
  }, [phaseToken, phase]);

  const nightRoles = NIGHT_ROLES[phase] ?? [];
  const isMyAction = privateInfo.canActNight && self.role !== null && nightRoles.includes(self.role);
  const tokenLocked = actedToken === phaseToken;
  const cupidLocked = cupidSentToken === phaseToken;
  const myRole = self.role;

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

  // DG：夜間技能一律不能選自己（伺服端視為空行動；女巫毒自己更是點了就送出、
  // 白白鎖定本夜）。自己按鈕直接停用並標示，丘比特選情侶是另一組按鈕、可含自己。
  const targetButton = (pid: string, extraDisabled = false, label?: string) => (
    <button
      type="button"
      key={pid}
      className={cls('btn', 'btn-target', selected === pid && 'btn-target-active')}
      disabled={!isMyAction || tokenLocked || extraDisabled || pid === self.playerId}
      onClick={() => {
        if (phase === 'NIGHT_WOLF' || phase === 'NIGHT_GUARD' || phase === 'NIGHT_SEER' || phase === 'NIGHT_JAIL') {
          setSelected(pid);
        } else {
          pick(pid, 'poison');
        }
      }}
    >
      {label ?? `${state.seats.find((s) => s.playerId === pid)?.index ?? '?'} 號 ${nameOf(pid)}`}
    </button>
  );

  const toggleCupidPick = (pid: string) => {
    if (!isMyAction || cupidLocked) return;
    setCupidPicks((cur) => {
      if (cur.includes(pid)) return cur.filter((x) => x !== pid);
      if (cur.length >= 2) return [cur[1] as string, pid];
      return [...cur, pid];
    });
  };

  // 非夜晚或非自己行動：一律等待文案。
  if (nightRoles.length === 0 || !isMyAction) {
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
  const isWolf = myRole !== null && WOLF_ROLES.includes(myRole);
  const isBeauty = myRole === 'wolf_beauty';

  return (
    <section className="night-panel panel">
      <header className="panel-head">
        <h2>夜晚行動</h2>
        <span className="panel-sub">{PHASE_LABELS[phase]}</span>
      </header>

      {tokenLocked && <p className="hint-ok action-locked">本夜行動已送出，等待其他玩家或天亮。</p>}

      {/* 獄卒（NIGHT_JAIL）：選今晚要關押的存活玩家，不可連續兩晚關同一人 */}
      {phase === 'NIGHT_JAIL' && myRole === 'jailer' && (
        <>
          <p className="mini-desc">選擇今晚要關押的玩家；被關押者當夜無法使用技能，且免疫狼刀。</p>
          <div className="target-grid">
            {living.map((s) =>
              targetButton(
                s.playerId as string,
                s.playerId === privateInfo.jailLastTarget,
                s.playerId === privateInfo.jailLastTarget
                  ? `${s.index} 號 ${nameOf(s.playerId)}（上夜已關）`
                  : undefined,
              ),
            )}
          </div>
          <div className="night-actions">
            <button type="button" className="btn btn-primary" disabled={confirmDisabled} onClick={() => pick(selected)}>
              確認關押
            </button>
            <button type="button" className="btn btn-ghost" disabled={!isMyAction || tokenLocked} onClick={() => pick(null)}>
              不關押
            </button>
          </div>
          <p className="private-info">當夜關押對象：{privateInfo.jailTarget ? nameOf(privateInfo.jailTarget) : '尚未選擇'}</p>
        </>
      )}

      {/* 守衛 */}
      {phase === 'NIGHT_GUARD' && myRole === 'guard' && (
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

      {/* 烏鴉 */}
      {phase === 'NIGHT_GUARD' && myRole === 'crow' && (
        <>
          <p className="mini-desc">選擇今晚要詛咒的玩家；被詛咒者次日若被投票，得票額外加 1 票。</p>
          <div className="target-grid">
            {living.map((s) => targetButton(s.playerId as string))}
          </div>
          <div className="night-actions">
            <button type="button" className="btn btn-primary" disabled={confirmDisabled} onClick={() => pick(selected)}>
              確認詛咒
            </button>
            <button type="button" className="btn btn-ghost" disabled={!isMyAction || tokenLocked} onClick={() => pick(null)}>
              不詛咒
            </button>
          </div>
          <p className="private-info">當夜詛咒對象：{privateInfo.crowTarget ? nameOf(privateInfo.crowTarget) : '尚未選擇'}</p>
        </>
      )}

      {/* 丘比特（第一夜；伺服端 privateInfo.canActNight 已含第 1 夜與未連結判定） */}
      {phase === 'NIGHT_GUARD' && myRole === 'cupid' && (
        <>
          <p className="mini-desc">選擇兩名不同玩家連結為情侶（一方死亡另一方殉情）。</p>
          <div className="target-grid">
            {living.map((s) => {
              const pid = s.playerId as string;
              const picked = cupidPicks.includes(pid);
              return (
                <button
                  type="button"
                  key={pid}
                  className={cls('btn', 'btn-target', picked && 'btn-target-active')}
                  disabled={!isMyAction || cupidLocked}
                  onClick={() => toggleCupidPick(pid)}
                >
                  {s.index} 號 {nameOf(pid)}{picked ? '（已選）' : ''}
                </button>
              );
            })}
          </div>
          <div className="night-actions">
            <button
              type="button"
              className="btn btn-primary"
              disabled={!isMyAction || cupidLocked || cupidPicks.length !== 2}
              onClick={() => {
                if (cupidPicks.length !== 2) return;
                setCupidSentToken(phaseToken);
                onCupidLink(cupidPicks[0] as string, cupidPicks[1] as string);
              }}
            >
              確認連結
            </button>
            <button type="button" className="btn btn-ghost" disabled={!isMyAction || cupidLocked} onClick={() => setCupidPicks([])}>
              清除選擇
            </button>
            {/* DG：不想連結可直接送出空行動，不必等滿夜晚秒數卡住全場 */}
            <button
              type="button"
              className="btn btn-ghost"
              disabled={!isMyAction || cupidLocked || tokenLocked}
              onClick={() => pick(null)}
            >
              不連結情侶
            </button>
          </div>
          <p className="private-info">
            本局情侶：{privateInfo.loverPair ? `${nameOf(privateInfo.loverPair[0])}、${nameOf(privateInfo.loverPair[1])}` : '尚未連結'}
          </p>
        </>
      )}

      {/* 狼系（含隱狼／白狼王／狼美人／狼王） */}
      {phase === 'NIGHT_WOLF' && isWolf && (
        <>
          <div className="wolf-info">
            <span className="mini-label">狼隊友</span>
            <span>{privateInfo.wolfTeammates.length ? privateInfo.wolfTeammates.map(nameOf).join('、') : '無'}</span>
            <span className="mini-label">當夜刀人結果</span>
            <span>{privateInfo.wolfTarget ? nameOf(privateInfo.wolfTarget) : '尚未決定'}</span>
          </div>
          <p className="mini-desc">
            {isBeauty
              ? '選擇今晚要刀／魅惑的玩家（狼美人：此目標同時作為魅惑對象，刀人仍與狼隊共同決定）。'
              : '選擇今晚要刀的玩家。'}
          </p>
          <div className="target-grid">
            {living.map((s) => targetButton(s.playerId as string))}
          </div>
          <div className="night-actions">
            <button type="button" className="btn btn-primary" disabled={confirmDisabled} onClick={() => pick(selected)}>
              {isBeauty ? '確認刀人／魅惑' : '確認刀人'}
            </button>
            <button type="button" className="btn btn-ghost" disabled={!isMyAction || tokenLocked} onClick={() => pick(null)}>
              {isBeauty ? '空刀／不魅惑' : '空刀'}
            </button>
          </div>
          {isBeauty && (
            <p className="private-info">
              當夜魅惑對象：{privateInfo.beautyCharmTarget ? nameOf(privateInfo.beautyCharmTarget) : '尚未選擇'}
            </p>
          )}
        </>
      )}

      {/* 女巫 */}
      {phase === 'NIGHT_WITCH' && (
        <>
          <div className="wolf-info">
            <span className="mini-label">當夜被刀者</span>
            <span>{privateInfo.witchVictimTonight ? nameOf(privateInfo.witchVictimTonight) : '今晚無人被刀'}</span>
          </div>
          <p className="mini-desc">同夜僅能使用一種藥；已用過的藥不能再使用。解藥／不用藥點了立即送出。</p>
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
          <p className="mini-desc mini-desc-top">使用毒藥：點選要毒殺的玩家（點了立即使用，沒有確認步驟）。</p>
          <div className="target-grid">
            {living.map((s) =>
              targetButton(s.playerId as string, !privateInfo.witchHasPoison),
            )}
          </div>
          {!privateInfo.witchHasPoison && <p className="muted">毒藥已用過，無法再使用。</p>}
        </>
      )}

      {/* 預言家 */}
      {phase === 'NIGHT_SEER' && myRole === 'seer' && (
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

      {/* 偵探村民（每局一次） */}
      {phase === 'NIGHT_SEER' && myRole === 'detective_villager' && (
        <>
          <p className="mini-desc">每局一次查驗機會：選擇今晚要查驗陣營的玩家。</p>
          {!privateInfo.detectiveAvailable && <p className="hint-bad">查驗已用過</p>}
          <div className="target-grid">
            {living.map((s) => targetButton(s.playerId as string))}
          </div>
          <div className="night-actions">
            <button
              type="button"
              className="btn btn-primary"
              disabled={confirmDisabled || !privateInfo.detectiveAvailable}
              onClick={() => pick(selected)}
            >
              確認查驗
            </button>
            <button
              type="button"
              className="btn btn-ghost"
              disabled={!isMyAction || tokenLocked || !privateInfo.detectiveAvailable}
              onClick={() => pick(null)}
            >
              不查驗
            </button>
          </div>
          <div className="seer-history">
            <h3 className="mini-title">查驗紀錄</h3>
            {privateInfo.detectiveResult ? (
              <p className="private-info">
                {nameOf(privateInfo.detectiveResult.targetId)}：{campResultLabel(privateInfo.detectiveResult.camp)}
              </p>
            ) : (
              <p className="muted">尚無查驗紀錄</p>
            )}
          </div>
        </>
      )}
    </section>
  );
}
