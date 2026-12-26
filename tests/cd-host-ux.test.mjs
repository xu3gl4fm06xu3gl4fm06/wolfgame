// CD 輪：主持設定 UX 稽核（配置角色／預設／人數／錯誤提示）。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PRESET_STANDARD_9, PRESET_FUN_9, PRESET_QUICK_5 } from '../dist/server/shared/constants.js';

const read = (f) => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');

test('CD-1 內建預設不含 0 張條目、總數正確', () => {
  for (const [name, preset, total] of [
    ['quick5', PRESET_QUICK_5, 5],
    ['standard9', PRESET_STANDARD_9, 9],
    ['fun9', PRESET_FUN_9, 9],
  ]) {
    assert.ok(preset.every((r) => r.count > 0), `${name} 不應有 0 張角色列`);
    assert.equal(preset.reduce((a, r) => a + r.count, 0), total, `${name} 總數`);
    assert.equal(new Set(preset.map((r) => r.roleId)).size, preset.length, `${name} 不重複列`);
  }
});

test('CD-2 調整數量保留列順序、自訂預設先清理再套用', () => {
  const helpers = read('src/helpers.ts');
  assert.ok(helpers.includes('roles.map((r) => (r.roleId === id'), 'setRoleCount 原地更新不跳列');
  assert.ok(!helpers.includes('const next = roles.filter((r) => r.roleId !== id);\n  const clamped'), '舊的 filter+push 跳列寫法已移除');
  assert.ok(helpers.includes('export function sanitizeRoleCounts'), '預設清理函式');
  assert.ok(helpers.includes('SMALL_ONLY_ROLE_IDS.includes(def.id)'), '清理擋輕量專用角色');
  const panel = read('src/components/ConfigPanel.tsx');
  assert.ok(panel.includes('sanitizeRoleCounts(rec.roles)'), 'localStorage 載入時清理');
  assert.ok(panel.includes('const clean = sanitizeRoleCounts(preset)'), '套用預設時清理');
  assert.ok(panel.includes('這個預設的角色資料已失效'), '失效預設有錯誤提示');
  assert.ok(panel.includes('已儲存「${name}」'), '儲存預設有成功回饋');
  assert.ok(panel.includes('disabled={disabled || !saveable}'), '不合法配置不能存預設');
});

test('CD-3 人數提示講清上限／下限，0 狼全狼不是比例警告', () => {
  const panel = read('src/components/ConfigPanel.tsx');
  assert.ok(panel.includes('配置超過上限 {MAX_PLAYERS} 張'), '超過 10 張提示先減牌');
  assert.ok(panel.includes('派對模式至少 {MIN_PLAYERS} 張牌'), '不足 5 張不顯示綠色符合');
  assert.ok(panel.includes('total >= MAX_PLAYERS'), '滿 10 張後加入／+ 停用');
  const helpers = read('src/helpers.ts');
  assert.ok(helpers.includes('至少需要 1 名狼人角色，否則無法開局'));
  assert.ok(helpers.includes('不可全部都是狼人'));
  const lobby = read('src/views/Lobby.tsx');
  assert.ok(lobby.includes('配置超過上限 10 張，先減'), '大廳 dock 同步提示');
  assert.ok(lobby.includes("smallMode ? '設定（輕量）'"), '輕量模式設定鈕不顯示無關張數');
});

test('CD-4 發言秒數／討論題目本地草稿，不被廣播覆蓋', () => {
  const panel = read('src/components/ConfigPanel.tsx');
  assert.ok(panel.includes('const [speechDraft, setSpeechDraft]'), '發言秒數本地草稿');
  assert.ok(panel.includes("if (raw.trim() === '') return;"), '清空欄位不立刻寫回 0');
  assert.ok(panel.includes('onBlur={commitSpeechSeconds}'), '離開欄位定案');
  assert.ok(panel.includes('const [topicDraft, setTopicDraft]'), '題目本地草稿');
  assert.ok(panel.includes('topicComposing'), '題目組字中不送出');
  assert.ok(panel.includes('window.setTimeout(() => emitTopic(text), 400)'), '題目 debounce 不逐字廣播');
});

test('CD-5 AI 補位模式感知、錯誤紅字、已加入標示', () => {
  const ai = read('src/components/AiPanel.tsx');
  assert.ok(ai.includes('small ? SMALL_MAX_PLAYERS : MAX_PLAYERS'), '座位上限依模式');
  assert.ok(ai.includes('自動補滿到 {seatCap} 人'), '補滿標籤依模式顯示');
  assert.ok(!ai.includes('自動補滿到 10 人'), '輕量模式不再誤標補到 10 人');
  assert.ok(ai.includes("msg.ok ? 'hint-ok' : 'hint-bad'"), '失敗訊息紅字不是綠字');
  assert.ok(ai.includes('（已加入）'), '已在座位的 AI 標示並停用');
  assert.ok(ai.includes('伺服器沒有回應'), 'ack 遺失有逾時提示不永久卡住');
});

test('CD-6 非主持人看得到唯讀板子', () => {
  const lobby = read('src/views/Lobby.tsx');
  assert.ok(lobby.includes('onChange={changeConfig} readOnly'), '客人渲染唯讀 ConfigPanel');
  const panel = read('src/components/ConfigPanel.tsx');
  assert.ok(panel.includes('{!readOnly && ('), '唯讀隱藏預設／角色庫操作區');
});
