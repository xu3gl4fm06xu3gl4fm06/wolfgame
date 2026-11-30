import { useMemo, useState } from 'react';
import { ROLE_DEFS, PRESET_QUICK_4, PRESET_STANDARD_9, PRESET_FUN_9, DEFAULT_CONFIG } from '../../shared/constants.js';
import type { GameConfig, RoleCount } from '../../shared/types.js';
import { CAMP_LABELS } from '../labels.js';
import { cls, countOf, setRoleCount, totalOf, withRoles, wolfGoodRatio } from '../helpers.js';

const STORAGE_KEY = 'wolfgame.customPresets.v1';

interface SavedPreset {
  name: string;
  roles: RoleCount[];
  ts: number;
}

interface Props {
  configDraft: GameConfig;
  seatedCount: number;
  frozen: boolean;
  onChange: (config: GameConfig) => void;
  // 非主持人以唯讀模式查看本局角色配置（公開板子組成，不含誰拿到什麼）。
  readOnly?: boolean;
}

function loadSaved(): SavedPreset[] {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (p): p is SavedPreset =>
        typeof p === 'object' &&
        p !== null &&
        typeof (p as SavedPreset).name === 'string' &&
        Array.isArray((p as SavedPreset).roles),
    );
  } catch {
    return [];
  }
}

function persist(items: SavedPreset[]): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(items));
  } catch {
    /* localStorage 不可用時忽略 */
  }
}

