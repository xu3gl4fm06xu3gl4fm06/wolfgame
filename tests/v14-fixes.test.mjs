// V14：多色配色、網站/遊戲層級分離、免費授權 BGM 與版權聲明重寫。
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';

const read = (f) => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');

test('V14-1 每主題都有輔色/強調色/六色 pop 色票，色票卡五色', () => {
  const css = read('src/styles.css');
  for (const t of ['ink-moon', 'black-red', 'violet-fog', 'forest-hunt', 'silver-moon', 'stamp', 'lavender', 'milk-tea']) {
    const block = css.slice(css.indexOf(`data-theme='${t}'`), css.indexOf(`data-theme='${t}'`) + 2400);
    for (const tok of ['--accent-2nd', '--accent-3rd', '--pop-1', '--pop-2', '--pop-3', '--pop-4', '--pop-5', '--pop-6']) {
      assert.ok(block.includes(tok), `${t} 應有 ${tok}`);
    }
  }
  assert.ok(css.includes('V14 多色配色'), 'V14 配色層');
  assert.ok(css.includes('.player-chip:nth-child(6n+2) .player-chip-seat'), '玩家座號輪色');
  assert.ok(css.includes('.feed-row:nth-child(6n+1) .feed-nick'), '聊天暱稱輪色');
  const theme = read('src/theme.ts');
  assert.ok(theme.includes('[string, string, string, string, string]'), '色票卡五色塊');
});

test('V14-2 層級：登入/遊戲室無狼人殺說明書與版權，狼人殺內才有', () => {
  const entry = read('src/views/Entry.tsx');
  assert.equal(entry.includes('manual'), false, '登入頁無說明書');
  assert.equal(entry.includes('copyright'), false, '登入頁無版權聲明');
  const hub = read('src/views/GameHub.tsx');
  assert.equal(hub.includes('manual'), false, '遊戲室無狼人殺說明書');
  assert.equal(hub.includes('版權'), false, '遊戲室無版權聲明');
  const app = read('src/App.tsx');
  assert.ok(app.includes("joined && view !== 'hub'"), '版權只在登入後的狼人殺內');
  assert.ok(read('src/views/Lobby.tsx').includes('遊玩說明'), '說明書在狼人殺大廳');
});

test('V14-3 BGM 分層三曲皆免費授權，版權聲明依新曲重寫', () => {
  const bgm = read('src/bgm.ts');
  for (const scene of ["'hub'", "'wolfLobby'", "'wolfGame'"]) assert.ok(bgm.includes(scene), `場景 ${scene}`);
  for (const f of ['bgm-hub.mp3', 'bgm-wolf-lobby.mp3', 'bgm-wolf-game.mp3']) {
    assert.ok(existsSync(new URL(`../public/audio/${f}`, import.meta.url)), `${f} 存在`);
  }
  const cr = read('src/content/copyright.md');
  for (const name of ['Carefree', 'Sneaky Snitch', 'Darkest Child', 'Kevin MacLeod', 'CC BY 4.0', 'creativecommons.org/licenses/by/4.0']) {
    assert.ok(cr.includes(name), `版權聲明應標註 ${name}`);
  }
  assert.equal(cr.includes('恐怖BGM'), false, '舊曲目應移除');
  assert.equal(cr.includes('EigHt'), false, '舊曲目應移除');
});
