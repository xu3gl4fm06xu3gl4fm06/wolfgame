// V18：版權聲明整合成一份、只有一個入口（遊戲選擇頁最下面），內容分三段。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (f) => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');

test('V18-1 版權入口只有一個，在遊戲選擇頁最下面，遊戲裡不放', () => {
  const app = read('src/App.tsx');
  const hub = read('src/views/GameHub.tsx');
  assert.equal((app + hub).split('>版權聲明<').length - 1, 1, '只能有一個版權聲明按鈕');
  assert.ok(hub.includes('copyright-link hub-copyright'), '入口在遊戲選擇頁捲動底部');
  assert.equal(app.includes('app-copyright'), false, 'App 頁尾不得再有第二個入口');
  assert.equal(read('src/styles.css').includes('.app-copyright'), false, '舊頁尾樣式應移除');
  for (const f of ['src/views/Entry.tsx', 'src/views/Lobby.tsx', 'src/views/Game.tsx']) {
    assert.equal(read(f).includes('>版權聲明<'), false, `${f} 不放版權聲明入口`);
  }
});

test('V18-2 版權內容單一份，分遊戲室／狼人殺／即將推出遊戲三段', () => {
  const cr = read('src/content/copyright.md');
  const heads = ['## 遊戲室版權聲明', '## 狼人殺版權聲明', '## 誰是臥底、大富翁與即將推出遊戲版權聲明'];
  for (const h of heads) assert.equal(cr.split(h).length - 1, 1, `${h} 只能出現一次`);
  assert.ok(cr.indexOf(heads[0]) < cr.indexOf(heads[1]) && cr.indexOf(heads[1]) < cr.indexOf(heads[2]), '三段順序');
  const hubPart = cr.slice(cr.indexOf(heads[0]), cr.indexOf(heads[1]));
  const wolfPart = cr.slice(cr.indexOf(heads[1]), cr.indexOf(heads[2]));
  const soonPart = cr.slice(cr.indexOf(heads[2]));
  for (const k of ['LOGO', 'Carefree', 'Kevin MacLeod', 'CC BY 4.0']) assert.ok(hubPart.includes(k), `遊戲室段應有 ${k}`);
  for (const k of ['角色立繪', '恐怖BGM', 'EigHt', 'AI 陪玩角色']) assert.ok(wolfPart.includes(k), `狼人殺段應有 ${k}`);
  assert.ok(soonPart.includes('問號場景'), '即將推出段應寫場景歸屬');
  assert.equal(cr.includes('版權歸屬總覽'), false, '舊總覽表應併入三段，不再重複');
});
