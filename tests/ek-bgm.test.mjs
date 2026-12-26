// EK BGM/音效深挖：跨分頁單一播放與同步、載入失敗重試、音效節流/音量/勝負、觸發收斂。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (f) => readFileSync(path.join(root, f), 'utf8');

test('EK-1 跨分頁：Web Locks 單一播放、storage 同步靜音與音量', () => {
  const bgm = read('src/bgm.ts');
  assert.ok(bgm.includes("navigator.locks.request('wolfgame-bgm-playback'"), '播放權用 Web Locks 選一分頁');
  assert.ok(bgm.includes('releaseLeader()') && bgm.includes('acquireLeader()'), '靜音/背景釋放、需要時申請');
  assert.ok(bgm.includes('bindVolumeStorageSync()'), '音量跨分頁同步');
  const audio = read('src/audio.ts');
  assert.ok(audio.includes('bindStorageSync') && audio.includes('e.key !== MUTE_KEY'), '靜音跨分頁同步');
});

test('EK-2 載入失敗退避重試、背景載入不先出聲、同場景不重打 play()', () => {
  const bgm = read('src/bgm.ts');
  assert.ok(bgm.includes('MAX_LOAD_RETRIES = 3') && bgm.includes("addEventListener('error'"), 'error 有上限重試');
  assert.ok(bgm.includes('1000 * 2 ** (loadRetries - 1)'), '1s/2s/4s 退避');
  assert.ok(bgm.includes('pageHidden = document.hidden'), 'bindVisibility 初始化隱藏狀態');
  const sceneFn = bgm.slice(bgm.indexOf('export function setBgmScene'), bgm.indexOf('export function stopBgm'));
  assert.ok(!sceneFn.includes('autoplayBlocked'), '同場景不再每則訊息重打 play()（unlock 手勢重試不在此函數）');
  assert.ok(bgm.includes("conn?.saveData"), '省流量模式不預載整首');
  assert.ok(bgm.includes('syncMediaSession'), '鎖屏 MediaSession 同步');
});

test('EK-3 音效：節流、音量跟滑桿、節點釋放、輸了播 lose', () => {
  const audio = read('src/audio.ts');
  assert.ok(audio.includes('SFX_MIN_GAP_MS') && audio.includes('lastPlayedAt'), '同種音效節流');
  assert.ok(audio.includes('sfxVolumeScale') && audio.includes('Math.sqrt'), '音效音量跟 BGM 滑桿');
  assert.ok(audio.includes('osc.onended'), '播完斷開節點');
  assert.ok(audio.includes("'lose'") && audio.includes('lose: ['), 'lose 音效存在');
  assert.ok(audio.includes("ctx.state === 'closed'"), 'closed context 重建');
});

test('EK-4 觸發收斂：自己/系統訊息不叮、入夜只響一次、勝負依陣營', () => {
  const app = read('src/App.tsx');
  assert.ok(app.includes('m.senderId !== cur.self.playerId'), '狼人殺自己訊息不叮');
  assert.equal((app.match(/m\.senderId !== cur\.selfId && !m\.system/g) ?? []).length, 2, '臥底/大富翁自己與系統訊息不叮');
  const game = read('src/views/Game.tsx');
  assert.ok(game.includes('!NIGHT_PHASES.includes(prev.phase)'), '夜晚子階段不重播夜晚音效');
  assert.ok(game.includes("playSfx(won ? 'win' : 'lose')"), '依陣營播勝/負');
});

test('EK-5 BgmControl：滑桿填色與 aria-valuetext', () => {
  const ctl = read('src/components/BgmControl.tsx');
  assert.ok(ctl.includes('aria-valuetext'), '螢幕閱讀器讀百分比/靜音');
  assert.ok(ctl.includes('linear-gradient(to right, var(--primary)'), '滑桿已填比例上色');
});
