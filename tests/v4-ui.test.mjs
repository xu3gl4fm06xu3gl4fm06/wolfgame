// V4 第二輪：模式改名（派對／輕量）、說明書與版權聲明入口、狼頭標誌、BGM 分軌。
// 本檔以靜態檢查為主（原始碼與素材檔），不啟動伺服器；真實流程仍由其他測試涵蓋。
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, statSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => readFileSync(path.join(ROOT, rel), 'utf8');

test('V4U-1 模式改名：對外一律「派對模式／輕量模式」，舊名稱不得殘留', () => {
  const codeFiles = ['src/components/ConfigPanel.tsx', 'src/views/Lobby.tsx', 'src/views/Game.tsx', 'server/state.ts', 'server/game.ts'];
  for (const rel of codeFiles) {
    const txt = read(rel);
    assert.equal(txt.includes('少人模式'), false, `${rel} 不應再有「少人模式」`);
    assert.equal(txt.includes('一般模式'), false, `${rel} 不應再有「一般模式」`);
  }
  // 文件只允許在「改名對照」處提到舊名，且必須同時說明新名
  for (const rel of ['docs/phase4-rules.md', 'README.md']) {
    const txt = read(rel);
    for (const line of txt.split('\n')) {
      if (line.includes('少人模式') || line.includes('一般模式')) {
        assert.ok(line.includes('原') || line.includes('舊'), `${rel} 僅能在改名對照處提到舊名：${line}`);
      }
    }
  }
  assert.ok(read('src/components/ConfigPanel.tsx').includes('派對模式（5 人以上）'));
  assert.ok(read('src/components/ConfigPanel.tsx').includes('輕量模式（3～6 人）'));
  const lobbySrc = read('src/views/Lobby.tsx');
  assert.ok(lobbySrc.includes('輕量模式') && lobbySrc.includes('3～6 人'), '大廳應標示輕量模式與人數');
  assert.ok(read('src/views/Game.tsx').includes('輕量模式'));
  // 內部代號保留 standard／small，文件需說明對應關係
  const rules = read('docs/phase4-rules.md');
  assert.ok(rules.includes("mode: 'standard'") && rules.includes("mode: 'small'"), '文件應保留內部代號對照');
});

test('V4U-2 說明書與版權聲明檔案存在，且內容完整（不是空殼）', () => {
  const manual = read('src/content/manual.md');
  assert.ok(manual.includes('# 狼人殺｜遊戲說明書'), '說明書標題');
  assert.ok(manual.includes('## 一分鐘看懂'), '說明書應有一分鐘看懂');
  assert.ok(manual.includes('## 3. 角色大全（21 種）'), '說明書應有角色大全');
  assert.ok(manual.includes('| 項目 | 派對模式 | 輕量模式 |'), '說明書應有模式比較表');
  assert.ok(manual.length > 8000, '說明書內容不應被截斷');

  const copyright = read('src/content/copyright.md');
  assert.ok(copyright.includes('# 版權聲明'), '版權聲明只有一份');
  for (const n of ['## 遊戲室版權聲明', '## 狼人殺版權聲明', '## 誰是臥底、大富翁與即將推出遊戲版權聲明']) {
    assert.ok(copyright.includes(n), `版權聲明應分段 ${n}`);
  }
  assert.ok(copyright.includes('生效日期：2026-12-02'), '版權聲明應有生效日期');
});

test('V4U-3 V14：說明書屬狼人殺層，登入頁不顯示、大廳可開', () => {
  const entry = read('src/views/Entry.tsx');
  assert.equal(entry.includes('遊玩說明'), false, '登入頁不得有狼人殺說明書');
  assert.equal(entry.includes('manual.md'), false, '登入頁不得載入說明書');
  const lobby = read('src/views/Lobby.tsx');
  assert.ok(lobby.includes('遊玩說明'), '狼人殺大廳應有遊玩說明按鈕');
  assert.ok(lobby.includes('DocOverlay') || lobby.includes('LazyDocOverlay'), '應以覆蓋面板顯示說明書');
  assert.ok(lobby.includes("manual.md?raw") || read('src/components/LazyDocOverlay.tsx').includes('manual'), '說明書內容應由 Markdown 檔載入');
  const overlay = read('src/components/DocOverlay.tsx');
  assert.ok(overlay.includes('role="dialog"'), '應為可存取的對話框');
  assert.ok(overlay.includes('Escape') || read('src/useDialogFocus.ts').includes('Escape'), '應可按 ESC 關閉');
});

