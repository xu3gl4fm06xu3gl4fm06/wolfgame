import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ROLE_DEFS, PRESET_QUICK_5, PRESET_STANDARD_9, PRESET_FUN_9, DEFAULT_CONFIG, MAX_SMALL_TOPIC,
  MIN_PLAYERS, MAX_PLAYERS,
  SMALL_ONLY_ROLE_IDS, SMALL_DISCUSS_OPTIONS, clampSmallDiscussSeconds, smallDeckFor, ROLE_BY_ID,
} from '../../shared/constants.js';
import type { GameConfig, RoleCount } from '../../shared/types.js';
import { CAMP_LABELS } from '../labels.js';
import { cls, countOf, roleMaxCount, sanitizeRoleCounts, setRoleCount, totalOf, withRoles, wolfGoodRatio } from '../helpers.js';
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
    // 逐筆清理：壞條目（未知角色、0／負數／超上限數量、重複列）直接丟掉，
    // ts 重複時往後挪，避免 React key 撞號、刪一筆連帶刪掉另一筆。
    const usedTs = new Set<number>();
    const out: SavedPreset[] = [];
    for (const item of parsed) {
      if (typeof item !== 'object' || item === null) continue;
      const rec = item as Partial<SavedPreset>;
      if (typeof rec.name !== 'string' || !rec.name.trim()) continue;
      const roles = sanitizeRoleCounts(rec.roles);
      if (roles.length === 0) continue;
      let ts = typeof rec.ts === 'number' && Number.isFinite(rec.ts) ? Math.trunc(rec.ts) : out.length + 1;
      while (usedTs.has(ts)) ts += 1;
      usedTs.add(ts);
      out.push({ name: rec.name.slice(0, 40), roles, ts });
      if (out.length >= 8) break;
    }
    return out;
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
  const [presetMsg, setPresetMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const disabled = frozen || readOnly;
  const small = configDraft.mode === 'small';

  // 發言秒數／討論題目用本地草稿：受控值直接綁伺服器廣播時，
  // 清空欄位會立刻被寫回 0、注音組字與快速打字會被舊廣播覆蓋。
  const [speechDraft, setSpeechDraft] = useState(() => String(configDraft.speechSeconds));
  const speechFocused = useRef(false);
  useEffect(() => {
    if (!speechFocused.current) setSpeechDraft(String(configDraft.speechSeconds));
  }, [configDraft.speechSeconds]);
  const [topicDraft, setTopicDraft] = useState(() => configDraft.smallTopic);
  const topicFocused = useRef(false);
  const topicComposing = useRef(false);
  const topicTimer = useRef<number | undefined>(undefined);
  const configRef = useRef(configDraft);
  configRef.current = configDraft;
  useEffect(() => {
    if (!topicFocused.current && !topicComposing.current) setTopicDraft(configDraft.smallTopic);
  }, [configDraft.smallTopic]);
  useEffect(() => () => window.clearTimeout(topicTimer.current), []);

  const emit = (next: RoleCount[]) => onChange(withRoles(next, configDraft));

  const adjust = (id: RoleCount['roleId'], delta: number) => {
    if (disabled) return;
    emit(setRoleCount(roles, id, countOf(roles, id) + delta));
  };

  const applyPreset = (preset: RoleCount[]) => {
    if (disabled) return;
    const clean = sanitizeRoleCounts(preset);
    if (clean.length === 0) {
      setPresetMsg({ ok: false, text: '這個預設的角色資料已失效，沒有套用。' });
      return;
    }
    setPresetMsg(null);
    emit(clean);
  };

  const changeSpeechSeconds = (raw: string) => {
    if (disabled) return;
    setSpeechDraft(raw);
    if (raw.trim() === '') return; // 先讓主持人清空重打，離開欄位才定案
    const n = Number(raw);
    if (!Number.isFinite(n)) return;
    onChange({ ...configDraft, speechSeconds: Math.min(3600, Math.max(0, Math.trunc(n))) });
  };

  const commitSpeechSeconds = () => {
    speechFocused.current = false;
    const n = Number(speechDraft);
    const v = speechDraft.trim() !== '' && Number.isFinite(n)
      ? Math.min(3600, Math.max(0, Math.trunc(n)))
      : 0;
    setSpeechDraft(String(v));
    if (!disabled && v !== configDraft.speechSeconds) onChange({ ...configDraft, speechSeconds: v });
  };

  const emitTopic = (text: string) => {
    const base = configRef.current;
    if (text !== base.smallTopic) onChange({ ...base, smallTopic: text.slice(0, MAX_SMALL_TOPIC) });
  };

  const changeTopic = (raw: string) => {
    if (disabled) return;
    const text = raw.slice(0, MAX_SMALL_TOPIC);
    setTopicDraft(text);
    if (topicComposing.current) return; // 組字中不送，等選字完成
    window.clearTimeout(topicTimer.current);
    topicTimer.current = window.setTimeout(() => emitTopic(text), 400);
  };

  const saveable = total >= MIN_PLAYERS && total <= MAX_PLAYERS && ratio.wolves > 0 && ratio.good > 0;
  const savePreset = () => {
    if (disabled || !saveable) return;
    // 同人數存多次時名稱要分得出來，ts 也要唯一（同毫秒連按不撞 key）。
    const baseName = `自訂 ${total} 人・${ratio.wolves} 狼`;
    let name = baseName;
    for (let i = 2; saved.some((p) => p.name === name); i += 1) name = `${baseName} (${i})`;
    let ts = Date.now();
    while (saved.some((p) => p.ts === ts)) ts += 1;
    const next: SavedPreset = {
      name,
      roles: sanitizeRoleCounts(roles),
      ts,
    };
    const updated = [next, ...saved].slice(0, 8);
    setSaved(updated);
    persist(updated);
    setPresetMsg({
      ok: true,
      text: saved.length >= 8 ? `已儲存「${name}」（預設已滿 8 個，最舊的已移除）` : `已儲存「${name}」`,
    });
  };

  const removeSaved = (ts: number) => {
    const updated = saved.filter((p) => p.ts !== ts);
    setSaved(updated);
    persist(updated);
  };

  const visibleRoles = roles.filter((r) => r.count > 0);
  const selectedIds = new Set(visibleRoles.map((r) => r.roleId));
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
            派對模式保留完整夜間流程與全部角色，<strong>最少 5 人</strong>；
            {readOnly ? '真人不足 5 人時主持人會用 AI 補位，或改選輕量模式。' : '真人不足 5 人時請用下方 AI 面板補位，或改選輕量模式。'}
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
            value={topicDraft}
            placeholder="例：今天最想吐槽的一件事"
            enterKeyHint="done"
            autoComplete="off"
            spellCheck={false}
            onFocus={() => { topicFocused.current = true; }}
            onCompositionStart={() => { topicComposing.current = true; }}
            onCompositionEnd={(e) => {
              topicComposing.current = false;
              changeTopic(e.currentTarget.value);
            }}
            onChange={(e) => changeTopic(e.target.value)}
            onBlur={(e) => {
              topicFocused.current = false;
              window.clearTimeout(topicTimer.current);
              if (!disabled) emitTopic(e.currentTarget.value.slice(0, MAX_SMALL_TOPIC));
            }}
            disabled={disabled}
          />
          {topicDraft.length >= MAX_SMALL_TOPIC * 0.8 && (
            <span className="mini-desc" aria-live="polite">{topicDraft.length}/{MAX_SMALL_TOPIC} 字</span>
          )}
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
          value={speechDraft}
          onFocus={() => { speechFocused.current = true; }}
          onChange={(e) => changeSpeechSeconds(e.target.value)}
          onBlur={commitSpeechSeconds}
          disabled={disabled}
        />
        <p className="mini-desc">0 代表不限秒數，由發言者按「結束發言」立即換人；可填 0～3600，超過會自動改成 3600。</p>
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
      {!readOnly && (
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
        <button type="button" className="btn btn-small btn-ghost" disabled={disabled || !saveable} onClick={savePreset}
          title={saveable ? undefined : `配置須為 ${MIN_PLAYERS}～${MAX_PLAYERS} 張且至少 1 狼、1 非狼才能儲存`}>
          儲存為預設
        </button>
      </div>
      )}
      {!readOnly && !saveable && (
        <p className="mini-desc">目前配置還不能儲存為預設：須為 {MIN_PLAYERS}～{MAX_PLAYERS} 張，且至少 1 狼、1 名非狼。</p>
      )}
      {presetMsg && <p className={presetMsg.ok ? 'hint-ok' : 'hint-bad'} aria-live="polite">{presetMsg.text}</p>}

      {!readOnly && saved.length > 0 && (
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
        {!readOnly && (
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
                    disabled={disabled || phase2 || added || total >= MAX_PLAYERS}
                    aria-label={phase2 ? `${def.name}尚未開放` : added ? `${def.name}已加入` : total >= MAX_PLAYERS ? `配置已滿 ${MAX_PLAYERS} 張，無法再加入${def.name}` : `加入${def.name}`}
                    onClick={() => emit(setRoleCount(roles, def.id, 1))}
                  >
                    {phase2 ? '尚未開放' : added ? '已加入' : total >= MAX_PLAYERS ? `已滿 ${MAX_PLAYERS} 張` : '加入'}
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
        )}

        <div className="role-selected">
          <h3 className="mini-title">已選角色</h3>
          {visibleRoles.length === 0 && <p className="muted">尚未選擇任何角色。</p>}
          <ul className="selected-list">
            {visibleRoles.map((r) => {
              const def = ROLE_DEFS.find((d) => d.id === r.roleId);
              const max = roleMaxCount(r.roleId);
              return (
                <li className="selected-item" key={r.roleId}>
                  <span className="selected-name">{def?.name ?? r.roleId}</span>
                  {readOnly ? (
                    <span className="stepper-value" role="status" aria-label={`${def?.name ?? r.roleId}目前 ${r.count} 張`}>×{r.count}</span>
                  ) : (
                  <>
                  <div className="stepper">
                    <button type="button" className="btn btn-tiny" disabled={disabled} onClick={() => adjust(r.roleId, -1)} aria-label={`減少${def?.name ?? r.roleId}`}>
                      <IconMinus size={14} />
                    </button>
                    <span className="stepper-value" role="status" aria-label={`${def?.name ?? r.roleId}目前 ${r.count} 張`}>{r.count}</span>
                    <button
                      type="button"
                      className="btn btn-tiny"
                      disabled={disabled || r.count >= max || total >= MAX_PLAYERS}
                      title={r.count >= max ? `${def?.name ?? r.roleId}最多 ${max} 張` : total >= MAX_PLAYERS ? `配置已滿 ${MAX_PLAYERS} 張` : undefined}
                      onClick={() => adjust(r.roleId, 1)}
                      aria-label={`增加${def?.name ?? r.roleId}`}
                    >
                      <IconPlus size={14} />
                    </button>
                  </div>
                  <button type="button" className="btn btn-tiny btn-ghost" disabled={disabled} aria-label={`移除${def?.name ?? r.roleId}`} onClick={() => emit(setRoleCount(roles, r.roleId, 0))}>
                    移除
                  </button>
                  </>
                  )}
                </li>
              );
            })}
          </ul>

          <div className="config-total" aria-live="polite">
            <span>
              配置總數 <strong>{total}</strong> ／ 入座 <strong>{seatedCount}</strong>
            </span>
            {total > MAX_PLAYERS ? (
              <span className="hint-bad">配置超過上限 {MAX_PLAYERS} 張，先減 {total - MAX_PLAYERS} 張</span>
            ) : total < MIN_PLAYERS ? (
              <span className="hint-bad">派對模式至少 {MIN_PLAYERS} 張牌（目前 {total} 張）</span>
            ) : diff === 0 ? (
              <span className="hint-ok">符合入座人數</span>
            ) : diff > 0 ? (
              <span className="hint-bad">還缺 {diff} 人入座</span>
            ) : (
              <span className="hint-bad">還缺 {-diff} 張牌</span>
            )}
          </div>

          <div className="config-ratio" aria-live="polite">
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