// 角色配置面板：主持人可編輯；非主持人唯讀。開局後（phase !== WAITING）凍結。
export default function ConfigPanel({ configDraft, seatedCount, frozen, onChange, readOnly = false }: Props) {
  const roles = configDraft.roles;
  const total = useMemo(() => totalOf(roles), [roles]);
  const diff = total - seatedCount;
  const ratio = useMemo(() => wolfGoodRatio(roles), [roles]);
  const [saved, setSaved] = useState<SavedPreset[]>(() => loadSaved());
  const disabled = frozen || readOnly;

  const emit = (next: RoleCount[]) => onChange(withRoles(next, configDraft));

  const adjust = (id: RoleCount['roleId'], delta: number) => {
    if (disabled) return;
    emit(setRoleCount(roles, id, countOf(roles, id) + delta));
  };

  const applyPreset = (preset: RoleCount[]) => {
    if (disabled) return;
    emit(preset.map((r) => ({ roleId: r.roleId, count: r.count })));
  };

  const changeSpeechSeconds = (raw: string) => {
    if (disabled) return;
    const n = Number(raw);
    const v = Number.isFinite(n) ? Math.min(3600, Math.max(0, Math.trunc(n))) : 0;
    onChange({ ...configDraft, speechSeconds: v });
  };

  const savePreset = () => {
    if (disabled) return;
    const next: SavedPreset = {
      name: `自訂 ${total} 人`,
      roles: roles.map((r) => ({ roleId: r.roleId, count: r.count })),
      ts: Date.now(),
    };
    const updated = [next, ...saved].slice(0, 8);
    setSaved(updated);
    persist(updated);
  };

  const removeSaved = (ts: number) => {
    const updated = saved.filter((p) => p.ts !== ts);
    setSaved(updated);
    persist(updated);
  };

  const selectedIds = new Set(roles.map((r) => r.roleId));

  return (
    <section className={cls('config-panel', 'panel', frozen && 'config-frozen')}>
      <header className="panel-head">
        <h2>本局角色配置</h2>
        {frozen && <span className="panel-sub">已開局・配置凍結</span>}
        {readOnly && <span className="panel-sub">唯讀</span>}
      </header>

      <div className="config-speech">
        <label className="field-label" htmlFor="speech-seconds">發言秒數（0 = 不限時）</label>
        <input
          id="speech-seconds"
          className="text-input speech-seconds-input"
          type="number"
          min={0}
          max={3600}
          value={configDraft.speechSeconds}
          onChange={(e) => changeSpeechSeconds(e.target.value)}
          disabled={disabled}
        />
        <p className="mini-desc">0 代表不限秒數，由發言者按「結束發言」立即換人。</p>
      </div>

      <div className="config-presets">
        <button type="button" className="btn btn-small" disabled={disabled} onClick={() => applyPreset(PRESET_QUICK_4)}>
          載入快速 4 人（1狼1預言家2民）
        </button>
        <button type="button" className="btn btn-small" disabled={disabled} onClick={() => applyPreset(PRESET_STANDARD_9)}>
          載入標準 9 人（3狼3神3民）
        </button>
        <button type="button" className="btn btn-small" disabled={disabled} onClick={() => applyPreset(PRESET_FUN_9)}>
          載入歡樂 9 人（3狼4神2民・雙預言家）
        </button>
        <button type="button" className="btn btn-small" disabled={disabled} onClick={() => emit(DEFAULT_CONFIG.roles)}>
          還原預設
        </button>
        <button type="button" className="btn btn-small btn-ghost" disabled={disabled} onClick={savePreset}>
          儲存為預設
        </button>
      </div>

      {saved.length > 0 && (
        <div className="saved-presets">
          <span className="mini-label">我的預設</span>
          {saved.map((p) => (
            <span className="saved-chip" key={p.ts}>
              <button type="button" className="link-btn" disabled={disabled} onClick={() => applyPreset(p.roles)}>
                {p.name}
              </button>
              <button type="button" className="link-btn link-danger" aria-label="刪除此預設" onClick={() => removeSaved(p.ts)}>
                ✕
              </button>
            </span>
          ))}
        </div>
      )}

      <div className="config-columns">
        <div className="role-library">
          <h3 className="mini-title">角色庫</h3>
          <ul className="role-list">
            {ROLE_DEFS.map((def) => {
              const phase2 = !def.implemented;
              const added = selectedIds.has(def.id);
              return (
                <li className={cls('role-lib-item', phase2 && 'role-phase2')} key={def.id}>
                  <div className="role-lib-head">
                    <span className="role-lib-name">{def.name}</span>
                    <span className={cls('camp-badge', `camp-${def.camp}`)}>{CAMP_LABELS[def.camp]}</span>
                  </div>
                  <p className="role-lib-desc">{def.desc}</p>
                  <button
                    type="button"
                    className="btn btn-tiny"
                    disabled={disabled || phase2 || added}
                    onClick={() => emit(setRoleCount(roles, def.id, 1))}
                  >
                    {phase2 ? '尚未開放' : added ? '已加入' : '加入'}
                  </button>
                </li>
              );
            })}
          </ul>
        </div>

        <div className="role-selected">
          <h3 className="mini-title">已選角色</h3>
          {roles.length === 0 && <p className="muted">尚未選擇任何角色。</p>}
          <ul className="selected-list">
            {roles.map((r) => {
              const def = ROLE_DEFS.find((d) => d.id === r.roleId);
              const camp = def?.camp;
              const max = camp === 'god' || camp === 'third' ? 2 : 10;
              return (
                <li className="selected-item" key={r.roleId}>
                  <span className="selected-name">{def?.name ?? r.roleId}</span>
                  <div className="stepper">
                    <button type="button" className="btn btn-tiny" disabled={disabled} onClick={() => adjust(r.roleId, -1)} aria-label="減少">
                      −
                    </button>
                    <span className="stepper-value">{r.count}</span>
                    <button
                      type="button"
                      className="btn btn-tiny"
                      disabled={disabled || r.count >= max}
                      onClick={() => adjust(r.roleId, 1)}
                      aria-label="增加"
                    >
                      ＋
                    </button>
                  </div>
                  <button type="button" className="btn btn-tiny btn-ghost" disabled={disabled} onClick={() => emit(setRoleCount(roles, r.roleId, 0))}>
                    移除
                  </button>
                </li>
              );
            })}
          </ul>

          <div className="config-total">
            <span>
              配置總數 <strong>{total}</strong> ／ 入座 <strong>{seatedCount}</strong>
            </span>
            {diff === 0 ? (
              <span className="hint-ok">符合入座人數</span>
            ) : diff > 0 ? (
              <span className="hint-bad">還缺 {diff} 人入座</span>
            ) : (
              <span className="hint-bad">還缺 {-diff} 張牌</span>
            )}
          </div>

          <div className="config-ratio">
            狼 {ratio.wolves} ・ 好人 {ratio.good}
            {ratio.warning && <p className="ratio-warning">⚠ {ratio.warning}</p>}
          </div>
        </div>
      </div>
    </section>
  );
}