test('V4U-4 遊戲選擇頁最下方只有一個灰色小字「版權聲明」入口，點開顯示聲明', () => {
  const app = read('src/App.tsx');
  const hub = read('src/views/GameHub.tsx');
  assert.ok(app.includes('copyright.md?raw'), '版權內容應由 Markdown 檔載入');
  assert.equal(app.includes('app-copyright'), false, 'App 頁尾不得再有第二個版權入口');
  assert.equal((app + hub).split('>版權聲明<').length - 1, 1, '版權聲明入口只能有一個');
  assert.ok(hub.includes('copyright-link hub-copyright'), '入口在遊戲選擇頁最下面');
  const css = read('src/styles.css');
  assert.ok(/\.copyright-link\s*\{[^}]*font-size:\s*0\.78rem/.test(css), '版權聲明應為灰色小字');
  assert.ok(/\.copyright-link\s*\{[^}]*color:\s*#6f756d/.test(css), '版權聲明應為灰色');
  // 必須在登入後才出現：GameHub 只在登入後 hub 視圖渲染
  assert.ok(app.includes("view === 'hub' ? ("), '版權入口只隨遊戲選擇頁面出現');
});

test('V4U-5 Markdown 渲染器：支援標題／表格／清單／粗體，且不使用 innerHTML', () => {
  const md = read('src/components/Markdown.tsx');
  assert.ok(md.includes("kind: 'table'"), '應支援表格');
  assert.ok(md.includes("kind: 'ul'") && md.includes("kind: 'ol'"), '應支援清單');
  assert.ok(md.includes('md-table'), '表格應有樣式類別');
  assert.ok(md.includes('**'), '應支援粗體語法');
  assert.equal(md.includes('dangerouslySetInnerHTML'), false, '不得使用 innerHTML 注入');
});

test('V4U-6 網站標誌：有狼頭 SVG 與 favicon，登入頁顯示標誌', () => {
  const logo = read('src/components/Logo.tsx');
  assert.ok(logo.includes('<svg'), '標誌應為 SVG');
  assert.ok(logo.includes('aria-label="狼人殺標誌"'), '應有無障礙名稱');
  assert.ok(logo.includes('大獠牙'), '應保留大獠牙元素');
  assert.ok(existsSync(path.join(ROOT, 'public/favicon.svg')), '應有 favicon.svg');
  const html = read('index.html');
  assert.ok(html.includes('rel="icon"') && html.includes('/favicon.svg'), 'index.html 應掛 favicon');
  const entry = read('src/views/Entry.tsx');
  assert.ok(entry.includes('Logo'), '登入頁應顯示標誌');
  assert.ok(entry.includes('entry-logo'), '標誌應有樣式類別');
});

test('V4U-7 V14 BGM 分層：遊戲室網站曲、狼人殺大廳/對局專屬曲', () => {
  const bgm = read('src/bgm.ts');
  assert.ok(bgm.includes("hub: { url: '/audio/bgm-hub.mp3'"), '網站層曲目');
  assert.ok(bgm.includes("wolfLobby: { url: '/audio/bgm-party-lobby.mp3'"), '狼人殺大廳曲目');
  assert.ok(bgm.includes("wolfGame: { url: '/audio/bgm-main.mp3'"), '狼人殺對局曲目');
  assert.ok(bgm.includes('loop = true'), '應循環播放');
  assert.ok(bgm.includes('FADE_OUT_MS') && bgm.includes('FADE_IN_MS'), '切換應有淡入淡出');
  const app = read('src/App.tsx');
  assert.ok(app.includes("view === 'lobby' ? 'wolfLobby' : view === 'game' ? 'wolfGame' : 'hub'"), '依層級切換 BGM（臥底/大富翁沿用網站曲）');
  assert.ok(app.includes('label="網站 BGM"') && app.includes('label="狼人殺 BGM"'), 'BGM 控制依層級標示');
  for (const f of ['public/audio/bgm-hub.mp3', 'public/audio/bgm-party-lobby.mp3', 'public/audio/bgm-main.mp3']) {
    assert.ok(existsSync(path.join(ROOT, f)), `${f} 應存在`);
    assert.ok(statSync(path.join(ROOT, f)).size > 500000, `${f} 應為正常長度的音檔`);
  }
  assert.equal(existsSync(path.join(ROOT, 'public/audio/bgm-wolf-game.mp3')), false, 'V14 誤換的對局曲應移除，狼人殺用原本第 1 首');
  assert.equal(existsSync(path.join(ROOT, 'public/audio/bgm-wolf-lobby.mp3')), false, 'V14 誤換的大廳曲應移除，狼人殺用原本第 2 首');
});

test('V4U-7b 靜音按鈕只有喇叭圖示，沒有多餘文字', () => {
  const app = read('src/App.tsx');
  assert.ok(app.includes('<BgmControl label='), 'BGM 控制應為自繪喇叭圖示（V10）');
  const ctl = read('src/components/BgmControl.tsx');
  assert.ok(ctl.includes('IconSpeaker'), '應以自繪喇叭圖示表示狀態');
  assert.ok(ctl.includes('icon-btn mute-btn'), '應為圖示按鈕');
  assert.ok(ctl.includes('aria-label'), '圖示按鈕應有無障礙名稱');
  assert.equal(app.includes('全部靜音（點擊'), false, '不得再有長文字按鈕');
  assert.equal(app.includes('音效／BGM'), false, '不得再有「音效／BGM」標籤文字');
});

test('V4U-8 音效：按鈕不做任何點擊音效；既有情境音效保留', () => {
  const audio = read('src/audio.ts');
  const kinds = /export type SfxKind = ([^;]+);/.exec(audio)?.[1] ?? '';
  assert.ok(kinds.includes("'night'") && kinds.includes("'dawn'") && kinds.includes("'vote'") && kinds.includes("'win'"), '情境音效應保留');
  assert.equal(kinds.includes('click'), false, '不得有按鈕點擊音效');
  assert.equal(kinds.includes('button'), false, '不得有按鈕音效');
  // 不得在全域捕捉點擊事件播放音效
  const srcs = ['src/App.tsx', 'src/views/Entry.tsx', 'src/views/Lobby.tsx', 'src/views/Game.tsx', 'src/components/ConfigPanel.tsx'];
  for (const rel of srcs) {
    const txt = read(rel);
    assert.equal(/addEventListener\(\s*'click'[^)]*playSfx/.test(txt), false, `${rel} 不應有全域點擊音效`);
  }
});

test('V4U-9 建置產物包含新入口（若已 build）', () => {
  const dir = path.join(ROOT, 'dist/client/assets');
  if (!existsSync(dir)) return; // 未 build 時略過（npm test 前通常已 build）
  const js = readdirSync(dir).filter((f) => f.endsWith('.js')).map((f) => readFileSync(path.join(dir, f), 'utf8')).join('\n');
  assert.ok(js.includes('遊玩說明'), '前端 bundle 應含遊玩說明按鈕');
  assert.ok(js.includes('版權聲明'), '前端 bundle 應含版權聲明入口');
  assert.ok(js.includes('派對模式') && js.includes('輕量模式'), '前端 bundle 應使用新模式名稱');
});

test('V4U-10 角色立繪：以程式碼 SVG 繪製（不使用 AI 圖、不使用圖片檔）', () => {
  const avatar = read('src/components/RoleAvatar.tsx');
  assert.ok(avatar.includes('<svg'), '角色立繪應為 SVG');
  assert.ok(avatar.includes('ART'), '每個角色都應有自己的立繪（V10）');
  assert.ok(avatar.includes("werewolf:"), '應包含狼人立繪');
  assert.ok(avatar.includes("seer:"), '應包含預言家立繪');
  assert.ok(avatar.includes('viewBox="0 0 96 96"'), '應為統一尺寸的幾何實色立繪');
  assert.equal(avatar.includes('emoji'), false, '不使用 emoji 當角色圖');
  assert.equal(avatar.includes('.png'), false, '不使用圖片檔');
  assert.equal(existsSync(path.join(ROOT, 'src/components/SeatCard.tsx')), false, '舊座位卡應移除');
});

test('V4U-11 大廳只顯示已入座玩家、加入即自動坐進空位', () => {
  const lobby = read('src/views/Lobby.tsx');
  assert.ok(lobby.includes('seats.filter((s) => s.playerId !== null)'), '只列出已入座者');
  assert.equal(lobby.includes('SeatCard'), false, '不再畫 10 個空位卡');
  assert.ok(lobby.includes("typedSocket.emit('sit', { seatIndex: empty.index })"), '加入時自動坐第一個空位');
  assert.ok(lobby.includes('roster'), '應為玩家名單樣式');
  // 一進來就自動入座＋準備
  const app = read('src/App.tsx');
  assert.ok(app.includes('autoSeatedRef'), 'App 應自動入座');
  assert.ok(app.includes("typedSocket.emit('ready', { ready: true })"), '入座後自動準備');
});

test('V4U-12 訊息自動捲到最新、介面不整頁滾動（分頁＋固定高度）', () => {
  const game = read('src/views/Game.tsx');
  assert.ok(game.includes('<FeedList'), '發言訊息流（EE 共用 FeedList，內含捲動 hook）');
  assert.ok(read('src/components/FeedList.tsx').includes('useFeedScroll'), 'FeedList 捲動 hook');
  assert.equal(game.includes('mobile-tabs'), false, 'V11：手機不再用分頁藏訊息');
  const lobby = read('src/views/Lobby.tsx');
  assert.ok(lobby.includes('<FeedList'), '大廳聊天訊息流（EE 共用 FeedList）');
  const css = read('src/styles.css');
  assert.ok(/\.app-root\s*\{[^}]*height:\s*100dvh/.test(css), '整個 App 應固定視窗高度');
  assert.ok(/\.app-root\s*\{[^}]*overflow:\s*hidden/.test(css), '整頁不應滾動');
  assert.ok(css.includes('@media (max-width: 1024px)'), '手機／平板應切換成分頁');
});

test('V4U-13 版面骨架：聊天室訊息流撐滿、操作區在底部（V12）', () => {
  const css = read('src/styles.css');
  assert.ok(/\.chatroom \{[^}]*flex-direction: column/.test(css), '聊天室直向骨架');
  assert.ok(/\.feed \{[^}]*flex: 1; min-height: 0; overflow-y: auto/.test(css), '訊息流撐滿並內部滾動');
  assert.ok(css.includes('.action-dock'), '底部操作區');
  assert.ok(/\.app-root\s*\{[^}]*height:\s*100dvh/.test(css), '整個 App 固定視窗高度');
});

test('V4U-14 V12 訊息流永遠可見、輸入框在最底', () => {
  const game = read('src/views/Game.tsx');
  assert.ok(game.includes('<FeedList'), '應有常駐訊息流（EE 共用 FeedList）');
  assert.ok(game.includes('composer'), '輸入框固定在底部操作區');
  assert.equal(game.includes('latest-line'), false, '不再需要最新發言條');
  const css = read('src/styles.css');
  assert.ok(css.includes('.player-strip'), '玩家頭像列');
});

test('V4U-15 BGM 大小合理（遊戲室新曲＋狼人殺原本兩首）', () => {
  const hub = statSync(path.join(ROOT, 'public/audio/bgm-hub.mp3')).size;
  const lobby = statSync(path.join(ROOT, 'public/audio/bgm-party-lobby.mp3')).size;
  const game = statSync(path.join(ROOT, 'public/audio/bgm-main.mp3')).size;
  assert.ok(hub > 2e6 && hub < 3e6, `Carefree 約 2.4MB，實際 ${hub}`);
  assert.ok(lobby > 4e6 && lobby < 6e6, `狼人殺大廳原本第 2 首約 5.4MB，實際 ${lobby}`);
  assert.ok(game > 3.5e6 && game < 5e6, `狼人殺對局原本第 1 首約 4.3MB，實際 ${game}`);
});
