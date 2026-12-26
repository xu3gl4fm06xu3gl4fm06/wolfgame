import { useMemo, useState } from 'react';
import {
  ROLE_DEFS, PRESET_QUICK_5, PRESET_STANDARD_9, PRESET_FUN_9, DEFAULT_CONFIG, MAX_SMALL_TOPIC,
  SMALL_ONLY_ROLE_IDS, SMALL_DISCUSS_OPTIONS, clampSmallDiscussSeconds, smallDeckFor, ROLE_BY_ID,
} from '../../shared/constants.js';
import type { GameConfig, RoleCount } from '../../shared/types.js';
import { CAMP_LABELS } from '../labels.js';
import { cls, countOf, setRoleCount, totalOf, withRoles, wolfGoodRatio } from '../helpers.js';
import { IconClose, IconMinus, IconPlus, IconWarning } from './Icons.js';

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
  const small = configDraft.mode === 'small';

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
  // 輕量模式牌組組成（依目前入座人數夾進 3～6 顯示；開局以實際人數為準）。
  const smallDeckText = (() => {
    const n = Math.min(6, Math.max(3, seatedCount));
    const counts = new Map<string, number>();
    for (const r of smallDeckFor(n)) counts.set(r, (counts.get(r) ?? 0) + 1);
    return [...counts.entries()].map(([id, c]) => `${ROLE_BY_ID[id as keyof typeof ROLE_BY_ID].name} ×${c}`).join('、');
  })();

  return (
    <section className={cls('config-panel', 'panel', frozen && 'config-frozen')}>
      <header className="panel-head">
        <h2>本局角色配置</h2>
        {frozen && <span className="panel-sub">已開局・配置凍結</span>}
        {readOnly && <span className="panel-sub">唯讀</span>}
      </header>

      <div className="config-mode">
        <span className="field-label">遊戲模式</span>
        <div className="mode-row">
          <button
            type="button"
            className={cls('btn btn-small', !small && 'btn-primary')}
            aria-pressed={!small}
            disabled={disabled}
            onClick={() => onChange({ ...configDraft, mode: 'standard' })}
          >
            派對模式（5 人以上）
          </button>
          <button
            type="button"
            className={cls('btn btn-small', small && 'btn-primary')}
            aria-pressed={small}
            disabled={disabled}
            onClick={() => onChange({ ...configDraft, mode: 'small' })}
          >
            輕量模式（3～6 人）
          </button>
        </div>
        {small ? (
          <p className="mini-desc">
            輕量模式是 One Night 式玩法，<strong>3～6 人</strong>：牌組＝人數＋3 張
            （{smallDeckText}），
            其中 <strong>3 張放中央</strong>沒人拿到。一夜依序行動（狼互認／獨狼看中央牌→預言家查看→
            強盜換牌→搗蛋鬼換別人的牌），天亮後自由交叉討論，最後同時投票一次，
            勝負依<strong>最終牌面</strong>判定（牌可能已被換走）。
          </p>
        ) : (
          <p className="mini-desc">
            派對模式保留完整夜間流程與全部角色，<strong>最少 5 人</strong>；真人不足 5 人時請用下方 AI 面板補位，
            或改選輕量模式。
          </p>
        )}
      </div>

      {small && (
        <div className="config-smalltopic">
          <label className="field-label" htmlFor="small-topic">討論題目（選填，最多 {MAX_SMALL_TOPIC} 字）</label>
          <input
            id="small-topic"
            className="text-input"
            type="text"
            maxLength={MAX_SMALL_TOPIC}
            value={configDraft.smallTopic}
            placeholder="例：今天最想吐槽的一件事"
            enterKeyHint="done"
            autoComplete="off"
            spellCheck={false}
            onChange={(e) => onChange({ ...configDraft, smallTopic: e.target.value.slice(0, MAX_SMALL_TOPIC) })}
            disabled={disabled}
          />
          <p className="mini-desc">
            天亮自由討論時的話題（選填）；留空也可以，大家直接盤身分。
          </p>
          <label className="field-label" htmlFor="small-discuss-seconds">自由討論秒數</label>
          <select
            id="small-discuss-seconds"
            className="text-input"
            value={clampSmallDiscussSeconds(configDraft.smallDiscussSeconds)}
            disabled={disabled}
            onChange={(e) => onChange({ ...configDraft, smallDiscussSeconds: clampSmallDiscussSeconds(Number(e.target.value)) })}
          >
            {SMALL_DISCUSS_OPTIONS.map((s) => (
              <option key={s} value={s}>{s} 秒</option>
            ))}
          </select>
          <p className="mini-desc">時間到自動進投票；主持人也可以提前結束討論。</p>
        </div>
      )}

      {!small && (
      <div className="config-speech">
        <label className="field-label" htmlFor="speech-seconds">發言秒數（0 = 不限時）</label>
        <input
          id="speech-seconds"
          className="text-input speech-seconds-input"
          type="number"
          inputMode="numeric"
          enterKeyHint="done"
          min={0}
          max={3600}
          value={configDraft.speechSeconds}
          onChange={(e) => changeSpeechSeconds(e.target.value)}
          disabled={disabled}
        />
        <p className="mini-desc">0 代表不限秒數，由發言者按「結束發言」立即換人。</p>
      </div>
      )}

      {!small && (
      <div className="config-soulswap">
        <label className="toggle-row" htmlFor="soul-swap-toggle">
          <input
            id="soul-swap-toggle"
            type="checkbox"
            checked={configDraft.soulSwap === true}
            disabled={disabled}
            onChange={(e) => onChange({ ...configDraft, soulSwap: e.target.checked })}
          />
          <span>高階玩法：靈魂互換</span>
        </label>
        <details className="config-details">
          <summary>查看靈魂互換規則</summary>
          <p className="mini-desc">
            開啟後，第 1 天結束進入第 2 夜前開始抽取：第 1 次 50%、之後每晚 +5%（上限 100%）。
            <strong>一局只會發動一次</strong>，抽中後當晚起不再抽取。
            抽中時「所有存活玩家」的角色隨機重新分配，能力與陣營一起改變；已出局者不換。
          </p>
          <p className="mini-desc">
            互換前由其他玩家能力造成的效果（情侶、魅惑、翻牌、禁言、幽靈私聊）跟著「人」留在原玩家身上；
            角色自身資源與一次性技能（女巫藥水、預言家查驗紀錄、偵探／騎士／長老次數）跟著「角色」轉移。
          </p>
        </details>
      </div>
      )}

      {!small && (
      <>
      <div className="config-presets">
        <button type="button" className="btn btn-small" disabled={disabled} onClick={() => applyPreset(PRESET_QUICK_5)}>
          載入快速 5 人（1狼1預言家3民）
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
              <button type="button" className="link-btn link-danger" aria-label={`刪除預設「${p.name}」`} onClick={() => removeSaved(p.ts)}>
                <IconClose size={13} />
              </button>
            </span>
          ))}
        </div>
      )}

      <div className="config-columns">
        <div className="role-library">
          <h3 className="mini-title">角色庫</h3>
          <ul className="role-list">
            {/* 強盜／搗蛋鬼僅輕量模式可用，派對模式角色庫不顯示。 */}
            {ROLE_DEFS.filter((def) => !SMALL_ONLY_ROLE_IDS.includes(def.id)).map((def) => {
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
                    aria-label={phase2 ? `${def.name}尚未開放` : added ? `${def.name}已加入` : `加入${def.name}`}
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
                    <button type="button" className="btn btn-tiny" disabled={disabled} onClick={() => adjust(r.roleId, -1)} aria-label={`減少${def?.name ?? r.roleId}`}>
                      <IconMinus size={14} />
                    </button>
                    <span className="stepper-value" role="status" aria-label={`${def?.name ?? r.roleId}目前 ${r.count} 張`}>{r.count}</span>
                    <button
                      type="button"
                      className="btn btn-tiny"
                      disabled={disabled || r.count >= max}
                      onClick={() => adjust(r.roleId, 1)}
                      aria-label={`增加${def?.name ?? r.roleId}`}
                    >
                      <IconPlus size={14} />
                    </button>
                  </div>
                  <button type="button" className="btn btn-tiny btn-ghost" disabled={disabled} aria-label={`移除${def?.name ?? r.roleId}`} onClick={() => emit(setRoleCount(roles, r.roleId, 0))}>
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
            {ratio.warning && <p className="ratio-warning"><IconWarning size={15} /> {ratio.warning}</p>}
          </div>
        </div>
      </div>
      </>
      )}
    </section>
  );
}
