// V19：全站去掉「暴牙」字樣（遊戲室／狼人殺）、主題改名、版權聲明刪去開頭說明段。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

const read = (f) => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');

function walk(dir) {
  return readdirSync(new URL(`../${dir}`, import.meta.url), { withFileTypes: true })
    .flatMap((e) => (e.isDirectory() ? walk(`${dir}/${e.name}`) : [`${dir}/${e.name}`]));
}

test('V19-1 網站程式與內容不得再出現「暴牙」', () => {
  const files = [...walk('src'), ...walk('server'), 'index.html']
    .filter((f) => /\.(ts|tsx|css|md|html|svg)$/.test(f));
  for (const f of files) {
    // 例外：登入頁開發署名「暴牙 × 吐司 聯合開發中」（使用者指定的人名，非網站名）
    const content = read(f).replace('暴牙 × 吐司 聯合開發中', '');
    assert.equal(content.includes('暴牙'), false, `${f} 不得再有「暴牙」`);
    assert.equal(/baoya/i.test(content), false, `${f} 不得再有 BAOYA 字樣`);
  }
});

test('V19-2 名稱：登入頁與遊戲選擇頁叫「遊戲室」，遊戲叫「狼人殺」', () => {
  assert.ok(read('src/views/Entry.tsx').includes('>遊戲室<'));
  assert.ok(read('src/views/GameHub.tsx').includes("'遊戲室'"));
  assert.ok(/<title>遊戲室(・聖誕限定)?<\/title>/.test(read('index.html')));
});

test('V19-3 主題「黑紅暴牙」改名「黑紅夜幕」', () => {
  const theme = read('src/theme.ts');
  assert.ok(theme.includes("name: '黑紅夜幕'"));
  assert.equal(theme.includes('黑紅暴牙'), false);
});

test('V19-4 版權聲明刪去開頭說明段，直接進三段內容', () => {
  const cr = read('src/content/copyright.md');
  assert.equal(cr.includes('本站只有這一份版權聲明'), false);
  assert.ok(cr.startsWith('# 版權聲明\n\n## 遊戲室版權聲明'));
  for (const h of ['## 遊戲室版權聲明', '## 狼人殺版權聲明', '## 誰是臥底、大富翁與即將推出遊戲版權聲明']) {
    assert.equal(cr.split(h).length - 1, 1, `${h} 只能出現一次`);
  }
});

test('V19-5 標誌層級：遊戲室用骰子標誌，狼頭只在狼人殺卡，favicon 同步遊戲室', () => {
  const entry = read('src/views/Entry.tsx');
  assert.ok(entry.includes('RoomLogo'), '登入頁用遊戲室標誌');
  assert.equal(entry.includes("from '../components/Logo.js'"), false, '登入頁不得用狼頭標誌');
  const hub = read('src/views/GameHub.tsx');
  assert.ok(hub.includes('<RoomLogo'), '遊戲選擇頁標題用遊戲室標誌');
  assert.ok(hub.includes('<Logo size={168}'), '狼頭只留在狼人殺卡場景');
  assert.ok(read('src/components/RoomLogo.tsx').includes('aria-label="遊戲室標誌"'));
  const fav = read('public/favicon.svg');
  assert.ok(fav.includes('M64 30 L94 47 L64 64 L34 47 Z'), 'favicon 為遊戲室骰子');
  assert.equal(fav.includes('M67 102'), false, 'favicon 不得再用狼頭');
});
