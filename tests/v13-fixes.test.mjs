// V13：立繪頭像、改名狼人殺、新 LOGO、遊戲卡場景。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (f) => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');

test('V13-1 玩家頭像是 10 種立繪造型，依座號穩定分配', () => {
  const icons = read('src/components/Icons.tsx');
  assert.ok(icons.includes('AVATAR_PALETTES'), '立繪配色表');
  assert.ok(icons.includes('data-avatar-variant'), '造型編號可驗證');
  assert.ok(icons.includes('avatarVariant'), 'seed 穩定分配');
  for (const f of ['src/views/Game.tsx', 'src/views/Lobby.tsx']) {
    const src = read(f);
    assert.ok(src.includes('seed={s.index}'), `${f} 玩家列依座號`);
    assert.ok(src.includes('seatIndexByPlayerId'), `${f} 聊天頭像對應座號`);
  }
});

test('V13-2 全站改名狼人殺，遊戲室就叫遊戲室', () => {
  for (const f of ['index.html', 'package.json', 'src/views/GameHub.tsx', 'src/components/Logo.tsx', 'src/content/manual.md', 'src/content/copyright.md', 'server/index.ts']) {
    assert.equal(read(f).includes('暴牙狼人殺'), false, `${f} 不得再有暴牙狼人殺`);
  }
  assert.ok(/<title>遊戲室(・聖誕限定)?<\/title>/.test(read('index.html')));
  assert.ok(read('src/views/GameHub.tsx').includes('遊戲室'));
  assert.ok(read('src/views/GameHub.tsx').includes('>狼人殺<') || read('src/views/GameHub.tsx').includes('狼人殺</span>'));
});

test('V13-3 狼人殺 LOGO：長吻、大獠牙、殘月，只屬狼人殺；favicon 為遊戲室標誌', () => {
  const logo = read('src/components/Logo.tsx');
  assert.ok(logo.includes('aria-label="狼人殺標誌"'));
  assert.ok(logo.includes('M67 102 L83 98 L74 123 Z'), '大獠牙');
  const fav = read('public/favicon.svg');
  assert.ok(fav.includes('M64 30 L94 47 L64 64 L34 47 Z'), 'favicon 為遊戲室骰子');
  assert.equal(fav.includes('M67 102'), false, 'favicon 不得再用狼頭');
});

test('V13-4 遊戲卡場景主視覺，即將推出只寫即將推出', () => {
  const hub = read('src/views/GameHub.tsx');
  assert.ok(hub.includes('WolfScene') && hub.includes('SoonScene'), '場景主視覺');
  assert.ok(hub.includes('COMING SOON'));
  const css = read('src/styles.css');
  assert.ok(css.includes('.game-scene-logo'), '狼頭立繪壓卡');
  assert.ok(css.includes('.game-card:active') || css.includes('.game-card:not(:disabled):active'), '按下反饋保留');
});
