// V53 BGM/音效稽核：三層歸屬、聖誕三首、play() 競態、音量守衛、封面圖剝除、版權一致。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (f) => readFileSync(path.join(root, f), 'utf8');

test('V53-1 三層 BGM 歸屬：hub=網站、lobby/game=狼人殺、臥底/大富翁沿用 hub、登入頁無控制', () => {
  const app = read('src/App.tsx');
  assert.ok(app.includes("view === 'lobby' ? 'wolfLobby' : view === 'game' ? 'wolfGame' : 'hub'"), '場景對應');
  assert.ok(app.includes('muteButton={entryControls}') && app.includes('const entryControls = <ThemePicker />;'), '登入頁只有主題、無 BGM 控制');
  assert.ok(app.includes('<BgmControl label="網站 BGM" />') && app.includes('<BgmControl label="狼人殺 BGM" />'), '層級標籤');
  assert.ok(!read('src/views/Entry.tsx').includes('BgmControl'), 'Entry 不得含 BGM 控制');
});

test('V53-2 聖誕三首與舊三首都在、響度對齊基準、曲目不換', () => {
  const bgm = read('src/bgm.ts');
  for (const [scene, file, vol] of [
    ['hub', 'bgm-hub-xmas.mp3', '0.25'], ['wolfLobby', 'bgm-party-lobby-xmas.mp3', '0.83'], ['wolfGame', 'bgm-main-xmas.mp3', '0.29'],
    ['hub', 'bgm-hub.mp3', '0.42'], ['wolfLobby', 'bgm-party-lobby.mp3', '0.48'], ['wolfGame', 'bgm-main.mp3', '0.52'],
  ]) {
    assert.ok(bgm.includes(`${scene}: { url: '/audio/${file}', volume: ${vol} }`), `${scene} ${file} vol ${vol}`);
    assert.ok(existsSync(path.join(root, 'public/audio', file)), `${file} 存在`);
  }
});

test('V53-3 play() pending 競態：resolve 後複查靜音/登出/背景，錯誤只認 NotAllowedError', () => {
  const bgm = read('src/bgm.ts');
  assert.ok(bgm.includes('current !== a || scene !== key || getMuted() || pageHidden'), 'resolve 後複查');
  assert.ok(bgm.includes("err.name === 'NotAllowedError'"), '只把 autoplay 擋下當 blocked');
  assert.ok(bgm.includes("window.removeEventListener('pointerdown', retry)"), 'unlock 監聽成對清除');
});

test('V53-4 音量守衛：NaN 不寫入、空字串不當 0、滑到 0 記滑動前音量', () => {
  const bgm = read('src/bgm.ts');
  assert.ok(bgm.includes('if (!Number.isFinite(next)) return;'), 'setBgmVolume NaN 守衛');
  assert.ok(bgm.includes("raw.trim() === ''"), '空字串視為未設定');
  const ctl = read('src/components/BgmControl.tsx');
  assert.ok(ctl.includes('slideStartRef') && ctl.includes('rememberPrev(slideStartRef.current)'), 'prev 記滑動起點');
  assert.ok(!ctl.includes('rememberPrev(volume);\n    setBgmVolume(next);'), '不得每次 onChange 覆寫 prev');
});

test('V53-5 音檔無內嵌封面浪費：六首皆 MP3 且大小在剝除後上限內', () => {
  const caps = {
    'bgm-hub-xmas.mp3': 1_700_000, 'bgm-party-lobby-xmas.mp3': 1_750_000, 'bgm-main-xmas.mp3': 3_250_000,
    'bgm-hub.mp3': 2_500_000, 'bgm-party-lobby.mp3': 4_450_000, 'bgm-main.mp3': 3_750_000,
  };
  for (const [f, cap] of Object.entries(caps)) {
    const p = path.join(root, 'public/audio', f);
    assert.ok(statSync(p).size < cap, `${f} 應小於 ${cap}（封面已剝除）`);
    const head = readFileSync(p).subarray(0, 3).toString('latin1');
    assert.ok(head === 'ID3' || head.charCodeAt(0) === 0xff, `${f} 應為 MP3`);
  }
});

test('V53-6 版權聲明與實際檔案一致：六首曲名/作者/來源齊全、單一入口在選擇頁', () => {
  const md = read('src/content/copyright.md');
  for (const name of ['We Wish You a Merry Christmas', 'Jingle Bells', 'Deck the Halls B', 'Carefree',
    'Kevin MacLeod', 'CC BY 4.0', '恐怖BGM', 'EigHt', 'Carefree.mp3', '誰是臥底與大富翁不另設專屬 BGM']) {
    assert.ok(md.includes(name), `版權聲明應含 ${name}`);
  }
  const app = read('src/App.tsx');
  assert.equal((app.match(/onShowCopyright=/g) ?? []).length, 1, '版權入口只有一個');
});
