// V14.1：配色回到 V13.1，只保留網站/遊戲層級分離、免費授權 BGM 與版權聲明重寫。
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';

const read = (f) => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');

test('V14.1 配色回到 V13.1：無 pop 色票/漸層輪色，色票卡三色', () => {
  const css = read('src/styles.css');
  for (const tok of ['--accent-2nd', '--accent-3rd', '--pop-1', '--pop-6', 'V14 多色配色']) {
    assert.equal(css.includes(tok), false, `不應有 ${tok}`);
  }
  assert.equal(read('src/views/GameHub.tsx').includes('--pop-'), false, '遊戲卡場景回 V13.1 配色');
  assert.ok(read('src/theme.ts').includes('swatches: [string, string, string];'), '色票卡三色塊');
});

test('V14-2 層級：登入/遊戲室無狼人殺說明書與版權，狼人殺內才有', () => {
  const entry = read('src/views/Entry.tsx');
  assert.equal(entry.includes('manual'), false, '登入頁無說明書');
  assert.equal(entry.includes('copyright'), false, '登入頁無版權聲明');
  const hub = read('src/views/GameHub.tsx');
  assert.equal(hub.includes('manual'), false, '遊戲室無狼人殺說明書');
  assert.ok(hub.includes('>版權聲明<'), '版權只有一個入口，在遊戲室底部');
  const app = read('src/App.tsx');
  assert.equal(app.includes('app-copyright'), false, 'App 頁尾不得有第二個版權入口');
  assert.ok(read('src/views/Lobby.tsx').includes('遊玩說明'), '說明書在狼人殺大廳');
});

test('V14-3 BGM 分層：遊戲室新增曲，狼人殺原本兩首不動，版權聲明照實寫', () => {
  const bgm = read('src/bgm.ts');
  for (const scene of ["'hub'", "'wolfLobby'", "'wolfGame'"]) assert.ok(bgm.includes(scene), `場景 ${scene}`);
  for (const f of ['bgm-hub.mp3', 'bgm-party-lobby.mp3', 'bgm-main.mp3']) {
    assert.ok(existsSync(new URL(`../public/audio/${f}`, import.meta.url)), `${f} 存在`);
  }
  const cr = read('src/content/copyright.md');
  for (const name of ['Carefree', 'Kevin MacLeod', 'CC BY 4.0', 'creativecommons.org/licenses/by/4.0', '恐怖BGM', 'EigHt']) {
    assert.ok(cr.includes(name), `版權聲明應標註 ${name}`);
  }
  assert.equal(cr.includes('Sneaky Snitch'), false, 'V14 誤換的大廳曲應移除');
  assert.equal(cr.includes('Darkest Child'), false, 'V14 誤換的對局曲應移除');
});
