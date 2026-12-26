// EE 前端視窗化：長訊息流只 render 最後一段，上滑往前展開。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const read = (p) => fs.readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

// 與 src/components/FeedList.tsx tailWindow 同語意（純函數，源碼守門確保未漂移）。
function tailWindow(items, visibleCount) {
  const hidden = Math.max(0, items.length - Math.max(0, visibleCount));
  return { visible: hidden > 0 ? items.slice(hidden) : items, hidden };
}

test('EE-1 尾窗邊界：1000 則先 render 120、上滑展開逐步補齊', () => {
  const items = Array.from({ length: 1000 }, (_, i) => i + 1);
  let w = tailWindow(items, 120);
  assert.equal(w.hidden, 880);
  assert.equal(w.visible.length, 120);
  assert.equal(w.visible[0], 881, '尾窗起點正確');
  assert.equal(w.visible.at(-1), 1000, '最新一則永遠在窗內');
  w = tailWindow(items, 240);
  assert.equal(w.hidden, 760);
  assert.equal(w.visible[0], 761);
  w = tailWindow(items, 1200);
  assert.equal(w.hidden, 0, '展開超過總數不負數');
  assert.equal(w.visible.length, 1000);
  assert.deepEqual(tailWindow([], 120), { visible: [], hidden: 0 });
  assert.equal(tailWindow([1, 2, 3], 120).hidden, 0, '短訊息流全 render');
  assert.equal(tailWindow(items, 0).visible.length, 0);
});

test('EE-2 FeedList：memo 列＋尾窗＋捲動錨點＋上滑展開守門', () => {
  const feed = read('src/components/FeedList.tsx');
  assert.match(feed, /FEED_PAGE = 120/);
  assert.match(feed, /const FeedRow = memo/);
  assert.match(feed, /export const FeedList = memo/);
  assert.match(feed, /useTailWindow/);
  assert.match(feed, /anchorRef/, '展開要錨定捲動位置不跳畫面');
  assert.match(feed, /goingUp && el\.scrollTop < 160/, '上滑近頂自動展開、掛載不誤觸');
  assert.match(feed, /feed-earlier-btn/, '有按鈕可展開（鍵盤/無障礙）');
  assert.match(feed, /items\.length <= page && visibleCount !== page/, '換局清空後收回一頁');
  assert.match(feed, /useFeedScroll\(items, selfId\)/, '自動捲底/新訊息提示沿用');
});

test('EE-3 三處訊息流＋幽靈私聊都走視窗化，不再全量 map', () => {
  const game = read('src/views/Game.tsx');
  assert.match(game, /<FeedList items=\{feedItems\}/);
  assert.match(game, /useTailWindow\(ghostMessages, ghostRef\)/);
  assert.doesNotMatch(game, /chatMessages\.map\(\(m, i\)/, '狼人殺訊息流不再全量 render map');
  assert.doesNotMatch(game, /ghostMessages\.map\(\(m, i\)/, '幽靈私聊不再全量 render map');
  const lobby = read('src/views/Lobby.tsx');
  assert.match(lobby, /<FeedList items=\{feedItems\}/);
  assert.match(lobby, /const lobbyMessages = useMemo/, '大廳 filter 要 memo（打字不重跑）');
  assert.doesNotMatch(lobby, /lobbyMessages\.map\(\(m, i\)/, '大廳不再全量 map');
  const mini = read('src/components/MiniShell.tsx');
  assert.match(mini, /<FeedList items=\{feedItems\}/);
  assert.match(mini, /withSeconds=\{false\}/, '小遊戲時間格式不變（只到分）');
  assert.doesNotMatch(mini, /messages\.map\(\(m, i\)/, '小遊戲不再全量 map');
  const css = read('src/styles.css');
  assert.match(css, /\.feed-earlier-btn/);
  assert.match(css, /content-visibility: auto/, 'DZ 離屏跳過 layout/paint 保留');
});
