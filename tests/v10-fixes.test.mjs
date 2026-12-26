// V10：LOGO 無凸點、21 立繪、UI 無 emoji、登入頁無靜音鈕、BGM 音量、公告/toast 無陰影不浮蓋。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => readFileSync(path.join(ROOT, rel), 'utf8');

const ROLE_IDS = [
  'guard', 'werewolf', 'witch', 'seer', 'hunter', 'villager', 'idiot', 'knight',
  'bear', 'elder', 'crow', 'white_wolf_king', 'wolf_beauty', 'wolf_king',
  'hidden_wolf', 'vote_villager', 'detective_villager', 'substitute_villager',
  'cupid', 'jailer', 'ghost', 'robber', 'troublemaker',
];

test('V10-1 狼人殺 LOGO 殘月收進圓盤、clipPath 裁切；favicon 為遊戲室標誌', () => {
  const logo = read('src/components/Logo.tsx');
  assert.ok(logo.includes('clipPath'), 'LOGO 應以圓盤裁切，邊緣無凸出');
  assert.ok(logo.includes('cx="64" cy="14" r="9"'), 'V13.1 殘月在頭頂、圓盤裁切內');
  assert.ok(!logo.includes('cx="83" cy="23"'), '舊殘月位置應移除');
  const favicon = read('public/favicon.svg');
  assert.ok(favicon.includes('clip-path'), 'favicon 應同步裁切');
  assert.ok(favicon.includes('M64 30 L94 47 L64 64 L34 47 Z'), 'favicon 應為遊戲室骰子標誌');
});

test('V10-2 23 個角色立繪齊全，幾何實色、無舊線條符號', () => {
  const art = read('src/components/RoleAvatar.tsx');
  assert.equal(ROLE_IDS.length, 23);
  for (const id of ROLE_IDS) {
    assert.ok(new RegExp(`^  ${id}:`, 'm').test(art), `應有 ${id} 立繪`);
  }
  assert.ok(!art.includes('strokeWidth'), '不應再有舊線條描邊符號');
  assert.ok(art.includes('var(--logo-disc)'), '立繪應走主題變數');
  assert.ok(art.includes('data-role-avatar'), '立繪應可被截圖/測試定位');
});

test('V10-3 UI 無 emoji 字元，圖示皆自繪元件', () => {
  const files = [];
  const walk = (dir) => {
    for (const e of readdirSync(path.join(ROOT, dir), { withFileTypes: true })) {
      const rel = `${dir}/${e.name}`;
      if (e.isDirectory()) walk(rel);
      else if (/\.(tsx|ts)$/.test(e.name)) files.push(rel);
    }
  };
  walk('src');
  const emoji = /[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}]/u;
  for (const rel of files) {
    assert.ok(!emoji.test(read(rel)), `${rel} 不應含 emoji 字元`);
  }
  const icons = read('src/components/Icons.tsx');
  for (const name of ['IconSpeaker', 'IconPalette', 'IconBook', 'IconWarning', 'IconClose', 'IconCheck', 'PlayerAvatar']) {
    assert.ok(icons.includes(`export function ${name}`) || icons.includes(`export const ${name} = memo`), `應有自繪圖示 ${name}`);
  }
});

test('V10-4 登入畫面無 BGM 靜音/音量控制，只留主題', () => {
  const app = read('src/App.tsx');
  assert.ok(app.includes('const entryControls = <ThemePicker />'), '登入頁只給主題選擇');
  assert.ok(app.includes('muteButton={entryControls}'), 'Entry 不應收到 BGM 控制');
  assert.ok(app.includes('<BgmControl label='), '大廳/遊戲保留 BGM 控制');
});

test('V10-5 BGM 音量：滑桿 0~100、localStorage、靜音連動、即時套用', () => {
  const bgm = read('src/bgm.ts');
  assert.ok(bgm.includes('getBgmVolume') && bgm.includes('setBgmVolume'), 'bgm 應提供音量 API');
  assert.ok(bgm.includes('wolfgame.bgmVolume.v1'), '音量應存 localStorage');
  assert.ok(bgm.includes('TRACKS[key].volume * getBgmVolume()'), '實際音量應乘使用者音量');
  const ctl = read('src/components/BgmControl.tsx');
  assert.ok(ctl.includes('type="range"') && ctl.includes('max={100}'), '應有 0~100 滑桿');
  assert.ok(ctl.includes('bgm-percent'), '應顯示百分比');
  assert.ok(ctl.includes('next <= 0') && ctl.includes('setMuted(true)'), '滑到 0 等同靜音');
  assert.ok(ctl.includes('PREV_KEY'), '取消靜音應恢復先前音量');
});

test('V10-6 公告不浮蓋（V12 改為只進訊息流一次）', () => {
  const game = read('src/views/Game.tsx');
  assert.equal(game.includes('announce-banner'), false, '不再有重複公告紅條');
  assert.equal(game.includes('announce-overlay'), false, '不應有浮蓋式公告 overlay');
  assert.ok(read('src/components/FeedList.tsx').includes('feed-system'), '公告併入訊息流（EE 共用 FeedList）');
  const css = read('src/styles.css');
  assert.ok(/\.toast \{[^}]*box-shadow: none/.test(css), 'toast 無陰影');
});
